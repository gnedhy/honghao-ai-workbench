import {lessMotion} from '../motion';
/** 大图预览的进出：从页面上那张小图放大出来，关闭时缩回去；找不到小图就在原地轻轻放大、缩小。 */
const EASE='cubic-bezier(0.22, 1, 0.36, 1)',ROUND='round 8px';

/** 页面上同一张、现在看得见的图；有几张时取最大的。 */
function thumb(src:string,dialog:Element):HTMLImageElement|null {
  const want=new URL(src,location.href).href,area=(image:Element)=>{const r=image.getBoundingClientRect();return r.width*r.height;};
  const seen=(image:HTMLImageElement)=>{
    const r=image.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;if(!r.width||!r.height||x<0||y<0||x>innerWidth||y>innerHeight)return false;
    for(let box=image.parentElement;box;box=box.parentElement){if(getComputedStyle(box).overflow==='visible')continue;const b=box.getBoundingClientRect();if(x<b.left||x>b.right||y<b.top||y>b.bottom)return false;}
    return image.checkVisibility?.({opacityProperty:true,visibilityProperty:true})??true;};
  return [...document.images].filter(image=>!dialog.contains(image)&&image.src===want&&seen(image)).sort((a,b)=>area(b)-area(a))[0]??null;
}
/** 大图要缩放、移动、裁到什么样，才和小图重合。 */
function match(card:HTMLElement,src:string,dialog:Element):Keyframe|null {
  const image=thumb(src,dialog),stage=card.parentElement!.getBoundingClientRect(),w=card.offsetWidth,h=card.offsetHeight;if(!image||!w||!h)return null;
  const r=image.getBoundingClientRect(),style=getComputedStyle(image),cover=style.objectFit==='cover',k=cover?Math.max(r.width/w,r.height/h):Math.min(r.width/w,r.height/h);
  const y=parseFloat(style.objectPosition.split(' ')[1])/100,left=cover?Math.max(0,(w-r.width/k)/2):0,all=cover?Math.max(0,h-r.height/k):0,top=all*(Number.isFinite(y)?y:.5);
  const dx=r.left+r.width/2-stage.left-stage.width/2,dy=r.top+r.height/2-stage.top-stage.height/2-(top-all/2)*k;
  return {transform:`translate(${dx}px,${dy}px) scale(${k})`,clipPath:`inset(${top}px ${left}px ${all-top}px ${left}px ${ROUND})`,opacity:1};
}
const REST:Keyframe={transform:'translate(0px,0px) scale(1)',clipPath:`inset(0px 0px 0px 0px ${ROUND})`,opacity:1};
const near=(k:number):Keyframe=>({...REST,transform:`translate(0px,0px) scale(${k})`,opacity:0});

export function flyIn(card:HTMLElement,src:string,dialog:Element) {
  if(!lessMotion())card.animate([match(card,src,dialog)??near(.94),REST],{duration:260,easing:EASE});
}
/** 放大着看时直接淡出，不缩回去。 */
export function flyOut(card:HTMLElement,src:string,dialog:Element,zoomed:boolean) {
  if(lessMotion())return;
  const now=getComputedStyle(card),to=zoomed?null:match(card,src,dialog),busy=now.transform!=='none';
  const from=busy?{transform:now.transform,clipPath:now.clipPath==='none'?REST.clipPath:now.clipPath,opacity:now.opacity}:REST;
  card.getAnimations().forEach(motion=>motion.cancel());
  card.animate([from,to??near(.96)],{duration:200,easing:EASE,fill:'forwards'});
}
