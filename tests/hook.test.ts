import assert from "node:assert/strict";
import { test } from "node:test";
import { deriveDbcPoolAddress, DynamicBondingCurveClient, SwapMode } from "@meteora-ag/dynamic-bonding-curve-sdk";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
  getMint,
  getTransferHook,
  NATIVE_MINT,
  TOKEN_2022_PROGRAM_ID,
  unpackAccount,
} from "@solana/spl-token";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import BN from "bn.js";
import { createConfigTx, launchTx } from "../src/dbc";
import { daysSinceEpoch, hireIx, hookAccounts, hookProgram, MARKET, PROGRAM_DATA } from "../src/hook";
import { createWorld } from "./svm";

const THU_OPEN = "2026-12-10T09:00:00-05:00";
const THU_NOON = "2026-12-10T12:00:00-05:00";
const THU_CLOSE = "2026-12-10T17:00:00-05:00";

const sol = (amount: number) => new BN(amount * LAMPORTS_PER_SOL);

/** A deployed launchpad at Thursday noon. */
async function setup({ thresholdSol = 55 } = {}) {
  const world = createWorld();
  const { connection, send } = world;
  const admin = world.fund();
  const creator = world.fund();
  const program = hookProgram(connection);
  const dbc = new DynamicBondingCurveClient(connection, "confirmed");

  world.setTime(THU_NOON);
  world.setUpgradeAuthority(admin.publicKey);
  const initialize = (signer: Keypair) =>
    program.methods
      .initializeMarket()
      .accountsStrict({ admin: signer.publicKey, market: MARKET, programData: PROGRAM_DATA, systemProgram: SystemProgram.programId })
      .transaction();
  const intruderInit = await initialize(creator);
  assert.throws(() => send(intruderInit, creator), /NotUpgradeAuthority/);
  send(await initialize(admin), admin);

  const config = Keypair.generate();
  send(await createConfigTx(connection, { config: config.publicKey, partner: admin.publicKey, thresholdSol }), admin, config);

  async function launch() {
    const mint = Keypair.generate();
    const tx = await launchTx(connection, {
      config: config.publicKey,
      creator: creator.publicKey,
      mint: mint.publicKey,
      name: "A name that uses all 32 letters!",
      symbol: "TENLETTERS",
      uri: `https://example.com/${"x".repeat(60)}.json`,
      firstBuyLamports: sol(0.1),
    });
    const size = send(tx, creator, mint);
    return { mint: mint.publicKey, pool: deriveDbcPoolAddress(NATIVE_MINT, mint.publicKey, config.publicKey), size };
  }

  async function swap(pool: PublicKey, sell: boolean, amountIn: BN, swapMode: SwapMode.ExactIn | SwapMode.PartialFill = SwapMode.ExactIn) {
    const tx = await dbc.pool.swap2WithTransferHook({
      owner: creator.publicKey,
      pool,
      swapBaseForQuote: sell,
      swapMode,
      amountIn,
      minimumAmountOut: new BN(0),
      referralTokenAccount: null,
    });
    send(tx, creator);
  }

  const ata = (mint: PublicKey, owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true, TOKEN_2022_PROGRAM_ID);

  async function transfer(mint: PublicKey, accounts = hookAccounts(mint)) {
    const to = world.fund().publicKey;
    const ix = createTransferCheckedInstruction(
      ata(mint, creator.publicKey), mint, ata(mint, to), creator.publicKey, 1_000_000n, 6, [], TOKEN_2022_PROGRAM_ID,
    );
    ix.keys.push(...accounts);
    const tx = new Transaction().add(
      createAssociatedTokenAccountIdempotentInstruction(creator.publicKey, ata(mint, to), to, mint, TOKEN_2022_PROGRAM_ID),
      ix,
    );
    send(tx, creator);
  }

  async function balance(mint: PublicKey) {
    const key = ata(mint, creator.publicKey);
    return unpackAccount(key, await connection.getAccountInfo(key), TOKEN_2022_PROGRAM_ID).amount;
  }

  return { ...world, admin, creator, config: config.publicKey, program, dbc, launch, swap, transfer, balance };
}

type Env = Awaited<ReturnType<typeof setup>>;

const SELL_AMOUNT = new BN(1_000_000_000);

async function assertTradable(env: Env, token: { mint: PublicKey; pool: PublicKey }) {
  await env.swap(token.pool, false, sol(0.05));
  await env.swap(token.pool, true, SELL_AMOUNT);
  await env.transfer(token.mint);
}

