import {mergePokerBalances,pokerBalances} from "./poker-money.mjs";

export const handOpen=game=>game?.phase==="playing"||game?.phase==="showdown";
const streets=["Pre-flop","Flop","Turn","River"];

export function recordPokerHand(game,{start=false,actor,move,street=game.street,result,pots}={}){
  if(!game.hand)return;
  game.history??=[];
  let entry=game.history.at(-1);
  if(entry?.hand!==game.hand){
    entry={hand:game.hand,partial:!start,moves:[],...(start?{participants:game.seats.filter(seat=>seat.in).map(seat=>seat.name)}:{})};
    game.history=[...game.history.slice(-59),entry];
  }
  if(actor){
    if(entry.moves.length<120)entry.moves.push({actor,move,street:streets[street]});
    else entry.partial=true;
  }
  if(result)entry.result=result;
  if(pots)entry.pots=pots;
}

export function auditPoker(game){
  if(!game?.rate)return null;
  const seats=[...game.seats,...(game.departed??[])];
  const bought=seats.reduce((sum,seat)=>sum+seat.bought,0);
  const withdrawnChips=seats.reduce((sum,seat)=>sum+(seat.cashedOut??0),0);
  const expected=bought-withdrawnChips;
  const inHand=handOpen(game);
  const tableChips=game.seats.reduce((sum,seat)=>sum+seat.stack+(inHand?seat.total:0),0);
  const actual=seats.reduce((sum,seat)=>sum+seat.stack+(inHand?seat.total:0),0);
  const startingChips=game.startingChipTotal??null;
  const transactions=game.rebuyLog??[];
  const credited=game.creditedRebuys??transactions.filter(row=>row.status==="credited");
  const initialKnown=seats.every(seat=>Number.isSafeInteger(seat.initialBuy));
  const initialIssued=initialKnown?seats.reduce((sum,seat)=>sum+seat.initialBuy,0):null;
  const lateEntryChips=initialIssued!==null&&startingChips!==null?initialIssued-startingChips:null;
  const topUpsPartial=!initialKnown||credited.reduce((sum,row)=>sum+row.chips,0)!==bought-initialIssued;
  const requests=game.seats.flatMap(seat=>{
    const {rebuy}=seat;
    return rebuy&&["pending","approved"].includes(rebuy.status)?[{name:seat.name,...rebuy}]:[];
  });
  const topUps=[...credited,...requests.filter(row=>row.status==="approved")];
  const queuedAdjustments=game.seats.filter(seat=>seat.chipAdjustment).length;
  return {expected,actual,difference:actual-expected,tableChips,startingChips,lateEntryChips,withdrawnChips,topUps,topUpsPartial,requests,queuedAdjustments,transactions};
}

export function pokerReceipt(game,closedAt,strict=true){
  const audit=auditPoker(game);
  if(!audit||!game.hand)return null;
  if(strict&&handOpen(game))throw Error("จบมือหรือยกเลิกมือก่อนปิดเกม");
  if(audit.difference!==0){
    if(strict)throw Error("จำนวน Chips ไม่ตรง กรุณาตรวจยอดก่อนปิดเกม");
    return null;
  }
  if(strict&&audit.requests.length)throw Error("จัดการคำขอเติม Chips ที่ค้างอยู่ก่อนปิดเกม");
  if(strict&&audit.queuedAdjustments)throw Error("จัดการรายการเพิ่มหรือลด Chips ที่ค้างก่อนปิดเกม");
  const seats=[...game.seats,...(game.departed??[])];
  const individual=pokerBalances(game);
  const balances=mergePokerBalances([],individual);
  const players=seats.map((seat,index)=>({
    name:seat.name,cents:individual[index]?.cents??0,initial:seat.initialBuy??null,bought:seat.bought,
    stack:seat.stack+(handOpen(game)?seat.total:0),cashedOut:seat.cashedOut??0,
  }));
  const history=(game.history??[]).map(hand=>handOpen(game)&&hand.hand===game.hand
    ?{...hand,result:"Hand cancelled · bets returned"}:hand);
  return {closedAt,rate:game.rate,handCount:game.hand,players,balances,history,transactions:audit.transactions};
}
