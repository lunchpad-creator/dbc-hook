#!/usr/bin/env bash
# Starts a fresh local Solana with the hook (localnet build), Meteora DBC and Meteora DAMM v2.
# Everything is wiped on each start. Then run `npm run localnet:setup`.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p keys
[ -f keys/localnet-admin.json ] || solana-keygen new --no-bip39-passphrase --silent -o keys/localnet-admin.json
ADMIN=$(solana-keygen pubkey keys/localnet-admin.json)
[ -f tests/fixtures/dbc.so ] && [ -f tests/fixtures/damm_v2.so ] || ./scripts/fixtures.sh
HOOK=$(solana-keygen pubkey target/deploy/market_hours_hook-keypair.json)
# --limit-blockstore-size keeps about an hour of history instead of the default ~10 minutes, so an app that was briefly off can catch up.
exec solana-test-validator --reset --quiet --ledger .localnet --limit-blockstore-size 5000000 \
  --upgradeable-program "$HOOK" target/localnet/market_hours_hook.so "$ADMIN" \
  --upgradeable-program dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN tests/fixtures/dbc.so none \
  --upgradeable-program cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG tests/fixtures/damm_v2.so none \
  --account Hv8Lmzmnju6m7kcokVKvwqz7QPmdX9XfKjJsXz8RXcjp tests/fixtures/damm-v2-config-1pct.json \
  --account A8gMrEPJkacWkcb3DGwtJwTe16HktSEfvwtuDh2MCtck tests/fixtures/damm-v2-config-custom.json
