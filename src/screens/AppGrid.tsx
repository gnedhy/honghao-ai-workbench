import {useEffect,useLayoutEffect,useRef,useState,type CSSProperties,type PointerEvent as Press} from 'react';
import {flushSync} from 'react-dom';
import {Blank} from '../components/Blank';
import {PageFind} from '../components/PageFind';
import {useSheetMode} from '../components/sheet';
import {Panel} from '../components/Pop';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {FileText,Maximize,Pin,Search,Talk} from '../icons';
import {lessMotion} from '../motion';
import {APP_ICONS} from '../components/appIcons';
import {pinApp,usePinnedApp} from '../pinnedApp';
import {searchRecords,type SearchRecord} from '../chat/searchRecords';
import type {SearchPick} from '../components/SearchPanel';
import type {Conversation,CurrentUser,WorkbenchId,WorkbenchMode} from '../types';
import type {WorkbenchDefinition} from '../workbenchRegistry';
import {AirCard,scopeName,useAirFace,type CardGo,type CardSize as Size} from '../workbenches/airesultsCard';
import {cameFrom,closeInto,openFrom} from './appFlight';
import './appGrid.css';

export type AppFindSource={chats:Conversation[];files:boolean;pick:(pick:SearchPick)=>void};
/** 手机上没有整行的那两档：整行矮的按中，整行高的按半行高 */
const onPhone=(size:Size):Size=>size==='w'?'l':size==='x'?'m':size;
const nextSize=(size:Size,phone:boolean):Size=>({s:'m',m:'l',l:phone?'s':'x',x:'w',w:'s'} as const)[size];
const key=(user:string)=>`ai-app-cards:${user}`;
const saved=(user:string):{sizes:Partial<Record<string,Size>>;told?:boolean;/** 成果共享那张卡看哪个范围 */scope?:string}=>{try{return JSON.parse(localStorage.getItem(key(user))??'')??{sizes:{}};}catch{return{sizes:{}};}};
const soft=(value:number,low:number,high:number)=>value<low?low-(low-value)*.25:value>high?high+(value-high)*.18:value;

