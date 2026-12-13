"use client";

import { useEffect, useRef, useState } from "react";
import { biggestHand, roomStandings, type Receipt } from "../../lib/room-insights";
import { settle } from "../../lib/ledger.mjs";
import { chipCatalog } from "../../lib/room-profile.mjs";
import { PokerChipStacks } from "../poker-table-visuals";
import type { RoomLook } from "./room-look";
import styles from "./rooms.module.css";

const number = new Intl.NumberFormat("th-TH");
const date = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeZone: "Asia/Bangkok" });
const period = new Intl.DateTimeFormat("en", { year: "numeric", month: "numeric", timeZone: "Asia/Bangkok" });
function periodKey(time: number, season: boolean) {
  const fields = period.formatToParts(time);
  const year = fields.find(part => part.type === "year")?.value;
  const month = Number(fields.find(part => part.type === "month")?.value);
  return year + "-" + (season ? Math.ceil(month / 3) : month);
}

export function RoomStandings({ receipts }: { receipts: Receipt[] }) {
  const [scope, setScope] = useState("month");
  const key = periodKey(Date.now(), scope === "season");
  const rankings = roomStandings(receipts.filter(receipt => scope === "all" || periodKey(receipt.closedAt, scope === "season") === key));
  return <section className={styles.panel}>
    <h2>อันดับเพื่อนในโต๊ะ</h2>
    <label>ช่วงเวลา<select value={scope} onChange={event => setScope(event.target.value)}>
      <option value="month">เดือนนี้</option><option value="season">ไตรมาสนี้</option><option value="all">ทั้งหมด</option>
    </select></label>
    {!rankings.length && <p>ยังไม่มีวงที่ปิดและบันทึกในช่วงนี้</p>}
    <ol className={styles.rankings}>{rankings.map((row, index) => {
      const high = Math.max(1, ...row.point);
      const low = Math.min(0, ...row.point);
      const points = [0, ...row.point].map((value, point) => `${point * 200 / row.point.length},${44 - (value - low) * 40 / (high - low)}`).join(" ");
      return <li key={row.name}>
        <strong>{index + 1}. {row.name}</strong><b>{row.chips > 0 ? "+" : ""}{number.format(row.chips)} Chips</b>
        <svg viewBox="0 0 200 48" role="img" aria-label={`ชิปสะสม ${row.point.join(", ")}`}><polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" /></svg>
        <small>{row.played ? `ชนะ ${Math.round(row.won * 100 / row.played)}% จาก ${row.played} มือที่มีรายชื่อผู้เล่น` : "ยังไม่มีข้อมูลอัตราชนะ"} · พอตใหญ่สุด {number.format(row.largest)} Chips</small>
        {row.won >= 3 && <span className={styles.award}>คนใจแข็ง · ชนะอย่างน้อย 3 มือ</span>}
        {row.largest >= 100 && <span className={styles.award}>เจ้าพอตใหญ่ · 100 Chips ขึ้นไป</span>}
      </li>;
    })}</ol>
  </section>;
}

