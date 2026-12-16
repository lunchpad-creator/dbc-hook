use anchor_lang::prelude::*;

pub const MAX_SPECIAL_DAYS: usize = 64;

/// Global settings. One per program.
#[account]
#[derive(InitSpace)]
pub struct Market {
    /// Can change the holiday list.
    pub admin: Pubkey,
    pub bump: u8,
    /// Seconds added to the real time. Always 0 outside localnet builds.
    pub clock_offset: i64,
    #[max_len(MAX_SPECIAL_DAYS)]
    pub special_days: Vec<SpecialDay>,
}

/// A holiday or early close.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, InitSpace)]
pub struct SpecialDay {
    /// Eastern date, as days since 1970-01-01.
    pub day: u32,
    /// Minutes after midnight Eastern. 0 = closed all day, 780 = closes at 1 p.m.
    pub close_minute: u16,
}
