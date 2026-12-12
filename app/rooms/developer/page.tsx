"use client";
import { useEffect, useState } from "react";
import styles from "../rooms.module.css";

type Metrics = { status: string; version: string; tables: number; roles: { event: string; count: number }[]; errors: { kind: string; at: number }[] };

export default function DeveloperPage() {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [pending, setPending] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/rooms?system=1", { cache: "no-store", signal: controller.signal })
      .then(async res => { if (res.ok && !controller.signal.aborted) setMetrics(await res.json()); })
      .catch(() => {})
      .finally(() => { if (!controller.signal.aborted) setPending(false); });
    return () => controller.abort();
  }, []);

  return <main className={styles.shell} lang="th">
    <section className={styles.hero}><h1>Developer</h1><p>สถานะระบบโต๊ะ Poker</p></section>
    {pending ? <p role="status">กำลังตรวจระบบ…</p> : !metrics ? <p className={styles.error} role="alert">เข้าแดชบอร์ดไม่ได้ กรุณาเข้าสู่ระบบด้วยบัญชีเจ้าของไซต์ที่ได้รับสิทธิ์</p> : <>
      <section className={styles.panel}>
        <h2>สุขภาพระบบ</h2><p>สถานะ {metrics.status}</p><p>เวอร์ชัน {metrics.version}</p><p>จำนวนโต๊ะ {metrics.tables}</p>
      </section>
      <section className={styles.panel}><h2>บันทึกการเปลี่ยนสิทธิ์</h2>
        {metrics.roles.length ? <ul className={styles.rows}>{metrics.roles.map(item => <li key={item.event}>{item.event}<strong>{item.count}</strong></li>)}</ul> : <p>ยังไม่มีรายการ</p>}
      </section>
      <section className={styles.panel}><h2>ข้อผิดพลาดล่าสุด</h2>
        {metrics.errors.length ? <ul className={styles.rows}>{metrics.errors.map((item, i) => <li key={i}>{item.kind}<time>{new Date(item.at).toLocaleString("th-TH")}</time></li>)}</ul> : <p>ยังไม่มีข้อผิดพลาด</p>}
      </section>
    </>}
  </main>;
}