export function ReceiptCard({ title, receipt, look }: { title: string; receipt: Receipt; look?: RoomLook }) {
  const [status, setStatus] = useState("");
  const sharePreview = useRef<HTMLDivElement>(null);
  const chipName = chipCatalog.find(chip => chip.id === look?.chips)?.name;
  const best = biggestHand(receipt.history);
  const players = (receipt.players ?? []).map(row => ({ ...row, net: row.stack + row.cashedOut - row.bought }));
  const sorted = [...players].sort((a, b) => b.net - a.net);
  const top = sorted[0]?.net ?? 0;
  const leaders = top > 0 ? sorted.filter(row => row.net === top).map(row => row.name).join(", ") : "—";
  const balanceMap = new Map<string, number>();
  for (const row of players) balanceMap.set(row.name, (balanceMap.get(row.name) ?? 0) + row.net);
  const balances = [...balanceMap].map(([name, cents]) => ({ name, cents })).filter(row => row.cents);
  const total = balances.reduce((sum, row) => sum + row.cents, 0);
  const transfers = total === 0 ? settle(balances).transfers : [];
  const labels = [
    title, `${date.format(receipt.closedAt)} · ${receipt.handCount} มือ`,
    `นำวง · ${leaders}`, `พอตใหญ่สุด · ${best ? number.format(best.amount) + " Chips" : "—"}`,
    best ? `มือ ${best.hand.hand ?? best.hand.number ?? "—"} · ${best.winners.join(", ")}` : "",
    "ใช้ชิปจำลองเท่านั้น • ไม่มีเงินจริงในระบบ",
  ].filter(Boolean);

  async function shareImage() {
    setStatus("");
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 1080;
      canvas.height = 1080;
      const context = canvas.getContext("2d");
      if (!context) throw new Error();
      const gradient = context.createLinearGradient(0, 0, 1080, 1080);
      const signature = look?.felt === "signature";
      gradient.addColorStop(0, signature ? "#0d261d" : "#151e45");
      gradient.addColorStop(.65, signature ? "#164f3b" : "#313687");
      gradient.addColorStop(1, signature ? "#10251e" : "#5b34a6");
      context.fillStyle = gradient;
      context.fillRect(0, 0, 1080, 1080);
      if (look?.crest) {
        context.strokeStyle = "#d9b76c";
        context.lineWidth = 5;
        context.strokeRect(44, 44, 992, 992);
        context.fillStyle = "#d9b76c";
        context.font = "bold 64px sans-serif";
        context.fillText("M", 920, 155);
      }
      context.fillStyle = signature ? "#f3d994" : "#b8f599";
      context.font = "bold 52px sans-serif";
      context.fillText("♠ PokerM", 88, 155);
      labels.forEach((line, index) => {
        context.fillStyle = index === labels.length - 1 ? "#e1daf7" : "#fff";
        context.font = index === 0 ? "bold 72px sans-serif" : "44px sans-serif";
        context.fillText(line, 88, 295 + index * 114, 904);
      });
      if (chipName && sharePreview.current) {
        const palette = getComputedStyle(sharePreview.current);
        for (const [index, value] of [100, 25, 5, 1].entries()) {
          const x = 120 + index * 72;
          const y = 974;
          context.beginPath();
          const shape = palette.getPropertyValue("--chip-shape").trim();
          if (shape.startsWith("polygon(")) {
            shape.slice(8, -1).split(",").forEach((point, corner) => {
              const [px, py] = point.trim().split(/\s+/).map(Number.parseFloat);
              const cx = x - 27 + px * .54, cy = y - 19 + py * .38;
              if (corner === 0) context.moveTo(cx, cy);
              else context.lineTo(cx, cy);
            });
            context.closePath();
          } else context.ellipse(x, y, 27, 19, 0, 0, Math.PI * 2);
          context.fillStyle = palette.getPropertyValue(`--chip-${value}-face`).trim() || "#243c59";
          context.fill();
          context.lineWidth = 4;
          context.strokeStyle = palette.getPropertyValue("--chip-inlay-color").trim() || "#f3e8ca";
          context.setLineDash([5, 3]);
          context.stroke();
          context.setLineDash([]);
          context.fillStyle = "#fff";
          context.font = "bold 17px sans-serif";
          context.textAlign = "center";
          context.fillText(String(value), x, y + 6);
        }
        context.textAlign = "start";
        context.font = "28px sans-serif";
        context.fillText(chipName, 420, 982);
      }
      const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
      if (!blob) throw new Error();
      const file = new File([blob], "pokerm-summary.png", { type: blob.type });
      if (navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title: "สรุปวง PokerM" }); return; }
        catch (error) { if (error instanceof DOMException && error.name === "AbortError") return; }
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = file.name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setStatus("ดาวน์โหลดภาพแล้ว ส่งต่อใน LINE หรือ Instagram ได้");
    } catch { setStatus("สร้างภาพสรุปไม่สำเร็จ กรุณาลองอีกครั้ง"); }
  }

  return <div className={styles.receipt}>
    <div ref={sharePreview} className={styles.shareCard} data-chip-theme={look?.chips} data-room-look={look?.felt} data-crest={look?.crest || undefined}><strong>♠ PokerM {look?.crest && <span className={styles.roomCrest}>M</span>}</strong><h3>{labels[0]}</h3>{labels.slice(1).map((label, index) => <p key={index}>{label}</p>)}{chipName && <div><PokerChipStacks amount={131}/><small>{chipName}</small></div>}</div>
    <button type="button" onClick={() => void shareImage()}>แชร์ภาพสรุป</button>
    {status && <p role="status">{status}</p>}
    <h3>บัญชีชิปจำลอง</h3>
    {players.length ? <>
      <ul className={styles.rows}>{players.map((row, index) => <li key={index}><span>{row.name} · รับชิป {number.format(row.bought)}</span><strong>{row.net > 0 ? "+" : ""}{number.format(row.net)} Chips</strong></li>)}</ul>
      <h3>สรุปยอดชิปที่ต้องส่งคืน</h3>
      {total !== 0 ? <p>ยอดชิปสุทธิไม่สมดุล จึงยังสรุปรายการไม่ได้</p> : transfers.length
        ? <ul>{transfers.map((row, index) => <li key={index}>{row.from} → {row.to} · {number.format(row.cents)} Chips</li>)}</ul>
        : <p>ไม่มีชิปค้างระหว่างผู้เล่น</p>}
    </> : <p>ใบสรุปนี้ไม่มีรายละเอียดจำนวนชิปที่รับรายคน</p>}
  </div>;
}

export function BlindClock({ clock, sound }: { clock: { minutes: number; startedAt?: number; elapsed?: number }; sound: boolean }) {
  const [now, setNow] = useState(0);
  const [previous, setPrevious] = useState<number | null>(null);
  const duration = clock.minutes * 60_000;
  const elapsed = (clock.elapsed ?? 0) + (clock.startedAt && now ? Math.max(0, now - clock.startedAt) : 0);
  const level = Math.floor(elapsed / duration);
  const remaining = Math.ceil((duration - elapsed % duration) / 1000);
  useEffect(() => {
    if (!clock.startedAt) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [clock.startedAt]);
  useEffect(() => {
    if (!now || !clock.startedAt) return;
    if (previous !== null && level > previous && sound && !document.hidden) {
      void new Audio("/poker-audio/raise-register.mp3").play().catch(() => {});
    }
    setPrevious(level);
  }, [level, previous, sound, now, clock.startedAt]);
  return <p>บลายด์ระดับ {level + 1} · {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, "0")} {clock.startedAt ? "· ใช้ระดับใหม่เมื่อเริ่มมือถัดไป" : clock.elapsed ? "· หยุดนับชั่วคราว" : "· เริ่มนับเมื่อเริ่มมือแรก"}</p>;
}
