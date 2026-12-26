import {useCallback,useEffect,useRef,type CSSProperties,type DragEvent,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import type {LucideIcon} from 'lucide-react';
import './BoardDrag.css';

type PreviewOptions={
  /** 不传时复制原卡片；传入时建一张空卡片，由调用方用 portal 填内容。 */
  blank?:{className:string;width:number};
  onHeight?:(height:number)=>void;
};

/** 跟手的卡片：与原卡片同宽同高、不倾斜。只负责画面，拖动数据和落点由调用方处理。 */
export function useDragCard() {
  const cleanup=useRef<(()=>void)|null>(null);
  const stop=useCallback(()=>{cleanup.current?.();cleanup.current=null;},[]);
  useEffect(()=>stop,[stop]);
  const start=useCallback((event:DragEvent<HTMLElement>,{blank,onHeight}:PreviewOptions={})=>{
    stop();
    const card=event.currentTarget,rect=card.getBoundingClientRect();
    const preview=blank?document.createElement('article'):card.cloneNode(true) as HTMLElement;
    if(blank)preview.className=blank.className;
    preview.classList.add('drag-card');
    preview.removeAttribute('data-work-id');
    preview.inert=true;
    const width=blank?.width??rect.width;
    preview.style.width=width+'px';
    if(!blank)preview.style.height=rect.height+'px';
    const offsetX=(event.clientX-rect.left)*width/rect.width,offsetY=event.clientY-rect.top;
    const follow=(pointer:MouseEvent)=>{preview.style.transform=`translate3d(${pointer.clientX-offsetX}px, ${pointer.clientY-offsetY}px, 0)`;};
    follow(event.nativeEvent);
    // 浏览器自带的拖动图像换成透明的，只显示跟手卡片。
    const image=document.createElement('canvas');
    image.width=image.height=1;
    preview.append(image);
    document.body.append(preview);
    event.dataTransfer.setDragImage(image,0,0);
    const observer=onHeight?new ResizeObserver(()=>onHeight(preview.offsetHeight)):null;
    observer?.observe(preview);
    document.addEventListener('dragenter',follow,true);
    document.addEventListener('dragover',follow,true);
    cleanup.current=()=>{
      document.removeEventListener('dragenter',follow,true);
      document.removeEventListener('dragover',follow,true);
      observer?.disconnect();
      preview.remove();
    };
    return {preview,offsetY,height:rect.height};
  },[stop]);
  return {start,stop};
}

/** 对准能放的列时，接在手里卡片顶部的「松开…」；移开后不渲染即消失。 */
export function DragCardLabel({card,icon:Icon,label}:{card:HTMLElement;icon:LucideIcon;label:string}) {
  return createPortal(<span className="drag-card__label"><Icon size={18} strokeWidth={1.75}/><span>{label}</span></span>,card);
}

/** 列的拖动样式：open 是能放、还没对准，target 是正对着。 */
export function dropColumnClass(state:'open'|'target'|null) {
  return ' drop-column'+(state?' is-'+state:'');
}

/** 卡片外壳：拖走后原位置留同高的灰块；同列换顺序时 target 让它变成插入位置的黄色空位。卡片必须留在页面里，否则浏览器不会发出拖动结束事件。 */
export function DragSlot({active,target=false,style,children}:{active:boolean;target?:boolean;style?:CSSProperties;children:ReactNode}) {
  return <div className={'drag-slot'+(active?' is-active':'')+(active&&target?' is-target':'')} style={style}>{children}</div>;
}

/** 能放的列在列头下方显示的提示；对准后换成一张卡片高的空位。 */
export function DropHint({icon:Icon,label,active,height}:{icon:LucideIcon;label:string;active:boolean;height:number}) {
  if(active)return <div className="drop-hint is-active" style={{height}} aria-hidden="true"/>;
  return <div className="drop-hint" aria-hidden="true"><Icon size={18} strokeWidth={1.75}/><span>{label}</span></div>;
}
