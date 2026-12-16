/** Run once after deploying: creates the market, loads the holidays, and creates the DBC config. */
import { Keypair, sendAndConfirmTransaction, SystemProgram } from "@solana/web3.js";
import { createConfigTx } from "../src/dbc";
import { hookProgram, MARKET, PROGRAM_DATA, upcomingSpecialDays } from "../src/hook";
import { connection, wallet } from "./common";

async function main() {
  const program = hookProgram(connection);
  const admin = wallet.publicKey;

  if (!(await connection.getAccountInfo(MARKET))) {
    const tx = await program.methods
      .initializeMarket()
      .accountsStrict({ admin, market: MARKET, programData: PROGRAM_DATA, systemProgram: SystemProgram.programId })
      .transaction();
    await sendAndConfirmTransaction(connection, tx, [wallet]);
    console.log("Market created");
  }

  const days = await program.methods
    .setSpecialDays(upcomingSpecialDays())
    .accountsStrict({ admin, market: MARKET })
    .transaction();
  await sendAndConfirmTransaction(connection, days, [wallet]);
  console.log("Holidays loaded");

  const config = Keypair.generate();
  const tx = await createConfigTx(connection, {
    config: config.publicKey,
    partner: admin,
    thresholdSol: Number(process.env.THRESHOLD_SOL || 55),
  });
  await sendAndConfirmTransaction(connection, tx, [wallet, config]);
  console.log(`Add to .env:\nDBC_CONFIG=${config.publicKey.toBase58()}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