/** 应用页：一个应用一张卡片，点开就进去。右键或长按能改大小、放到导航。 */
export default function AppGrid({user,find,apps,edit,onEdit,onOpen,onGo}:{user:CurrentUser;find:AppFindSource;apps:{item:WorkbenchDefinition;mode:WorkbenchMode}[];edit:boolean;onEdit:(on:boolean)=>void;onOpen:(id:WorkbenchId)=>void;/** 卡片上的按钮：打开这个应用的某一页 */onGo:(to:Exclude<CardGo,'final'>)=>void}) {
  const phone=useSheetMode(),[query,setQuery]=useState(''),[look,setLook]=useState(()=>saved(user.id)),pinned=usePinnedApp(user.id);
  const [held,setHeld]=useState<{id:WorkbenchId;at:CSSProperties;side:'l'|'r'}|null>(null);
  const box=useRef<HTMLDivElement>(null),press=useRef<{x:number;y:number;timer:number;sink:number;card:HTMLElement}|null>(null),mute=useRef(0),takeOff=useRef<(()=>void)|null>(null);
  const change=(next:Partial<typeof look>)=>setLook(old=>{const all={...old,...next};try{localStorage.setItem(key(user.id),JSON.stringify(all));}catch{/* 只在这次打开期间有效 */}return all;});
  const sizeOf=(id:string):Size=>{const size=look.sizes[id]??(id==='airesults'?'w':'l');return phone?onPhone(size):size;};
  const air=useAirFace(user,apps.some(app=>app.item.id==='airesults'&&app.mode==='active'),look.scope??''),[filter,setFilter]=useState<HTMLElement|null>(null);
  const wordsOf=(app:typeof apps[number])=>app.mode!=='active'?app.item.modules:app.item.id==='airesults'?[air.matter.title,air.matter.note]:[];
  const said=query.trim(),[files,setFiles]=useState<{said:string;rows:SearchRecord[];error:string}|null>(null),waiting=!!said&&find.files&&files?.said!==said;
  useEffect(()=>{
    if(!said||!find.files)return;const controller=new AbortController();
    const timer=setTimeout(()=>void searchRecords(said,true,user.id,controller.signal).then(found=>{if(!controller.signal.aborted)setFiles({said,...found});}),200);
    return()=>{clearTimeout(timer);controller.abort();};
  },[said,find.files,user.id]);
  const has=(text:string)=>text.toLowerCase().includes(said.toLowerCase());
  const chats=said?find.chats.filter(row=>!row.archived&&has(row.title)).reverse().slice(0,8):[],papers=said&&!waiting?(files?.rows??[]).flatMap(row=>row.file?[row.file]:[]).sort((a,b)=>b.version-a.version).filter((file,index,all)=>all.findIndex(other=>other.family===file.family)===index):[];
  const found:[string,{key:string;name:string;note:string;icon:typeof Talk;pick:SearchPick}[]][]=[
    ['会话',chats.map(row=>({key:row.id,name:row.title,note:'',icon:Talk,pick:{kind:'chat',id:row.id}}))],
    ['资料',papers.map(file=>({key:file.id,name:file.path.split('/').at(-1)!,note:file.path.split('/').at(-2)??'',icon:FileText,pick:{kind:'file',id:file.id,file}}))]];
  const shown=apps.filter(app=>!said||[app.item.title,app.item.summary,...wordsOf(app)].some(has));

  useLayoutEffect(()=>{
    const main=box.current?.closest<HTMLElement>('.app-main'),last=cameFrom(),card=last&&box.current?.querySelector<HTMLElement>(`[data-app="${last.id}"]`);
    if(main&&last&&card)closeInto(main,card,last.copy);else box.current?.parentElement?.classList.add('is-arriving');
    return()=>{const go=takeOff.current;if(go)queueMicrotask(go);};
  },[]);
  useEffect(()=>{
    if(!edit)return;
    const stop=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();onEdit(false);}};
    document.addEventListener('keydown',stop);return()=>document.removeEventListener('keydown',stop);
  },[edit,onEdit]);

  const resize=(id:string,size:Size)=>{
    const cards=()=>[...box.current!.querySelectorAll<HTMLElement>('[data-app]')],before=new Map(cards().map(card=>[card.dataset.app,card.getBoundingClientRect()]));
    flushSync(()=>change({sizes:{...look.sizes,[id]:size},told:true}));
    if(lessMotion())return;
    const easing=getComputedStyle(box.current!).getPropertyValue('--ds-spring-soft');
    for(const card of cards()){
      const old=before.get(card.dataset.app),now=card.getBoundingClientRect();if(!old)continue;
      if(old.width!==now.width||old.height!==now.height)card.animate([{transform:`translate(${old.x-now.x}px,${old.y-now.y}px)`,width:`${old.width}px`,height:`${old.height}px`},{transform:'none',width:`${now.width}px`,height:`${now.height}px`}],{duration:504,easing});
      else if(old.x!==now.x||old.y!==now.y)card.animate({transform:[`translate(${old.x-now.x}px,${old.y-now.y}px)`,'none']},{duration:504,easing});
    }
    box.current!.querySelectorAll(`[data-app="${id}"] :is(.app-card__lines, .air-card__matter, .air-card__bars, .air-card__steps, .air-card__caption)`).forEach(part=>part.animate({opacity:[0,1]},{duration:260}));
  };
  // 拖右下角：卡片跟着手走，下面的空位按格子吸附；松开弹进格子。轻点一下就换下一档
  const pull=(event:Press<HTMLElement>,id:string)=>{
    event.preventDefault();event.stopPropagation();
    const card=event.currentTarget.closest<HTMLElement>('[data-app]')!,grid=box.current!,home=grid.getBoundingClientRect(),a=card.getBoundingClientRect(),style=getComputedStyle(grid);
    const gap=parseFloat(style.columnGap),cell=parseFloat(style.gridTemplateColumns),row=parseFloat(style.gridAutoRows),x0=event.clientX,y0=event.clientY,left=a.x-home.x,top=a.y-home.y;
    let free:HTMLElement|null=null,size=sizeOf(id);
    const copy=()=>{free!.replaceChildren(...card.cloneNode(true).childNodes);free!.dataset.size=card.dataset.size;};
    const move=(next:PointerEvent)=>{
      const dx=next.clientX-x0,dy=next.clientY-y0;
      if(!free){if(Math.hypot(dx,dy)<6)return;free=card.cloneNode(true) as HTMLElement;free.classList.add('is-free');free.removeAttribute('data-app');free.inert=true;grid.append(free);card.classList.add('is-slot');}
      const full=left+a.width>home.width-4&&left>4;
      const most=phone?cell*2+gap:home.width;let w=soft(a.width+(full&&a.width<most-4?Math.max(dx,dy,-dx):dx),cell,most);const h=soft(a.height+dy,row,row*2+gap);
      const row2=h>row*1.5,wide=!phone&&w>cell*3+gap,want:Size=wide?row2?'w':'x':row2?'l':w>cell*1.45?'m':'s';if(want==='l'&&w<cell*1.45)w=Math.max(w,cell*1.45);
      Object.assign(free.style,{left:`${Math.min(left,home.width-w)}px`,top:`${top}px`,width:`${w}px`,height:`${h}px`});
      if(want!==size){size=want;resize(id,want);copy();navigator.vibrate?.(8);}
    };
    const up=()=>{
      removeEventListener('pointermove',move);removeEventListener('pointerup',up);removeEventListener('pointercancel',up);mute.current=performance.now();
      if(!free){resize(id,nextSize(size,phone));return;}
      card.getAnimations().forEach(motion=>motion.cancel());
      const end=card.getBoundingClientRect(),base=grid.getBoundingClientRect(),ghost=free,done=()=>{ghost.remove();card.classList.remove('is-slot');};
      if(lessMotion())return done();
      const {left:l,top:t,width:w,height:h}=ghost.style;
      ghost.animate([{left:l,top:t,width:w,height:h},{left:`${end.x-base.x}px`,top:`${end.y-base.y}px`,width:`${end.width}px`,height:`${end.height}px`}],{duration:504,easing:getComputedStyle(grid).getPropertyValue('--ds-spring-soft'),fill:'forwards'}).finished.then(done,done);
    };
    addEventListener('pointermove',move);addEventListener('pointerup',up);addEventListener('pointercancel',up);
  };
  const letGo=()=>{const now=press.current;if(!now)return;clearTimeout(now.timer);clearTimeout(now.sink);now.card.classList.remove('is-held');press.current=null;};
  const menuOn=(id:WorkbenchId,card:HTMLElement,point?:{x:number;y:number},near?:number)=>{
    if(point){const base=box.current!.getBoundingClientRect();setHeld({id,at:{left:point.x-base.x,top:point.y-base.y-4,width:0,height:0},side:'l'});return;}
    // 电脑上卡片抬起来会大一圈，菜单跟着让开；菜单靠手指那一边
    const grow=phone?2:card.offsetHeight*.0225+2;
    setHeld({id,at:{left:card.offsetLeft,top:card.offsetTop-grow,width:card.offsetWidth,height:card.offsetHeight+grow*2},side:near!==undefined&&near-card.getBoundingClientRect().x<card.offsetWidth/2-10?'l':'r'});
  };
  const tip=edit?'拖右下角改大小':look.told||!shown.length?'':matchMedia('(hover: none)').matches?'长按卡片，可以改大小、放到导航':'右键卡片，可以改大小、放到导航';

  // 部门归在中心下面：选了自己的中心，才出现「某某部门的人」
  const inside=air.scope?.center??air.scope?.id??'',within=air.scopes.filter(row=>row.center===inside);

  return <div className="app-grid" data-edit={edit||undefined}>
    <p className="app-grid__tip" role="status">{tip}</p>
    <div ref={box} className="app-cards">
      {shown.map(({item,mode})=>{
        const size=sizeOf(item.id),off=mode!=='active',live=item.id==='airesults'&&!off,count=live?air.fresh:0;
        const fly=(card:HTMLElement,to?:Exclude<CardGo,'final'>)=>{takeOff.current=openFrom(card.closest<HTMLElement>('.app-main')!,card);if(to)onGo(to);else onOpen(item.id);setTimeout(()=>{takeOff.current=null;},1200);};
        return <article key={item.id} className="app-card" data-app={item.id} data-size={size} data-lifted={held?.id===item.id||undefined}
          onContextMenu={event=>{event.preventDefault();if(phone||edit||off)return;menuOn(item.id,event.currentTarget,event.button===2?{x:event.clientX,y:event.clientY}:undefined);}}
          onPointerDown={event=>{
            if(event.button||edit||off||(event.target as Element).closest('.app-card__size, .air-card__go, .air-card__filter'))return;
            const card=event.currentTarget,point={x:event.clientX,y:event.clientY};
            press.current={...point,card,sink:window.setTimeout(()=>card.classList.add('is-held'),90),timer:window.setTimeout(()=>{letGo();mute.current=Infinity;
              // 松手会补一次点击，把菜单的焦点抢走，菜单就关了
              card.addEventListener('touchend',end=>end.preventDefault(),{once:true,passive:false});navigator.vibrate?.(10);menuOn(item.id,card,phone?undefined:point,point.x);},420)};
          }}
          onPointerMove={event=>{const now=press.current;if(now&&Math.hypot(event.clientX-now.x,event.clientY-now.y)>9)letGo();}} onPointerUp={()=>{letGo();if(mute.current===Infinity)mute.current=performance.now();}} onPointerCancel={letGo} onPointerLeave={letGo}>
          <button type="button" className="app-card__open" aria-disabled={off||undefined} aria-label={off?`${item.title}，还没开放`:count?`打开${item.title}，${count} 条新回复`:`打开${item.title}`} onClick={event=>{
            if(off||edit||mute.current===Infinity||performance.now()-mute.current<350)return;
            fly(event.currentTarget.closest<HTMLElement>('[data-app]')!);
          }}/>
          {live?<AirCard face={air} size={size} phone={phone} onFilter={button=>{if(!edit)setFilter(button);}} onGo={to=>{if(edit)return;const card=box.current!.querySelector<HTMLElement>('[data-app=airesults]')!;// 确认名单是单独的一页，和企业微信里打开的是同一个
              if(to==='final')window.location.assign(`/?go=ai-results-final&period=${air.final}&from=apps`);else fly(card,to);}}/>
            :<><b>{item.title}</b><span className="app-card__icon">{APP_ICONS[item.id].card}</span>{size!=='s'&&<span className="app-card__lines">{item.modules.slice(0,size==='m'?2:3).map(name=><span key={name}><span>{name}</span><em>还没开放</em></span>)}</span>}</>}
          {!off&&<button type="button" className="app-card__size" aria-label={`改变${item.title}卡片的大小`} title="拖动改变大小" onPointerDown={event=>pull(event,item.id)} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();resize(item.id,nextSize(size,phone));}}}>
            <svg viewBox="0 0 27 27" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" aria-hidden="true"><path d="M20.2 6.6A21.25 21.25 0 0 1 6.6 20.2"/></svg></button>}
        </article>;})}
      {held&&<CardMenu key={held.id+JSON.stringify(held.at)} at={held.at} side={held.side} pinned={pinned===held.id} onClose={()=>{const back=held.id;setHeld(null);if(document.activeElement===document.body||document.activeElement?.closest('.app-card-menu'))box.current?.querySelector<HTMLElement>(`[data-app="${back}"] .app-card__open`)?.focus({preventScroll:true});}} onSelect={value=>{
        if(value==='size')onEdit(true);
        else{pinApp(user.id,pinned===held.id?null:held.id);if(pinned!==held.id)change({told:true});}
      }}/>}
    </div>
    {filter&&<Panel bare title="筛选" width={220} className="app-scope" at={filter} clear=".app-card" onClose={()=>setFilter(null)}><p>看哪里</p>
      <div role="group" aria-label="看哪里">{air.scopes.filter(row=>!row.center).map(row=><button key={row.id} type="button" aria-pressed={row.id===inside} onClick={()=>change({scope:row.id})}>{scopeName(row)}</button>)}</div>
      {within.length>0&&<><p>{inside}里</p><div role="group" aria-label={`${inside}里看哪里`}><button type="button" aria-pressed={air.scope?.id===inside} onClick={()=>change({scope:inside})}>各部门</button>{within.map(row=><button key={row.id} type="button" aria-pressed={row===air.scope} onClick={()=>change({scope:row.id})}>{row.id}的人</button>)}</div></>}</Panel>}
    {found.map(([title,rows])=>rows.length>0&&<section key={title} className="app-found" aria-label={title}><h2>{title}</h2><div>{rows.map(row=><button key={row.key} type="button" onClick={()=>find.pick(row.pick)}><row.icon size={20}/><span>{row.name}</span>{row.note&&<small>{row.note}</small>}</button>)}</div></section>)}
    {said&&!waiting&&files?.error&&<p className="app-grid__error" role="alert">{files.error}</p>}
    {!shown.length&&!waiting&&!files?.error&&found.every(([,rows])=>!rows.length)&&<div className="app-grid__none"><Blank icon={<Search size={24}/>} title="没有找到">换个词试试</Blank></div>}
    <PageFind placeholder={find.files?"搜索应用、会话和资料":user.ai_enabled?"搜索应用和会话":"搜索应用"} value={query} onChange={setQuery}/>
  </div>;
}

