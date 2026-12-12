import assert from "node:assert/strict";
import test from "node:test";
import {applyPoker,pokerView} from "../lib/poker.mjs";
import {auditPoker,pokerReceipt} from "../lib/poker-session.mjs";

let seed=0;
const settings={names:["PK","Porsche"],stack:100,sb:1,bb:2,rateChips:100,rateCents:10000,minCents:5000};
const op=(game,op,body={},admin=true)=>applyPoker(game,{op,now:1000000,...body},admin,()=>String(++seed).padStart(12,"0"));
const act=(game,action,amount)=>op(game,"act",{code:game.seats[game.turn].code,action,amount},false);

function table(){
  let game=op(null,"setup",settings);
  game=op(game,"openSeating");
  for(const name of settings.names)game=op(game,"join",{name},false);
  return op(game,"start");
}

test("pause preserves the turn and hides player controls until resumed",()=>{
  const game=table();
  const code=game.seats[game.turn].code;
  assert.throws(()=>op(game,"pause",{},false),/host/);
  const paused=op(game,"pause");
  assert.equal(pokerView(paused,false,code).actions,null);
  assert.throws(()=>act(paused,"match"),/turn/);
  const resumed=op(paused,"resume");
  assert.deepEqual(pokerView(resumed,false,code).actions,pokerView(game,false,code).actions);
  assert.equal(resumed.turn,game.turn);
});

test("recovery rotates the old seat code without moving blinds or the turn",()=>{
  const game=table();
  const index=game.turn;
  const old=game.seats[index].code;
  const issued=op(game,"makeRecovery",{seatCode:old});
  const {token,expires}=issued.recoveryToken;
  assert.equal(pokerView(issued,false,old).game.recoveryToken,undefined);
  assert.throws(()=>op(issued,"recoverSeat",{token,now:expires},false),/expired/);
  const renewed=op(issued,"recoverSeat",{token},false);
  assert.equal(renewed.turn,index);
  assert.equal(renewed.small,game.small);
  assert.equal(renewed.big,game.big);
  assert.equal(pokerView(renewed,false,old).you,-1);
  assert.equal(pokerView(renewed,false,renewed.seats[index].code).you,index);
  assert.throws(()=>op(renewed,"recoverSeat",{token},false),/already used/);
});

test("receipt records payouts, corrections and completed buy-ins separately",()=>{
  let game=table();
  assert.throws(()=>pokerReceipt(game,1),/จบมือ/);
  game=act(game,"raise",100);
  game=act(game,"match");
  game=op(game,"settle",{winnerNames:[["PK"]]});
  game=op(game,"undoResult");
  game=op(game,"settle",{winnerNames:[["Porsche"]]});
  const before=pokerReceipt(game,1);
  assert.deepEqual(before.balances,[{name:"PK",cents:-10000},{name:"Porsche",cents:10000}]);
  assert.deepEqual(before.history[0].pots,[{amount:200,winners:["Porsche"]}]);
  assert.ok(before.history[0].moves.some(move=>move.move==="Undid result"));
  game=op(game,"requestRebuy",{code:game.seats[0].code,cents:5000},false);
  assert.throws(()=>pokerReceipt(game,1),/เติม Chips/);
  game=op(game,"approveRebuy",{seat:0});
  assert.equal(game.seats[0].stack,0);
  game=op(op(game,"start"),"cancelHand");
  const after=pokerReceipt(game,1);
  assert.equal(after.players[0].bought,150);
  assert.equal(after.players[0].stack,50);
  assert.deepEqual(after.balances,before.balances);
  assert.deepEqual(after.transactions.map(item=>item.status),["pending","approved","credited"]);
  assert.equal(auditPoker(game).difference,0);
  game.seats[0].stack--;
  assert.throws(()=>pokerReceipt(game,1),/จำนวน Chips ไม่ตรง/);
});

test("an older active hand is recorded as partial and can still be archived",()=>{
  let game=table();
  delete game.history;
  delete game.seats[0].initialBuy;
  game=act(game,"fold");
  const receipt=pokerReceipt(game,1);
  assert.equal(receipt.history[0].partial,true);
  assert.equal(receipt.players[0].initial,null);
  assert.equal(receipt.balances.reduce((sum,row)=>sum+row.cents,0),0);
});

