"use client";

import { useState, type FormEvent } from "react";
import { PokerChipStacks } from "../poker-table-visuals";
import styles from "./rooms.module.css";

export type RoomProfile = { sound: boolean; table: string; chips: string; avatar: string };
const skins = [
  { id: "spade", suit: "♠", name: "โพดำ" },
  { id: "heart", suit: "♥", name: "โพแดง" },
  { id: "club", suit: "♣", name: "ดอกจิก" },
  { id: "diamond", suit: "♦", name: "ข้าวหลามตัด" },
];

export function PlayerAvatar({ skin, small = false }: { skin: string; small?: boolean }) {
  const avatar = skins.find(item => item.id === skin) ?? skins[0];
  return <span className={styles.playerAvatar} data-skin={avatar.id} data-small={small || undefined} aria-hidden="true">
    <span className={styles.avatarFace}><span className={styles.avatarEyes}/><span className={styles.avatarSuit}>{avatar.suit}</span></span>
  </span>;
}

export default function ProfileStudio({ profile, onSave }: { profile: RoomProfile; onSave: (value: RoomProfile) => Promise<void> }) {
  const [draft, setDraft] = useState(profile);
  const [saving, setSaving] = useState(false);
  const changed = Object.keys(profile).some(key => profile[key as keyof RoomProfile] !== draft[key as keyof RoomProfile]);
  const set = <K extends keyof RoomProfile>(key: K, value: RoomProfile[K]) => setDraft(current => ({ ...current, [key]: value }));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!changed || saving) return;
    setSaving(true);
    try { await onSave(draft); } finally { setSaving(false); }
  }
  return <form className={styles.profileForm} onSubmit={submit}>
    <div className={styles.studioGrid}>
      <div className={styles.studioPreview} data-table-theme={draft.table} data-chip-theme={draft.chips}>
        <div className={styles.previewFelt}>
          <PlayerAvatar skin={draft.avatar}/>
          <PokerChipStacks amount={136}/>
        </div>
        <p>ตัวอย่างบนโต๊ะ</p>
      </div>
      <div className={styles.studioControls}>
        <fieldset className={styles.skinFieldset}>
          <legend>สกินผู้เล่น</legend>
          <div className={styles.skinOptions}>
            {skins.map(skin => <label key={skin.id} className={styles.skinCard}>
              <input type="radio" name="avatar" value={skin.id} checked={draft.avatar === skin.id} onChange={() => set("avatar", skin.id)}/>
              <PlayerAvatar skin={skin.id} small/>
              <span>{skin.name}</span>
            </label>)}
          </div>
        </fieldset>
        <div className={styles.fields}>
          <label>ธีมโต๊ะ<select name="table" value={draft.table} onChange={event => set("table", event.currentTarget.value)}>
            <option value="classic">เขียวคลาสสิก</option><option value="midnight">น้ำเงินเข้ม</option><option value="wine">แดงไวน์</option>
          </select></label>
          <label>ธีมชิป<select name="chips" value={draft.chips} onChange={event => set("chips", event.currentTarget.value)}>
            <option value="classic">คลาสสิก</option><option value="contrast">สีตัดชัด</option>
          </select></label>
        </div>
        <label className={styles.soundLabel}><input name="sound" type="checkbox" checked={draft.sound} onChange={event => set("sound", event.currentTarget.checked)} /> เสียงประกอบตอนเล่น</label>
        <button className={styles.primary} disabled={!changed || saving}>{saving ? "กำลังบันทึก…" : "บันทึกการตั้งค่า"}</button>
      </div>
    </div>
  </form>;
}
