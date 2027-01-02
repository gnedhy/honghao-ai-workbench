// AI成果共享的概览：本期进度、成果数和最新提报、排行榜、获奖名单、共享会。
import {useLayoutEffect,useMemo,useRef,useState,type ReactNode,type RefObject} from 'react';
import {Blank} from '../components/Blank';
import {toast} from '../components/Toaster';
import {UserAvatar} from '../components/UserAvatar';
import {CalendarDays,ChevronLeft,ChevronRight,ClipboardCheck,FolderPlain} from '../icons';
import {lessMotion} from '../motion';
import type {AiresultsPage} from '../types';
import {Amount} from './airesultsAmount';
import {Art,KindIcon} from './airesultsArt';
import {WinCard} from './airesultsCase';
import {daysLeft,isOpen,unfinished,useAir,type AirPeriod,type Case} from './airesultsData';
import {cnDay,cnParts,cx,headcount,mmdd,peopleOf,useFiles} from './airesultsKit';
import {monthText,Ranking} from './airesultsRanking';
import {stepsOf} from './airesultsSteps';
import './airesultsHome.css';

const month=(period:AirPeriod)=>monthText(period.id);
/** 最上面一条：这一期到哪一步、接下来做什么。 */
function Lead({reviewer,onGo,onReveal}:{reviewer:boolean;onGo:(page:AiresultsPage)=>void;onReveal?:()=>void}){
 const air=useAir(),period=air.overview.period,got=air.overview.current.submitted;
 const button=(text:string,run:()=>void,main=false)=><button type="button" className={cx('aw-b',main&&'is-main')} onClick={run}>{text}</button>;
 if(!period)return <section className="aw-box aw-now"><div><small>AI成果共享</small><b>还没有期次<small>{reviewer?'新建一期后，这里显示提报进度':'期次开放后，这里显示提报进度'}</small></b></div><span/>{reviewer?button('去设置期次',()=>onGo('manage')):button('看案例库',()=>onGo('cases'))}</section>;
 const open=isOpen(period),left=daysLeft(period),close=cnParts(period.closes_at),share=period.share,mine=air.overview.mine.submitted+air.overview.mine.drafts;
 const [title,text]:[string,string]=period.stage==='upcoming'?['还没开始',`${cnDay(period.opens_at)}开始提报`]
  :open?['提报中',`${left?`还有 ${left} 天截止`:'今天截止'}${close.time==='23:59'?'':`，${close.time} 截止`}`]
  :period.stage==='closed'?['提报截止了',`收到 ${got} 项，等开始评审`]
  :period.stage==='reviewing'?['评审中',`一共 ${got} 项，评完就公布`]
  :share.done?['共享会开过了',share.at?cnDay(share.at):'']:['结果公布了',share.at?`${cnDay(share.at)} ${cnParts(share.at).time} 开共享会`:'共享会时间待定'];
 return <section className="aw-box aw-now"><div><small>{period.label}</small><b>{title}{text&&<small>{text}</small>}</b></div>
  <ol aria-label="本期进度">{stepsOf(period).map(({name,day,state})=><li key={name} data-state={state} aria-current={state==='now'?'step':undefined}>{name}<small className="aw-num">{day}</small></li>)}</ol>
  {period.stage==='upcoming'?(reviewer?button('去设置期次',()=>onGo('manage')):button('看案例库',()=>onGo('cases')))
   :open?(reviewer?button('看提报情况',()=>onGo('manage')):button(mine?'再提报一项':'提报一项',()=>{sessionStorage.setItem('airesults:new','1');onGo('submit');},true))
   :period.stage!=='published'?(reviewer?button('去评审',()=>onGo('review'),true):button('看我的提报',()=>onGo('submit')))
   :onReveal&&period.stage==='published'?button('看获奖名单',onReveal,true):button('看案例库',()=>onGo('cases'),true)}
  <Before reviewer={reviewer} onGo={onGo} onReveal={onReveal}/></section>;
}

