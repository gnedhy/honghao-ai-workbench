import {useEffect,useRef,useState,type RefObject} from 'react';
import {fetchAIUsage} from '../api';
import type {AIUsage} from '../types';
import {Settings,User} from '../icons';
import {useGhost} from './ghost';
import {moveMenuFocus} from './WorkbenchMenus';
import './accountPanel.css';

const short=(value:number)=>value.toLocaleString('zh-CN',{notation:'compact',maximumFractionDigits:value<1e5?1:0});
let last:{actor:string;usage:AIUsage}|null=null;

/** 点头像：近 30 天的用量，往下是我的账号、设置 */
export function AccountPanel({actor,tasks,trigger,onProfile,onSettings,onClose}:{actor:string;tasks:boolean;trigger:RefObject<HTMLButtonElement|null>;onProfile:()=>void;onSettings:()=>void;onClose:()=>void}) {
  const [usage,setUsage]=useState(last?.actor===actor?last.usage:null),[failed,setFailed]=useState(false),root=useRef<HTMLDivElement>(null);
  useGhost(root,'translateY(8px) scale(.97)');
  useEffect(()=>{
    const stop=new AbortController();
    fetchAIUsage('30',actor,stop.signal).then(value=>{last={actor,usage:value};setUsage(value);},()=>{if(!stop.signal.aborted)setFailed(true);});
    return()=>stop.abort();
  },[actor]);
  const runs=new Map(usage?.activity.map(day=>[day.date,day.runs])),end=usage?new Date(`${usage.today}T00:00:00Z`):null;
  const days=Array.from({length:30},(_,index)=>{if(!end)return 0;const day=new Date(end);day.setUTCDate(end.getUTCDate()-29+index);return runs.get(day.toISOString().slice(0,10))??0;}),peak=Math.max(1,...days);
  const facts:[string,number|undefined][]=tasks?[['聊天',usage?.chats],['AI 做的事',usage?.work],['验收了',usage?.accepted_tasks],['用量',usage?.tokens]]:[['聊天',usage?.chats],['用的天数',usage?.active_days],['用量',usage?.tokens]];
  return <div ref={root} className="account-panel" role="menu" aria-label="账户操作" onKeyDown={event=>{
    if(event.key==='Escape'||event.key==='Tab'){if(event.key==='Escape'){event.preventDefault();event.stopPropagation();}onClose();trigger.current?.focus();return;}
    moveMenuFocus(event,'[role=menuitem]');
  }} onClickCapture={event=>{if((event.target as Element).closest('[role=menuitem]'))trigger.current?.focus();}}>
    <div className="account-panel__head"><b>AI 使用情况</b><span>{failed&&!usage?'没有读出来，稍后再看':'近 30 天'}</span></div>
    <dl>{facts.map(([label,value])=><div key={label}><dd>{value===undefined?'–':label==='用量'?short(value):value.toLocaleString('zh-CN')}</dd><dt>{label}</dt></div>)}</dl>
    <div className="account-panel__bars" role="img" aria-label="近 30 天每天的使用次数">{days.map((value,index)=><i key={index} data-none={!value||undefined} style={{height:value?`${14+value/peak*86}%`:undefined}}/>)}</div>
    <button role="menuitem" type="button" autoFocus onClick={onProfile}><User size={20}/><span>我的账号</span><small>权限、密码</small></button>
    <button role="menuitem" type="button" onClick={onSettings}><Settings size={20}/><span>设置</span><small>外观、记忆</small></button>
  </div>;
}
