// 揭晓：先一句话，再出名单。期次公布后第一次打开概览时自动放一次，也能重看。
import {useCallback,useLayoutEffect,useRef,useState} from 'react';
import {openModal} from '../components/backStep';
import {X} from '../icons';
import {lessMotion} from '../motion';
import {WinCard} from './airesultsCase';
import {cx,headcount,TIERS} from './airesultsKit';
import type {AirPeriod,Case} from './airesultsData';
import './airesultsPage.css';

const EASE='cubic-bezier(.22,1,.36,1)'; /* ds-allow: 照定稿 */
export function Show({period,items,mine,onOpen,onClose}:{period:AirPeriod;items:Case[];/** 我自己的成果 */mine:Set<string>;onOpen:(c:Case)=>void;onClose:()=>void}){
 const box=useRef<HTMLDialogElement>(null),[first,setFirst]=useState(()=>!lessMotion()),month=`${Number(period.id.slice(5))} 月`,close=useRef<HTMLButtonElement>(null);
 const list=useCallback(()=>setFirst(false),[]);
 useLayoutEffect(()=>{const from=document.activeElement as HTMLElement|null,element=box.current!;openModal(element);return()=>{element.close();if(from?.isConnected)from.focus({preventScroll:true});};},[]);
 useLayoutEffect(()=>{const element=box.current!;
  if(first){element.animate({opacity:[0,1]},{duration:240});element.querySelector('h2')?.animate([{opacity:0,transform:'translateY(24px) scale(.96)'},{opacity:1,transform:'none'}],{duration:700,easing:EASE});const timer=setTimeout(list,2400);return()=>clearTimeout(timer);}
  element.scrollTop=0;close.current?.focus({preventScroll:true});
  if(!lessMotion())element.querySelectorAll('.aw-win').forEach((card,i)=>card.animate([{opacity:0,transform:'translateY(18px)'},{opacity:1,transform:'none'}],{duration:420,delay:i*55,fill:'backwards',easing:EASE}));
 },[first,list]);
 return <dialog ref={box} className="aw-reveal" aria-label="获奖名单" onCancel={event=>{event.preventDefault();event.stopPropagation();onClose();}}>
  {first?<div className="aw-s0" onClick={list}><p>{month}期</p><h2>{items.length} 项 AI 成果获奖了</h2><button type="button" onClick={list}>点一下看名单</button></div>
  :<><header><b>{month}获奖名单</b><small>{items.length} 项，{headcount(items)} 个人</small><span className="sp"/>{!lessMotion()&&<button type="button" onClick={()=>setFirst(true)}>再放一次</button>}<button ref={close} type="button" aria-label="关闭" onClick={onClose}><X size={18}/></button></header>
   <div>{TIERS.map((name,k)=>{const rows=items.filter(c=>c.tier===k+1);return rows.length>0&&<section key={name}><h3>{name}</h3><div className={cx('aw-wins',`k${k}`)}>{rows.map(c=><WinCard key={c.id} c={c} mine={mine.has(c.id)} onOpen={onOpen}/>)}</div></section>;})}</div></>}
 </dialog>;
}
