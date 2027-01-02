import {useCallback,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {ChevronLeft,X} from '../icons';
import {lessMotion} from '../motion';
import {openModal} from './backStep';
import {useSheetDrag,useSheetMode} from './sheet';
import './dialogPane.css';
import './window.css';

/**
 * 设置、我的账号、意见反馈用的窗口：电脑在页面中间，手机从底部升上来。
 * 有上一级时左上角是返回，Esc 和手机左滑先回上一级；关之前先问 guard，没保存的内容由它拦下。
 */
export function Window({title,label,className='',busy=false,guard,onBack,onEscape,onClose,restore,plain=false,children}:{
  title:string;label?:string;className?:string;busy?:boolean;guard?:()=>boolean|Promise<boolean>;onBack?:()=>void;
  /** Esc 先做这件事，返回 true 就不再往外退。 */onEscape?:()=>boolean;
  onClose:()=>void;/** 关掉以后光标回到哪里 */restore?:()=>HTMLElement|null;/** 标题栏由里面自己画，拖动用的属性一起交给它 */plain?:boolean;children:ReactNode|((close:()=>void,drag:object)=>ReactNode);
}) {
  const dialog=useRef<HTMLDialogElement>(null),before=useRef(document.activeElement as HTMLElement|null),leaving=useRef(false),asking=useRef(false);
  const [closing,setClosing]=useState(false),sheet=useSheetMode();
  const latest=useRef({onClose,restore});useLayoutEffect(()=>{latest.current={onClose,restore};});
  useLayoutEffect(()=>{
    const element=dialog.current!,from=before.current;
    openModal(element);
    return()=>{element.close();const to=latest.current.restore?.()??from;if(to?.isConnected)to.focus({preventScroll:true});};
  },[]);
  const close=useCallback(async()=>{
    if(busy||leaving.current||asking.current)return;
    asking.current=true;
    try{if(guard&&!await guard())return;}finally{asking.current=false;}
    leaving.current=true;setClosing(true);
    setTimeout(()=>latest.current.onClose(),lessMotion()?0:180);
  },[busy,guard]);
  const drag=useSheetDrag(()=>dialog.current,()=>void close());
  return <dialog ref={dialog} className={`pane window ${className}`} aria-label={label??title} aria-busy={busy||undefined} data-closing={closing||undefined} inert={closing}
    onCancel={event=>{event.preventDefault();event.stopPropagation();if(busy)return;if(onEscape?.())return;if(onBack)onBack();else void close();}}
    onMouseDown={event=>{
      if(event.target!==event.currentTarget)return;
      const box=event.currentTarget.getBoundingClientRect();
      if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom){event.preventDefault();void close();}
    }}>
    {!plain&&<header className="pane__head" {...(sheet?drag:{})}>
      {onBack&&<button type="button" className="pane-tool window__back" data-step-back aria-label="返回" disabled={busy} onClick={onBack}><ChevronLeft size={20}/></button>}
      <b>{title}</b><span className="pane__gap"/>
      <button type="button" className="pane-tool" aria-label="关闭" autoFocus disabled={busy} onClick={()=>void close()}><X size={20}/></button>
    </header>}
    {typeof children==='function'?children(()=>void close(),sheet?drag:{}):children}
  </dialog>;
}
