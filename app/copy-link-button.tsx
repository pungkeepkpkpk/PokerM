"use client";

import {useState} from "react";
import {Check,Copy} from "lucide-react";

export default function CopyLinkButton({url,label}:{url:string;label:string}){
 const [state,setState]=useState<{url:string;status:"copied"|"manual"}>();
 const status=state?.url===url?state.status:undefined;
 async function copy(){
  try{
   await navigator.clipboard.writeText(url);
   setState({url,status:"copied"});
  }catch{
   setState({url,status:"manual"});
  }
 }
 if(!url)return null;
 return <span className="copy-link">
  <button type="button" className="outline copy-link-button" title={label} aria-label={label} onClick={()=>void copy()}>
   {status==="copied"?<Check aria-hidden="true"/>:<Copy aria-hidden="true"/>}
  </button>
  <span className="sr-only" role="status">{status==="copied"?"คัดลอกลิงก์แล้ว":status==="manual"?"เลือกลิงก์เพื่อคัดลอกเอง":""}</span>
  {status==="manual"&&<input className="copy-link-manual" aria-label="ลิงก์สำหรับคัดลอก" readOnly value={url} onFocus={event=>event.currentTarget.select()}/>}
 </span>;
}
