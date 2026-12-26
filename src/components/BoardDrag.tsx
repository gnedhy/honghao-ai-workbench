import {useCallback,useEffect,useLayoutEffect,useRef,type CSSProperties,type DragEvent,type ReactNode} from 'react';
import {createPortal,flushSync} from 'react-dom';
import type {LucideIcon} from 'lucide-react';
import './BoardDrag.css';

type PreviewOptions={
  /** 不传时复制原卡片；传入时建一张空卡片，由调用方用 portal 填内容。 */
  blank?:{className:string;width:number};
  onHeight?:(height:number)=>void;
};

const landMs=220;
const ease='cubic-bezier(0.23, 1, 0.32, 1)';
const still=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 改动前后位置不同的卡片从原来的地方滑过去，不跳；列表回到顶部这类大段移动不滑。看板根节点要带 data-drag-board。 */
export function glide(board:Element|null|undefined,change:()=>void) {
  if(!board||still()){flushSync(change);return;}
  const before=new Map(Array.from(board.querySelectorAll('.drag-slot'),slot=>[slot,slot.getBoundingClientRect().top]));
  flushSync(change);
  before.forEach((top,slot)=>{
    if(!slot.isConnected)return;
    slot.getAnimations().forEach(animation=>animation.cancel());
    const shift=top-slot.getBoundingClientRect().top;
    if(Math.abs(shift)>=1&&Math.abs(shift)<=240)slot.animate([{transform:`translateY(${shift}px)`},{transform:'none'}],{duration:landMs,easing:ease});
  });
}

/** 跟手的卡片：与原卡片同宽同高、不倾斜。只负责画面，拖动数据和落点由调用方处理。 */
export function useDragCard() {
  const cleanup=useRef<(()=>void)|null>(null);
  const card=useRef<HTMLElement|null>(null);
  const board=useRef<Element|null>(null);
  const landed=useRef<(()=>void)|null>(null);
  /** 收起手里的卡片；还在滑向落点时，先把落点要做的事做完，拖动结果不会丢。 */
  const stop=useCallback(()=>{
    const finish=landed.current;landed.current=null;finish?.();
    cleanup.current?.();cleanup.current=null;card.current=null;
  },[]);
  useEffect(()=>stop,[stop]);
  const landing=useCallback(()=>landed.current!==null,[]);
  /** 松手后卡片滑到 target 的左上角，到位后执行 done。 */
  const land=useCallback((target:Element|null|undefined,done:()=>void)=>{
    const held=card.current;
    if(!held||!target||still()){done();return;}
    const box=target.getBoundingClientRect();
    held.classList.add('is-landing');
    held.style.transform=`translate3d(${box.left}px, ${box.top}px, 0)`;
    const finish=()=>{clearTimeout(timer);done();};
    // 用定时器收尾：页面切到后台时动画会停，定时器不会。
    const timer=setTimeout(()=>{if(landed.current===finish)glide(board.current,stop);},landMs);
    landed.current=finish;
  },[stop]);
  const start=useCallback((event:DragEvent<HTMLElement>,{blank,onHeight}:PreviewOptions={})=>{
    stop();
    const source=event.currentTarget,rect=source.getBoundingClientRect();
    const preview=blank?document.createElement('article'):source.cloneNode(true) as HTMLElement;
    if(blank)preview.className=blank.className;
    preview.classList.add('drag-card');
    preview.removeAttribute('data-work-id');
    preview.inert=true;
    const width=blank?.width??rect.width;
    preview.style.width=width+'px';
    if(!blank)preview.style.setProperty('--drag-height',rect.height+'px');
    const offsetX=(event.clientX-rect.left)*width/rect.width,offsetY=event.clientY-rect.top;
    // 拖动事件是一顿一顿来的，每一帧追上指针，看起来才顺；追得很快，不会拖沓。
    let x=rect.left,y=rect.top,toX=x,toY=y,last=0,frame=0;
    const place=()=>{preview.style.transform=`translate3d(${x}px, ${y}px, 0)`;};
    const step=(now:number)=>{
      if(landed.current){frame=0;return;}
      const pull=1-Math.exp(-Math.min(now-last,64)/24);last=now;
      x+=(toX-x)*pull;y+=(toY-y)*pull;
      const near=Math.hypot(toX-x,toY-y)<.3;
      if(near){x=toX;y=toY;}
      place();frame=near?0:requestAnimationFrame(step);
    };
    const follow=(pointer:MouseEvent)=>{
      toX=pointer.clientX-offsetX;toY=pointer.clientY-offsetY;
      if(still()){x=toX;y=toY;place();}
      else if(!frame&&!landed.current){last=performance.now();frame=requestAnimationFrame(step);}
    };
    x=toX=event.clientX-offsetX;y=toY=event.clientY-offsetY;place();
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
    card.current=preview;board.current=source.closest('[data-drag-board]');
    cleanup.current=()=>{
      cancelAnimationFrame(frame);
      document.removeEventListener('dragenter',follow,true);
      document.removeEventListener('dragover',follow,true);
      observer?.disconnect();
      preview.remove();
    };
    return {preview,offsetY,height:rect.height};
  },[stop]);
  return {start,stop,land,landing};
}

/** 列的拖动样式：open 是能放、还没对准，target 是正对着，closed 是这张卡片放不进来。 */
export function dropColumnClass(state:'open'|'target'|'closed'|null) {
  return ' drop-column'+(state?' is-'+state:'');
}

/** 卡片外壳：拖走后原位置留同高的灰块；同列换顺序时 target 让它变成插入位置的凹槽。卡片必须留在页面里，否则浏览器不会发出拖动结束事件。 */
export function DragSlot({active,target=false,style,children}:{active:boolean;target?:boolean;style?:CSSProperties;children:ReactNode}) {
  return <div className={'drag-slot'+(active?' is-active':'')+(active&&target?' is-target':'')} style={style}>{children}</div>;
}

/** 能放的列在列头下方显示的提示；对准后平滑撑开成一张卡片高的凹槽。 */
export function DropHint({icon:Icon,hint,active,height}:{icon:LucideIcon;hint:string;active:boolean;height:number}) {
  return <div className={'drop-hint'+(active?' is-active':'')} style={active?{height}:undefined} aria-hidden="true"><Icon size={16} strokeWidth={1.75}/><span>{hint}</span></div>;
}

/** 对准能放的列时，手里卡片的底边多出一行，写松手会发生什么；移开后收回，文字留到淡出结束。 */
/** 和目标列列头的圆点同色。 */
export type DropTone='idle'|'active'|'attention'|'review'|'done';
export function DragCardLabel({card,action}:{card:HTMLElement;action:{icon:LucideIcon;release:string;tone:DropTone}|null}) {
  const last=useRef(action);if(action)last.current=action;
  useLayoutEffect(()=>{card.classList.toggle('is-aimed',Boolean(action));},[card,action]);
  const shown=last.current;if(!shown)return null;
  const Icon=shown.icon;
  return createPortal(<span className="drag-card__label" data-tone={shown.tone}><Icon size={14} strokeWidth={1.75}/>{shown.release}</span>,card);
}
