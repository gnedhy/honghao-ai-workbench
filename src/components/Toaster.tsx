import {useEffect,useLayoutEffect,useRef,useSyncExternalStore} from 'react';
import {createPortal} from 'react-dom';
import {lessMotion} from '../motion';
import {MOVE} from './settle';
import './toaster.css';

/*
 * 轻提示：顶部居中的一个胶囊，一般 3 秒，带按钮 5 秒，鼠标放上去先不收，往上甩就收走。
 * 同时只有一个；上一条还在时来了新的，就在原来的胶囊里换字。「撤销」用黄色退回去表示还剩多久。
 * 就地报错仍写在字段或卡片旁。容器是 popover="manual"，弹窗打开时也显示在最上层。
 */
export type ToastTone='success'|'error'|'info';
export type ToastAction={label:string;onClick:()=>void};
type ToastItem={id:number;message:string;tone:ToastTone;action?:ToastAction;duration:number};

let item:ToastItem|null=null,nextId=1;
const listeners=new Set<()=>void>();
const show=(next:ToastItem|null)=>{item=next;listeners.forEach(listener=>listener());};

export function toast(message:string,options:{tone?:ToastTone;action?:ToastAction;duration?:number}={}) {
  const id=nextId++;message=message.replace(/^([^。]*)。$/,'$1'); // 只有一句时不带句号
  show({id,message,tone:options.tone??'success',action:options.action,duration:options.duration??(options.action?5000:3000)});
  return id;
}
export function dismissToast(id:number) {if(item?.id===id)show(null);}

const subscribe=(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};},snapshot=()=>item;
// 弹窗开着时，它外面的东西都点不动，提示里的「撤销」也一样，所以提示放进最上面那个弹窗里
const home=document.createElement('div');home.style.display='contents';
const settle=()=>{const top=[...document.querySelectorAll('dialog:modal')].at(-1)??document.body;if(home.parentNode===top)return false;top.append(home);return true;};
const HIDE={duration:150,easing:'cubic-bezier(.4,0,1,1)'},spring=()=>getComputedStyle(document.documentElement).getPropertyValue('--ds-spring-soft').trim()||'ease-out';

