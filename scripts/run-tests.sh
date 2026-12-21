#!/usr/bin/env bash
set -euo pipefail
dotnet build Cerebro.csproj
tests=()
for f in tests/*.mjs; do
    if [[ "$f" != tests/flow.mjs ]]; then tests+=("$f"); fi
done
node --test "${tests[@]}"
node scripts/sql-test.mjs
node scripts/sql-test.mjs dotnet run --project tests/Tenancy
