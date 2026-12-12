import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PokerM",
  description: "PokerM สำหรับจัดวงไพ่จริง ตั้งโต๊ะ เล่นด้วยชิปจำลอง และดูสถิติ",
  applicationName: "PokerM",
  icons: { icon: "/pokerm-icon.png" },
  robots: { index: false, follow: false },
};

export default function RootLayout({children}: {children: React.ReactNode}) {
  return <html lang="th"><body>{children}</body></html>;
}
