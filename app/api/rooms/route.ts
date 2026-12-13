import { env } from "cloudflare:workers";
import { getChatGPTUser } from "../../chatgpt-auth";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { applyPoker, pokerView } from "../../../lib/poker.mjs";
import { pokerErrorText } from "../../../lib/poker-copy";
import { handOpen, pokerReceipt } from "../../../lib/poker-session.mjs";
import { mergePokerBalances, pokerBalances, pokerName, resetPokerBalances } from "../../../lib/poker-money.mjs";

import { hasPasskey, passkeyOwner, passkeyRequest } from "../../../lib/rooms-passkeys.mjs";

import { profileDefaults, profileValues, selectProfile, validProfile, validRoomLook, validSeatFrame } from "../../../lib/room-profile.mjs";

export const dynamic = "force-dynamic";

const binding = env as Cloudflare.Env & { ROOMS_ENABLED?: string; ROOMS_ACCOUNT_IDENTITY?: string; DEVELOPER_OWNER_USERNAME?: string; SITE_BUILD_VERSION?: string; ROOMS_PREVIEW_ORIGIN?: string; GOOGLE_CLIENT_ID?: string; GOOGLE_CLIENT_SECRET?: string };
const actorCookie = "__Host-circle-room";
const watcherCookie = "__Host-pokerm-watch";
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const key = (bytes = 16) => randomBytes(bytes).toString("hex");
const shortInvite = /^[a-z]\d[a-z]\d[a-z]\d$/;
const legacyRoomKey = /^[0-9a-f]{32}$/;
function makeInvite() {
  return Array.from({ length: 3 }, () => String.fromCharCode(97 + randomInt(26)) + randomInt(10)).join("");
}

async function allowJoinAttempt(db: D1Database, req: Request) {
  const now = Date.now();
  const minute = Math.floor(now / 60_000);
  const address = req.headers.get("cf-connecting-ip") ?? "unknown";
  const bucket = hash("room-join:" + minute + ":" + address);
  const [result] = await db.batch([
    db.prepare("INSERT INTO room_join_limits (bucket, attempts, expires) VALUES (?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 WHERE attempts < 30 RETURNING attempts")
      .bind(bucket, (minute + 1) * 60_000),
    db.prepare("DELETE FROM room_join_limits WHERE bucket IN (SELECT bucket FROM room_join_limits WHERE expires <= ? LIMIT 100)").bind(now),
  ]);
  return result.results.length !== 0;
}
type VisibleSeat = { name: string; stack: number; total: number; bet: number; in: boolean; fold: boolean; sittingOut?: boolean; lastMove?: string; lastAction?: string };
type RoomLook = { felt: string; chips: string; crest: boolean };
type SeatLook = { avatar: string; frame: string };
type Member = { look?: SeatLook; name: string; code: string; approvalId?: string; recovery?: { digest: string; expires: number } };
type Options = { stack: number; sb: number; bb: number };
type Snapshot = {
  title: string;
  clock?: { minutes: number; startedAt?: number; elapsed?: number; growth?: number };
  turnNonce?: string;
  watchKey?: string;
  look?: RoomLook;
  entry?: "open" | "approval" | "locked";
  pending?: Record<string, { id: string; name: string }>;
  rejected?: { id: string; actor: string }[];
  options: Options;
  members: Record<string, Member>;
  game: ReturnType<typeof applyPoker>;
  balances: { name: string; cents: number }[];
  receipts: { id: string; receipt: NonNullable<ReturnType<typeof pokerReceipt>>; look?: RoomLook }[];
};
type Room = { id: string; invite: string; host: string; owner_account: string | null; revision: number; snapshot: string };
type Role = "Host" | "Player" | "Spectator";

const hostOps = new Set(["setRoomLook", "setWatching", "setEntry", "rotateInvite", "approveJoin", "rejectJoin", "issueRecovery", "configure", "start", "undoResult", "cancelHand", "pause", "resume", "settle", "archive", "resetStats", "deleteReceipt", "removePlayer"]);
const playerOps = new Set(["equipSeat", "act", "sitOut", "resumeSeat", "adjustChips"]);
const bad = (message: string, status = 400) => response({ message }, status);
const missing = () => bad("ไม่พบโต๊ะหรือคุณไม่มีสิทธิ์เข้าโต๊ะนี้", 404);
const stale = () => bad("โต๊ะเพิ่งอัปเดต กรุณาตรวจสถานะแล้วลองอีกครั้ง", 409);

