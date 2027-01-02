import {useLayoutEffect,useRef,type RefObject} from 'react';
import {lessMotion} from '../motion';

/** 输入框变成卡片、卡片缩回输入框、安排好的卡片飞到它该在的地方。 */
type Last={kind:'composer'|'card';box:DOMRect;radius:string;at:number};
let last:Last|null=null;
/** 点了确认以后，同一个地方可能换成别的按钮，先挡住连着的第二下 */
let guard=0;
if(typeof document!=='undefined')document.addEventListener('click',event=>{if(performance.now()<guard){event.stopPropagation();event.preventDefault();}},true);
const spring=()=>getComputedStyle(document.documentElement).getPropertyValue('--ds-spring-soft').trim()||'ease-out';
const SHOW='cubic-bezier(.22,1,.36,1)';
const keep=(kind:Last['kind'],node:Element)=>{const box=node.getBoundingClientRect();if(box.width&&node.checkVisibility({visibilityProperty:true}))last={kind,box,radius:getComputedStyle(node).borderRadius,at:performance.now()};};
const from=(kind:Last['kind'])=>{const old=last;if(!old||old.kind!==kind||performance.now()-old.at>1200||lessMotion())return null;last=null;return old;};

/** 输入框：走的时候记下大小；卡片刚收起来时，从卡片的大小变回来。 */
export function useComposerShape(ref:RefObject<HTMLElement|null>){
  useLayoutEffect(()=>{
    const node=ref.current;if(!node)return;
    const old=from('card');
    if(old){const box=node.getBoundingClientRect();node.animate([{width:old.box.width+'px',height:old.box.height+'px',marginInline:'auto',borderRadius:old.radius},{width:box.width+'px',height:box.height+'px',marginInline:'auto'}],{duration:260,easing:SHOW});
      [...node.children].forEach(part=>part.animate({opacity:[0,1]},{duration:200,delay:60,fill:'backwards'}));}
    return()=>keep('composer',node);
  },[ref]);
}
/** 卡片：从输入框长出来。返回 fly：安排好了，走的时候飞到哪一个元素。 */
export function useCardShape(ref:RefObject<HTMLElement|null>){
  const goal=useRef<string|null>(null);
  useLayoutEffect(()=>{
    const root=ref.current;if(!root)return;
    const card=()=>root.querySelector<HTMLElement>('.hand-off__card');
    const node=card(),old=from('composer');
    if(node&&old){
      const box=node.getBoundingClientRect(),easing=spring();root.style.animation='none';
      node.animate([{width:old.box.width+'px',height:old.box.height+'px',justifySelf:'center',overflow:'hidden'},{width:box.width+'px',height:box.height+'px',justifySelf:'center',overflow:'hidden'}],{duration:260,easing:SHOW});
      [...node.children].forEach((part,index)=>part.animate([{opacity:0,transform:'translateY(12px)'},{opacity:1,transform:'none'}],{duration:505,easing,delay:70+index*32,fill:'backwards'}));
      const row=root.querySelector('.hand-off__row');row?.animate([{height:0,marginTop:'-10px',opacity:0},{height:row.clientHeight+'px',marginTop:0,opacity:1}],{duration:260,easing:SHOW});
    }
    return()=>{
      const now=card();if(!now)return;
      if(!goal.current){keep('card',now);return;}
      guard=performance.now()+450;if(!lessMotion())flyTo(now,goal.current);
    };
  },[ref]);
  return (selector:string)=>{goal.current=selector;};
}
function flyTo(card:HTMLElement,selector:string){
  const box=card.getBoundingClientRect(),copy=card.cloneNode(true) as HTMLElement,host=document.createElement('div');
  host.className=`${card.closest('.hand-off')?.className??'hand-off'} hand-off--fly`;host.inert=true;host.setAttribute('aria-hidden','true');host.append(copy);
  Object.assign(host.style,{position:'fixed',zIndex:'40',top:`${box.top}px`,left:`${box.left}px`,width:`${box.width}px`,height:`${box.height}px`,animation:'none',pointerEvents:'none'});
  Object.assign(copy.style,{width:'100%',height:'100%',maxHeight:'none',margin:'0',transform:'none'});document.body.append(host);
  const began=performance.now(),off=()=>host.remove();
  const look=()=>{
    const goal=document.querySelector<HTMLElement>(selector),to=goal?.checkVisibility()?goal.getBoundingClientRect():null;
    if(!goal||!to?.width){if(performance.now()-began<900)requestAnimationFrame(look);else copy.animate([{},{transform:'translateY(20px) scale(.94)',opacity:0}],{duration:200,fill:'forwards'}).finished.then(off,off);return;}
    const flat=getComputedStyle(goal).boxShadow==='none',twin=goal.cloneNode(true) as HTMLElement;
    Object.assign(twin.style,{position:'absolute',top:'0',left:'0',width:`${to.width}px`,margin:'0',boxShadow:'none',background:'none'});goal.style.visibility='hidden';
    [...copy.children].forEach(part=>part.animate({opacity:0},{duration:150,fill:'forwards'}));twin.animate({opacity:[0,1]},{duration:220,delay:130,fill:'both'});host.append(twin);
    copy.animate([{width:`${box.width}px`,height:`${box.height}px`},{width:`${to.width}px`,height:`${to.height}px`,borderRadius:getComputedStyle(goal).borderRadius,...(flat?{boxShadow:'none',backgroundColor:'transparent'}:{})}],{duration:505,easing:spring(),fill:'forwards'});
    const done=()=>{goal.style.visibility='';off();};host.animate([{transform:'none'},{transform:`translate(${to.left-box.left}px,${to.top-box.top}px)`}],{duration:505,easing:spring(),fill:'forwards'}).finished.then(done,done);
  };
  requestAnimationFrame(look);
}
