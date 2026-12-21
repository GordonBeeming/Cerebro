# Cerebro on Azure

Cerebro uses one hosted environment in Australia East. The production resource group is `rg-cerebro-dev`, tagged `environment=prod`. The original resource names, 1Password item name and Auth0 audience `urn:cerebro:dev` stay stable to preserve the existing deployment. Use local SQL Server for development and test replay. There is no separate hosted dev site.

## Cloudflare Tunnel

1. Reuse the existing remotely managed `cerebro-dev` tunnel for production. Publish `cerebro.gordonbeeming.dev` with service URL `https://ca-cerebro-dev.internal.mangodune-04faf038.australiaeast.azurecontainerapps.io`. Use the proxied DNS record that Cloudflare creates for this tunnel. No Azure hostname or certificate binding is required.
2. Store the connector token in the password field of `cloudflared-cerebro-dev` in the ai-secrets vault. Only the connector receives this token. Rotate it by updating 1Password and redeploying. The deployment pins a Key Vault secret version so a new token creates a new revision.
3. Keep the verified Auth0 default domain `auth.gordonbeeming.dev` proxied in Cloudflare. This DNS record points to the Auth0 tenant edge, separate from the tunnel. Configure the Cerebro SPA web origin as `https://cerebro.gordonbeeming.dev` and use that URL with a trailing slash for callbacks and logout. Use dedicated Google OAuth credentials in the Auth0 social connection.
4. The release makes Azure ingress internal and runs cloudflared in a separate Container App with no inbound ingress in the same environment. Verify the tunnel is healthy, the public URL works, and the generated Azure URL no longer serves the dashboard externally. Verify owner sign-in and logout before removing the old Auth0 URLs.

## Releases

- `main.bicep` describes the existing foundation. Image releases only need `app.bicep`. Do not provision a second resource group. The shared database uses the application identity on a dedicated SQL server. Keep unrelated databases off that server.
- Publish the Linux AMD64 image with a unique tag using `python3 scripts/publish-image.py "$SUBSCRIPTION" "$REGISTRY" "$IMAGE"`. The deployment script sets `AUTH0_DOMAIN=auth.gordonbeeming.dev`. Export `AUTH0_CLIENT_ID` and `AUTH0_AUDIENCE` from the existing configuration. Every interactive request uses the verified Auth0 subject. For an upgrade from the single-owner build, deploy the new image alone first, preserving the original environment until the existing collector key appears in the owner’s key list. Subsequent releases no longer need a global key or owner setting.
- Run `bash scripts/deploy-prod.sh "$SUBSCRIPTION" "$IMAGE_TAG"`. This checks the production group tag, loads the tunnel token from ai-secrets and deploys without any global reporting credential. The app accesses Key Vault, SQL and SignalR with managed identity.
- Verify HTTP 200 on `/health/live` and `/health/ready`, HTTP 401 on anonymous `/api/v1/state`, owner sign-in, and live updates. The original Mac login service uses `CEREBRO_URL=https://cerebro.gordonbeeming.dev` and `CEREBRO_API_KEY=op://ai-secrets/Cerebro dev ingestion/password`. It starts with new activity only. The installed collector resolves the reference through 1Password at startup.
- To roll back an image, run the release command with the previous compatible tag. Check schema compatibility first.

The current tiers remain SQL Basic, ACR Basic and SignalR Free_F1. The connector requires one continuously running replica and the API can scale to zero, which can increase compute charges. SQL and the registry continue billing while idle.