/** 上一期还没收尾时，在本期下面多一行，开完共享会就没有了。 */
function Before({reviewer,onGo,onReveal}:{reviewer:boolean;onGo:(page:AiresultsPage)=>void;onReveal?:()=>void}){
 const air=useAir(),period=unfinished(air.periods,air.overview.period);if(!period)return null;
 const {at,place}=period.share,won=period.stage==='published';
 const text=won?`结果公布了，${at?`${cnDay(at)} ${cnParts(at).time} 开共享会${place?`，${place}`:''}`:'共享会时间待定'}`:period.stage==='reviewing'?'评审中，评完公布':'提报截止了，等开始评审';
 const [name,run]:[string,(()=>void)|undefined]=won?['看获奖名单',onReveal]:reviewer?['去评审',()=>onGo('review')]:['看我的提报',air.mine.past.some(group=>group.period.id===period.id)?()=>onGo('submit'):undefined];
 return <div className="aw-before"><b>{period.label}</b><span>{text}</span>{run&&<button type="button" onClick={run}>{name}<ChevronRight size={16}/></button>}</div>;
}

/** 横着排的一排卡片：电脑上用箭头翻，手机上用手滑。 */
function useRow():{row:RefObject<HTMLDivElement|null>;arrows:ReactNode}{
 const row=useRef<HTMLDivElement>(null),[edge,setEdge]=useState({start:true,end:true});
 useLayoutEffect(()=>{
  const element=row.current;if(!element)return;
  const look=()=>setEdge(now=>{const start=element.scrollLeft<8,end=element.scrollLeft+element.clientWidth>element.scrollWidth-28;return now.start===start&&now.end===end?now:{start,end};});
  look();element.addEventListener('scroll',look,{passive:true});const watch=new ResizeObserver(look);watch.observe(element);
  return()=>{element.removeEventListener('scroll',look);watch.disconnect();};
 },[]);
 const turn=(way:number)=>row.current?.scrollBy({left:way*Math.max(258,Math.floor(row.current.clientWidth/258)*258-258),behavior:lessMotion()?'auto':'smooth'});
 const arrows=!(edge.start&&edge.end)&&<span className="aw-arrows"><button type="button" aria-label="往左看" disabled={edge.start} onClick={()=>turn(-1)}><ChevronLeft size={18}/></button><button type="button" aria-label="往右看" disabled={edge.end} onClick={()=>turn(1)}><ChevronRight size={18}/></button></span>;
 return {row,arrows};
}
function Winners({period,items,onOpen,onReveal,onAll}:{period:AirPeriod;items:Case[];onOpen:(c:Case)=>void;onReveal:()=>void;onAll:()=>void}){
 const {row,arrows}=useRow();
 return <section><h3 className="aw-head">{month(period)}获奖<em>{items.length} 项，{headcount(items)} 个人</em><span className="aw-links"><button type="button" onClick={onReveal}>重看揭晓</button><button type="button" onClick={onAll}>全部获奖</button></span>{arrows}</h3>
  <div ref={row} className="aw-strip" tabIndex={-1}>{items.map(c=><WinCard key={c.id} c={c} onOpen={onOpen}/>)}</div></section>;
}
/** 共享会：谁上台、讲什么，点开就是那份 PPT。 */
function Meeting({period,items,total,onOpen,onAll}:{period:AirPeriod;items:Case[];total:number;onOpen:(c:Case)=>void;onAll:()=>void}){
 const [files,open]=useFiles(),{share}=period,decks=items.reduce((n,c)=>n+c.decks.length,0);
 return <section><h3 className="aw-head">{month(period)}共享会<em>{share.at?`${cnDay(share.at)}${share.done?'':` ${cnParts(share.at).time}`}`:'时间待定'}{!share.done&&share.place?`，${share.place}`:''}<span className="aw-pc">{items.length>0&&`，${items.length} 项上台`}{decks>0&&`，${decks} 份 PPT`}</span></em>{total>0&&<span className="aw-links"><button type="button" onClick={onAll}>全部分享</button></span>}</h3>
  {items.length?<div className="aw-talks">{items.map((c,i)=>{const deck=c.decks[0];return <button key={c.id} type="button" className="aw-talk" onClick={()=>deck?open({id:deck.id,name:deck.filename,size:deck.size,src:deck.src,view:`${deck.src}/preview?reader=pages`,download:`${deck.src}?download=true`}):onOpen(c)}><span><span className="aw-scene"><Art kind={c.mainKind}/><b>{c.name}</b><small>第 {i+1} 讲{!deck&&'，PPT 还没传'}</small></span></span><span className="aw-by"><UserAvatar className="aw-face" user={{id:c.id,display_name:peopleOf(c.owner)[0]??c.owner,avatar_id:c.ownerAvatar}}/><span>{c.owner}<small>{c.dept}</small></span></span></button>;})}</div>
   :<div className="aw-box aw-none"><Blank icon={<CalendarDays size={24}/>} title="还没定谁上台">定好以后，分享的人和 PPT 会放在这里</Blank></div>}{files}</section>;
}
function Latest({reviewer,onItem}:{reviewer:boolean;onItem:(id:string,period:string)=>void}){
 const air=useAir(),{latest,period}=air.overview;
 return <section className="aw-box aw-latest"><h3>最新提报</h3>{latest.length?latest.slice(0,5).map(row=>{const open=reviewer||row.mine;
   return <button key={row.id} type="button" onClick={()=>open?onItem(row.id,row.period_id):toast('结果公布后能看内容',{tone:'info'})}><i><KindIcon kind={row.kinds[0]??''}/></i><span><b>{row.name}</b><small>{[row.owner_name,row.department].filter(Boolean).join(' · ')}</small></span><em className="aw-num">{mmdd(row.submitted_at)}</em></button>;})
  :<Blank icon={period?<ClipboardCheck size={24}/>:<FolderPlain size={24}/>} title={period?'这一期还没有提报':'还没有期次'}>{period?'有人提交后会出现在这里':reviewer?'到「提报管理」里新建一期':'期次开放后，这里能看到最新的提报'}</Blank>}</section>;
}

