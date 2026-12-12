import {auditPoker,handOpen,recordPokerHand} from "./poker-session.mjs";
import { applyApprovedRebuys, applyChipAdjustments, applyRebuy, chipWithdrawalFloor, logRebuy, nextChipStack, pokerBalances, pokerName, pokerRate, queueChipAdjustment } from "./poker-money.mjs";

const streets = ["Pre-flop","Flop","Turn","River"];
const active = s => s.in && !s.fold;
const able = s => active(s) && s.stack > 0;
const valid = n => Number.isSafeInteger(n) && n >= 1 && n <= 1000000;
const fail = message => { throw new Error(message); };
const next = (g,i,test) => Array.from({length:g.seats.length},(_,j)=>(i+j+1)%g.seats.length).find(k=>test(g.seats[k],k)) ?? null;
const previousActive = (g,index) => {
  for(let distance=1;distance<g.seats.length;distance++){
    const candidate=(index-distance+g.seats.length)%g.seats.length;
    if(active(g.seats[candidate]))return candidate;
  }
  return null;
};
const makeSeat = (name,stack,code) => ({name,initialBuy:stack,bought:stack,stack,code,joined:false,total:0,bet:0,acted:null,in:false,fold:false});
const pay = (s,n) => { s.stack-=n; s.bet+=n; s.total+=n; };

function options(g,i) {
  if(g.paused || g.phase!=="playing" || g.turn!==i || i<0) return null;
  const s=g.seats[i], max=s.stack+s.bet;
  const raise=(s.acted===null || g.target-s.acted>=g.increment) && max>g.target && g.seats.some((p,j)=>j!==i&&able(p));
  return {due:Math.min(g.target-s.bet,s.stack),min:Math.min(max,g.target+g.increment),max,raise,bet:g.target===0};
}

export function pots(g) {
  let previous=0;
  const groups=[];
  for(const level of [...new Set(g.seats.map(s=>s.total).filter(Boolean))].sort((a,b)=>a-b)) {
    const paid=g.seats.flatMap((s,i)=>s.total>=level?[i]:[]);
    const eligible=paid.filter(i=>active(g.seats[i]));
    const amount=(level-previous)*paid.length;
    previous=level;
    const last=groups.at(-1);
    if(paid.length>1 && last?.refund===null && last.eligible.join()===eligible.join()) last.amount+=amount;
    else groups.push({amount,eligible,refund:paid.length===1?paid[0]:null});
  }
  return groups;
}

function noteAction(g,seat,kind,label,chips=0) {
  if(chips>0||(kind!=="check"&&kind!=="call")){
    const effects=g.effects??[];
    const effect={id:(effects.at(-1)?.id??0)+1,kind,name:seat.name,label,hand:g.hand,chips};
    g.effects=[...effects.slice(-7),effect];
  }
  seat.lastMove=label;
  seat.lastAction=kind;
  g.last=seat.name+" · "+label;
}

function advance(g,from) {
  const live=g.seats.filter(active);
  if(live.length===1) {
    live[0].stack+=g.seats.reduce((sum,s)=>sum+s.total,0);
    g.phase="finished";g.turn=null;g.result=live[0].name+" wins the pot";
    recordPokerHand(g,{result:g.result,pots:[{amount:g.seats.reduce((sum,s)=>sum+s.total,0),winners:[live[0].name]}]});
    return;
  }
  const ableCount=g.seats.filter(able).length;
  if(ableCount===1) g.target=Math.max(...live.map(s=>s.bet));
  const turn=next(g,from,s=>able(s)&&(s.acted===null||s.bet<g.target));
  if(turn!==null&&(ableCount>1||g.seats[turn].bet<g.target)) {g.turn=turn;return;}
  if(g.street===3||ableCount<2) {g.phase="showdown";g.turn=null;return;}
  g.street++;g.target=0;g.increment=g.bb;
  g.seats.forEach(s=>{s.bet=0;s.acted=null;});
  g.turn=next(g,g.button,able);
}

