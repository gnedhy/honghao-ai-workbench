import {lessMotion} from '../motion';
/** 大图预览的放大：目标值立刻变，画面每帧追过去；比例和位置同步追，鼠标下的那一点不会漂。
 * root 里 [role=region] 是放图的区域，[data-on] img 是正在看的图，[data-zoom] 里是滑条和百分比。 */
export function createLens(onZoom:(on:boolean)=>void){
 const now={k:1,x:0,y:0},to={k:1,x:0,y:0};let root:HTMLElement|null=null,img:HTMLImageElement|null=null,raf=0,last=0,on=false,sliding=false,max=6;
 const $=<T extends Element>(selector:string)=>root!.querySelector<T>(selector)!;
 // 动的时候交给显卡缩放，停下来再按最终大小画清楚
 const place=(done:boolean)=>{if(!img)return;img.style.willChange=done?'':'transform';img.style.transform=done&&now.k===1?'':`translate(${now.x}px,${now.y}px) scale(${now.k})`;};
 const drop=()=>{cancelAnimationFrame(raf);raf=0;Object.assign(now,{k:1,x:0,y:0});Object.assign(to,now);place(true);img=null;};
 // 图边最多拖回没放大时的边框处
 const hold=()=>{const w=img!.offsetWidth*(to.k-1)/2,h=img!.offsetHeight*(to.k-1)/2;to.x=Math.max(-w,Math.min(w,to.x));to.y=Math.max(-h,Math.min(h,to.y));};
 const tick=(time:number)=>{const f=1-Math.exp(-Math.min(120,Math.max(1,time-last))/85);last=time;
  for(const key of ['k','x','y'] as const)now[key]+=(to[key]-now[key])*f;
  const done=Math.abs(to.k-now.k)<.001&&Math.abs(to.x-now.x)<.2&&Math.abs(to.y-now.y)<.2;if(done)Object.assign(now,to);place(done);
  {const range=$<HTMLInputElement>('[data-zoom] input'),at=Math.log(now.k)/Math.log(max),text=`${Math.round(now.k*100)}%`;range.style.setProperty('--at',String(at));range.setAttribute('aria-valuetext',text);if(!sliding)range.value=String(at*100);$('[data-zoom] output').textContent=text;}
  raf=done?0:requestAnimationFrame(tick);};
 const run=()=>{if(lessMotion())Object.assign(now,to);if(!raf){last=performance.now();raf=requestAnimationFrame(tick);}};
 const lens={
  attach:(element:HTMLElement)=>{root=element;return drop;},
  drop,
  zoomed:()=>on,
  /** x、y 是屏幕上不动的那一点；不给就以图片区域的中间为准。 */
  aim:(k:number,x?:number,y?:number)=>{const next=$<HTMLImageElement>('[data-on] img');if(next!==img){drop();img=next;}if(!img?.naturalWidth)return;
   max=Math.max(6,2*img.naturalWidth/img.offsetWidth);k=Math.min(max,k);if(k<1.02)k=1;
   const box=$('[role=region]').getBoundingClientRect(),px=x===undefined?0:x-box.left-box.width/2,py=y===undefined?0:y-box.top-box.height/2,f=k/to.k;
   to.x=px-(px-to.x)*f;to.y=py-(py-to.y)*f;to.k=k;if(k===1)to.x=to.y=0;else hold();
   if(on!==k>1){on=k>1;onZoom(on);}run();},
  by:(f:number,x?:number,y?:number)=>lens.aim(to.k*f,x,y),
  /** 滑条的 0～100；拖动时不回写滑条的位置。 */
  slide:(value:number)=>{sliding=true;lens.aim(Math.max(1.021,max**(value/100)));},
  slid:()=>{sliding=false;if(to.k<1.03)lens.aim(1);},
  pan:(x:number,y:number)=>{if(!on||!img)return;to.x+=x;to.y+=y;hold();run();},
 };
 return lens;
}
