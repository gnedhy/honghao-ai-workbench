import {useEffect,useRef,useState,type PointerEvent as Press} from 'react';
import {lessMotion} from '../motion';
import {Cat,CatHead,Owl,OwlHead,type Companion} from './art';
import './pal.css';

/** 空的是平时；每种的表情和动作在 pal.css */
export type PalMood=''|'type'|'miss'|'run'|'done'|'bell'|'off'|'nap'|'woke'|'stare';
type Look=[number,number];

/** 会动的伙伴：自己眨眼、东张西望、看鼠标，点一下会弹，连着点四下扭头不理人。still 是不动的头像。 */
export function Pal({who,mood='',head=false,look,on=true,still=false,onPoke}:{who:Companion;mood?:PalMood;/** 只露头 */head?:boolean;/** 眼睛看哪边，-1 到 1；不给就自己看着办 */look?:Look;on?:boolean;still?:boolean;onPoke?:(huff:boolean)=>void}) {
  const box=useRef<HTMLSpanElement>(null),[act,setAct]=useState<''|'poke'|'huff'>(''),last=useRef({count:0,at:0}),ending=useRef<ReturnType<typeof setTimeout>>(undefined);
  const now=useRef({mood,look});now.current={mood,look};
  const gaze=(to:Look|undefined,near=false)=>{
    const element=box.current;if(!element)return;
    if(to){element.style.setProperty('--ex',String(to[0]));element.style.setProperty('--ey',String(to[1]));}else{element.style.removeProperty('--ex');element.style.removeProperty('--ey');}
    element.toggleAttribute('data-near',near);
  };
  const ex=look?.[0],ey=look?.[1];
  useEffect(()=>gaze(ex===undefined||ey===undefined?undefined:[ex,ey]),[ex,ey,mood]);
  useEffect(()=>{
    if(still)return;
    const element=box.current!,timers=new Set<ReturnType<typeof setTimeout>>();
    const later=(work:()=>void,wait:number)=>{const id=setTimeout(()=>{timers.delete(id);work();},wait);timers.add(id);};
    const once=(name:string,time:number)=>{element.setAttribute(name,'');later(()=>element.removeAttribute(name),time);};
    const calm=()=>lessMotion()||document.hidden;
    const blink=()=>later(()=>{
      if(!calm()){once('data-blink',120);if(Math.random()<.22)later(()=>once('data-blink',110),240);if(Math.random()<.4)later(()=>once('data-twitch',260),500);}
      blink();
    },2400+Math.random()*3200);
    const free=()=>!now.current.look&&!element.hasAttribute('data-near');
    const glance=()=>later(()=>{
      if(!calm()&&!now.current.mood&&free()){
        gaze([Math.random()<.5?-.9:.9,Math.random()*.6-.2]);element.toggleAttribute('data-curious',Math.random()<.45);
        later(()=>{if(free())gaze(undefined);element.removeAttribute('data-curious');},1300);
      }
      glance();
    },4200+Math.random()*4200);
    blink();glance();
    // 平时在附近就看过来，忙的时候要划到它身上才看
    const move=(event:PointerEvent)=>{
      const mode=now.current.mood;if(event.pointerType!=='mouse'||mode==='nap'||mode==='off'||mode==='stare')return;
      const area=element.getBoundingClientRect(),x=event.clientX-area.left-area.width/2,y=event.clientY-area.top-area.height*.4,far=Math.hypot(x,y);
      if(far>(['','bell','done'].includes(mode)?260:70)+area.width/2){if(element.hasAttribute('data-near'))gaze(now.current.look);return;}
      const reach=Math.max(far,area.width*.7);gaze([+(x/reach).toFixed(2),+(y/reach).toFixed(2)],true);
    };
    document.addEventListener('pointermove',move,{passive:true});
    return()=>{timers.forEach(clearTimeout);document.removeEventListener('pointermove',move);};
  },[still]);
  useEffect(()=>()=>clearTimeout(ending.current),[]);
  const poke=(event:Press)=>{
    event.preventDefault();
    const moment=performance.now(),before=last.current;before.count=moment-before.at<900?before.count+1:1;before.at=moment;
    const huff=before.count>=4;if(huff)before.count=0;
    clearTimeout(ending.current);setAct('');requestAnimationFrame(()=>requestAnimationFrame(()=>setAct(huff?'huff':'poke')));
    ending.current=setTimeout(()=>setAct(''),huff?2200:900);onPoke?.(huff);
  };
  const Art=who==='owl'?head?OwlHead:Owl:head?CatHead:Cat;
  return <span ref={box} className="pal" data-who={who} data-mood={mood} data-act={act||undefined} data-on={on||undefined} data-still={still||undefined} onPointerDown={still?undefined:poke} aria-hidden="true"><Art/></span>;
}
