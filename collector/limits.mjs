import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
function rpc(grok) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      grok ? "grok" : "codex",
      grok ? ["agent", "stdio"] : ["app-server"],
      {
        stdio: ["pipe", "pipe", "ignore"],
        timeout: 9000,
        env: { HOME: process.env.HOME, PATH: process.env.PATH },
      },
    );
    child.on("error", reject);
    child.on("exit", () => reject(Error("CLI unavailable")));
    child.stdin.on("error", reject);
    const send = (body) =>
      child.stdin.write(
        JSON.stringify({ ...(grok ? { jsonrpc: "2.0" } : {}), ...body }) + "\n",
      );
    createInterface({ input: child.stdout }).on("line", (line) => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.id === 0) {
        if (!grok) send({ method: "initialized", params: {} });
        send({
          id: 1,
          method: grok ? "_x.ai/billing" : "account/rateLimits/read",
          params: {},
        });
      } else if (msg.id === 1) {
        if (msg.result) resolve(msg.result);
        else reject(Error("Account unavailable"));
        child.kill();
      }
    });
    send({
      id: 0,
      method: "initialize",
      params: {
        clientInfo: { name: "cerebro", title: "Cerebro", version: "1.0" },
        ...(grok
          ? {
              protocolVersion: "1",
              clientCapabilities: {
                fs: { readTextFile: false, writeTextFile: false },
                terminal: false,
              },
            }
          : { capabilities: { experimentalApi: true } }),
      },
    });
  });
}
const date = (s) => (s ? Math.floor(Date.parse(s) / 1000) : null);
export async function limits(agent) {
  if (agent === "Codex") {
    const r = await rpc(false);
    const buckets = Object.values(r.rateLimitsByLimitId ?? {});
    return (buckets.length ? buckets : [r.rateLimits]).flatMap((b) =>
      [b.primary, b.secondary].filter(Boolean).map((w) => ({
        name:
          (b.limitName || b.limitId || "Codex") +
          " · " +
          w.windowDurationMins / 60 +
          "h",
        used: w.usedPercent,
        reset: w.resetsAt,
      })),
    );
  }
  if (agent === "Grok") {
    const { config: c } = await rpc(true);
    const reset = date(c.currentPeriod?.end ?? c.billingPeriodEnd);
    const used =
      c.creditUsagePercent ??
      (c.monthlyLimit?.val ? (100 * c.used?.val) / c.monthlyLimit.val : null);
    return [
      { name: "Plan", used, reset },
      ...(c.productUsage ?? []).map((p) => ({
        name: p.product,
        used: p.usagePercent,
        reset,
      })),
    ].filter((l) => Number.isFinite(l.used));
  }
  const token = process.env.CEREBRO_CLAUDE_OAUTH;
  if (!token) throw Error("Missing OAuth");
  const r = await fetch("https://api.anthropic.com/api/oauth/usage", {
    headers: {
      Authorization: "Bearer " + token,
      "anthropic-beta": "oauth-2025-04-20",
    },
    signal: AbortSignal.timeout(8000),
    redirect: "error",
  });
  if (!r.ok) throw Error("Usage unavailable");
  return (await r.json()).limits
    .filter((l) => l.is_active !== false)
    .map((l) => ({
      name: [l.kind, l.scope?.model?.id].filter(Boolean).join(" · "),
      used: l.percent,
      reset: date(l.resets_at),
    }));
}
