import type { Auth0Client } from "@auth0/auth0-spa-js";

type AuthConfig = {
  local: boolean;
  domain: string;
  clientId: string;
  audience: string;
};
let client: Auth0Client | undefined;
let initialisation: Promise<void> | undefined;

async function setup() {
  const response = await fetch("/api/config", { cache: "no-store" });
  if (!response.ok) throw Error("Could not load sign-in configuration.");
  const config: AuthConfig = await response.json();
  if (config.local) return;
  const { Auth0Client } = await import("@auth0/auth0-spa-js");
  client = new Auth0Client({
    domain: config.domain,
    clientId: config.clientId,
    authorizationParams: {
      audience: config.audience,
      redirect_uri: location.origin + "/",
    },
  });
  const params = new URLSearchParams(location.search);
  if (params.has("state") && (params.has("code") || params.has("error"))) {
    try {
      await client.handleRedirectCallback();
    } finally {
      history.replaceState({}, document.title, "/");
    }
  } else await client.checkSession();
}
export async function initialise() {
  if (!initialisation)
    initialisation = setup().catch((e) => {
      initialisation = undefined;
      throw e;
    });
  return initialisation;
}
export async function token() {
  await initialise();
  if (!client) return "";
  const access = await client.getTokenSilently();
  if (!access) throw Error("Sign in required.");
  return access;
}
export async function apiFetch(path: string, options: RequestInit = {}) {
  if (!path.startsWith("/api/v1/")) throw Error("Invalid API path");
  const headers = new Headers(options.headers);
  let value: string;
  try {
    value = await token();
  } catch (error) {
    const code = (error as { error?: string } | null)?.error;
    if (
      client &&
      (code === "login_required" ||
        code === "consent_required" ||
        code === "interaction_required")
    )
      return new Response(null, { status: 401 });
    throw error;
  }
  if (value) headers.set("Authorization", "Bearer " + value);
  return fetch(path, { ...options, headers, redirect: "error" });
}
export async function signIn() {
  await initialise();
  await client?.loginWithRedirect();
}
export async function signOut() {
  await client?.logout({ logoutParams: { returnTo: location.origin + "/" } });
}

// The command menu mounts only after the first authenticated state request.
export function isHosted() {
  return !!client;
}

export async function accountLabel(owner: string) {
  const user = await client?.getUser();
  if (user?.sub !== owner) return owner;
  return user.email || user.name || owner;
}
