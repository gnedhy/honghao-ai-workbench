import {lessMotion} from '../motion';
/** 看图片的进出：从页面上那张小图的位置放大出来，关掉缩回去；找不到小图就在原地轻轻放大、缩小。 */
const OUT='cubic-bezier(.22,1,.36,1)',ROUND=14;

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
function match(card:HTMLElement,image:HTMLImageElement):Keyframe|null {
  const stage=card.parentElement!.getBoundingClientRect(),w=card.offsetWidth,h=card.offsetHeight;if(!w||!h)return null;
  const r=image.getBoundingClientRect(),style=getComputedStyle(image),cover=style.objectFit==='cover',k=cover?Math.max(r.width/w,r.height/h):Math.min(r.width/w,r.height/h);
  const y=parseFloat(style.objectPosition.split(' ')[1])/100,left=cover?Math.max(0,(w-r.width/k)/2):0,all=cover?Math.max(0,h-r.height/k):0,top=all*(Number.isFinite(y)?y:.5);
  const dx=r.left+r.width/2-stage.left-stage.width/2,dy=r.top+r.height/2-stage.top-stage.height/2-(top-all/2)*k;
  return {transform:`translate(${dx}px,${dy}px) scale(${k})`,clipPath:`inset(${top}px ${left}px ${all-top}px ${left}px round ${(parseFloat(style.borderTopLeftRadius)||8)/k}px)`,opacity:1};
}
const REST:Keyframe={transform:'translate(0px,0px) scale(1)',clipPath:`inset(0px 0px 0px 0px round ${ROUND}px)`,opacity:1};
const near=(k:number):Keyframe=>({...REST,transform:`translate(0px,0px) scale(${k})`,opacity:0});
// 飞的时候，页面上那张小图先空出来，看着是同一张在动
let hidden:HTMLElement|null=null;
export function showThumb(){if(hidden)hidden.style.visibility='';hidden=null;}
const hide=(image:HTMLElement|null)=>{showThumb();if(image){image.style.visibility='hidden';hidden=image;}};

export function flyIn(card:HTMLElement,src:string,dialog:Element) {
  if(lessMotion())return;
  const image=thumb(src,dialog),from=image&&match(card,image),css=getComputedStyle(document.documentElement).getPropertyValue('--ds-spring-soft').trim()||OUT;
  card.animate([from??near(.94),REST],{duration:413,easing:css});
  if(from)hide(image);
}
/** 放大着看时直接淡出，不缩回去。 */
export function flyOut(card:HTMLElement,src:string,dialog:Element,zoomed:boolean) {
  showThumb();if(lessMotion())return;
  const now=getComputedStyle(card),from={transform:now.transform==='none'?REST.transform!:now.transform,clipPath:now.clipPath==='none'?REST.clipPath!:now.clipPath,opacity:now.opacity};
  const image=zoomed?null:thumb(src,dialog);
  card.getAnimations().forEach(motion=>motion.cancel());card.style.transform='';
  const to=image&&match(card,image);if(to)hide(image);
  card.animate([from,to??near(.96)],{duration:280,easing:OUT,fill:'forwards'});
}
