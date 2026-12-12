"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import qrcode from "qrcode-generator";
import { profileDefaults } from "../../lib/room-profile.mjs";
import { usePasskey } from "../../lib/passkey-browser.mjs";
import ConfirmAction from "../confirm-action";
import { money, signed, tone } from "../../lib/ledger-client";
import styles from "./rooms.module.css";
import { PokerChipStacks, PokerSeatTokens, pokerSeatPosition } from "../poker-table-visuals";
import { pokerMoveText, pokerResultText } from "../../lib/poker-copy";

type Options = { stack: number; sb: number; bb: number };
type Seat = { name: string; stack: number; total: number; bet: number; in: boolean; fold: boolean; sittingOut?: boolean; chipAdjustment?: number; netCents?: number; lastMove?: string; lastAction?: string };
type Game = { phase: string; hand: number; turn: number | null; seats: Seat[]; button: number; small?: number; big?: number; result?: string; paused?: boolean };
type Balance = { name: string; cents: number };
type HistoryRow = { number?: number; hand?: number; result?: string; moves?: { actor: string; move: string }[] };
type Room = {
  id: string; revision: number; title: string; role: "Host" | "Player"; options: Options; invite?: string; seat?: string; members: string[];
  needsOwnerLink: boolean; dealerDue?: number; game: Game | null; actions: { due: number; min: number; max: number; raise: boolean } | null; you: number; street?: string;
  pots: { amount: number; eligible: number[]; refund: number | null }[];
  history: HistoryRow[]; balances: Balance[];
  receipts: { id: string; receipt: { closedAt: number; handCount: number; balances: Balance[]; history?: HistoryRow[] } }[];
};
type Page = "table" | "dealer" | "stats";
type RoomProfile = { sound: boolean; table: string; chips: string; avatar: string };
type Location = { table: string; page: Page; mode?: string; invite?: string };
const avatars: Record<string, string> = { spade: "♠", heart: "♥", club: "♣", diamond: "♦" };
const pages: { id: Page; label: string }[] = [{ id: "table", label: "โต๊ะเล่น" }, { id: "dealer", label: "Dealer" }, { id: "stats", label: "สถิติ" }];
const initial: Location = { table: "", page: "table" };

function readLocation(): Location {
  const url = new URL(location.href);
  const page = url.searchParams.get("page");
  const mode = url.searchParams.get("mode") ?? "";
  const linked = new URLSearchParams(url.hash.slice(1)).get("join") ?? "";
  const valid = /^(?:[a-z][0-9][a-z][0-9][a-z][0-9]|[a-f0-9]{32})$/i.test(linked) ? linked : "";
  if (valid) sessionStorage.setItem("circle-invite", valid);
  return { table: url.searchParams.get("table") ?? "", page: page === "dealer" || page === "stats" ? page : "table", mode,
    invite: mode === "join" ? valid || sessionStorage.getItem("circle-invite") || "" : "" };
}

class RoomRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function request<T>(query = "", body?: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const res = await fetch("/api/rooms" + query, body
    ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal }
    : { cache: "no-store", signal });
  const payload = await res.json() as T & { message?: string };
  if (!res.ok) throw new RoomRequestError(payload.message ?? "เชื่อมต่อไม่ได้", res.status);
  return payload;
}

function OptionsFields({ options }: { options: Options }) {
  return <div className={styles.fields}>
    <label>Chips เริ่มต้น<input name="stack" type="number" min="2" max="1000000" defaultValue={options.stack} required /></label>
    <label>SB<input name="sb" type="number" min="1" max="1000000" defaultValue={options.sb} required /></label>
    <label>BB<input name="bb" type="number" min="2" max="1000000" defaultValue={options.bb} required /></label>
  </div>;
}

function optionData(form: FormData) {
  return { stack: Number(form.get("stack")), sb: Number(form.get("sb")), bb: Number(form.get("bb")) };
}

