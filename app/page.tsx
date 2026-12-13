"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ChartNoAxesColumnIncreasing, Check, CircleAlert, Construction, History, LayoutGrid, Link2, LoaderCircle, LogIn, LogOut, Plus, Radio, ReceiptText, RotateCcw, Settings2, Trash2, Spade, Users, Wallet, X } from "lucide-react";
import { adjustAmount, amountToCents, nextRoundNumber, settle } from "../lib/ledger.mjs";
import { ApiError, ledgerRequest, money, signed, tone } from "../lib/ledger-client";
import { MAX_MOVES, type Move } from "../lib/live-round";
import { pokerName } from "../lib/poker-money.mjs";
import CopyLinkButton from "./copy-link-button";
import PokerRecords from "./poker-records";
import Poker from "./poker";
import LiveView from "./live-view";
import ConfirmAction from "./confirm-action";
import BottomNavigation from "./bottom-navigation";

type Player = {id:string; name:string};
type Round = {id:string; number:number; entries:{id:string; cents:number}[]};
type Stats = {
  people:(Player & {cents:number; count:number})[];
  transfers:{from:string; to:string; cents:number}[];
  checks:{number:number; cents:number}[];
  difference:number;
  minimal:boolean;
};
type Ledger = {players:Player[]; rounds:Round[]; step:number; nextRoundNumber?:number};
type AppData = {
  configured:boolean; mode:"guest"|"admin"|"viewer"; revision?:number; viewKey?:string; username?:string;
  data?:Ledger; stats?:Stats;
};
type Draft = {id?:string; draftId?:string; dirty:boolean; moves:Move[]; entries:{id:string; amount:string}[]};
type ConfirmIntent = {kind:"clearRound"} | {kind:"deleteRound"; round:Round} | {kind:"resetData"};
type PokerTab = "dealer"|"poker"|"pokerStats"|"pokerSettings";
type Tab = PokerTab|"round"|"stats"|"settings"|"live";
const isPokerTab = (tab:string|null):tab is PokerTab => tab==="poker"||tab==="dealer"||tab==="pokerStats"||tab==="pokerSettings";
type SaveStatus = {kind:"saving"} | {kind:"saved"; round:Round; edited:boolean} | {kind:"error"; message:string; stale:boolean};

const empty:Draft = {dirty:false,moves:[],entries:[]};
const request = (parameters?:Record<string,unknown>) => ledgerRequest<AppData>(parameters);
const pages = [
  {id:"round",label:"จดรายรอบ",Icon:LayoutGrid},
  {id:"stats",label:"สถิติ",Icon:ChartNoAxesColumnIncreasing},
  {id:"settings",label:"ตั้งค่า",Icon:Settings2},
] as const;

function nextDraft(rounds:Round[]):Draft {
  return {draftId:crypto.randomUUID(),dirty:false,moves:[],entries:(rounds.at(-1)?.entries??[]).map(e=>({id:e.id,amount:"0"}))};
}

function PlayerMark({name}:{name:string}) {
  return <span className="initial" aria-hidden="true">{Array.from(name)[0]?.toUpperCase()}</span>;
}

type PokerTotals = {balances:{name:string;cents:number}[];revision:number};

