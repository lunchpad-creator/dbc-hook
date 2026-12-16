/** Shared helpers for the localnet scripts. */
import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair, LAMPORTS_PER_SOL, sendAndConfirmTransaction, type Transaction } from "@solana/web3.js";

export const RPC_URL = "http://127.0.0.1:8899";
export const connection = new Connection(RPC_URL, "confirmed");
export const ROOT = path.resolve(__dirname, "..");

/** Loads keys/<name>.json, creating it on first use. */
export function localKey(name: string) {
  const file = path.join(ROOT, "keys", `${name}.json`);
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(Array.from(Keypair.generate().secretKey)), { mode: 0o600 });
  }
  return { keypair: Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8")))), file };
}

export async function fund(keypair: Keypair, sol = 100) {
  if ((await connection.getBalance(keypair.publicKey)) >= sol * LAMPORTS_PER_SOL) return;
  const signature = await connection.requestAirdrop(keypair.publicKey, sol * LAMPORTS_PER_SOL);
  await connection.confirmTransaction(signature, "confirmed");
}

export const send = (tx: Transaction, signers: Keypair[]) => sendAndConfirmTransaction(connection, tx, signers, { commitment: "confirmed" });

export async function requireLocalnet() {
  try {
    await connection.getVersion();
  } catch {
    throw new Error("No local chain at 127.0.0.1:8899. Start it with `npm run localnet` in another terminal.");
  }
}

export function run(main: () => Promise<void>) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
