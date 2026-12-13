"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import qrcode from "qrcode-generator";
import { BookOpen, Moon, Sun } from "lucide-react";
import BottomNavigation from "../bottom-navigation";
import { BlindClock, ReceiptCard, RoomStandings } from "./room-insights";
import type { Balance, Hand, Receipt } from "../../lib/room-insights";
import RoomLookSettings, { type RoomLook } from "./room-look";
import AccountPreview from "./account-preview";
import ProfileStudio, { PlayerAvatar, type RoomProfile } from "./profile-studio";
import { profileDefaults } from "../../lib/room-profile.mjs";
import { usePasskey } from "../../lib/passkey-browser.mjs";
import ConfirmAction from "../confirm-action";
import { signed, tone } from "../../lib/ledger-client";
import styles from "./rooms.module.css";
import { PokerChipStacks, PokerSeatTokens, pokerSeatPosition } from "../poker-table-visuals";
import { pokerMoveText, pokerResultText } from "../../lib/poker-copy";

type Options = { stack: number; sb: number; bb: number };
type Seat = { name: string; stack: number; total: number; bet: number; in: boolean; fold: boolean; sittingOut?: boolean; chipAdjustment?: number; netCents?: number; lastMove?: string; lastAction?: string };
type Game = { phase: string; hand: number; turn: number | null; seats: Seat[]; button: number; small?: number; big?: number; result?: string; paused?: boolean; sb?: number; bb?: number };
type Room = {
  id: string; revision: number; title: string; role: "Host" | "Player" | "Spectator"; options: Options; invite?: string; seat?: string; members: string[];
  needsOwnerLink: boolean; dealerDue?: number; game: Game | null; actions: { due: number; min: number; max: number; raise: boolean } | null; you: number; street?: string;
  pots: { amount: number; eligible: number[]; refund: number | null }[];
  canViewStats: boolean; history: Hand[]; balances: Balance[];
  receipts: { id: string; receipt: Receipt; look?: RoomLook }[];
  clock?: { minutes: number; startedAt?: number; elapsed?: number }; canUndo?: boolean;
  turnToken?: string; entry?: "open" | "approval" | "locked"; pending?: { id: string; name: string }[];
  look?: RoomLook; seatLooks?: Record<string, { avatar: string; frame: string }>;
  recoveryCode?: string; watchingEnabled?: boolean;
};
type Page = "table" | "dealer" | "stats";
type Location = { invalidInvite?: boolean; recover?: boolean; table: string; page: Page; mode?: string; invite?: string };
type JoinRequest = { table: string; id: string; invite: string; context: string; name: string; status: "pending" | "approved" | "rejected" | "unavailable" };
const joinRequestKey = "pokerm-join-request";
const joinOutcome = {
  rejected: "Host ปฏิเสธคำขอแล้ว คุณเลือกส่งคำขอใหม่ได้",
  unavailable: "คำขอนี้ใช้ไม่ได้แล้ว ขอรหัสเชิญล่าสุดจาก Host",
};

function restoreJoinRequest(route: Location): JoinRequest | null {
  if (route.table || route.invalidInvite || route.recover || (route.mode && route.mode !== "join")) return null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(joinRequestKey) ?? "null") as JoinRequest | null;
    if (saved && (route.invite ?? "").toLowerCase() === saved.context
      && /^[a-f0-9]{32}$/.test(saved.table) && /^[a-f0-9]{32}$/.test(saved.id)
      && ["pending", "approved", "rejected", "unavailable"].includes(saved.status)) return saved;
  } catch {}
  return null;
}

const avatars: Record<string, string> = { spade: "♠", heart: "♥", club: "♣", diamond: "♦" };
const pages: { id: Page; label: string }[] = [{ id: "table", label: "โต๊ะเล่น" }, { id: "dealer", label: "Dealer" }, { id: "stats", label: "สถิติ" }];
const initial: Location = { table: "", page: "table" };

function readLocation(): Location {
  const url = new URL(location.href);
  const page = url.searchParams.get("page");
  const mode = url.searchParams.get("mode") ?? "";
  const linked = new URLSearchParams(url.hash.slice(1)).get("join") ?? "";
  const valid = /^(?:[a-z][0-9][a-z][0-9][a-z][0-9]|[a-f0-9]{32})$/i.test(linked) ? linked : "";

  return { invalidInvite: Boolean(linked && !valid), recover: url.searchParams.get("recover") === "1", table: url.searchParams.get("table") ?? "", page: page === "dealer" || page === "stats" ? page : "table", mode,
    invite: mode === "join" || mode === "watch" ? valid : "" };
}

class RoomRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function request<T>(query = "", body?: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(10_000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let res: Response;
  let payload: T & { message?: string };
  try {
    res = await fetch("/api/rooms" + query, body
      ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: combined }
      : { cache: "no-store", signal: combined });
    payload = await res.json();
  } catch {
    throw new Error(body && body.op !== "joinStatus"
      ? "ยังยืนยันผลไม่ได้ โปรดตรวจสถานะโต๊ะก่อนส่งคำสั่งอีกครั้ง"
      : "เชื่อมต่อไม่ได้ ลองตรวจสัญญาณแล้วกดอีกครั้ง");
  }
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
  const [screenMode, setScreenMode] = useState<"system" | "light" | "dark">("system");
  const [systemDark, setSystemDark] = useState(false);
  const dark = screenMode === "dark" || (screenMode === "system" && systemDark);
  const [guestSound, setGuestSound] = useState(true);
  const [accountError, setAccountError] = useState(false);
  const [accountAttempt, setAccountAttempt] = useState(0);
  const [soundResult, setSoundResult] = useState<{ status: "saved" | "failed"; value: boolean } | null>(null);

  function changeScreen(value: "system" | "light" | "dark") {
    setScreenMode(value);
    try { localStorage.setItem("pokerm-room-theme", value); } catch {}
  }

  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const sync = () => setSystemDark(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  const [tableSettingsOpen, setTableSettingsOpen] = useState(false);
  const [guide, setGuide] = useState(false);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [joinRequest, setJoinRequest] = useState<JoinRequest | null>(null);
  const pendingApproval = joinRequest?.status === "pending" ? joinRequest : null;
  function saveJoinRequest(next: JoinRequest | null) {
    setJoinRequest(next);
    try {
      if (next) sessionStorage.setItem(joinRequestKey, JSON.stringify(next));
      else sessionStorage.removeItem(joinRequestKey);
    } catch {}
  }
  const [copiedRecovery, setCopiedRecovery] = useState(false);
  const [pendingSound, setPendingSound] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [recovery, setRecovery] = useState<{ table: string; name: string; code: string } | null>(null);
  const roomRef = useRef<Room | null>(null);
  useEffect(() => { roomRef.current = room; }, [room]);
  const [inviteLook, setInviteLook] = useState<RoomLook>();
  useEffect(() => {
    const controller = new AbortController();
    setInviteLook(undefined);
    if (!route.table && route.invite && (route.mode === "join" || route.mode === "watch")) {
      request<{ look?: RoomLook }>("", { op: "inviteLook", invite: route.invite, intent: route.mode }, controller.signal)
        .then(data => { if (!controller.signal.aborted) setInviteLook(data.look); }).catch(() => {});
    }
    return () => controller.abort();
  }, [route.invite, route.mode, route.table]);
  const [inviteLink, setInviteLink] = useState("");
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [wager, setWager] = useState("");
  const [raiseOpen, setRaiseOpen] = useState(false);
  const [winners, setWinners] = useState<Record<number, string[]>>({});
  const [confirmation, setConfirmation] = useState<{ title: string; description: string; action: Record<string, unknown>; revision: number } | null>(null);
  const lock = useRef(false);
  const createId = useRef<{ fingerprint: string; id: string } | null>(null);

  useEffect(() => {
    if (!pendingApproval) return;
    const controller = new AbortController();
    let checking = false;
    async function check() {
      if (document.hidden || !pendingApproval || lock.current || checking) return;
      checking = true;
      try {
        const result = await request<{ status: JoinRequest["status"] }>("", {
          op: "joinStatus", table: pendingApproval.table, id: pendingApproval.id,
        }, controller.signal);
        if (!controller.signal.aborted && !lock.current && ["approved", "rejected", "unavailable"].includes(result.status)) {
          saveJoinRequest({ ...pendingApproval, status: result.status });
        }
      } catch {} finally { checking = false; }
    }
    const timer = window.setInterval(check, 3000);
    document.addEventListener("visibilitychange", check);
    void check();
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [pendingApproval]);

  useEffect(() => {
    const read = () => {
      const next = readLocation();
      setRoute(next);
      setJoinRequest(restoreJoinRequest(next));
    };
    const current = readLocation();
    read();
    try {
      const theme = localStorage.getItem("pokerm-room-theme");
      if (theme === "dark" || theme === "light") setScreenMode(theme);
      setGuestSound(localStorage.getItem("pokerm-guest-sound") !== "off");
      setGuide(!current.mode && !current.table && !localStorage.getItem("pokerm-room-guide"));
    } catch {}
    setLoading(Boolean(current.table));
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
    setJoinRequest(null);
    setRecovery(null);
    setRoute({ table, page });
  }

  useEffect(() => {
    if (!route.table) return;
    setRoom(current => current?.id === route.table ? current : null);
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
        const current = roomRef.current;
        const query = new URLSearchParams({ table: route.table });
        if (current?.id === route.table) {
          query.set("since", String(current.revision));
          query.set("role", current.role);
          query.set("stats", String(current.canViewStats));
        }
        const next = await request<Room | { unchanged: true }>("?" + query, undefined, controller.signal);
        if (controller.signal.aborted) return;
        if (!("unchanged" in next)) setRoom(current => current?.id === next.id && current.revision > next.revision ? current : next);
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
    setAccountError(false);
    request<NonNullable<typeof owner>>("?owned=1" + (route.mode === "stats" ? "&statsRooms=1" : ""), undefined, controller.signal).then(info => {
      if (!controller.signal.aborted) setOwner(info);
    }).catch(() => { if (!controller.signal.aborted) setAccountError(true); });
    return () => controller.abort();
  }, [route.table, route.mode, accountAttempt]);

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
      if (action.op === "joinStatus") {
        const data = await request<{ status: string; id?: string }>("", action);
        if (data.status === "approved" && data.id) {
          if (pendingApproval) saveJoinRequest({ ...pendingApproval, status: "approved" });
        } else if (data.status === "pending") {
          setNotice("คำขอยังรอ Host อนุมัติ");
        } else {
          if (pendingApproval) saveJoinRequest({
            ...pendingApproval,
            status: data.status === "rejected" ? "rejected" : "unavailable",
          });
        }
      } else if (action.op === "create" || action.op === "join" || action.op === "recoverMember" || action.op === "watch") {
        if (action.op === "join" || action.op === "recoverMember") await request("", { op: "session" });
        if (action.op === "create") {
          const fingerprint = JSON.stringify(action);
          try { createId.current ??= JSON.parse(sessionStorage.getItem("pokerm-create-attempt") ?? "null"); } catch {}
          if (createId.current?.fingerprint !== fingerprint) createId.current = { fingerprint, id: crypto.randomUUID() };
          try { sessionStorage.setItem("pokerm-create-attempt", JSON.stringify(createId.current)); } catch {}
        }
        const data = await request<{ id?: string; pending?: { table: string; id: string } }>("", {
          ...action, requestId: action.op === "create" ? createId.current?.id : undefined,
        });
        if (data.pending) {
          saveJoinRequest({ ...data.pending, status: "pending",
            invite: String(action.invite).toLowerCase(), context: (route.invite ?? "").toLowerCase(), name: String(action.name) });
          return;
        }
        if (!data.id) throw new Error("เข้าโต๊ะไม่สำเร็จ");
        if (action.op === "create") {
          createId.current = null;
          try { sessionStorage.removeItem("pokerm-create-attempt"); } catch {}
        }
        if (action.op === "join" || action.op === "recoverMember") {
          saveJoinRequest(null);
        }
        go(data.id);
      } else if (room) {
        const data = await request<Room>("", { ...action, table: room.id, revision: room.revision });
        setRoom(current => current?.id === data.id && current.revision <= data.revision ? data : current);
        if (action.op === "rotateInvite") setNotice("เปลี่ยนรหัสแล้ว แชร์รหัสหรือ QR ใหม่ให้เพื่อน");
        if (action.op === "approveJoin") setNotice("อนุมัติแล้ว ผู้เล่นกดตรวจสถานะเพื่อเข้าโต๊ะได้");
        if (action.op === "setRoomLook") setNotice("บันทึกธีมสำหรับทั้งโต๊ะแล้ว");
        if (action.op === "equipSeat") setNotice("ใช้กับที่นั่งนี้แล้ว · คนที่โต๊ะเห็นลุคใหม่");
        if (action.op === "setEntry") setNotice("บันทึกการรับผู้เล่นแล้ว");
        if (action.op === "rejectJoin") setNotice("นำคำขอออกแล้ว");
        if (data.recoveryCode) {
          setCopiedRecovery(false);
          setRecovery({ table: data.id, name: String(action.name), code: data.recoveryCode });
        }
        if (action.op === "archive") go(data.id, "stats");
        if (action.op === "act" && soundEnabled) {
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
  const soundEnabled = owner?.signedIn ? profile.sound : guestSound;
  const host = activeRoom?.role === "Host";
  const active = game?.phase === "playing" || game?.phase === "showdown";
  const player = game && game.seats[activeRoom?.you ?? -1];
  const actions = activeRoom?.actions;
  const unavailable = busy || offline;
  const playingPage = route.page === "table";
  const yourTurn = playingPage && Boolean(actions) && !offline;
  const showDock = playingPage && Boolean(actions && player);
  const due = playingPage ? actions?.due : activeRoom?.dealerDue;
  const mode = route.mode || "";
  const cosmetics = mode === "cosmetics";
  const statistics = mode === "stats";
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

  function hostLogin(inviteSignup = false) {
    return <div className={styles.buttons}>
      {supportsPasskey && (inviteSignup ? <>
        <button type="button" className={styles.primary} disabled={busy} onClick={() => void passkey("register")}>สร้างบัญชีด้วย Passkey</button>
        <button type="button" disabled={busy} onClick={() => void passkey("login")}>เข้าสู่ระบบด้วย Passkey</button>
      </> : <>
        <button type="button" className={styles.primary} disabled={busy} onClick={() => void passkey("login")}>เข้าสู่ระบบด้วย Passkey</button>
        <button type="button" disabled={busy} onClick={() => void passkey("register")}>สร้างบัญชีด้วย Passkey</button>
      </>)}
      {owner?.google && <a className={styles.secondaryLink} href={"/api/rooms/google?mode=" + encodeURIComponent(mode || "login")}>เข้าสู่ระบบด้วย Google</a>}
      {owner?.chatGPT && <a href={signIn} target="_top">เข้าสู่ระบบด้วย ChatGPT</a>}
      {!supportsPasskey && !owner?.chatGPT && !owner?.google && <p>เปิดหน้านี้ในเบราว์เซอร์ที่รองรับ Passkey เพื่อเข้าสู่ระบบ</p>}
    </div>;
  }

  const pad = game?.seats.reduce((total, seat) => total + seat.total, 0) ?? 0;

  function play(move: "match" | "raise" | "fold", amount?: number) {
    if (!activeRoom || !player || !actions || unavailable) return;
    const action = { op: "act", move, amount, turnToken: activeRoom.turnToken };
    const chips = move === "match" ? actions.due : (amount ?? 0) - player.bet;
    if (move !== "fold" && chips === player.stack) {
      setConfirmation({ title: move === "match" ? `Call ${chips} Chips?` : `All-in ${chips} Chips?`, description: "ใช้ Chips จำลองที่เหลือทั้งหมดในมือนี้", action, revision: activeRoom.revision });
    } else void submit(action);
  }

  function confirm(title: string, description: string, action: Record<string, unknown>) {
    if (activeRoom) setConfirmation({ title, description, action, revision: activeRoom.revision });
  }

  async function saveProfile(value: RoomProfile) {
    setError("");
    setNotice("");
    try {
      const result = await request<{ profile: RoomProfile }>("", { op: "saveProfile", profile: value });
      setOwner(current => current ? { ...current, profile: result.profile } : current);
      setNotice("บันทึกการตั้งค่าบัญชีแล้ว");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "บันทึกไม่สำเร็จ"); }
  }

  async function changeSound(value: boolean) {
    if (pendingSound !== null || !owner) return;
    if (!owner.signedIn) {
      setGuestSound(value);
      try {
        localStorage.setItem("pokerm-guest-sound", value ? "on" : "off");
        setSoundResult({ status: "saved", value });
      } catch { setSoundResult({ status: "failed", value }); }
      return;
    }
    setPendingSound(value);
    setSoundResult(null);
    try {
      const result = await request<{ profile: RoomProfile }>("", { op: "saveSound", sound: value });
      setOwner(current => current ? { ...current, profile: result.profile } : current);
      setSoundResult({ status: "saved", value });
    } catch { setSoundResult({ status: "failed", value }); }
    finally { setPendingSound(null); }
  }

  const accountStatus = accountError ? <div className={styles.buttons}>
    <p role="status">โหลดสถานะบัญชีไม่สำเร็จ</p>
    <button type="button" onClick={() => setAccountAttempt(value => value + 1)}>ลองโหลดอีกครั้ง</button>
  </div> : <p role="status">กำลังตรวจสถานะบัญชี…</p>;

  function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (joinRequest?.status === "approved") {
      saveJoinRequest(null);
      go(joinRequest.table);
      return;
    }
    if (pendingApproval) {
      void submit({ op: "joinStatus", table: pendingApproval.table, id: pendingApproval.id });
      return;
    }
    const data = new FormData(event.currentTarget);
    if (!lock.current) saveJoinRequest(null);
    void submit({ op: "join", invite: String(data.get("invite")).trim().toLowerCase(), name: data.get("name") });
  }

  return <main className={`${styles.shell} poker-theme poker-workspace ${route.table || mode === "join" ? "" : "dashboard-safe"}`} data-dark={dark || undefined} data-your-turn={yourTurn || undefined} data-table-theme={profile.table} data-room-look={activeRoom?.look?.felt ?? inviteLook?.felt} data-chip-theme={activeRoom?.look?.chips ?? inviteLook?.chips ?? profile.chips} lang="th">
    <div className={styles.roomContent}>
    <header className={styles.header}>
      <a className={styles.brand} href="/"><span>♠ Poker<span className="brand-gold">M</span></span></a>
      <div className={styles.buttons}>
        <button type="button" className={styles.headerControl} aria-expanded={guide} aria-controls="poker-guide" onClick={() => setGuide(value => !value)}>
          <BookOpen aria-hidden="true" size={17}/> คู่มือ Poker
        </button>
        <button type="button" className={styles.headerControl} aria-label={dark ? "เปิดโหมดสว่าง" : "เปิดโหมดมืด"} onClick={() => {
          changeScreen(dark ? "light" : "dark");
        }}>{dark ? <Sun aria-hidden="true" size={19}/> : <Moon aria-hidden="true" size={19}/>}</button>
        {activeRoom && <span className={styles.role}>{activeRoom.role === "Spectator" ? "ผู้ชม" : activeRoom.role}</span>}
        <a className={styles.secondaryLink} href="/games">เลือกเกม</a>
        {mode !== "join" && <a className={styles.secondaryLink} href="/rooms?mode=login">{owner?.signedIn ? (avatars[profile.avatar] ?? "♠") + " บัญชี" : "ล็อกอิน"}</a>}
      </div>
    </header>
    {!["login","cosmetics","create","stats"].includes(mode) && route.page !== "stats" && <p className={styles.simulation}>ใช้ชิปจำลองเท่านั้น • ไม่มีเงินจริงในระบบ</p>}
    <section id="poker-guide" className={styles.panel} hidden={!guide}>
      <h2>คู่มือการเล่น Poker</h2>
      <p>Host สร้างโต๊ะแล้วแชร์รหัสหรือ QR เพื่อนใช้ชื่อเล่นเข้าที่นั่ง จากนั้น Host เริ่มมือแรกและแจกไพ่จริง</p>
      <dl className={styles.glossary}>
        <dt>Blind</dt><dd>ชิปบังคับที่สองตำแหน่งลงก่อนเริ่มมือ (SB และ BB)</dd>
        <dt>Pot</dt><dd>ชิปทั้งหมดที่ผู้เล่นลงในมือนั้น</dd>
        <dt>Side pot</dt><dd>กองชิปแยกเมื่อมีคน All-in ผู้ที่สมทบในกองนั้นเท่านั้นจึงชนะกองนั้นได้</dd>
      </dl>
      <button type="button" onClick={() => { setGuide(false); try { localStorage.setItem("pokerm-room-guide", "1"); } catch {} }}>เข้าใจแล้ว</button>
    </section>
    {confirmation && <ConfirmAction title={confirmation.title} description={confirmation.description} label="ยืนยัน" danger={confirmation.action.op !== "act"}
      onCancel={() => setConfirmation(null)} onConfirm={() => { setConfirmation(null); void submit(confirmation.action, confirmation.action.op === "act" && confirmation.action.turnToken ? undefined : confirmation.revision); }} />}
    {!showDock && mode !== "join" && error && <p className={styles.feedback} data-kind="error" role="alert">⚠ {error}</p>}
    {!showDock && mode !== "join" && <div role="status">{notice ? <p className={styles.feedback} data-kind={pendingApproval ? "waiting" : "success"}>{notice}</p> : busy ? <p className={styles.feedback} data-kind="waiting">กำลังส่งคำสั่ง…</p> : null}</div>}
    {loading && !activeRoom ? <section className={`${styles.panel} ${styles.skeleton}`} role="status" aria-label="กำลังโหลดโต๊ะ"><span /><span /><span /></section> : route.table && !activeRoom ? <section className={styles.panel}>
      <h1>เข้าโต๊ะไม่ได้</h1><p>ตรวจลิงก์กับ Host หากเคยมีที่นั่งแล้ว ให้ขอรหัสกู้จาก Host เพื่อเข้าที่นั่งเดิม</p>
      <a className={styles.secondaryLink} href="/rooms?mode=join&recover=1">กู้ที่นั่งเดิม</a>
      {owner?.enabled && !owner.signedIn && hostLogin()}
      <button type="button" onClick={() => go()}>กลับหน้าเข้าโต๊ะ</button>
    </section> : !activeRoom ? <>
      <section className={`hero ${styles.hero}`}>{inviteLook?.crest && <span className={styles.roomCrest} aria-label="ตรา M ทอง">M</span>}{inviteLook && <PokerChipStacks amount={131}/>}<h1>{mode === "create" ? "สร้างห้อง" : mode === "join" ? "เข้าร่วมห้อง" : mode === "watch" ? "ดูโต๊ะสด" : mode === "cosmetics" ? "แต่งตัวละครและโต๊ะ" : statistics ? "สถิติ" : mode === "login" ? "บัญชี PokerM" : "ห้อง Poker"}</h1>
        {!cosmetics && <p>{mode === "create" ? "ตั้งค่าชิปเริ่มต้นและ Blind ก่อนส่ง QR ให้ผู้เล่น" : mode === "watch" ? "ใส่รหัสจาก Host เพื่อดูโต๊ะที่เปิดให้ผู้ชม" : mode === "join" ? "ใช้รหัสจาก Host และชื่อที่เพื่อนรู้จัก" : statistics ? "ดูสถิติและประวัติของแต่ละเกม" : mode === "login" ? "จัดการบัญชีและวิธีเข้าสู่ระบบ" : "สร้างโต๊ะหรือเข้าร่วมด้วยชิปจำลอง"}</p>}
      </section>
      <div className={styles.grid} data-single={Boolean(mode) || undefined}>
        {(!mode || mode === "create") && <section className={styles.panel}><h2>{owner?.signedIn ? "ตั้งค่าโต๊ะ" : "ล็อกอินก่อนสร้างห้อง"}</h2>
          {owner?.signedIn ? <form onSubmit={event => { event.preventDefault(); const data = new FormData(event.currentTarget); void submit({ op: "create", title: data.get("title"), ...optionData(data), blindMinutes: Number(data.get("blindMinutes")), blindGrowth: Number(data.get("blindGrowth")) }); }}>
            <label>ชื่อโต๊ะ<input name="title" maxLength={60} required /></label>
            <details className={styles.blindSettings}>
              <summary><span><strong>ชิปและบลายด์</strong><small>300 Chips · SB 1 / BB 2</small></span><span className={styles.disclosure} aria-hidden="true">⌄</span></summary>
              <OptionsFields options={{ stack: 300, sb: 1, bb: 2 }} />
              <label>เพิ่มบลายด์ทุก<select name="blindMinutes" defaultValue="0">
                <option value="0">ปิด · บลายด์คงที่</option><option value="5">5 นาที</option><option value="10">10 นาที</option><option value="15">15 นาที</option><option value="20">20 นาที</option>
              </select></label>
              <label>เพิ่มบลายด์ต่อระดับ<select name="blindGrowth" defaultValue="100"><option value="50">50%</option><option value="100">100%</option></select></label>
            </details>
            <button className={styles.primary} disabled={busy}>{busy ? "กำลังสร้างโต๊ะ…" : "สร้างโต๊ะ"}</button>
          </form> : owner?.enabled ? hostLogin() : accountStatus}
        </section>}
        {mode === "watch" && <section className={styles.panel}>
          <h2>เข้าชมด้วยรหัส</h2>
          {route.invalidInvite && <p className={styles.feedback} data-kind="error" role="status">ลิงก์ผู้ชมไม่ถูกต้อง ขอรหัสล่าสุดจาก Host</p>}
          <form onSubmit={event => {
            event.preventDefault();
            void submit({ op: "watch", invite: new FormData(event.currentTarget).get("invite") });
          }}>
            <label>รหัสห้อง<input key={route.invite || "watch"} name="invite" defaultValue={route.invite} maxLength={32} required autoCapitalize="characters" /></label>
            <button className={styles.primary} disabled={busy}>ดูโต๊ะสด</button>
          </form>
        </section>}
        {(!mode || mode === "join") && <section className={styles.panel}><h2>{pendingApproval ? "รอ Host อนุมัติ" : owner?.signedIn ? "เข้าด้วยบัญชี" : "เข้าด้วย Guest"}</h2>
          <form onSubmit={join}>
            {route.invalidInvite && !joinRequest && <p className={styles.feedback} data-kind="error" role="status">ลิงก์เชิญไม่ถูกต้อง กรอกรหัสห้องจาก Host</p>}
            {mode === "join" && error && <p className={styles.feedback} data-kind="error" role="alert">{error}</p>}
            <div role="status">
              {pendingApproval ? <p className={styles.feedback} data-kind="waiting">{pendingApproval.name} · {notice || "ส่งคำขอแล้ว หน้านี้จะอัปเดตเมื่อ Host ตอบ"}</p>
                : joinRequest?.status === "approved" ? <p className={styles.feedback} data-kind="success">Host อนุมัติแล้ว คุณเข้าโต๊ะได้</p>
                : joinRequest && joinRequest.status !== "pending" ? <p className={styles.feedback} data-kind="error">{joinOutcome[joinRequest.status]}</p> : null}
            </div>
            <fieldset className={styles.joinFields} hidden={Boolean(pendingApproval || joinRequest?.status === "approved")} disabled={Boolean(pendingApproval || joinRequest?.status === "approved")}><label>รหัสเชิญ<input key={joinRequest?.invite || route.invite || "manual"} name="invite" defaultValue={joinRequest?.invite || route.invite || ""} autoCapitalize="characters" spellCheck={false} autoComplete="off" required maxLength={32} placeholder="เช่น A1B2C3" /></label>
            <label>ชื่อที่ใช้เล่น<input key={joinRequest?.name || "guest"} name="name" defaultValue={joinRequest?.name || ""} maxLength={30} required /></label></fieldset>
            <button className={styles.primary} disabled={busy}>{busy ? "กำลังตรวจสิทธิ์…" : pendingApproval ? "ตรวจสถานะตอนนี้" : joinRequest?.status === "approved" ? "เข้าโต๊ะ" : joinRequest?.status === "rejected" ? "ส่งคำขอใหม่" : owner?.signedIn ? "เข้าร่วมโต๊ะ" : "เข้าร่วมแบบ Guest"}</button>
          </form>
          {!joinRequest && <a className={styles.secondaryLink} href={`/rooms?mode=watch${route.invite ? "#join=" + encodeURIComponent(route.invite) : ""}`}>ดูโต๊ะในฐานะผู้ชม</a>}
          <details open={route.recover || undefined}><summary>กู้ที่นั่งเดิม</summary>
            <form onSubmit={event => {
              event.preventDefault();
              void submit({ op: "recoverMember", recovery: new FormData(event.currentTarget).get("recovery") });
            }}>
              <label>รหัสกู้ที่นั่งจาก Host<input name="recovery" type="password" maxLength={81} autoComplete="off" required /></label>
              <button disabled={busy}>กู้ที่นั่ง</button>
            </form>
          </details>
          {owner?.enabled && !owner.signedIn && <details><summary>สมัครบัญชีหรือเข้าสู่ระบบ</summary>{hostLogin()}</details>}
        </section>}
      </div>
      {mode === "login" && <section className={styles.panel}>
        <h2>ตั้งค่าส่วนตัว</h2>
        <div className={styles.personalSettings}>
          <div className={styles.settingRow}>
            <label className={styles.soundLabel}>
              <input type="checkbox" role="switch" checked={pendingSound ?? soundEnabled} disabled={!owner || pendingSound !== null}
                onChange={event => void changeSound(event.currentTarget.checked)}/> เสียงตอนเล่น
            </label>
            {pendingSound !== null ? <small role="status">กำลังบันทึก…</small> :
              soundResult?.status === "saved" ? <small role="status">บันทึกแล้ว</small> :
              soundResult?.status === "failed" ? <button type="button" onClick={() => void changeSound(soundResult.value)}>ลองอีกครั้ง</button> : null}
          </div>
          <div className={styles.settingRow}>
            <label>โหมดหน้าจอ<select value={screenMode} onChange={event => changeScreen(event.currentTarget.value as typeof screenMode)}>
              <option value="system">ตามเครื่อง</option><option value="light">สว่าง</option><option value="dark">มืด</option>
            </select></label>
          </div>
          <a className={styles.secondaryLink} href="/rooms?mode=cosmetics">แต่งตัวละครและโต๊ะ</a>
        </div>
        <details className={styles.settingsDetails} open={owner && !owner.signedIn ? true : undefined}>
          <summary>บัญชีและการเข้าสู่ระบบ</summary>
          {!owner ? accountStatus : owner.signedIn ? <>
            <p>เข้าสู่ระบบแล้ว</p>
            <small>{[supportsPasskey && (owner.hasPasskey ? "Passkey พร้อมใช้" : "รองรับ Passkey"), owner.google && "Google", owner.chatGPT && "ChatGPT"].filter(Boolean).join(" · ")}</small>
            <div className={styles.buttons}>
              {supportsPasskey && <button type="button" disabled={busy} onClick={() => void passkey("register")}>{owner.hasPasskey ? "เพิ่ม Passkey สำรอง" : "เพิ่ม Passkey"}</button>}
              <button type="button" disabled={busy} onClick={() => void passkey("signout")}>ออกจากระบบ</button>
            </div>
          </> : <><p>ยังไม่ได้เข้าสู่ระบบ · เสียงและหน้าจอบันทึกบนเครื่องนี้</p>{hostLogin()}</>}
        </details>
      </section>}
      {(cosmetics || statistics) && !owner?.signedIn && <AccountPreview stats={statistics}>
        {owner?.enabled ? hostLogin(true) : accountStatus}
      </AccountPreview>}
      {statistics && owner?.signedIn && <section className={styles.panel}><h2>Universal Game · สมุดยอด</h2><p>สถิติจากสมุดยอดเดิม</p><a className={styles.secondaryLink} href="/?game=universal">เปิด Universal Game</a></section>}
      {owner?.signedIn && mode !== "join" && mode !== "login" && <section className={styles.panel}>
        <h2>{mode === "cosmetics" ? "ที่นั่งของฉัน" : statistics ? "สถิติ Poker" : "โต๊ะของฉัน"}</h2>
        {mode === "cosmetics" && <ProfileStudio profile={profile} onSave={saveProfile}/>}
        {mode !== "cosmetics" && (owner.tables.length ? <ul className={styles.tableCards}>{owner.tables.map(table => <li key={table.id}>
          <button type="button" onClick={() => go(table.id, statistics ? "stats" : "table")}>
            <span className={styles.tableCardIcon} aria-hidden="true">{statistics ? "▥" : "♠"}</span>
            <strong>{table.title}</strong><span className={styles.tableCardArrow} aria-hidden="true">›</span>
          </button>
        </li>)}</ul> : <p>{statistics ? "สร้างหรือเข้าร่วมโต๊ะเพื่อเริ่มดูสถิติ" : "ยังไม่มีโต๊ะในบัญชีนี้"}</p>)}
      </section>}
    </> : <>
      <section className={`hero ${styles.hero}`}>{activeRoom.look?.crest && <span className={styles.roomCrest} aria-label="ตรา M ทอง">M</span>}<h1>{activeRoom.title}</h1><p>SB {game?.sb ?? activeRoom.options.sb} / BB {game?.bb ?? activeRoom.options.bb}</p>{activeRoom.clock && <BlindClock key={activeRoom.id} clock={activeRoom.clock} sound={soundEnabled} />}</section>
      {host && route.page === "stats" && !game && activeRoom.receipts.length > 0 && <section className={styles.panel}>
        <h2>เล่นต่อกับวงเดิม</h2><p>ใช้ที่นั่งและลิงก์เชิญเดิม ตราบใดที่ยังไม่ได้เปลี่ยนรหัส</p>
        <button type="button" className={styles.primary} disabled={busy} onClick={() => go(activeRoom.id)}>กลับโต๊ะเพื่อเริ่มรอบใหม่</button>
      </section>}
      <nav className={styles.nav} aria-label="หน้า Poker">
        {pages.filter(page => activeRoom.role !== "Spectator" || page.id === "table").map(page => <button key={page.id} type="button" aria-current={route.page === page.id ? "page" : undefined} disabled={busy} onClick={() => go(activeRoom.id, page.id)}>{page.label}</button>)}
      </nav>
      {host && route.page !== "stats" && <section className={styles.panel} aria-label="ควบคุมเกม">
          <div className={styles.buttons}>
            {!active && <button className={styles.primary} disabled={unavailable || activeRoom.members.length < 2} onClick={() => void submit({ op: "start" })}>เริ่มมือใหม่</button>}
            {active && <button disabled={unavailable} onClick={() => void submit({ op: game?.paused ? "resume" : "pause" })}>{game?.paused ? "เล่นต่อ" : "พักเกม"}</button>}
            {active && <button disabled={unavailable} onClick={() => confirm("ยกเลิกมือนี้?", "คืน Chips ที่ลงในมือนี้", { op: "cancelHand" })}>ยกเลิกมือ</button>}
            {activeRoom.canUndo && <button disabled={unavailable} onClick={() => confirm("ย้อนผลมือล่าสุด?", "คืนชิปที่จ่ายและกลับไปเลือกผู้ชนะใหม่", { op: "undoResult" })}>Undo ผลมือ</button>}
            {game?.phase === "finished" && <button disabled={unavailable} onClick={() => confirm("ปิดเกม?", "บันทึกใบสรุปและเก็บที่นั่งกับลิงก์เชิญเดิมไว้สำหรับรอบถัดไป", { op: "archive" })}>ปิดเกม</button>}
          </div>
        <a className={styles.secondaryLink} href="#table-settings" onClick={() => setTableSettingsOpen(true)}>ตั้งค่าโต๊ะ</a>
      </section>}
      {owner?.signedIn && activeRoom.seat && route.page === "table" && <div className={styles.buttons}>
        <button type="button" disabled={unavailable} onClick={() => void submit({ op: "equipSeat" })}>ใช้ลุคที่บันทึกกับที่นั่งนี้</button>
        <a className={styles.secondaryLink} href="/rooms?mode=cosmetics">แต่งที่นั่ง</a>
      </div>}
      {!!activeRoom.pending?.length && route.page !== "stats" && <a className={styles.secondaryLink} href="#join-requests">คำขอเข้าโต๊ะ ({activeRoom.pending.length})</a>}
      {offline && <p className={styles.error} role="status">กำลังเชื่อมต่อโต๊ะใหม่…</p>}
      {route.page === "stats" && activeRoom.role !== "Spectator" ? !activeRoom.canViewStats ? <AccountPreview stats>
        {owner?.enabled ? hostLogin(true) : accountStatus}
      </AccountPreview> : <>
        <RoomStandings receipts={activeRoom.receipts.map(entry => entry.receipt)} />
        <section className={styles.panel}><h2>ยอดสุทธิสะสม · ชิปจำลอง</h2>
          {activeRoom.balances.length ? <ul className={styles.rows}>{activeRoom.balances.map(row => <li key={row.name}><span>{row.name}</span><strong>{signed(row.cents)} Chips</strong></li>)}</ul> : <p>ยังไม่มียอดสุทธิ</p>}
          {host && <button disabled={unavailable || active} type="button" onClick={() => confirm("ล้างสถิติโต๊ะนี้?", "ล้างยอด ประวัติมือ และใบสรุปของโต๊ะนี้", { op: "resetStats" })}>ล้างสถิติโต๊ะนี้</button>}
        </section>
        <section className={styles.panel}><h2>ประวัติและใบสรุป</h2>
          {!activeRoom.history.length && !activeRoom.receipts.length && <p>ยังไม่มีประวัติ</p>}
          {activeRoom.history.map((hand, i) => <details key={i}><summary>มือ {hand.hand ?? hand.number ?? i + 1} · {hand.result ?? "กำลังเล่น"}</summary>{hand.moves?.map((move, j) => <p key={j}>{move.actor} · {move.move}</p>)}</details>)}
          {activeRoom.receipts.map((entry, index) => <details key={entry.id} open={index === 0 || undefined}><summary>{new Date(entry.receipt.closedAt).toLocaleString("th-TH")} · {entry.receipt.handCount} มือ</summary>
            <ReceiptCard title={activeRoom.title} receipt={entry.receipt} look={entry.look} />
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
            <div className={`poker-center ${styles.tablePulse}`} key={`${game.hand}-${game.phase === "finished" ? "award" : "deal"}`}>
              {activeRoom.look?.crest ? <strong className={styles.roomCrest} aria-label="ตรา M ทอง">M</strong>
                : <div className="poker-felt-suits" aria-hidden="true">♠ ♥ ♣ ♦</div>}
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
                    <strong>{activeRoom.seatLooks && Object.hasOwn(activeRoom.seatLooks, seat.name) ?
                      <span className={styles.seatFrame} data-frame={activeRoom.seatLooks[seat.name].frame}><PlayerAvatar skin={activeRoom.seatLooks[seat.name].avatar} small/></span>
                      : activeRoom.you === i && owner?.signedIn && <PlayerAvatar skin={profile.avatar} small/>}{i + 1}. {seat.name}{route.page === "table" && activeRoom.you === i ? " (คุณ)" : ""}</strong>
                    {game.turn === i && <small>ถึงตา</small>}
                    {seat.sittingOut && <small>{active && seat.in ? "พักมือถัดไป" : "Sit Out"}</small>}
                  </div>
                  <PokerSeatTokens dealer={game.button === i} smallBlind={game.small === i} bigBlind={game.big === i} allIn={action === "all-in"}/>
                  <div className="poker-seat-footer">
                    <div className="poker-seat-stack">
                      <PokerChipStacks amount={seat.stack}/>
                      <div className="poker-seat-balances"><strong className="poker-seat-balance">{seat.stack} Chips</strong>
                        {seat.netCents !== undefined && <span className={`poker-seat-money ${tone(seat.netCents)}`}>{signed(seat.netCents)} Chips</span>}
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
          {activeRoom.pending?.map((item, index) => <div id={index === 0 ? "join-requests" : undefined} tabIndex={index === 0 ? -1 : undefined} className={styles.requestRow} key={item.id}>
            <span><strong>{item.name}</strong><small>รออนุมัติเข้าโต๊ะ</small></span><div className={styles.buttons}>
            <button type="button" disabled={unavailable} onClick={() => void submit({ op: "approveJoin", id: item.id })}>อนุมัติ</button>
            <button type="button" disabled={unavailable} onClick={() => void submit({ op: "rejectJoin", id: item.id })}>ปฏิเสธ</button></div>
          </div>)}
          {activeRoom.needsOwnerLink && (owner?.signedIn
            ? <button type="button" disabled={unavailable} onClick={() => confirm("ผูกบัญชี Host?", "เครื่องอื่นที่ลงชื่อเข้าใช้บัญชีนี้จะจัดการโต๊ะนี้ได้", { op: "linkOwner" })}>ผูกบัญชี Host</button>
            : owner?.enabled && hostLogin())}
          <details className={styles.settingsDetails} id="table-settings" open={tableSettingsOpen || undefined} onToggle={event => setTableSettingsOpen(event.currentTarget.open)}>
            <summary>ตั้งค่าโต๊ะ</summary>
            <RoomLookSettings key={`${activeRoom.id}:${JSON.stringify(activeRoom.look)}`} look={activeRoom.look} disabled={unavailable}
              onSave={look => void submit({ op: "setRoomLook", look })}/>
            <div className={styles.personalSettings}>
              <label>ใครเข้าเล่นได้<select value={activeRoom.entry ?? "open"} disabled={unavailable} onChange={event => void submit({ op: "setEntry", entry: event.target.value })}>
                <option value="open">มีรหัสก็เข้าได้</option><option value="approval">รอฉันอนุมัติ</option><option value="locked">ปิดรับผู้เล่นใหม่</option>
              </select></label>
              <label className={styles.soundLabel}><input type="checkbox" role="switch" checked={Boolean(activeRoom.watchingEnabled)} disabled={unavailable}
                onChange={event => void submit({ op: "setWatching", enabled: event.currentTarget.checked })}/> อนุญาตให้ดูโต๊ะสด</label>
              <small>คนที่มีรหัสห้องดูได้ แต่เดินมือไม่ได้</small>
            </div>
          {activeRoom.invite && <>
            <details className={styles.inviteCard} open={!game || undefined}>
              <summary>คำเชิญและ QR</summary>
              <p>รหัสห้อง <strong className={styles.roomCode}>{activeRoom.invite}</strong></p>
              {qrData && <details><summary>แสดง QR</summary><img src={qrData} width={190} height={190} alt="QR สำหรับเข้าห้อง Poker" /></details>}
              {inviteLink && <label>ลิงก์เข้าห้อง<input readOnly value={inviteLink} onFocus={event => event.currentTarget.select()} /></label>}
            </details>
            <div className={styles.buttons}>
              {inviteLink && <button type="button" onClick={async () => {
                try {
                  if (navigator.share) await navigator.share({ title: "เข้าร่วมโต๊ะ PokerM", url: inviteLink });
                  else { await navigator.clipboard.writeText(inviteLink); setNotice("คัดลอกลิงก์เข้าห้องแล้ว"); }
                } catch (cause) { if (!(cause instanceof DOMException && cause.name === "AbortError")) setError("แชร์ไม่ได้ ใช้ปุ่มคัดลอกลิงก์"); }
              }}>แชร์คำเชิญ</button>}
              <button type="button" disabled={!inviteLink} onClick={async () => {
                try { await navigator.clipboard.writeText(inviteLink); setNotice("คัดลอกลิงก์เข้าห้องแล้ว"); }
                catch { setError("คัดลอกไม่ได้ เลือกข้อความในช่องลิงก์เข้าห้อง"); }
              }}>คัดลอกลิงก์</button>
              <button type="button" onClick={async () => {
                try { await navigator.clipboard.writeText(activeRoom.invite ?? ""); setNotice("คัดลอกรหัสห้องแล้ว"); }
                catch { setError("คัดลอกไม่ได้ ใช้รหัสห้องด้านบน"); }
              }}>คัดลอกรหัสเชิญ</button>
              <button type="button" disabled={unavailable} onClick={() => confirm("เปลี่ยนรหัสเชิญ?", "ลิงก์และ QR เดิมจะใช้ไม่ได้ โต๊ะจะใช้รหัสใหม่", { op: "rotateInvite" })}>เปลี่ยนรหัสเชิญ</button>
              {activeRoom.watchingEnabled && inviteLink && <button type="button" onClick={async () => {
                const watchLink = new URL(inviteLink);
                watchLink.searchParams.set("mode", "watch");
                try { await navigator.clipboard.writeText(watchLink.href); setNotice("คัดลอกลิงก์ผู้ชมแล้ว"); }
                catch { setError("คัดลอกลิงก์ผู้ชมไม่ได้ ส่งรหัสห้องจากปุ่มคัดลอกรหัสเชิญแทนได้"); }
              }}>คัดลอกลิงก์ผู้ชม</button>}
              {!activeRoom.seat && <details><summary>เข้าที่นั่งด้วย</summary><form onSubmit={event => {
                event.preventDefault(); void submit({ op: "join", invite: activeRoom.invite, name: new FormData(event.currentTarget).get("name") });
              }}><label>ชื่อที่ใช้เล่น<input name="name" maxLength={30} required /></label><button disabled={unavailable}>เข้าที่นั่ง</button></form></details>}
            </div>
          </>}
          {!game && <form onSubmit={event => { event.preventDefault(); void submit({ op: "configure", ...optionData(new FormData(event.currentTarget)) }); }}>
            <h3>ชิปเริ่มต้นและบลายด์</h3><small>แก้ได้ก่อนเริ่มเกม</small>
            <OptionsFields key={JSON.stringify(activeRoom.options)} options={activeRoom.options} />
            <button disabled={unavailable}>บันทึกการตั้งค่า</button>
          </form>}
          </details>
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
          {!!activeRoom.members.length && <details className={styles.settingsDetails}>
            <summary>จัดการผู้เล่น</summary>
            {recovery?.table === activeRoom.id && <div className={styles.recoveryCard}>
              <label>รหัสกู้ที่นั่งของ {recovery.name} · ส่งให้เจ้าตัวเท่านั้น ใช้ครั้งเดียวภายใน 10 นาที
                <input readOnly value={recovery.code} onFocus={event => event.currentTarget.select()} />
              </label><div className={styles.buttons}>
                <button type="button" onClick={async () => {
                  try { await navigator.clipboard.writeText(recovery.code); setCopiedRecovery(true); }
                  catch { setError("เลือกข้อความในช่องรหัสกู้ที่นั่งเพื่อคัดลอก"); }
                }}>{copiedRecovery ? "คัดลอกรหัสกู้แล้ว" : "คัดลอกรหัสกู้ที่นั่ง"}</button>
                <button type="button" onClick={() => setRecovery(null)}>ซ่อนรหัส</button>
              </div>
            </div>}
            <ul className={styles.rows}>{activeRoom.members.map(name => <li key={name}><strong>{name}</strong><div className={styles.buttons}>
              <button type="button" disabled={unavailable} onClick={() => void submit({ op: "issueRecovery", name })}>สร้างรหัสกู้ที่นั่ง</button>
              {(!game || game.phase === "finished") && <button type="button" disabled={unavailable} onClick={() => confirm("เอาผู้เล่นออก?", "ยกเลิกสิทธิ์ของที่นั่งนี้", { op: "removePlayer", name })}>เอาออก</button>}
            </div></li>)}</ul>
          </details>}
        </section>}
      </>}
    </>}
    </div>
    {!route.table && mode !== "join" && <BottomNavigation active={statistics ? "statistics" : mode === "cosmetics" ? "cosmetics" : mode === "login" ? "profile" : "home"}/>}
        {playingPage && actions && player && <section className={`panel poker-controls poker-player-controls poker-dock ${styles.panel}`} aria-label="ปุ่มเล่น" data-raise-open={raiseOpen || undefined}>
          <div className="poker-control-heading"><strong>ถึงตาคุณ</strong><span>Pot {pad} · คุณมี {player.stack} Chips</span></div>
          {error && <p className={styles.feedback} data-kind="error" role="alert">⚠ {error}</p>}
          <div role="status">{busy ? <p className={styles.feedback} data-kind="waiting">กำลังส่งคำสั่ง…</p> : offline ? <p className={styles.feedback} data-kind="waiting">กำลังเชื่อมต่อโต๊ะใหม่…</p> : notice ? <p className={styles.feedback} data-kind="success">{notice}</p> : null}</div>
          <div className="poker-action-buttons">
            <button type="button" className={styles.fold} disabled={unavailable} onClick={() => play("fold")}>Fold</button>
            <button type="button" className={styles.primary} disabled={unavailable} onClick={() => play("match")}>{actions.due ? `Call ${actions.due}` : "Check"}</button>
            {actions.raise && <button type="button" className={styles.green} disabled={unavailable} aria-expanded={raiseOpen} onClick={() => { setWager(String(actions.min)); setRaiseOpen(!raiseOpen); }}>Raise</button>}
          </div>
          {game?.hand === 1 && !raiseOpen && <details className={styles.turnHelp}>
            <summary>คำสั่งนี้ใช้ยังไง</summary>
            <p>{actions.due ? `Call ลงเพิ่ม ${actions.due} ชิปเพื่อตามยอด` : "Check ผ่านตาโดยไม่ลงชิปเพิ่ม"} · Fold ออกจากมือนี้{actions.raise ? " · Raise เพิ่มยอดเดิมพัน" : ""}</p>
          </details>}
          {actions.raise && raiseOpen && <form className={`poker-raise ${styles.line}`} onSubmit={event => { event.preventDefault(); play("raise", Number(wager)); }}>
            <label>ยอด Raise รวม<input type="number" min={actions.min} max={actions.max} required value={wager} onChange={event => setWager(event.target.value)} /></label>
            <button type="button" disabled={unavailable} onClick={() => play("raise", actions.max)}>All-in</button>
            <button type="submit" disabled={unavailable}>ยืนยัน Raise</button>
          </form>}
        </section>}
  </main>;
}
