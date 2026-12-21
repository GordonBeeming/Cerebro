#!/usr/bin/env bash
set -euo pipefail
op whoami >/dev/null
dotnet build AppHost/Cerebro.AppHost.csproj
export Parameters__sqlpassword='op://ai-secrets/Cerebro local SQL/password'
cd AppHost
exec op run -- dotnet bin/Debug/net11.0/Cerebro.AppHost.dll
