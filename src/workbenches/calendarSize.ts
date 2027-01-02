// 日历放大和恢复：小的每格是方的、最宽 1240；放大后整块 1.68 比 1、占满窗口。每个人各记各的。
import {useLayoutEffect,useRef,useState,type RefObject} from 'react';
import {flushSync} from 'react-dom';
import {SPRING} from '../components/settle';
import {lessMotion} from '../motion';
import {calendarFit} from './calendarFit';

const key=(user:string)=>`honghao-calendar-size:${user}`;

export function useCalendarSize(root:RefObject<HTMLDivElement|null>,grid:RefObject<HTMLDivElement|null>,user:string,side:boolean,weeks:number) {
 const [large,setLarge]=useState(()=>localStorage.getItem(key(user))==='大'),[size,setSize]=useState({can:false,wide:false,row:0});
 const motion=useRef<Animation[]>([]),fit=useRef(()=>{});
 useLayoutEffect(()=>{const box=root.current!,page=box.closest<HTMLElement>('.wm')!,host=page.parentElement!;
  fit.current=()=>{if(box.dataset.moving)return;const inside=getComputedStyle(page),around=getComputedStyle(host),room=host.clientWidth-[around.paddingLeft,around.paddingRight,inside.paddingLeft,inside.paddingRight].reduce((sum,value)=>sum+parseFloat(value),0);
   setSize(before=>{const next=calendarFit(room,box.clientHeight,side,weeks,large,large||before.wide?undefined:grid.current!.clientWidth/7);return next.can===before.can&&next.wide===before.wide&&next.row===before.row?before:next;});};
  const run=()=>fit.current();run();const watch=new ResizeObserver(run);[host,box,grid.current!].forEach(item=>watch.observe(item));return()=>watch.disconnect();},[root,grid,side,weeks,large]);
 const toggle=()=>{const box=root.current!,main=box.querySelector<HTMLElement>('.wmc-main')!,from=[box.offsetWidth,main.offsetHeight],next=!large;
  motion.current.forEach(run=>run.cancel());delete box.dataset.moving;flushSync(()=>setLarge(next));try{localStorage.setItem(key(user),next?'大':'小');}catch{/* 存不下就只管这一次 */}
  if(lessMotion())return;const to=[box.offsetWidth,main.offsetHeight];
  // 动的时候每行平分外框的高，格子跟着一起缩放，不会先跳一下
  box.dataset.moving='';
  const runs=motion.current=[box.animate([{width:from[0]+'px',aspectRatio:'auto'},{width:to[0]+'px',aspectRatio:'auto'}],SPRING.move),main.animate([{height:from[1]+'px',flexShrink:0},{height:to[1]+'px',flexShrink:0}],SPRING.move)];
  void Promise.all(runs.map(run=>run.finished)).then(()=>{delete box.dataset.moving;fit.current();},()=>{});};
 return {...size,large:large&&size.can,toggle};
}
