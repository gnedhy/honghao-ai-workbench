import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {AskArrow} from '../icons';
import {useSafeZone} from '../components/safeZone';
import {useSheetMode} from '../components/sheet';
import {lessMotion} from '../motion';
import type {Conversation} from '../types';
import './askedChats.css';

/** 每一页问过的几段聊天；只在这次打开期间记着。 */
const asked=new Map<string,Map<string,number>>();
export const keepAsked=(page:string,chat:string)=>{if(!asked.has(page))asked.set(page,new Map());asked.get(page)!.set(chat,Date.now());};
export const askedOn=(page:string,chats:Conversation[])=>[...asked.get(page)??[]].sort((a,b)=>b[1]-a[1]).flatMap(([id])=>chats.find(row=>row.id===id&&!row.archived)??[]).slice(0,5);
const ago=(page:string,row:Conversation)=>{
  if(row.is_running)return '正在回复';
  const minutes=Math.floor((Date.now()-(asked.get(page)?.get(row.id)??Date.now()))/6e4);
  return minutes<1?'刚刚':minutes<60?`${minutes} 分钟前`:`${Math.floor(minutes/60)} 小时前`;
};

/** 「继续聊」：在输入框里的右边，打字时让开。问过一段直接打开，几段列出来选。 */
export function AskedChats({page,rows,unread,onOpen}:{page:string;rows:Conversation[];/** 有新回复没看的聊天编号 */unread:string;onOpen:(id:string)=>void}) {
  const phone=useSheetMode(),button=useRef<HTMLButtonElement>(null),list=useRef<HTMLDivElement>(null),timer=useRef(0);
  const [open,setOpen]=useState(false),many=rows.length>1;
  useLayoutEffect(()=>{
    const node=button.current!;if(lessMotion())return;
    node.animate([{opacity:0,transform:'translateX(10px)'},{opacity:1,transform:'none'}],{duration:505,delay:120,easing:getComputedStyle(node).getPropertyValue('--ds-spring-soft').trim()||'ease-out',fill:'backwards'});
  },[]);
  useLayoutEffect(()=>{
    const node=list.current;if(!open||!node)return;
    const at=button.current!.getBoundingClientRect();node.style.right=`${Math.max(12,innerWidth-at.right)}px`;node.style.bottom=`${innerHeight-at.top+8}px`;node.showPopover();
    if(!lessMotion())node.animate([{opacity:0,transform:'translateY(5px)'},{opacity:1,transform:'none'}],{duration:160,easing:'cubic-bezier(.2,.8,.2,1)'});
  },[open]);
  useEffect(()=>()=>clearTimeout(timer.current),[]);
  const later=(next:boolean,wait:number)=>{clearTimeout(timer.current);timer.current=window.setTimeout(()=>setOpen(next),wait);};
  useSafeZone(open&&!phone?{key:page,trigger:()=>button.current,panel:()=>list.current,wait:240,close:()=>setOpen(false)}:null);
  const hover=phone||!many?{}:{onPointerEnter:()=>later(true,120),onPointerLeave:()=>clearTimeout(timer.current)};
  const move=(event:React.KeyboardEvent)=>{
    if(event.key==='Escape'&&open){event.preventDefault();event.stopPropagation();setOpen(false);button.current?.focus();return;}
    if(!many||event.key!=='ArrowUp'&&event.key!=='ArrowDown')return;event.preventDefault();
    const items=[...list.current?.querySelectorAll('button')??[]],at=items.indexOf(document.activeElement as HTMLButtonElement);
    if(!open){setOpen(true);requestAnimationFrame(()=>list.current?.querySelector('button')?.focus());return;}
    items[(at+(event.key==='ArrowDown'?1:items.length-1)+items.length)%items.length]?.focus();
  };
  const first=rows[0]!;
  return <div className="asked-chats" {...hover} onKeyDown={move}>
    <button ref={button} type="button" className="asked-chats__go" aria-haspopup={many?true:undefined} aria-expanded={many?open:undefined} aria-label={many?`继续聊，有 ${rows.length} 段`:'继续聊：'+first.title}
      data-tooltip={!many&&!phone?first.title:undefined} onClick={()=>{if(many&&phone)setOpen(!open);else{setOpen(false);onOpen(first.id);}}}>
      <AskArrow size={18} aria-hidden="true"/><span>继续聊</span>{many&&<i>{rows.length}</i>}</button>
    {open&&<div ref={list} popover={phone?'auto':'manual'} className="asked-chats__list" role="group" aria-label="在这里聊过的" onToggle={event=>{if(event.newState==='closed')setOpen(false);}}>
      {rows.map(row=><button key={row.id} type="button" onClick={()=>{setOpen(false);onOpen(row.id);}}><b>{row.title}</b><small>{ago(page,row)}</small>{unread.split(' ').includes(row.id)&&<u title="没看过"/>}</button>)}
    </div>}
  </div>;
}
