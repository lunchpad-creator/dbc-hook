#!/usr/bin/env bash
# Downloads Meteora's deployed programs into tests/fixtures/, for the tests and the local chain.
# They aren't kept in this repo, since they're Meteora's builds. Uses devnet unless CLUSTER is set (devnet or mainnet-beta).
set -euo pipefail
cd "$(dirname "$0")/.."
CLUSTER="${CLUSTER:-devnet}"
mkdir -p tests/fixtures
# Meteora Dynamic Bonding Curve
solana program dump -u "$CLUSTER" dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN tests/fixtures/dbc.so
# Meteora DAMM v2, where tokens move when their curve completes
solana program dump -u "$CLUSTER" cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG tests/fixtures/damm_v2.so
echo "Downloaded Meteora's programs from $CLUSTER."
