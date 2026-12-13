import type { Metadata } from "next";
import PracticeHand from "./practice-hand";

export const metadata: Metadata = { title: "ลองเดินมือ | PokerM" };

export default function PracticePage() {
  return <PracticeHand />;
}
