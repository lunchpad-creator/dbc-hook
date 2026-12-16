/**
 * Sets up a fresh local chain: the market, the holidays and a launch config. Run after `npm run localnet`.
 * Saves what an app needs to talk to it in target/localnet/setup.json.
 */
import fs from "node:fs";
import path from "node:path";
import { deriveDbcPoolAuthority } from "@meteora-ag/dynamic-bonding-curve-sdk";
import { Keypair, LAMPORTS_PER_SOL, SystemProgram } from "@solana/web3.js";
import { createConfigTx } from "../src/dbc";
import { hookProgram, MARKET, PROGRAM_DATA, upcomingSpecialDays } from "../src/hook";
import { connection, fund, localKey, requireLocalnet, ROOT, RPC_URL, run, send } from "./local";

run(async () => {
  await requireLocalnet();
  const admin = localKey("localnet-admin");
  const keeper = localKey("localnet-keeper");
  await fund(admin.keypair);
  await fund(keeper.keypair);
  // Meteora keeps this account topped up on mainnet. It pays for the pools that tokens move to when they quit.
  const poolAuthority = deriveDbcPoolAuthority();
  if ((await connection.getBalance(poolAuthority)) < LAMPORTS_PER_SOL) {
    await connection.confirmTransaction(await connection.requestAirdrop(poolAuthority, 10 * LAMPORTS_PER_SOL), "confirmed");
  }
  const program = hookProgram(connection);
  const adminKey = admin.keypair.publicKey;

  if (!(await connection.getAccountInfo(MARKET))) {
    const tx = await program.methods
      .initializeMarket()
      .accountsStrict({ admin: adminKey, market: MARKET, programData: PROGRAM_DATA, systemProgram: SystemProgram.programId })
      .transaction();
    await send(tx, [admin.keypair]);
  }
  await send(await program.methods.setSpecialDays(upcomingSpecialDays()).accountsStrict({ admin: adminKey, market: MARKET }).transaction(), [admin.keypair]);

  const config = Keypair.generate();
  await send(await createConfigTx(connection, { config: config.publicKey, partner: adminKey }), [admin.keypair, config]);

  const setup = {
    rpcUrl: RPC_URL,
    hookProgram: program.programId.toBase58(),
    market: MARKET.toBase58(),
    admin: adminKey.toBase58(),
    dbcConfig: config.publicKey.toBase58(),
    // Pays to move finished tokens to Meteora DAMM v2, which Meteora's keeper does on mainnet.
    keeperKeypair: keeper.file,
  };
  const file = path.join(ROOT, "target", "localnet", "setup.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(setup, null, 2) + "\n");
  console.log(`Ready. Launch config: ${setup.dbcConfig}`);
  console.log(`Saved in ${path.relative(process.cwd(), file)}.`);
});
