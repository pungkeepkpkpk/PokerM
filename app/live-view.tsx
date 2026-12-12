"use client";

import { useEffect, useState } from "react";
import { Activity, History, Radio, Users } from "lucide-react";
import { ApiError, ledgerRequest, signed, tone } from "../lib/ledger-client";
import type { LivePayload, Move, SavedRoundView } from "../lib/live-round";

const moveLabels = {add:"เพิ่มผู้เล่น", remove:"นำออกจากรอบ", adjust:"", reset:"ล้างยอด", set:"กรอกยอด"};
const clock = new Intl.DateTimeFormat("th-TH",{hour:"2-digit",minute:"2-digit",second:"2-digit"});

function MoveList({moves,names,saved}:{moves:Move[];names:Map<string,string>;saved:boolean}) {
  return <section className="panel">
    <div className="panel-heading"><h2><Activity aria-hidden="true"/>รายการกดล่าสุด</h2></div>
    {moves.length ? <ol className="moves-list">{[...moves].reverse().map(move=><li key={move.id}>
      <span className="move-name">{names.get(move.playerId)??"ผู้เล่น"}</span>
      <span className={`move-action ${move.kind==="adjust"?tone(move.delta??0):""}`}>{move.kind==="adjust"?`กด ${signed(move.delta??0)}`:moveLabels[move.kind]}</span>
      {move.kind!=="remove"&&<strong className={tone(move.cents??0)}>{move.cents===null?"—":`${signed(move.cents)} ฿`}</strong>}
    </li>)}</ol> : <p className="empty-state">{saved?"รอบนี้ไม่มีประวัติการกด":"รายการจะขึ้นเมื่อแอดมินกดปุ่มหรือแก้ยอด"}</p>}
  </section>;
}

export default function LiveView({onAccessLost}:{onAccessLost:()=>void}) {
  const [feed,setFeed] = useState<LivePayload|null>(null);
  const [roundId,setRoundId] = useState("");
  const [saved,setSaved] = useState<SavedRoundView|null>(null);
  const [connectionError,setConnectionError] = useState(false);
  const [roundError,setRoundError] = useState("");

  useEffect(()=>{
    let stopped=false;
    let timer:number|undefined;
    let controller:AbortController|undefined;
    async function refresh() {
      if (stopped || document.hidden || controller) return;
      controller=new AbortController();
      try {
        const current=await ledgerRequest<LivePayload>(undefined,"?live=1",controller.signal);
        if (!stopped) {setFeed(current);setConnectionError(false);}
      } catch (e) {
        if (!stopped) {
          if (e instanceof ApiError&&e.status===403) onAccessLost();
          else setConnectionError(true);
        }
      } finally {
        controller=undefined;
        if (!stopped) timer=window.setTimeout(refresh,1250);
      }
    }
    function onVisibility() {
      window.clearTimeout(timer);
      if (!document.hidden) void refresh();
    }
    void refresh();
    document.addEventListener("visibilitychange",onVisibility);
    return ()=>{stopped=true;controller?.abort();window.clearTimeout(timer);document.removeEventListener("visibilitychange",onVisibility);};
  },[onAccessLost]);

  // Refetch the selected saved round if its balances or activity are changed.
  const savedVersion=feed?.rounds.find(round=>round.id===roundId)?.revision;
  useEffect(()=>{
    if (!roundId) return;
    if (savedVersion===undefined) {
      setRoundId("");
      setSaved(null);
      setRoundError("");
      return;
    }
    const controller=new AbortController();
    ledgerRequest<SavedRoundView>(undefined,`?round=${encodeURIComponent(roundId)}`,controller.signal)
      .then(round=>{if(!controller.signal.aborted){setSaved(round);setRoundError("");}})
      .catch(e=>{if(!controller.signal.aborted){if(e instanceof ApiError&&e.status===403)onAccessLost();else setRoundError(e.message);}});
    return ()=>controller.abort();
  },[roundId,savedVersion,onAccessLost]);

  const lookingAtSaved=Boolean(roundId);
  const board=lookingAtSaved?saved:feed?.live;
  const names=new Map((feed?.players??[]).map(p=>[p.id,p.name]));
  const total=board?.entries.reduce((sum,entry)=>sum+(entry.cents??0),0)??0;
  const incomplete=board?.entries.some(entry=>entry.cents===null);
  const lastSaved=feed?.rounds.at(-1);

  return <>
    <section className="hero live-hero">
      <div><span className={`broadcast-status ${connectionError?"offline":""}`}><Radio aria-hidden="true"/>{connectionError?"กำลังเชื่อมต่อใหม่":lookingAtSaved?"ประวัติรอบ":"Live View"}</span>
        <h1>{board?`รอบที่ ${board.number}`:"ดูสด"}</h1>
        <p>{connectionError?"แสดงข้อมูลล่าสุดที่ได้รับ":lookingAtSaved?"ยอดและรายการกดของรอบที่บันทึกแล้ว":board&&"editing" in board&&board.editing?"แอดมินกำลังแก้ไขรอบนี้":board?"ยอดจะเปลี่ยนตามที่แอดมินกด":"รอแอดมินเปิดรอบ"}</p>
      </div>
      <div className="round-switch">
        <label htmlFor="live-round-choice"><History aria-hidden="true"/>เลือกรอบ</label>
        <select id="live-round-choice" value={roundId} onChange={e=>{setSaved(null);setRoundError("");setRoundId(e.target.value);}}>
          <option value="">ดูสด</option>{feed?.rounds.slice().reverse().map(round=><option key={round.id} value={round.id}>รอบ {round.number}</option>)}
        </select>
      </div>
    </section>
    {!lookingAtSaved&&<div className="live-meta">
      <span>{feed?.updatedAt?`อัปเดตล่าสุด ${clock.format(feed.updatedAt)}`:""}</span>
      {lastSaved&&<button className="text-button" onClick={()=>{setSaved(null);setRoundError("");setRoundId(lastSaved.id);}}>ดูรอบ {lastSaved.number} ที่บันทึกล่าสุด</button>}
    </div>}
    {roundError&&<p role="alert" className="notice warn">{roundError}</p>}
    {lookingAtSaved&&!board&&!roundError ? <p className="muted loading">กำลังโหลดรอบ…</p> :
      <div className="stats-grid live-grid">
        <section className="panel">
          <div className="panel-heading"><h2><Users aria-hidden="true"/>ยอดในรอบ</h2><span className="pill">{board?.entries.length??0} คน</span></div>
          {board?.entries.length ? <>
            <ul className="balance-list">{board.entries.map(entry=><li className="balance-row" key={entry.id}>
              <span className="initial" aria-hidden="true">{Array.from(names.get(entry.id)??"?")[0]?.toUpperCase()}</span>
              <span className="player-name">{names.get(entry.id)??"ผู้เล่น"}</span>
              <strong className={tone(entry.cents??0)}>{entry.cents===null?"—":`${signed(entry.cents)} ฿`}</strong>
            </li>)}</ul>
            <div className="transfer-total"><span>ยอดรวมรอบ</span><strong>{incomplete?"กรอกยอดไม่ครบ":`${signed(total)} ฿`}</strong></div>
          </> : <p className="empty-state">รอแอดมินเลือกผู้เล่น</p>}
        </section>
        <MoveList moves={board?.moves??[]} names={names} saved={lookingAtSaved}/>
      </div>}
  </>;
}
