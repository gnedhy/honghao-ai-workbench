import {useEffect,useRef} from 'react';

/** 悬停弹出的浮层都用它收起：触发的按钮和浮层连成一整片，鼠标在里面走多慢、停多久都不收，出去了才收。 */
export type HoverLayer={
  /** 换了一个浮层就换一个值 */key:string;
  trigger:()=>Element|null|undefined;panel:()=>Element|null|undefined;
  /** 出了这一片，等多少毫秒再收 */wait:number;
  /** 紧挨着的别的触发按钮：朝着浮层走时路过不算，停在上面才让给它 */others?:string;
  close:()=>void;
};
type Point=[number,number];
const turn=(a:Point,b:Point,p:Point)=>(b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]);
const half=(points:Point[])=>{const line:Point[]=[];for(const point of points){while(line.length>1&&turn(line.at(-2)!,line.at(-1)!,point)<=0)line.pop();line.push(point);}line.pop();return line;};
/** 点在不在两块的外轮廓里。按钮外扩 6 像素，浮层外扩 8 像素 */
export const inZone=(x:number,y:number,trigger:DOMRect,panel:DOMRect)=>{
  const points=([[trigger,6],[panel,8]] as const).flatMap(([box,grow]):Point[]=>[[box.left-grow,box.top-grow],[box.right+grow,box.top-grow],[box.left-grow,box.bottom+grow],[box.right+grow,box.bottom+grow]]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  const edge=[...half(points),...half([...points].reverse())];
  return edge.every((point,index)=>turn(point,edge[(index+1)%edge.length]!,[x,y])>=0);
};

/** 返回「是不是正朝着浮层走」，给旁边的触发按钮判断要不要换过去。 */
export function useSafeZone(layer:HoverLayer|null){
  const latest=useRef(layer),trail=useRef<{x:number;y:number;at:number}[]>([]);
  useEffect(()=>{latest.current=layer;});
  const aiming=()=>{
    const panel=latest.current?.panel()?.getBoundingClientRect(),from=trail.current[0],to=trail.current.at(-1);
    if(!panel||!from||!to||performance.now()-to.at>90)return false;
    const dx=to.x-from.x,dy=to.y-from.y,left=panel.left>=to.x;
    if(left?dx<2:to.x<=panel.right||dx>-2)return false;
    const y=to.y+dy/dx*((left?panel.left:panel.right)-to.x);
    return y>panel.top-60&&y<panel.bottom+60;
  };
  const key=layer?.key;
  useEffect(()=>{
    if(!key)return;
    let out=0,again=0;trail.current=[];
    const leave=(wait:number)=>{if(!out)out=window.setTimeout(()=>{out=0;latest.current?.close();},wait);};
    const look=(target:Element|null,x:number,y:number)=>{
      const now=latest.current;if(!now)return;clearTimeout(again);
      const stay=()=>{clearTimeout(out);out=0;},trigger=now.trigger(),panel=now.panel();
      if(target&&(trigger?.contains(target)||panel?.contains(target)))return stay();
      const near=now.others?target?.closest(now.others):null;
      if(trigger&&panel&&inZone(x,y,trigger.getBoundingClientRect(),panel.getBoundingClientRect())){
        if(!near)return stay();
        if(aiming()){stay();again=window.setTimeout(()=>look(document.elementFromPoint(x,y),x,y),50);return;}
      }
      leave(near?30:now.wait);
    };
    const move=(event:PointerEvent)=>{
      if(event.pointerType==='touch')return;
      const at=performance.now();trail.current=trail.current.filter(point=>at-point.at<320);trail.current.push({x:event.clientX,y:event.clientY,at});
      look(event.target instanceof Element?event.target:null,event.clientX,event.clientY);
    };
    const gone=()=>leave(latest.current?.wait??0);
    const press=(event:PointerEvent)=>{const target=event.target as Node,now=latest.current;if(now&&!now.trigger()?.contains(target)&&!now.panel()?.contains(target))now.close();};
    const root=document.documentElement;
    document.addEventListener('pointermove',move,{capture:true,passive:true});root.addEventListener('pointerleave',gone);document.addEventListener('pointerdown',press,true);
    return()=>{clearTimeout(out);clearTimeout(again);document.removeEventListener('pointermove',move,true);root.removeEventListener('pointerleave',gone);document.removeEventListener('pointerdown',press,true);};
  },[key]);
  return aiming;
}
