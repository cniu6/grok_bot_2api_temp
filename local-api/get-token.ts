import { randomBytes, randomUUID, createHash } from "node:crypto";

const API_BASE = (process.env.CURSOR_API_BASE_URL || "https://api2.cursor.sh").replace(/\/+$/, "");
const WEBSITE_URL = (process.env.CURSOR_WEBSITE_URL || "https://cursor.com").replace(/\/+$/, "");

function base64UrlEncode(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function sha256(data: string): Buffer {
  return createHash("sha256").update(data).digest();
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(); return; }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => { clearTimeout(timer); resolve(); };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

interface CursorTokens { accessToken: string; refreshToken: string }

function validTokens(value: unknown): value is CursorTokens {
  return (
    typeof value === "object" &&
    value !== null &&
    "accessToken" in value &&
    typeof (value as CursorTokens).accessToken === "string" &&
    "refreshToken" in value &&
    typeof (value as CursorTokens).refreshToken === "string"
  );
}

async function exchangeApiKeyForTokens(apiKey: string): Promise<CursorTokens | null> {
  const response = await fetch(`${API_BASE}/auth/exchange_user_api_key`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({}),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`exchange_user_api_key returned HTTP ${response.status}: ${text}`);
  }
  const result: unknown = await response.json();
  if (!validTokens(result)) throw new Error("Invalid token response from exchange_user_api_key");
  return result;
}

interface LoginParams { uuid: string; verifier: string; challenge: string; loginUrl: string }

function generateLoginParams(redirectTarget = "cli"): LoginParams {
  const verifier = base64UrlEncode(randomBytes(32));
  const challenge = base64UrlEncode(sha256(verifier));
  const uuid = randomUUID();
  const loginUrl = `${WEBSITE_URL}/loginDeepControl?challenge=${encodeURIComponent(challenge)}&uuid=${encodeURIComponent(uuid)}&mode=login&redirectTarget=${encodeURIComponent(redirectTarget)}`;
  return { uuid, verifier, challenge, loginUrl };
}

async function pollAuthenticationStatus(params: LoginParams, signal: AbortSignal): Promise<CursorTokens | null> {
  const endpoint = `${API_BASE}/auth/poll`;
  for (let attempt = 0; attempt < 300; attempt += 1) {
    if (signal.aborted) return null;
    const response = await fetch(`${endpoint}?uuid=${encodeURIComponent(params.uuid)}&verifier=${encodeURIComponent(params.verifier)}`, {
      headers: { "Content-Type": "application/json" },
      signal,
    }).catch(() => undefined);
    if (response === undefined) { await sleep(2000, signal); continue; }
    if (response.status === 404) { await sleep(2000, signal); continue; }
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`auth/poll returned HTTP ${response.status}: ${text}`);
    }
    const result: unknown = await response.json();
    if (validTokens(result)) return result;
    await sleep(2000, signal);
  }
  throw new Error("Login timed out (no token received within ~10 minutes).");
}

async function main() {
  const apiKey = process.env.CURSOR_API_KEY?.trim();
  if (apiKey) {
    console.log("Exchanging Cursor API key for access token...");
    const tokens = await exchangeApiKeyForTokens(apiKey);
    if (tokens) {
      console.log(JSON.stringify({ accessToken: tokens.accessToken, refreshToken: tokens.refreshToken }, null, 2));
    } else {
      console.error("Failed to exchange API key for tokens.");
      process.exit(1);
    }
    return;
  }

  const params = generateLoginParams();
  console.log("Open this URL in a browser where you are signed into Cursor/Grok Bot:");
  console.log(params.loginUrl);
  console.log("Waiting for authentication...");

  const ac = new AbortController();
  process.on("SIGINT", () => ac.abort());
  process.on("SIGTERM", () => ac.abort());

  const tokens = await pollAuthenticationStatus(params, ac.signal);
  if (tokens) {
    console.log(JSON.stringify({ accessToken: tokens.accessToken, refreshToken: tokens.refreshToken }, null, 2));
  } else {
    console.error("Login was cancelled or failed.");
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err?.message ?? String(err));
  process.exit(1);
});