/** 手指或右键按着时菜单就打开。原生的「点外面关闭」会把松手也算进去，所以由这里自己关。 */
function CardMenu({at,side,pinned,onClose,onSelect}:{at:CSSProperties;side:'l'|'r';pinned:boolean;onClose:()=>void;onSelect:(value:string)=>void}) {
  const place=useRef<HTMLSpanElement>(null),close=useRef(onClose);
  useLayoutEffect(()=>{close.current=onClose;});
  useEffect(()=>{
    const menu=place.current!.querySelector('details')!;let timer=0;
    menu.querySelector('[popover]')!.setAttribute('popover','manual');
    const away=(event:PointerEvent)=>{if(!(event.target as Element).closest('[popover]'))menu.open=false;};
    document.addEventListener('pointerdown',away,true);
    menu.querySelector('summary')!.focus({preventScroll:true});menu.open=true;
    const shut=()=>{if(!menu.open)timer=window.setTimeout(()=>close.current(),200);};
    menu.addEventListener('toggle',shut);return()=>{clearTimeout(timer);menu.removeEventListener('toggle',shut);document.removeEventListener('pointerdown',away,true);};
  },[]);
  return <span ref={place} className="app-card-menu" style={at}><WorkbenchOptionMenu label="这张卡片" align={side} value="" options={[{value:'pin',label:pinned?'从导航拿掉':'放到导航',icon:<Pin size={20}/>},{value:'size',label:'调整大小',icon:<Maximize size={20}/>}]} onSelect={onSelect}/></span>;
}
