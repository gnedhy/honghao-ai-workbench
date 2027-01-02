import {useCallback,useMemo,useRef,useState} from 'react';
import {DiscardChangesDialog} from '../components/Interaction';
import {toast} from '../components/Toaster';
import {Dialog} from './frame';
import type {Guard,Stack,Sub} from './ui';

/** 窗口里一层层点进去的页，和「没保存就离开」的询问。 */
export function useStackHost(initial:Sub[]=[]) {
  const [subs,setSubs]=useState(initial),[busy,setBusyState]=useState(false),[asking,setAsking]=useState<{text?:string;save?:boolean;answer:(leave:boolean|'save')=>void}|null>(null);
  const guard=useRef<Guard|null>(null),running=useRef(false);
  /** 能不能离开：正在保存不行；有没保存的先问。 */
  const ready=useCallback(async()=>{
    if(running.current||guard.current?.busy)return false;
    const current=guard.current;
    if(!current?.dirty)return true;
    const leave=await new Promise<boolean|'save'>(answer=>setAsking({text:current.text,save:!!current.save,answer}));
    setAsking(null);
    if(leave==='save')return !!await current.save?.();
    if(leave)current.discard();
    return leave;
  },[]);
  const leave=useCallback((action:()=>void)=>{void ready().then(ok=>{if(ok)action();});},[ready]);
  const setGuard=useCallback((next:Guard|null)=>{guard.current=next;},[]);
  const setBusy=useCallback((next:boolean)=>{running.current=next;setBusyState(next);},[]);
  const stack=useMemo<Stack>(()=>({
    top:subs.at(-1),busy,leave,setGuard,setBusy,
    push:sub=>setSubs(current=>[...current,sub]),
    pop:force=>{const back=()=>setSubs(current=>current.slice(0,-1));if(force||guard.current?.keep&&!running.current)back();else leave(back);},
    rename:title=>setSubs(current=>current.map((sub,at)=>at===current.length-1?{...sub,title}:sub)),
    replace:sub=>setSubs(current=>[...current.slice(0,-1),sub]),
  }),[subs,busy,leave,setGuard,setBusy]);
  const confirmation=asking&&(asking.save?<Dialog title="离开前保存？" note="修改尚未保存，离开后将丢失。" onClose={()=>asking.answer(false)} acts={<><button type="button" className="sx-btn" onClick={()=>asking.answer(true)}>不保存</button><button type="button" className="sx-btn is-main" autoFocus onClick={()=>asking.answer('save')}>保存</button></>}/>:<DiscardChangesDialog description={asking.text??'离开后，本页未保存的修改将不会保留。'} onCancel={()=>asking.answer(false)} onDiscard={()=>asking.answer(true)}/>);
  return {stack,subs,setSubs,ready,confirmation};
}

const waiting=new Set<()=>void>();
window.addEventListener('pagehide',()=>waiting.forEach(run=>run()));
/** 先在页面上做掉，5 秒里能撤销；时间过了才真的去做。 */
export function undoable(message:string,commit:()=>void,undo:()=>void) {
  let open=true;
  const run=()=>{if(!open)return;open=false;waiting.delete(run);clearTimeout(timer);commit();};
  const timer=setTimeout(run,5200);
  waiting.add(run);
  toast(message,{action:{label:'撤销',onClick:()=>{if(!open)return;open=false;waiting.delete(run);clearTimeout(timer);undo();}}});
}
export const say=(message:string)=>{toast(message);};
export const sayBad=(message:string)=>{toast(message,{tone:'error'});};
export const reasonOf=(error:unknown,fallback:string)=>error instanceof Error&&error.message&&!(error instanceof TypeError)?error.message:fallback;
