import {useLayoutEffect,useRef,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import './sidebarFly.css';

export type FlyRow={key:string;label:string;meta?:string;late?:boolean;fresh?:boolean;running?:boolean;icon?:ReactNode;go:()=>void};
export type FlyGroup={title:string;rows:FlyRow[];empty?:string};

/** 侧栏收起后，停在图标上右边出现的小面板。换到旁边的图标时同一块面板滑过去。 */
export default function SidebarFly({id,top,groups,wide,takeFocus,onClose}:{id:string;top:number;groups:FlyGroup[];wide:boolean;/** 用键盘打开的 */takeFocus:boolean;onClose:(back:boolean)=>void}) {
  const box=useRef<HTMLDivElement>(null);
  const last=useRef<{id:string;top:number;width:number;height:number;copy:HTMLElement}|null>(null);
  useLayoutEffect(()=>{
    const node=box.current;if(!node)return;
    const place=Math.max(12,Math.min(innerHeight-node.offsetHeight-12,top-8)),old=last.current,now={top:place,width:node.offsetWidth,height:node.offsetHeight},calm=matchMedia('(prefers-reduced-motion: reduce)').matches;
    node.style.top=`${place}px`;
    const fresh=[...node.children] as HTMLElement[];
    if(old&&!calm&&(old.id!==id||old.height!==now.height)){
      // 换到旁边的图标：同一块面板滑过去、大小跟着变，旧内容淡掉、新内容淡入
      node.style.overflow='hidden';
      const px=(row:{top:number;width:number;height:number})=>({top:`${row.top}px`,width:`${row.width}px`,height:`${row.height}px`});
      const slide=node.animate([px(old),px(now)],{duration:240,easing:'cubic-bezier(.3,.75,.2,1)'});
      if(old.id!==id){old.copy.style.width=`${old.width}px`;node.append(old.copy);old.copy.animate({opacity:[1,0]},{duration:90,fill:'forwards'});fresh.forEach(item=>item.animate({opacity:[0,1]},{duration:170,delay:80,fill:'backwards',easing:'ease-out'}));}
      const done=()=>{old.copy.remove();node.style.overflow='';};slide.finished.then(done,done);
    }
    const copy=document.createElement('div');copy.className='sidebar-fly__old';copy.inert=true;copy.ariaHidden='true';copy.append(...fresh.map(item=>item.cloneNode(true)));
    last.current={id,...now,copy};
  },[id,top,groups]);
  useLayoutEffect(()=>{if(takeFocus)box.current?.querySelector('button')?.focus();},[takeFocus,top]);
  return createPortal(<div ref={box} className="sidebar-fly" data-wide={wide||undefined} role="group" aria-label={groups[0]?.title} onKeyDown={event=>{
    const all=[...event.currentTarget.querySelectorAll('button')],at=all.indexOf(document.activeElement as HTMLButtonElement);
    if(event.key==='Escape'||event.key==='ArrowLeft'){event.preventDefault();event.stopPropagation();onClose(true);}
    else if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();all[(at+(event.key==='ArrowDown'?1:all.length-1))%all.length]?.focus();}
  }}>{groups.map(group=><section key={group.title}><b>{group.title}</b>{group.rows.map(row=><button key={row.key} type="button" onClick={()=>{onClose(false);row.go();}}>
    {row.icon}<span>{row.label}</span>{row.running?<i className="sidebar-running" role="img" aria-label="正在做"/>:row.fresh?<i className="nav-new" role="img" aria-label="有新回复"/>:row.meta&&<small data-late={row.late||undefined}>{row.meta}</small>}</button>)}
    {!group.rows.length&&<p>{group.empty}</p>}</section>)}</div>,document.querySelector('.app-shell')??document.body);
}
