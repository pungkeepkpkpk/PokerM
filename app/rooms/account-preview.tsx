import { LockKeyhole } from "lucide-react";
import { PokerChipStacks } from "../poker-table-visuals";
import { PlayerAvatar } from "./profile-studio";
import styles from "./rooms.module.css";

export default function AccountPreview({ stats, children }: { stats: boolean; children: React.ReactNode }) {
  return <section className={`${styles.panel} ${styles.accountPreview}`} aria-labelledby="account-preview-title">
    <div className={styles.accountArt} aria-label={stats ? "กราฟและอันดับจากข้อมูลตัวอย่าง" : "ตัวอย่างสกิน ธีมโต๊ะ และชิป"}>
      <span className={styles.sampleLabel}>{stats ? "ข้อมูลตัวอย่าง" : "ตัวอย่างคอลเลกชัน"}</span>
      {stats ? <div className={styles.statsSample}>
        <div><span>ชิปสุทธิสะสม</span><strong>+240 <small>Chips</small></strong></div>
        <div className={styles.sampleBars} aria-hidden="true">{[22, 36, 28, 52, 43, 66, 61, 88].map((height, i) =>
          <span key={i} style={{ height: height + "%" }} />)}</div>
        <div className={styles.sampleFoot}><span>ชนะ 42%</span><span>พอตใหญ่สุด 180 Chips</span></div>
      </div> : <div className={styles.cosmeticsSample}>
        <PlayerAvatar skin="spade"/><PlayerAvatar skin="heart"/><PlayerAvatar skin="diamond"/>
        <div className={styles.sampleChips}><PokerChipStacks amount={136}/></div>
      </div>}
    </div>
    <div className={styles.accountPitch}>
      <LockKeyhole aria-hidden="true" size={19}/>
      <h2 id="account-preview-title">{stats ? "รู้ฟอร์มการเล่นของคุณ" : "แต่งโต๊ะให้เป็นสไตล์คุณ"}</h2>
      <p>{stats ? "เปิดดูผลย้อนหลัง กราฟชิปสะสม พอตใหญ่สุด และอันดับของวงในโต๊ะที่คุณมีสิทธิ์เข้า" : "เลือกตัวละคร เปลี่ยนสีโต๊ะและธีมชิป แล้วบันทึกไว้กับบัญชี เพื่อใช้ต่อบนเครื่องอื่น"}</p>
      <p className={styles.accountHint}>เข้าสู่ระบบหรือสร้างบัญชีเพื่อปลดล็อก</p>
      {children}
    </div>
  </section>;
}
