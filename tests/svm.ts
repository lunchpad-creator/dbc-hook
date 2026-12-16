import fs from "node:fs";
/** An in-process Solana with the real DBC program, our hook, and a clock the tests control. */
import { DYNAMIC_BONDING_CURVE_PROGRAM_ID } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { address, getTransactionDecoder, lamports } from "@solana/kit";
import { type AccountInfo, Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, type Transaction } from "@solana/web3.js";
import { FailedTransactionMetadata, LiteSVM } from "litesvm";
import { HOOK_PROGRAM_ID, PROGRAM_DATA } from "../src/hook";

const kit = (key: PublicKey) => address(key.toBase58());

/** web3.js Connection that reads from LiteSVM, so the SDKs work unchanged. */
class SvmConnection extends Connection {
  constructor(private svm: LiteSVM) {
    super("http://127.0.0.1:1", "confirmed");
  }
  private read(key: PublicKey): AccountInfo<Buffer> | null {
    const account = this.svm.getAccount(kit(key));
    if (!account.exists) return null;
    return {
      data: Buffer.from(account.data),
      executable: account.executable,
      lamports: Number(account.lamports),
      owner: new PublicKey(account.programAddress),
    };
  }
  private wrap<T>(value: T) {
    return { context: { slot: Number(this.svm.getClock().slot) }, value };
  }
  override getAccountInfo = async (key: PublicKey) => this.read(key);
  override getAccountInfoAndContext = async (key: PublicKey) => this.wrap(this.read(key));
  override getMultipleAccountsInfo = async (keys: PublicKey[]) => keys.map((key) => this.read(key));
  override getMultipleAccountsInfoAndContext = async (keys: PublicKey[]) => this.wrap(keys.map((key) => this.read(key)));
  override getMinimumBalanceForRentExemption = async (size: number) =>
    Number(this.svm.minimumBalanceForRentExemption(BigInt(size)));
  override getEpochInfo = async () => ({ epoch: 0, slotIndex: 0, slotsInEpoch: 432_000, absoluteSlot: 0 });
}

export function createWorld() {
  const svm = new LiteSVM().withNativeMints();
  if (!fs.existsSync("tests/fixtures/dbc.so")) throw new Error("Meteora's DBC program is missing. Run `npm run fixtures` first.");
  svm.addProgramFromFile(kit(DYNAMIC_BONDING_CURVE_PROGRAM_ID), "tests/fixtures/dbc.so");
  svm.addProgramFromFile(kit(HOOK_PROGRAM_ID), "target/deploy/market_hours_hook.so");
  const connection = new SvmConnection(svm);

  function fund() {
    const keypair = Keypair.generate();
    svm.airdrop(kit(keypair.publicKey), lamports(BigInt(1_000 * LAMPORTS_PER_SOL)));
    return keypair;
  }

  /** Records `authority` as the hook's upgrade authority, as a real deploy would. */
  function setUpgradeAuthority(authority: PublicKey) {
    const header = Buffer.alloc(45);
    header.writeUInt32LE(3, 0); // ProgramData
    header[12] = 1; // has an upgrade authority
    authority.toBuffer().copy(header, 13);
    svm.setAccount({
      address: kit(PROGRAM_DATA),
      data: header,
      executable: false,
      lamports: lamports(BigInt(LAMPORTS_PER_SOL)),
      programAddress: address("BPFLoaderUpgradeab1e11111111111111111111111"),
      space: 45n,
    });
  }

  /** Sets the clock, e.g. setTime("2026-12-10T09:30:00-05:00"). */
  function setTime(iso: string) {
    const clock = svm.getClock();
    clock.unixTimestamp = BigInt(Date.parse(iso) / 1000);
    svm.setClock(clock);
  }

  /** Sends a transaction and returns its size in bytes. Throws with the program logs on failure. */
  function send(tx: Transaction, ...signers: Keypair[]) {
    svm.expireBlockhash();
    tx.recentBlockhash = svm.latestBlockhash();
    tx.feePayer = signers[0].publicKey;
    tx.sign(...signers);
    const bytes = tx.serialize();
    const result = svm.sendTransaction(getTransactionDecoder().decode(bytes));
    if (result instanceof FailedTransactionMetadata) {
      throw new Error(`${result.err()}\n${result.meta().logs().join("\n")}`);
    }
    return bytes.length;
  }

  return { connection, fund, setUpgradeAuthority, setTime, send };
}