function response(value: unknown, status = 200, token?: string) {
  const headers = new Headers({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex, nofollow" });
  if (token) headers.set("Set-Cookie", `${actorCookie}=${token}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict`);
  return Response.json(value, { status, headers });
}

function cookie(req: Request, name: string) {
  return req.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${name}=([a-f0-9]{64})(?:;|$)`))?.[1];
}

function nameOf(value: unknown, max = 30) {
  if (typeof value !== "string") return "";
  const text = value.normalize("NFKC").trim();
  return text && text.length <= max && !/[\p{Cc}\p{Cf}]/u.test(text) ? text : "";
}

function optionsOf(body: Record<string, unknown>): Options | null {
  const { stack, sb, bb } = body;
  const valid = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= 1_000_000;
  return valid(stack) && valid(sb) && valid(bb) && sb < bb && bb <= stack ? { stack, sb, bb } : null;
}

async function sitesAccountKey() {
  if (binding.ROOMS_ACCOUNT_IDENTITY !== "sites") return undefined;
  const user = await getChatGPTUser();
  return user ? hash("sites-owner:" + user.userId) : undefined;
}

async function accountKey(req: Request) {
  return await sitesAccountKey() ?? (await passkeyOwner(binding.DB, req, Date.now()) ?? undefined);
}

function requestOrigin(req: Request) {
  const actual = new URL(req.url);
  const preview = binding.ROOMS_PREVIEW_ORIGIN;
  const candidate = preview ? new URL(preview) : null;
  return candidate && req.headers.get("origin") === candidate.origin ? candidate : actual;
}

class PasskeyRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

function audience(room: Room, state: Snapshot, actor: string | undefined, account: string | undefined): Role | null {
  if (room.owner_account ? room.owner_account === account : Boolean(actor && room.host === actor)) return "Host";
  return actor && Object.hasOwn(state.members, actor) ? "Player" : null;
}

function turnToken(room: Room, state: Snapshot, seat: Member | undefined, actions: unknown) {
  if (!seat || !actions || !state.game) return undefined;
  return hash(JSON.stringify([room.id, seat.code, state.turnNonce ?? 0, state.game.hand, state.game.street, state.game.turn, actions]));
}

function projectRoom(room: Room, state: Snapshot, actor: string | undefined, role: Role, signedIn: boolean) {
  const seat = actor && role !== "Spectator" ? state.members[actor] : undefined;
  signedIn = signedIn && role !== "Spectator";
  const { game, actions, you, street, pots, dealerDue } = pokerView(state.game, false, seat?.code);
  const visibleGame = role === "Spectator" && game ? {
    hand: game.hand, phase: game.phase, paused: game.paused, turn: game.turn, button: game.button,
    small: game.small, big: game.big, sb: game.sb, bb: game.bb, result: game.result,
    seats: game.seats.map(({ name, stack, total, bet, in: inHand, fold, sittingOut, lastMove, lastAction }: VisibleSeat) =>
      ({ name, stack, total, bet, in: inHand, fold, sittingOut, lastMove, lastAction })),
  } : game;
  return {
    look: state.look,
    seatLooks: Object.fromEntries(Object.values(state.members).filter(member => member.look).map(member => [member.name, member.look])),
    id: room.id, title: state.title, revision: room.revision, role, options: state.options,
    invite: role === "Host" ? room.invite.toUpperCase() : undefined, members: Object.values(state.members).map(member => member.name),
    seat: seat?.name, game: visibleGame, actions, you, street, pots, dealerDue,
    clock: state.clock, turnToken: turnToken(room, state, seat, actions),
    watchingEnabled: role === "Host" ? Boolean(state.watchKey) : undefined,
    entry: role === "Host" ? state.entry ?? "open" : undefined,
    pending: role === "Host" ? Object.values(state.pending ?? {}) : undefined,
    canUndo: role === "Host" && state.game?.phase === "finished" && state.game.payouts?.hand === state.game.hand,
    needsOwnerLink: role === "Host" && room.owner_account === null,
    canViewStats: signedIn,
    history: signedIn ? state.game?.history ?? [] : [],
    balances: signedIn ? mergePokerBalances(state.balances, pokerBalances(state.game)).filter(row => row.cents !== 0) : [],
    receipts: signedIn ? state.receipts : [],
  };
}

async function readRoom(db: D1Database, column: "id" | "invite", id: unknown) {
  if (typeof id !== "string") return null;
  const lookup = column === "invite" ? id.trim().toLowerCase() : id;
  if (!legacyRoomKey.test(lookup) && (column !== "invite" || !shortInvite.test(lookup))) return null;
  return db.prepare(`SELECT id, invite, host, owner_account, revision, snapshot FROM game_rooms WHERE ${column} = ?`).bind(lookup).first<Room>();
}

async function developer(db: D1Database, req: Request) {
  const session = cookie(req, "__Host-circle-admin");
  const owner = binding.DEVELOPER_OWNER_USERNAME;
  if (!session || !owner) return false;
  return Boolean(await db.prepare(
    "SELECT 1 FROM admin_sessions WHERE token=? AND expires>? AND EXISTS (SELECT 1 FROM ledger WHERE id=1 AND username=?)"
  ).bind(hash(session), Math.floor(Date.now() / 1000), owner).first());
}

async function recordError(db: D1Database, kind: "room_read" | "room_write") {
  // No URL, room ID, headers, payload, stack trace, names or financial data.
  await db.prepare("INSERT INTO game_system_errors (id, kind, at) VALUES (?, ?, ?)").bind(key(), kind, Date.now()).run().catch(() => {});
}

export async function GET(req: Request) {
  const db = binding.DB;
  if (binding.ROOMS_ENABLED !== "1" || !db) return missing();
  try {
    const params = new URL(req.url).searchParams;
    if (params.has("system")) {
      if (!await developer(db, req)) return missing();
      const session = cookie(req, "__Host-circle-admin")!;
      await db.prepare("INSERT INTO game_role_audit (id,room_id,event,at) VALUES (?,NULL,?,?) ON CONFLICT(id) DO NOTHING")
        .bind(hash("developer-session:" + session), "developer_session_verified", Date.now()).run();
      const [rooms, roles, errors] = await db.batch([
        db.prepare("SELECT COUNT(*) AS count FROM game_rooms"),
        db.prepare("SELECT event, COUNT(*) AS count FROM game_role_audit GROUP BY event"),
        db.prepare("SELECT kind, at FROM game_system_errors ORDER BY at DESC LIMIT 25"),
      ]);
      return response({ status: "healthy", version: binding.SITE_BUILD_VERSION ?? "private-qa", tables: (rooms.results[0] as { count?: number } | undefined)?.count ?? 0, roles: roles.results, errors: errors.results });
    }
    const account = await accountKey(req);
    if (params.has("owned")) {
      const google = Boolean(binding.GOOGLE_CLIENT_ID && binding.GOOGLE_CLIENT_SECRET);
      if (!account) return response({ enabled: true, google, chatGPT: binding.ROOMS_ACCOUNT_IDENTITY === "sites", signedIn: false, tables: [] });
      const token = params.has("statsRooms") ? cookie(req, actorCookie) : undefined;
      const membershipPath = token ? '$.members."' + hash(token) + '"' : "$.noMembership";
      const list = await db.prepare(
        "SELECT id, json_extract(snapshot, '$.title') AS title FROM game_rooms WHERE owner_account=? OR (? = 1 AND json_type(snapshot, ?) = 'object') ORDER BY rowid DESC LIMIT 100"
      ).bind(account, token ? 1 : 0, membershipPath).all<{ id: string; title: string }>();
      const saved = await db.prepare("SELECT settings FROM room_profiles WHERE owner=?").bind(account).first<{settings: string}>();
      return response({ enabled: true, google, chatGPT: !!(await sitesAccountKey()), signedIn: true, hasPasskey: await hasPasskey(db, account), profile: saved ? JSON.parse(saved.settings) : profileDefaults, tables: list.results });
    }
    const token = cookie(req, actorCookie);
    const room = await readRoom(db, "id", params.get("table"));
    if (!room) return missing();
    const actor = token ? hash(token) : undefined, state: Snapshot = JSON.parse(room.snapshot);
    const watch = cookie(req, watcherCookie);
    const role = audience(room, state, actor, account) ??
      (state.watchKey && watch === hash(state.watchKey + room.id) ? "Spectator" : null);
    if (!role) return missing();
    if (params.get("since") === String(room.revision) && params.get("role") === role && params.get("stats") === String(Boolean(account) && role !== "Spectator")) {
      return response({ unchanged: true, revision: room.revision });
    }
    return response(projectRoom(room, state, actor, role, Boolean(account)));
  } catch {
    await recordError(db, "room_read");
    return bad("โหลดข้อมูลไม่สำเร็จ", 500);
  }
}

class GameRuleError extends Error {}

function runGame(state: Snapshot, op: string, args: Record<string, unknown> = {}, host = true) {
  try { return applyPoker(state.game, { ...args, op, now: Date.now() }, host, () => key(6)); }
  catch (error) { if (error instanceof Error && error.constructor === Error) throw new GameRuleError(error.message); throw error; }
}

function seedGame(state: Snapshot) {
  const members = Object.values(state.members);
  if (members.length < 2) throw new GameRuleError("ต้องมีผู้เล่นอย่างน้อย 2 คน");
  let index = 0;
  let game = applyPoker(null, {
    op: "setup", names: members.map(member => member.name), ...state.options,
    rateChips: 1, rateCents: 100, minCents: 1,
  }, true, () => members[index++].code);
  game = applyPoker(game, { op: "openSeating" }, true, () => key(6));
  for (const member of members) game = applyPoker(game, { op: "join", code: member.code }, false, () => key(6));
  return game;
}

function addMember(state: Snapshot, actor: string, name: string) {
  if (Object.values(state.members).some(member => pokerName(member.name) === pokerName(name))) {
    throw new GameRuleError("ชื่อนี้มีที่นั่งอยู่แล้ว");
  }
  if (Object.keys(state.members).length >= 9) throw new GameRuleError("ที่นั่งเต็มแล้ว");
  let code = key(6);
  if (state.game) {
    const lastSeat = state.game.seats.at(-1);
    const game = runGame(state, "addSeat", { name, afterCode: lastSeat?.code, stack: state.options.stack });
    code = game.seats.find((candidate: Member) => candidate.name === name).code;
    state.game = applyPoker(game, { op: "join", code }, false, () => key(6));
  }
  state.members[actor] = { name, code };
}

async function update(db: D1Database, room: Room, state: Snapshot, event?: "player_joined" | "player_removed") {
  const mutation = key();
  const write = db.prepare("UPDATE game_rooms SET snapshot=?, revision=revision+1, mutation=? WHERE id=? AND revision=?")
    .bind(JSON.stringify(state), mutation, room.id, room.revision);
  const [result] = event ? await db.batch([write, db.prepare(
    "INSERT INTO game_role_audit (id, room_id, event, at) SELECT ?, id, ?, ? FROM game_rooms WHERE id=? AND mutation=?"
  ).bind(key(), event, Date.now(), room.id, mutation)]) : [await write.run()];
  if (!result.meta.changes) return false;
  room.revision++;
  return true;
}

export async function POST(req: Request) {
  const db = binding.DB;
  if (binding.ROOMS_ENABLED !== "1" || !db) return missing();
  const origin = requestOrigin(req);
  if (req.headers.get("origin") !== origin.origin || req.headers.get("content-type")?.split(";")[0] !== "application/json") return bad("คำขอไม่ถูกต้อง", 403);
  let body: Record<string, unknown>;
  try {
    const raw = await req.text();
    if (raw.length > 16_384) return bad("คำขอยาวเกินไป", 413);
    body = JSON.parse(raw);
    if (!body || typeof body !== "object" || Array.isArray(body)) return bad("คำขอไม่ถูกต้อง");
  } catch { return bad("คำขอไม่ถูกต้อง"); }
  const op = body.op;
  if (typeof op !== "string") return bad("คำขอไม่ถูกต้อง");
  const existing = cookie(req, actorCookie);
  if (op === "session") return response({ ready: true }, 200, existing ? undefined : key(32));
  const actor = existing ? hash(existing) : undefined;
  try {
    const account = await accountKey(req);
    if (op.startsWith("passkey/")) {
      return await passkeyRequest({ db, request: req, url: origin, owner: account ?? null, body, now: Date.now(),
        json: response, requireValue(ok: unknown, status: number, message: string) {
          if (!ok) throw new PasskeyRequestError(message, status);
        },
      });
    }
    if (op === "saveSound") {
      if (!account) return bad("เข้าสู่ระบบก่อนบันทึก", 401);
      if (typeof body.sound !== "boolean") return bad("ตรวจการตั้งค่าเสียง");
      const saved = await db.prepare(`INSERT INTO room_profiles (owner, settings) VALUES (?, ?)
        ON CONFLICT(owner) DO UPDATE SET settings=json_set(room_profiles.settings, '$.sound', json(?))
        RETURNING settings`)
        .bind(account, JSON.stringify({ ...profileDefaults, sound: body.sound }), JSON.stringify(body.sound))
        .first<{ settings: string }>();
      if (!saved) return bad("บันทึกเสียงไม่สำเร็จ", 500);
      return response({ profile: JSON.parse(saved.settings) });
    }
    if (op === "saveProfile") {
      if (!account) return bad("เข้าสู่ระบบก่อนบันทึก", 401);
      const value = body.profile;
      if (!validProfile(value)) return bad("ตรวจการตั้งค่าบัญชี");
      const profile = selectProfile(value);
      await db.prepare("INSERT INTO room_profiles (owner, settings) VALUES (?, ?) ON CONFLICT(owner) DO UPDATE SET settings=excluded.settings")
        .bind(account, JSON.stringify(profile)).run();
      return response({ profile });
    }
    if (op === "create") {
      if (!account) return bad("เข้าสู่ระบบ Host ก่อนสร้างโต๊ะ", 401);
      const title = nameOf(body.title, 60), options = optionsOf(body);
      if (!title || !options) return bad("ตรวจชื่อโต๊ะและจำนวน Chips เริ่มต้นกับ SB / BB");
      if (typeof body.requestId !== "string" || !/^[a-f0-9-]{36}$/.test(body.requestId)) return bad("เปิดหน้าโต๊ะใหม่ก่อนสร้างโต๊ะ", 409);
      const id = hash(account + ":" + body.requestId).slice(0, 32);
      const previous = await readRoom(db, "id", id);
      if (previous?.owner_account === account) return response({ id });
      const minutes = body.blindMinutes ?? 0;
      const growth = body.blindGrowth ?? 100;
      if (growth !== 50 && growth !== 100) return bad("เลือกอัตราขึ้นบลายด์");
      if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 0 || minutes > 120) return bad("ตรวจระยะเวลาต่อระดับบลายด์");
      const state: Snapshot = { title, options, ...(minutes ? { clock: { minutes, growth, elapsed: 0 } } : {}), members: {}, game: null, balances: [], receipts: [] };
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const mutation = key();
        const [insert] = await db.batch([
          db.prepare("INSERT INTO game_rooms (id,invite,host,owner_account,revision,snapshot,mutation) VALUES (?,?,?, ?,1,?,?) ON CONFLICT DO NOTHING")
            .bind(id, makeInvite(), "", account, JSON.stringify(state), mutation),
          db.prepare("INSERT INTO game_role_audit (id,room_id,event,at) SELECT ?, id, ?, ? FROM game_rooms WHERE id=? AND owner_account=? AND mutation=? ON CONFLICT(id) DO NOTHING")
            .bind(id, "host_created", Date.now(), id, account, mutation),
        ]);
        if (insert.meta.changes) return response({ id }, 201);
        if ((await readRoom(db, "id", id))?.owner_account === account) return response({ id });
      }
      return bad("สร้างรหัสห้องไม่ได้ชั่วคราว กรุณาลองอีกครั้ง", 503);
    }
    if ((op === "join" || op === "watch" || op === "recoverMember" || op === "inviteLook") && !await allowJoinAttempt(db, req)) return bad("ลองรหัสบ่อยเกินไป รอสักครู่แล้วลองอีกครั้ง", 429);
    if (op === "inviteLook") {
      const room = await readRoom(db, "invite", body.invite);
      if (!room) return missing();
      const state: Snapshot = JSON.parse(room.snapshot);
      if (!["join", "watch"].includes(String(body.intent))) return bad("เลือกประเภทคำเชิญ");
      if (body.intent === "watch" ? !state.watchKey : state.entry === "locked") return missing();
      return response({ look: state.look });
    }
    if (op === "watch") {
      const room = await readRoom(db, "invite", body.invite);
      if (!room) return missing();
      const state: Snapshot = JSON.parse(room.snapshot);
      if (!state.watchKey) return bad("Host ยังไม่ได้เปิดให้ผู้ชมเข้าโต๊ะนี้", 403);
      const result = response({ id: room.id });
      result.headers.set("Set-Cookie", `${watcherCookie}=${hash(state.watchKey + room.id)}; Path=/; Max-Age=86400; HttpOnly; Secure; SameSite=Strict`);
      return result;
    }
    const recovery = op === "recoverMember" && typeof body.recovery === "string"
      ? /^([a-f0-9]{32})\.([a-f0-9]{48})$/i.exec(body.recovery.trim()) : null;
    if (op === "recoverMember" && !recovery) return bad("ตรวจรูปแบบรหัสกู้ที่นั่ง แล้ววางรหัสทั้งหมดจาก Host");
    if (op === "recoverMember" && !actor) return missing();
    for (let attempt = 0; attempt < (op === "join" || op === "act" ? 5 : 1); attempt++) {
      const room = await readRoom(db, op === "join" ? "invite" : "id", op === "join" ? body.invite : recovery?.[1].toLowerCase() ?? body.table);
      if (!room) return op === "join" ? bad("รหัสเชิญไม่ถูกต้องหรือถูกเปลี่ยนแล้ว ขอรหัสล่าสุดจาก Host", 404) : missing();
      const state: Snapshot = JSON.parse(room.snapshot);
      const role = audience(room, state, actor, account);
      if (op === "linkOwner") {
        if (!account || !actor || room.owner_account !== null || room.host !== actor) return missing();
        if (body.revision !== room.revision) return stale();
        const mutation = key();
        const [write] = await db.batch([
          db.prepare("UPDATE game_rooms SET owner_account=?, host='', revision=revision+1, mutation=? WHERE id=? AND owner_account IS NULL AND host=? AND revision=?")
            .bind(account, mutation, room.id, actor, room.revision),
          db.prepare("INSERT INTO game_role_audit (id, room_id, event, at) SELECT ?, id, ?, ? FROM game_rooms WHERE id=? AND mutation=?")
            .bind(key(), "host_account_linked", Date.now(), room.id, mutation),
        ]);
        if (!write.meta.changes) return stale();
        room.owner_account = account;
        room.revision++;
        return response(projectRoom(room, state, actor, "Host", Boolean(account)));
      }
      if (op === "joinStatus") {
        if (!actor || typeof body.id !== "string" || !/^[a-f0-9]{32}$/.test(body.id)) return missing();
        if (state.members[actor]?.approvalId === body.id) return response({ status: "approved", id: room.id });
        if (state.pending?.[actor]?.id === body.id) return response({ status: "pending" });
        if (state.rejected?.some(item => item.id === body.id && item.actor === actor)) return response({ status: "rejected" });
        return response({ status: "unavailable" });
      }
      if (op === "join") {
        if (!actor) return missing();
        if (state.members[actor]) return response({ id: room.id });
        if (state.entry === "locked") return bad("Host ปิดรับผู้เล่นใหม่อยู่", 409);
        const name = nameOf(body.name);
        if (!name) return bad("กรอกชื่อผู้เล่น");
        if (Object.values(state.members).some(member => pokerName(member.name) === pokerName(name))) return bad("ชื่อนี้มีที่นั่งอยู่แล้ว", 409);
        if (Object.keys(state.members).length >= 9) return bad("ที่นั่งเต็มแล้ว", 409);
        if (state.entry === "approval") {
          state.pending ??= {};
          if (state.pending[actor]?.name === name) return response({ pending: { table: room.id, id: state.pending[actor].id } }, 202);
          if (!state.pending[actor] && Object.keys(state.pending).length >= 18) return bad("รายการรออนุมัติเต็มแล้ว", 409);
          state.pending[actor] = { id: key(), name };
          if (!await update(db, room, state)) continue;
          return response({ pending: { table: room.id, id: state.pending[actor].id } }, 202);
        }
        addMember(state, actor, name);
        if (!await update(db, room, state, "player_joined")) continue;
        return response({ id: room.id });
      }
      if (op === "recoverMember" && recovery && actor) {
        const digest = hash(recovery[2].toLowerCase());
        const previous = Object.entries(state.members).find(([, member]) =>
          member.recovery?.digest === digest && member.recovery.expires > Date.now());
        if (!previous) return bad("รหัสกู้ที่นั่งหมดอายุหรือถูกใช้แล้ว", 404);
        if (state.members[actor] && previous[0] !== actor) return bad("เบราว์เซอร์นี้มีที่นั่งในโต๊ะแล้ว", 409);
        const [oldActor, member] = previous;
        delete member.recovery;
        delete state.members[oldActor];
        state.members[actor] = member;
        if (state.pending) delete state.pending[actor];
        if (!await update(db, room, state)) return stale();
        return response({ id: room.id });
      }
      if (!role || (hostOps.has(op) && role !== "Host")) return missing();
      if (!hostOps.has(op) && !playerOps.has(op)) return bad("คำสั่งนี้ไม่รองรับ");
      const seat = actor ? state.members[actor] : undefined;
      if (playerOps.has(op) && !seat) return missing();

      if (op === "act" && typeof body.turnToken === "string") {
        const view = pokerView(state.game, false, seat?.code);
        if (body.turnToken !== turnToken(room, state, seat, view.actions)) return stale();
      } else if (body.revision !== room.revision) return stale();

      let event: "player_removed" | "player_joined" | undefined;
      let recoveryCode: string | undefined;
      if (op === "setRoomLook") {
        if (!validRoomLook(body.look)) return bad("ตรวจธีมโต๊ะและชิป");
        const { felt, chips, crest } = body.look as RoomLook;
        state.look = { felt, chips, crest };
      } else if (op === "equipSeat") {
        if (!account) return bad("เข้าสู่ระบบก่อนแต่งที่นั่ง", 401);
        const saved = await db.prepare("SELECT settings FROM room_profiles WHERE owner=?").bind(account).first<{settings: string}>();
        const profile = saved ? JSON.parse(saved.settings) : profileDefaults;
        seat!.look = {
          avatar: profileValues.avatar.includes(profile.avatar) ? profile.avatar : profileDefaults.avatar,
          frame: validSeatFrame(profile.frame) ? profile.frame : "none",
        };
      } else if (op === "setWatching") {
        if (typeof body.enabled !== "boolean") return bad("เลือกสถานะผู้ชม");
        if (body.enabled) state.watchKey ??= key(32);
        else delete state.watchKey;
      } else if (op === "setEntry") {
        const entry = body.entry;
        if (entry !== "open" && entry !== "approval" && entry !== "locked") return bad("รูปแบบรับผู้เล่นไม่ถูกต้อง");
        state.entry = entry;
        if (entry !== "approval") delete state.pending;
      } else if (op === "rotateInvite") {
        if (state.watchKey) state.watchKey = key(32);
        for (let candidate = 0; candidate < 8; candidate++) {
          const invite = makeInvite();
          const result = await db.prepare("UPDATE game_rooms SET invite=?, revision=revision+1, snapshot=? WHERE id=? AND revision=? AND NOT EXISTS (SELECT 1 FROM game_rooms WHERE invite=?)")
            .bind(invite, JSON.stringify({ ...state, pending: undefined }), room.id, room.revision, invite).run();
          if (result.meta.changes) {
            delete state.pending;
            room.invite = invite;
            room.revision++;
            return response(projectRoom(room, state, actor, role, Boolean(account)));
          }
        }
        return stale();
      } else if (op === "approveJoin" || op === "rejectJoin") {
        if (!state.pending) return missing();
        const entry = Object.entries(state.pending).find(([, pending]) => pending.id === body.id);
        if (!entry) return missing();
        const [applicant, pending] = entry;
        if (op === "approveJoin") {
          addMember(state, applicant, pending.name);
          state.members[applicant].approvalId = pending.id;
          event = "player_joined";
        } else {
          state.rejected = [...(state.rejected ?? []).slice(-63), { id: pending.id, actor: applicant }];
        }
        delete state.pending[applicant];
      } else if (op === "issueRecovery") {
        const member = Object.values(state.members).find(member => member.name === body.name);
        if (!member) return missing();
        const secret = key(24);
        member.recovery = { digest: hash(secret), expires: Date.now() + 10 * 60_000 };
        recoveryCode = room.id + "." + secret;
      } else if (op === "configure") {
        const options = optionsOf(body);
        if (!options || state.game) return bad("ตั้งค่า Chips และ blinds ได้ก่อนเริ่มเกม");
        state.options = options;
      } else if (op === "resetStats") {
        if (handOpen(state.game)) return bad("จบหรือยกเลิกมือก่อนล้างสถิติ", 409);
        state.game = resetPokerBalances(state.game);
        if (state.game) state.game.history = [];
        state.balances = [];
        state.receipts = [];
      } else if (op === "deleteReceipt") {
        state.receipts = state.receipts.filter(entry => entry.id !== body.receipt);
      } else if (op === "archive") {
        if (handOpen(state.game)) return bad("จบมือก่อนปิดเกม", 409);
        let receipt: ReturnType<typeof pokerReceipt>;
        try { receipt = pokerReceipt(state.game, Date.now()); }
        catch (error) { if (error instanceof Error && error.constructor === Error) throw new GameRuleError(error.message); throw error; }
        if (!receipt) return bad("ยังไม่มีเกมให้บันทึก");
        if (state.receipts.length >= 100) return bad("ใบสรุปเต็ม ลบใบสรุปเก่าก่อนปิดเกม", 409);
        state.receipts.unshift({ id: key(), receipt, ...(state.look ? { look: state.look } : {}) });
        state.balances = mergePokerBalances(state.balances, pokerBalances(state.game));
        state.game = null;
        if (state.clock) { delete state.clock.startedAt; state.clock.elapsed = 0; }
      } else if (op === "removePlayer") {
        const entry = Object.entries(state.members).find(([, member]) => member.name === body.name);
        if (!entry) return missing();
        if (state.game) state.game = runGame(state, "removeSeat", { seatCode: entry[1].code });
        delete state.members[entry[0]];
        event = "player_removed";
      } else if (playerOps.has(op)) {
        // The client never chooses the code, acting player or role.
        state.game = runGame(state, op, { code: seat!.code, action: body.move, amount: body.amount, chips: body.chips }, false);
      } else {
        const clock = state.clock;
        const now = Date.now();
        const elapsed = clock ? (clock.elapsed ?? 0) + (clock.startedAt ? Math.max(0, now - clock.startedAt) : 0) : 0;
        if (op === "start") {
          if (!state.game) state.game = seedGame(state);
          if (state.clock) {
            const levels = Math.floor(elapsed / (state.clock.minutes * 60_000));
            const multiplier = (1 + (state.clock.growth ?? 100) / 100) ** Math.min(40, levels);
            const big = Math.min(state.options.stack, Math.round(state.options.bb * multiplier));
            state.game.sb = Math.min(big - 1, Math.round(state.options.sb * multiplier));
            state.game.bb = big;
          }
        }
        state.game = runGame(state, op, op === "settle" ? { winnerNames: body.winnerNames } : {});
        if (clock) {
          clock.elapsed = elapsed;
          clock.startedAt = handOpen(state.game) && !state.game.paused ? now : undefined;
        }
      }
      if (state.clock?.startedAt && (!handOpen(state.game) || state.game.paused)) {
        state.clock.elapsed = (state.clock.elapsed ?? 0) + Math.max(0, Date.now() - state.clock.startedAt);
        delete state.clock.startedAt;
      }
      if (["act", "start", "archive", "pause", "resume", "cancelHand", "settle", "undoResult", "removePlayer"].includes(op)) state.turnNonce = key();
      if (JSON.stringify(state).length > 750_000) return bad("พื้นที่บันทึกโต๊ะเต็ม กรุณาลบใบสรุปเก่า", 409);
      if (!await update(db, room, state, event)) {
        if (op === "act" && typeof body.turnToken === "string") continue;
        return stale();
      }
      return response({ ...projectRoom(room, state, actor, role, Boolean(account)), ...(recoveryCode ? { recoveryCode } : {}) });
    }
    return stale();
  } catch (error) {
    if (error instanceof PasskeyRequestError) return bad(error.message, error.status);
    if (error instanceof GameRuleError) return bad(pokerErrorText(error.message));
    await recordError(db, "room_write");
    return bad("บันทึกข้อมูลไม่สำเร็จ", 500);
  }
}
