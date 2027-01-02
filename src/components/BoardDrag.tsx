import {useCallback,useEffect,useRef,type CSSProperties,type DragEvent,type ReactNode} from 'react';
import {lessMotion} from '../motion';
import {MOVE} from './settle';
import {flushSync} from 'react-dom';
import './BoardDrag.css';

type PreviewOptions={
  /** 不传时复制原卡片；传入时建一张空卡片，由调用方用 portal 填内容。 */
  blank?:{className:string;width:number};
  onHeight?:(height:number)=>void;
};

const landMs=MOVE.move.duration;
const still=()=>lessMotion();

/** 改动前后位置不同的卡片从原来的地方滑过去，不跳；列表回到顶部这类大段移动不滑。看板根节点要带 data-drag-board。 */
export function glide(board:Element|null|undefined,change:()=>void) {
  if(!board||still()){flushSync(change);return;}
  const before=new Map(Array.from(board.querySelectorAll('.drag-slot'),slot=>[slot,slot.getBoundingClientRect().top]));
  flushSync(change);
  before.forEach((top,slot)=>{
    if(!slot.isConnected)return;
    slot.getAnimations().forEach(animation=>animation.cancel());
    const shift=top-slot.getBoundingClientRect().top;
    if(Math.abs(shift)>=1&&Math.abs(shift)<=240)slot.animate([{transform:`translateY(${shift}px)`},{transform:'none'}],MOVE.move);
  });
}

/** 跟手的卡片：与原卡片同宽同高；看板的卡片拿起来放大一点，跟着手的左右倾斜，落下时回正。只负责画面，拖动数据和落点由调用方处理。 */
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
    const from=held.style.translate,{rotate,scale}=held.style,to=`${box.left}px ${box.top}px`;
    held.classList.add('is-landing');Object.assign(held.style,{translate:to,rotate:'',scale:''});
    held.animate([{translate:from,rotate:rotate||'0deg',scale:scale||'1'},{translate:to,rotate:'0deg',scale:'1'}],{...MOVE.move,fill:'both'});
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
    // 倾斜跟着左右挪的快慢走，停下来慢慢回正，最多 4 度
    const tilts=preview.classList.contains('wm-card')&&!still();let lean=0,tilt=0,size=1,before=event.clientX;
    const place=()=>{preview.style.translate=`${x}px ${y}px`;};
    const step=(now:number)=>{
      if(landed.current){frame=0;return;}
      const passed=Math.min(now-last,50)/1000,pull=1-Math.exp(-Math.min(now-last,64)/24);last=now;
      x+=(toX-x)*pull;y+=(toY-y)*pull;
      const near=Math.hypot(toX-x,toY-y)<.3;
      if(near){x=toX;y=toY;}
      if(tilts){lean*=Math.exp(-passed*7);tilt+=(lean-tilt)*(1-Math.exp(-passed*14));size+=(1.04-size)*(1-Math.exp(-passed*16));preview.style.rotate=`${tilt}deg`;preview.style.scale=String(size);}
      const calm=!tilts||Math.abs(tilt)<.02&&Math.abs(lean)<.02&&size>1.0398;
      place();frame=near&&calm?0:requestAnimationFrame(step);
    };
    const follow=(pointer:MouseEvent)=>{
      toX=pointer.clientX-offsetX;toY=pointer.clientY-offsetY;
      lean=Math.max(-4,Math.min(4,lean+(pointer.clientX-before)*.16));before=pointer.clientX;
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

/** 和目标列列头的圆点同色。 */
export type DropTone='idle'|'active'|'attention'|'review'|'done';
/** 对准能放的列时，最上面让出一张卡片高的空位，写松手会发生什么。 */
export function DropHint({text,tone,height}:{text:string;tone:DropTone;height:number}) {
  return <div className="drop-hint" data-tone={tone} style={{height}} aria-hidden="true">{text}</div>;
}
