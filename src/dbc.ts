/** The Meteora DBC side: your launch economics, and the launch transaction. */
import {
  AccountsType,
  ActivationType,
  BaseFeeMode,
  buildCurve,
  CollectFeeMode,
  DammV2DynamicFeeMode,
  DynamicBondingCurveClient,
  MigratedCollectFeeMode,
  MigrationFeeOption,
  MigrationOption,
  TokenAuthorityOption,
  TokenDecimal,
  TokenType,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { NATIVE_MINT } from "@solana/spl-token";
import { type Connection, type PublicKey, Transaction } from "@solana/web3.js";
import BN from "bn.js";
import { HOOK_PROGRAM_ID, hireIx, hookAccounts } from "./hook";

/**
 * Fees: 2.5% a trade, of which Meteora keeps 20% (0.5%). The other 2% is split 62% to the platform (1.24%) and 38% to
 * the creator (0.76%). Meteora only takes whole-number splits, so 1.25 / 0.75 can't be exact.
 * After a token quits, its Meteora pool also charges 2.5%, and the same 62 / 38 split comes from who owns its locked
 * liquidity. A config can't be changed once created: new fees need a new config, and old tokens keep theirs.
 */
export const TRADING_FEE_BPS = 250;
export const CREATOR_SHARE_PERCENT = 38;

/** Starting values, not decisions. A config can't be changed once created. */
export function launchConfig({ thresholdSol = 55 } = {}) {
  return buildCurve({
    token: {
      tokenType: TokenType.Token2022, // required for hooks
      tokenBaseDecimal: TokenDecimal.SIX,
      tokenQuoteDecimal: TokenDecimal.NINE,
      tokenAuthorityOption: TokenAuthorityOption.Immutable,
      totalTokenSupply: 1_000_000_000,
      leftover: 0,
    },
    fee: {
      // A flat 2.5% from the first trade: no anti-sniper fee.
      baseFeeParams: {
        baseFeeMode: BaseFeeMode.FeeSchedulerLinear,
        feeSchedulerParam: { startingFeeBps: TRADING_FEE_BPS, endingFeeBps: TRADING_FEE_BPS, numberOfPeriod: 0, totalDuration: 0 },
      },
      dynamicFeeEnabled: true,
      collectFeeMode: CollectFeeMode.QuoteToken,
      creatorTradingFeePercentage: CREATOR_SHARE_PERCENT, // of what's left after Meteora's 20%; the platform gets the rest
      poolCreationFee: 0,
      enableFirstSwapWithMinFee: true, // the creator's bundled buy pays the base fee (the same 2.5%, now the fee is flat)
    },
    migration: {
      migrationOption: MigrationOption.MET_DAMM_V2,
      // The new pool charges the same 2.5%, in SOL only. Meteora's presets stop at 1% and 2%, so it's custom.
      migrationFeeOption: MigrationFeeOption.Customizable,
      migratedPoolFee: { collectFeeMode: MigratedCollectFeeMode.QuoteToken, dynamicFee: DammV2DynamicFeeMode.Enabled, poolFeeBps: TRADING_FEE_BPS },
      migrationFee: { feePercentage: 0, creatorFeePercentage: 0 },
    },
    liquidityDistribution: {
      // Locked forever, split like the trading fees, so the pool's fees after quitting go 62 / 38 too.
      partnerLiquidityPercentage: 0,
      partnerPermanentLockedLiquidityPercentage: 100 - CREATOR_SHARE_PERCENT,
      creatorLiquidityPercentage: 0,
      creatorPermanentLockedLiquidityPercentage: CREATOR_SHARE_PERCENT,
    },
    lockedVesting: {
      totalLockedVestingAmount: 0,
      numberOfVestingPeriod: 0,
      cliffUnlockAmount: 0,
      totalVestingDuration: 0,
      cliffDurationFromMigrationTime: 0,
    },
    activationType: ActivationType.Timestamp,
    percentageSupplyOnMigration: 20,
    migrationQuoteThreshold: thresholdSol,
  });
}

export function createConfigTx(
  connection: Connection,
  params: { config: PublicKey; partner: PublicKey; thresholdSol?: number },
) {
  return new DynamicBondingCurveClient(connection, "confirmed").partner.createConfigWithTransferHook({
    ...launchConfig(params),
    config: params.config,
    feeClaimer: params.partner,
    leftoverReceiver: params.partner,
    payer: params.partner,
    quoteMint: NATIVE_MINT,
    transferHookProgram: HOOK_PROGRAM_ID,
  });
}

/**
 * One transaction: hire the token, create it, and make the creator's first buy.
 * Signed by the creator and the mint.
 */
export async function launchTx(
  connection: Connection,
  params: {
    config: PublicKey;
    creator: PublicKey;
    mint: PublicKey;
    name: string;
    symbol: string;
    uri: string;
    firstBuyLamports: BN;
  },
) {
  const { config, creator, mint, name, symbol, uri } = params;
  const transferHookAccounts = hookAccounts(mint);
  const createPool = await new DynamicBondingCurveClient(
    connection,
    "confirmed",
  ).creator.createPoolWithFirstBuyWithTransferHook({
    createPoolParam: { config, baseMint: mint, name, symbol, uri, payer: creator, poolCreator: creator },
    firstBuyParam: {
      buyer: creator,
      buyAmount: params.firstBuyLamports,
      minimumAmountOut: new BN(1), // nobody can trade ahead of it in the same transaction
      referralTokenAccount: null,
      transferHookAccountsInfo: {
        slices: [{ accountsType: AccountsType.TransferHookBase, length: transferHookAccounts.length }],
      },
      transferHookAccounts,
    },
  });
  return new Transaction({ feePayer: creator }).add(
    await hireIx(connection, { payer: creator, mint }),
    createPool,
  );
}
