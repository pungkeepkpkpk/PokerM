"use client";
import {useCallback,useEffect,useRef,useState,type CSSProperties} from "react";
import {amountToCents} from "../lib/ledger.mjs";
import {money,signed,tone} from "../lib/ledger-client";
import {chipAdjustmentCents,pokerName} from "../lib/poker-money.mjs";
import {loadPokerSounds,playPokerSound,type PokerSoundBuffers} from "../lib/poker-sounds";
import PokerInvites,{SeatScan,pokerLink} from "./poker-invites";

import {CurrentPokerHistory,paymentLabels,type PokerPayment} from "./poker-records";
import CopyLinkButton from "./copy-link-button";
import ConfirmAction from "./confirm-action";
import PokerHandGuide from "./poker-hand-guide";
import {PokerChipStacks,PokerSeatTokens,pokerSeatPosition} from "./poker-table-visuals";
import {pokerErrorText,pokerMoveText,pokerResultText} from "../lib/poker-copy";

type Audit={tableChips:number;startingChips:number|null;lateEntryChips:number|null;withdrawnChips:number;queuedAdjustments:number;topUps:PokerPayment[];topUpsPartial:boolean;difference:number;requests:PokerPayment[];transactions:PokerPayment[]};
type Rate={chips:number;cents:number;minCents:number};
type Rebuy={status:"pending"|"approved"|"declined"|"credited"; chips:number; cents:number};
type MoveKind="raise"|"bet"|"fold"|"check"|"call"|"all-in"|"skip";
type TableEffect={id:number;kind:MoveKind;name:string;label:string;hand?:number;chips?:number};
type ChipFlight={id:number;x:number;y:number;dx:number;dy:number;count:number};
type Seat={name:string;stack:number;bet:number;total:number;netCents?:number;nextStack?:number;withdrawalFloor?:number|null;chipAdjustment?:number;chipAdjustmentRejected?:number;code?:string;joined:boolean;fold:boolean;in:boolean;lastMove?:string;lastAction?:MoveKind;sittingOut?:boolean;rebuy?:Rebuy};
type PokerState={
 admin:boolean; audit?:Audit; archiveId?:number; dealerDue?:number; recovery?:{token:string;expires:number}; canUndoResult?:boolean; replayBlinds?:boolean; revision:number; you:number; street:string; seatCode?:string;
 removedSeats?:{name:string;stack:number;seatIndex?:number;balanceOrder?:number}[];
 actions:null|{due:number;min:number;max:number;raise:boolean;bet:boolean};
 pots?:{amount:number;eligible:number[];refund:number|null}[];
 game:null|{paused?:boolean;rate?:Rate;initialStack?:number;sharedSeating?:boolean;effects?:TableEffect[];seats:Seat[];turn:number|null;phase:string;scanning?:boolean;hand:number;button:number;small?:number;big?:number;sb:number;bb:number;last?:string;result?:string};
};
const pokerDefaults={sb:1,bb:2,stack:100,rateChips:100,rateCents:10000,minCents:5000};
const effectSpacing=430;
const isMoneyMove=(kind:MoveKind)=>kind==="raise"||kind==="bet"||kind==="all-in";


