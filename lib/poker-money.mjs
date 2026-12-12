import { MAX_CENTS } from "./ledger.mjs";

export const pokerName = value => typeof value==="string" ? value.normalize("NFKC").trim().toLowerCase() : "";
const positive = (number,max) => Number.isSafeInteger(number)&&number>=1&&number<=max;
const openHand = game => ["playing","showdown"].includes(game.phase);

export function pokerRate(body) {
  const {rateChips,rateCents,minCents}=body;
  if(!positive(rateChips,1_000_000)||!positive(rateCents,MAX_CENTS)||!positive(minCents,MAX_CENTS)) {
    throw Error("Enter a valid chip rate and minimum buy-in.");
  }
  return {chips:rateChips,cents:rateCents,minCents};
}

export function rebuyChips(rate,cents) {
  if(!positive(cents,MAX_CENTS)||cents<rate.minCents)return null;
  const numerator=cents*rate.chips;
  if(numerator%rate.cents!==0)return null;
  const chips=numerator/rate.cents;
  return positive(chips,1_000_000)?chips:null;
}

export function logRebuy(game,seat,status=seat.rebuy.status) {
  recordChipPayment(game,{name:seat.name,...seat.rebuy,status});
}

function recordChipPayment(game,entry) {
  const log=game.rebuyLog??[];
  game.creditedRebuys??=log.filter(row=>row.status==="credited");
  if(entry.status==="credited")game.creditedRebuys.push(entry);
  game.rebuyLog=[...log.slice(-59),entry];
}

export function chipAdjustmentCents(rate,chips) {
  if(!Number.isSafeInteger(chips)||Math.abs(chips)>1_000_000)return null;
  const numerator=BigInt(chips)*BigInt(rate.cents);
  const denominator=BigInt(rate.chips);
  if(numerator%denominator!==BigInt(0))return null;
  const cents=Number(numerator/denominator);
  return Math.abs(cents)<=MAX_CENTS?cents:null;
}

export function chipWithdrawalFloor(game,seat) {
  return seat.initialBuy??game.initialStack??null;
}

function canWithdraw(game,seat,change) {
  const floor=chipWithdrawalFloor(game,seat);
  return change>=0||(floor!==null&&seat.stack+change>=floor);
}

export function queueChipAdjustment(game,code,chips) {
  const seat=game.seats.find(player=>player.joined&&player.code===code);
  if(!seat||!game.rate)throw Error("เข้าที่นั่งและรอแอดมินตั้งอัตรา Chips ก่อน");
  if(!Number.isSafeInteger(chips)||Math.abs(chips)>1_000_000)throw Error("ใส่จำนวน Chips เป็นจำนวนเต็ม");
  if(chips===0){
    delete seat.chipAdjustment;
    delete seat.chipAdjustmentRejected;
    return;
  }
  if(["pending","approved"].includes(seat.rebuy?.status))throw Error("กรุณาจัดการคำขอเติม Chips เดิมก่อน");
  const next=(seat.chipAdjustment??0)+chips;
  if(chipAdjustmentCents(game.rate,next)===null)throw Error("เลือกจำนวน Chips ที่แปลงเป็นสตางค์เต็มและอยู่ในวงเงิน");
  if(!canWithdraw(game,seat,next))throw Error("หลังถอนต้องเหลือ Chips อย่างน้อยเท่าทุนเริ่มต้น");
  if(next)seat.chipAdjustment=next;
  else delete seat.chipAdjustment;
  delete seat.chipAdjustmentRejected;
}

export function nextChipStack(game,seat) {
  const stack=seat.stack+(seat.rebuy?.status==="approved"?seat.rebuy.chips:0);
  const change=seat.chipAdjustment??0;
  return canWithdraw(game,seat,change)?stack+change:stack;
}

