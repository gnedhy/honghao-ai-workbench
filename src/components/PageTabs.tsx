import {useLayoutEffect,useRef,type KeyboardEvent,type ReactNode} from 'react';
import {ChevronDown,UsersRound,Bot} from '../icons';
import {WorkbenchOptionMenu} from './WorkbenchMenus';
import {lessMotion} from '../motion';
import './pageTabs.css';

/** 页面顶部的栏目：选中的下面一条短黄线，换栏目时滑过去。 */
export function PageTabs<Id extends string>({label,value,items,onChange}:{label:string;value:Id;items:{id:Id;label:string;badge?:ReactNode;hint?:string}[];onChange:(id:Id)=>void}) {
  const list=useRef<HTMLDivElement>(null),line=useRef<HTMLElement>(null),from=useRef<{x:number;w:number}|null>(null);
  useLayoutEffect(()=>{
    const box=list.current,bar=line.current;if(!box||!bar)return;
    const place=()=>{
      const current=box.querySelector<HTMLElement>('[aria-current]');if(!current)return;
      bar.style.width=`${current.offsetWidth}px`;bar.style.translate=`${current.offsetLeft}px 0`;
    };
    place();
    const current=box.querySelector<HTMLElement>('[aria-current]'),old=from.current;
    from.current=current?{x:current.offsetLeft,w:current.offsetWidth}:null;
    // 黄线先伸到新的那一栏，再把后面收回来
    if(current&&old&&old.x!==current.offsetLeft&&!lessMotion()){
      const x=current.offsetLeft,w=current.offsetWidth,l=Math.min(x,old.x),r=Math.max(x+w,old.x+old.w);
      bar.animate([{translate:`${old.x}px 0`,width:`${old.w}px`,easing:'cubic-bezier(.3,0,.3,1)'},{translate:`${l}px 0`,width:`${r-l}px`,offset:.42,easing:'cubic-bezier(.22,1,.36,1)'},{translate:`${x}px 0`,width:`${w}px`}],{duration:380});
      // 下面的内容跟着往同一个方向挪一点再停下；资料库的内容自己带了这一步
      const body=box.closest('header')?.nextElementSibling;
      if(body&&!body.hasAttribute('data-by'))body.animate([{opacity:0,transform:`translateX(${x>old.x?10:-10}px)`},{opacity:1,transform:'none'}],{duration:220,easing:'cubic-bezier(.22,1,.36,1)'});
    }
    if(current&&(current.offsetLeft<box.scrollLeft||current.offsetLeft+current.offsetWidth>box.scrollLeft+box.clientWidth))box.scrollTo({left:current.offsetLeft-(box.clientWidth-current.offsetWidth)/2,behavior:old&&!lessMotion()?'smooth':'auto'});
    const watch=new ResizeObserver(place);watch.observe(box);
    return()=>watch.disconnect();
  },[value,items.length]);
  const move=(event:KeyboardEvent<HTMLElement>)=>{
    const step=event.key==='ArrowRight'?1:event.key==='ArrowLeft'?-1:0;if(!step)return;
    const buttons=[...event.currentTarget.querySelectorAll('button')];
    event.preventDefault();buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement)+step+buttons.length)%buttons.length]?.focus();
  };
  return <nav className="page-tabs" aria-label={label} onKeyDown={move}><div ref={list}>
    {items.map(item=><button key={item.id} type="button" aria-current={item.id===value?'page':undefined} aria-description={item.hint} onClick={()=>onChange(item.id)}>{item.label}{item.badge}</button>)}
    <i ref={line} aria-hidden="true"/>
  </div></nav>;
}

export type TodoSwitch={value:'team'|'ai';go:(to:'team'|'ai')=>void};
/** 「待办」的标题：点开在团队工作和 AI工作之间换。 */
export function TodoTitle({value,go}:TodoSwitch) {
  const label=value==='team'?'团队工作':'AI工作';
  return <WorkbenchOptionMenu label="切换团队工作和 AI工作" value={value} className="ai-project-menu page-switch"
    display={<><strong>{label}</strong><ChevronDown size={18} aria-hidden="true"/></>}
    options={[{value:'team',label:'团队工作',icon:<UsersRound size={18}/>},{value:'ai',label:'AI工作',icon:<Bot size={18}/>}]}
    onSelect={next=>{if(next!==value)go(next as 'team'|'ai');}}/>;
}
