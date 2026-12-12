import { env } from "cloudflare:workers";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { issueRoomSession } from "../../../../lib/rooms-passkeys.mjs";

export const dynamic = "force-dynamic";
const binding = env as Cloudflare.Env & {
  ROOMS_ENABLED?: string;
  ROOMS_PREVIEW_ORIGIN?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
};
const key = "__Host-circle-google-oauth";
const keys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
const newToken = () => randomBytes(32).toString("base64url");
const equal = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const redirect = (to: string) => new Response(null, { status: 303, headers: { Location: to, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
const addState = (res: Response, value: string, age: number) => {
  res.headers.append("Set-Cookie", `${key}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`);
  return res;
};

export async function GET(req: Request) {
  const client = binding.GOOGLE_CLIENT_ID;
  const secret = binding.GOOGLE_CLIENT_SECRET;
  if (binding.ROOMS_ENABLED !== "1" || !client || !secret) return new Response("Google Sign-in ยังไม่ได้ตั้งค่า", { status: 503 });
  const url = new URL(req.url);
  const callback = new URL("/api/rooms/google", binding.ROOMS_PREVIEW_ORIGIN ?? url.origin).href;
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code && !state && !url.searchParams.has("error")) {
    const nonce = newToken(), verifier = newToken(), challengeState = newToken();
    const mode = url.searchParams.get("mode");
    const next = ["create", "join", "cosmetics", "stats"].includes(mode ?? "") ? "/rooms?mode=" + mode : "/rooms?mode=login";
    const endpoint = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    endpoint.search = new URLSearchParams({
      client_id: client, redirect_uri: callback, response_type: "code", scope: "openid",
      state: challengeState, nonce, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
    }).toString();
    const cookie = Buffer.from(JSON.stringify({ challengeState, verifier, nonce, next, issued: Date.now() })).toString("base64url");
    return addState(redirect(endpoint.href), cookie, 300);
  }

  const failed = () => addState(redirect("/rooms?mode=login&authError=google"), "", 0);
  try {
    const encoded = req.headers.get("cookie")?.match(/(?:^|;\s*)__Host-circle-google-oauth=([a-zA-Z0-9_-]+)(?:;|$)/)?.[1];
    if (!encoded || !state || !code) return failed();
    const flow = JSON.parse(Buffer.from(encoded, "base64url").toString());
    if (Date.now() - flow.issued > 300_000 || !equal(flow.challengeState, state)) return failed();
    const token = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST", body: new URLSearchParams({ client_id: client, client_secret: secret, code, redirect_uri: callback, grant_type: "authorization_code", code_verifier: flow.verifier }),
      signal: AbortSignal.timeout(8000),
    });
    if (!token.ok) return failed();
    const data = await token.json() as { id_token?: string };
    if (!data.id_token) return failed();
    const { payload } = await jwtVerify(data.id_token, keys, { audience: client, issuer: ["https://accounts.google.com", "accounts.google.com"] });
    if (!payload.sub || payload.nonce !== flow.nonce) return failed();
    const owner = "google:" + createHash("sha256").update(payload.sub).digest("hex");
    const next = ["/rooms?mode=create", "/rooms?mode=join", "/rooms?mode=login", "/rooms?mode=cosmetics", "/rooms?mode=stats"].includes(flow.next) ? flow.next : "/rooms";
    return addState(await issueRoomSession(binding.DB, req, owner, Date.now(), redirect(next)), "", 0);
  } catch {
    return failed();
  }
}
