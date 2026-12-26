import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ChevronLeft,ChevronRight} from 'lucide-react';

export type StripImage={src?:string;label:string;/** 角上的小字，如「补充」。 */tag?:string};
const STEP=80;// 小图宽 72px 加间距 8px
/** 一排小图，正在看的那张总在可见的位置，也能左右滑。给了 onStep 时两端的按钮换上一张、下一张；没给时放不下才出现，用来翻页。 */
export function ImageStrip({images,at,onPick,onStep}:{images:StripImage[];at:number;onPick:(n:number)=>void;onStep?:(step:number)=>void}){
 const box=useRef<HTMLDivElement>(null),strip=useRef<HTMLDivElement>(null);const [over,setOver]=useState(false);const [end,setEnd]=useState({left:true,right:false});
 const look=()=>{const s=strip.current!;const left=s.scrollLeft<2,right=s.scrollLeft+s.clientWidth>s.scrollWidth-2;setEnd(old=>old.left===left&&old.right===right?old:{left,right});};
 useLayoutEffect(()=>{const run=()=>{setOver(images.length*STEP-8>box.current!.clientWidth);look();},watch=new ResizeObserver(run);run();watch.observe(box.current!);watch.observe(strip.current!);return()=>watch.disconnect();},[images.length]);
 useEffect(()=>{const s=strip.current!,left=at*STEP;if(left<s.scrollLeft||left+72>s.scrollLeft+s.clientWidth)s.scrollTo({left:left-(s.clientWidth-72)/2});},[at,over]);
 const page=(step:number)=>{const s=strip.current!;s.scrollBy({left:step*Math.max(1,Math.floor((s.clientWidth+8)/STEP))*STEP});};
 const turn=(step:number,label:string,off:boolean,I:typeof ChevronLeft)=>(onStep||over)&&<button type="button" className="icon-button" aria-label={label} title={label} disabled={off} onClick={()=>onStep?onStep(step):page(step)}><I size={18} strokeWidth={1.75} aria-hidden="true"/></button>;
 return <div className="image-strip" ref={box}>{turn(-1,onStep?'上一张':'前面的图片',onStep?!at:end.left,ChevronLeft)}
  <div ref={strip} onScroll={look}>{images.map((image,n)=><button key={n} type="button" aria-pressed={n===at} aria-label={image.label} onClick={()=>onPick(n)}>{image.src&&<img src={image.src} alt="" decoding="async" referrerPolicy="no-referrer"/>}{image.tag&&<small aria-hidden="true">{image.tag}</small>}</button>)}</div>
  {turn(1,onStep?'下一张':'后面的图片',onStep?at===images.length-1:end.right,ChevronRight)}</div>;
}