async function assertFrozen(env: Env, token: { mint: PublicKey; pool: PublicKey }) {
  await assert.rejects(env.swap(token.pool, false, sol(0.05)), /OutOfOffice/);
  await assert.rejects(env.swap(token.pool, true, SELL_AMOUNT), /OutOfOffice/);
  await assert.rejects(env.transfer(token.mint), /OutOfOffice/);
}

test("launch, buy, sell and transfer work from 9 to 5", async () => {
  const env = await setup();
  const token = await env.launch();
  assert.ok(token.size <= 1232);
  assert.ok((await env.balance(token.mint)) > 0n, "the first buy delivered tokens");
  await assertTradable(env, token);
});

test("everything is frozen after hours and resumes at 9 a.m. on the next work day", async () => {
  const env = await setup();
  const token = await env.launch();

  for (const closed of [
    THU_CLOSE,
    "2026-12-11T08:59:59-05:00",
    "2026-12-12T12:00:00-05:00", // Saturday
    "2026-12-13T12:00:00-05:00", // Sunday
  ]) {
    env.setTime(closed);
    await assertFrozen(env, token);
    await assert.rejects(env.launch(), /OutOfOffice/);
  }

  env.setTime("2026-12-14T09:00:00-05:00"); // Monday
  await assertTradable(env, token);
});

test("holidays and half days are respected, and only future dates can change", async () => {
  const env = await setup();
  const token = await env.launch();
  const setDays = async (signer: Keypair, date: string, closeMinute: number | null) =>
    env.send(
      await env.program.methods
        .setSpecialDays([{ day: daysSinceEpoch(date), closeMinute }])
        .accountsStrict({ admin: signer.publicKey, market: MARKET })
        .transaction(),
      signer,
    );

  await assert.rejects(setDays(env.admin, "2026-12-10", 0), /DateNotInFuture/);
  await assert.rejects(setDays(env.creator, "2026-12-25", 0), /ConstraintHasOne/);
  await assert.rejects(setDays(env.admin, "2026-12-24", 17 * 60), /InvalidCloseTime/);
  await setDays(env.admin, "2026-12-24", 13 * 60);
  await setDays(env.admin, "2026-12-25", 0);

  env.setTime("2026-12-24T12:59:59-05:00");
  await assertTradable(env, token);
  env.setTime("2026-12-24T13:00:00-05:00");
  await assertFrozen(env, token);
  env.setTime("2026-12-25T12:00:00-05:00");
  await assertFrozen(env, token);
});

test("the real build refuses to shift its clock", async () => {
  const env = await setup();
  const tx = await env.program.methods.setClockOffset(new BN(3600)).accountsStrict({ admin: env.admin.publicKey, market: MARKET }).transaction();
  assert.throws(() => env.send(tx, env.admin), /LocalnetOnly/);
});

test("anyone can launch, as many times as they like", async () => {
  const env = await setup();
  env.setTime(THU_OPEN);
  for (let i = 0; i < 12; i++) await env.launch();
  env.setTime("2026-12-10T16:59:59-05:00");
  await env.launch();
});

test("nobody can block a launch by setting up someone else's token first", async () => {
  const env = await setup();
  const tx = new Transaction().add(
    await hireIx(env.connection, { payer: env.creator.publicKey, mint: Keypair.generate().publicKey }),
  );
  tx.instructions[0].keys.forEach((key) => {
    if (!key.pubkey.equals(env.creator.publicKey)) key.isSigner = false; // leave out the mint's signature
  });
  assert.throws(() => env.send(tx, env.creator), /AccountNotSigner/);
});

test("a token launched directly on Meteora, without being hired, can't be bought", async () => {
  const env = await setup();
  const mint = Keypair.generate();
  const tx = await launchTx(env.connection, {
    config: env.config,
    creator: env.creator.publicKey,
    mint: mint.publicKey,
    name: "Bypass",
    symbol: "BYPASS",
    uri: "https://example.com/bypass.json",
    firstBuyLamports: sol(0.1),
  });
  tx.instructions.shift(); // skip `hire` but still pass all the hook's accounts
  assert.throws(() => env.send(tx, env.creator, mint), /InvalidAccountData/);

  // Calling the hook directly, in case Token-2022 rejected it before the hook ran.
  const unused = Keypair.generate().publicKey;
  const [market, , extraAccounts] = hookAccounts(mint.publicKey).map((account) => account.pubkey);
  const direct = await env.program.methods
    .execute(new BN(1))
    .accountsStrict({ source: unused, mint: mint.publicKey, destination: unused, owner: unused, extraAccounts, market })
    .transaction();
  assert.throws(() => env.send(direct, env.creator), /NotHired/);
});

