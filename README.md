# Cerebro

Cerebro tracks agent sessions against tickets. The dashboard runs on ASP.NET Core and React. A Node service on the developer's Mac reads usage after an agent hook registers a session. It sends metadata and counters to the dashboard over HTTP on loopback or HTTPS elsewhere.

## Run locally

Use .NET 11, Node 24, npm and a running Docker engine. The integration tests start a disposable SQL Server container. For local development, the startup script uses the 1Password CLI to inject the password from `op://ai-secrets/Cerebro local SQL/password`. Keep that password stable across restarts.

```sh
npm ci
npm test
npm start
```

Aspire starts SQL Server on port 15437 with the persistent Docker volume `cerebro-dev-sql`. Open [Cerebro](http://localhost:5187) and install the collector below. For temporary testing alone use `npm run collect` in a second terminal. Keep the local API private. It trusts processes on this Mac and listens on loopback without a password.

To import an existing SQLite workspace into an empty local database, start once with `CerebroImportSnapshot=/absolute/path/to/backup.db npm start`. Keep the backup and check the importer's row counts and token total before resuming collection.

## Install on macOS

Run `npm run install:mac` to preview and `npm run install:mac -- --apply` to install. Stop any manually started collector first. The installer copies the collector into your Library, starts it at login and registers Claude, Grok and Antigravity for your account across projects. One macOS administrator prompt registers [managed Codex hooks](https://developers.openai.com/codex/hooks) in `/etc/codex/hooks.json`. Only your user ID reports to Cerebro. If you cancel that prompt, the user installation remains active and rerunning the same command finishes Codex setup. Restart open clients to load the changes. No provider login is part of installation.

The installer keeps backups alongside changed configurations. Run `npm run install:mac -- --apply --remove` to remove hook registrations while retaining the collector and its queue. If you previously installed development hooks with `npm run hooks -- --apply`, remove those first with `npm run hooks -- --apply --remove` from the same checkout.

The [reporting skill](.agents/skills/cerebro-report/SKILL.md) covers issue creation, linking and stage changes. Copy the checkout or package its collector scripts with the skill on each runner. Set CEREBRO_ROOT to the checkout path.

## Read the live view

Each top-level session has its own shape. Astra appears as a cyan knot and Sol as a gold sphere. Hover to see the summary, usage and up to three linked tickets. Tap for the full list or to edit the summary. Agents can supply a short summary. Otherwise Cerebro uses the ticket titles or project and branch. Each clockwise trail represents one ticket. Its stage sets the colour and pulse speed, and its identity shapes the path. The primary ticket has a white centre. Existing links cannot be removed from the dashboard. Only the primary ticket receives usage, so linking a session to several issues never multiplies its token count.

Each subagent starts as a ring on its parent. If it stays active for a minute it grows into a separate object over seven seconds. Its dotted outline is smaller than the parent’s. A short task fades without moving the other sessions. An attention request appears immediately, even before a subagent has its own shape.

The body grows through seven size bands based on lifetime gross tokens. Short lights circle anticlockwise, one per completed hour up to 24. They spread around the rim as the session ages. After a minute without activity, a session drifts from its own position and shrinks away over 15 seconds. Sessions requesting attention remain visible. “Waiting on you” clears when the turn stops or five minutes after the last request. A confirmed session end fades out over four seconds. The Sessions view keeps the record. A new report brings it back. Active tickets in Building and Merging drive a gentle pulse that stops while the session is quiet or needs input. The moving end of the outer arc reads minutes within the hour. The rings and trails flex together. The angle from twelve still gives the reading even as the radius changes. The inner arc compares the latest request with the model’s context window when both values are available. This ratio is an estimate. A session can process the same input many times.

Each mark on the rim is a non-cache token increment from the last minute. New reports drive the pulse, spin and halo. Quiet sessions drift. The chart shows burn units per second (BU/s), averaged over 30 seconds. Hover or tap the rate to see each model’s raw non-cache tokens per second and multiplier. Incomplete coverage is explained in that breakdown. A dash means no usable cache breakdown.

Sonnet is 1×. Each factor divides the sum of a model’s standard input and output prices by Sonnet’s sum, using [OpenAI](https://developers.openai.com/api/docs/pricing) and [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing) base rates. This relative index ignores long-context tiers, cache-write premiums and discounts. Astra and Fable are 4×, Opus 2×, Sol 1×, Luna and Haiku 0.05×. Unpriced models use an estimated 1.25×. Raw counts remain unchanged. Updating the table recalculates retained samples at display time. Older samples without a recorded model retain the estimated weight.

Open [Studio](https://cerebro.gordonbeeming.dev/studio) to edit a simulated scene. Select a session to edit its age, usage, tickets, children and placement. Scrub to a frame or press Play. Preview or H hides controls. Tap to return. The scene stays in browser storage. Copy scene link includes the scene in the URL fragment, so anyone with that link can see the values you entered.

 Under Usage, turn on Show cache reads for a separate violet trace with its own vertical scale. This preference is off by default.

The chart scrolls faster at the right edge. From right to left each quarter holds twice the history of the previous quarter. At 1,200 pixels wide those windows cover 25, 50, 100 and 200 seconds. The gold point marks the true visible peak before visual smoothing. Scrub the line for the rate at a specific time or tap the small number for full precision.

## What the collector reads

- Claude Code sends a transcript path. The collector reads matching sessions under `~/.claude/projects` or `~/.claude-accounts/<account>/projects`, deduplicates message IDs and tracks the latest request size. A percentage requires a known window for that session and model. A resumed run has its own clock. Compaction preserves it. Git worktrees share the main checkout’s project while displaying the worktree branch.
- Codex reports cumulative totals in ~/.codex/sessions. The collector can find a transcript by session ID when the hook omits its path. For a registered Codex parent, the collector checks recent local rollouts every five seconds for an explicit parent thread ID. Discovered children appear during their active turns and can resume in later turns.
- Grok writes session totals to usage.json under ~/.grok/sessions.
- Antigravity can register with conversationId and workspacePaths. Token totals require a usage field in the hook or a skill report.

The collector sends session identifiers, project path, branch, model, event, timestamps and token counts. You or an agent can also supply a short work summary and ticket titles. The service never uploads transcripts. The local queue includes the transcript path. Keep the queue and database private.

The dashboard loads a saved snapshot before it connects to SignalR. The chart uses Brisbane time (AEST). Playback runs 10 seconds behind so the browser can move smoothly between one-second targets. Session totals and requests for input stay live. Minute-only imports are retained in storage. The live rate starts when two reports provide both gross and cache-read counters. The usage screen reads Codex and Grok limits from their signed-in CLIs. Claude quota polling requires an authorized CEREBRO_CLAUDE_OAUTH value in the collector environment. Set CEREBRO_SKIP_QUOTAS=1 to disable polling. No bar app is required.

## Azure production and iPad access

Follow the [Azure deployment guide](infra/README.md) to deploy the API and web app to Container Apps. The app uses its managed identity for Azure SQL, Azure SignalR and Key Vault.

Configure an Auth0 single-page application with the HTTPS app origin as an allowed web origin. Add the same origin with a trailing slash to both callback and logout URLs. Supply the tenant domain, SPA client ID, and API audience to the deployment. The browser uses PKCE and needs no client secret.

Open the HTTPS app URL in Safari on the iPad and sign in with your account. Tap the orbit in the upper right to open the command menu. Choose Immersive to hide the chart or Board to see the linked tickets.

## Workspaces and reporting keys

Each signed-in Auth0 user gets a private workspace on first use. The server validates the issuer, audience, client and subject. Two sign-in methods with different subjects have separate workspaces even when the email addresses match. The local development instance stays loopback-only with one local workspace.

Open the command menu and choose **Keys**. Create a named Local key for a Mac or a Cloud key for a runner. Store the value immediately. You can rotate or revoke it later, but the value appears only once. Rotation invalidates the previous token immediately. Each account can hold 20 active keys. Existing installations import the original reporting key as **Original Mac** once. Revoking it persists across restarts.

For a Mac, store the Local key in 1Password. Set `CEREBRO_URL=https://cerebro.gordonbeeming.dev` and set `CEREBRO_API_KEY` to the item's `op://ai-secrets/<item>/password` reference when running `npm run install:mac -- --apply`. Restart the login service after replacing a key in the same item. The collector registers against its owner before sending events. A different owner requires a separate queue and hook configuration. Use a separate macOS user for a second account on the same machine.

For cloud use, run `python3 scripts/package-cloud-skill.py cerebro-report-cloud.zip`. Install the extracted skill in the agent's skills folder. Provide a Cloud key through a runtime secret manager and allow outbound HTTPS to Cerebro. The skill requires Node 24 and cannot use setup-only secrets.

## Reporting and test replay

Set `CEREBRO_URL` to the HTTPS app origin and inject `CEREBRO_API_KEY` from the runner's secret store. Reporting keys can report sessions, create and move tickets, and link them to sessions. Only Local keys can send quotas. Neither kind can read the dashboard, manage keys or change workflows. Hosted jobs set `CEREBRO_SOURCE=Cloud`. Cloud hooks send directly, so retry failed reports through the skill.

The Mac collector stores events in `~/.cerebro/outbox.sqlite` and retries temporary failures. HTTP 400, 403, 409, 413 and 422 go into the `rejected` table for inspection. Each destination origin has its own delivery cursor. The production origin `https://cerebro.gordonbeeming.dev` starts at the current cursor, strips minute history, and subtracts pre-cutover usage on ongoing sessions. Its boundary survives restarts. New hosted destinations always start at the current cursor. A new loopback test replay receives retained events.

To test without interrupting cloud delivery, keep `CEREBRO_URL` unchanged. Start a separate local API with its own database and set `CEREBRO_TEST_URL` to its loopback origin, for example `http://127.0.0.1:5187`. Restart the collector. It sends a separate copy with pseudonyms for identifiers, paths, model and branch. Timing and usage counts remain intact. The replay uses its own cursor and optional `CEREBRO_TEST_API_KEY`. Remove `CEREBRO_TEST_URL` and restart the collector to stop replay.

## Prototype limits

The local machine is trusted. Each account has a separate workspace, with up to 99 project paths, 2,000 tickets and 4,000 sessions. Configure default statuses in Workflows. A project can inherit them or replace them. Existing paths match subdirectories by longest prefix.

The dashboard displays the last 100 events. SQL Server keeps the event log and retry keys until the database is archived. Cerebro keeps the current minute and 62 preceding minutes of usage for playback. The collector checks registered sessions for up to 24 hours after their latest hook. A missing end hook can leave a session open. The next hook resumes collection.
