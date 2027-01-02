import {useLayoutEffect,useRef,type ReactNode} from 'react';
import {placeMenu} from './place';
import {useBackStep} from './backStep';
import {lessMotion} from '../motion';
import {useSheetMode} from './sheet';
import './popPanel.css';

/** 挨着按钮打开的小面板：改名、哪里要改进、资料和用量。位置和菜单同一套规则。 */
/** 关掉时留一份影子淡出，比打开快 */
function fadeAway(node:HTMLElement,sheet:boolean,closing=false) {
  const width=node.offsetWidth,height=node.offsetHeight,{offsetLeft:left,offsetTop:top}=node;if(!width||lessMotion())return;
  const ghost=node.cloneNode(true) as HTMLElement,scroll=[node,...node.querySelectorAll('*')].map(item=>item.scrollTop),home=node.closest('dialog')??document.body;
  queueMicrotask(()=>{
    if(node.isConnected&&!closing)return;
    const shade=sheet?document.createElement('div'):null;if(shade)Object.assign(shade.style,{position:'fixed',inset:'0',zIndex:'1000',background:'var(--ds-scrim)',pointerEvents:'none'});
    ghost.removeAttribute('popover');ghost.inert=true;Object.assign(ghost.style,{inset:'auto',left:`${left}px`,top:`${top}px`,width:`${width}px`,height:`${height}px`,maxHeight:'none',zIndex:'1001',pointerEvents:'none',transition:'none'});
    if(shade)home.append(shade);home.append(ghost);[ghost,...ghost.querySelectorAll('*')].forEach((item,index)=>{if(scroll[index])item.scrollTop=scroll[index];});
    const leave=(item:HTMLElement,to:PropertyIndexedKeyframes,duration:number)=>void item.animate(to,{duration,fill:'forwards'}).finished.catch(()=>null).then(()=>item.remove());
    leave(ghost,{opacity:0,transform:'scale(.92)'},130);if(shade)leave(shade,{opacity:0},150);
  });
}
export function PopPanel({label,anchor,align,width=360,className='',plain=false,sheet:always=false,onClose,children}:{label:string;/** 不写标题 */plain?:boolean;/** 不写标题的，手机上也从底部升上来 */sheet?:boolean;anchor:()=>Element|null;align?:'l'|'r';width?:number;className?:string;onClose:()=>void;children:ReactNode}) {
  const panel=useRef<HTMLDivElement>(null),close=useRef(onClose);close.current=onClose;
  // 手机上从底部升上来；换图标那种小格子还是挨着按钮
  const sheet=useSheetMode()&&(!plain||always);
  useBackStep(true,onClose);
  const fromBottom=useRef(sheet);fromBottom.current=sheet;
  const place=useRef(()=>{});place.current=()=>{const at=anchor();if(panel.current&&at&&!sheet)placeMenu(panel.current,at,undefined,align);};
  useLayoutEffect(()=>{
    const node=panel.current!;node.addEventListener('beforetoggle',event=>{if(event.newState==='closed'&&node.isConnected)fadeAway(node,fromBottom.current,true);});
    node.showPopover();place.current();
    // 打开前元素还没显示，autoFocus 落不上；有输入框就在这里放光标
    node.querySelector<HTMLElement>('input:not([type])')?.focus({preventScroll:true});
    // 里面的内容变高变矮时重新摆一次
    const size=new ResizeObserver(()=>place.current());size.observe(node);
    // 手机上点暗处只收起面板，不连带点到下面的东西
    const press=(event:PointerEvent)=>{
      if(!fromBottom.current||node.contains(event.target as Node))return;
      const stop=(click:Event)=>{if(!node.matches(':popover-open')){click.preventDefault();click.stopPropagation();}};
      addEventListener('click',stop,{capture:true,once:true});addEventListener('pointerdown',()=>removeEventListener('click',stop,true),{capture:true,once:true});
    };
    document.addEventListener('pointerdown',press,true);
    return()=>{document.removeEventListener('pointerdown',press,true);size.disconnect();fadeAway(node,fromBottom.current);};
  },[]);
  return <div ref={panel} popover="auto" className={`pop-panel ${className}`} role="dialog" aria-label={label} data-sheet={sheet||undefined} style={sheet?undefined:{width}} onToggle={event=>{if(event.target===event.currentTarget&&event.newState==='closed')close.current();}}>
    {!plain&&<h5>{label}</h5>}{children}
  </div>;
}
