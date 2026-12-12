"use client";

import { useEffect } from "react";

export default function InstallPokerM() {
  useEffect(() => {
    if ("serviceWorker" in navigator) void navigator.serviceWorker.register("/pokerm-sw.js").catch(() => {});
  }, []);
  return null;
}
