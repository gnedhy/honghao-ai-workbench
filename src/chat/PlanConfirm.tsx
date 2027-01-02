import {useState} from 'react';

export type PlanActions={busy:boolean;text:string;onText:(text:string)=>void;onExecute:()=>void;onRevise:(text:string)=>void};
/** 计划卡下面的两个按钮：按这个做，或者写清要改哪里。写到一半的话由调用方留着，卡片和全文里是同一份。 */
export function PlanConfirm({busy,text,onText,onExecute,onRevise}:PlanActions) {
  const [changing,setChanging]=useState(Boolean(text.trim())),change=text.trim();
  if(!changing)return <footer><button type="button" disabled={busy} onClick={()=>setChanging(true)}>改计划</button><button type="button" data-main disabled={busy} onClick={onExecute}>按这个做</button></footer>;
  return <form onSubmit={event=>{event.preventDefault();if(change)onRevise(change);}}>
    <textarea autoFocus aria-label="计划要改哪里" placeholder="写清要改什么，AI 照着改" maxLength={4000} disabled={busy} value={text} onChange={event=>onText(event.target.value)} onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();setChanging(false);}}}/>
    <footer><button type="button" disabled={busy} onClick={()=>{setChanging(false);onText('');}}>取消</button><button type="submit" data-main disabled={busy||!change}>让 AI 改计划</button></footer>
  </form>;
}
