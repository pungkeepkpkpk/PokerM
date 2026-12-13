"use client";

import { useState } from "react";
import { chipCatalog, roomFelts } from "../../lib/room-profile.mjs";
import { PokerChipStacks } from "../poker-table-visuals";
import styles from "./rooms.module.css";

export type RoomLook = { felt: string; chips: string; crest: boolean };

export default function RoomLookSettings({ look, disabled, onSave }: {
  look?: RoomLook; disabled: boolean; onSave: (look: RoomLook) => void;
}) {
  const [draft, setDraft] = useState(look ?? { felt: "classic", chips: "classic", crest: false });

  return <form className={styles.personalSettings} onSubmit={event => {
    event.preventDefault();
    onSave(draft);
  }}>
    <h3>โต๊ะของวงเรา</h3>
    <p>กำลังลอง · เห็นเฉพาะคุณ</p>
    <div className={styles.studioPreview} data-chip-theme={draft.chips} data-room-look={draft.felt}>
      <div className={styles.previewFelt}>
        {draft.crest && <strong className={styles.roomCrest}>M</strong>}
        <PokerChipStacks amount={131}/>
      </div>
    </div>
    <div className={styles.fields}>
      <label>ผ้าโต๊ะ<select value={draft.felt} onChange={event => setDraft({ ...draft, felt: event.currentTarget.value })}>
        {roomFelts.map(felt => <option key={felt.id} value={felt.id}>{felt.name}</option>)}
      </select></label>
      <label>ชุดชิป<select value={draft.chips} onChange={event => setDraft({ ...draft, chips: event.currentTarget.value })}>
        {chipCatalog.map(chip => <option key={chip.id} value={chip.id}>{chip.name}</option>)}
      </select></label>
    </div>
    <label className={styles.soundLabel}><input type="checkbox" checked={draft.crest} onChange={event => setDraft({ ...draft, crest: event.currentTarget.checked })}/> ตรา M ทอง</label>
    <p>ผู้เล่นและผู้ชมที่มีสิทธิ์จะเห็นธีมใหม่หลังบันทึก</p>
    <button disabled={disabled}>ใช้กับทั้งโต๊ะ</button>
  </form>;
}
