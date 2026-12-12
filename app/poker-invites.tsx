"use client";

import {useMemo,useState} from "react";
import qrcode from "qrcode-generator";
import {Share2} from "lucide-react";

import CopyLinkButton from "./copy-link-button";

type InvitableSeat={name:string;code?:string;joined:boolean};

export function pokerLink(roomLink:string,key:string,value:string){
  const url=new URL(roomLink);
  const fragment=new URLSearchParams(url.hash.slice(1));
  fragment.set(key,value);
  url.hash=fragment.toString();
  return url.href;
}

export function PokerQR({url,label}:{url:string;label:string}){
  const matrix=useMemo(()=>{
    if(!url) return null;
    const qr=qrcode(0,"M");
    qr.addData(url);
    qr.make();
    const size=qr.getModuleCount();
    const modules:string[]=[];
    for(let row=0;row<size;row++){
      for(let col=0;col<size;col++){
        if(qr.isDark(row,col)) modules.push(`M${col+4} ${row+4}h1v1H${col+4}z`);
      }
    }
    return {size:size+8,path:modules.join("")};
  },[url]);
  if(!matrix)return null;
  return <svg className="seat-qr" viewBox={`0 0 ${matrix.size} ${matrix.size}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={matrix.size} height={matrix.size} fill="white"/>
      <path d={matrix.path} fill="black"/>
    </svg>;
}

export function SeatScan({seats,url}:{seats:InvitableSeat[];url:string}) {
  return <div className="poker-invites">
    <p role="status">{seats.filter(s=>s.joined).length}/{seats.length} คนเข้าที่นั่งแล้ว</p>
    <PokerQR url={url} label="QR เข้าโต๊ะ Poker"/>
    <p className="muted">สแกน QR นี้ แล้วเลือกชื่อของตัวเอง</p>
  </div>;
}

export default function PokerInvites({seats,roomLink,onRecover,disabled,recoveryInvite,onHideRecovery}:{seats:InvitableSeat[];roomLink:string;onRecover:(seat:InvitableSeat)=>void;disabled:boolean;recoveryInvite:{url:string;name:string}|null;onHideRecovery:()=>void}) {
  const [notice,setNotice]=useState("");
  async function share(link:string,seat:InvitableSeat) {
    try {
      await navigator.share({title:"เข้าโต๊ะ Poker",text:`ลิงก์เข้าโต๊ะ Poker ของ ${seat.name}`,url:link});
    } catch (cause) {
      if (!(cause instanceof Error && cause.name==="AbortError"))setNotice("แชร์ไม่ได้ ใช้ไอคอนคัดลอกแทน");
    }
  }
  if(!roomLink)return null;
  return <div className="poker-invites">
    <ul>{seats.map((seat,index)=>{
      if(!seat.code)return null;
      const url=pokerLink(roomLink,"seat",seat.code);
      return <li key={seat.code}>
        <div className="invite-row">
        <div><strong>{index+1}. {seat.name}</strong><small>{seat.joined?"เข้าที่นั่งแล้ว":"รอเข้าที่นั่ง"}</small></div>
        <div className="invite-buttons">
          <CopyLinkButton url={url} label={`คัดลอกลิงก์ของ ${seat.name}`}/>
          {typeof navigator!=="undefined"&&typeof navigator.share==="function"&&<button type="button" className="outline copy-link-button" aria-label={`แชร์ลิงก์ของ ${seat.name}`} onClick={()=>void share(url,seat)}><Share2 aria-hidden="true"/></button>}
          <button type="button" className="outline" aria-label={`สร้าง QR คืนที่นั่งให้ ${seat.name}`} disabled={disabled} onClick={()=>onRecover(seat)}>คืนที่นั่ง</button>
        </div>
        </div>
        {recoveryInvite?.name===seat.name&&<div className="poker-recovery-card">
          <div className="poker-link-row">
            <strong>QR คืนที่นั่ง · {seat.name}</strong>
            <CopyLinkButton url={recoveryInvite.url} label="คัดลอกลิงก์คืนที่นั่ง"/>
          </div>
          <p className="muted">ใช้ได้ครั้งเดียวภายใน 5 นาที</p>
          <PokerQR url={recoveryInvite.url} label={`QR คืนที่นั่งของ ${seat.name}`}/>
          <button type="button" className="outline" onClick={onHideRecovery}>ปิด QR</button>
        </div>}
      </li>;
    })}</ul>
    <p className="muted" role="status">{notice}</p>
  </div>;
}