test("leaving out or swapping the hook's accounts doesn't get around it", async () => {
  const env = await setup();
  const token = await env.launch();
  const other = await env.launch();
  await assert.rejects(env.transfer(token.mint, []), /MissingAccount/);
  await assert.rejects(env.transfer(token.mint, hookAccounts(token.mint).slice(0, 2)), /AccountNotEnoughKeys/);
  await assert.rejects(env.transfer(token.mint, hookAccounts(other.mint)), /AccountNotEnoughKeys/);
});

test("the launchpad and creator can claim fees after hours", async () => {
  const env = await setup();
  const token = await env.launch();
  await env.swap(token.pool, false, sol(1));
  env.setTime(THU_CLOSE);
  const max = new BN("18446744073709551615");
  const claim = { pool: token.pool, maxBaseAmount: max, maxQuoteAmount: max };
  const { admin, creator } = env;
  env.send(
    await env.dbc.partner.claimPartnerTradingFee2({ ...claim, feeClaimer: admin.publicKey, payer: admin.publicKey, receiver: admin.publicKey }),
    admin,
  );
  env.send(
    await env.dbc.creator.claimCreatorTradingFee2({ ...claim, creator: creator.publicKey, payer: creator.publicKey, receiver: creator.publicKey }),
    creator,
  );
});

test("after the curve completes the hook is gone and the token moves at any hour", async () => {
  const env = await setup();
  const token = await env.launch();
  env.setTime("2026-12-10T12:30:00-05:00"); // mid-afternoon, well into the shift
  await env.swap(token.pool, false, sol(100), SwapMode.PartialFill);
  assert.equal(await env.dbc.state.getPoolQuoteTokenCurveProgress(token.pool), 1);
  // It quits at exactly 55 SOL raised; the rest of the 100 SOL buy is left unspent.
  const pool = await env.dbc.state.getPool(token.pool);
  assert.equal(pool?.poolState.quoteReserve.toString(), sol(55).toString());

  const hook = getTransferHook(await getMint(env.connection, token.mint, undefined, TOKEN_2022_PROGRAM_ID));
  assert.ok(!hook || hook.programId.equals(PublicKey.default));
  env.setTime("2026-12-12T03:00:00-05:00");
  await env.transfer(token.mint, []);
});

test("a trade pays 2.5%: 0.5% to Meteora, 1.24% to the platform, 0.76% to the creator", async () => {
  const env = await setup();
  const token = await env.launch();
  env.setTime("2026-12-10T12:30:00-05:00"); // mid-afternoon, well into the shift
  const fees = async () => {
    const { poolState } = (await env.dbc.state.getPool(token.pool))!;
    return [poolState.protocolQuoteFee, poolState.partnerQuoteFee, poolState.creatorQuoteFee].map((fee) => Number(fee.toString()));
  };
  const [protocolBefore, partnerBefore, creatorBefore] = await fees();
  await env.swap(token.pool, false, sol(10));
  const [protocolAfter, partnerAfter, creatorAfter] = await fees();
  const [protocol, partner, creator] = [protocolAfter - protocolBefore, partnerAfter - partnerBefore, creatorAfter - creatorBefore];
  const total = protocol + partner + creator;

  // 2.5% of 10 SOL, give or take the small dynamic fee on top.
  assert.ok(total >= 0.25 * LAMPORTS_PER_SOL && total < 0.26 * LAMPORTS_PER_SOL, `total fee ${total}`);
  assert.ok(Math.abs(protocol / total - 0.2) < 0.001, `Meteora's share ${protocol / total}`);
  assert.ok(Math.abs(partner / total - 0.8 * 0.62) < 0.001, `platform's share ${partner / total}`);
  assert.ok(Math.abs(creator / total - 0.8 * 0.38) < 0.001, `creator's share ${creator / total}`);
});

test("there's no sniper tax: a buy seconds after launch pays the same 2.5%", async () => {
  const env = await setup();
  const token = await env.launch();
  const totalFee = async () => {
    const { poolState } = (await env.dbc.state.getPool(token.pool))!;
    return Number(poolState.protocolQuoteFee.add(poolState.partnerQuoteFee).add(poolState.creatorQuoteFee).toString());
  };
  const before = await totalFee();
  await env.swap(token.pool, false, sol(1)); // same second as the launch
  const fee = (await totalFee()) - before;
  assert.ok(fee >= 0.025 * LAMPORTS_PER_SOL && fee < 0.026 * LAMPORTS_PER_SOL, `fee on a 1 SOL buy: ${fee / LAMPORTS_PER_SOL} SOL`);
});
