---
name: cerebro-report
description: Register a Cerebro session, create a ticket for an issue or idea, link work, or report a stage transition using this repo's collector.
---

Use the installed Cerebro checkout. Set CEREBRO_ROOT to its absolute path. Run commands in the project doing the work so the default project path is correct. Local ticket commands go through the same collector as local session hooks. If the result is queued, wait and retry with the identical key before using the ticket ID. A cloud runner needs a Cloud reporting key from the signed-in workspace. It needs CEREBRO_SOURCE=Cloud, CEREBRO_URL and CEREBRO_API_KEY injected by its secret manager. Never display those values.

Send one JSON object on stdin to `node "$CEREBRO_ROOT/collector/report.mjs"`. Use a fresh stable key per action, retaining it for any retry. Replace example values with observed identifiers. Never send a prompt, transcript, code, credentials or tool arguments.

1. If a local hook already registered this session, keep the same agent and session ID. Otherwise register it. A cloud runner without hooks must report at the start, at milestones and on completion. Include a single-line summary of the work and its purpose in the summary field, up to 240 characters. Update it when the work changes. Leave it out of usage-only reports to preserve owner edits. Only supply cumulative tokens when the provider gives them. Omit unavailable fields.
2. Reuse the existing ticket when known. To create an issue, send a short title and record the returned numeric id.
3. Attach the session by including that ticket number in a session report. Several sessions can share a ticket. For an additional ticket, send a link event with the agent, source, session and ticket number. The first ticket receives usage. Supply cumulative cacheReadTokens alongside gross tokens when available. Never estimate missing cache reads.
4. Move the ticket only when its work changes stage. New tickets start at version 1. Each successful move increments the version. On a conflict, refresh the ticket in Cerebro. Never guess a version.
5. For a session that needs attention, set event to WaitingOnYou, WaitingOnOthers, Blocked or ReadyToMerge only when the state is known. Send Resumed when work continues. Never infer a blocker from silence.
6. Set ended to true on session close. A session closing doesn't mean a ticket is done.

Example inputs

```jsonl
{"kind":"create","key":"issue-73-create","title":"Show the weekly reset window"}
{"kind":"session","key":"turn-18-start","agent":"Codex","session":"actual-session-id","conversationId":"actual-conversation-id","ticket":73,"event":"SessionStart","summary":"Add a weekly reset marker so a developer can see when quota returns."}
{"kind":"move","key":"issue-73-build","ticket":73,"version":1,"status":"Building"}
{"kind":"session","key":"turn-18-end","agent":"Codex","session":"actual-session-id","ticket":73,"tokens":12040,"ended":true,"event":"SessionEnd"}
```

Use Claude, Codex, Antigravity or Grok for agent. Core stages are New, Building, Merging and Done. Only use a custom status already configured for the project. A queued report means the collector still needs to deliver it.