function Statistics({stats:universal,game,isHost,onPokerCleared}:{stats:Stats;game:"universal"|"poker";isHost:boolean;onPokerCleared:()=>void}) {
  const [combined,setCombined]=useState(false);
  const isPoker=game==="poker";
  const includePoker=game==="poker"||combined;
  const currencyUnit=includePoker?"THB":"บาท";
  const currencySymbol=includePoker?"THB":"฿";
  const includeUniversal=game==="universal"||combined;

  const [poker,setPoker]=useState<PokerTotals|null>(null);
  const [confirmRevision,setConfirmRevision]=useState<number|null>(null);
  const [clearing,setClearing]=useState(false);
  const [clearStatus,setClearStatus]=useState<{ok:boolean;message:string}|null>(null);
  const [pokerError,setPokerError]=useState(false);
  useEffect(()=>{
    if(!includePoker)return;
    let active=true;
    let timer:number;
    async function refresh(){
      try {
        const result=await ledgerRequest<PokerTotals>(undefined,"?pokerStats=1");
        if(active){setPoker(current=>!current||result.revision>=current.revision?result:current);setPokerError(false);}
      } catch {
        if(active)setPokerError(true);
      } finally {
        if(active)timer=window.setTimeout(refresh,5000);
      }
    }
    void refresh();
    return ()=>{active=false;window.clearTimeout(timer);};
  },[includePoker]);
  async function clearPoker(){
    if(confirmRevision===null||clearing)return;
    const revision=confirmRevision;
    setConfirmRevision(null);
    setClearing(true);
    setClearStatus(null);
    try{
      const result=await ledgerRequest<PokerTotals>({action:"poker",op:"clearBalances",revision});
      setPoker(current=>!current||result.revision>=current.revision?result:current);
      setPokerError(false);
      setClearStatus({ok:true,message:"ล้างยอดเงิน Poker แล้ว"});
      onPokerCleared();
    }catch(error){
      setClearStatus({ok:false,message:error instanceof ApiError&&error.status===409?"ยอด Poker เพิ่งเปลี่ยน รอให้สถิติอัปเดตแล้วลองใหม่":"ล้างยอด Poker ไม่สำเร็จ ลองอีกครั้ง"});
    }finally{
      setClearing(false);
    }
  }
  const pokerRows=includePoker?(poker?.balances??[]):[];
  const universalRows=includeUniversal?universal.people:[];
  const pokerByName=new Map(pokerRows.map(row=>[pokerName(row.name),row]));
  const allNames=new Set(universalRows.map(p=>pokerName(p.name)));
  const matchedPoker=new Set<string>();
  const people=universalRows.map(p=>{
    const name=pokerName(p.name);
    const row=matchedPoker.has(name)?undefined:pokerByName.get(name);
    if(row)matchedPoker.add(name);
    return {...p,cents:p.cents+(row?.cents??0),universalCents:p.cents,pokerCents:row?.cents};
  });
  for(const row of pokerRows){
    const name=pokerName(row.name);
    if(!allNames.has(name))people.push({id:"poker:"+name,name:row.name,cents:row.cents,count:0,universalCents:0,pokerCents:row.cents});
  }
  people.sort((a,b)=>b.cents-a.cents||a.name.localeCompare(b.name));
  const difference=people.reduce((sum,p)=>sum+p.cents,0);
  const stats={...universal,people,difference,...(difference?{transfers:[],minimal:false}:settle(people.filter(p=>p.cents)))};

  const played = stats.people.filter(p=>p.count||p.pokerCents!==undefined).length;
  const waitingForPoker=includePoker&&(poker===null||pokerError);
  const total = stats.transfers.reduce((sum,item)=>sum+item.cents,0);
  return <div>
    {confirmRevision!==null&&<ConfirmAction title="ล้างยอดเงิน Poker?" description="ยอดได้เสียและรายการโอน Poker ถึงมือล่าสุดที่จบแล้วจะถูกล้าง ยอดจากมือที่ยังเล่นอยู่จะนับต่อเมื่อจบมือ" label="ล้างยอดเงิน" danger onConfirm={()=>void clearPoker()} onCancel={()=>setConfirmRevision(null)}/>}
    {clearStatus&&<p className={`notice ${clearStatus.ok?"success":"warn"}`} role="status">{clearStatus.message}</p>}
    <div className="stats-scope">
      <button className="outline" aria-pressed={combined} onClick={()=>setCombined(value=>!value)}>
        {combined?"กลับไปดูเฉพาะเกมนี้":"ดูยอดรวมสองเกม"}
      </button>
    </div>
    <section className="hero stats-hero">
      <div><h1>{combined?"สรุปยอดสองเกม":isPoker?"สถิติ Poker":"สถิติ Universal Game"}</h1><p>{combined?"Universal Game + Poker":isPoker?"ยอดสุทธิจากมือที่จบแล้ว":"ยอดสุทธิจากรอบที่บันทึก"}</p></div>
      <dl className="hero-metrics">
        {includeUniversal&&<div><dt>รอบ Universal Game</dt><dd>{stats.checks.length}</dd></div>}
        <div><dt>ผู้เล่นที่ลงยอด</dt><dd>{played}</dd></div>
        <div><dt>ยอดรวมในวง</dt><dd>{signed(stats.difference)} <small>{currencySymbol}</small></dd></div>
      </dl>
    </section>
    {waitingForPoker?<p className="muted" role="status">{pokerError?"กำลังเชื่อมต่อเพื่ออัปเดตยอด Poker":"กำลังโหลดยอด Poker…"}</p>:null}
    <div className="stats-grid">
      <section className="panel settlement">
        <div className="panel-heading"><h2><ReceiptText aria-hidden="true"/>รายการโอน</h2>{stats.transfers.length>0&&<span className="pill">{stats.transfers.length} รายการ</span>}</div>
        {waitingForPoker ? <p className="muted">รออัปเดตยอด Poker ก่อนสรุปรายการโอน</p> : stats.difference!==0 ? <p className="notice warn">ยอดรวมต่างจาก 0 อยู่ {money(stats.difference)} {currencyUnit} รอแอดมินตรวจยอดก่อนสรุปรายการโอน</p>
          : stats.transfers.length ? <>
              <ul className="transfer-list">{stats.transfers.map(t=><li className="transfer" key={JSON.stringify([t.from,t.to])}>
                <span><b>{t.from}</b><span className="transfer-verb"> โอนให้ </span><b>{t.to}</b></span>
                <strong>{money(t.cents)} <small>{currencySymbol}</small></strong>
              </li>)}</ul>
              <div className="transfer-total"><span>ยอดโอนรวม</span><strong>{money(total)} {currencySymbol}</strong></div>
              {!stats.minimal&&<p className="muted footnote">คำนวณแบบลดจำนวนรายการโอนสำหรับวงใหญ่</p>}
            </> : <div className="empty-state"><Wallet aria-hidden="true"/><p>{played?"ยอดสุทธิทุกคนเป็น 0 ไม่มีรายการต้องโอน":"รายการโอนจะแสดงหลังบันทึกรอบที่มียอดได้เสีย"}</p></div>}
        {isHost&&isPoker&&!combined&&<div className="stats-scope poker-settlement-actions">
          <button className="danger" disabled={!poker||pokerError||clearing||!poker.balances.some(row=>row.cents!==0)} onClick={()=>setConfirmRevision(poker?.revision??null)}><Trash2 aria-hidden="true"/>{clearing?"กำลังล้างยอด…":"จ่ายแล้ว · ล้างยอดเงิน"}</button>
        </div>}
      </section>
      <section className="panel summary-panel">
        <div className="panel-heading"><h2><Users aria-hidden="true"/>ยอดสุทธิรายคน</h2><span className="muted">{currencyUnit}</span></div>
        <ul className="balance-list">
          {stats.people.map(p=><li key={p.id} className="balance-row">
            <PlayerMark name={p.name}/><span className="player-name">{p.name}{combined&&p.pokerCents!==undefined&&<small className="poker-stats-breakdown">Poker {signed(p.pokerCents)} · Universal {signed(p.universalCents)}</small>}</span><strong className={tone(p.cents)}>{signed(p.cents)}</strong>
          </li>)}
        </ul>
      </section>
    </div>

  </div>;
}