test("chip summary counts first-hand players, pot chips and each approved top-up",()=>{
  let game=op(null,"setup",{...settings,names:[...settings.names,"Late"]});
  game=op(game,"openSeating");
  for(const name of settings.names)game=op(game,"join",{name},false);
  game=op(game,"start");
  assert.equal(auditPoker(game).startingChips,200);
  assert.equal(auditPoker(game).tableChips,300);
  assert.equal(auditPoker(game).lateEntryChips,100);
  game=act(game,"fold");
  game=op(game,"addSeat",{afterCode:game.seats[1].code,name:"Extra",stack:75});
  game=op(game,"start");
  assert.equal(auditPoker(game).startingChips,200);
  assert.equal(auditPoker(game).lateEntryChips,175);
  game=act(game,"raise",99);
  game=act(game,"match");
  game=op(game,"settle",{winnerNames:[["Porsche"]]});
  const code=game.seats[0].code;
  game=op(game,"requestRebuy",{code,cents:5000},false);
  assert.deepEqual(auditPoker(game).topUps,[]);
  game=op(game,"approveRebuy",{seat:0});
  game=op(game,"start");
  game=act(game,"raise",50);
  game=act(game,"match");
  game=op(game,"settle",{winnerNames:[["Porsche"]]});
  game=op(game,"requestRebuy",{code,cents:6000},false);
  game=op(game,"approveRebuy",{seat:0});
  game=op(op(game,"start"),"cancelHand");
  const beforeRemoval=auditPoker(game);
  assert.deepEqual(beforeRemoval.topUps,[
    {name:"PK",status:"credited",chips:50,cents:5000},
    {name:"PK",status:"credited",chips:60,cents:6000},
  ]);
  game=op(game,"removeSeat",{seatCode:code});
  const audit=auditPoker(game);
  assert.equal(audit.tableChips,beforeRemoval.tableChips-60);
  assert.equal(audit.difference,0);
  assert.deepEqual(audit.topUps,beforeRemoval.topUps);
});

test("legacy top-up logs retain exact credited amounts and disclose missing rows",()=>{
  const game=table();
  delete game.startingChipTotal;
  game.seats[0].bought+=100;
  game.rebuyLog=[
    {name:"PK",status:"approved",chips:50,cents:5000},
    {name:"PK",status:"credited",chips:50,cents:5000},
    {name:"Porsche",status:"declined",chips:60,cents:6000},
  ];
  game.seats[1].rebuy={status:"approved",chips:70,cents:7000};
  const audit=auditPoker(game);
  assert.equal(audit.startingChips,null);
  assert.equal(audit.topUpsPartial,true);
  assert.deepEqual(audit.topUps,[game.rebuyLog[1],{name:"Porsche",...game.seats[1].rebuy}]);
});

test("a new request preserves older credited payments when the activity log rolls over",()=>{
  let game=act(table(),"fold");
  const earlier={name:"PK",status:"credited",chips:50,cents:5000};
  game.rebuyLog=[earlier,...Array.from({length:59},()=>({...earlier,status:"declined"}))];
  game.seats[0].stack=0;
  game=op(game,"requestRebuy",{code:game.seats[0].code,cents:5000},false);
  assert.equal(game.rebuyLog.some(row=>row.status==="credited"),false);
  assert.deepEqual(auditPoker(game).topUps,[earlier]);
});

test("the host can restore a removed player with the previous balance and a fresh QR",()=>{
  let game=act(table(),"fold");
  const previous=game.seats[1];
  const receipt=pokerReceipt(game,1);
  game=op(game,"removeSeat",{seatCode:previous.code});
  delete game.departed[0].seatIndex;
  assert.deepEqual(pokerView(game,true).removedSeats,[{name:previous.name,stack:previous.stack,seatIndex:undefined,balanceOrder:1}]);
  assert.equal(pokerView(game,false).removedSeats,undefined);
  assert.throws(()=>op(game,"restoreSeat",{departedIndex:0},false));
  game=op(game,"restoreSeat",{departedIndex:0});
  assert.equal(game.seats[1].joined,false);
  assert.equal(game.seats[1].stack,previous.stack);
  assert.equal(game.seats[1].bought,previous.bought);
  assert.deepEqual(pokerReceipt(game,1),receipt);
  assert.throws(()=>op(game,"join",{code:previous.code},false));
  const expired=game.recoveryToken.token;
  game=op(game,"makeRecovery",{seatCode:game.seats[1].code});
  assert.throws(()=>op(game,"recoverSeat",{token:expired},false));
  game=op(game,"recoverSeat",{token:game.recoveryToken.token},false);
  assert.equal(game.seats[1].joined,true);
  assert.equal(auditPoker(game).difference,0);
  assert.equal(op(game,"start").hand,2);
});

