import {useCallback,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {X} from '../icons';
import {lessMotion} from '../motion';
import {openModal} from './backStep';
import {useSheetDrag,useSheetMode} from './sheet';
import './dialogPane.css';

export const PaneClose=({onClick}:{onClick:()=>void})=><button type="button" className="pane-tool" aria-label="关闭" title="关闭" autoFocus onClick={onClick}><X size={20}/></button>;

/**
 * 看一样东西用的弹窗：电脑在页面中间，手机从底部升上来，标题栏能往下拖着关。
 * 内容自己写：children 拿到 close，标题栏用 header，手机上的两个大按钮用 footer。
 */
export function DialogPane({label,className='',full=false,busy=false,guard,onClose,header,footer,children}:{
  label:string;className?:string;full?:boolean;busy?:boolean;/** 还有没存的内容时先问一句，返回 false 就不关 */guard?:()=>boolean|Promise<boolean>;onClose:()=>void;
  header:(close:()=>void)=>ReactNode;footer?:ReactNode;children:ReactNode|((close:()=>void)=>ReactNode);
}) {
  const dialog=useRef<HTMLDialogElement>(null),before=useRef(document.activeElement as HTMLElement|null),leaving=useRef(false);
  const [closing,setClosing]=useState(false),sheet=useSheetMode();
  const done=useRef(onClose);useLayoutEffect(()=>{done.current=onClose;});
  useLayoutEffect(()=>{
    const element=dialog.current!,from=before.current;
    openModal(element);
    return()=>{element.close();if(from?.isConnected)from.focus({preventScroll:true});};
  },[]);
  const ask=useRef(guard),asking=useRef(false);useLayoutEffect(()=>{ask.current=guard;});
  const close=useCallback(async()=>{
    if(busy||leaving.current||asking.current)return;
    if(ask.current){asking.current=true;const leave=await ask.current();asking.current=false;if(!leave||leaving.current)return;}
    leaving.current=true;setClosing(true);
    setTimeout(()=>done.current(),lessMotion()?0:sheet?180:150);
  },[busy,sheet]);
  const drag=useSheetDrag(()=>dialog.current,close);
  return <dialog ref={dialog} className={`pane ${className}`} aria-label={label} data-full={full||undefined} data-closing={closing||undefined}
    onCancel={event=>{event.preventDefault();event.stopPropagation();close();}}
    onMouseDown={event=>{
      if(event.target!==event.currentTarget)return;
      const box=event.currentTarget.getBoundingClientRect();
      if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom){event.preventDefault();close();}
    }}>
    <header className="pane__head" {...(sheet?drag:{})}>{header(close)}</header>
    {typeof children==='function'?children(close):children}
    {footer&&<footer className="pane__foot">{footer}</footer>}
  </dialog>;
}
