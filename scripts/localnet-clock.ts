/**
 * Shifts the local hook's clock so you can test any time of day.
 *   npm run localnet:clock -- open     a work day at 11 a.m. Eastern
 *   npm run localnet:clock -- closed   the same day at 8 p.m.
 *   npm run localnet:clock -- now      the real time
 */
import { SYSVAR_CLOCK_PUBKEY } from "@solana/web3.js";
import BN from "bn.js";
import calendar from "../calendar.json";
import { hookProgram, MARKET } from "../src/hook";
import { connection, localKey, requireLocalnet, run, send } from "./local";

const daysOff: Record<string, string> = calendar;

/** Today, or the next day the office opens, as YYYY-MM-DD in Eastern time. */
function nextWorkDay() {
  for (let days = 0; ; days++) {
    const date = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(Date.now() + days * 86_400_000);
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !daysOff[date]) return date;
  }
}

/** `hour` o'clock Eastern on `date`. */
function eastern(date: string, hour: number) {
  const winter = Date.parse(`${date}T${String(hour).padStart(2, "0")}:00:00-05:00`);
  const shown = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(winter));
  return shown === hour ? winter : winter - 3_600_000;
}

/**
 * The chain's own time, which the hook reads. A local validator's clock stops while the computer sleeps,
 * so it can be hours behind the real time.
 */
async function chainTime() {
  const clock = await connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY, "confirmed");
  if (!clock) throw new Error("Couldn't read the chain's clock.");
  return Number(clock.data.readBigInt64LE(32)) * 1000; // unix_timestamp comes after slot, epoch_start_timestamp, epoch and leader_schedule_epoch
}

run(async () => {
  const when = process.argv[2];
  if (!["open", "closed", "now"].includes(when)) throw new Error("Usage: npm run localnet:clock -- open | closed | now");
  await requireLocalnet();
  const admin = localKey("localnet-admin").keypair;
  const target = when === "now" ? Date.now() : eastern(nextWorkDay(), when === "open" ? 11 : 20);
  // The shift is from the chain's time, not this computer's, so the hook ends up at exactly `target`.
  const offset = Math.round((target - (await chainTime())) / 1000);
  const tx = await hookProgram(connection).methods.setClockOffset(new BN(offset)).accountsStrict({ admin: admin.publicKey, market: MARKET }).transaction();
  await send(tx, [admin]);
  console.log(`The local hook now thinks it's ${new Date(target).toLocaleString("en-US", { timeZone: "America/New_York" })} Eastern.`);
});