export function Home({reviewer,onGo,onOpen,onItem,onAwards,onShares,onReveal}:{reviewer:boolean;onGo:(page:AiresultsPage)=>void;onOpen:(c:Case)=>void;onItem:(id:string,period:string)=>void;onAwards:(period:string)=>void;onShares:()=>void;onReveal:()=>void}){
 const air=useAir(),{period,library}=air.overview,published=period?.stage==='published';
 // 本期公布了看本期的名单，否则看最近公布的一期
 const result=published?period:[...air.periods,...air.casePeriods].find(p=>p.id===library.latest_period)??null;
 const items=useMemo(()=>air.cases.filter(c=>c.period===result?.id&&c.tier).sort((a,b)=>a.awardOrder-b.awardOrder),[air.cases,result?.id]);
 const talks=air.cases.filter(c=>c.period===result?.id&&c.shareOrder!=null).sort((a,b)=>a.shareOrder!-b.shareOrder!),total=air.cases.filter(c=>c.decks.length).length;
 return <div className="aw aw-home">
  <Lead reviewer={reviewer} onGo={onGo} onReveal={items.length?onReveal:undefined}/>
  <div className="aw-pair"><Amount/><Latest reviewer={reviewer} onItem={onItem}/></div>
  <Ranking/>
  {result&&items.length>0&&<Winners key={result.id} period={result} items={items} onOpen={onOpen} onReveal={onReveal} onAll={()=>onAwards(result.id)}/>}
  {result&&<Meeting period={result} items={talks} total={total} onOpen={onOpen} onAll={onShares}/>}
 </div>;
}
