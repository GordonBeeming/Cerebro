#!/usr/bin/env bash
set -euo pipefail
: "${1:?Supply the Azure subscription ID}"
: "${2:?Supply the published image tag}"
export CEREBRO_TAG="$2"
[[ "$#" == 2 ]] || exit 2
export AUTH0_DOMAIN=auth.gordonbeeming.dev
: "${AUTH0_CLIENT_ID:?}" "${AUTH0_OWNER_SUBJECT:?}" "${AUTH0_AUDIENCE:?}"
group=rg-cerebro-dev
[[ "$(az group show --subscription "$1" -n "$group" --query tags.environment -o tsv)" == prod ]] || exit 1
op whoami >/dev/null
work=$(mktemp -d)
trap 'python3 -c "import shutil,sys; shutil.rmtree(sys.argv[1])" "$work"' EXIT
"$HOME/.azure/bin/bicep" build infra/app.bicep --outfile "$work/app.json"
export CEREBRO_TUNNEL='op://ai-secrets/cloudflared-cerebro-dev/password'
export CEREBRO_KEY='op://ai-secrets/Cerebro dev ingestion/password'
op run -- python3 -c '
import os,json,subprocess,sys
params=dict(tunnelToken=os.environ["CEREBRO_TUNNEL"],imageTag=os.environ["CEREBRO_TAG"],ingestionKey=os.environ["CEREBRO_KEY"])
for key,var in [("Domain","DOMAIN"),("ClientId","CLIENT_ID"),("Audience","AUDIENCE"),("OwnerSubject","OWNER_SUBJECT")]:
    params["auth0"+key]=os.getenv("AUTH0_"+var,"")
payload=json.dumps({key:{"value":value} for key,value in params.items()})
subprocess.run(["az","deployment","group","create","--subscription",sys.argv[1],"-g","rg-cerebro-dev","-n","cerebro-app","--template-file",sys.argv[2],"--parameters","@/dev/stdin","--only-show-errors","--query","properties.provisioningState","-o","tsv"],input=payload,text=True,check=True)
' "$1" "$work/app.json"
