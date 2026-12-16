# Lunchpad

https://lunchpad.fun

**Every token starts with a 9-to-5. The good ones quit.**

This is the Token-2022 transfer hook behind a Meteora DBC launchpad. While a token is on its bonding curve:

- It can only be launched, bought, sold or sent Monday to Friday, 9:00-17:00 Eastern, minus holidays and half days.

When the curve completes, Meteora removes the hook and the token trades normally, 24/7.

## Build and test

```bash
npm install
npm run fixtures
npm run build
npm test
```

The tests run Meteora's real DBC program on a simulated chain. `npm run fixtures` downloads it, and DAMM v2, from devnet with `solana program dump`, into `tests/fixtures/`. They're Meteora's builds, so they aren't kept in this repo. Run it again to test against Meteora's latest version, or with `CLUSTER=mainnet-beta` to use mainnet's.

## Run it locally

The chain keeps running, so give it its own terminal.

```bash
npm run localnet
```

Builds the hook's localnet version, then starts a fresh local Solana with it, Meteora DBC and Meteora DAMM v2. It's wiped each time it starts.

```bash
npm run localnet:setup
```

Creates the market, the holidays and a launch config. It saves what an app needs to connect (the RPC address, the launch config, the keeper key) in `target/localnet/setup.json`.

```bash
npm run localnet:clock -- open
```

Makes the hook think it's 11 a.m. on a work day, so you can trade whenever you like. Use `closed` to test after hours, and `now` for the real time.

Meteora's keeper moves tokens to their DAMM v2 pool when the curve completes. There's no keeper on a local chain, so an app has to do it, using the keeper key in `setup.json`.

## Deploy to devnet

1. Copy `.env.example` to `.env` and set `KEYPAIR` to a devnet wallet with about 3 SOL from https://faucet.solana.com.
2. Deploy: `solana program deploy target/deploy/market_hours_hook.so --program-id target/deploy/market_hours_hook-keypair.json --keypair <KEYPAIR> -u devnet`
3. `npm run setup`, then add the `DBC_CONFIG` it prints to `.env`.
4. Between 9 and 5 Eastern on a work day: `npm run launch -- "My Token" MYT https://example.com/t.json 0.1`

Back up `target/deploy/market_hours_hook-keypair.json`. It sets the program's address, and git ignores it.

## Where things are

| File | What it does |
|---|---|
| `programs/market-hours-hook/src/lib.rs` | The hook, launching and admin instructions |
| `programs/market-hours-hook/src/hours.rs` | The 9-to-5 and daylight saving |
| `calendar.json` | Days off (NYSE holidays and half days) through 2028 |
| `src/dbc.ts` | Launch economics (fees, curve, LP split) and the launch transaction |
| `src/hook.ts` | Client for the hook |
| `scripts/localnet*` | Running it on a local chain |

## Known limits

- **Holidays run out after 2028.** Without an update, later holidays count as normal work days.

## License

MIT, © 2026 Lunchpad.fun. See [LICENSE](LICENSE).
