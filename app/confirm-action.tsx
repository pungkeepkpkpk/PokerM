"use client";

import { useEffect, useRef } from "react";

export default function ConfirmAction({title,description,label,danger,onConfirm,onCancel}:{
  title:string; description:string; label:string; danger:boolean; onConfirm:()=>void; onCancel:()=>void;
}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const cancel=useRef<HTMLButtonElement>(null);

  useEffect(()=>{
    const element=dialog.current;
    element?.showModal();
    cancel.current?.focus();
    return ()=>element?.close();
  },[]);

  return <dialog className="confirm-dialog" ref={dialog} aria-labelledby="confirm-title" aria-describedby="confirm-description"
    onCancel={event=>{event.preventDefault();onCancel();}}>
    <h2 id="confirm-title">{title}</h2>
    <p id="confirm-description">{description}</p>
    <div className="confirm-actions">
      <button type="button" ref={cancel} className="outline" onClick={onCancel}>ยกเลิก</button>
      <button type="button" className={danger?"danger solid":"primary"} onClick={onConfirm}>{label}</button>
    </div>
  </dialog>;
}
