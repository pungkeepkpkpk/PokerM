import type { Metadata } from "next";
import BottomNavigation from "../bottom-navigation";
import { ArrowLeft, LayoutGrid, Spade } from "lucide-react";

export const metadata: Metadata = { title: "เลือกเกม | PokerM" };

const games = [
  {
    id: "universal",
    name: "Universal Game · สมุดยอด",
    description: "จดยอดรายรอบ ดูยอดสุทธิ และสรุปรายการโอนของคนในวง",
    href: "/?game=universal",
    Icon: LayoutGrid,
  },
  {
    id: "poker",
    name: "Poker",
    description: "ตั้งโต๊ะ เชิญเพื่อน และใช้ชิปจำลองเดินมือสำหรับวงไพ่จริง",
    href: "/rooms",
    Icon: Spade,
    details: "2–9 คน · Texas Hold’em",
  },
];

export default async function GamesPage({searchParams}: {searchParams: Promise<{view?: string}>}) {
  const other = (await searchParams).view === "other";
  return <>
    <header className="topbar">
      <div className="top-inner">
        <a className="brand game-brand" href="/">
          <span className="brand-icon" aria-hidden="true">♠</span><span>Poker<span className="brand-gold">M</span></span>
        </a>
        <a className="outline sign ledger-login" href="/rooms?mode=login">ล็อกอิน</a>
      </div>
    </header>
    <main className="shell game-catalog dashboard-safe">
      <a className="game-back" href="/"><ArrowLeft aria-hidden="true"/> หน้าแรก</a>
      <section className="welcome-cover game-catalog-heading">
        <h1>{other ? "เลือกเกมอื่น" : "เลือกเกม"}</h1>
      </section>
      <ul className="game-catalog-grid">
        {games.filter(game => !other || game.id !== "poker").map(({ id, name, description, href, Icon, details }) => <li key={id}>
          <a className="game-catalog-card" data-game={id} href={href}>
            <span className="game-catalog-icon"><Icon aria-hidden="true"/></span>
            <span><strong>{name}</strong><small>{details && <b>{details} · </b>}{description}</small></span>
          </a>
        </li>)}
      </ul>
    </main>
    <BottomNavigation active="home"/>
  </>;
}
