import {lessMotion} from '../motion';

/** 应用卡片长成页面，页面收回成卡片。打开前、返回前先留一份原来的样子，换好页面后从那里动过去。 */
let left:{id:string;copy:HTMLElement;at:number}|null=null;
const copyOf=(main:HTMLElement)=>{
  const copy=main.cloneNode(true) as HTMLElement,from=main.querySelectorAll('*');
  copy.querySelectorAll('*').forEach((node,index)=>{const top=from[index].scrollTop;if(top)requestAnimationFrame(()=>{node.scrollTop=top;});});
  copy.inert=true;copy.ariaHidden='true';copy.classList.add('app-flight');return copy;
};
export function leaveApp(id:string){
  const main=document.querySelector<HTMLElement>('.app-main');
  if(main&&!lessMotion())left={id,copy:copyOf(main),at:performance.now()};
}
export const cameFrom=()=>{const last=left;left=null;return last&&performance.now()-last.at<1200?last:null;};

const inset=(card:DOMRect,home:DOMRect)=>`inset(${card.top-home.top}px ${home.right-card.right}px ${home.bottom-card.bottom}px ${card.left-home.left}px round 26px)`;
const spring=(main:HTMLElement)=>getComputedStyle(main).getPropertyValue('--ds-spring-soft')||'ease-out';
const put=(main:HTMLElement,copy:HTMLElement,over:boolean)=>{
  const home=main.getBoundingClientRect();
  Object.assign(copy.style,{position:'fixed',top:`${home.top}px`,left:`${home.left}px`,width:`${home.width}px`,height:`${home.height}px`,margin:'0',zIndex:over?'3':'0'});
  main.parentElement!.insertBefore(copy,over?main.nextSibling:main);
};
/** 卡片长大铺满：原来的一页留在下面 */
export function openFrom(main:HTMLElement,card:HTMLElement){
  if(lessMotion())return()=>{};
  const box=card.getBoundingClientRect(),under=copyOf(main),face=card.cloneNode(true) as HTMLElement;
  return()=>{
    if(!main.isConnected)return;
    const home=main.getBoundingClientRect();
    put(main,under,false);
    Object.assign(face.style,{position:'fixed',top:`${box.top}px`,left:`${box.left}px`,width:`${box.width}px`,height:`${box.height}px`,zIndex:'4',background:'none',boxShadow:'none',pointerEvents:'none'});
    main.parentElement!.append(face);
    face.animate({opacity:[1,0]},{duration:130,fill:'forwards'});
    main.style.position='relative';main.style.zIndex='1';
    const inner=[...main.children] as HTMLElement[];
    inner.forEach(node=>node.animate({opacity:[0,1]},{duration:210,delay:70,fill:'backwards',easing:'ease-out'}));
    const grow=main.animate({clipPath:[inset(box,home),'inset(0px 0px 0px 0px round 0px)']},{duration:504,easing:spring(main)});
    const done=()=>{under.remove();face.remove();main.style.position='';main.style.zIndex='';};
    grow.finished.then(done,done);
  };
}
/** 收回到卡片上 */
export function closeInto(main:HTMLElement,card:HTMLElement,copy:HTMLElement){
  const box=card.getBoundingClientRect(),home=main.getBoundingClientRect();
  put(main,copy,true);
  card.style.visibility='hidden';
  card.parentElement!.animate({transform:['scale(.95)','none'],opacity:[.3,1]},{duration:504,easing:spring(main)});
  [...copy.children].forEach(node=>node.animate({opacity:[1,0]},{duration:170,fill:'forwards',easing:'ease-in'}));
  const face=card.cloneNode(true) as HTMLElement;
  Object.assign(face.style,{visibility:'',position:'fixed',top:`${box.top}px`,left:`${box.left}px`,width:`${box.width}px`,height:`${box.height}px`,zIndex:'4',background:'none',boxShadow:'none',pointerEvents:'none'});
  main.parentElement!.append(face);face.animate({opacity:[0,1]},{duration:190,delay:90,fill:'backwards'});
  const shrink=copy.animate({clipPath:['inset(0px 0px 0px 0px round 0px)',inset(box,home)],backgroundColor:[getComputedStyle(main).backgroundColor,getComputedStyle(card).backgroundColor]},{duration:362,easing:spring(main)});
  const done=()=>{card.style.visibility='';copy.remove();face.remove();};
  shrink.finished.then(done,done);
}
