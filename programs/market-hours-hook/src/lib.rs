//! Token-2022 transfer hook for Lunchpad, a Meteora DBC launchpad.
//!
//! Tokens can only launch and move 9 to 5 Eastern, Monday to Friday, except holidays. Anyone can
//! launch one.
//!
//! Token-2022 calls `execute` on every transfer. It passes only if the mint was set up by `hire`
//! and the market is open. DBC removes the hook when the bonding curve completes, so tokens trade
//! freely after graduation.

pub mod hours;
pub mod state;

use anchor_lang::prelude::*;
use spl_tlv_account_resolution::{account::ExtraAccountMeta, state::ExtraAccountMetaList};
use spl_transfer_hook_interface::instruction::ExecuteInstruction;

use hours::{eastern, open_session, CLOSE_MINUTE, OPEN_MINUTE};
use state::{Market, SpecialDay, MAX_SPECIAL_DAYS};

declare_id!("FiCcizVnJirtBPDARUjPDPEuvRibUAQpQdQ8ZaxY6TWt");

pub const MARKET_SEED: &[u8] = b"market";
/// Set by the transfer hook interface. Token-2022 looks for this address.
pub const EXTRA_ACCOUNTS_SEED: &[u8] = b"extra-account-metas";
/// TLV header (8 + 4), list length (4), one entry (35).
const EXTRA_ACCOUNTS_SIZE: usize = 51;

#[program]
pub mod market_hours_hook {
    use super::*;

    /// One-time setup. Only the program's upgrade authority can call it.
    pub fn initialize_market(ctx: Context<InitializeMarket>) -> Result<()> {
        ctx.accounts.market.set_inner(Market {
            admin: ctx.accounts.admin.key(),
            bump: ctx.bumps.market,
            clock_offset: 0,
            special_days: vec![],
        });
        Ok(())
    }

    /// Adds, changes or (with `close_minute: None`) removes holidays and early closes.
    /// Only future dates can change, so the admin can't freeze or extend today's trading.
    pub fn set_special_days(ctx: Context<AdminOnly>, days: Vec<SpecialDayUpdate>) -> Result<()> {
        let today = eastern(now(&ctx.accounts.market)?).day;
        let list = &mut ctx.accounts.market.special_days;
        list.retain(|s| s.day >= today);

        for update in days {
            require!(update.day > today, HookError::DateNotInFuture);
            list.retain(|s| s.day != update.day);
            if let Some(close_minute) = update.close_minute {
                require!(
                    close_minute == 0 || (close_minute > OPEN_MINUTE && close_minute < CLOSE_MINUTE),
                    HookError::InvalidCloseTime
                );
                require!(list.len() < MAX_SPECIAL_DAYS, HookError::TooManySpecialDays);
                list.push(SpecialDay { day: update.day, close_minute });
            }
        }
        Ok(())
    }

    /// Shifts the hook's clock by `seconds`, so a local chain can act out any time of day.
    /// Only works in builds made with the `localnet` feature.
    pub fn set_clock_offset(ctx: Context<AdminOnly>, seconds: i64) -> Result<()> {
        require!(cfg!(feature = "localnet"), HookError::LocalnetOnly);
        ctx.accounts.market.clock_offset = seconds;
        Ok(())
    }

    /// Sets up a new token so it can trade. Without this it can never move.
    /// Call it just before creating the DBC pool; the mint doesn't exist yet, but its key must sign.
    pub fn hire(ctx: Context<Hire>) -> Result<()> {
        let market = &ctx.accounts.market;
        open_session(now(market)?, &market.special_days)
            .ok_or(HookError::OutOfOffice)?;

        // Tells wallets and programs to pass the market account along with every transfer.
        let extra_accounts = [ExtraAccountMeta::new_with_pubkey(&market.key(), false, false)
            .map_err(|_| HookError::ExtraAccountsSetup)?];
        ExtraAccountMetaList::init::<ExecuteInstruction>(
            &mut ctx.accounts.extra_accounts.try_borrow_mut_data()?,
            &extra_accounts,
        )
        .map_err(|_| HookError::ExtraAccountsSetup)?;

        emit!(Hired { mint: ctx.accounts.mint.key() });
        Ok(())
    }

