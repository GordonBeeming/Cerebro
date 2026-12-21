import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
const name = "cerebro-test-" + randomUUID();
const docker = (...args) =>
  execFileSync("docker", args, { encoding: "utf8", env: containerEnv }).trim();
const containerEnv = {
  ...process.env,
  ACCEPT_EULA: "Y",
  MSSQL_SA_PASSWORD: randomUUID() + "!xA3",
};
docker(
  "run",
  "--rm",
  "--platform",
  "linux/amd64",
  "-d",
  "--name",
  name,
  "-e",
  "ACCEPT_EULA",
  "-e",
  "MSSQL_SA_PASSWORD",
  "-p",
  "127.0.0.1::1433",
  "mcr.microsoft.com/mssql/server:2025-latest",
);
try {
  const port = docker("port", name, "1433/tcp").split(":").at(-1);
  let ready = false;
  for (let n = 0; n < 100; n++) {
    if (
      docker("logs", name).includes(
        "SQL Server is now ready for client connections",
      )
    ) {
      ready = true;
      break;
    }
    await wait(1000);
  }
  if (!ready) throw Error("Test SQL Server did not start.");
  const env = {
    ...process.env,
    ConnectionStrings__cerebro:
      "Server=127.0.0.1," +
      port +
      ";Database=CerebroTests;User Id=sa;Password=" +
      containerEnv.MSSQL_SA_PASSWORD +
      ";TrustServerCertificate=True;Connect Timeout=8",
  };
  const args = process.argv.slice(2);
  const result = spawnSync(
    args.shift() ?? "node",
    args.length ? args : ["--test", "tests/flow.mjs"],
    { stdio: "inherit", env },
  );
  process.exitCode = result.status ?? 1;
} finally {
  docker("stop", "-t", "2", name);
}
