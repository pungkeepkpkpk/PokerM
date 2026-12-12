import { pokerReceipt } from "../../../lib/poker-session.mjs";
import { mergePokerBalances, pokerBalances, pokerName, resetPokerBalances, unpackPoker } from "../../../lib/poker-money.mjs";
import { applyPoker, pokerView } from "../../../lib/poker.mjs";
import { env } from "cloudflare:workers";
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { amountToCents, MAX_CENTS, MAX_PLAYERS, MAX_ROUNDS, nextRoundNumber, summarize } from "../../../lib/ledger.mjs";

import { MAX_MOVES, moveKinds, type LiveRound, type Move } from "../../../lib/live-round";

export const dynamic = "force-dynamic";

type Player = {id: string; name: string};
type Entry = {id: string; cents: number};
type Round = {id: string; number: number; entries: Entry[]};
type Ledger = {players: Player[]; rounds: Round[]; step: number; nextRoundNumber?: number; lastMutationId?: string};
type Stored = {data: string; revision: number; username: string; password: string; view_key: string};
type Bindings = Cloudflare.Env & { SETUP_KEY?: string; PASSWORD_PEPPER?: string };

const adminCookie = "__Host-circle-admin";
const viewerCookie = "__Host-circle-view";
const sessionSeconds = 12 * 60 * 60;
const roster = ["Guide","Jeng","Oat","Phoo","Pond","Porsche","Prem","Pungkee","Vic"];

function reply(data: unknown, status = 200, cookie?: string | string[]) {
  const headers = new Headers({
    "Cache-Control":"no-store",
    "X-Content-Type-Options":"nosniff",
    "Referrer-Policy":"no-referrer",
    "X-Robots-Tag":"noindex, nofollow",
  });
  if (cookie) for (const value of Array.isArray(cookie)?cookie:[cookie]) headers.append("Set-Cookie",value);
  return Response.json(data,{status,headers});
}

