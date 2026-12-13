"use client";

import { useState } from "react";
import { PokerChipStacks } from "../poker-table-visuals";
import styles from "../rooms/rooms.module.css";

const lessons = [
  {
    title: "Call · ตามยอด",
    due: 2,
    pot: 3,
    chips: 100,
    hint: "เพื่อนลงไว้ 2 ชิป ลองกด Call 2 เพื่อลงให้เท่ากัน",
    correct: "Call",
    feedback: "Call 2 ลงชิปเพิ่ม 2 ชิปและคุณยังเล่นมือนี้ต่อได้",
  },
  {
    title: "Check · ผ่านตา",
    due: 0,
    pot: 5,
    chips: 98,
    hint: "ตานี้ไม่มียอดที่ต้องตาม ลองกด Check เพื่อผ่านตา",
    correct: "Check",
    feedback: "Check ผ่านตาโดยไม่ลงชิปเพิ่มและคุณยังเล่นมือนี้ต่อได้",
  },
  {
    title: "Fold · หมอบ",
    due: 4,
    pot: 9,
    chips: 98,
    hint: "เพื่อนลงอีก 4 ชิป ถ้าจะออกจากมือนี้ ให้กด Fold",
    correct: "Fold",
    feedback: "Fold ออกจากมือนี้ ชิปที่ลงไว้ยังอยู่ในกองกลาง",
  },
];

export default function PracticeHand() {
  const [step, setStep] = useState(0);
  const [choice, setChoice] = useState("");
  const lesson = lessons[step];

  function next() {
    setChoice("");
    setStep(current => current + 1);
  }

  return <main className={`${styles.shell} poker-theme poker-workspace`}>
    <header className={styles.header}><a className={styles.brand} href="/">♠ PokerM</a></header>
    <section className={`hero ${styles.hero}`}><h1>ลองเดินมือ</h1><p>ฝึก 3 จังหวะด้วยชิปจำลอง</p></section>
    {lesson ? <section className={`${styles.panel} ${styles.practicePanel}`}>
      <div className={styles.practiceHeading}><h2>{lesson.title}</h2><span>{step + 1} / {lessons.length}</span></div>
      <div className={`poker-center ${styles.practiceFelt}`}>
        <div className="poker-felt-suits" aria-hidden="true">♠ ♥ ♣ ♦</div>
        <strong>กองกลาง {lesson.pot} Chips</strong>
        <PokerChipStacks amount={lesson.pot}/>
      </div>
      <div className={styles.practiceHeading}><strong>ถึงตาคุณ</strong><span>{lesson.chips} Chips</span></div>
      <p>{lesson.hint}</p>
      <div className="poker-action-buttons">
        <button type="button" className={styles.fold} disabled={choice === lesson.correct} onClick={() => setChoice("Fold")}>Fold</button>
        <button type="button" className={styles.primary} disabled={choice === lesson.correct} onClick={() => setChoice(lesson.due ? "Call" : "Check")}>
          {lesson.due ? `Call ${lesson.due}` : "Check"}
        </button>
      </div>
      <p role="status">{choice ? choice === lesson.correct ? lesson.feedback : `ลองกด ${lesson.correct} ตามสถานการณ์นี้` : ""}</p>
      {choice === lesson.correct && <button type="button" className={styles.primary} onClick={next}>
        {step === lessons.length - 1 ? "จบการฝึก" : "ลองจังหวะถัดไป"}
      </button>}
    </section> : <section className={styles.panel}>
      <h2>ฝึกครบแล้ว</h2><p>ใช้ชื่อเล่นเข้าโต๊ะที่เพื่อนส่งมา หรือสร้างโต๊ะสำหรับวงของคุณ</p>
      <div className={styles.buttons}>
        <a className={styles.secondaryLink} href="/rooms?mode=join">เข้าร่วมด้วยรหัส</a>
        <a className={styles.secondaryLink} href="/rooms?mode=create">สร้างโต๊ะ</a>
      </div>
      <button type="button" onClick={() => { setStep(0); setChoice(""); }}>ฝึกอีกครั้ง</button>
    </section>}
  </main>;
}
