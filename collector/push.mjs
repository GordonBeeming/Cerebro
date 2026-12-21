export const productionOrigin = () =>
  process.env.CEREBRO_URL || "http://127.0.0.1:5187";

export function testOrigin(value, production = productionOrigin()) {
  const url = new URL(value);
  const local = ["127.0.0.1", "[::1]"].includes(url.hostname);
  const isHttp = ["http:", "https:"].includes(url.protocol);
  const prod = new URL(production);
  const localProd = ["localhost", "127.0.0.1", "[::1]"].includes(prod.hostname);
  const port = (v) => v.port || (v.protocol === "https:" ? "443" : "80");
  if (
    !local ||
    !isHttp ||
    url.username ||
    url.password ||
    (localProd && port(prod) === port(url))
  )
    throw Error("CEREBRO_TEST_URL must use a separate loopback port");
  return url.origin;
}

export async function push(
  { transcript, ...data },
  { origin = productionOrigin(), key = process.env.CEREBRO_API_KEY } = {},
) {
  const url = new URL("/api/v1/events", origin);
  if (
    url.protocol !== "https:" &&
    (url.protocol !== "http:" ||
      !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
  )
    throw Error("HTTPS required");
  const response = await fetch(url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    headers: {
      "Content-Type": "application/json",
      ...(key ? { Authorization: "Bearer " + key } : {}),
    },
    body: JSON.stringify(data),
  });
  if (!response.ok)
    throw Object.assign(Error("Cerebro HTTP " + response.status), {
      status: response.status,
      retryAfter: Number(response.headers.get("retry-after")) * 1000,
    });
  if (response.status === 204) return {};
  return response.json();
}