export default function RoomsPage() {
  const [route, setRoute] = useState(initial);
  const [room, setRoom] = useState<Room | null>(null);
  const [owner, setOwner] = useState<{ enabled: boolean; signedIn: boolean; google?: boolean; profile?: RoomProfile; chatGPT?: boolean; hasPasskey?: boolean; tables: { id: string; title: string }[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [wager, setWager] = useState("");
  const [raiseOpen, setRaiseOpen] = useState(false);
  const [winners, setWinners] = useState<Record<number, string[]>>({});
  const [confirmation, setConfirmation] = useState<{ title: string; description: string; action: Record<string, unknown>; revision: number } | null>(null);
  const lock = useRef(false);
  const createId = useRef("");

  useEffect(() => {
    const read = () => setRoute(readLocation());
    read();
    setLoading(false);
    if (new URLSearchParams(location.search).has("authError")) setError("เข้าสู่ระบบด้วย Google ไม่สำเร็จ กรุณาลองอีกครั้ง");
    window.addEventListener("popstate", read);
    window.addEventListener("hashchange", read);
    return () => { window.removeEventListener("popstate", read); window.removeEventListener("hashchange", read); };
  }, []);

  function go(table = "", page: Page = "table") {
    const url = table ? "?table=" + encodeURIComponent(table) + "&page=" + page : location.pathname;
    history.pushState(null, "", url);
    setNotice("");
    setError("");
    setRoute({ table, page });
  }

  useEffect(() => {
    if (!route.table) return;
    setRoom(null);
    setOffline(false);
    setLoading(true);
    const controller = new AbortController();
    let timer: number | undefined;
    let pending = false;
    async function poll() {
      if (pending || document.hidden) return;
      window.clearTimeout(timer);
      pending = true;
      try {
        const next = await request<Room>("?table=" + encodeURIComponent(route.table), undefined, controller.signal);
        if (controller.signal.aborted) return;
        setRoom(current => current && current.revision > next.revision ? current : next);
        setOffline(false);
      } catch (error) {
        if (!controller.signal.aborted) {
          if (error instanceof RoomRequestError && [401, 403, 404].includes(error.status)) setRoom(null);
          setOffline(true);
        }
      } finally {
        pending = false;
        if (!controller.signal.aborted) {
          setLoading(false);
          if (!document.hidden) timer = window.setTimeout(poll, 1200);
        }
      }
    }
    const refresh = () => { if (!document.hidden) void poll(); };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
    void poll();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, [route.table]);

  useEffect(() => {
    const controller = new AbortController();
    request<NonNullable<typeof owner>>("?owned=1", undefined, controller.signal).then(info => {
      if (!controller.signal.aborted) setOwner(info);
    }).catch(() => {});
    return () => controller.abort();
  }, [route.table]);

  useEffect(() => { setWager(""); setRaiseOpen(false); setWinners({}); }, [room?.id, room?.game?.hand, room?.game?.turn, room?.street]);

  async function submit(action: Record<string, unknown>, checkRevision?: number) {
    if (lock.current || (route.table && offline)) return;
    if (checkRevision !== undefined && checkRevision !== room?.revision) {
      setError("สถานะโต๊ะเปลี่ยนแล้ว โปรดตรวจอีกครั้ง");
      return;
    }
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (action.op === "create" || action.op === "join") {
        if (action.op === "join") await request("", { op: "session" });
        if (action.op === "create" && !createId.current) createId.current = crypto.randomUUID();
        const data = await request<{ id: string }>("", { ...action, requestId: createId.current });
        createId.current = "";
        if (action.op === "join") sessionStorage.removeItem("circle-invite");
        go(data.id);
      } else if (room) {
        const data = await request<Room>("", { ...action, table: room.id, revision: room.revision });
        setRoom(current => current?.id === data.id && current.revision <= data.revision ? data : current);
        if (action.op === "act" && (owner?.profile?.sound ?? true)) {
          const path = action.move === "fold" ? "/poker-audio/fold-failure.mp3" : "/poker-audio/raise-register.mp3";
          const audio = audioRef.current ?? (audioRef.current = new Audio());
          audio.src = path;
          void audio.play().catch(() => {});
        }
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "ส่งคำขอไม่สำเร็จ"); }
    finally { lock.current = false; setBusy(false); }
  }

  const activeRoom = room?.id === route.table ? room : null;
  const game = activeRoom?.game;
  const invite = activeRoom?.invite;
  useEffect(() => {
    setInviteLink(invite ? new URL("/rooms?mode=join#join=" + encodeURIComponent(invite), window.location.origin).href : "");
  }, [invite]);
  const qrData = useMemo(() => {
    if (!inviteLink) return "";
    const code = qrcode(0, "M");
    code.addData(inviteLink);
    code.make();
    return code.createDataURL(5, 20);
  }, [inviteLink]);
  const profile = owner?.profile ?? profileDefaults;
  const host = activeRoom?.role === "Host";
  const active = game?.phase === "playing" || game?.phase === "showdown";
  const player = game && game.seats[activeRoom?.you ?? -1];
  const actions = activeRoom?.actions;
  const unavailable = busy || offline;
  const playingPage = route.page === "table";
  const yourTurn = playingPage && Boolean(actions) && !offline;
  const due = playingPage ? actions?.due : activeRoom?.dealerDue;
  const mode = route.mode || "";
  const returnPath = route.table ? "/rooms?" + new URLSearchParams({table: route.table, page: route.page}) : "/rooms" + (mode ? "?mode=" + mode : "");
  const signIn = "/signin-with-chatgpt?return_to=" + encodeURIComponent(returnPath);
  const [supportsPasskey, setSupportsPasskey] = useState(false);
  useEffect(() => { setSupportsPasskey(Boolean(window.PublicKeyCredential && navigator.credentials)); }, []);
  async function passkey(mode: "login" | "register" | "signout") {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      if (mode === "signout") {
        await request("", { op: "passkey/signout" });
        if (owner?.chatGPT) {
          window.location.assign("/signout-with-chatgpt?return_to=" + encodeURIComponent("/rooms"));
          return;
        }
      } else {
        await usePasskey((op: string, body: Record<string, unknown>) => request("", { op, ...body }), mode === "register");
      }
      window.location.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "ใช้ Passkey ไม่สำเร็จ");
    } finally { lock.current = false; setBusy(false); }
  }

  function hostLogin() {
    return <div className={styles.buttons}>
      {supportsPasskey && <><button type="button" className={styles.primary} disabled={busy} onClick={() => void passkey("login")}>เข้าสู่ระบบด้วย Passkey</button>
        <button type="button" disabled={busy} onClick={() => void passkey("register")}>สร้างบัญชี Host ด้วย Passkey</button></>}
      {owner?.google && <a className={styles.secondaryLink} href={"/api/rooms/google?mode=" + encodeURIComponent(mode || "login")}>เข้าสู่ระบบด้วย Google</a>}
      {owner?.chatGPT && <a href={signIn} target="_top">เข้าสู่ระบบด้วย ChatGPT</a>}
      {!supportsPasskey && !owner?.chatGPT && !owner?.google && <p>เปิดหน้านี้ในเบราว์เซอร์ที่รองรับ Passkey เพื่อเข้าสู่ระบบ Host</p>}
    </div>;
  }

  const pad = game?.seats.reduce((total, seat) => total + seat.total, 0) ?? 0;

  function play(move: "match" | "raise" | "fold", amount?: number) {
    if (!activeRoom || !player || !actions || unavailable) return;
    const action = { op: "act", move, amount };
    const chips = move === "match" ? actions.due : (amount ?? 0) - player.bet;
    if (move !== "fold" && chips === player.stack) {
      setConfirmation({ title: move === "match" ? `Call ${chips} Chips?` : `All-in ${chips} Chips?`, description: "ใช้ Chips จำลองที่เหลือทั้งหมดในมือนี้", action, revision: activeRoom.revision });
    } else void submit(action);
  }

  function confirm(title: string, description: string, action: Record<string, unknown>) {
    if (activeRoom) setConfirmation({ title, description, action, revision: activeRoom.revision });
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    try {
      const value = { sound: fields.has("sound"), table: String(fields.get("table")), chips: String(fields.get("chips")), avatar: String(fields.get("avatar")) };
      const result = await request<{ profile: RoomProfile }>("", { op: "saveProfile", profile: value });
      setOwner(current => current ? { ...current, profile: result.profile } : current);
      setNotice("บันทึกการตั้งค่าบัญชีแล้ว");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "บันทึกไม่สำเร็จ"); }
  }

  function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void submit({ op: "join", invite: String(data.get("invite")).trim().toLowerCase(), name: data.get("name") });
  }

  return <main className={`${styles.shell} poker-theme poker-workspace`} data-your-turn={yourTurn || undefined} data-table-theme={profile.table} data-chip-theme={profile.chips} lang="th">
    <div className={styles.roomContent}>
    <header className={styles.header}>
      <a className={styles.brand} href="/">♠ ยอดเงินในวง</a>
      <div className={styles.buttons}>
        {activeRoom && <span className={styles.role}>{activeRoom.role}</span>}
        <a className={styles.secondaryLink} href="/rooms?mode=login">{owner?.signedIn ? (avatars[profile.avatar] ?? "♠") + " บัญชี" : "ล็อกอิน"}</a>
      </div>
    </header>
    {confirmation && <ConfirmAction title={confirmation.title} description={confirmation.description} label="ยืนยัน" danger={confirmation.action.op !== "act"}
      onCancel={() => setConfirmation(null)} onConfirm={() => { setConfirmation(null); void submit(confirmation.action, confirmation.revision); }} />}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {loading && !activeRoom ? <p role="status">กำลังโหลด…</p> : route.table && !activeRoom ? <section className={styles.panel}>
      <h1>เข้าโต๊ะไม่ได้</h1><p>ตรวจลิงก์หรือใช้ชื่อและรหัสเชิญเพื่อเข้าที่นั่ง</p>
      {owner?.enabled && !owner.signedIn && hostLogin()}
      <button type="button" onClick={() => go()}>กลับหน้าเข้าโต๊ะ</button>
    </section> : !activeRoom ? <>
      <section className={`hero ${styles.hero}`}><h1>{mode === "create" ? "สร้างห้อง" : mode === "join" ? "เข้าร่วมห้อง" : mode === "login" ? "บัญชี Poker" : "ห้อง Poker"}</h1>
        <p>{mode === "create" ? "ตั้งค่าชิปเริ่มต้นและ Blind ก่อนส่ง QR ให้ผู้เล่น" : mode === "join" ? "ใช้รหัสจาก Host แล้วเลือกชื่อที่ใช้บนโต๊ะ" : mode === "login" ? "เข้าสู่ระบบเพื่อสร้างห้องและเก็บการตั้งค่าของคุณ" : "สร้างโต๊ะหรือเข้าร่วมด้วยชิปจำลอง"}</p>
      </section>
      <div className={styles.grid}>
        {(!mode || mode === "create") && <section className={styles.panel}><h2>{owner?.signedIn ? "ตั้งค่าโต๊ะ" : "ล็อกอินก่อนสร้างห้อง"}</h2>
          {owner?.signedIn ? <form onSubmit={event => { event.preventDefault(); const data = new FormData(event.currentTarget); void submit({ op: "create", title: data.get("title"), ...optionData(data) }); }}>
            <label>ชื่อโต๊ะ<input name="title" maxLength={60} required /></label>
            <OptionsFields options={{ stack: 300, sb: 1, bb: 2 }} />
            <button className={styles.primary} disabled={busy}>สร้างห้อง</button>
          </form> : owner?.enabled ? hostLogin() : <p role="status">กำลังตรวจสถานะบัญชี…</p>}
        </section>}
        {(!mode || mode === "join") && <section className={styles.panel}><h2>{owner?.signedIn ? "เข้าด้วยบัญชี" : "เข้าด้วย Guest"}</h2>
          <form onSubmit={join}>
            <label>รหัสเชิญ<input key={route.invite || "manual"} name="invite" defaultValue={route.invite || ""} autoCapitalize="characters" spellCheck={false} autoComplete="off" required maxLength={32} placeholder="เช่น A1B2C3" /></label>
            <label>ชื่อที่ใช้เล่น<input name="name" maxLength={30} required /></label>
            <button className={styles.primary} disabled={busy}>{owner?.signedIn ? "เข้าร่วมห้อง" : "เข้าร่วมแบบ Guest"}</button>
          </form>
          {owner?.enabled && !owner.signedIn && <details><summary>สมัครบัญชีหรือเข้าสู่ระบบ</summary>{hostLogin()}</details>}
        </section>}
        {mode === "login" && !owner?.signedIn && <section className={styles.panel}><h2>ล็อกอินหรือสร้างบัญชี</h2>{owner?.enabled ? hostLogin() : <p>กำลังตรวจสถานะบัญชี…</p>}</section>}
      </div>
      {owner?.signedIn && mode !== "join" && <section className={styles.panel}>
        <h2>{mode === "login" ? "ตั้งค่าบัญชี" : "โต๊ะของฉัน"}</h2>
        {mode === "login" && <form className={styles.profileForm} onSubmit={saveProfile}>
          <div className={styles.fields}>
            <label>ธีมโต๊ะ<select name="table" defaultValue={profile.table} key={"table-" + profile.table}><option value="classic">เขียวคลาสสิก</option><option value="midnight">น้ำเงินเข้ม</option><option value="wine">แดงไวน์</option></select></label>
            <label>ธีมชิป<select name="chips" defaultValue={profile.chips} key={"chips-" + profile.chips}><option value="classic">คลาสสิก</option><option value="contrast">สีตัดชัด</option></select></label>
            <label>สัญลักษณ์ผู้เล่น<select name="avatar" defaultValue={profile.avatar} key={"avatar-" + profile.avatar}><option value="spade">♠ โพดำ</option><option value="heart">♥ โพแดง</option><option value="club">♣ ดอกจิก</option><option value="diamond">♦ ข้าวหลามตัด</option></select></label>
          </div>
          <label className={styles.soundLabel}><input name="sound" type="checkbox" defaultChecked={profile.sound} key={String(profile.sound)} /> เสียงประกอบตอนเล่น</label>
          <button className={styles.primary}>บันทึกการตั้งค่า</button>
        </form>}
        <div className={styles.buttons}>{supportsPasskey && <button type="button" disabled={busy} onClick={() => void passkey("register")}>{owner.hasPasskey ? "เพิ่ม Passkey สำรอง" : "เพิ่ม Passkey"}</button>}
          <button type="button" disabled={busy} onClick={() => void passkey("signout")}>ออกจากระบบ Host</button></div>
        {owner.tables.length ? <div className={styles.buttons}>{owner.tables.map(table => <button type="button" key={table.id} onClick={() => go(table.id)}>{table.title}</button>)}</div> : <p>ยังไม่มีโต๊ะในบัญชีนี้</p>}
      </section>}
    </> : <>
      <section className={`hero ${styles.hero}`}><h1>{activeRoom.title}</h1><p>SB {activeRoom.options.sb} / BB {activeRoom.options.bb}</p></section>
      <nav className={styles.nav} aria-label="หน้า Poker">
        {pages.map(page => <button key={page.id} type="button" aria-current={route.page === page.id ? "page" : undefined} disabled={busy} onClick={() => go(activeRoom.id, page.id)}>{page.label}</button>)}
      </nav>
      {offline && <p className={styles.error} role="status">กำลังเชื่อมต่อโต๊ะใหม่…</p>}
      {route.page === "stats" ? <>
        <section className={styles.panel}><h2>ยอดสุทธิ THB จำลอง</h2>
          {activeRoom.balances.length ? <ul className={styles.rows}>{activeRoom.balances.map(row => <li key={row.name}><span>{row.name}</span><strong>{signed(row.cents)} THB</strong></li>)}</ul> : <p>ยังไม่มียอดสุทธิ</p>}
          {host && <button disabled={unavailable || active} type="button" onClick={() => confirm("ล้างสถิติโต๊ะนี้?", "ล้างยอด ประวัติมือ และใบสรุปของโต๊ะนี้", { op: "resetStats" })}>ล้างสถิติโต๊ะนี้</button>}
        </section>
        <section className={styles.panel}><h2>ประวัติและใบสรุป</h2>
          {!activeRoom.history.length && !activeRoom.receipts.length && <p>ยังไม่มีประวัติ</p>}
          {activeRoom.history.map((hand, i) => <details key={i}><summary>มือ {hand.hand ?? hand.number ?? i + 1} · {hand.result ?? "กำลังเล่น"}</summary>{hand.moves?.map((move, j) => <p key={j}>{move.actor} · {move.move}</p>)}</details>)}
          {activeRoom.receipts.map(entry => <details key={entry.id}><summary>{new Date(entry.receipt.closedAt).toLocaleString("th-TH")} · {entry.receipt.handCount} มือ</summary>
            {entry.receipt.balances.map(row => <p key={row.name}>{row.name} · {money(row.cents)} THB</p>)}
            {host && <button type="button" disabled={unavailable} onClick={() => confirm("ลบใบสรุป?", "ลบใบสรุปนี้จากโต๊ะ", { op: "deleteReceipt", receipt: entry.id })}>ลบใบสรุป</button>}
          </details>)}
        </section>
      </> : <>
        <section className={`panel poker-table ${styles.panel}`}>
          <h2>{route.page === "dealer" ? "Dealer View" : "โต๊ะ Poker"}</h2>
          <p role="status">{game ? `มือ ${game.hand} · ${game.paused ? "พักเกม" : game.phase === "playing" ? activeRoom.street : game.phase === "showdown" ? "Showdown" : "จบมือ"}` : "รอเริ่มมือแรก"}</p>
          {game?.turn != null && !game.paused && <div className={`poker-turn-banner${yourTurn ? " poker-turn-yours" : ""}`} role="status">
            <strong>{yourTurn ? "ถึงตาคุณ" : `ตา ${game.seats[game.turn]?.name}`}</strong>
            {due !== undefined && <span>{due ? `Call ${due} Chips` : "Check ได้"}</span>}
          </div>}
          {game ? <div className={`poker-felt ${game.seats.length === 2 ? "poker-heads-up" : ""}`}>
            <div className="poker-center">
              <div className="poker-felt-suits" aria-hidden="true">♠ ♥ ♣ ♦</div>
              <strong>{game.result ? pokerResultText(game.result) : "กองกลาง"}</strong>
              {game.phase !== "finished" && <><span className="poker-pot-label">Pot {pad} Chips</span><PokerChipStacks amount={pad}/></>}
            </div>
            <ol className="poker-seats" role="list">{game.seats.map((seat, i) => {
              const action = seat.sittingOut && (!active || !seat.in) ? "skip" : seat.fold ? "fold"
                : seat.lastAction ?? (active && seat.in && seat.stack === 0 ? "all-in" : undefined);
              return <li key={seat.name} style={pokerSeatPosition(game.seats.length,i)} className={game.turn === i ? "poker-turn" : undefined}
                data-move={action} data-sitting-out={seat.sittingOut || undefined} aria-current={game.turn === i ? "true" : undefined}>
                <div className="poker-seat-content">
                  <div className="poker-seat-info">
                    <strong>{i + 1}. {activeRoom.you === i && owner?.signedIn ? (avatars[profile.avatar] ?? "♠") + " " : ""}{seat.name}{route.page === "table" && activeRoom.you === i ? " (คุณ)" : ""}</strong>
                    {game.turn === i && <small>ถึงตา</small>}
                    {seat.sittingOut && <small>{active && seat.in ? "พักมือถัดไป" : "Sit Out"}</small>}
                  </div>
                  <PokerSeatTokens dealer={game.button === i} smallBlind={game.small === i} bigBlind={game.big === i} allIn={action === "all-in"}/>
                  <div className="poker-seat-footer">
                    <div className="poker-seat-stack">
                      <PokerChipStacks amount={seat.stack}/>
                      <div className="poker-seat-balances"><strong className="poker-seat-balance">{seat.stack} Chips</strong>
                        {seat.netCents !== undefined && <span className={`poker-seat-money ${tone(seat.netCents)}`}>{signed(seat.netCents)} THB</span>}
                      </div>
                    </div>
                    {seat.lastMove && <span className="poker-seat-move">{pokerMoveText(seat.lastMove)}</span>}
                  </div>
                </div>
              </li>;
            })}</ol>
          </div> : <p>{activeRoom.members.length ? activeRoom.members.join(" · ") : "ยังไม่มีผู้เล่น"}</p>}
        </section>
        {route.page === "table" && player && <section className={styles.panel}>
          <button className={styles.sit} type="button" disabled={unavailable} onClick={() => void submit({ op: player.sittingOut ? "resumeSeat" : "sitOut" })}>
            {player.sittingOut ? "กลับเข้าเล่นมือถัดไป" : "Sit Out"}
          </button>
          <h2>เพิ่มหรือลด Chips จำลอง</h2>
          {!!player.chipAdjustment && <p>รอปรับ {player.chipAdjustment} Chips</p>}
          <form onSubmit={event => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            void submit({ op: "adjustChips", chips: Number(data.get("amount")) * Number(data.get("direction")) });
          }}>
            <div className={styles.fields}>
              <label>รายการ<select name="direction"><option value="1">เพิ่ม Chips</option><option value="-1">ลด Chips</option></select></label>
              <label>จำนวน Chips<input name="amount" type="number" min="1" max="1000000" required /></label>
            </div>
            <p className={styles.timing}>มีผลเมื่อเริ่มมือถัดไป</p>
            <button className={styles.primary} disabled={unavailable}>บันทึก Chips</button>
          </form>
        </section>}
        {host && <section className={styles.panel}>
          <h2>จัดการโต๊ะ</h2>
          {activeRoom.needsOwnerLink && (owner?.signedIn
            ? <button type="button" disabled={unavailable} onClick={() => confirm("ผูกบัญชี Host?", "เครื่องอื่นที่ลงชื่อเข้าใช้บัญชีนี้จะจัดการโต๊ะนี้ได้", { op: "linkOwner" })}>ผูกบัญชี Host</button>
            : owner?.enabled && hostLogin())}
          {activeRoom.invite && <>
            <details className={styles.inviteCard} open={!game || undefined}>
              <summary>เชิญผู้เล่นเข้าห้อง</summary>
              <p>รหัสห้อง <strong className={styles.roomCode}>{activeRoom.invite}</strong></p>
              {qrData && <img src={qrData} width={190} height={190} alt="QR สำหรับเข้าห้อง Poker" />}
              {inviteLink && <label>ลิงก์เข้าห้อง<input readOnly value={inviteLink} onFocus={event => event.currentTarget.select()} /></label>}
            </details>
            <div className={styles.buttons}>
              <button type="button" onClick={async () => {
                try { await navigator.clipboard.writeText(inviteLink); setNotice("คัดลอกลิงก์เข้าห้องแล้ว"); }
                catch { setError("คัดลอกไม่ได้ เลือกข้อความในช่องลิงก์เข้าห้อง"); }
              }}>คัดลอกลิงก์</button>
              <button type="button" onClick={async () => {
                try { await navigator.clipboard.writeText(activeRoom.invite ?? ""); setNotice("คัดลอกรหัสห้องแล้ว"); }
                catch { setError("คัดลอกไม่ได้ ใช้รหัสห้องด้านบน"); }
              }}>คัดลอกรหัส</button>
              {!activeRoom.seat && <details><summary>เข้าที่นั่งด้วย</summary><form onSubmit={event => {
                event.preventDefault(); void submit({ op: "join", invite: activeRoom.invite, name: new FormData(event.currentTarget).get("name") });
              }}><label>ชื่อที่ใช้เล่น<input name="name" maxLength={30} required /></label><button disabled={unavailable}>เข้าที่นั่ง</button></form></details>}
            </div>
          </>}
          {!game && <form onSubmit={event => { event.preventDefault(); void submit({ op: "configure", ...optionData(new FormData(event.currentTarget)) }); }}>
            <OptionsFields key={JSON.stringify(activeRoom.options)} options={activeRoom.options} />
            <button disabled={unavailable}>บันทึกการตั้งค่า</button>
          </form>}
          <div className={styles.buttons}>
            {!active && <button className={styles.primary} disabled={unavailable || activeRoom.members.length < 2} onClick={() => void submit({ op: "start" })}>เริ่มมือใหม่</button>}
            {active && <button disabled={unavailable} onClick={() => void submit({ op: game?.paused ? "resume" : "pause" })}>{game?.paused ? "เล่นต่อ" : "พักเกม"}</button>}
            {active && <button disabled={unavailable} onClick={() => confirm("ยกเลิกมือนี้?", "คืน Chips ที่ลงในมือนี้", { op: "cancelHand" })}>ยกเลิกมือ</button>}
            {game?.phase === "finished" && <button disabled={unavailable} onClick={() => confirm("ปิดเกม?", "บันทึกใบสรุปและเปิดให้เริ่มเกมใหม่", { op: "archive" })}>ปิดเกม</button>}
          </div>
          {game?.phase === "showdown" && <form onSubmit={event => {
            event.preventDefault(); void submit({ op: "settle", winnerNames: activeRoom.pots.map((_, i) => winners[i] ?? []) });
          }}>
            {activeRoom.pots.map((pot, i) => pot.refund !== null ? <p key={i}>คืน {pot.amount} Chips ให้ {game.seats[pot.refund].name}</p> : <fieldset key={i}>
              <legend>{i === 0 ? "กองหลัก" : "กองข้าง"} {pot.amount} Chips</legend>
              {pot.eligible.map(index => {
                const name = game.seats[index].name;
                return <label className={styles.checkbox} key={name}><input type="checkbox" checked={winners[i]?.includes(name) ?? false} onChange={event => {
                  const selected = event.currentTarget.checked;
                  setWinners(previous => ({ ...previous, [i]: selected ? [...(previous[i] ?? []), name] : (previous[i] ?? []).filter(item => item !== name) }));
                }} />{name}</label>;
              })}
            </fieldset>)}
            <button className={styles.primary} disabled={unavailable || game.paused || activeRoom.pots.some((pot, i) => pot.refund === null && !winners[i]?.length)}>จ่าย Chips จำลอง</button>
          </form>}
          {(!game || game.phase === "finished") && !!activeRoom.members.length && <details>
            <summary>จัดการผู้เล่น</summary>
            <ul className={styles.rows}>{activeRoom.members.map(name => <li key={name}>{name}<button type="button" disabled={unavailable} onClick={() => confirm("เอาผู้เล่นออก?", "ยกเลิกสิทธิ์ของที่นั่งนี้", { op: "removePlayer", name })}>เอาออก</button></li>)}</ul>
          </details>}
        </section>}
      </>}
    </>}
    </div>
        {playingPage && actions && player && <section className={`panel poker-controls poker-player-controls poker-dock ${styles.panel}`} aria-label="ปุ่มเล่น">
          <div className="poker-control-heading"><strong>ถึงตาคุณ</strong><span>{player.name} · {player.stack} Chips</span></div>
          <div className="poker-action-buttons">
            <button type="button" className={styles.fold} disabled={unavailable} onClick={() => play("fold")}>Fold</button>
            <button type="button" className={styles.primary} disabled={unavailable} onClick={() => play("match")}>{actions.due ? `Call ${actions.due}` : "Check"}</button>
            {actions.raise && <button type="button" className={styles.green} disabled={unavailable} aria-expanded={raiseOpen} onClick={() => { setWager(String(actions.min)); setRaiseOpen(!raiseOpen); }}>Raise</button>}
          </div>
          {actions.raise && raiseOpen && <form className={`poker-raise ${styles.line}`} onSubmit={event => { event.preventDefault(); play("raise", Number(wager)); }}>
            <label>ยอด Raise รวม<input type="number" min={actions.min} max={actions.max} required value={wager} onChange={event => setWager(event.target.value)} /></label>
            <button type="button" disabled={unavailable} onClick={() => play("raise", actions.max)}>All-in</button>
            <button type="submit" disabled={unavailable}>ยืนยัน Raise</button>
          </form>}
        </section>}
  </main>;
}
