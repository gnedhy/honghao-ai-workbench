import {useEffect,useLayoutEffect,useRef,type CSSProperties,type ReactNode} from 'react';
import {lessMotion} from '../motion';
import {openModal} from './backStep';
import {placeMenu} from './place';
import {useSheetDrag,useSheetMode} from './sheet';
import {SPRING} from './settle';
import './pop.css';

/** 最近点的是哪个按钮：小窗口从那里长出来，菜单里点的算在菜单的按钮上。 */
let pressed:{element:Element;box:DOMRect;at:number}|null=null;
const remember=(target:EventTarget|null)=>{
  const element=target instanceof Element?target.closest('button,summary,a,[role=button],label,input'):null;
  if(!element)return;
  const menu=element.closest('[popover]')?.closest('details')?.querySelector('summary');
  pressed={element:menu??element,box:(menu??element).getBoundingClientRect(),at:performance.now()};
};
document.addEventListener('pointerdown',event=>remember(event.target),true);
document.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' ')remember(document.activeElement);else if(event.key==='Escape')pressed=null;},true);
export type Anchor={getBoundingClientRect:()=>DOMRect;closest:(selector:string)=>Element|null};
export function lastPressed():Anchor|null {
  if(!pressed||performance.now()-pressed.at>60000)return null;
  const {element,box}=pressed;
  return {getBoundingClientRect:()=>{const now=element.isConnected?element.getBoundingClientRect():null;return now?.width?now:box;},closest:selector=>element.closest(selector)};
}

/** 按钮在正被往下拖的面板里：面板马上弹回去，小窗口按弹回以后的位置摆，不跟着跑出屏幕。 */
function settled(anchor:Anchor):Anchor {
  const sheet=anchor.closest('[data-pulled]') as HTMLElement|null;
  if(!sheet)return anchor;
  sheet.style.translate='';
  return {closest:selector=>anchor.closest(selector),getBoundingClientRect:()=>{const box=anchor.getBoundingClientRect(),down=parseFloat(getComputedStyle(sheet).translate.split(' ')[1])||0;return new DOMRect(box.x,box.y-down,box.width,box.height);}};
}

/** 收起时留一份画面淡出，外面可以直接把它拿掉。 */
function leave(element:HTMLDialogElement,sheet:boolean) {
  if(lessMotion())return;
  const ghost=element.cloneNode(true) as HTMLElement,box=element.getBoundingClientRect();
  ghost.removeAttribute('open');ghost.setAttribute('popover','manual');ghost.inert=true;ghost.setAttribute('aria-hidden','true');ghost.dataset.leaving='';
  Object.assign(ghost.style,{inset:'auto',left:`${box.left}px`,top:`${box.top}px`,bottom:'auto',width:`${box.width}px`,height:`${box.height}px`,maxHeight:'none',margin:'0'});
  document.body.append(ghost);ghost.showPopover();
  const gone=()=>ghost.remove(),end=ghost.animate(sheet?[{transform:'none'},{transform:'translateY(100%)'}]:[{opacity:1,transform:'none'},{opacity:0,transform:'scale(.92)'}],sheet&&element.classList.contains('bell-sheet')?SPRING.close:{duration:sheet?180:130,easing:sheet?'ease-in':'linear'});
  end.onfinish=gone;end.oncancel=gone;
}

/**
 * 从刚点的按钮旁边长出来的小窗口：确认一件事、填一两格。
 * 手机上 sheet 的从底部升上来，其余和电脑一样挨着按钮。
 */
export function Pop({label,labelledBy,describedBy,role,width,sheet=false,busy=false,className='',at,clear,middle=false,onClose,children}:{
  /** 不能被盖住的那块内容，写选择器 */clear?:string;
  /** 放在页面正中，不挨着按钮 */middle?:boolean;
  /** 从哪里长出来；不给就是刚点的那个按钮 */at?:Element|null;
  label?:string;labelledBy?:string;describedBy?:string;role?:'alertdialog';width:number;sheet?:boolean;busy?:boolean;className?:string;onClose:()=>void;children:ReactNode;
}) {
  const dialog=useRef<HTMLDialogElement>(null),before=useRef(document.activeElement as HTMLElement|null),phone=useSheetMode(),bottom=sheet&&phone,anchor=useRef<Anchor|null>(middle?null:at??lastPressed());
  useEffect(()=>{
    const element=dialog.current!,from=before.current;
    openModal(element);
    return()=>{element.close();if(from?.isConnected)from.focus({preventScroll:true});};
  },[]);
  // 退场画面要趁窗口还在页面上时量位置，等拿掉以后量出来都是 0
  useLayoutEffect(()=>{const element=dialog.current!,at=performance.now();return()=>{if(performance.now()-at>60&&element.open)leave(element,element.hasAttribute('data-bottom'));};},[]);
  useLayoutEffect(()=>{
    const element=dialog.current!;
    if(anchor.current)anchor.current=settled(anchor.current);
    if(bottom){for(const key of ['left','top','bottom','maxHeight','overflowY','transformOrigin'] as const)element.style[key]='';return;}
    const place=()=>{
      if(!element.open)return;
      const from=anchor.current;
      if(from)placeMenu(element,from as unknown as Element,8,undefined,clear?from.closest(clear):null);
      else Object.assign(element.style,{left:`${(innerWidth-element.offsetWidth)/2}px`,top:`${Math.max(12,(innerHeight-element.offsetHeight)/2)}px`,bottom:'auto'});
    };
    const frame=requestAnimationFrame(place),watch=new ResizeObserver(place);
    queueMicrotask(place);watch.observe(element);window.addEventListener('resize',place);
    return()=>{cancelAnimationFrame(frame);watch.disconnect();window.removeEventListener('resize',place);};
  },[bottom,clear]);
  const close=()=>{if(!busy)onClose();},drag=useSheetDrag(()=>dialog.current,close);
  return <dialog ref={dialog} className={`pop ${className}`} role={role} aria-label={label} aria-labelledby={labelledBy} aria-describedby={describedBy} data-bottom={bottom||undefined} style={{'--pop-w':`${width}px`} as CSSProperties}
    onCancel={event=>{event.preventDefault();event.stopPropagation();close();}}
    onKeyDown={event=>{if(event.key!=='Escape')return;event.stopPropagation();if(!event.defaultPrevented&&!event.nativeEvent.isComposing){event.preventDefault();close();}}}
    onMouseDown={event=>{
      if(event.target!==event.currentTarget)return;
      const box=event.currentTarget.getBoundingClientRect();
      if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom){event.preventDefault();close();}
    }}>
    {bottom&&<div className="pop__grip" {...drag}/>}
    {children}
  </dialog>;
}

/** 小窗口：一行标题，下面是内容，最下面并排两个按钮。 */
export function Panel({title,width=360,busy,bare,at,clear,onClose,children,className=''}:{title:string;/** 里面自己有小标题时，不再写一遍大标题 */bare?:boolean;at?:Element|null;clear?:string;width?:number;busy?:boolean;onClose:()=>void;children:ReactNode;className?:string}) {
  return <Pop label={title} width={width} sheet busy={busy} at={at} clear={clear} onClose={onClose} className={`pop--panel ${className}`}>{!bare&&<h2>{title}</h2>}{children}</Pop>;
}
export const PanelButtons=({children}:{children:ReactNode})=><div className="pop__pair">{children}</div>;
