import { BarChart3, House, Palette, UserRound } from "lucide-react";

const pages = [
  { id: "home", label: "Home", href: "/", Icon: House },
  { id: "statistics", label: "Statistics", href: "/rooms?mode=stats", Icon: BarChart3 },
  { id: "cosmetics", label: "แต่งตัวละครและโต๊ะ", href: "/rooms?mode=cosmetics", Icon: Palette },
  { id: "profile", label: "Profile", href: "/rooms?mode=login", Icon: UserRound },
] as const;

export default function BottomNavigation({ active }: { active?: (typeof pages)[number]["id"] }) {
  return <nav className="dashboard-nav" aria-label="เมนูหลัก">
    {pages.map(({ id, label, href, Icon }) => <a key={id} href={href} aria-current={active === id ? "page" : undefined}>
      <Icon aria-hidden="true"/><span>{label}</span>
    </a>)}
  </nav>;
}