function RateFields(){
 return <div className="poker-fields">
  <label>จำนวน Chips<input name="rateChips" type="number" min="1" max="1000000" defaultValue={pokerDefaults.rateChips} required/></label>
  <label>ราคา (THB)<input name="rateBaht" type="number" min="0.01" max="1000000" step="0.01" inputMode="decimal" defaultValue={pokerDefaults.rateCents/100} required/></label>
 </div>;
}
function readRate(form:FormData){
 return {rateChips:Number(form.get("rateChips")),rateCents:amountToCents(String(form.get("rateBaht"))),minCents:pokerDefaults.minCents};
}
export default function Poker({roomLink,invite,recovery,autoJoin,dismissInvite,settings,dealer,onArchive,onTable,onSettings}:{roomLink:string;invite:string;recovery:string;autoJoin:boolean;dismissInvite:()=>void;settings:boolean;dealer:boolean;onArchive:(id:number)=>void;onTable:()=>void;onSettings:()=>void}){
 const [view,setView]=useState<PokerState|null>(null);
 const [code,setCode]=useState(""),[entry,setEntry]=useState(""),[error,setError]=useState(""),[offline,setOffline]=useState(false);
 const [busy,setBusy]=useState(false),[amount,setAmount]=useState(""),[winners,setWinners]=useState<string[][]>([]);
 const [names,setNames]=useState(["","","",""]),[editing,setEditing]=useState(false);
 const [chipAmount,setChipAmount]=useState("");
 const [chipDirection,setChipDirection]=useState<"add"|"remove">("add");
 const lock=useRef(false);
 const attemptedSeat=useRef("");
 const [recoveryInvite,setRecoveryInvite]=useState<{url:string;name:string}|null>(null);
 const [closing,setClosing]=useState(false);
 const [allIn,setAllIn]=useState<{move:"match"|"raise";total?:number;chips:number}|null>(null);
 useEffect(()=>{if(!settings)setRecoveryInvite(null);},[settings]);

 const sound=useRef<{context:AudioContext;output:GainNode;buffers?:PokerSoundBuffers}|null>(null);
 const [soundOn,setSoundOn]=useState(true);
 const [soundError,setSoundError]=useState(false);
 const [soundLoading,setSoundLoading]=useState(false);
 const soundPending=useRef(false);
 useEffect(()=>()=>{void sound.current?.context.close().catch(()=>{});sound.current=null;},[]);
 const enableSound=useCallback(async()=>{
  if(soundPending.current)return;
  soundPending.current=true;
  setSoundLoading(true);
  try{
   if(!sound.current){
    const context=new AudioContext();
    const output=context.createGain();
    output.connect(context.destination);
    sound.current={context,output};
   }
   const audio=sound.current;
   await audio.context.resume();
   audio.buffers??=await loadPokerSounds(audio.context);
   if(sound.current!==audio)return;
   audio.output.gain.value=.68;
   setSoundOn(true);
   setSoundError(false);
  }catch{
   setSoundError(true);
  }finally{
   soundPending.current=false;
   setSoundLoading(false);
  }
 },[]);
 useEffect(()=>{
  if(settings||dealer||!soundOn)return;
  const unlock=(event?:Event)=>{
   if(event?.target instanceof Element&&event.target.closest(".poker-sound-toggle"))return;
   const audio=sound.current;
   if(audio?.context.state!=="running"||!audio.buffers)void enableSound();
  };
  if(navigator.userActivation?.isActive)unlock();
  window.addEventListener("click",unlock,true);
  window.addEventListener("keydown",unlock,true);
  return ()=>{
   window.removeEventListener("click",unlock,true);
   window.removeEventListener("keydown",unlock,true);
  };
 },[settings,dealer,soundOn,enableSound]);
 function toggleSound(){
  if(soundOn&&sound.current?.buffers){
   sound.current.output.gain.value=0;
   setSoundOn(false);
  }else{
   void enableSound();
  }
 }
 const seenEffect=useRef<number|null>(null);
 const feltRef=useRef<HTMLDivElement>(null);
 const [effects,setEffects]=useState<TableEffect[]>([]);
 const [chipFlights,setChipFlights]=useState<ChipFlight[]>([]);
 const [addSeat,setAddSeat]=useState(false);
 useEffect(()=>{
  try{setCode(localStorage.getItem("poker-seat")??sessionStorage.getItem("poker-seat")??"");}
  catch{}
 },[]);
 useEffect(()=>{
  let stop=false,timer:number;
  const poll=async()=>{
   try{
    const res=await fetch("/api/ledger?poker=1",{headers:{"x-poker-seat":code},cache:"no-store"});
    if(!res.ok)throw Error();
    const payload:PokerState=await res.json();
    if(!stop){setView(previous=>previous&&previous.revision>payload.revision?previous:payload);setOffline(false);}
   }catch{if(!stop)setOffline(true);}
   finally{if(!stop)timer=window.setTimeout(poll,1000);}
  };
  void poll();return ()=>{stop=true;clearTimeout(timer);};
 },[code]);
 async function send(op:string,args:Record<string,unknown>={}){
  if(!view||lock.current)return;
  lock.current=true;setBusy(true);setError("");
  try{
   const request=(revision:number)=>fetch("/api/ledger",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"poker",op,code,revision,...args})});
   let res=await request(view.revision);
   // Multiple phones can claim different seats at once; retry against the latest revision.
   for(let attempt=0;(op==="join"||op==="recoverSeat")&&res.status===409&&attempt<8;attempt++){
    await new Promise(resolve=>window.setTimeout(resolve,40+Math.random()*110));
    const current=await fetch("/api/ledger?poker=1",{headers:{"x-poker-seat":code},cache:"no-store"});
    if(!current.ok)break;
    const latest:PokerState=await current.json();
    res=await request(latest.revision);
   }
   const body=await res.json() as PokerState & {message?:string};
   if(!res.ok)throw Error(body.message);
   setView(previous=>previous&&previous.revision>body.revision?previous:body);setAmount("");setRaiseOpen(false);if((op==="join"||op==="recoverSeat")&&body.seatCode){seatCode(body.seatCode);setEntry("");if(invite||recovery)dismissInvite();}if(op==="start"||op==="settle"||op==="undoResult"||op==="cancelHand")setWinners([]);
   if((op==="makeRecovery"||op==="restoreSeat")&&body.recovery&&roomLink){
    const url=pokerLink(pokerLink(roomLink,"poker","1"),"recover",body.recovery.token);
    setRecoveryInvite({url,name:String(args.name)});
   }
   if(op==="closeTable"&&body.archiveId){
    seatCode("");
    onArchive(body.archiveId);
   }
   if(op==="addSeat")setAddSeat(false);
   if(op==="adjustChips")setChipAmount("");
   if(op==="setup"){setEditing(false);setAddSeat(false);onTable();}
   if(op==="clear"){
    setEditing(false);
    setAddSeat(false);
    setNames(["","","",""]);
    setWinners([]);
    seatCode("");
   }
  }catch(e){setError(pokerErrorText(e instanceof Error?e.message:""));}finally{lock.current=false;setBusy(false);}
 }
 const g=view?.game, act=view?.actions;
 useEffect(()=>{
  if(!view)return;
  const events=g?.effects??[];
  const last=events.at(-1)?.id??0;
  const previous=seenEffect.current;
  seenEffect.current=last;
  if(previous===null||last<previous){setEffects([]);setChipFlights([]);return;}
  if(last>previous){
   const fresh=events.filter(event=>event.id>previous);
   const banners=fresh.filter(event=>event.kind!=="call");
   if(banners.length)setEffects(banners);
   const felt=feltRef.current;
   const center=felt?.querySelector(".poker-center");
   if(felt&&center&&!window.matchMedia("(prefers-reduced-motion: reduce)").matches){
    const destination=(center.querySelector(".poker-value-stacks")??center).getBoundingClientRect();
    const seats=[...felt.querySelectorAll<HTMLElement>("[data-seat-name]")];
    const flights=fresh.flatMap(event=>{
     if(!event.chips||event.hand!==g?.hand)return [];
     const seat=seats.find(cell=>cell.dataset.seatName===event.name);
     if(!seat)return [];
     const source=(seat.querySelector(".poker-value-stacks")??seat).getBoundingClientRect();
     const x=source.left+source.width/2,y=source.top+source.height/2;
     return [{id:event.id,x,y,dx:destination.left+destination.width/2-x,dy:destination.top+destination.height/2-y,count:Math.min(5,event.chips)}];
    });
    if(flights.length)setChipFlights(current=>[...current,...flights].slice(-8));
   }
   if(!settings&&!dealer&&soundOn&&sound.current?.buffers){
    const {context,output,buffers}=sound.current;
    banners.forEach((event,index)=>{
     if(event.kind==="fold"||isMoneyMove(event.kind)){
      playPokerSound(context,output,event.kind==="fold"?buffers.fold:buffers.cash,index*effectSpacing/1000);
     }
    });
   }
  }
 },[view,g?.effects,g?.hand,settings,dealer,soundOn]);
 useEffect(()=>{
  if(settings||dealer||!autoJoin||!invite||!g||offline||attemptedSeat.current===invite)return;
  attemptedSeat.current=invite;
  if(code===invite&&view&&view.you>=0){dismissInvite();return;}
  void send("join",{code:invite});
 },[settings,dealer,autoJoin,invite,g?.hand,Boolean(g),offline]);
 useEffect(()=>{
  if(!recovery||!view||offline||settings||dealer||attemptedSeat.current===recovery)return;
  attemptedSeat.current=recovery;
  void send("recoverSeat",{token:recovery});
 },[recovery,Boolean(view),offline,settings,dealer]);
 const showSetup=Boolean(!dealer&&view?.admin&&(!g||(settings&&editing)));
 const seats=showSetup?names.map((name,i)=>({name:name||"ที่นั่ง "+(i+1)})):g?.seats??[];
 const player=dealer?undefined:g?.seats[view?.you??-1];
 const rate=g?.rate;
 const inHand=g?.phase==="playing"||g?.phase==="showdown";
 const pendingRebuy=player?.rebuy?.status==="pending"||player?.rebuy?.status==="approved";
 const chipChange=Number(chipAmount)*(chipDirection==="remove"?-1:1);
 const changeCents=rate&&chipChange?chipAdjustmentCents(rate,chipChange):null;
 const queuedChange=player?.chipAdjustment??0;
 const queuedCents=rate?chipAdjustmentCents(rate,queuedChange)??0:0;
 const withdrawalFloor=player?.withdrawalFloor;
 const changeFits=Boolean(player&&(queuedChange+chipChange>=0||(withdrawalFloor!=null&&player.stack+queuedChange+chipChange>=withdrawalFloor)));
 const changeInLimit=rate&&chipAdjustmentCents(rate,queuedChange+chipChange)!==null;
 const sittingOut=g?.seats.filter(seat=>seat.sittingOut)??[];
 const availableSeats=g?.seats.filter(seat=>!seat.joined)??[];
 const current=g?.turn==null?undefined:g.seats[g.turn];
 const joinUrl=roomLink?pokerLink(roomLink,"poker","1"):"";
 const dealerUrl=roomLink?pokerLink(roomLink,"dealer","1"):"";
 const activeTurn=!settings&&!dealer&&act&&!offline;
 const deal:Record<string,string>={"Pre-flop":"แจกไพ่คนละ 2 ใบ","Flop":"เปิดไพ่กลาง 3 ใบ","Turn":"เปิดไพ่กลางใบที่ 4","River":"เปิดไพ่กลางใบที่ 5"};
 const instruction=g?.paused?"พักเกม":g?.phase==="playing"?deal[view?.street??""]
  :g?.phase==="showdown"?(view?.street==="River"?"เปิดไพ่ในมือ":"เปิดไพ่กลางที่เหลือ แล้วเปิดไพ่ในมือ")
  :g?.phase==="finished"?pokerResultText(g.result??"จบมือ")
  :g?.scanning?"สแกน QR แล้วเลือกชื่อ":"รอเริ่มมือ";
 const [raiseOpen,setRaiseOpen]=useState(false);
 useEffect(()=>{setRaiseOpen(false);setAmount("");setAllIn(null);},[g?.hand,g?.turn,view?.street,settings,dealer]);
 const pot=g&&g.phase!=="finished"?g.seats.reduce((n,s)=>n+s.total,0):0;
 const livePots=view?.pots?.filter(p=>p.refund===null)??[];
 const subtitle=g?.phase==="playing"?view?.street:g?.phase==="showdown"?"Showdown":g?.phase==="finished"?(view?.replayBlinds?"ยกเลิกมือแล้ว":"จบมือ"):"รอเริ่มมือ";
 function stepAmount(step:number){
  if(!act)return;
  setAmount(value=>String(Math.max(act.min,Math.min(act.max,(Number(value)||act.min)+step))));
 }
 function play(move:"match"|"raise",total?:number){
  if(!act||!player)return;
  const chips=move==="match"?act.due:(total??0)-player.bet;
  if(chips===player.stack){
   setAllIn({move,total,chips});
   return;
  }
  void send("act",move==="raise"?{move,amount:total}:{move});
 }
 function seatCode(value:string){
  try{
   if(value)localStorage.setItem("poker-seat",value);else localStorage.removeItem("poker-seat");
  }catch{}
  try{
   if(value)sessionStorage.setItem("poker-seat",value);else sessionStorage.removeItem("poker-seat");
  }catch{}
  setCode(value);
 }
 return <div className="poker-workspace" data-your-turn={activeTurn?"true":undefined} lang="th">
  {!settings&&!dealer&&allIn&&act&&player?.stack===allIn.chips&&(allIn.move==="match"?act.due===allIn.chips:act.raise&&act.max===allIn.total)&&
   <ConfirmAction title={allIn.move==="match"?`Call ${allIn.chips} Chips?`:`All-in ${allIn.chips} Chips?`}
    description="รายการนี้จะใช้ Chips ที่คุณเหลือทั้งหมด" label={allIn.move==="match"?"ยืนยัน Call":"ยืนยัน All-in"} danger={false}
    onCancel={()=>setAllIn(null)} onConfirm={()=>{
     setAllIn(null);
     if(!offline)void send("act",allIn.move==="match"?{move:"match"}:{move:"raise",amount:allIn.total});
    }}/>}
  {!dealer&&closing&&<ConfirmAction title="ปิดเกม Poker?" description="ระบบจะบันทึกใบสรุปเกมและประวัติมือ ยอดได้เสียที่ค้างจะรวมอยู่ในสถิติ Poker" label="ปิดเกมและดูใบสรุป" danger onConfirm={()=>{setClosing(false);void send("closeTable");}} onCancel={()=>setClosing(false)}/>}
  {activeTurn&&<div className="poker-neon" aria-hidden="true"/>}
  <section className="hero">
   <div><h1>{dealer?"Dealer View":settings?"ตั้งค่าโต๊ะ":"Poker"}</h1></div>
   {!settings&&!dealer&&<div className="poker-hero-actions">
    <PokerHandGuide/>
    <button type="button" className="poker-sound-toggle" role="switch" aria-checked={soundOn} aria-busy={soundLoading} disabled={soundLoading} onClick={toggleSound}>
     <span lang="en">Sound</span><span className="poker-switch-track" aria-hidden="true"/>
    </button>
   </div>}
  </section>
  {!settings&&g?.paused&&<p className="notice warn" role="status" lang="th">พักเกมอยู่ · รอแอดมินกดเล่นต่อ</p>}
  {!settings&&!dealer&&soundError&&<p className="notice warn" role="status" lang="th">เปิดเสียงไม่ได้ ลองแตะ Sound อีกครั้ง</p>}
  {(settings||!player||showSetup)&&(error||offline)&&<p className="notice warn" role="status">{error||(view?"กำลังเชื่อมต่อใหม่…":"กำลังลองโหลดโต๊ะอีกครั้ง…")}</p>}
  {!view&&!offline&&<p className="muted">กำลังเปิดโต๊ะ…</p>}
  {g&&g.seats.length===0&&!showSetup&&<p className="panel">ยังไม่มีผู้เล่น</p>}
  {!g&&view&&(dealer||!view.admin)&&<p className="panel">รอแอดมินตั้งโต๊ะ</p>}
  {seats.length>0&&(!settings||showSetup)&&<section className="panel poker-table" aria-label="ผังที่นั่ง">
   <div className="panel-heading"><h2>{showSetup?"ผังที่นั่ง":`มือ ${g?.hand} · ${subtitle}`}</h2>{g&&!showSetup&&<span className="pill">SB {g.sb} / BB {g.bb}</span>}</div>
   {current&&!g?.paused&&!showSetup&&<div className={`poker-turn-banner${activeTurn?" poker-turn-yours":""}`} role="status">
    <strong>{!dealer&&act?"ถึงตาคุณ":`ตา ${current.name}`}</strong>
    {(dealer||act)&&<span>{(dealer?view?.dealerDue:act?.due)?`Call ${dealer?view?.dealerDue:act?.due} Chips`:"Check ได้"}</span>}
   </div>}
   <div ref={feltRef} className={seats.length===2?"poker-felt poker-heads-up":"poker-felt"}>
    <div className="poker-center" role="status">
     <div className="poker-felt-suits" aria-hidden="true">♠ ♥ ♣ ♦</div>
     <strong>{showSetup?"ที่นั่ง 1 อยู่ด้านบน":instruction}</strong>
     {!showSetup&&g?.phase!=="finished"&&<>
      <span className="poker-pot-label">Pot {pot} Chips</span>
      <PokerChipStacks amount={pot}/>
     </>}
    </div>
    <ol className="poker-seats" role="list">{seats.map((seat,i)=>{
    const s=g?.seats[i];
    const action=s&&(s.sittingOut&&(!inHand||!s.in)?"skip":s.fold?"fold":s.lastAction??(inHand&&s.in&&s.stack===0?"all-in":undefined));
    const lastMove=s?.lastMove||(s?.fold?"Fold":"");
    return <li key={i} style={pokerSeatPosition(seats.length,i)} className={!showSetup&&g?.turn===i?"poker-turn":""} data-seat-name={!showSetup?seat.name:undefined} data-move={!showSetup?action:undefined} data-sitting-out={!showSetup&&s?.sittingOut?true:undefined} aria-current={!showSetup&&g?.turn===i?"true":undefined}>
     <div className="poker-seat-content">
      <div className="poker-seat-info">
       <strong>{i+1}. {seat.name}{!showSetup&&!dealer&&i===view?.you?" (คุณ)":""}</strong>
       {!showSetup&&s&&<>
        {!s.joined&&<small>รอเข้าโต๊ะ</small>}
        {g?.turn===i&&<small>ถึงตา</small>}
        {s.sittingOut&&<small>{inHand&&s.in?"พักมือถัดไป":"Sit Out"}</small>}
       </>}
      </div>
      {!showSetup&&s&&<PokerSeatTokens dealer={g?.button===i} smallBlind={g?.small===i} bigBlind={g?.big===i} allIn={action==="all-in"}/>}
      {!showSetup&&s&&<div className="poker-seat-footer">
       <div className="poker-seat-stack">
        <PokerChipStacks amount={s.stack}/>
        <div className="poker-seat-balances"><strong className="poker-seat-balance">{s.stack} Chips</strong>
         {s.netCents!==undefined&&<span className={`poker-seat-money ${tone(s.netCents)}`}>{signed(s.netCents)} THB</span>}
        </div>
       </div>
       {lastMove&&<span className="poker-seat-move">{pokerMoveText(lastMove)}</span>}
      </div>}
     </div>
    </li>;
   })}</ol></div>
   {!showSetup&&inHand&&livePots.length>1&&<p className="poker-last">{livePots.map((p,i)=><span key={i}>{i===0?"กองหลัก":` · กองข้าง ${i}`} {p.amount} Chips</span>)}</p>}
   {!showSetup&&g?.last&&<p className="poker-last"><strong>ล่าสุด</strong> · {pokerMoveText(g.last)}</p>}
   {dealer&&g?.phase==="showdown"&&!g.paused&&<p className="poker-last">รอแอดมินเลือกผู้ชนะของแต่ละกอง</p>}
   {!dealer&&view?.admin&&inHand&&!showSetup&&<button className="outline poker-cancel-hand" disabled={busy||offline} onClick={()=>void send(g?.paused?"resume":"pause")} lang="th">{g?.paused?"เล่นต่อ":"พักเกม"}</button>}
   {!dealer&&view?.admin&&inHand&&!showSetup&&<button className="danger poker-cancel-hand" disabled={busy||offline} onClick={()=>{
    if(window.confirm("ยกเลิกทั้งมือและคืน Chips ที่ลงไปทั้งหมด? มือถัดไปจะใช้คนลง SB/BB เดิมถ้ายังอยู่ที่โต๊ะ"))void send("cancelHand");
   }} lang="th">ยกเลิกมือ</button>}
  </section>}
  {!settings&&!showSetup&&chipFlights.map(({id,x,y,dx,dy,count})=><div className="poker-chip-flight" key={id} aria-hidden="true"
   style={{left:x,top:y,"--flight-x":`${dx}px`,"--flight-y":`${dy}px`} as CSSProperties}
   onAnimationEnd={event=>{if(event.target===event.currentTarget.lastElementChild)setChipFlights(current=>current.filter(flight=>flight.id!==id));}}>
   {Array.from({length:count},(_,index)=><span key={index} style={{animationDelay:`${index*38}ms`}}/>)}
  </div>)}
  {!settings&&!showSetup&&effects.map((effect,i)=>{
   const moneyMove=isMoneyMove(effect.kind);
   const cards=effect.kind==="fold"||effect.kind==="skip";
   return <div key={effect.id} className={`poker-effect poker-effect-${effect.kind}${cards?" poker-effect-cards":""}${moneyMove?" poker-effect-money":""}`} aria-hidden="true" style={{"--effect-delay":`${i*effectSpacing}ms`} as CSSProperties}>
    <strong><small>{effect.name}</small>{effect.label}</strong>
    {Array.from({length:moneyMove?24:12},(_,index)=>{
     const side=index%2?-1:1;
     const spread=moneyMove?side*(10+(index*13)%39):(index/11-.5)*96;
     return <span key={index} className={moneyMove?(index%3===0?"poker-coin":"poker-banknote"):undefined} style={{
      "--burst-x":`${spread}vw`,"--burst-y":`${-(30+(index*17)%58)}dvh`,
      "--burst-spin":`${side*(70+index*19)}deg`,"--money-delay":`${(index%6)*36}ms`
     } as CSSProperties}>{moneyMove?"฿":cards?"♠♥♣♦"[index%4]:""}</span>;
    })}
   </div>;
  })}
  {!dealer&&<>
  {showSetup&&<section className="panel poker-controls">
   <form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void send("setup",{names,sb:Number(f.get("sb")),bb:Number(f.get("bb")),stack:Number(f.get("stack")),...readRate(f)});}}>
   <h2>จัดที่นั่ง</h2><div className="poker-fields">{names.map((n,i)=><label key={i}>ที่นั่ง {i+1}<input required maxLength={30} value={n} onChange={e=>setNames(names.map((v,j)=>i===j?e.target.value:v))}/></label>)}</div>
   <div className="poker-fields"><button type="button" className="outline" disabled={names.length>=9} onClick={()=>setNames([...names,""])}>เพิ่มที่นั่ง</button><button type="button" className="outline" disabled={names.length<=2} onClick={()=>setNames(names.slice(0,-1))}>ลบที่นั่งสุดท้าย</button></div>
   <div className="poker-fields">{[["sb","SB",pokerDefaults.sb],["bb","BB",pokerDefaults.bb],["stack","Chips เริ่มต้น",pokerDefaults.stack]].map(([k,l,n])=><label key={k}>{l}<input name={String(k)} type="number" min={1} defaultValue={n} required/></label>)}</div>
   <RateFields/>
   <button className="primary" disabled={busy} lang="th">บันทึกการตั้งค่า</button>{g&&<button type="button" className="outline" onClick={()=>setEditing(false)} lang="th">ยกเลิก</button>}</form>
  </section>}
  {!settings&&view?.admin&&g&&!showSetup&&<section className="panel poker-controls">
   {g.sharedSeating&&joinUrl&&<div className="poker-link-row poker-join-link">
    <details open={g.phase==="ready"||undefined}><summary>QR เข้าโต๊ะ</summary><SeatScan seats={g.seats} url={joinUrl}/></details>
    <CopyLinkButton url={joinUrl} label="คัดลอกลิงก์เข้าโต๊ะ"/>
   </div>}
   <div className="poker-fields">
    {["ready","finished"].includes(g.phase)&&<button className="primary poker-start-hand" disabled={busy||offline||g.seats.filter(s=>s.joined&&(s.nextStack??s.stack)>0&&!s.sittingOut).length<2} onClick={()=>void send("start")}>{view.replayBlinds?"เริ่มใหม่ · Blind เดิม":g.hand?"เริ่มมือใหม่":"เริ่มมือแรก"}</button>}
    {!g.sharedSeating&&<button className="primary" disabled={busy||offline} onClick={()=>void send("openSeating")}>เปิดให้เข้าที่นั่ง</button>}
    {view.canUndoResult&&<button className="outline" disabled={busy||offline} onClick={()=>{
     if(window.confirm("ย้อนผลมือนี้และกลับไปเลือกผู้ชนะใหม่?"))void send("undoResult");
    }} lang="th">ย้อนผลมือ</button>}
    <button className="outline" disabled={busy||offline||g.seats.length>=9} aria-expanded={addSeat} onClick={()=>setAddSeat(!addSeat)}>เพิ่มผู้เล่น</button>
    <button className="outline" onClick={onSettings} lang="th">ตั้งค่าโต๊ะ</button>
   </div>
   {g.phase==="finished"&&g.rate&&<button type="button" className="outline" disabled={busy||offline||!view.audit||view.audit.difference!==0||view.audit.requests.length>0||Boolean(view.audit.queuedAdjustments)} onClick={()=>setClosing(true)} lang="th">ปิดเกมและดูใบสรุป</button>}
   {dealerUrl&&<div className="poker-share-actions poker-link-row">
    <a className="outline" href={dealerUrl} target="_blank" rel="noopener noreferrer">เปิด Dealer View</a>
   </div>}
   {g.phase==="finished"&&g.seats.length>0&&<details className="poker-remove-player" lang="th">
    <summary>เอาผู้เล่นออก</summary>
    <ul className="poker-sitting-out">{g.seats.map(seat=><li key={seat.code}>
     <span>{seat.name} · {seat.stack} Chips</span>
     <button className="danger" disabled={busy||offline} onClick={()=>{
      const undoWarning=view.canUndoResult?" หลังเอาออกแล้วจะย้อนผลมือนี้ไม่ได้":"";
      if(window.confirm(`เอา ${seat.name} ออกจากโต๊ะ? คืนเข้าโต๊ะพร้อม Chips เดิมได้จากเมนูตั้งค่า${undoWarning}`))void send("removeSeat",{seatCode:seat.code});
     }}>เอาออก</button>
    </li>)}</ul>
   </details>}
   {sittingOut.length>0&&<ul className="poker-sitting-out">
    {sittingOut.map(seat=><li key={seat.name}><span>{seat.name} · พักเล่น</span><button className="outline" disabled={busy||offline} onClick={()=>void send("resumeSeat",{name:seat.name})} lang="th">ให้กลับเข้าเล่น</button></li>)}
   </ul>}
   {addSeat&&g.seats.length<9&&<form className="poker-add-seat" onSubmit={e=>{
    e.preventDefault();
    const form=new FormData(e.currentTarget);
    void send("addSeat",{name:String(form.get("name")),afterCode:String(form.get("after")),stack:g.rate?Number(form.get("stack")):undefined});
   }}>
    <label>ชื่อผู้เล่น<input name="name" required maxLength={30}/></label>
    {g.seats.length>0&&<label>แทรกที่นั่งระหว่าง<select name="after" required defaultValue="">
     <option value="" disabled>เลือกตำแหน่ง</option>
     {g.seats.map((seat,i)=><option key={seat.code} value={seat.code}>{seat.name} → {g.seats[(i+1)%g.seats.length].name}</option>)}
    </select></label>}
    {g.rate&&<label>Chips เริ่มต้น<input name="stack" type="number" min={g.bb} max={1000000} defaultValue={g.initialStack} required/></label>}
    {inHand&&<p className="muted">ผู้เล่นใหม่เข้าโต๊ะได้เลย และเริ่มเล่นมือถัดไป</p>}
    <button className="primary" disabled={busy||offline}>เพิ่มผู้เล่น</button>
   </form>}
  </section>}
  {!settings&&g&&!showSetup&&view&&<CurrentPokerHistory revision={view.revision}/>}
  {settings&&view?.admin&&g&&!showSetup&&<>
   <section className="panel poker-controls">
    <h2>โต๊ะและที่นั่ง</h2>
    <p className="muted">{g.seats.length} ที่นั่ง · SB {g.sb} / BB {g.bb}</p>
    <div className="poker-settings-actions">
     <button className="outline" disabled={inHand||busy||offline} onClick={()=>{setNames(g.seats.length>=2?g.seats.map(s=>s.name):[g.seats[0]?.name??"",""]);setEditing(true);}}>ตั้งโต๊ะใหม่</button>
     <button type="button" className="danger" disabled={busy||offline} onClick={()=>{
      if(window.confirm("ล้างโต๊ะ Poker? ระบบจะจบมือปัจจุบัน และล้างที่นั่ง Chips และลิงก์ที่นั่ง ยอดจากมือที่จบแล้วจะยังอยู่ในสถิติ"))void send("clear");
     }} lang="th">ล้างโต๊ะ Poker</button>
    </div>
    {inHand&&<p className="muted">ตั้งโต๊ะใหม่ได้เมื่อจบมือ</p>}
   </section>
   {g.seats.length>=2&&<section className="panel poker-controls">
    <h2>ย้ายหรือสลับที่นั่ง</h2>
    {inHand?<p className="muted">เลือกที่นั่งใหม่ได้หลังจบมือ</p>:<form onSubmit={e=>{
     e.preventDefault();
     const data=new FormData(e.currentTarget);
     void send("reorderSeats",{seatCode:data.get("player"),targetCode:data.get("destination"),mode:data.get("mode")??"swap"});
    }}>
     <div className="poker-fields">
      <label>ผู้เล่น<select name="player" defaultValue="" required disabled={busy||offline}>
       <option value="" disabled>เลือกผู้เล่น</option>
       {g.seats.map((seat,i)=><option key={seat.code} value={seat.code}>{i+1}. {seat.name}</option>)}
      </select></label>
      <label>ที่นั่งปลายทาง<select name="destination" defaultValue="" required disabled={busy||offline}>
       <option value="" disabled>เลือกที่นั่ง</option>
       {g.seats.map((seat,i)=><option key={seat.code} value={seat.code}>{i+1}. {seat.name}</option>)}
      </select></label>
     </div>
     {g.seats.length>2&&<label>วิธีจัดที่นั่ง<select name="mode" defaultValue="swap" disabled={busy||offline}>
      <option value="swap">สลับเฉพาะสองคน</option>
      <option value="move">ย้ายแล้วเลื่อนที่นั่งคนระหว่างทาง</option>
     </select></label>}
     <div className="poker-fields">
      <button className="primary" disabled={busy||offline}>บันทึกตำแหน่ง</button>
     </div>
    </form>}
   </section>}
   {!!view.removedSeats?.length&&<section className="panel poker-controls">
    <h2>ผู้เล่นที่ออกจากโต๊ะ</h2>
    <ul className="poker-sitting-out">{view.removedSeats.map((seat,index)=>{
     const disabled=g.phase!=="finished"||busy||offline||g.seats.length>=9||g.seats.some(active=>pokerName(active.name)===pokerName(seat.name));
     const defaultIndex=Math.min(seat.seatIndex??g.seats.length,g.seats.length);
     return <li key={seat.balanceOrder??index}><form className="poker-restore-seat" onSubmit={e=>{
      e.preventDefault();
      const position=new FormData(e.currentTarget).get("position");
      void send("restoreSeat",{departedIndex:index,name:seat.name,afterCode:position==="first"?null:position});
     }}>
      <strong>{seat.name} · {seat.stack} Chips</strong>
      <div className="poker-fields">
       <label>ตำแหน่งของ {seat.name}
        <select name="position" disabled={disabled} defaultValue={g.seats[defaultIndex-1]?.code??"first"}>
         <option value="first">ที่นั่ง 1{g.seats.length>0?` · ก่อน ${g.seats[0].name}`:""}</option>
         {g.seats.map((active,i)=><option key={active.code} value={active.code}>ที่นั่ง {i+2} · หลัง {active.name}</option>)}
        </select>
       </label>
       <button className="outline" disabled={disabled}>คืนเข้าโต๊ะ</button>
      </div>
     </form></li>;
    })}</ul>
    {inHand&&<p className="muted">คืนผู้เล่นเข้าโต๊ะได้หลังจบมือ</p>}
   </section>}
   {roomLink&&g.seats.length>0&&<section className="panel poker-controls">
    <h2>จัดการผู้เล่น</h2>
    <PokerInvites seats={g.seats} roomLink={roomLink} disabled={busy||offline} recoveryInvite={recoveryInvite} onHideRecovery={()=>setRecoveryInvite(null)} onRecover={seat=>void send("makeRecovery",{seatCode:seat.code,name:seat.name})}/>
   </section>}
   <section className="panel poker-controls">
    <h2>Buy-in rate</h2>
    {rate?<p>{rate.chips} Chips = {money(rate.cents)} THB</p>:<form onSubmit={e=>{e.preventDefault();void send("configureRate",readRate(new FormData(e.currentTarget)));}}>
     <RateFields/><button className="primary" disabled={busy||offline}>บันทึกอัตรา Chips</button>
    </form>}
   </section>
  </>}
  {!settings&&view?.admin&&g&&!showSetup&&<section className="panel poker-controls">
   <h2>Buy-ins</h2>
   {view.audit&&<div className="poker-audit" lang="th">
    <dl className="poker-chip-breakdown">
     <div><dt>Chips ในโต๊ะตอนนี้</dt><dd>{view.audit.tableChips} Chips</dd></div>
     <div><dt>Chips เริ่มต้น</dt><dd>{view.audit.startingChips==null?"—":`${view.audit.startingChips} Chips`}</dd></div>
     {Boolean(view.audit.lateEntryChips)&&<div><dt>Chips ของผู้เล่นที่เข้าทีหลัง</dt><dd>{view.audit.lateEntryChips} Chips</dd></div>}
     {Boolean(view.audit.withdrawnChips)&&<div><dt>Chips ที่ลดออกจากโต๊ะ</dt><dd>{view.audit.withdrawnChips} Chips</dd></div>}
    </dl>
    {view.audit.startingChips==null&&<p className="muted">{g.hand?"โต๊ะนี้ไม่มีบันทึกยอด Chips เริ่มต้นของมือแรก":"ระบบจะบันทึกยอด Chips เริ่มต้นเมื่อเริ่มมือแรก"}</p>}
    <h3>เติม Chips เพิ่ม</h3>
    {view.audit.topUps?.length>0?<ul className="poker-topup-list">{view.audit.topUps.map((row,i)=><li key={i}>
     <span>{row.name}{row.status==="approved"&&<small> · ได้รับ Chips เมื่อเริ่มมือถัดไป</small>}</span>
     <strong>{row.chips} Chips · {money(row.cents)} THB</strong>
    </li>)}</ul>:<p className="muted">ยังไม่มีรายการเติม Chips ที่บันทึกว่าอนุมัติแล้ว</p>}
    {view.audit.topUpsPartial&&<p className="muted">ประวัติเติม Chips ของโต๊ะนี้มีบางส่วน</p>}
    <p className={view.audit.difference?"notice warn":"muted"}>{view.audit.difference?`ยอด Chips ต่าง ${view.audit.difference} Chips · กรุณาตรวจยอดก่อนปิดเกม`:"ยอด Chips ครบ"}</p>
    {view.audit.requests.length>0&&<p className="muted">มีคำขอเติม Chips ค้าง {view.audit.requests.length} รายการ กรุณาจัดการก่อนปิดเกม</p>}
    {Boolean(view.audit.queuedAdjustments)&&<p className="muted">มีรายการเพิ่มหรือลด Chips รอมือถัดไป {view.audit.queuedAdjustments} คน</p>}
    {view.audit.transactions.length>0&&<details><summary>ประวัติเพิ่มและลด Chips</summary>
     <ul>{[...view.audit.transactions].reverse().map((row,i)=><li key={i}>{row.name} · {money(row.cents)} THB · {paymentLabels[row.status]}</li>)}</ul>
    </details>}
   </div>}
   {rate?<p>{rate.chips} Chips = {money(rate.cents)} THB</p>:<button className="outline" onClick={onSettings}>ตั้งอัตรา Chips</button>}
   {g.seats.map((seat,index)=>(seat.rebuy?.status==="pending"||seat.rebuy?.status==="approved")&&<div className="poker-buyin-request" key={index}>
    <strong>{seat.name} · {money(seat.rebuy.cents)} THB · {seat.rebuy.chips} Chips</strong>
    <div className="poker-fields">
     {seat.rebuy.status==="pending"&&<button className="primary" disabled={busy||offline} onClick={()=>void send("approveRebuy",{seat:index})}>อนุมัติ</button>}
     <button className="outline" disabled={busy||offline} onClick={()=>void send("declineRebuy",{seat:index})}>{seat.rebuy.status==="approved"?"ยกเลิกการอนุมัติ":"ปฏิเสธ"}</button>
    </div>
   </div>)}
   {g.seats.some(s=>s.rebuy?.status==="approved")&&<p className="muted">Chips ที่อนุมัติจะเข้าตอนเริ่มมือถัดไป</p>}
  </section>}
  {!settings&&player&&!showSetup&&<button type="button" className="poker-sit-out-toggle"
   disabled={busy||offline} onClick={()=>void send(player.sittingOut?"resumeSeat":"sitOut")}>
   {player.sittingOut?"กลับเข้าเล่นมือถัดไป":"Sit Out"}
  </button>}
  {!settings&&player&&rate&&!showSetup&&<section className="panel poker-controls">
   <h2>เพิ่มหรือลด Chips</h2>
   {player.rebuy&&<p role="status">{player.rebuy.status==="pending"?"รอแอดมินอนุมัติ":player.rebuy.status==="approved"?"อนุมัติแล้ว · ได้รับ Chips เมื่อเริ่มมือถัดไป":player.rebuy.status==="declined"?"แอดมินปฏิเสธคำขอ":`${player.rebuy.chips} Chips เข้ายอดแล้ว`}</p>}
   {player.chipAdjustmentRejected&&<p className="notice warn" role="status">รายการถอนถูกยกเลิก เพราะยอดหลังถอนจะต่ำกว่าทุนเริ่มต้น</p>}
   {Boolean(queuedChange)&&<div className="poker-fields">
    <p role="status">มือถัดไป · {queuedChange>0?"+":""}{queuedChange} Chips ({signed(queuedCents)} THB)</p>
    <button type="button" className="outline" disabled={busy||offline} onClick={()=>void send("adjustChips",{chips:0})}>ยกเลิกรายการที่รอ</button>
   </div>}
   {!pendingRebuy&&<form onSubmit={e=>{e.preventDefault();if(changeCents!==null&&changeFits&&changeInLimit)void send("adjustChips",{chips:chipChange});}}>
    <div className="poker-fields">
     <label>รายการ<select value={chipDirection} onChange={e=>setChipDirection(e.target.value==="remove"?"remove":"add")}>
      <option value="add">เพิ่ม Chips</option><option value="remove">ถอน Chips</option>
     </select></label>
     <label>จำนวน Chips<input type="number" min="1" max="1000000" step="1" inputMode="numeric" value={chipAmount} onChange={e=>setChipAmount(e.target.value)} required/></label>
    </div>
    {chipDirection==="remove"&&<p className="muted">{withdrawalFloor==null?"โต๊ะนี้ไม่มีข้อมูลทุนเริ่มต้น":`หลังถอนต้องเหลืออย่างน้อย ${withdrawalFloor} Chips`}</p>}
    <p className="poker-chip-timing">{chipAmount&&changeCents===null?"เลือกจำนวนที่แปลงเป็นสตางค์เต็มและอยู่ในวงเงิน":chipAmount&&!changeFits?"ยอดหลังถอนต่ำกว่าทุนเริ่มต้น":chipAmount&&!changeInLimit?"ยอดรวมที่ตั้งไว้เกินวงเงิน":"มีผลเมื่อเริ่มมือถัดไป"}</p>
    <button className="primary" disabled={busy||offline||changeCents===null||!changeFits||!changeInLimit}>บันทึก{chipDirection==="remove"?"ยอดถอน":"ยอดเพิ่ม"}</button>
   </form>}
  </section>}
  {!settings&&view?.admin&&g?.phase==="showdown"&&<section className="panel poker-controls"><h2>เลือกผู้ชนะ</h2>{view.pots?.map((p,i)=>p.refund===null&&<fieldset key={`${g.hand}-${i}`}><legend>{i===0?"กองหลัก":`กองข้าง ${i}`} · {p.amount} Chips</legend>{p.eligible.map(j=><label key={j}><input type="checkbox" checked={winners[i]?.includes(g.seats[j].name)??false} onChange={e=>{const checked=e.target.checked,name=g.seats[j].name;setWinners(prev=>{const next=[...prev];next[i]=checked?[...(next[i]??[]),name]:(next[i]??[]).filter(n=>n!==name);return next;});}}/>{g.seats[j].name}</label>)}</fieldset>)}<button className="primary" disabled={busy||offline||g.paused} onClick={()=>void send("settle",{winnerNames:winners})}>จ่าย Chips ให้ผู้ชนะ</button></section>}
  {!settings&&g&&!showSetup&&<section className={`panel poker-controls poker-player-controls${player?" poker-dock":""}`}>
   {recovery?<div className="invite-confirm" lang="th">
    <h2>คืนที่นั่ง Poker</h2>
    <button type="button" className="primary" disabled={busy||offline} onClick={()=>void send("recoverSeat",{token:recovery})}>ลองคืนที่นั่งอีกครั้ง</button>
    <button type="button" className="outline" disabled={busy} onClick={dismissInvite}>กลับโต๊ะ</button>
   </div>:invite?<div className="invite-confirm">
    <h2>ยืนยันที่นั่ง</h2>
    <div className="poker-fields"><button className="primary" disabled={busy||offline} onClick={()=>void send("join",{code:invite})}>{busy?"กำลังเข้าที่นั่ง…":"เข้าที่นั่ง"}</button><button className="outline" onClick={dismissInvite} disabled={busy}>เลือกชื่อ</button></div>
   </div>:(view?.you??-1)<0?(g.sharedSeating
    ?availableSeats.length>0?<form onSubmit={e=>{e.preventDefault();void send("join",{name:entry});}}>
     <label>เลือกที่นั่ง<select value={entry} onChange={e=>setEntry(e.target.value)} required>
      <option value="" disabled>เลือกชื่อของคุณ</option>
      {availableSeats.map(seat=><option key={seat.name} value={seat.name}>{seat.name}</option>)}
     </select></label>
     <button className="primary" disabled={busy||offline||!availableSeats.some(seat=>seat.name===entry)}>เข้าที่นั่ง</button>
    </form>:<p role="status">ไม่มีที่นั่งว่าง ขอเพิ่มที่นั่งหรือขอ QR คืนที่นั่งจากแอดมิน</p>
    :<p role="status">รอแอดมินเปิดให้เข้าที่นั่ง</p>):player&&<>
    {(error||offline)&&<p className="poker-dock-error" role="status">{error||"กำลังเชื่อมต่อใหม่…"}</p>}
    <div className="poker-control-heading">
     <strong>{g.paused?"พักเกม":act?"ถึงตาคุณ":current?`ตา ${current.name}`:subtitle}</strong>
     <span>{player.name} · {player.stack} Chips</span>
    </div>
    {act?<div aria-busy={busy}>
     <div className="poker-action-buttons">
      <button className="poker-fold" disabled={busy||offline} onClick={()=>void send("act",{move:"fold"})}>Fold</button>
      <button className="primary" disabled={busy||offline} onClick={()=>play("match")}>{act.due?`Call ${act.due}`:"Check"}</button>
      {act.raise&&<button className="poker-raise-button" aria-expanded={raiseOpen} disabled={busy||offline} onClick={()=>{setAmount(String(act.min));setRaiseOpen(!raiseOpen);}}>{act.bet?"Bet":"Raise"}</button>}
     </div>
     {act.raise&&raiseOpen&&<form className="poker-raise" onSubmit={e=>{e.preventDefault();play("raise",Number(amount));}}>
      <label htmlFor="poker-bet">ยอดเดิมพันรวมในรอบนี้</label>
      <div className="poker-stepper">
       <button type="button" className="outline" aria-label="ลด 1 Chips" disabled={Number(amount)<=act.min} onClick={()=>stepAmount(-1)}>−</button>
       <input id="poker-bet" type="number" inputMode="numeric" min={act.min} max={act.max} value={amount} onChange={e=>setAmount(e.target.value)} required/>
       <button type="button" className="outline" aria-label="เพิ่ม 1 Chips" disabled={Number(amount)>=act.max} onClick={()=>stepAmount(1)}>+</button>
      </div>
      <div className="poker-action-buttons">
       <button type="button" className="outline" onClick={()=>setAmount(String(act.min))}>ขั้นต่ำ</button>
       <button type="button" className="outline" onClick={()=>setAmount(String(act.max))}>All-in</button>
       <button className="poker-raise-button" disabled={busy||offline}>{Number(amount)===act.max?"ยืนยัน All-in":act.bet?"ยืนยัน Bet":"Raise"}</button>
      </div>
     </form>}
    </div>:<p className="muted">{g.paused?"รอแอดมินกดเล่นต่อ":g.phase==="showdown"?"รอแอดมินเลือกผู้ชนะ":g.phase==="playing"?(!player.in?"เริ่มเล่นได้ในมือถัดไป":player.fold?"คุณ Fold แล้ว":!player.stack?"คุณ All-in แล้ว":"รอถึงตาคุณ"):g.phase==="ready"?"รอผู้เล่นเข้าที่นั่ง":"รอเริ่มมือถัดไป"}</p>}
    {g.phase!=="playing"&&!player.sittingOut&&<button className="text-button" onClick={()=>seatCode("")}>ออกจากที่นั่ง</button>}
   </>}
  </section>}
  </>}
 </div>;
}
