import {useEffect,useLayoutEffect,useRef,useState,type PointerEvent} from 'react';
import {Minus,Plus,RotateCcw,X} from 'lucide-react';
import {ImageStrip} from '../components/ImageStrip';
import {useExitTransition} from '../components/Interaction';
import {flyIn,flyOut} from './imageFlight';
import {createLens} from './imageLens';
import { openModal } from "../components/backStep";

export type PreviewImage={src:string;alt:string};
type Size={w:number;h:number};
const SIDE=4;// 每侧最多露出几张
/** 每张图的位置：电脑上中间一张正对、两侧裁成方图倾斜着排开，手机上左右各一张在屏幕外等着滑进来。 */
function place(d:number,box:Size,cur:Size,own:Size,flow:boolean,zoomed:boolean){
  if(!d||!flow)return {...(d?own:cur),transform:d?`translateX(${d*box.w}px)`:'none',opacity:d?0:1};
  const a=Math.abs(d),s=Math.sign(d),S=Math.min(cur.h*.8,box.w*.27),first=cur.w/2+S*.24,step=Math.max(20,(box.w/2-first-S*.3)/3.4);
  return {w:S,h:S,transform:`translateX(${s*(first+(a-1)*step+(zoomed?box.w*.22:0))}px) translateZ(-120px) rotateY(${-s*62}deg)`,opacity:a>SIDE||zoomed?0:1};
}
/** images 是同一处的其他图片（一项成果、一个会话），有两张以上就能左右切换；onMove 告诉页面现在看的是哪一张。 */
export default function ImagePreview({src:first,alt:firstAlt,images=[],onMove,onClose}:{src:string;alt:string;images?:PreviewImage[];onMove?:(src:string)=>void;onClose:()=>void}) {
  // 打开时定下这一组，之后页面刷新也不会跳到别的图
  const [group]=useState(()=>images.some(item=>item.src===first)?images:[{src:first,alt:firstAlt}]);
  const [at,setAt]=useState(()=>group.findIndex(item=>item.src===first));
  const [zoomed,setZoomed]=useState(false);
  const [lens]=useState(()=>createLens(setZoomed));
  const [box,setBox]=useState<Size>({w:0,h:0});
  const [sizes,setSizes]=useState<Record<number,Size|null>>({});// null 是没加载出来
  const dialog=useRef<HTMLDialogElement>(null),stage=useRef<HTMLDivElement>(null);
  const fingers=useRef(new Map<number,{x:number;y:number}>()),press=useRef({x:0,y:0,blank:false,moved:false});
  const {closing,close:leave}=useExitTransition(()=>{dialog.current?.close();onClose();},'--motion-press-out');
  const card=()=>stage.current?.querySelector<HTMLElement>('[data-on]');
  const close=()=>{const on=card();if(closing)return;if(on&&sizes[at])flyOut(on,group[at].src,dialog.current!,zoomed);leave();};
  // 先放完打开的动画，再由近到远一张张解码其他原图；一起解码会让开头卡住
  const [start]=useState(at),[ready,setReady]=useState(()=>new Set([at]));
  useEffect(()=>{
    let live=true;const queue=group.map((_,n)=>n).filter(n=>n!==start).sort((a,b)=>Math.abs(a-start)-Math.abs(b-start));
    const next=()=>{const n=queue.shift();if(!live||n===undefined)return;const image=new Image();image.referrerPolicy='no-referrer';image.src=group[n].src;
      void image.decode().catch(()=>{}).then(()=>{if(live){setReady(old=>new Set(old).add(n));setTimeout(next,30);}});};
    const timer=setTimeout(next,300);return()=>{live=false;clearTimeout(timer);};
  },[group,start]);
  const [fresh,setFresh]=useState(true);// 还没切换过：图片出现得快一点
  const many=group.length>1,flow=many&&box.w>=768;
  const show=(next:number)=>{if(next===at||closing||!group[next])return;lens.drop();setFresh(false);setAt(next);onMove?.(group[next].src);};
  useLayoutEffect(()=>{
    const element=dialog.current!,area=stage.current!,drop=lens.attach(element);
    openModal(element);area.focus({preventScroll:true});
    const measure=()=>setBox({w:area.clientWidth,h:area.clientHeight}),watch=new ResizeObserver(measure);measure();watch.observe(area);
    const wheel=(event:WheelEvent)=>{
      event.preventDefault();
      const strip=(event.target as HTMLElement).closest('.image-strip')?.querySelector('div');
      if(strip){strip.scrollBy({left:event.deltaY||event.deltaX});return;}
      const delta=event.deltaY*(event.deltaMode===1?33:1);
      if(delta<0||lens.zoomed())lens.by(Math.exp(-Math.max(-160,Math.min(160,delta))*(event.ctrlKey?.01:.002)),event.clientX,event.clientY);
    };
    element.addEventListener('wheel',wheel,{passive:false});
    return ()=>{element.removeEventListener('wheel',wheel);watch.disconnect();drop();element.close();};
  },[lens]);
  // 原图尺寸知道了才进场，免得先按默认尺寸出现再变形
  const known=box.w>0&&Boolean(sizes[start]),flown=useRef(false);
  useLayoutEffect(()=>{const on=card();if(!known||flown.current||!on)return;flown.current=true;if(at===start)flyIn(on,group[at].src,dialog.current!);},[known,at,start,group]);
  const fit=(n:number):Size=>{const own=sizes[n]??{w:1200,h:900},k=Math.min(1,(flow?box.w*.6:box.w-32)/own.w,(box.h-(flow?24:0))/own.h);return {w:own.w*k,h:own.h*k};};
  const blank=(target:EventTarget)=>!(target as HTMLElement).closest('img,button,p,[data-solid]');
  const down=(event:PointerEvent)=>{
    const all=fingers.current;if(event.pointerType==='mouse')all.clear();
    if(!all.size)press.current={x:event.clientX,y:event.clientY,blank:blank(event.target),moved:false};else press.current.moved=true;
    if(stage.current!.contains(event.target as Node))all.set(event.pointerId,{x:event.clientX,y:event.clientY});
  };
  const move=(event:PointerEvent)=>{
    const all=fingers.current,was=all.get(event.pointerId),start=press.current;if(!was)return;
    if(event.pointerType==='mouse'&&!event.buttons){all.clear();return;}
    const before=[...all.values()];all.set(event.pointerId,{x:event.clientX,y:event.clientY});const after=[...all.values()];
    if(Math.hypot(event.clientX-start.x,event.clientY-start.y)>5)start.moved=true;
    if(after.length===2){const gap=([a,b]:{x:number;y:number}[])=>Math.max(1,Math.hypot(a.x-b.x,a.y-b.y));lens.by(gap(after)/gap(before),(after[0].x+after[1].x)/2,(after[0].y+after[1].y)/2);}
    else lens.pan(event.clientX-was.x,event.clientY-was.y);
  };
  const up=(event:PointerEvent)=>{
    const all=fingers.current,start=press.current,x=event.clientX-start.x;if(!all.delete(event.pointerId)||all.size||lens.zoomed())return;
    if(event.type==='pointerup'&&Math.abs(x)>40&&Math.abs(x)>2*Math.abs(event.clientY-start.y))show(Math.max(0,Math.min(group.length-1,at-Math.sign(x)*(flow?Math.max(1,Math.round(Math.abs(x)/160)):1))));
  };
  const cur=fit(at);
  return <dialog ref={dialog} aria-label="图片预览" className="reply-image-preview" data-closing={closing} data-zoomed={zoomed||undefined} data-fresh={fresh||undefined}
    onCancel={event=>{event.preventDefault();if(zoomed)lens.aim(1);else close();}}
    onKeyDown={event=>{
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();if(zoomed)lens.aim(1);else close();return;}
      const step={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
      if(!step||(event.target as HTMLElement).closest('input'))return;
      event.preventDefault();event.stopPropagation();if(zoomed)lens.pan(step[0]*-90,step[1]*-90);else if(step[0])show(at+step[0]);}}
    onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
    onClick={event=>{const start=press.current;if(event.detail&&start.blank&&!start.moved&&blank(event.target))close();}}>
    <button className="icon-button reply-image-preview__close" type="button" aria-label="关闭图片预览" title="关闭" disabled={closing} onClick={close}><X size={20} strokeWidth={1.75} aria-hidden="true"/></button>
    {many&&<span data-solid className="reply-image-preview__count" aria-live="polite">{at+1} / {group.length}</span>}
    <div ref={stage} inert={closing} role="region" aria-label="图片，滚轮缩放，放大后可拖动查看" tabIndex={0}>
      {box.w>0&&group.map((item,n)=>{const d=n-at;if(Math.abs(d)>(flow?SIDE+1:1)||d&&!ready.has(n))return null;
        const {w,h,transform,opacity}=place(d,box,cur,fit(n),flow,zoomed);
        return <button key={n} type="button" className="reply-image-preview__card" data-on={!d||undefined} tabIndex={d?-1:0} aria-hidden={d&&!flow?true:undefined} aria-label={d?`看${item.alt}`:`放大${item.alt}`}
          style={{width:w,height:h,margin:`${-h/2}px 0 0 ${-w/2}px`,transform,opacity:sizes[n]===undefined?0:opacity,zIndex:SIDE+2-Math.abs(d),pointerEvents:opacity?undefined:'none'}}
          onClick={event=>{if(press.current.moved&&event.detail||zoomed)return;if(d)show(n);else if(event.detail)lens.aim(2.2,event.clientX,event.clientY);else lens.aim(2.2);}}>
          {sizes[n]===null?<p role="status">{many?'这张图片加载失败，可以看其他图片。':'图片加载失败，请关闭后重试。'}</p>
            :<img src={item.src} alt={item.alt} draggable={false} decoding="async" referrerPolicy="no-referrer" onError={()=>setSizes(old=>({...old,[n]:null}))} onLoad={event=>{const {naturalWidth,naturalHeight}=event.currentTarget;setSizes(old=>({...old,[n]:{w:naturalWidth||1200,h:naturalHeight||900}}));}}/>}
        </button>;})}
    </div>
    <div data-solid className="reply-image-preview__bar" hidden={!many&&!zoomed} style={{width:`min(${zoomed?384:Math.min(group.length*80+88,728)}px, 100% - 16px)`,height:zoomed?56:70}}>
      {many&&<div inert={zoomed||closing}><ImageStrip images={group.map((item,n)=>({src:ready.has(n)?item.src:undefined,label:item.alt}))} at={at} onPick={show} onStep={step=>show(at+step)}/></div>}
      <div data-zoom inert={!zoomed||closing} role="toolbar" aria-label="图片缩放">
        <button type="button" className="icon-button" aria-label="缩小" title="缩小" onClick={()=>lens.by(1/1.3)}><Minus size={18} strokeWidth={1.75} aria-hidden="true"/></button>
        <input className="ui-font-range" type="range" min={0} max={100} step="any" defaultValue={0} aria-label="图片缩放比例" onChange={event=>lens.slide(Number(event.target.value))} onPointerUp={lens.slid} onKeyUp={lens.slid} onBlur={lens.slid}/>
        <button type="button" className="icon-button" aria-label="放大" title="放大" onClick={()=>lens.by(1.3)}><Plus size={18} strokeWidth={1.75} aria-hidden="true"/></button>
        <output>100%</output>
        <button type="button" className="secondary-button" onClick={()=>{lens.aim(1);stage.current?.focus({preventScroll:true});}}><RotateCcw size={16} strokeWidth={1.75} aria-hidden="true"/>恢复</button>
      </div>
    </div>
  </dialog>;
}
