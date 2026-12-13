"use client";

import { useState, type CSSProperties, type FormEvent } from "react";
import { PokerChipStacks } from "../poker-table-visuals";
import styles from "./rooms.module.css";

export type RoomProfile = { sound: boolean; table: string; chips: string; avatar: string; frame?: string };
import { avatarCatalog, tableCatalog, chipCatalog, seatFrames } from "../../lib/room-profile.mjs";

export function PlayerAvatar({ skin, small = false }: { skin: string; small?: boolean }) {
  const avatar = avatarCatalog.find(item => item.id === skin) ?? avatarCatalog[0];
  const [color, shadow, face] = avatar.palette;
  return <span className={styles.playerAvatar} data-skin={avatar.id} data-small={small || undefined} data-special={avatar.special || undefined} aria-hidden="true"
    style={{ "--skin": color, "--shadow": shadow, "--face": face } as CSSProperties}>
    <span className={styles.avatarFace}><span className={styles.avatarEyes}/>{avatar.special && <span className={styles.avatarVisor}/>}<span className={styles.avatarSuit}>{avatar.suit}</span></span>
  </span>;
}

export default function ProfileStudio({ profile, onSave }: { profile: RoomProfile; onSave: (value: RoomProfile) => Promise<void> }) {
  const [draft, setDraft] = useState(profile);
  const [saving, setSaving] = useState(false);
  const changed = Object.keys({ ...profile, ...draft }).some(key => profile[key as keyof RoomProfile] !== draft[key as keyof RoomProfile]);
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
          <span className={styles.seatFrame} data-frame={draft.frame ?? "none"}><PlayerAvatar skin={draft.avatar}/></span>
          <PokerChipStacks amount={131}/>
        </div>
        <p>กำลังลอง · เห็นเฉพาะคุณ</p>
      </div>
      <div className={styles.studioControls}>
        <fieldset className={styles.skinFieldset}>
          <legend>สกินผู้เล่น</legend>
          <div className={styles.skinOptions}>
            {avatarCatalog.map(skin => <label key={skin.id} className={styles.skinCard}>
              <input type="radio" name="avatar" value={skin.id} checked={draft.avatar === skin.id} onChange={() => set("avatar", skin.id)}/>
              <PlayerAvatar skin={skin.id}/>
              <span>{skin.name}</span>
            </label>)}
          </div>
        </fieldset>
        <fieldset className={styles.skinFieldset}>
          <legend>กรอบที่นั่ง</legend>
          <div className={styles.themeOptions}>{seatFrames.map(frame =>
            <label key={frame.id} className={styles.skinCard}>
              <input type="radio" name="frame" value={frame.id} checked={(draft.frame ?? "none") === frame.id}
                onChange={() => set("frame", frame.id === "none" ? undefined : frame.id)}/>
              <span className={styles.seatFrame} data-frame={frame.id}><PlayerAvatar skin={draft.avatar} small/></span>
              <span>{frame.name}</span>
            </label>)}</div>
        </fieldset>
        <fieldset className={styles.skinFieldset}>
          <legend>ธีมโต๊ะ</legend>
          <div className={styles.themeOptions}>{tableCatalog.map(theme =>
            <label key={theme.id} className={styles.skinCard}>
              <input type="radio" name="table" checked={draft.table === theme.id} onChange={() => set("table", theme.id)}/>
              <span className={styles.tableSwatch} style={{ background: `radial-gradient(ellipse at top,${theme.colors[0]},${theme.colors[1]})` }} aria-hidden="true"/>
              <span>{theme.name}</span>
            </label>)}</div>
        </fieldset>
        <fieldset className={styles.skinFieldset}>
          <legend>ธีมชิป</legend>
          <div className={styles.themeOptions}>{chipCatalog.map(theme =>
            <label key={theme.id} className={`${styles.skinCard} ${styles.chipPreview}`} data-chip-theme={theme.id}>
              <input type="radio" name="chips" checked={draft.chips === theme.id} onChange={() => set("chips", theme.id)}/>
              <PokerChipStacks amount={131}/>
              <span>{theme.name}</span>
            </label>)}</div>
        </fieldset>
        <button className={styles.primary} disabled={!changed || saving}>{saving ? "กำลังบันทึก…" : "บันทึกกับบัญชี"}</button>
      </div>
    </div>
  </form>;
}
