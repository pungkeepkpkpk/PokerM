import type { Metadata } from "next";
import BottomNavigation from "../bottom-navigation";
import { ArrowLeft, LayoutGrid, Spade } from "lucide-react";

export const metadata: Metadata = { title: "เลือกเกม | PokerM" };

const games = [
  {
    id: "universal",
    name: "Universal Game",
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

export default function GamesPage() {
  return <>
    <header className="topbar">
      <div className="top-inner">
        <a className="brand game-brand" href="/">
          <span className="brand-icon" aria-hidden="true">♠</span><span>PokerM</span>
        </a>
        <a className="outline sign ledger-login" href="/rooms?mode=login">ล็อกอิน</a>
      </div>
    </header>
    <main className="shell game-catalog dashboard-safe">
      <a className="game-back" href="/"><ArrowLeft aria-hidden="true"/> หน้าแรก</a>
      <section className="welcome-cover game-catalog-heading">
        <h1>เลือกเกม</h1>
      </section>
      <ul className="game-catalog-grid">
        {games.map(({ id, name, description, href, Icon, details }) => <li key={id}>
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
