import type { Metadata } from "next";
import "./globals.css";
import InstallPokerM from "./install-pokerm";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.POKERM_PUBLIC_ORIGIN || "https://pk-card-ledger-yk7xq2.mistyhoneydew2.chatgpt.site"),
  title: "PokerM",
  description: "PokerM สำหรับจัดวงไพ่จริง ตั้งโต๊ะ เล่นด้วยชิปจำลอง และดูสถิติ",
  applicationName: "PokerM",
  icons: { icon: "/pokerm-icon.png", apple: "/pokerm-192.png" },
  manifest: "/pokerm.webmanifest",
  openGraph: {
    type: "website",
    siteName: "PokerM",
    title: "PokerM · จัดวงไพ่กับเพื่อน",
    description: "ตั้งโต๊ะ Poker เชิญเพื่อนด้วย QR และดูสถิติ ใช้ชิปจำลองเท่านั้น",
    images: [{ url: "/pokerm-share.png", width: 1200, height: 630, alt: "PokerM · Private tables and virtual chips" }],
  },
  robots: { index: false, follow: false },
};

export default function RootLayout({children}: {children: React.ReactNode}) {
  return <html lang="th"><body><InstallPokerM />{children}</body></html>;
}