    /// Called by Token-2022 on every transfer. The discriminator is fixed by the interface.
    #[instruction(discriminator = &[105, 37, 101, 197, 75, 251, 102, 26])]
    pub fn execute(ctx: Context<Execute>, _amount: u64) -> Result<()> {
        open_session(now(&ctx.accounts.market)?, &ctx.accounts.market.special_days)
            .ok_or(HookError::OutOfOffice)?;
        Ok(())
    }
}

/// The hook's idea of the current time.
fn now(market: &Market) -> Result<i64> {
    Ok(Clock::get()?.unix_timestamp + market.clock_offset)
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy)]
pub struct SpecialDayUpdate {
    pub day: u32,
    pub close_minute: Option<u16>,
}

#[event]
pub struct Hired {
    pub mint: Pubkey,
}

#[derive(Accounts)]
pub struct InitializeMarket<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + Market::INIT_SPACE, seeds = [MARKET_SEED], bump)]
    pub market: Account<'info, Market>,
    #[account(
        seeds = [crate::ID.as_ref()],
        bump,
        seeds::program = anchor_lang::solana_program::bpf_loader_upgradeable::ID,
        constraint = program_data.upgrade_authority_address == Some(admin.key()) @ HookError::NotUpgradeAuthority,
    )]
    pub program_data: Account<'info, ProgramData>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminOnly<'info> {
    pub admin: Signer<'info>,
    #[account(mut, has_one = admin, seeds = [MARKET_SEED], bump = market.bump)]
    pub market: Account<'info, Market>,
}

#[derive(Accounts)]
pub struct Hire<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// Signs so nobody can set up someone else's token first and block its launch.
    pub mint: Signer<'info>,
    #[account(seeds = [MARKET_SEED], bump = market.bump)]
    pub market: Account<'info, Market>,
    /// CHECK: created here and filled with the interface's account list.
    #[account(init, payer = payer, space = EXTRA_ACCOUNTS_SIZE, seeds = [EXTRA_ACCOUNTS_SEED, mint.key().as_ref()], bump)]
    pub extra_accounts: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

/// Account order is fixed by the transfer hook interface.
#[derive(Accounts)]
pub struct Execute<'info> {
    /// CHECK: checked by Token-2022.
    pub source: UncheckedAccount<'info>,
    /// CHECK: checked by Token-2022.
    pub mint: UncheckedAccount<'info>,
    /// CHECK: checked by Token-2022.
    pub destination: UncheckedAccount<'info>,
    /// CHECK: checked by Token-2022.
    pub owner: UncheckedAccount<'info>,
    /// CHECK: this program owns it only if `hire` set up the mint.
    #[account(
        seeds = [EXTRA_ACCOUNTS_SEED, mint.key().as_ref()],
        bump,
        owner = crate::ID @ HookError::NotHired,
    )]
    pub extra_accounts: UncheckedAccount<'info>,
    #[account(seeds = [MARKET_SEED], bump = market.bump)]
    pub market: Account<'info, Market>,
}

#[error_code]
pub enum HookError {
    #[msg("Out of office. Back at 9 a.m. Eastern on the next work day")]
    OutOfOffice,
    #[msg("This token was never hired")]
    NotHired,
    #[msg("Only future dates can be changed")]
    DateNotInFuture,
    #[msg("Close time must be 0 (closed) or between 9:01 and 16:59 Eastern")]
    InvalidCloseTime,
    #[msg("The special day list is full")]
    TooManySpecialDays,
    #[msg("Only the program's upgrade authority can do this")]
    NotUpgradeAuthority,
    #[msg("Only local test builds can change the clock")]
    LocalnetOnly,
    #[msg("Could not write the extra accounts list")]
    ExtraAccountsSetup,
}