function SaveDock({status, total, hint, canSave, disabled, editing, onSave, onEdit, onRefresh}:{
  status:SaveStatus|null; total:number; hint:string; canSave:boolean; disabled:boolean; editing:boolean;
  onSave:()=>void; onEdit:(round?:Round)=>void; onRefresh:()=>void;
}) {
  const saved = status?.kind==="saved" ? status : null;
  const saving = status?.kind==="saving";
  const failure = status?.kind==="error" ? status : null;
  return <div className="dock" aria-label="บันทึกยอดรายรอบ">
    <div className="dock-inner">
      <div role="status" aria-live="polite" aria-atomic="true">
        {saved&&<div className="receipt">
          <span className="receipt-icon"><Check aria-hidden="true"/></span>
          <div><strong>บันทึกรอบ {saved.round.number} สำเร็จ</strong><span>{saved.edited?"อัปเดตยอดแล้ว":"พร้อมจดรอบถัดไป"}</span></div>
          <button type="button" className="text-button" onClick={()=>onEdit(saved.edited?undefined:saved.round)}>{saved.edited?"ไปรอบใหม่":"ดูรอบที่บันทึก"}</button>
        </div>}
        {saving&&<span className="sr-only">กำลังบันทึกยอด</span>}
      </div>
      {failure&&<div className="save-error">
        <p role="alert"><CircleAlert aria-hidden="true"/> <span>{failure.message}</span></p>
        {failure.stale&&<button className="text-button" onClick={onRefresh}>โหลดข้อมูลล่าสุด</button>}
      </div>}
      <div className="save-actions">
        <div className="save-amount">
          <div><span>ยอดรวมรอบ</span><strong className={total===0?"neutral":tone(total)}>{signed(total)} ฿</strong></div>
          <p>{hint}</p>
        </div>
        <button className="primary save-button" disabled={!canSave||disabled||saving} onClick={onSave}>
          {saving?<LoaderCircle className="spin" aria-hidden="true"/>:<Check aria-hidden="true"/>}
          {saving?"กำลังบันทึก…":editing?"บันทึกการแก้ไข":"บันทึกรอบ"}
        </button>
      </div>
    </div>
  </div>;
}

