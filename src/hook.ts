/** Client for the 9-to-5 hook program. */
import { Program } from "@anchor-lang/core";
import { type AccountMeta, type Connection, PublicKey, SystemProgram } from "@solana/web3.js";
import calendar from "../calendar.json";
import idl from "../target/idl/market_hours_hook.json";
import type { MarketHoursHook } from "../target/types/market_hours_hook";

export const HOOK_PROGRAM_ID = new PublicKey(idl.address);

const BPF_LOADER_UPGRADEABLE = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const pda = (seeds: (string | PublicKey)[], program = HOOK_PROGRAM_ID) =>
  PublicKey.findProgramAddressSync(
    seeds.map((s) => (typeof s === "string" ? Buffer.from(s) : s.toBuffer())),
    program,
  )[0];

export const MARKET = pda(["market"]);
export const PROGRAM_DATA = pda([HOOK_PROGRAM_ID], BPF_LOADER_UPGRADEABLE);
export const extraAccountsAddress = (mint: PublicKey) => pda(["extra-account-metas", mint]);

export function hookProgram(connection: Connection) {
  return new Program<MarketHoursHook>(idl as MarketHoursHook, { connection });
}

/** The accounts every transfer of `mint` must include, in the order Token-2022 expects. */
export function hookAccounts(mint: PublicKey): AccountMeta[] {
  return [MARKET, HOOK_PROGRAM_ID, extraAccountsAddress(mint)].map((pubkey) => ({
    pubkey,
    isSigner: false,
    isWritable: false,
  }));
}

/** Sets up `mint` so it can trade. Signed by `payer` and `mint`, between 9 and 5 Eastern. */
export function hireIx(connection: Connection, accounts: { payer: PublicKey; mint: PublicKey }) {
  return hookProgram(connection)
    .methods.hire()
    .accountsStrict({
      ...accounts,
      market: MARKET,
      extraAccounts: extraAccountsAddress(accounts.mint),
      systemProgram: SystemProgram.programId,
    })
    .instruction();
}

export const daysSinceEpoch = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

/** calendar.json in the program's format, future dates only. */
export function upcomingSpecialDays(now = new Date()) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now);
  return Object.entries(calendar)
    .filter(([date]) => date > today)
    .map(([date, close]) => {
      const [hour, minute] = close.split(":").map(Number);
      return { day: daysSinceEpoch(date), closeMinute: close === "closed" ? 0 : hour * 60 + minute };
    });
}
