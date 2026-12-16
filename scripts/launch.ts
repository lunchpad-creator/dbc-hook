/** npm run launch -- <name> <symbol> <metadata-url> <first-buy-in-SOL> */
import { Keypair, LAMPORTS_PER_SOL, PublicKey, sendAndConfirmTransaction } from "@solana/web3.js";
import BN from "bn.js";
import { launchTx } from "../src/dbc";
import { connection, required, wallet } from "./common";

async function main() {
  const [name, symbol, uri, firstBuy] = process.argv.slice(2);
  if (!(Number(firstBuy) > 0)) throw new Error("Usage: npm run launch -- <name> <symbol> <metadata-url> <first-buy-in-SOL>");

  const mint = Keypair.generate();
  const tx = await launchTx(connection, {
    config: new PublicKey(required("DBC_CONFIG")),
    creator: wallet.publicKey,
    mint: mint.publicKey,
    name,
    symbol,
    uri,
    firstBuyLamports: new BN(Math.round(Number(firstBuy) * LAMPORTS_PER_SOL)),
  });
  console.log("Launched", mint.publicKey.toBase58(), await sendAndConfirmTransaction(connection, tx, [wallet, mint]));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