export function applyPoker(previous,body,admin,newCode) {
  if(body.op==="clear"){
    if(!admin)fail("Only the host can clear the table.");
    if(previous?.seats.some(seat=>seat.chipAdjustment))fail("จัดการรายการเพิ่มหรือลด Chips ที่ค้างก่อนล้างโต๊ะ");
    return null;
  }
  const g=previous?structuredClone(previous):null;
  if(body.op==="setup") {
    if(!admin || (g&&!["ready","finished"].includes(g.phase))) fail("Finish the current hand before setting up a new table.");
    if(g?.seats.some(seat=>seat.chipAdjustment))fail("จัดการรายการเพิ่มหรือลด Chips ที่ค้างก่อนตั้งโต๊ะใหม่");
    const names=Array.isArray(body.names)?body.names.map(n=>typeof n==="string"?n.trim():""):[];
    if(names.length<2||names.length>9||names.some(n=>!n||n.length>30)||new Set(names.map(pokerName)).size!==names.length||
       !valid(body.sb)||!valid(body.bb)||body.sb>=body.bb||!valid(body.stack)||body.stack<body.bb) fail("Enter 2–9 unique names and valid stack and blind amounts.");
    return {rate:pokerRate(body),initialStack:body.stack,seats:names.map(name=>makeSeat(name,body.stack,newCode())),sb:body.sb,bb:body.bb,button:-1,hand:0,phase:"ready",turn:null,street:0};
  }
  if(!g) fail("The host has not set up the table yet.");
  if(body.op==="configureRate"){
    if(!admin||g.rate)fail("The rate is locked for this table.");
    const inHand=["playing","showdown"].includes(g.phase);
    const seats=[...g.seats,...(g.departed??[])];
    const startingStack=seats.reduce((sum,s)=>sum+s.stack+(inHand?s.total:0),0)/seats.length;
    if(!valid(startingStack))fail("Could not deduce the starting stack.");
    g.initialStack=startingStack;
    g.rate=pokerRate(body);
    seats.forEach(s=>{s.bought=startingStack;s.initialBuy=startingStack;});
    return g;
  }
  if(["requestRebuy","approveRebuy","declineRebuy"].includes(body.op))return applyRebuy(g,body,admin);
  if(body.op==="adjustChips"){
    queueChipAdjustment(g,body.code,body.chips);
    return g;
  }
  if(body.op==="openSeating"&&admin){
    g.sharedSeating=true;
    g.scanning=false;
    return g;
  }
  if(body.op==="addSeat"&&admin){
    const name=typeof body.name==="string"?body.name.trim():"";
    const after=g.seats.findIndex(s=>s.code===body.afterCode);
    if(!name||name.length>30||g.seats.some(s=>pokerName(s.name)===pokerName(name)))fail("Enter an unused player name.");
    if(g.seats.length>=9)fail("The table already has nine seats.");
    if(g.seats.length&&after<0)fail("Choose where to insert the player.");
    const inHand=["playing","showdown"].includes(g.phase);
    const seats=[...g.seats,...(g.departed??[])];
    const stack=g.rate?(body.stack??g.initialStack):(
      seats.reduce((sum,s)=>sum+s.stack+(inHand?s.total:0),0)/seats.length
    );
    if(!valid(stack)||stack<g.bb)fail("Enter a valid starting stack at least as large as the big blind.");
    g.sharedSeating=true;
    g.scanning=false;
    const index=after+1;
    const seat=makeSeat(name,stack,newCode());
    if(seats.some(s=>s.balanceOrder!==undefined))seat.balanceOrder=Math.max(...seats.map(s=>s.balanceOrder??0))+1;
    g.seats.splice(index,0,seat);
    for(const key of ["turn","button","small","big"]){
      if(Number.isInteger(g[key])&&g[key]>=index)g[key]++;
    }
    return g;
  }
  if(body.op==="beginScan"&&admin){
    if(g.phase!=="ready")fail("Seat scanning is available before the first hand.");
    if(g.seats.every(s=>s.joined))return applyPoker(g,{op:"start"},true,newCode);
    g.scanning=true;return g;
  }
  if(body.op==="join"){
    const seat=body.name
      ?g.seats.find(s=>pokerName(s.name)===pokerName(body.name))
      :g.seats.find(s=>s.code===body.code);
    if(!seat)fail("Enter the name used for your seat.");
    if(body.name&&g.phase==="ready"&&!g.sharedSeating&&!g.scanning&&!seat.joined)fail("Wait for the host to open seating.");
    if(body.name&&seat.joined&&seat.code!==body.code)fail("This seat has already been claimed. Ask the host for its private link.");
    if(g.scanning&&!seat.joined&&seat!==g.seats.find(s=>!s.joined))fail("Wait for your seat QR before joining.");
    seat.joined=true;
    if(g.scanning&&g.seats.every(s=>s.joined))return applyPoker(g,{op:"start"},true,newCode);
    return g;
  }
  if(body.op==="pause"||body.op==="resume"){
    if(!admin||!handOpen(g))fail("The host can pause or resume an open hand.");
    g.paused=body.op==="pause";
    return g;
  }
  if(body.op==="makeRecovery"){
    if(!admin)fail("Only the host can create a recovery link.");
    const seat=g.seats.find(s=>s.code===body.seatCode);
    if(!seat)fail("That seat is no longer available.");
    g.recoveryToken={code:seat.code,token:newCode()+newCode(),expires:body.now+300000};
    return g;
  }
  if(body.op==="recoverSeat"){
    const recovery=g.recoveryToken;
    if(!recovery||recovery.token!==body.token||recovery.expires<=body.now)fail("This recovery link expired or was already used.");
    const seat=g.seats.find(s=>s.code===recovery.code);
    if(!seat)fail("That seat is no longer available.");
    const code=newCode();
    const old=seat.code;
    seat.code=code;
    seat.joined=true;
    if(g.replaySeats)g.replaySeats=g.replaySeats.map(value=>value===old?code:value);
    if(Object.hasOwn(g.payouts?.chips??{},old)){
      g.payouts.chips[code]=g.payouts.chips[old];
      delete g.payouts.chips[old];
    }
    delete g.recoveryToken;
    return g;
  }
  if(body.op==="cancelHand"){
    if(!admin||!["playing","showdown"].includes(g.phase))fail("Only the host can cancel an open hand.");
    g.replaySeats=g.seats.filter(s=>s.in).map(s=>s.code);
    for(const seat of g.seats){
      seat.stack+=seat.total;
      seat.total=0;
      seat.bet=0;
      seat.in=false;
      seat.fold=false;
      seat.acted=null;
      delete seat.lastAction;
      delete seat.lastMove;
    }
    delete g.payouts;
    g.phase="finished";
    g.turn=null;
    g.result="Hand cancelled · bets returned";
    g.paused=false;
    recordPokerHand(g,{result:g.result,pots:[]});
    g.last="";
    return g;
  }
  if(body.op==="removeSeat"){
    if(!admin||g.phase!=="finished")fail("The host can remove players after the hand ends.");
    const index=g.seats.findIndex(s=>s.code===body.seatCode);
    if(index<0)fail("That seat is no longer at the table.");
    if(g.seats[index].chipAdjustment)fail("ให้ผู้เล่นยกเลิกรายการเพิ่มหรือลด Chips ก่อนเอาออก");
    if(g.seats[index].rebuy?.status==="approved")fail("ยกเลิกคำขอเติม Chips ที่อนุมัติแล้วก่อนเอาผู้เล่นออก");
    const seats=[...g.seats,...(g.departed??[])];
    seats.forEach((seat,order)=>{seat.balanceOrder??=order;});
    const [seat]=g.seats.splice(index,1);
    if(g.recoveryToken?.code===seat.code)delete g.recoveryToken;
    if(seat.rebuy?.status==="pending"){
      logRebuy(g,seat,"declined");
    }
    const {name,stack,bought,initialBuy,settledNet,balanceOrder,cashedOut}=seat;
    g.departed=[...(g.departed??[]),{name,stack,bought,initialBuy,settledNet,balanceOrder,cashedOut,seatIndex:index,total:0}];
    for(const key of ["button","small","big"]){
      if(g[key]===index)g[key]=key==="button"?index-1:null;
      else if(g[key]>index)g[key]--;
    }
    delete g.payouts;
    return g;
  }
  if(body.op==="reorderSeats"&&admin){
    if(!["ready","finished"].includes(g.phase))fail("รอให้จบมือก่อนย้ายหรือสลับที่นั่ง");
    const from=g.seats.findIndex(seat=>seat.code===body.seatCode);
    const to=g.seats.findIndex(seat=>seat.code===body.targetCode);
    if(from<0||to<0)fail("ตำแหน่งที่เลือกเปลี่ยนแล้ว กรุณาเลือกอีกครั้ง");
    if(from===to)fail("เลือกที่นั่งปลายทางคนละตำแหน่ง");
    if(body.mode!=="move"&&body.mode!=="swap")fail("เลือกวิธีจัดที่นั่ง");
    const previous=g.seats.slice();
    [...previous,...(g.departed??[])].forEach((seat,index)=>{seat.balanceOrder??=index;});
    if(body.mode==="swap"){
      [g.seats[from],g.seats[to]]=[g.seats[to],g.seats[from]];
    }else{
      const [seat]=g.seats.splice(from,1);
      g.seats.splice(to,0,seat);
    }
    for(const key of ["turn","button","small","big"]){
      const seat=previous[g[key]];
      if(seat)g[key]=g.seats.indexOf(seat);
    }
    return g;
  }
  if(body.op==="restoreSeat"&&admin){
    if(g.phase!=="finished")fail("รอให้จบมือก่อนคืนผู้เล่นเข้าโต๊ะ");
    if(g.seats.length>=9)fail("The table already has nine seats.");
    const departedIndex=body.departedIndex;
    const player=Number.isInteger(departedIndex)&&departedIndex>=0?g.departed?.[departedIndex]:null;
    if(!player)fail("ไม่พบผู้เล่นที่ถูกเอาออกจากโต๊ะ");
    if(g.seats.some(seat=>pokerName(seat.name)===pokerName(player.name)))fail("ชื่อนี้มีที่นั่งอยู่แล้ว");
    const {seatIndex,...saved}=player;
    let index=Math.min(seatIndex??g.seats.length,g.seats.length);
    if(body.afterCode===null){
      index=0;
    }else if(body.afterCode!==undefined){
      const after=g.seats.findIndex(seat=>seat.code===body.afterCode);
      if(after<0)fail("ตำแหน่งที่เลือกเปลี่ยนแล้ว กรุณาเลือกอีกครั้ง");
      index=after+1;
    }
    const code=newCode();
    g.departed.splice(departedIndex,1);
    g.seats.splice(index,0,{...makeSeat(saved.name,saved.stack,code),...saved});
    for(const key of ["turn","button","small","big"]){
      if(Number.isInteger(g[key])&&g[key]>=index)g[key]++;
    }
    g.recoveryToken={code,token:newCode()+newCode(),expires:body.now+300000};
    return g;
  }
  if(body.op==="sitOut"||body.op==="resumeSeat"){
    const seat=g.seats.find(s=>s.joined&&(body.op==="resumeSeat"&&admin&&body.name?s.name===body.name:s.code===body.code));
    if(!seat)fail("เข้าที่นั่งก่อนเปลี่ยนสถานะพักเล่น");
    seat.sittingOut=body.op==="sitOut";
    return g;
  }
  if(body.op==="undoResult"){
    if(!admin||g.phase!=="finished"||g.payouts?.hand!==g.hand)fail("This result can no longer be undone.");
    for(const seat of g.seats){
      const chips=g.payouts.chips[seat.code]??0;
      if(seat.stack<chips)fail("The credited chips are no longer available.");
      seat.stack-=chips;
    }
    delete g.payouts;
    g.phase="showdown";
    recordPokerHand(g,{actor:"Host",move:"Undid result",result:"Winner selection reopened",pots:[]});
    g.result="";
    return g;
  }
  if(body.op==="start"&&admin) {
    if(!["ready","finished"].includes(g.phase))fail("The current hand is still in progress.");
    applyApprovedRebuys(g);
    applyChipAdjustments(g);
    const available=s=>s.stack>0&&!s.sittingOut&&(!g.sharedSeating||s.joined);
    const replay=g.replaySeats&&g.seats.filter(s=>available(s)&&g.replaySeats.includes(s.code)).length>=2;
    g.seats.forEach(s=>{s.in=available(s)&&(!replay||g.replaySeats.includes(s.code));s.fold=false;s.bet=0;s.total=0;s.acted=null;s.lastMove="";delete s.lastAction;});
    delete g.payouts;
    const count=g.seats.filter(active).length;
    if(g.seats.some(s=>active(s)&&!s.joined))fail("Wait for all players to take their seats.");
    if(count<2)fail("At least two players must have chips.");
    if(g.replaySeats&&(g.seats[g.small]?.in||g.seats[g.big]?.in)){
      g.small=g.seats[g.small]?.in?g.small:previousActive(g,g.big);
      g.big=g.seats[g.big]?.in?g.big:next(g,g.small,active);
      g.button=count===2?g.small:previousActive(g,g.small);
    }else{
      g.button=next(g,g.button,active);
      g.small=count===2?g.button:next(g,g.button,active);
      g.big=next(g,g.small,active);
    }
    delete g.replaySeats;
    if(g.hand===0){
      const starters=g.seats.filter(active);
      if(starters.every(seat=>Number.isSafeInteger(seat.initialBuy))){
        g.startingChipTotal=starters.reduce((sum,seat)=>sum+seat.initialBuy,0);
      }
    }
    for(const [index,blind] of [[g.small,g.sb],[g.big,g.bb]]){
      const seat=g.seats[index];
      pay(seat,Math.min(seat.stack,blind));
      if(seat.stack===0)seat.lastAction="all-in";
    }
    g.scanning=false;g.paused=false;g.hand++;g.street=0;g.target=g.bb;g.increment=g.bb;g.phase="playing";g.last="";g.result="";
    recordPokerHand(g,{start:true});
    advance(g,g.big);return g;
  }
  if(body.op==="settle"&&admin&&g.phase==="showdown"&&!g.paused) {
    const awards=[];
    const paid={};
    const outcomes=[];
    function award(seat,chips) {
      seat.stack+=chips;
      paid[seat.code]=(paid[seat.code]??0)+chips;
    }
    pots(g).forEach((p,index)=>{
      if(p.refund!==null){award(g.seats[p.refund],p.amount);outcomes.push({amount:p.amount,refund:g.seats[p.refund].name});return;}
      const names=body.winnerNames?.[index];
      const winners=Array.isArray(names)
        ?names.map(name=>g.seats.findIndex(seat=>seat.name===name))
        :body.winners?.[index];
      if(!Array.isArray(winners)||!winners.length||new Set(winners).size!==winners.length||winners.some(i=>!p.eligible.includes(i)))fail("Select a winner for each pot.");
      outcomes.push({amount:p.amount,winners:winners.map(i=>g.seats[i].name)});
      const offset=i=>(i-g.button+g.seats.length-1)%g.seats.length;
      [...winners].sort((a,b)=>offset(a)-offset(b)).forEach((i,j)=>{
        const chips=Math.floor(p.amount/winners.length)+(j<p.amount%winners.length?1:0);
        award(g.seats[i],chips);awards.push(g.seats[i].name+" +"+chips);
      });
    });
    g.payouts={hand:g.hand,chips:paid};
    g.phase="finished";g.result=awards.join(" · ");recordPokerHand(g,{result:g.result,pots:outcomes});return g;
  }
  const i=g.seats.findIndex(s=>s.joined&&s.code===body.code),o=options(g,i);
  if(body.op!=="act"||!o)fail("Wait for your turn.");
  const s=g.seats[i];
  const totalBefore=s.total;
  if(body.action==="fold")s.fold=true;
  else if(body.action==="match")pay(s,o.due);
  else if(body.action==="raise"&&o.raise&&Number.isSafeInteger(body.amount)&&body.amount>=o.min&&body.amount<=o.max&&body.amount>g.target){
    const increase=body.amount-g.target;
    if(increase>=g.increment)g.increment=increase;
    pay(s,body.amount-s.bet);g.target=body.amount;
  } else fail("That action or amount is unavailable on this turn.");
  const kind=body.action==="fold"?"fold":!s.stack?"all-in":body.action==="raise"?(o.bet?"bet":"raise"):o.due?"call":"check";
  const move=kind==="all-in"?"All-in "+(body.action==="raise"?body.amount:o.due):
    body.action==="raise"?(o.bet?"Bet ":"Raise ")+body.amount:o.due&&kind==="call"?"Call "+o.due:kind==="fold"?"Fold":"Check";
  noteAction(g,s,kind,move,s.total-totalBefore);
  recordPokerHand(g,{actor:s.name,move});
  s.acted=g.target;advance(g,i);return g;
}
export function pokerView(g,admin,code){
  if(!g)return {game:null,admin,you:-1,actions:null};
  const you=g.seats.findIndex(s=>s.joined&&s.code===code);
  const {payouts,departed,replaySeats,recoveryToken,history,rebuyLog,creditedRebuys,startingChipTotal,...game}=g;
  const current=g.turn==null?null:options(g,g.turn);
  const removedSeats=admin?departed?.map(({name,stack,seatIndex,balanceOrder})=>({name,stack,seatIndex,balanceOrder})):undefined;
  const balances=pokerBalances(g);
  return {admin,you,removedSeats,dealerDue:current?.due,audit:admin?auditPoker(g):undefined,canUndoResult:admin&&g.phase==="finished"&&payouts?.hand===g.hand,replayBlinds:Boolean(replaySeats),actions:options(g,you),street:streets[g.street],pots:pots(g),game:{...game,seats:g.seats.map(({code,rebuy,settledNet,chipAdjustment,chipAdjustmentRejected,...seat},index)=>({
    ...seat,...(g.rate?{netCents:balances[index]?.cents??0}:{}),
    ...(admin?{code,nextStack:nextChipStack(g,g.seats[index])}:{}),
    ...(admin||index===you?{rebuy,chipAdjustment,chipAdjustmentRejected,withdrawalFloor:chipWithdrawalFloor(g,seat)}:{}),
  }))}};
}