export function applyChipAdjustments(game) {
  for(const seat of game.seats){
    const change=seat.chipAdjustment;
    if(!change)continue;
    delete seat.chipAdjustment;
    if(!canWithdraw(game,seat,change)){
      seat.chipAdjustmentRejected=change;
      continue;
    }
    seat.stack+=change;
    if(change>0)seat.bought+=change;
    else seat.cashedOut=(seat.cashedOut??0)-change;
    recordChipPayment(game,{name:seat.name,chips:Math.abs(change),cents:Math.abs(chipAdjustmentCents(game.rate,change)),status:change>0?"credited":"withdrawn"});
  }
}

export function applyRebuy(game,body,admin) {
  const {op}=body;
  if(!game.rate)throw Error("The host must set the buy-in rate first.");
  if(op==="requestRebuy"){
    const seat=game.seats.find(seat=>seat.joined&&seat.code===body.code);
    if(!seat)throw Error("Join a seat before requesting a rebuy.");
    if(seat.chipAdjustment)throw Error("มีรายการเพิ่มหรือลด Chips ค้างอยู่");
    if(["pending","approved"].includes(seat.rebuy?.status))throw Error("A rebuy is already in progress.");
    const chips=rebuyChips(game.rate,body.cents);
    if(chips===null)throw Error("Enter at least the minimum and an amount that buys 1 to 1,000,000 whole chips.");
    seat.rebuy={status:"pending",chips,cents:body.cents};
    logRebuy(game,seat);
    return game;
  }
  if(!admin)throw Error("Only the host can review buy-ins.");
  const seat=game.seats[body.seat];
  if(seat?.rebuy?.status!=="pending"&&!(op==="declineRebuy"&&seat?.rebuy?.status==="approved"))throw Error("That buy-in is no longer pending.");
  seat.rebuy.status=op==="approveRebuy"?"approved":"declined";
  logRebuy(game,seat);
  return game;
}

export function applyApprovedRebuys(game) {
  for(const seat of game.seats){
    if(seat.rebuy?.status!=="approved")continue;
    seat.stack+=seat.rebuy.chips;
    seat.bought+=seat.rebuy.chips;
    seat.rebuy.status="credited";
    logRebuy(game,seat);
  }
}

// Add back the current hand's commitments to measure only completed hands.
function netChips(game,seat) {
  return seat.stack+(openHand(game)?seat.total:0)-seat.bought+(seat.cashedOut??0);
}

export function resetPokerBalances(game) {
  if(!game)return game;
  const {payouts,...table}=game;
  if(!game.rate)return table;
  const mark=seat=>({...seat,settledNet:netChips(game,seat)});
  return {...table,seats:game.seats.map(mark),departed:game.departed?.map(mark)};
}

export function pokerBalances(game) {
  if(!game?.rate||!game.hand)return [];
  const denominator=BigInt(game.rate.chips);
  const rows=[...game.seats,...(game.departed??[])].map((seat,index)=>{
    const chips=netChips(game,seat)-(seat.settledNet??0);
    const numerator=BigInt(chips)*BigInt(game.rate.cents);
    const remainder=((numerator%denominator)+denominator)%denominator;
    return {index:seat.balanceOrder??index,name:seat.name,cents:Number((numerator-remainder)/denominator),remainder};
  });
  const remaining=-rows.reduce((sum,row)=>sum+row.cents,0);
  [...rows].sort((a,b)=>a.remainder===b.remainder?a.index-b.index:a.remainder>b.remainder?-1:1)
    .slice(0,remaining).forEach(row=>row.cents++);
  return rows.map(({name,cents})=>({name,cents}));
}

export function unpackPoker(snapshot) {
  return snapshot&&Object.hasOwn(snapshot,"table")?snapshot:{table:snapshot,balances:[]};
}

export function mergePokerBalances(previous,current) {
  const balances=new Map();
  for(const row of [...previous,...current]){
    const key=pokerName(row.name);
    const existing=balances.get(key);
    balances.set(key,{name:row.name,cents:(existing?.cents??0)+row.cents});
  }
  return [...balances.values()];
}