test("restoring a player can insert them first or after a chosen seat",()=>{
  let game=op(null,"setup",{...settings,names:["A","B","C"]});
  for(const seat of game.seats)game=op(game,"join",{code:seat.code},false);
  game=act(act(op(game,"start"),"fold"),"fold");
  const removed=game.seats[0];
  game=op(game,"removeSeat",{seatCode:removed.code});
  assert.throws(()=>op(game,"restoreSeat",{departedIndex:0,afterCode:removed.code}),/ตำแหน่งที่เลือกเปลี่ยนแล้ว/);
  const first=op(game,"restoreSeat",{departedIndex:0,afterCode:null});
  assert.deepEqual(first.seats.map(seat=>seat.name),["A","B","C"]);
  const middle=op(game,"restoreSeat",{departedIndex:0,afterCode:game.seats[0].code});
  assert.deepEqual(middle.seats.map(seat=>seat.name),["B","A","C"]);
  assert.equal(middle.seats[middle.big].name,"C");
  assert.equal(middle.seats[1].stack,removed.stack);
  assert.equal(auditPoker(middle).difference,0);
});

test("moving and swapping preserve stacks, seat links, roles and exact balances by player",()=>{
  let game=op(null,"setup",{...settings,names:["A","B","C"],rateChips:3,rateCents:1});
  for(const seat of game.seats)game=op(game,"join",{code:seat.code},false);
  game=op(game,"start");
  const reorder=(game,from,to,mode="move",admin=true)=>op(game,"reorderSeats",{
    seatCode:game.seats[from].code,targetCode:game.seats[to].code,mode,
  },admin);
  assert.throws(()=>reorder(game,0,2),/รอให้จบมือ/);
  game=act(act(game,"fold"),"fold");
  game.seats[0].stack=101;
  game.seats[1].stack=101;
  game.seats[2].stack=98;
  const balances=table=>Object.fromEntries(pokerReceipt(table,1).balances.map(row=>[row.name,row.cents]));
  assert.throws(()=>reorder(game,0,2,"move",false));
  const moved=reorder(game,0,2);
  assert.deepEqual(moved.seats.map(seat=>seat.name),["B","C","A"]);
  const swapped=reorder(moved,0,2,"swap");
  assert.deepEqual(swapped.seats.map(seat=>seat.name),["A","C","B"]);
  for(const table of [moved,swapped]){
    assert.deepEqual(balances(table),balances(game));
    assert.deepEqual(table.history,game.history);
    assert.equal(auditPoker(table).difference,0);
    for(const key of ["button","small","big"])assert.equal(table.seats[table[key]].code,game.seats[game[key]].code);
    for(const seat of game.seats){
      const actual=table.seats[pokerView(table,false,seat.code).you];
      assert.deepEqual(actual,{...seat,balanceOrder:game.seats.indexOf(seat)});
    }
  }
});

test("wager effects report chips actually added by each player and skip checks",()=>{
  let game=act(table(),"raise",11);
  assert.deepEqual(game.effects.at(-1),{id:1,kind:"raise",name:"PK",label:"Raise 11",hand:1,chips:10});
  game=act(game,"match");
  assert.deepEqual(game.effects.at(-1),{id:2,kind:"call",name:"Porsche",label:"Call 9",hand:1,chips:9});
  assert.equal(act(game,"match").effects.length,2);
});

test("a player with chips can request a top-up during their hand and receive it at the next start",()=>{
  let game=table();
  const [first,second]=game.seats;
  game=op(game,"requestRebuy",{code:first.code,cents:5000},false);
  assert.throws(()=>op(game,"approveRebuy",{seat:0},false),/host/);
  game=op(game,"approveRebuy",{seat:0});
  assert.equal(game.seats[0].stack,first.stack);
  assert.equal(pokerView(game,false,second.code).game.seats[0].rebuy,undefined);
  assert.equal(pokerView(game,false,second.code).game.seats[0].netCents,0);
  game=act(game,"fold");
  assert.equal(game.seats[0].rebuy.status,"approved");
  assert.equal(game.seats[0].bought,100);
  const net=pokerView(game,false,first.code).game.seats.map(seat=>seat.netCents);
  assert.deepEqual(net,[-100,100]);
  game=op(game,"start");
  assert.equal(game.seats[0].rebuy.status,"credited");
  assert.equal(game.seats[0].bought,150);
  assert.deepEqual(pokerView(game,false,first.code).game.seats.map(seat=>seat.netCents),net);
});

