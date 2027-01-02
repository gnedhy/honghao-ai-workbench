import {useCallback,useRef,useState,type ReactNode} from 'react';
import {lessMotion} from '../motion';
import {MOVE} from './settle';
import './rolling.css';

const wait=(ms:number)=>new Promise(done=>setTimeout(done,ms));
/** 提交用的按钮：点了转圈，成了打个勾再往下走，没成晃一下、字还原，可以再试。 */
export function DoneButton({children,onDo,onDone,disabled,className='is-main'}:{children:ReactNode;/** 成没成 */onDo:()=>Promise<boolean>;/** 打完勾以后 */onDone?:()=>void;disabled?:boolean;className?:string}) {
  const [state,setState]=useState<''|'busy'|'done'>(''),busy=useRef(false),button=useRef<HTMLButtonElement>(null);
  const press=async()=>{
    if(busy.current)return;busy.current=true;setState('busy');const calm=lessMotion();
    const [done]=await Promise.all([onDo().catch(()=>false),calm?null:wait(320)]);
    if(done){setState('done');await wait(calm?0:460);onDone?.();if(onDone)return;}
    else if(!calm)button.current?.animate([0,-7,6,-4,2,0].map(x=>({transform:`translateX(${x}px)`})),{duration:340});
    busy.current=false;if(button.current?.isConnected)setState('');
  };
  const mark=useCallback((node:HTMLElement|null)=>{
    if(!node||lessMotion())return;const icon=node.firstElementChild!;
    if(state==='busy'){node.animate([{opacity:0,transform:'scale(.6)'},{opacity:1,transform:'none'}],{...MOVE.show,fill:'both'});icon.animate([{rotate:'0deg'},{rotate:'360deg'}],{duration:800,iterations:Infinity});}
    else{const path=icon.querySelector('path')!,length=path.getTotalLength();path.style.strokeDasharray=String(length);node.animate([{scale:.7},{scale:1}],MOVE.back);path.animate([{strokeDashoffset:length},{strokeDashoffset:0}],{...MOVE.show,fill:'both'});}
  },[state]);
  const word=useCallback((node:HTMLElement|null)=>{if(state==='busy'&&node&&!lessMotion())node.animate([{opacity:1,transform:'none'},{opacity:0,transform:'scale(.9)'}],{...MOVE.hide,fill:'forwards'});},[state]);
  return <button ref={button} type="button" className={'done-button '+className} disabled={disabled&&!state} aria-busy={Boolean(state)||undefined} onClick={()=>void press()}>
    <span key={state?'off':'on'} ref={word} style={state?{opacity:0}:undefined}>{children}</span>
    {state&&<i key={state} ref={mark}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={state==='busy'?'M12 4a8 8 0 1 1-8 8':'M5.5 12.5l4.2 4.2 8.8-9.2'}/></svg></i>}
  </button>;
}
