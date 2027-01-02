import {type CSSProperties,useCallback,useEffect,useLayoutEffect,useRef,useState,type RefObject} from 'react';
import {Bell as BellIcon,ChevronUp} from '../icons';
import {markNotices,NOTICE_FROM,noticeTime,type Notice} from './notices';
import {NoticeIcon} from './NoticeIcon';
import {Pop} from '../components/Pop';
import {useSheetMode} from '../components/sheet';
import {EmptyState} from '../components/WorkbenchLayout';
import {lessMotion} from '../motion';
import {SPRING} from '../components/settle';

const UNDO=5000;
// 还能往下滚时，底下淡出一截
const edge=(node:HTMLElement)=>node.toggleAttribute('data-more',node.scrollTop+node.clientHeight<node.scrollHeight-6);
/** 外框变高变矮的时候，里面的行不跟着挤 */
const hold=(node:HTMLElement)=>{const rows=node.querySelector<HTMLElement>('.bell-list__rows');if(rows)Object.assign(rows.style,{flex:'none',height:`${rows.offsetHeight}px`});return rows;};
/** 主页的从那一条往下长，行一条接一条露出来；别的页面从铃铛那个角弹出来。 */
function arrive(node:HTMLElement,place:'home'|'dock'|'bar'){
  if(place!=='home'){node.style.transformOrigin=place==='bar'?'94% 0%':'6% 100%';node.animate([{transform:'scale(.9)',opacity:0},{transform:'none',opacity:1}],SPRING.tap);return;}
  const easing='cubic-bezier(.2,.8,.2,1)',high=node.offsetHeight,rows=hold(node);
  void node.animate([{height:'48px'},{height:`${high}px`}],{duration:340,easing}).finished.then(()=>{if(rows)Object.assign(rows.style,{flex:'',height:''});},()=>{});
  node.querySelector('header')?.animate({opacity:[0,1]},{duration:200,delay:60,fill:'backwards'});
  [...node.querySelectorAll('li,h3')].slice(0,8).forEach((row,index)=>row.animate([{opacity:0,transform:'translateY(-8px)'},{opacity:1,transform:'none'}],{duration:240,delay:50+index*28,easing,fill:'backwards'}));
}
/** 通知列表：等处理的和没看过的在上面，以前的在下面。电脑上从铃铛旁边展开，手机上从底部上来。 */
export function BellList({rows,anchor,place,onGo,onClose}:{rows:Notice[];anchor:RefObject<HTMLDivElement|null>;place:'home'|'dock'|'bar';onGo:(notice:Notice)=>void;onClose:()=>void}) {
  const phone=useSheetMode(),box=useRef<HTMLDivElement>(null);
  // 打开期间看过的先留在上面，不当着人的面换位置
  const kept=useRef(new Set(rows.filter(row=>row.todo||!row.seen).map(row=>row.id)));
  const now=rows.filter(row=>row.todo||!row.seen||kept.current.has(row.id)),past=rows.filter(row=>!now.includes(row));
  now.forEach(row=>kept.current.add(row.id));
  const unseen=now.filter(row=>!row.seen),todo=now.filter(row=>row.todo).length;
  const [undo,setUndo]=useState<string[]>([]);
  useEffect(()=>{if(!undo.length)return;const timer=setTimeout(()=>setUndo([]),UNDO);return()=>clearTimeout(timer);},[undo]);
  const title=place!=='home'||phone?'通知':unseen.length?`${unseen.length} 件没看过，共 ${now.length} 件`:todo?`${todo} 件等你处理`:now.length?'都看过了':'通知';
  const action=undo.length?<button type="button" className="bell-list__undo" onClick={()=>{void markNotices(undo,false);setUndo([]);}}><span>撤销</span><i aria-hidden="true" style={{animationDuration:`${UNDO}ms`}}>撤销</i></button>
    :unseen.length>0&&<button type="button" className="bell-list__all" onClick={()=>{const ids=unseen.map(row=>row.id);setUndo(ids);void markNotices(ids);}}>全部看过</button>;
  const leaving=useRef(false);
  // 主页的先淡掉内容，再缩回那一条；别的页面的直接淡掉
  const close=()=>{
    const node=box.current;
    if(!node||leaving.current)return;
    if(lessMotion())return onClose();
    leaving.current=true;node.style.pointerEvents='none';
    if(place!=='home')return void node.animate({opacity:0,transform:'scale(.96)'},{duration:130,fill:'forwards'}).finished.then(onClose,onClose);
    const high=node.offsetHeight;hold(node);
    for(const part of node.children)part.animate({opacity:[1,0]},{duration:120,fill:'forwards'});
    node.animate([{height:`${high}px`},{height:'48px'}],{duration:240,easing:'cubic-bezier(.3,.7,.2,1)',fill:'forwards'}).finished.then(()=>{
      anchor.current?.removeAttribute('data-open');
      return node.animate({opacity:0},{duration:90,fill:'forwards'}).finished;
    }).then(onClose,onClose);
  };
  const leave=useRef(close);leave.current=close;
  useLayoutEffect(()=>{
    const node=box.current,from=anchor.current;
    if(!node||!from)return;
    const set=()=>{
      const at=from.getBoundingClientRect(),width=place==='home'?at.width:440,style=node.style;
      style.width=`${width}px`;style.left=`${place==='home'?at.left:Math.max(12,Math.min(place==='dock'?at.left:at.right-width,innerWidth-width-16))}px`;
      if(place==='dock'){style.bottom=`${innerHeight-at.top+10}px`;style.setProperty('--room',`${at.top-28}px`);}
      else{const top=place==='home'?at.top:at.bottom+8;style.top=`${top}px`;style.setProperty('--room',`${innerHeight-top-16}px`);}
    };
    set();if(!node.matches(':popover-open')){node.showPopover();if(!lessMotion())arrive(node,place);}node.focus({preventScroll:true});
    // 点别处就收；点铃铛自己也是收，不能收了又开
    const away=(event:PointerEvent)=>{
      const to=event.target as Element;if(node.contains(to))return;
      if(from.contains(to)){const eat=(click:Event)=>{click.stopPropagation();click.preventDefault();};window.addEventListener('click',eat,{capture:true,once:true});setTimeout(()=>window.removeEventListener('click',eat,true),400);}
      leave.current();
    },escape=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();leave.current();}};
    window.addEventListener('resize',set);document.addEventListener('pointerdown',away,true);document.addEventListener('keydown',escape,true);
    return()=>{window.removeEventListener('resize',set);document.removeEventListener('pointerdown',away,true);document.removeEventListener('keydown',escape,true);};
  },[anchor,place,phone]);
  const fade=useCallback((node:HTMLDivElement|null)=>{
    if(!node)return;
    const watch=new ResizeObserver(()=>edge(node));
    watch.observe(node);for(const part of node.children)watch.observe(part);
    return()=>watch.disconnect();
  },[]);
  const row=(item:Notice,at:number)=><li key={item.id} onClick={()=>onGo(item)}><NoticeIcon kind={item.kind}/><span><b title={item.text}>{item.text.startsWith('「')?<><span className="bell-quote">「</span>{item.text.slice(1)}</>:item.text}</b><small>{[NOTICE_FROM[item.kind],noticeTime(item.at),item.due&&'今天到期'].filter(Boolean).join('，')}</small></span>
    <i style={{"--at":at} as CSSProperties} data-seen={item.seen||undefined} role={item.seen?undefined:'img'} aria-label={item.seen?undefined:'没看过'}/><button type="button" data-plain={!item.todo||undefined} aria-label={`${item.action}：${item.text}`} onClick={event=>{event.stopPropagation();onGo(item);}}>{item.action}</button></li>;
  const body=<div className="bell-list__rows" ref={fade} onScroll={event=>edge(event.currentTarget)}>{now.length>0&&<ul aria-label="没看过和等处理的">{now.map(row)}</ul>}{past.length>0&&<><h3>以前的通知</h3><ul aria-label="以前的通知">{past.map(row)}</ul></>}
    {!rows.length&&<EmptyState inline icon={BellIcon} title="没有要处理的">有新消息会出现在这里</EmptyState>}</div>;
  if(phone)return <Pop label={title} width={440} sheet className="bell-sheet" onClose={onClose}><header><h2>{title}</h2>{action}</header>{body}</Pop>;
  return <div ref={box} popover="manual" tabIndex={-1} role="dialog" aria-label="通知" className="bell-list" data-place={place}>
    <header><h2>{title}</h2>{action}{place==='home'&&<button type="button" className="bell-list__close" aria-label="收起" title="收起" onClick={close}><ChevronUp size={18} aria-hidden="true"/></button>}</header>{body}</div>;
}
