"use client";

import {useEffect,useState} from "react";
import {ledgerRequest,money,signed} from "../lib/ledger-client";
import {settle} from "../lib/ledger.mjs";
import {pokerMoveText,pokerResultText} from "../lib/poker-copy";
import {mergePokerBalances} from "../lib/poker-money.mjs";
import ConfirmAction from "./confirm-action";

type Balance={name:string;cents:number};
export type PokerHand={hand:number;partial:boolean;result?:string;moves:{actor:string;move:string;street:string}[];pots?:{amount:number;refund?:string;winners?:string[]}[]};
export type PokerPayment={name:string;status:"pending"|"approved"|"credited"|"declined"|"withdrawn";chips:number;cents:number};
type Receipt={
 closedAt:number;handCount:number;paid:boolean;rate:{chips:number;cents:number};
 players:{name:string;initial:number|null;bought:number;stack:number;cents:number;cashedOut?:number}[];
 balances:Balance[];history:PokerHand[];transactions:PokerPayment[];
};
type Session={id:number;closedAt:number;handCount:number;paid:number};
const date=(time:number)=>new Intl.DateTimeFormat("th-TH",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Bangkok"}).format(time);
export const paymentLabels={pending:"รออนุมัติ",approved:"ได้รับ Chips เมื่อเริ่มมือถัดไป",credited:"เพิ่ม Chips แล้ว",declined:"ปฏิเสธ",withdrawn:"ลด Chips แล้ว"};

export function PokerHistory({history}:{history:PokerHand[]}){
 return history.length?<div className="poker-record-list">{[...history].reverse().map(hand=><details key={hand.hand}>
  <summary>มือ {hand.hand}{hand.result?` · ${pokerResultText(hand.result)}`:" · กำลังเล่น"}</summary>
  {hand.partial&&<p className="muted">มีประวัติบางส่วน</p>}
  <ol>{hand.moves.map((event,i)=><li key={i}>{event.street} · <strong>{event.actor==="Host"?"แอดมิน":event.actor}</strong> · {pokerMoveText(event.move)}</li>)}</ol>
  {hand.pots?.map((pot,i)=><p key={i}>{pot.refund?`คืน Chips ให้ ${pot.refund}`:i===0?`กองหลัก · ${pot.winners?.join(", ")}`:`กองข้าง ${i} · ${pot.winners?.join(", ")}`} · {pot.amount} Chips</p>)}
 </details>)}</div>:<p className="muted">ยังไม่มีประวัติมือที่บันทึก</p>;
}

export function CurrentPokerHistory({revision}:{revision:number}){
 const [open,setOpen]=useState(false);
 const [history,setHistory]=useState<PokerHand[]|null>(null);
 const [failed,setFailed]=useState(false);
 useEffect(()=>{
  if(!open)return;
  const controller=new AbortController();
  ledgerRequest<{history:PokerHand[]}>(undefined,"?pokerHistory=1",controller.signal)
    .then(result=>{setHistory(result.history);setFailed(false);})
    .catch(()=>{if(!controller.signal.aborted)setFailed(true);});
  return ()=>controller.abort();
 },[open,revision]);
 return <details className="panel poker-controls" lang="th" onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary lang="en">Hand History</summary>
  {failed?<p className="muted">โหลดประวัติไม่ได้ ลองเปิดใหม่</p>:history?<PokerHistory history={history}/>:<p>กำลังโหลด…</p>}
 </details>;
}

export default function PokerRecords({initialId,isHost,onArchiveDeleted}:{initialId?:number;isHost:boolean;onArchiveDeleted:(id:number)=>void}){
 const [sessions,setSessions]=useState<Session[]>([]);
 const [next,setNext]=useState<number|null>(null);
 const [receipts,setReceipts]=useState<Record<number,Receipt>>({});
 const [selected,setSelected]=useState<number[]>(initialId?[initialId]:[]);
 const [notice,setNotice]=useState("");
 const [fallback,setFallback]=useState("");
 const [loading,setLoading]=useState(false);
 const [confirmDelete,setConfirmDelete]=useState<Session|null>(null);
 const [deleting,setDeleting]=useState(false);

 async function loadPage(before?:number){
  setLoading(true);
  try{
   const page=await ledgerRequest<{sessions:Session[];next:number|null}>(undefined,`?pokerArchives=1${before?`&before=${before}`:""}`);
   setSessions(current=>before?[...current,...page.sessions]:page.sessions);
   setNext(page.next);
   setNotice("");
  }catch{setNotice("โหลดรายการเกมไม่ได้");}finally{setLoading(false);}
 }
 useEffect(()=>{void loadPage();},[]);
 useEffect(()=>{
  const ids=selected.filter(id=>!receipts[id]);
  if(!ids.length)return;
  const controller=new AbortController();
  Promise.all(ids.map(async id=>[id,await ledgerRequest<Receipt>(undefined,`?pokerArchive=${id}`,controller.signal)] as const))
   .then(rows=>{if(!controller.signal.aborted)setReceipts(current=>({...current,...Object.fromEntries(rows)}));})
   .catch(()=>{if(!controller.signal.aborted)setNotice("โหลดใบสรุปไม่ได้ ลองเลือกเกมใหม่");});
  return ()=>controller.abort();
 },[selected,receipts]);
 const ready=selected.length>0&&selected.every(id=>receipts[id]);
 const unpaid=ready?selected.filter(id=>!receipts[id].paid):[];
 const balances=unpaid.reduce<Balance[]>((total,id)=>mergePokerBalances(total,receipts[id].balances),[]);
 const transfers=ready?settle(balances.filter(row=>row.cents)).transfers:[];
 async function copy(){
  const text=["Poker · สรุปยอดโอน",...transfers.map((item:{from:string;to:string;cents:number})=>`${item.from} → ${item.to} ${money(item.cents)} THB`)].join("\n");
  try{await navigator.clipboard.writeText(text);setNotice("คัดลอกรายการโอนแล้ว");setFallback("");}
  catch{setFallback(text);setNotice("เลือกข้อความด้านล่างเพื่อคัดลอก");}
 }
 async function deleteArchive(){
  if(!confirmDelete||deleting)return;
  const {id}=confirmDelete;
  setConfirmDelete(null);
  setDeleting(true);
  try{
   await ledgerRequest({action:"poker",op:"deleteArchive",archiveId:id});
   setSelected(current=>current.filter(value=>value!==id));
   setSessions(current=>current.filter(session=>session.id!==id));
   setFallback("");
   onArchiveDeleted(id);
   setNotice("ลบใบสรุปเกมแล้ว");
  }catch(cause){setNotice(cause instanceof Error?cause.message:"ลบใบสรุปไม่ได้ ลองอีกครั้ง");}
  finally{setDeleting(false);}
 }
 return <section className="panel poker-record-panel">
  <h2>ใบสรุปเกม</h2>
  {confirmDelete&&<ConfirmAction title="ลบใบสรุปเกม?" description={`ลบใบสรุปวันที่ ${date(confirmDelete.closedAt)} และประวัติมือของเกมนี้ถาวร ยอดสะสมในหน้าสถิติยังอยู่`} label="ลบใบสรุป" danger onConfirm={()=>void deleteArchive()} onCancel={()=>setConfirmDelete(null)}/>}
  {notice&&<p role="status">{notice}</p>}
  {sessions.length===0&&!loading&&<p className="muted">ใบสรุปจะขึ้นหลังแอดมินปิดเกม</p>}
  <ol className="poker-record-list">{sessions.map(session=><li key={session.id} className="poker-record-session"><label>
   <input type="checkbox" checked={selected.includes(session.id)} onChange={event=>{
    const checked=event.target.checked;
    setFallback("");
    setNotice("");
    setSelected(current=>checked?[...current,session.id]:current.filter(id=>id!==session.id));
   }}/> {date(session.closedAt)} · {session.handCount} มือ{session.paid?" · ปิดยอดแล้ว":""}
  </label>{isHost&&<button type="button" className="danger" aria-label={`ลบใบสรุปวันที่ ${date(session.closedAt)}`} disabled={loading||deleting} onClick={()=>setConfirmDelete(session)}>ลบ</button>}</li>)}</ol>
  {next!==null&&<button className="outline" disabled={loading||deleting} onClick={()=>void loadPage(next)}>ดูเกมเก่ากว่านี้</button>}
  {selected.length>0&&!ready&&!notice&&<p>กำลังโหลดใบสรุป…</p>}
  {ready&&<>
   <h3>รายการโอนจาก {unpaid.length} เกมที่ยังไม่ปิดยอด</h3>
   {transfers.length>0?<><ul>{transfers.map((item:{from:string;to:string;cents:number})=><li key={JSON.stringify([item.from,item.to])}>{item.from} → {item.to} · {money(item.cents)} THB</li>)}</ul>
    <button className="primary" onClick={()=>void copy()}>คัดลอกรายการโอน</button></>:<p>ยอดสุทธิเป็นศูนย์ทั้งวง</p>}
   {fallback&&<textarea readOnly aria-label="รายการโอนสำหรับคัดลอก" value={fallback} onFocus={event=>event.currentTarget.select()}/>}
   {selected.map(id=>{const receipt=receipts[id];const withWithdrawals=receipt.players.some(player=>player.cashedOut);return <details key={id} className="poker-receipt" open={selected.length===1||undefined}>
    <summary>{date(receipt.closedAt)} · {receipt.handCount} มือ{receipt.paid?" · ปิดยอดแล้ว":""}</summary>
    <p>{receipt.rate.chips} Chips = {money(receipt.rate.cents)} THB</p>
    <div className="poker-receipt-scroll"><table>
     <thead><tr><th>ผู้เล่น</th><th>ทุนเริ่ม (Chips)</th><th>เติม (Chips)</th>{withWithdrawals&&<th>ลด (Chips)</th>}<th>ทุนรวม (THB)</th><th>Chips ตอนจบ</th><th>ยอดสุทธิ (THB)</th></tr></thead>
     <tbody>{receipt.players.map((player,index)=><tr key={index}><th>{player.name}</th><td>{player.initial??"—"}</td><td>{player.initial===null?"—":player.bought-player.initial}</td>{withWithdrawals&&<td>{player.cashedOut??0}</td>}<td>{money(Math.round(player.bought*receipt.rate.cents/receipt.rate.chips))}</td><td>{player.stack}</td><td>{signed(player.cents)}</td></tr>)}</tbody>
    </table></div>
    {receipt.players.some(player=>player.initial===null)&&<p className="muted">บางที่นั่งมีเฉพาะยอดทุนรวม</p>}
    {receipt.transactions.length>0&&<details><summary>ประวัติเพิ่มและลด Chips</summary><ul>{[...receipt.transactions].reverse().map((row,i)=><li key={i}>{row.name} · {row.chips} Chips · {money(row.cents)} THB · {paymentLabels[row.status]}</li>)}</ul></details>}
    <p className="muted">ประวัติ 60 มือล่าสุด</p>
    <PokerHistory history={receipt.history}/>
   </details>;})}
  </>}
 </section>;
}
