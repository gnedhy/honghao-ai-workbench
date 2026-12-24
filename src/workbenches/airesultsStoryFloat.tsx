// 案例介绍编辑和成果评审共用：跟随的输入框，和 AI 正在改的边缘光。
import {useEffect,useLayoutEffect,useRef,useState,type CSSProperties,type ReactNode,type RefObject} from 'react';

const calm=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
const WIDE='(min-width: 900px)';
/** 详情页左边放得下输入框；放不下就留在底部。 */
export function useWide(){
 const [wide,setWide]=useState(()=>matchMedia(WIDE).matches);
 useEffect(()=>{const query=matchMedia(WIDE),change=()=>setWide(query.matches);query.addEventListener('change',change);return()=>query.removeEventListener('change',change);},[]);
 return wide;
}
const partOf=(root:HTMLElement,key:string)=>root.querySelector<HTMLElement>(key==='panel'?'.rv-panel':`[data-part="${key}"],[data-card="${key}"]`);

/** 浮在详情页左侧（lane 时放进页面右边留出的一栏），和 anchor 对齐；换位置时用弹簧滑过去，滚动时贴着走，不出窗口。 */
export function Follow({root,anchor,lane,children}:{root:RefObject<HTMLDivElement|null>;/** 空串表示没有选中，停在中间；lane 时停在顶上。 */anchor:string;lane?:boolean;children:ReactNode}){
 const box=useRef<HTMLDivElement>(null),column=useRef<HTMLDivElement>(null),tip=useRef<HTMLSpanElement>(null),want=useRef(anchor);want.current=anchor;
 const wake=useRef<(slide:boolean)=>void>(()=>{});
 useEffect(()=>{
  const panel=box.current!,drawer=root.current!.closest<HTMLElement>(lane?'.air-root':'dialog')!;
  let y=NaN,speed=0,goal=0,frame=0,before=0;
  const paint=()=>{panel.style.transform=`translate3d(0,${y}px,0)`;};
  const measure=()=>{
   const part=want.current?partOf(root.current!,want.current):null,height=panel.offsetHeight,space=innerHeight-height-16;
   const rect=part?.getBoundingClientRect(),middle=rect?rect.top+Math.min(rect.height,96)/2:0;
   const room=column.current?.getBoundingClientRect(),low=room?Math.max(drawer.getBoundingClientRect().top+16,room.top):16;
   goal=Math.max(low,Math.min(space,rect?middle-44:room?low:(innerHeight-height)/2));
   const aim=middle-goal;
   tip.current!.style.opacity=rect&&aim>14&&aim<height-14?'1':'0';
   if(rect)tip.current!.style.top=`${Math.max(16,Math.min(height-16,aim))}px`;
   if(room)Object.assign(panel.style,{left:`${room.left}px`,width:`${room.width}px`});
   else panel.style.left=`${innerWidth-drawer.offsetWidth-panel.offsetWidth-16}px`;
  };
  const step=(now:number)=>{
   const time=Math.min((now-before)/1000,.032);before=now;
   // 临界阻尼稍欠一点：到位时有很轻的回弹
   speed+=((goal-y)*210-speed*24)*time;y+=speed*time;
   if(Math.abs(goal-y)<.3&&Math.abs(speed)<4){y=goal;speed=0;frame=0;paint();return;}
   paint();frame=requestAnimationFrame(step);
  };
  wake.current=slide=>{
   if(!tip.current||!root.current)return;
   const last=goal;measure();
   if(Number.isNaN(y)||calm()){y=goal;speed=0;paint();return;}
   if(!slide)y+=goal-last;
   paint();
   if(!frame&&Math.abs(goal-y)>.3){before=performance.now();frame=requestAnimationFrame(step);}
  };
  // 抽屉在 layout effect 里打开，这里晚一步，才会排在它上面
  panel.showPopover();wake.current(false);
  const scroll=()=>wake.current(false),resize=()=>wake.current(true),watch=new ResizeObserver(resize);
  watch.observe(panel);watch.observe(root.current!);
  drawer.addEventListener('scroll',scroll,true);addEventListener('resize',scroll);
  return()=>{cancelAnimationFrame(frame);watch.disconnect();drawer.removeEventListener('scroll',scroll,true);removeEventListener('resize',scroll);panel.hidePopover();};
 },[root,lane]);
 useLayoutEffect(()=>wake.current(true),[anchor]);
 const panel=<div ref={box} popover="manual" className={'rv-follow'+(lane?' is-lane':'')}><div className="rv-follow__in"><span ref={tip} className="rv-follow__tip" aria-hidden="true"/>{children}</div></div>;
 return lane?<div className="rv-lane" ref={column}>{panel}</div>:panel;
}

type Spot={key:string;top:number;left:number;width:number;height:number;radius:number};
/** 一圈光；放进有定位的容器里，whole 时铺满它。 */
export const Light=({style,whole,leaving}:{style?:CSSProperties;whole?:boolean;leaving?:boolean})=><span className={'rv-glow'+(whole?' is-whole':'')+(leaving?' is-leaving':'')} style={style} aria-hidden="true"><i/><b/></span>;
/** AI 正在改的地方沿内边缘发光；keys 为空表示整页。active 变回 false 后淡出。 */
export function Glow({root,keys,active}:{root:RefObject<HTMLDivElement|null>;keys:string[];active:boolean}){
 const [shown,setShown]=useState(false);const [spots,setSpots]=useState<Spot[]>([]);
 const all=useRef<HTMLDivElement>(null),list=keys.join();
 useEffect(()=>{if(active){setShown(true);return;}const timer=window.setTimeout(()=>setShown(false),600);return()=>window.clearTimeout(timer);},[active]);
 useLayoutEffect(()=>{
  if(!active)return;
  const box=root.current!;
  const measure=()=>{const base=box.getBoundingClientRect();setSpots(list.split(',').flatMap(key=>{const part=key&&partOf(box,key);if(!part)return [];
   const r=part.getBoundingClientRect(),roomy=Boolean(part.dataset.card)||key.startsWith('step:'),out=roomy||part.tagName==='TR'?0:5;
   return [{key,top:r.top-base.top-out,left:r.left-base.left-out,width:r.width+out*2,height:r.height+out*2,radius:parseFloat(getComputedStyle(part).borderTopLeftRadius)||8}];}));};
  measure();const watch=new ResizeObserver(measure);watch.observe(box);return()=>watch.disconnect();
 },[active,list,root]);
 useLayoutEffect(()=>{
  const layer=all.current;if(!shown||list||!layer)return;
  const drawer=root.current!.closest('dialog')!,place=()=>{const r=drawer.getBoundingClientRect();Object.assign(layer.style,{top:`${r.top}px`,left:`${r.left}px`,width:`${r.width}px`,height:`${r.height}px`});};
  layer.showPopover();place();addEventListener('resize',place);return()=>removeEventListener('resize',place);
 },[shown,list,root]);
 if(!shown)return null;
 return list?<>{spots.map(({key,radius,...rect})=><Light key={key} leaving={!active} style={{...rect,borderRadius:radius,'--wide':`${Math.max(7,Math.min(16,rect.height*.18))}px`} as CSSProperties}/>)}</>
  :<div ref={all} popover="manual" className="rv-glowall"><Light whole leaving={!active}/></div>;
}
