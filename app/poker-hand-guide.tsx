"use client";

import {useRef} from "react";

const hands=[
 {name:"Royal Flush",description:"10 ถึง A ดอกเดียวกัน",cards:["10♠","J♠","Q♠","K♠","A♠"]},
 {name:"Straight Flush",description:"ไพ่เรียง 5 ใบ ดอกเดียวกัน",cards:["5♥","6♥","7♥","8♥","9♥"]},
 {name:"Four of a Kind",description:"แต้มเดียวกัน 4 ใบ",cards:["Q♠","Q♥","Q♣","Q♦","3♣"],matched:4},
 {name:"Full House",description:"ตองหนึ่งชุดกับคู่หนึ่งชุด",cards:["J♠","J♥","J♦","7♣","7♠"]},
 {name:"Flush",description:"ไพ่ 5 ใบ ดอกเดียวกัน",cards:["A♦","J♦","8♦","5♦","2♦"]},
 {name:"Straight",description:"ไพ่เรียง 5 ใบ คละดอก",cards:["4♣","5♦","6♠","7♥","8♣"]},
 {name:"Three of a Kind",description:"แต้มเดียวกัน 3 ใบ",cards:["9♣","9♦","9♥","K♠","4♠"],matched:3},
 {name:"Two Pair",description:"ไพ่แต้มเดียวกัน 2 คู่",cards:["K♠","K♦","5♣","5♥","2♣"],matched:4},
 {name:"One Pair",description:"ไพ่แต้มเดียวกัน 1 คู่",cards:["A♠","A♥","J♣","7♦","3♣"],matched:2},
 {name:"High Card",description:"วัดจากไพ่สูงสุดเมื่อไม่มีชุด",cards:["A♣","J♦","8♠","5♥","2♣"],matched:1},
];

export default function PokerHandGuide(){
 const dialog=useRef<HTMLDialogElement>(null);
 return <>
  <button type="button" className="poker-guide-button" aria-label="คู่มือจัดอันดับไพ่ Poker" aria-haspopup="dialog" onClick={()=>dialog.current?.showModal()}>
   <span className="poker-guide-icon" aria-hidden="true"><span className="poker-guide-face">♠</span></span>
  </button>
  <dialog className="poker-guide-dialog" ref={dialog} aria-labelledby="poker-guide-title">
   <div className="poker-guide-header">
    <h2 id="poker-guide-title">คู่มือไพ่ Poker</h2>
    <form method="dialog"><button className="outline" aria-label="ปิดคู่มือไพ่" autoFocus>ปิด</button></form>
   </div>
   <p>เลือกไพ่ 5 ใบที่ดีที่สุดจากไพ่ในมือ 2 ใบและไพ่กลาง 5 ใบ</p>
   <ol className="poker-guide-hands">
    {hands.map(hand=><li key={hand.name}>
     <div><strong lang="en">{hand.name}</strong><span>{hand.description}</span></div>
     <div className="poker-guide-cards">
      {hand.cards.map((card,index)=><span key={card} data-matched={index<(hand.matched??5)} data-red={card.endsWith("♥")||card.endsWith("♦")||undefined}>{card}</span>)}
     </div>
    </li>)}
   </ol>
  </dialog>
 </>;
}