export default function LedgerPage() {
  const [state,setState]=useState<AppData|null>(null);
  const [tab,setTab]=useState<Tab>("stats");
  const [draft,setDraft]=useState<Draft>(empty);
  const [setupKey,setSetupKey]=useState("");
  const [seatInvite,setSeatInvite]=useState("");
  const [scanEntry,setScanEntry]=useState(false);
  const [pokerEntry,setPokerEntry]=useState(false);
  const [universalEntry,setUniversalEntry]=useState(false);
  useEffect(()=>{setUniversalEntry(new URLSearchParams(window.location.search).get("game")==="universal");},[]);
  const [pokerPageEntry,setPokerPageEntry]=useState<PokerTab|null>(null);
  const [recoveryEntry,setRecoveryEntry]=useState("");
  const [archiveId,setArchiveId]=useState<number>();
  const [archiveReload,setArchiveReload]=useState(0);

  const autoViewer=useRef("");
  const [sharedKey,setSharedKey]=useState("");
  const [choosingRole,setChoosingRole]=useState(false);
  const [loginOpen,setLoginOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [confirm,setConfirm]=useState<ConfirmIntent|null>(null);
  const [error,setError]=useState("");
  const [info,setInfo]=useState("");
  const [stepDraft,setStepDraft]=useState("");
  const [rotationPending,setRotationPending]=useState(false);
  const [saveStatus,setSaveStatus]=useState<SaveStatus|null>(null);
  const saveLock = useRef(false);
  const livePending = useRef<Record<string,unknown>|null>(null);
  const liveLock = useRef(false);
  const onViewerAccessLost = useCallback(()=>{
    setState({configured:true,mode:"guest"});
    setTab("stats");
    setError("เปิดจากลิงก์ดูยอดอีกครั้งเพื่อดู Live View");
  },[]);

  function receive(current:AppData, initialize=false) {
    setState(current);
    if (current.data&&initialize) {
      let saved: Draft | null = null;
      try {
        const local = JSON.parse(sessionStorage.getItem("pokerm-ledger-draft") ?? "null");
        if (local?.owner === current.username && local.draft?.dirty &&
          (!local.draft.id || current.data.rounds.some(round => round.id === local.draft.id)) &&
          !current.data.rounds.some(round => round.id === local.draft.draftId && round.id !== local.draft.id)) saved = local.draft;
      } catch {}
      setDraft(saved ?? nextDraft(current.data.rounds));
      setStepDraft(String(current.data.step/100));
      setTab("round");
    }
  }

  useEffect(()=>{
    let active=true;
    function readEntryLink() {
      const params=new URLSearchParams(window.location.hash.slice(1));
      const setup=params.get("setup")??"";
      const viewer=params.get("view")??"";
      const seat=params.get("seat")??"";
      const validSeat=viewer&&/^[a-f0-9]{12}$/.test(seat)?seat:"";
      setSeatInvite(validSeat);
      const recovery=params.get("recover")??"";
      const page=params.get("page");
      const dealer=Boolean(viewer&&params.get("dealer")==="1");
      const validRecovery=Boolean(viewer&&/^[a-f0-9]{24}$/.test(recovery));
      const destination=isPokerTab(page)?page:dealer?"dealer":null;
      setRecoveryEntry(viewer&&/^[a-f0-9]{24}$/.test(recovery)?recovery:"");
      setPokerPageEntry(destination);
      setPokerEntry(Boolean(destination||(viewer&&(params.get("poker")==="1"||validRecovery))));
      setScanEntry(Boolean(validSeat&&params.get("scan")==="1"));
      setSetupKey(setup);
      if (viewer) {
        setSharedKey(viewer);
        setChoosingRole(true);
        setLoginOpen(false);
        setError("");
      }
      return viewer;
    }
    const viewer=readEntryLink();
    window.addEventListener("hashchange",readEntryLink);
    request().then(current=>{if(active)receive(current,!viewer);}).catch(e=>{if(active)setError(e.message);});
    return ()=>{active=false;window.removeEventListener("hashchange",readEntryLink);};
  },[]);

  useEffect(()=>{
    if (state?.mode!=="viewer"||choosingRole) return;
    const refresh=()=>{if (!document.hidden) request().then(s=>receive(s)).catch(()=>{});};
    const interval=window.setInterval(refresh,15_000);
    document.addEventListener("visibilitychange",refresh);
    return ()=>{window.clearInterval(interval);document.removeEventListener("visibilitychange",refresh);};
  },[state?.mode,choosingRole]);

  const sortedPlayers=useMemo(()=>[...(state?.data?.players??[])].sort((a,b)=>a.name.localeCompare(b.name,"en")),[state?.data?.players]);
  useEffect(() => {
    if (state?.mode !== "admin" || !state.username) return;
    try {
      if (draft.dirty) sessionStorage.setItem("pokerm-ledger-draft", JSON.stringify({ owner: state.username, draft }));
      else if (draft.draftId || draft.id) sessionStorage.removeItem("pokerm-ledger-draft");
    } catch {}
  }, [draft, state?.mode, state?.username]);

  const [roomSignedIn,setRoomSignedIn]=useState(false);
  useEffect(()=>{
    const controller = new AbortController();
    async function readAccount() {
      try {
        const res = await fetch("/api/rooms?owned=1", {cache:"no-store", signal:controller.signal});
        const account = res.ok ? await res.json() as {signedIn?: boolean} : null;
        if (!controller.signal.aborted) setRoomSignedIn(Boolean(account?.signedIn));
      } catch {}
    }
    void readAccount();
    window.addEventListener("pageshow", readAccount);
    window.addEventListener("focus", readAccount);
    return () => {
      controller.abort();
      window.removeEventListener("pageshow", readAccount);
      window.removeEventListener("focus", readAccount);
    };
  },[]);

  const draftValues=draft.entries.map(e=>amountToCents(e.amount));
  const roundTotal=draftValues.reduce<number>((sum,v)=>sum+(v??0),0);
  const incomplete=draftValues.some(value=>value===null);
  const validRound=draft.entries.length>=2&&!incomplete&&roundTotal===0;
  const roundHint=draft.entries.length<2?"เลือกอย่างน้อย 2 คน":incomplete?"กรอกยอดให้ครบ":roundTotal!==0?"ยอดต้องรวมได้ 0 บาท":draft.dirty?"ยอดลงตัว พร้อมบันทึก":"แตะปุ่มหรือแก้ยอดเพื่อเริ่ม";
  const data=state?.data;
  const editing=data?.rounds.find(r=>r.id===draft.id);
  const roundNumber=editing?.number??nextRoundNumber(data);
  const confirmDetails = confirm?.kind==="resetData"
    ? {title:"ล้างข้อมูลทั้งหมด?",description:"ยอดทุกรอบ ประวัติการกด และรอบที่กำลังจดจะถูกล้าง แล้วเริ่มใหม่ที่รอบ 1 รายชื่อผู้เล่นและการตั้งค่าจะอยู่ครบ",label:"ล้างข้อมูลทั้งหมด",danger:true}
    : confirm?.kind==="deleteRound"
      ? {title:`ลบรอบ ${confirm.round.number}?`,description:"รอบนี้และประวัติการกดจะถูกลบถาวร ระบบจะคำนวณยอดสุทธิและรายการโอนใหม่",label:`ลบรอบ ${confirm.round.number}`,danger:true}
      : {title:`ล้างยอดรอบ ${roundNumber}?`,description:editing?"ยอดทุกคนในฟอร์มจะเป็น 0 บาท กดบันทึกการแก้ไขเพื่ออัปเดตยอดของรอบนี้":"ยอดทุกคนในรอบนี้จะเป็น 0 บาท รายชื่อผู้เล่นในรอบจะอยู่ครบ",label:"ล้างยอดเป็น 0",danger:false};
  const setupActive=Boolean(setupKey&&!state?.configured);
  const home=state?.mode==="guest"||choosingRole;
  const roundTab=!home&&state?.mode==="admin"&&data&&tab==="round";
  const saving=saveStatus?.kind==="saving";
  const availablePlayers=sortedPlayers.filter(p=>!draft.entries.some(e=>e.id===p.id));

  useEffect(()=>{
    if (!roundTab || saving || (!draft.id&&!draft.draftId)) return;
    livePending.current = {action:"publishLive",revision:state?.revision,id:draft.id,draftId:draft.draftId,
      entries:draft.entries,moves:draft.moves};
    if (liveLock.current) return;
    liveLock.current = true;
    void (async ()=>{
      try {
        while (livePending.current) {
          const snapshot=livePending.current;
          livePending.current=null;
          try {await ledgerRequest<{ok:boolean}>(snapshot);}
          catch { // Live delivery is independent of the confirmed round save.
          }
        }
      } finally {liveLock.current=false;}
    })();
  },[roundTab,draft,saving,state?.revision]);

  async function perform(action:Record<string,unknown>, success?:string) {
    setError("");setInfo("");setBusy(true);
    try {
      const result=await request({revision:state?.revision,...action});
      if (action.action==="logout") {
        receive(await request());setTab("stats");setDraft(empty);setSaveStatus(null);
        try { sessionStorage.removeItem("pokerm-ledger-draft"); } catch {}
        setChoosingRole(true);setLoginOpen(false);
      } else {
        receive(result,action.action==="setup"||action.action==="login");
      }
      if (action.action==="setup") setSetupKey("");
      if (action.action==="setup"||action.action==="login"||action.action==="viewer") {
        setChoosingRole(false);setLoginOpen(false);
        if (result.viewKey) rememberSharedLink(result.viewKey);
      }
      if (action.action==="viewer") {
        const destination=pokerPageEntry==="pokerSettings"?"poker":pokerPageEntry;
        navigateTab(destination??(seatInvite||pokerEntry?"poker":"stats"));
        setSaveStatus(null);
      }
      if (action.action==="rotateViewer") {
        setRotationPending(false);
        if (result.viewKey) rememberSharedLink(result.viewKey);
      }
      if (result.data&&(action.action==="deleteRound"||action.action==="resetData")) {
        setDraft(nextDraft(result.data.rounds));
        setSaveStatus(null);
        setTab("round");
      }
      if (success) setInfo(success);
      return true;
    } catch (e) {setError(e instanceof Error?e.message:"ดำเนินการไม่สำเร็จ");return false;}
    finally {setBusy(false);}
  }

  async function refresh() {
    try {
      setError("");receive(await request());setInfo("โหลดข้อมูลล่าสุดแล้ว");
      setSaveStatus(current=>current?.kind==="error"?null:current);
    } catch (e) {setError(e instanceof Error?e.message:"โหลดข้อมูลไม่ได้");}
  }

  useEffect(()=>{
    if(!state||!(pokerEntry||(scanEntry&&seatInvite)))return;
    const id=JSON.stringify([sharedKey,pokerPageEntry,recoveryEntry,seatInvite]);
    if(autoViewer.current===id)return;
    if(pokerEntry&&(state.mode==="admin"||(!sharedKey&&state.mode==="viewer"))){
      autoViewer.current=id;
      setChoosingRole(false);
      setTab(state.mode==="viewer"&&pokerPageEntry==="pokerSettings"?"poker":pokerPageEntry??"poker");
    }else if(choosingRole&&sharedKey){
      autoViewer.current=id;
      void perform({action:"viewer",key:sharedKey});
    }
  },[state?.mode,choosingRole,scanEntry,pokerEntry,pokerPageEntry,recoveryEntry,seatInvite,sharedKey]);

  function navigateTab(next:Tab) {
    setTab(next);
    const url=new URL(window.location.href);
    const fragment=new URLSearchParams(url.hash.slice(1));
    fragment.delete("dealer");
    fragment.delete("poker");
    if(isPokerTab(next))fragment.set("page",next);
    else fragment.delete("page");
    url.hash=fragment.toString();
    if(url.href!==window.location.href)window.history.replaceState(null,"",url);
  }

  function dismissSeatInvite() {
    setSeatInvite("");
    const url=new URL(window.location.href);
    const fragment=new URLSearchParams(url.hash.slice(1));
    fragment.delete("seat");
    fragment.delete("scan");
    fragment.delete("recover");
    setRecoveryEntry("");
    setScanEntry(false);
    url.hash=fragment.toString();
    window.history.replaceState(null,"",url);
  }

  function rememberSharedLink(key:string) {
    setScanEntry(false);
    setPokerEntry(false);
    setPokerPageEntry(null);
    setRecoveryEntry("");
    setSeatInvite("");
    setSharedKey(key);
    const params=new URLSearchParams({view:key});
    window.history.replaceState(null,"",`${window.location.pathname}${window.location.search}#${params}`);
  }

  function chooseAdmin() {
    setError("");setInfo("");
    if (state?.mode==="admin") {
      receive(state,true);
      setChoosingRole(false);
      if (state.viewKey) rememberSharedLink(state.viewKey);
      return;
    }
    setLoginOpen(true);
  }

  function chooseViewer() {
    const key=state?.viewKey||sharedKey||undefined;
    void perform({action:"viewer",key});
  }

  function submitAccount(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form=new FormData(e.currentTarget);
    void perform({action:setupActive?"setup":"login",key:setupKey,username:form.get("username"),password:form.get("password")});
  }

  function changeDraft(update:(current:Draft)=>Draft, describe:(draft:Draft)=>Omit<Move,"id">) {
    const moveId=crypto.randomUUID();
    setSaveStatus(null);
    setDraft(current=>{
      const next=update(current);
      const move={id:moveId,...describe(next)};
      const last=current.moves.at(-1);
      // Editing a typed number yields one action per continuous edit.
      const prior=move.kind==="set"&&last?.kind==="set"&&last.playerId===move.playerId ? current.moves.slice(0,-1) : current.moves;
      return {...next,dirty:true,moves:[...prior,move].slice(-MAX_MOVES)};
    });
  }

  function setAmount(id:string,update:(amount:string)=>string,delta?:number) {
    changeDraft(current=>({...current,entries:current.entries.map(entry=>entry.id===id?{...entry,amount:update(entry.amount)}:entry)}),
      next=>({playerId:id,kind:delta===undefined?"set":delta===0?"reset":"adjust",
        cents:amountToCents(next.entries.find(entry=>entry.id===id)?.amount),
        ...(delta!==undefined&&delta!==0?{delta}:{}),
      }));
  }

  function openRound(round?:Round) {
    setDraft(round?{id:round.id,dirty:false,moves:[],entries:round.entries.map(entry=>({id:entry.id,amount:String(entry.cents/100)}))}:nextDraft(data?.rounds??[]));
    setSaveStatus(null);
    setError("");
    setInfo("");
  }

  async function saveRound() {
    if (saveLock.current || !validRound || !draft.dirty || busy) return;
    saveLock.current=true;
    setSaveStatus({kind:"saving"});
    try {
      const result=await request({action:"saveRound",revision:state?.revision,id:draft.id,draftId:draft.draftId,entries:draft.entries,moves:draft.moves});
      const rounds=result.data?.rounds??[];
      const saved=rounds.find(round=>round.id===(draft.id??draft.draftId));
      if (!saved) throw new Error("ยังยืนยันผลบันทึกไม่ได้ กรุณาลองบันทึกอีกครั้ง");
      receive(result);
      setDraft(draft.id?{...draft,dirty:false,moves:[]}:nextDraft(rounds));
      setSaveStatus({kind:"saved",round:saved,edited:Boolean(draft.id)});
    } catch (e) {
      setSaveStatus({kind:"error",message:e instanceof Error?e.message:"บันทึกไม่สำเร็จ ลองอีกครั้ง",stale:e instanceof ApiError&&e.status===409});
    } finally {
      saveLock.current=false;
    }
  }

  function confirmChange() {
    if (!confirm||busy||saving) return;
    setConfirm(null);
    if (confirm.kind==="clearRound") {
      const resets=draft.entries.filter(entry=>amountToCents(entry.amount)!==0).map<Move>(entry=>({
        id:crypto.randomUUID(),playerId:entry.id,kind:"reset",cents:0,
      }));
      setDraft({...draft,dirty:true,entries:draft.entries.map(entry=>({...entry,amount:"0"})),
        moves:[...draft.moves,...resets].slice(-MAX_MOVES)});
      setSaveStatus(null);
      setError("");
      setInfo(editing?"ล้างยอดในฟอร์มแล้ว กดบันทึกการแก้ไขเพื่ออัปเดตรอบ":"ล้างยอดในรอบเป็น 0 แล้ว");
    } else if (confirm.kind==="deleteRound") {
      void perform({action:"deleteRound",id:confirm.round.id},`ลบรอบ ${confirm.round.number} แล้ว`);
    } else {
      void perform({action:"resetData"},"ล้างข้อมูลแล้ว เริ่มรอบ 1 ได้เลย");
    }
  }

  const pokerSelected=isPokerTab(tab);
  const isHost=state?.mode==="admin";
  const gamePages=pokerSelected
    ? [{id:"poker",label:"โต๊ะ Poker",Icon:Spade},{id:"pokerStats",label:"สถิติ",Icon:ChartNoAxesColumnIncreasing},{id:"dealer",label:"Dealer",Icon:LayoutGrid},...(isHost?[{id:"pokerSettings" as const,label:"ตั้งค่า",Icon:Settings2}]:[])] as const
    : isHost?pages:[{id:"live",label:"Live View",Icon:Radio},{id:"stats",label:"สถิติ",Icon:ChartNoAxesColumnIncreasing}] as const;
  const link=typeof window!=="undefined"&&state?.viewKey?`${window.location.origin}${window.location.pathname}#view=${state.viewKey}`:"";
  return <>
    <header className="topbar">
      <div className="top-inner">
        <button className="brand" onClick={()=>navigateTab(state?.mode==="admin"?"round":"stats")}>
          <span className="brand-icon" aria-hidden="true">♠</span><span>Poker<span className="brand-gold">M</span></span>
        </button>
        {home&&!seatInvite&&!pokerEntry&&<a className="outline sign ledger-login" href="/rooms?mode=login">{roomSignedIn?<Users aria-hidden="true"/>:<LogIn aria-hidden="true"/>}<span>{roomSignedIn?"โปรไฟล์":"ล็อกอิน"}</span></a>}
        {!home&&state?.mode==="admin" ? <button className="outline sign" onClick={()=>void perform({action:"logout"})} disabled={busy||saving}><LogOut aria-hidden="true"/><span>ออกจากระบบ</span></button>
        : !home&&state?.mode==="viewer" ? <button className="outline sign" onClick={()=>{setChoosingRole(true);setLoginOpen(false);}}>เลือกบทบาท</button>
        : null}
      </div>
    </header>
    {state?.mode==="admin"&&confirm&&<ConfirmAction {...confirmDetails} onConfirm={confirmChange} onCancel={()=>setConfirm(null)}/>}
    <main className={`shell ${home&&!seatInvite&&!pokerEntry?"dashboard-safe":""} ${roundTab?"round-shell":""} ${!home&&pokerSelected?"poker-theme":""}`}>
      {(error||info)&&<div role={error?"alert":"status"} className={`notice ${error?"warn":"success"}`}>
        {error?<CircleAlert aria-hidden="true"/>:<Check aria-hidden="true"/>}<span>{error||info}</span>
        {error&&state?.mode==="admin"&&<button onClick={()=>void refresh()} className="text-button">โหลดข้อมูลล่าสุด</button>}
      </div>}
      {!state&&<p className="muted loading">{error?"โหลดเว็บไม่ได้":"กำลังโหลด…"}</p>}
      {state&&home&&<section className={`welcome ${!universalEntry&&!seatInvite&&!pokerEntry&&!setupActive&&!loginOpen?"dashboard-welcome":""}`}>
        <div className="welcome-cover">
          <div className="pokerm-hero-art" aria-hidden="true">
            <div className="pokerm-card pokerm-card-back"><span>Q</span><b>♥</b></div>
            <div className="pokerm-card pokerm-card-front"><span>A</span><b>♠</b></div>
            <div className="pokerm-chip pokerm-chip-violet"><span>25</span></div>
            <div className="pokerm-chip pokerm-chip-lime"><span>100</span></div>
          </div>
          <h1>Poker<span className="brand-gold">M</span></h1>
          <p>ไพ่ชุดเดียว เล่นได้ทุกเกมบน PokerM</p>
        </div>
        <div className="welcome-form">
          {!setupActive&&!loginOpen&&!seatInvite&&!pokerEntry&&!universalEntry&&<>
            <h2>Poker</h2>
            <div className="role-options ledger-entry">
              <a className="role-option ledger-primary" href="/rooms?mode=create"><Plus aria-hidden="true"/><span><strong>Create Table</strong></span></a>
              <a className="role-option" href="/rooms?mode=join"><Spade aria-hidden="true"/><span><strong>Join Table</strong></span></a>
              <a className="role-option" href="/rooms?mode=watch"><Radio aria-hidden="true"/><span><strong>Spectator</strong></span></a>
            </div>
            <section className="home-other-games">
              <h2>Other Games</h2>
              <div className="role-options ledger-entry">
                <a className="role-option" href="/?game=universal"><LayoutGrid aria-hidden="true"/><span><strong>Universal Game</strong></span></a>
                <div className="role-option game-construction">
                  <span className="game-construction-icon" aria-hidden="true"><Construction/></span>
                  <strong>New game under construction</strong>
                </div>
              </div>
            </section>
          </>}
          {universalEntry&&!seatInvite&&!pokerEntry&&<a className="game-back" href="/games"><LayoutGrid aria-hidden="true"/> เลือกเกมอื่น</a>}
          {(universalEntry||setupActive||loginOpen||seatInvite||pokerEntry||sharedKey)&&<details className="ledger-legacy" open><summary>{universalEntry?"Universal Game":"เปิดโหมดจดยอดและดูสดเดิม"}</summary>
          <h2>{setupActive?"สร้างบัญชีแอดมิน":loginOpen?"เข้าสู่ระบบแอดมิน":"เลือกวิธีเข้าใช้งาน"}</h2>
          {setupActive||loginOpen ? <>
            <form onSubmit={submitAccount} className="account-form">
              <label>ชื่อแอดมิน<input name="username" required minLength={2} maxLength={40} autoComplete="username" placeholder="ชื่อผู้ใช้"/></label>
              <label>รหัสผ่าน<input name="password" type="password" required minLength={setupActive?12:1} maxLength={128} autoComplete={setupActive?"new-password":"current-password"} placeholder={setupActive?"อย่างน้อย 12 ตัวอักษร":"รหัสผ่าน"}/></label>
              <button disabled={busy} className="primary">{setupActive?"สร้างบัญชีแอดมิน":"เข้าสู่ระบบ"}</button>
            </form>
            {!setupActive&&<button className="text-button role-back" disabled={busy} onClick={()=>{setLoginOpen(false);setError("");}}>กลับไปเลือกบทบาท</button>}
          </> : <div className="role-options">
            <button className="role-option" disabled={busy} onClick={chooseViewer}><Radio aria-hidden="true"/><span><strong>{seatInvite||pokerEntry?"เข้าที่นั่ง Poker":"ผู้ชม"}</strong><small>{seatInvite||pokerEntry?"เปิดโต๊ะและเลือกที่นั่ง":"ดูสด ดูสถิติและยอดโอน"}</small></span></button>
            <button className="role-option" disabled={busy} onClick={chooseAdmin}><LogIn aria-hidden="true"/><span><strong>แอดมิน</strong><small>เข้าสู่ระบบเพื่อจดและแก้ยอด</small></span></button>

          </div>}
          </details>}
        </div>
      </section>}
      {!home&&state&&state.mode!=="guest"&&<div className="game-navigation" data-game={pokerSelected?"poker":"universal"}>
        <nav className="game-choices" aria-label="เลือกเกม">
          <button aria-pressed={!pokerSelected} disabled={busy||saving} onClick={()=>{if(pokerSelected)navigateTab(isHost?"round":"live");}}><LayoutGrid aria-hidden="true"/>Universal Game</button>
          <button aria-pressed={pokerSelected} disabled={busy||saving} onClick={()=>{if(!pokerSelected)navigateTab("poker");}}><Spade aria-hidden="true"/>Poker โต๊ะเดิม</button>
        </nav>
        <nav className="game-pages" aria-label={pokerSelected?"Poker pages":"เมนู Universal Game"}>
          {gamePages.map(({id,label,Icon})=><button key={id} aria-current={tab===id?"page":undefined} disabled={busy||saving} onClick={()=>navigateTab(id)}><Icon aria-hidden="true"/>{label}</button>)}
        </nav>
        <a className="game-back game-switch" href="/games"><LayoutGrid aria-hidden="true"/> เลือกเกมอื่น</a>
      </div>}
      {!home&&(tab==="poker"||tab==="dealer"||(isHost&&tab==="pokerSettings"))&&<Poker roomLink={link} invite={seatInvite} recovery={recoveryEntry} autoJoin={scanEntry} dismissInvite={dismissSeatInvite} settings={tab==="pokerSettings"} dealer={tab==="dealer"} onArchive={id=>{setArchiveId(id);navigateTab("pokerStats");}} onTable={()=>navigateTab("poker")} onSettings={()=>navigateTab("pokerSettings")}/>}
      {!home&&state?.stats&&(tab==="stats"||tab==="pokerStats")&&<Statistics key={tab} stats={state.stats} isHost={isHost} onPokerCleared={()=>setArchiveReload(n=>n+1)} game={tab==="pokerStats"?"poker":"universal"}/>}
      {!home&&tab==="pokerStats"&&<PokerRecords key={archiveReload} initialId={archiveId} isHost={isHost} onArchiveDeleted={id=>setArchiveId(current=>current===id?undefined:current)}/>}
      {!home&&state?.mode==="viewer"&&tab==="live"&&<LiveView onAccessLost={onViewerAccessLost}/>}
      {roundTab&&<>
        <section className="hero round-hero">
          <div><h1>{editing?"แก้ไขรอบ":"รอบที่"} <span>{roundNumber}</span></h1><p>กดบวกหรือลบซ้ำเพื่อปรับยอด กด 0 เพื่อล้างยอด</p></div>
          {data.rounds.length>0&&<div className="round-switch">
            <label htmlFor="round-select"><History aria-hidden="true"/>ประวัติรอบ</label>
            <select id="round-select" value={draft.id??""} disabled={busy||saving} onChange={e=>openRound(data.rounds.find(round=>round.id===e.target.value))}>
              <option value="">รอบใหม่</option>{[...data.rounds].reverse().map(r=><option key={r.id} value={r.id}>รอบ {r.number}</option>)}
            </select>
          </div>}
        </section>
        <section className="game-panel">
          <div className="game-heading">
            <h2>ผู้เล่นในรอบ <span className="pill">{draft.entries.length} คน</span></h2>
            {availablePlayers.length>0&&<div className="add-player">
              <Plus aria-hidden="true"/>
              <select aria-label="เพิ่มผู้เล่นในรอบ" value="" disabled={busy||saving} onChange={e=>{
                const id=e.target.value;
                if (id) changeDraft(current=>({...current,entries:[...current.entries,{id,amount:"0"}]}),()=>({playerId:id,kind:"add",cents:0}));
              }}><option value="">เพิ่มผู้เล่น</option>{availablePlayers.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select>
            </div>}
          </div>
          {(draft.entries.length>0||editing)&&<div className="round-tools">
            <button className="outline" disabled={busy||saving||draftValues.every(value=>value===0)} onClick={()=>setConfirm({kind:"clearRound"})}><RotateCcw aria-hidden="true"/>ล้างรอบ</button>
            {editing&&<button className="danger" disabled={busy||saving} onClick={()=>setConfirm({kind:"deleteRound",round:editing})}><Trash2 aria-hidden="true"/>ลบรอบ</button>}
          </div>}
          {draft.entries.length===0 ? <div className="empty-state round-empty"><Users aria-hidden="true"/><p>เลือกผู้เล่นอย่างน้อย 2 คนเพื่อเริ่มรอบ</p></div> : <div className="player-grid">
            {draft.entries.map((entry,index)=>{
              const player=sortedPlayers.find(p=>p.id===entry.id);
              if (!player) return null;
              return <article className="player-card" key={entry.id}>
                <div className="card-top">
                  <PlayerMark name={player.name}/><h3>{player.name}</h3>
                  <button className="icon-button remove" aria-label={`เอา ${player.name} ออกจากรอบ`} disabled={busy||saving} onClick={()=>changeDraft(current=>({...current,entries:current.entries.filter(p=>p.id!==entry.id)}),()=>({playerId:entry.id,kind:"remove",cents:null}))}><X aria-hidden="true"/></button>
                </div>
                <label className={`amount-label ${tone(draftValues[index]??0)}`}>
                  <span className="sr-only">ยอดของ {player.name}</span>
                  <span aria-hidden="true" className="currency">฿</span>
                  <input inputMode="decimal" value={entry.amount} maxLength={14} disabled={busy||saving} onChange={e=>{const amount=e.target.value;setAmount(entry.id,()=>amount);}}/>
                </label>
                <div className="quick-row">{[-data.step,0,data.step].map(delta=><button key={delta} disabled={busy||saving} className={`quick ${tone(delta)}`} aria-label={delta===0?`ล้างยอดของ ${player.name}`:`ปรับยอดของ ${player.name} ${signed(delta)} บาท`} onClick={()=>setAmount(entry.id,amount=>adjustAmount(amount,delta),delta)}>{signed(delta)}</button>)}</div>
              </article>;
            })}
          </div>}
        </section>
        <SaveDock status={saveStatus} total={roundTotal} hint={roundHint} canSave={validRound&&draft.dirty} disabled={busy} editing={Boolean(editing)} onSave={()=>void saveRound()} onEdit={openRound} onRefresh={()=>void refresh()}/>
      </>}
      {!home&&state?.mode==="admin"&&data&&tab==="settings"&&<>
        <section className="hero"><div><h1>ตั้งค่า</h1><p>บัญชีแอดมิน {state.username}</p></div></section>
        <div className="stats-grid">
          <section className="panel"><div className="panel-heading"><h2><Users aria-hidden="true"/>รายชื่อผู้เล่น</h2><span className="pill">{sortedPlayers.length} คน</span></div>
            <form className="inline-form" onSubmit={async e=>{e.preventDefault();const form=e.currentTarget;if(await perform({action:"addPlayer",name:new FormData(form).get("name")},"เพิ่มผู้เล่นแล้ว"))form.reset();}}>
              <label>ชื่อผู้เล่นใหม่<input name="name" maxLength={40} required placeholder="พิมพ์ชื่อ"/></label><button className="primary" disabled={busy}><Plus aria-hidden="true"/>เพิ่มชื่อ</button>
            </form>
            <ul className="roster-list">{sortedPlayers.map(p=><li key={p.id}><PlayerMark name={p.name}/>{p.name}</li>)}</ul>
          </section>
          <div className="setting-stack">
            <section className="panel"><div className="panel-heading"><h2><Link2 aria-hidden="true"/>ลิงก์วง</h2></div><p className="muted">ใช้ลิงก์เดียวกัน แล้วเลือกผู้ชมหรือแอดมินตอนเปิด</p>
              <div className="inline-form"><label>ลิงก์สำหรับคนในวง<input readOnly value={link} onFocus={e=>e.currentTarget.select()}/></label><CopyLinkButton url={link} label="คัดลอกลิงก์วง"/></div>
              {rotationPending?<div className="rotate"><p>เปลี่ยนลิงก์แล้วลิงก์เดิมจะเปิดดูยอดไม่ได้</p><button className="outline" disabled={busy} onClick={()=>void perform({action:"rotateViewer"},"สร้างลิงก์ใหม่แล้ว")}>ยืนยันเปลี่ยนลิงก์</button><button className="text-button" onClick={()=>setRotationPending(false)}>ยกเลิก</button></div>
                :<button className="text-button" onClick={()=>setRotationPending(true)}>เปลี่ยนลิงก์วง</button>}
            </section>
            <section className="panel"><div className="panel-heading"><h2><Settings2 aria-hidden="true"/>ยอดปุ่มลัด</h2></div>
              <form className="inline-form" onSubmit={e=>{e.preventDefault();void perform({action:"setStep",step:stepDraft},"บันทึกยอดปุ่มลัดแล้ว");}}><label>จำนวนเงินต่อครั้งที่กด (บาท)<input inputMode="decimal" required value={stepDraft} onChange={e=>setStepDraft(e.target.value)}/></label><button className="outline" disabled={busy}>บันทึก</button></form>
            </section>
            <section className="panel reset-panel">
              <div className="panel-heading"><h2><Trash2 aria-hidden="true"/>เริ่มนับรอบใหม่</h2></div>
              <p className="muted">ล้างยอดทุกรอบและประวัติการกด เพื่อเริ่มใหม่ที่รอบ 1</p>
              <button className="danger" disabled={busy} onClick={()=>setConfirm({kind:"resetData"})}><Trash2 aria-hidden="true"/>ล้างข้อมูล</button>
            </section>
          </div>
        </div>
      </>}
    </main>
    {home&&!seatInvite&&!pokerEntry&&<BottomNavigation active="home"/>}
  </>;
}
