import {useEffect,useLayoutEffect,useRef,useState,type PointerEvent} from 'react';
import {ChevronLeft,ChevronRight,Download,Minus,Plus,X} from '../icons';
import {lessMotion} from '../motion';
import {flyIn,flyOut,showThumb} from './imageFlight';
import {createLens} from './imageLens';
import {toast} from '../components/Toaster';
import { openModal } from "../components/backStep";

export type PreviewImage={src:string;alt:string};
/** 自己系统里的图直接存下来；别的网站的图浏览器不让直接存，开新窗口给他右键保存。 */
function save({src,alt}:PreviewImage){
  const own=new URL(src,location.href).origin===location.origin||/^(?:data|blob):/.test(src),link=document.createElement('a');
  link.href=src;if(own)link.download=alt||'图片';else{link.target='_blank';link.rel='noopener noreferrer';}
  link.click();if(own)toast('已下载');
}
type Size={w:number;h:number};
import './ImagePreview.css';
/** images 是同一处的其他图片（一项成果、一个会话），有两张以上就能左右切换；onMove 告诉页面现在看的是哪一张。 */
export default function ImagePreview({src:first,alt:firstAlt,images=[],onMove,onClose}:{src:string;alt:string;images?:PreviewImage[];onMove?:(src:string)=>void;onClose:()=>void}) {
  // 打开时定下这一组，之后页面刷新也不会跳到别的图
  const [group]=useState(()=>images.some(item=>item.src===first)?images:[{src:first,alt:firstAlt}]);
  const [at,setAt]=useState(()=>group.findIndex(item=>item.src===first));
  const [start]=useState(at),[zoomed,setZoomed]=useState(false);
  const [lens]=useState(()=>createLens(setZoomed));
  const [box,setBox]=useState<Size>({w:0,h:0});
  const [sizes,setSizes]=useState<Record<number,Size|null>>({});// null 是没加载出来
  const dialog=useRef<HTMLDialogElement>(null),stage=useRef<HTMLDivElement>(null);
  const fingers=useRef(new Map<number,{x:number;y:number}>()),press=useRef({x:0,y:0,blank:false,moved:false});
  const [closing,setClosing]=useState(false);
  const card=()=>stage.current?.querySelector<HTMLElement>('[data-on]')??null;
  const close=()=>{if(closing)return;const on=card();setClosing(true);if(on&&sizes[at])flyOut(on,group[at].src,dialog.current!,zoomed);setTimeout(()=>{dialog.current?.close();onClose();},lessMotion()?0:280);};
  // 原图尺寸知道了才进场，大小一次到位
  const flown=useRef(false),known=Boolean(sizes[at])&&box.w>0;
  const enter=useRef(()=>{});enter.current=()=>{const on=card();if(!known||flown.current||!on)return;flown.current=true;if(at===start)flyIn(on,group[at].src,dialog.current!);};
  useLayoutEffect(()=>enter.current(),[known]);
  useEffect(()=>showThumb,[]);
  // 没放大时往下、往上拖，松手就关；没拖够弹回来
  const pull=useRef(0),tug=(x:number,y:number)=>{const on=card();if(!on)return;pull.current=y;on.style.transform=y?`translate(${x}px,${y}px) scale(${Math.max(.8,1-Math.abs(y)/1400)})`:'';dialog.current!.style.setProperty('--dim',String(Math.max(.35,1-Math.abs(y)/420)));};
  const letGo=()=>{const on=card(),y=pull.current;pull.current=0;dialog.current!.style.removeProperty('--dim');if(!on||!y)return false;if(Math.abs(y)>90){close();return true;}
    const from=on.style.transform;on.style.transform='';if(!lessMotion())on.animate([{transform:from},{transform:'none'}],{duration:482,easing:getComputedStyle(on).getPropertyValue('--ds-spring-soft')||'ease-out'});return true;};
  // 先放完打开的动画，再由近到远一张张解码其他原图；一起解码会让开头卡住
  const [ready,setReady]=useState(()=>new Set([at]));
  useEffect(()=>{
    let live=true;const queue=group.map((_,n)=>n).filter(n=>n!==start).sort((a,b)=>Math.abs(a-start)-Math.abs(b-start));
    const next=()=>{const n=queue.shift();if(!live||n===undefined)return;const image=new Image();image.referrerPolicy='no-referrer';image.src=group[n].src;
      void image.decode().catch(()=>{}).then(()=>{if(live){setReady(old=>new Set(old).add(n));setTimeout(next,30);}});};
    const timer=setTimeout(next,300);return()=>{live=false;clearTimeout(timer);};
  },[group,start]);
  const [fresh,setFresh]=useState(true);// 还没切换过：图片出现得快一点
  const many=group.length>1,wide=box.w>=768;
  const [turn,setTurn]=useState<'left'|'right'>('right');
  const show=(next:number)=>{if(next===at||closing||!group[next])return;setTurn(next>at?'right':'left');lens.drop();setFresh(false);setAt(next);onMove?.(group[next].src);};
  useLayoutEffect(()=>{
    const element=dialog.current!,area=stage.current!,drop=lens.attach(element);
    openModal(element);area.focus({preventScroll:true});
    const measure=()=>setBox({w:area.clientWidth,h:area.clientHeight}),watch=new ResizeObserver(measure);measure();watch.observe(area);
    const wheel=(event:WheelEvent)=>{
      event.preventDefault();
      const strip=(event.target as HTMLElement).closest('[data-strip]');
      if(strip){strip.scrollBy({left:event.deltaY||event.deltaX});return;}
      const delta=event.deltaY*(event.deltaMode===1?33:1);
      if(delta<0||lens.zoomed())lens.by(Math.exp(-Math.max(-160,Math.min(160,delta))*(event.ctrlKey?.01:.002)),event.clientX,event.clientY);
    };
    element.addEventListener('wheel',wheel,{passive:false});
    return ()=>{element.removeEventListener('wheel',wheel);watch.disconnect();drop();element.close();};
  },[lens]);
  const fit=(n:number):Size=>{const own=sizes[n]??{w:1200,h:900},k=Math.min(1,(wide?Math.min(1000,box.w*.78):box.w)/own.w,box.h/own.h);return {w:own.w*k,h:own.h*k};};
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
    else if(lens.zoomed())lens.pan(event.clientX-was.x,event.clientY-was.y);
    else{const x=event.clientX-start.x,y=event.clientY-start.y;if(pull.current||Math.abs(y)>8&&Math.abs(y)>Math.abs(x))tug(x,y);}
  };
  const up=(event:PointerEvent)=>{
    const all=fingers.current,start=press.current,x=event.clientX-start.x;if(!all.delete(event.pointerId)||all.size||lens.zoomed())return;
    if(letGo())return;
    if(event.type==='pointerup'&&Math.abs(x)>40&&Math.abs(x)>2*Math.abs(event.clientY-start.y))show(Math.max(0,Math.min(group.length-1,at-Math.sign(x))));
  };
  return <dialog ref={dialog} aria-label="图片预览" className="reply-image-preview" data-closing={closing} data-zoomed={zoomed||undefined} data-fresh={fresh||undefined}
    onCancel={event=>{event.preventDefault();if(zoomed)lens.aim(1);else close();}}
    onKeyDown={event=>{
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();if(zoomed)lens.aim(1);else close();return;}
      const step={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
      if(!step||(event.target as HTMLElement).closest('input'))return;
      event.preventDefault();event.stopPropagation();if(zoomed)lens.pan(step[0]*-90,step[1]*-90);else if(step[0])show(at+step[0]);}}
    onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
    onClick={event=>{const start=press.current;if(event.detail&&start.blank&&!start.moved&&blank(event.target))close();}}>
    <header data-solid><span aria-live="polite">{many&&`${at+1} / ${group.length}　`}{group[at].alt}</span>
      <button type="button" aria-label="下载" title="下载" onClick={()=>save(group[at])}><Download size={22}/></button>
      <button type="button" aria-label="关闭图片预览" title="关闭" disabled={closing} onClick={close}><X size={22}/></button></header>
    {many&&<button data-solid type="button" className="reply-image-preview__turn" data-side="left" aria-label="上一张" disabled={!at} onClick={()=>show(at-1)}><ChevronLeft size={22}/></button>}
    <div ref={stage} inert={closing} role="region" aria-label="图片，滚轮缩放，放大后可拖动查看" tabIndex={0}>
      {box.w>0&&group.map((item,n)=>{if(n!==at)return null;
        const {w,h}=fit(n);
        return <button key={n} type="button" className="reply-image-preview__card" data-on data-from={fresh?undefined:turn} aria-label={`放大${item.alt}`}
          style={{width:w,height:h,margin:`${-h/2}px 0 0 ${-w/2}px`,opacity:sizes[n]===undefined?0:1}}
          onClick={event=>{if(press.current.moved&&event.detail)return;if(zoomed)lens.aim(1);else if(event.detail)lens.aim(1.8,event.clientX,event.clientY);else lens.aim(1.8);}}>
          {sizes[n]===null?<p role="status">{many?'这张图片没有打开，可以看别的':'图片没有打开，关了再点一次'}</p>
            :<img src={item.src} alt={item.alt} draggable={false} decoding="async" referrerPolicy="no-referrer" onError={()=>setSizes(old=>({...old,[n]:null}))} onLoad={event=>{const {naturalWidth,naturalHeight}=event.currentTarget;setSizes(old=>({...old,[n]:{w:naturalWidth||1200,h:naturalHeight||900}}));}}/>}
        </button>;})}
    </div>
    {many&&<button data-solid type="button" className="reply-image-preview__turn" data-side="right" aria-label="下一张" disabled={at===group.length-1} onClick={()=>show(at+1)}><ChevronRight size={22}/></button>}
    <footer>
      {many&&<div data-solid data-strip inert={zoomed||closing}>{group.map((item,n)=><button key={n} ref={n===at?on=>on?.scrollIntoView({block:'nearest',inline:'nearest'}):undefined} type="button" aria-label={`第 ${n+1} 张`} aria-current={n===at} onClick={()=>show(n)}>{ready.has(n)&&<img src={item.src} alt="" decoding="async" referrerPolicy="no-referrer"/>}</button>)}</div>}
      <div data-solid data-zoom inert={!zoomed||closing} role="toolbar" aria-label="图片缩放">
        <button type="button" aria-label="缩小" title="缩小" onClick={()=>lens.by(1/1.3)}><Minus size={18}/></button>
        <input className="ui-font-range" type="range" min={0} max={100} step="any" defaultValue={0} aria-label="图片缩放比例" onChange={event=>lens.slide(Number(event.target.value))} onPointerUp={lens.slid} onKeyUp={lens.slid} onBlur={lens.slid}/>
        <button type="button" aria-label="放大" title="放大" onClick={()=>lens.by(1.3)}><Plus size={18}/></button>
        <output>100%</output>
      </div>
    </footer>
  </dialog>;
}