export function Toaster() {
  const now=useSyncExternalStore(subscribe,snapshot,snapshot),host=useRef<HTMLDivElement>(null),card=useRef<HTMLDivElement>(null);
  const last=useRef<{kids:Node[];width:number}|null>(null),drag=useRef<{y:number}|null>(null),clock=useRef<Animation|null>(null),flung=useRef(false);
  useLayoutEffect(()=>{
    const node=host.current,box=card.current;
    if(!now||!node||!box){last.current=null;return;}
    settle();
    // 重新置顶：排在此刻已打开的弹窗之上
    if(node.matches(':popover-open'))node.hidePopover();
    node.showPopover();
    const from=last.current,calm=lessMotion(),width=box.offsetWidth;
    last.current={kids:[...box.cloneNode(true).childNodes],width};
    const bar=box.querySelector('.ui-toast__undo > i');
    clock.current=bar?bar.animate([{clipPath:'inset(0 0 0 0)'},{clipPath:'inset(0 100% 0 0)'}],{duration:now.duration,fill:'forwards'}):box.animate([{order:0},{order:0}],{duration:now.duration});
    clock.current.onfinish=()=>dismissToast(now.id);
    if(!calm&&from){
      const old=document.createElement('span');old.className='ui-toast__old';old.inert=true;old.append(...from.kids);
      const kids=[...box.children];box.append(old);box.style.overflow='hidden';
      old.animate([{opacity:1,transform:'none'},{opacity:0,transform:'translateY(-10px)'}],{...HIDE,fill:'forwards'}).onfinish=()=>old.remove();
      kids.forEach(kid=>kid.animate([{opacity:0,transform:'translateY(10px)'},{opacity:1,transform:'none'}],{duration:220,easing:'cubic-bezier(.22,1,.36,1)',delay:70,fill:'backwards'}));
      box.animate([{width:`${from.width}px`},{width:`${width}px`}],MOVE.move).onfinish=()=>{box.style.overflow='';};
      // 换得太快时上一条的旧字可能还没收完
      return()=>{old.remove();box.style.overflow='';if(clock.current){clock.current.onfinish=null;clock.current.cancel();}};
    }
    if(!calm)box.animate([{transform:'translateY(-24px) scale(.94)',opacity:0},{transform:'none',opacity:1}],{duration:505,easing:spring()});
    return()=>{if(clock.current){clock.current.onfinish=null;clock.current.cancel();}};
  },[now]);
  // 收走时留一份画面往上淡出
  const shown=Boolean(now);
  useLayoutEffect(()=>{
    const node=host.current,box=card.current;
    if(!shown||!node||!box)return;
    flung.current=false;
    return()=>{
      if(lessMotion()){node.hidePopover();return;}
      const ghost=box.cloneNode(true) as HTMLElement,far=flung.current,lift=box.style.transform||'none';
      ghost.inert=true;ghost.removeAttribute('role');ghost.setAttribute('aria-hidden','true');node.append(ghost);
      ghost.animate([{opacity:1,transform:lift},{opacity:0,transform:far?'translateY(-60px)':'translateY(-14px)'}],{...(far?HIDE:{duration:180}),fill:'forwards'}).onfinish=()=>{ghost.remove();if(!item&&node.matches(':popover-open'))node.hidePopover();};
    };
  },[shown]);
  // 提示还在时弹窗开了或关了，跟着换到现在最上面的那个
  useEffect(()=>{
    if(!shown)return;
    const follow=()=>{const node=host.current;if(settle()&&node){if(node.matches(':popover-open'))node.hidePopover();node.showPopover();}},watch=new MutationObserver(follow);
    watch.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open']});
    return()=>watch.disconnect();
  },[shown]);
  const hold=()=>clock.current?.pause(),go=()=>clock.current?.play();
  const drop=(event:React.PointerEvent)=>{
    const from=drag.current,box=card.current;drag.current=null;
    if(!from||!box||!now)return;
    const by=event.clientY-from.y;
    if(by<-16&&event.type!=='pointercancel'){flung.current=true;dismissToast(now.id);return;}
    box.style.transform='';if(by&&!lessMotion())box.animate([{transform:`translateY(${by>0?by*.2:by}px)`},{transform:'none'}],MOVE.move);
  };
  useEffect(()=>()=>{clock.current?.cancel();},[]);
  const icon=!now?null:now.tone==='error'?'M12 7.800v5M12 16h.01':now.tone==='success'&&!now.action?'m8.500 12.200 2.400 2.400 4.700-5':null,undo=now?.action?.label==='撤销';
  return createPortal(<div ref={host} className="ui-toaster" popover="manual" aria-live="polite">
    {now&&<div ref={card} className="ui-toast" role={now.tone==='error'?'alert':'status'} data-tone={now.tone} data-action={now.action?undo?'undo':'link':undefined}
      onPointerEnter={event=>{if(event.pointerType==='mouse')hold();}} onPointerLeave={go} onFocus={hold} onBlur={go}
      onPointerDown={event=>{if(!(event.target as Element).closest('button')){drag.current={y:event.clientY};event.currentTarget.setPointerCapture(event.pointerId);}}}
      onPointerMove={event=>{if(!drag.current)return;const by=event.clientY-drag.current.y;event.currentTarget.style.transform=`translateY(${by>0?by*.2:by}px)`;}} onPointerUp={drop} onPointerCancel={drop}>
      {icon&&<svg key={`i${now.id}`} viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.500"/><path d={icon}/></svg>}
      <span key={`t${now.id}`}>{now.message}</span>
      {now.action&&<button key={`b${now.id}`} type="button" className={undo?'ui-toast__undo':undefined} onClick={()=>{now.action?.onClick();dismissToast(now.id);}}>{undo?<><span>撤销</span><i aria-hidden="true">撤销</i></>:now.action.label}</button>}
    </div>}
  </div>,home);
}