test("self-serve additions and withdrawals are applied once and preserve net earnings",()=>{
  let game=act(act(table(),"raise",100),"match");
  game=op(game,"settle",{winnerNames:[["Porsche"]]});
  const [first,second]=game.seats;
  const adjust=(game,code,chips)=>op(game,"adjustChips",{code,chips},false);
  assert.throws(()=>adjust(game,"wrong-code",50),/เข้าที่นั่ง/);
  assert.throws(()=>adjust(game,second.code,-101),/ทุนเริ่มต้น/);
  game=adjust(adjust(game,first.code,40),first.code,10);
  game=adjust(adjust(game,second.code,-90),second.code,-10);
  assert.equal(game.seats[1].stack,200);
  assert.equal(pokerView(game,true).game.seats[1].nextStack,100);
  assert.equal(pokerView(game,false,first.code).game.seats[1].chipAdjustment,undefined);
  assert.throws(()=>pokerReceipt(game,1),/ค้าง/);
  game=op(op(game,"start"),"cancelHand");
  assert.deepEqual(game.seats.map(seat=>seat.stack),[50,100]);
  assert.deepEqual(pokerReceipt(game,1).balances.map(row=>row.cents),[-10000,10000]);
  assert.equal(pokerReceipt(game,1).players[1].cashedOut,100);
  assert.equal(auditPoker(game).difference,0);
  assert.equal(auditPoker(game).topUpsPartial,false);
  assert.deepEqual(game.rebuyLog.map(row=>[row.status,row.chips,row.cents]),[["credited",50,5000],["withdrawn",100,10000]]);
  game=op(op(game,"start"),"cancelHand");
  assert.equal(game.rebuyLog.length,2);
  game=adjust(adjust(game,second.code,5),second.code,0);
  assert.equal(auditPoker(game).queuedAdjustments,0);
});

test("a withdrawal cannot overdraw and a paused seat skips hands without losing their stack",()=>{
  let game=op(null,"setup",{...settings,names:["A","B","C"],rateChips:3,rateCents:1});
  for(const seat of game.seats)game=op(game,"join",{code:seat.code},false);
  [160,70,70].forEach((stack,index)=>{game.seats[index].stack=stack;});
  game=op(game,"start");
  const code=game.seats[0].code;
  assert.throws(()=>op(game,"adjustChips",{code,chips:1},false),/สตางค์เต็ม/);
  game=op(game,"adjustChips",{code,chips:-60},false);
  game=op(game,"sitOut",{code},false);
  assert.equal(game.seats[0].in,true);
  assert.equal(game.turn,0);
  game=act(game,"raise",55);
  while(game.phase==="playing")game=act(game,"match");
  game=op(game,"settle",{winnerNames:[["B"]]});
  game=op(game,"start");
  assert.equal(game.seats[0].stack,105);
  assert.equal(game.seats[0].chipAdjustmentRejected,-60);
  assert.equal(game.seats[0].in,false);
  assert.equal(auditPoker(game).difference,0);
  game=op(game,"resumeSeat",{code},false);
  assert.equal(game.seats[0].in,false);
  game=op(act(game,"fold"),"start");
  assert.equal(game.seats[0].in,true);
});

test("a short stack calls an oversized all-in and unmatched chips are returned",()=>{
  let game=table();
  const bettor=game.turn;
  const caller=game.big;
  game.seats[bettor].stack=10104;
  game.seats[caller].stack=293;
  game=act(game,"match");
  game=act(game,"raise",12);
  game=act(game,"raise",10105);
  const actions=pokerView(game,false,game.seats[caller].code).actions;
  assert.equal(actions.due,game.seats[caller].stack);
  assert.equal(actions.raise,false);
  const shortCall=actions.due;
  game=act(game,"match");
  assert.equal(game.phase,"showdown");
  assert.equal(game.seats[caller].stack,0);
  assert.equal(game.seats[caller].lastAction,"all-in");
  const showdown=pokerView(game,true).pots;
  const matched=2*game.seats[caller].total;
  const excess=10105-game.seats[caller].total;
  assert.equal(shortCall,283);
  assert.deepEqual(showdown.map(pot=>[pot.amount,pot.refund]),[[matched,null],[excess,bettor]]);
  game=op(game,"settle",{winnerNames:[[game.seats[caller].name]]});
  assert.equal(game.seats[caller].stack,matched);
  assert.equal(game.seats[bettor].stack,excess);
});