function cookie(req: Request, name: string) {
  return req.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${name}=([a-f0-9]{64})(?:;|$)`))?.[1] ?? "";
}

function cookieValue(name: string, value: string, seconds: number) {
  return `${name}=${value}; Max-Age=${seconds}; Path=/; Secure; HttpOnly; SameSite=Strict`;
}

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const randomKey = () => randomBytes(32).toString("hex");
const now = () => Math.floor(Date.now()/1000);
const uuid = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
const goodKey = (key: unknown): key is string => typeof key === "string" && /^[a-f0-9]{64}$/.test(key);

function same(a: string, b: string) {
  return timingSafeEqual(Buffer.from(hash(a),"hex"),Buffer.from(hash(b),"hex"));
}

async function passwordDigest(password: string, salt = randomBytes(16).toString("hex")) {
  const pepper = (env as Bindings).PASSWORD_PEPPER;
  if (!goodKey(pepper)) throw new Error("Password verification is not configured");
  const prepared = createHmac("sha256",Buffer.from(pepper,"hex")).update(password).digest();
  const key = await crypto.subtle.importKey("raw",prepared,"PBKDF2",false,["deriveBits"]);
  const derived = await crypto.subtle.deriveBits({
    name:"PBKDF2",hash:"SHA-256",salt:Buffer.from(salt,"hex"),iterations:100_000,
  },key,256);
  return `${salt}:${Buffer.from(derived).toString("hex")}`;
}

async function isAdmin(req: Request, db: D1Database) {
  const token = cookie(req,adminCookie);
  if (!token) return false;
  return Boolean(await db.prepare("SELECT 1 FROM admin_sessions WHERE token = ? AND expires > ?")
    .bind(hash(token),now()).first());
}

async function newSession(db: D1Database, data: unknown) {
  const token = randomKey();
  await db.batch([
    db.prepare("DELETE FROM admin_sessions WHERE expires <= ?").bind(now()),
    db.prepare("INSERT INTO admin_sessions (token,expires) VALUES (?,?)").bind(hash(token),now()+sessionSeconds),
  ]);
  return reply(data,200,cookieValue(adminCookie,token,sessionSeconds));
}

async function current(db: D1Database) {
  return await db.prepare("SELECT revision,data,username,password,view_key FROM ledger WHERE id = 1").first<Stored>();
}

function view(row: Stored, admin: boolean) {
  const data = JSON.parse(row.data) as Ledger;
  return {configured:true,mode:admin?"admin":"viewer",revision:row.revision,
    stats:summarize(data),
    ...(admin ? {data,username:row.username,viewKey:row.view_key} : {}),
  };
}

function error(message: string, status = 400) {
  return reply({message},status);
}

function boundedCents(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && Math.abs(value) <= MAX_CENTS;
}

function readMoves(value: unknown, players: Set<string>): Move[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_MOVES) return null;
  const seen = new Set<string>();
  const moves: Move[] = [];
  for (const item of value) {
    if (!item || !uuid(item.id) || seen.has(item.id) || !players.has(item.playerId) ||
        !moveKinds.includes(item.kind) || (item.cents !== null && !boundedCents(item.cents)) ||
        (item.kind === "adjust" && !boundedCents(item.delta))) return null;
    seen.add(item.id);
    moves.push({id:item.id,playerId:item.playerId,kind:item.kind,cents:item.cents,
      ...(item.kind === "adjust" ? {delta:item.delta} : {}),
    });
  }
  return moves;
}

async function liveView(db: D1Database, row: Stored) {
  const data = JSON.parse(row.data) as Ledger;
  const latest = await db.prepare("SELECT snapshot,updated_at FROM live_round WHERE id = 1 AND revision = ?")
    .bind(row.revision).first<{snapshot:string; updated_at:number}>();
  return reply({
    players:data.players,
    rounds:data.rounds.map(({id,number})=>({id,number,revision:row.revision})),
    live:latest ? JSON.parse(latest.snapshot) : null,
    updatedAt:latest?.updated_at ?? null,
  });
}

async function savedRoundView(db: D1Database, row: Stored, id: string) {
  const round = (JSON.parse(row.data) as Ledger).rounds.find(round=>round.id === id);
  if (!round) return error("ไม่พบรอบที่เลือก",404);
  const archive = await db.prepare("SELECT moves FROM round_activity WHERE round_id = ?")
    .bind(id).first<{moves:string}>();
  return reply({number:round.number,entries:round.entries,moves:archive ? JSON.parse(archive.moves) : []});
}

async function publishLive(db: D1Database, row: Stored, data: Ledger, body: Record<string,unknown>) {
  const currentRound = body.id ? data.rounds.find(r=>r.id === body.id) : undefined;
  if (body.id && !currentRound) return error("ไม่พบรอบที่จะแก้ไข",404);
  if (!body.id && (!uuid(body.draftId) || data.rounds.some(r=>r.id === body.draftId))) {
    return error("รอบนี้ถูกบันทึกแล้ว",409);
  }
  if (!Array.isArray(body.entries) || body.entries.length > MAX_PLAYERS) return error("ข้อมูล Live View ไม่ถูกต้อง");
  const valid = new Set(data.players.map(player=>player.id));
  const seen = new Set<string>();
  const entries: LiveRound["entries"] = [];
  for (const entry of body.entries) {
    if (!entry || !valid.has(entry.id) || seen.has(entry.id)) return error("ข้อมูล Live View ไม่ถูกต้อง");
    seen.add(entry.id);
    entries.push({id:entry.id,cents:amountToCents(entry.amount)});
  }
  const moves = readMoves(body.moves,valid);
  if (!moves) return error("รายการกด Live View ไม่ถูกต้อง");
  const snapshot: LiveRound = {number:currentRound?.number??nextRoundNumber(data),
    editing:Boolean(currentRound),entries,moves};
  const result = await db.prepare(`INSERT INTO live_round (id,revision,snapshot,updated_at)
    SELECT 1,revision,?,? FROM ledger WHERE id = 1 AND revision = ?
    ON CONFLICT(id) DO UPDATE SET revision = excluded.revision, snapshot = excluded.snapshot, updated_at = excluded.updated_at`)
    .bind(JSON.stringify(snapshot),Date.now(),row.revision).run();
  return result.meta.changes ? reply({ok:true}) : error("ยอดเพิ่งอัปเดต",409);
}

function readPoker(db:D1Database) {
  return db.prepare("SELECT revision,snapshot FROM poker_table WHERE id=1").first<{revision:number;snapshot:string}>();
}

export async function GET(req: Request) {
  try {
    const db = env.DB!;
    const row = await current(db);
    const params = new URL(req.url).searchParams;
    const live = params.has("live");
    const round = params.get("round");
    const pokerExtra=["pokerHistory","pokerArchives","pokerArchive"].some(key=>params.has(key));
    const admin = row ? await isAdmin(req,db) : false;
    const key = cookie(req,viewerCookie);
    if (!row || !(admin || (key && same(key,row.view_key)))) {
      if (live || round || pokerExtra || params.has("poker") || params.has("pokerStats")) return error("เปิดจากลิงก์ดูยอดหรือเข้าสู่ระบบเพื่อดู Live View",403);
      return reply({configured:Boolean(row),mode:"guest"});
    }
    if (params.has("poker")) {
      const row=await readPoker(db);
      const {table}=unpackPoker(row?JSON.parse(row.snapshot):null);
      return reply({...pokerView(table,admin,req.headers.get("x-poker-seat")),revision:row?.revision??0});
    }
    if (params.has("pokerStats")) {
      const row=await readPoker(db);
      const {table,balances}=unpackPoker(row?JSON.parse(row.snapshot):null);
      return reply({balances:mergePokerBalances(balances,pokerBalances(table)),revision:row?.revision??0});
    }
    if (params.has("pokerHistory")) {
      const row=await readPoker(db);
      const {table}=unpackPoker(row?JSON.parse(row.snapshot):null);
      return reply({history:table?.history??[]});
    }
    if (params.has("pokerArchives")) {
      const before=Number(params.get("before")??Number.MAX_SAFE_INTEGER);
      if(!Number.isSafeInteger(before)||before<2)return error("Bad archive cursor");
      const result=await db.prepare(`SELECT id,json_extract(snapshot,'$.closedAt') AS closedAt,
        json_extract(snapshot,'$.handCount') AS handCount,revision AS paid FROM poker_table WHERE id>1 AND id<? ORDER BY id DESC LIMIT 21`)
        .bind(before).all<{id:number;closedAt:number;handCount:number;paid:number}>();
      const sessions=result.results.slice(0,20);
      return reply({sessions,next:result.results.length>20?sessions.at(-1)?.id:null});
    }
    if (params.has("pokerArchive")) {
      const id=Number(params.get("pokerArchive"));
      if(!Number.isSafeInteger(id)||id<2)return error("Bad archive ID");
      const row=await db.prepare("SELECT revision,snapshot FROM poker_table WHERE id=?").bind(id).first<{revision:number;snapshot:string}>();
      if(!row)return error("ไม่พบเกมนี้",404);
      return reply({...JSON.parse(row.snapshot),paid:Boolean(row.revision)});
    }
    if (round) return await savedRoundView(db,row,round);
    if (live) return await liveView(db,row);
    return reply(view(row,admin));
  } catch {
    return error("โหลดข้อมูลไม่ได้ ลองอีกครั้ง",500);
  }
}

function normalizeName(value: unknown, max: number) {
  if (typeof value !== "string") return "";
  const name = value.normalize("NFKC").trim();
  return name.length <= max && !/[\u0000-\u001f\u007f]/.test(name) ? name : "";
}

const adminLimitSubject = "admin-login";

async function recordLoginAttempt(db: D1Database, subject: string, block: number, limit: number) {
  const result = await db.prepare(`INSERT INTO login_limits (subject,block,attempts) VALUES (?,?,1)
    ON CONFLICT(subject) DO UPDATE SET attempts = CASE WHEN block = excluded.block THEN min(attempts+1,?) ELSE 1 END,
      block = excluded.block RETURNING attempts`)
    .bind(subject,block,limit+1).first<{attempts:number}>();
  return (result?.attempts??limit+1) <= limit;
}

async function limitLogin(req: Request, db: D1Database) {
  const subject = hash(req.headers.get("CF-Connecting-IP") ?? "local");
  const block = Math.floor(now()/900);
  const allowed = await recordLoginAttempt(db,subject,block,8) &&
    await recordLoginAttempt(db,adminLimitSubject,block,24);
  return {allowed,subject};
}

export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  if (origin !== new URL(req.url).origin || !req.headers.get("content-type")?.startsWith("application/json")) {
    return error("คำขอไม่ถูกต้อง",403);
  }

  try {
    const raw = await req.text();
    if (raw.length > 16_384) return error("ข้อมูลยาวเกินไป",413);
    let body;
    try { body = JSON.parse(raw); } catch { return error("ข้อมูลไม่ถูกต้อง"); }
    if (!body || typeof body !== "object" || Array.isArray(body)) return error("ข้อมูลไม่ถูกต้อง");
    const db = env.DB!;
    const row = await current(db);

    if (body.action === "setup") {
      if (row) return error("ตั้งค่าบัญชีแอดมินแล้ว",409);
      const setupKey = (env as Bindings).SETUP_KEY;
      if (!setupKey || !goodKey(body.key) || !same(setupKey,body.key)) return error("ลิงก์ตั้งค่าไม่ถูกต้อง",403);
      const username = normalizeName(body.username,40);
      if (username.length < 2 || typeof body.password !== "string" || body.password.length < 6 || body.password.length > 128) {
        return error("ชื่ออย่างน้อย 2 ตัว และรหัสผ่าน 6–128 ตัว");
      }
      const data: Ledger = {players:roster.map(name => ({id:randomUUID(),name})),rounds:[],step:500};
      const record = {data:JSON.stringify(data),revision:1,username,password:await passwordDigest(body.password),view_key:randomKey()};
      const result = await db.prepare(`INSERT INTO ledger (id,revision,data,username,password,view_key)
        VALUES (1,1,?,?,?,?) ON CONFLICT(id) DO NOTHING`)
        .bind(record.data,record.username,record.password,record.view_key).run();
      if (!result.meta.changes) return error("ตั้งค่าบัญชีแอดมินแล้ว",409);
      return newSession(db,view(record,true));
    }

    if (!row) return error("แอดมินยังไม่ได้ตั้งค่าบัญชี",409);
    if (body.action === "viewer") {
      const key = body.key ?? cookie(req,viewerCookie);
      if (!goodKey(key) || !same(key,row.view_key)) return error("เปิดจากลิงก์วงเพื่อเข้าชม",403);
      const adminToken = cookie(req,adminCookie);
      if (adminToken) {
        await db.prepare("DELETE FROM admin_sessions WHERE token = ?").bind(hash(adminToken)).run();
      }
      return reply(view(row,false),200,[
        cookieValue(viewerCookie,key,7*24*60*60),
        cookieValue(adminCookie,"",0),
      ]);
    }

    if (body.action === "login") {
      const username = normalizeName(body.username,40);
      if (typeof body.password !== "string" || body.password.length > 256) return error("ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง",401);
      const attempt = await limitLogin(req,db);
      if (!attempt.allowed) return error("ลองหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่",429);
      const digest = await passwordDigest(body.password,row.password.split(":")[0]);
      if (!same(digest,row.password) || username !== row.username) return error("ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง",401);
      await db.batch([
        db.prepare("DELETE FROM login_limits WHERE subject IN (?,?)").bind(attempt.subject,adminLimitSubject),
        db.prepare("DELETE FROM login_limits WHERE block < ?").bind(Math.floor(now()/900)-96),
      ]);
      return newSession(db,view(row,true));
    }

    if (body.action==="poker") {
      const admin=await isAdmin(req,db);
      if(body.op==="deleteArchive"){
        if(!admin)return error("เข้าสู่ระบบแอดมินก่อนลบใบสรุป",403);
        if(!Number.isSafeInteger(body.archiveId)||body.archiveId<2)return error("ใบสรุปไม่ถูกต้อง");
        await db.prepare("DELETE FROM poker_table WHERE id=? AND id>1").bind(body.archiveId).run();
        return reply({ok:true});
      }
      const key=cookie(req,viewerCookie);
      if(!admin&&!(key&&same(key,row.view_key))) return error("Open the room link first.",403);
      const table=await readPoker(db);
      const revision=table?.revision??0;
      if(body.revision!==revision)return error("The table changed. Try again.",409);
      const clearBalances=body.op==="clearBalances";
      const closeTable=body.op==="closeTable";
      if((clearBalances||closeTable)&&!admin)return error("เข้าสู่ระบบแอดมินก่อนจัดการยอด Poker",403);
      const prior=unpackPoker(table?JSON.parse(table.snapshot):null);
      const now=Date.now();
      let game,receipt;
      try {
        if(closeTable){
          receipt=pokerReceipt(prior.table,now);
          if(!receipt)return error("ต้องมีมือที่เล่นและตั้งค่าเรทก่อนปิดเกม");
          game=null;
        }else{
          game=clearBalances?resetPokerBalances(prior.table):
            applyPoker(prior.table,{...body,action:body.move,now},admin,()=>randomBytes(6).toString("hex"));
          if(admin&&["clear","setup"].includes(body.op))receipt=pokerReceipt(prior.table,now,false);
        }
      }catch(cause){return error(cause instanceof Error?cause.message:"Could not complete that action.");}
      const balances=clearBalances?[]:["clear","setup","closeTable"].includes(body.op)
        ?mergePokerBalances(prior.balances,pokerBalances(prior.table)):prior.balances;
      const snapshot=JSON.stringify({table:game,balances});
      const write=table
        ?db.prepare("UPDATE poker_table SET revision=revision+1,snapshot=? WHERE id=1 AND revision=?").bind(snapshot,revision)
        :db.prepare("INSERT INTO poker_table (id,revision,snapshot) VALUES (1,1,?) ON CONFLICT(id) DO NOTHING").bind(snapshot);
      const archiveId=revision+2;
      const results=receipt?await db.batch([
        db.prepare("INSERT INTO poker_table (id,revision,snapshot) SELECT ?,0,? FROM poker_table WHERE id=1 AND revision=?")
          .bind(archiveId,JSON.stringify(receipt),revision),
        write,
      ]):clearBalances&&table?await db.batch([
        db.prepare("UPDATE poker_table SET revision=1 WHERE id>1 AND revision=0 AND EXISTS(SELECT 1 FROM poker_table WHERE id=1 AND revision=?)").bind(revision),
        write,
      ]):[await write.run()];
      if(!results.at(-1)?.meta.changes)return error("The table changed. Try again.",409);
      if(clearBalances)return reply({balances:pokerBalances(game),revision:revision+1});
      const recovery=admin&&["makeRecovery","restoreSeat"].includes(body.op)?game?.recoveryToken:undefined;
      if(body.op==="recoverSeat"){
        const old=prior.table?.recoveryToken?.code;
        const index=prior.table?.seats.findIndex((seat:{code:string})=>seat.code===old)??-1;
        const seatCode=game?.seats[index]?.code;
        return reply({...pokerView(game,admin,seatCode),seatCode,revision:revision+1});
      }
      const seatCode=body.op==="join"
        ?game?.seats.find((seat:{name:string;code:string})=>body.name?pokerName(seat.name)===pokerName(body.name):seat.code===body.code)?.code
        :undefined;
      return reply({...pokerView(game,admin,seatCode??body.code),seatCode,recovery,archiveId:receipt?archiveId:undefined,revision:revision+1});
    }
    if (!(await isAdmin(req,db))) return error("เข้าสู่ระบบแอดมินก่อนแก้ไข",403);
    if (body.action === "logout") {
      await db.prepare("DELETE FROM admin_sessions WHERE token = ?").bind(hash(cookie(req,adminCookie))).run();
      return reply({ok:true},200,cookieValue(adminCookie,"",0));
    }
    const conflict = () => error("ยอดเพิ่งอัปเดต กรุณาโหลดข้อมูลล่าสุดแล้วบันทึกอีกครั้ง",409);
    if (body.action !== "saveRound" && body.revision !== row.revision) return conflict();

    const data = JSON.parse(row.data) as Ledger;
    if (body.action === "publishLive") return await publishLive(db,row,data,body);
    let viewKey = row.view_key;
    let archived: {roundId:string; moves:Move[]} | undefined;
    let cleanup: {roundId?:string} | undefined;
    if (body.action === "deleteRound") {
      const index = data.rounds.findIndex(round=>round.id === body.id);
      if (index < 0) return error("ไม่พบรอบที่จะลบ",404);
      data.nextRoundNumber = nextRoundNumber(data);
      const [removed] = data.rounds.splice(index,1);
      cleanup = {roundId:removed.id};
    } else if (body.action === "resetData") {
      data.rounds = [];
      data.nextRoundNumber = 1;
      cleanup = {};
    } else if (body.action === "rotateViewer") {
      viewKey = randomKey();
    } else if (body.action === "addPlayer") {
      const name = normalizeName(body.name,40);
      if (!name) return error("กรอกชื่อผู้เล่นไม่เกิน 40 ตัวอักษร");
      if (data.players.length >= MAX_PLAYERS) return error("รายชื่อผู้เล่นเต็มแล้ว");
      if (data.players.some(p => p.name.toLowerCase() === name.toLowerCase())) return error("มีชื่อนี้ในรายชื่อแล้ว");
      data.players.push({id:randomUUID(),name});
    } else if (body.action === "setStep") {
      const step = amountToCents(body.step);
      if (!step || step < 0) return error("ใส่ค่าปุ่มลัดเป็นจำนวนบวก");
      data.step = step;
    } else if (body.action === "saveRound") {
      if (!Array.isArray(body.entries) || body.entries.length < 2 || body.entries.length > MAX_PLAYERS) {
        return error("เลือกผู้เล่นอย่างน้อย 2 คน");
      }
      const entries: Entry[] = [];
      const used = new Set<string>();
      const valid = new Set(data.players.map(p => p.id));
      for (const e of body.entries) {
        if (!e || typeof e.id !== "string" || !valid.has(e.id) || used.has(e.id)) return error("ตรวจสอบรายชื่อผู้เล่นในรอบนี้");
        const cents = amountToCents(e.amount);
        if (cents === null) return error("กรอกยอดให้ครบและใช้ทศนิยมไม่เกิน 2 ตำแหน่ง");
        used.add(e.id);
        entries.push({id:e.id,cents});
      }
      if (entries.reduce((sum,e) => sum+e.cents,0)) return error("ยอดของรอบนี้ต้องรวมได้ 0 บาทก่อนบันทึก");
      const draftId = body.draftId;
      if (!body.id && draftId !== undefined) {
        if (!uuid(draftId)) {
          return error("ข้อมูลรอบใหม่ไม่ถูกต้อง");
        }
        const saved = data.rounds.find(round => round.id === draftId);
        if (saved) {
          const stored = new Map(saved.entries.map(entry => [entry.id,entry.cents]));
          if (stored.size === entries.length && entries.every(entry => stored.get(entry.id) === entry.cents)) {
            return reply(view(row,true));
          }
          return error(`รอบ ${saved.number} ถูกบันทึกแล้ว เปิดรอบนี้จากประวัติเพื่อแก้ยอด`,409);
        }
      }
      if (body.revision !== row.revision) return conflict();
      const existing = body.id ? data.rounds.find(r => r.id === body.id) : undefined;
      if (body.id && !existing) return error("ไม่พบรอบที่จะแก้ไข",404);
      const moves = readMoves(body.moves,valid);
      if (!moves) return error("รายการกดของรอบนี้ไม่ถูกต้อง");
      const roundId = existing?.id ?? draftId ?? randomUUID();
      if (existing) {
        existing.entries = entries;
      } else {
        if (data.rounds.length >= MAX_ROUNDS) return error("สมุดยอดนี้บันทึกครบ 1,000 รอบแล้ว");
        const number = nextRoundNumber(data);
        data.rounds.push({id:roundId,number,entries});
        data.nextRoundNumber = number + 1;
      }
      if (moves.length) {
        const archive = existing ? await db.prepare("SELECT moves FROM round_activity WHERE round_id = ?").bind(roundId).first<{moves:string}>() : null;
        const previous = archive ? JSON.parse(archive.moves) as Move[] : [];
        const merged = new Map([...previous,...moves].map(move=>[move.id,move]));
        archived = {roundId,moves:[...merged.values()].slice(-MAX_MOVES)};
      }
    } else {
      return error("ไม่พบคำสั่ง",404);
    }

    if (archived || cleanup) data.lastMutationId = randomUUID();
    const serialized = JSON.stringify(data);
    if (serialized.length > 750_000) return error("สมุดยอดนี้บันทึกข้อมูลเต็มแล้ว");
    const update = db.prepare(`UPDATE ledger SET revision = revision + 1, data = ?, view_key = ?
      WHERE id = 1 AND revision = ?`).bind(serialized,viewKey,row.revision);
    const writes: D1PreparedStatement[] = [update];
    const completedWrite = "SELECT 1 FROM ledger WHERE id = 1 AND revision = ? AND json_extract(data,'$.lastMutationId') = ?";
    const revision = row.revision + 1;
    if (archived) {
      writes.push(db.prepare(`INSERT INTO round_activity (round_id,moves)
        SELECT ?,? WHERE EXISTS (${completedWrite})
        ON CONFLICT(round_id) DO UPDATE SET moves = excluded.moves`)
        .bind(archived.roundId,JSON.stringify(archived.moves),revision,data.lastMutationId));
    }
    if (cleanup) {
      writes.push(cleanup.roundId
        ? db.prepare(`DELETE FROM round_activity WHERE round_id = ? AND EXISTS (${completedWrite})`)
          .bind(cleanup.roundId,revision,data.lastMutationId)
        : db.prepare(`DELETE FROM round_activity WHERE EXISTS (${completedWrite})`).bind(revision,data.lastMutationId));
      writes.push(db.prepare(`DELETE FROM live_round WHERE EXISTS (${completedWrite})`).bind(revision,data.lastMutationId));
    }
    const [result] = writes.length === 1 ? [await update.run()] : await db.batch(writes);
    if (!result.meta.changes) return conflict();
    return reply(view({...row,revision:row.revision+1,data:serialized,view_key:viewKey},true));
  } catch (cause) {
    console.error("Ledger POST failed",cause instanceof Error ? cause.name : "UnknownError");
    return error("บันทึกไม่สำเร็จ ลองอีกครั้ง",500);
  }
}
