import { config as loadEnv } from "dotenv";
loadEnv({ quiet: true });
import fs from "node:fs";
import { Connection, Keypair } from "@solana/web3.js";

export function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} in .env (see .env.example)`);
  return value;
}

export const connection = new Connection(process.env.RPC_URL || "https://api.devnet.solana.com", "confirmed");
export const wallet = Keypair.fromSecretKey(
  Uint8Array.from(JSON.parse(fs.readFileSync(required("KEYPAIR"), "utf8"))),
);
