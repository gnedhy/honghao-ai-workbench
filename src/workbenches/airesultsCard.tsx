// 应用页上「AI成果共享」那张卡片：左边是和你有关的一件事，右边是各中心、部门、个人的提报数。
import {useEffect} from 'react';
import {Filter} from '../icons';
import type {AiresultsPage,CurrentUser} from '../types';
import {useNews,useShown} from '../workbenchNews';
import {daysLeft,loadAir,TIER_NAMES,useAir,type AirCardData,type AirPeriod,type AirScope} from './airesultsData';
import {stepsOf} from './airesultsSteps';
import {APP_ICONS} from '../components/appIcons';
import './airesultsCard.css';

/** 五种大小：小、中、半行高、整行矮、整行高。手机上只有前三种 */
export type CardSize='s'|'m'|'l'|'x'|'w';
/** 按钮带去哪里 */
export type CardGo=AiresultsPage|'new'|'reveal'|'final';
type Matter={title:string;note:string;/** 小卡写短一点 */brief?:string;briefNote?:string;button?:[string,CardGo]};
export type AirFace={matter:Matter;scope:AirScope|null;scopes:AirScope[];period:AirPeriod|null;/** 柱子数的是哪一期 */counted:AirCardData['counted'];/** 等我确认名单的那一期 */final:string|null;fresh:number;loading:boolean};

const date=(at:string)=>{const day=new Date(at);return `${day.getMonth()+1} 月 ${day.getDate()} 日`;};
const month=(period:{id:string})=>`${Number(period.id.slice(5))} 月`;

export function useAirFace(user:CurrentUser,on:boolean,picked:string):AirFace{
  const air=useAir(),news=useNews(),reviewer=user.is_system_admin||(user.scope_levels.airesults??0)>=3;
  useEffect(()=>{if(on)void loadAir();},[on]);
  const replies=reviewer?news?.replies??[]:[],finals=reviewer?news?.finals??[]:[],fresh=replies.length+finals.length;
  useShown('replies',on&&replies.length>0);useShown('finals',on&&finals.length>0);
  const none={scope:null,scopes:[],period:null,counted:null,final:null,fresh:0};
  if(!air.ready)return{...none,matter:air.error?{title:'没有读出来',note:'点开再试'}:{title:'',note:''},loading:!air.error};
  const {period,card,mine,current}=air.overview;
  const scopes=card.scopes,scope=scopes.find(row=>row.id===picked)??scopes[0]??null;
  return{matter:matterOf(),scope,scopes,period,counted:card.counted,final:card.final,fresh,loading:false};

  function matterOf():Matter{
    if(!period)return{title:'还没有期次',note:reviewer?'新建一期后就能提报':'开放后就能提报'};
    if(card.final)return{title:'请您确认获奖名单',brief:'请您确认名单',note:'等您点头就公布',button:['看名单','final']};
    if(finals.length)return{title:'获奖名单已确认',brief:'名单已确认',note:`${finals[0].name}确认了，可以公布`,button:['去公布','review']};
    if(replies.length)return{title:`${replies.length} 项有新回复`,note:replies.length>1?`${replies[0].name}等`:replies[0].name,button:['看回复','review']};
    const todo=card.review?card.review.total-card.review.done:0;
    if(card.review&&todo)return{title:`${todo} 项要你审`,note:`一共要审 ${card.review.total} 项，已审 ${card.review.done} 项`,briefNote:`已审 ${card.review.done} 项`,button:[card.review.done?'接着审':'开始审','review']};
    if(period.stage==='upcoming')return{title:`${date(period.opens_at)}开始提报`,note:`${date(period.closes_at)}截止`};
    if(period.stage==='collecting'){
      if(card.lacking)return{title:`${card.lacking} 项要补材料`,note:'提报截止前还能补',briefNote:'截止前还能补',button:['看哪几项','manage']};
      const left=daysLeft(period);
      return{title:left>1?`提报还剩 ${left} 天`:'提报今天截止',
        note:mine.submitted?`你提报了 ${mine.submitted} 项，还能再报`:mine.drafts?'你有草稿还没提交':'这期你还没提报',
        briefNote:mine.submitted?`你提报了 ${mine.submitted} 项`:mine.drafts?'有草稿没提交':'你还没提报',brief:left>1?`提报还剩 ${left} 天`:'今天截止',
        button:mine.drafts&&!mine.submitted?['接着填','submit']:[mine.submitted?'再报一项':'提报一项','new']};
    }
    if(period.stage==='closed')return{title:'提报截止了',note:reviewer?`收到 ${current.submitted} 项，等开始评审`:'等开始评审',...(reviewer?{button:['去评审','review'] as [string,CardGo]}:{})};
    if(period.stage==='reviewing'){
      if(card.review)return{title:'你都审完了',note:`一共审了 ${card.review.total} 项`,button:['看评审','review']};
      return{title:mine.submitted?'你的成果在评审':'正在评审',note:'评完就公布获奖名单',briefNote:'评完就公布'};
    }
    if(card.won)return{title:'你获奖了',note:`${card.won.name}，${TIER_NAMES[card.won.tier]}`,briefNote:`${month(period)}，${TIER_NAMES[card.won.tier]}`,button:['看结果','reveal']};
    return scopes[0]?.total?{title:'看看谁获奖了',note:'他们的做法，你也能用',briefNote:`${month(period)}获奖 ${scopes[0].total} 项`,button:['看名单','reveal']}:{title:'结果公布了',note:'这一期没有获奖成果'};
  }
}

const Star=()=><svg className="air-card__star" viewBox="0 0 40 40" aria-hidden="true"><path d="M20.49 3.17Q23.88 16.12 36.83 19.51Q39.19 20 36.83 20.49Q23.88 23.88 20.49 36.83Q20 39.19 19.51 36.83Q16.12 23.88 3.17 20.49Q.81 20 3.17 19.51Q16.12 16.12 19.51 3.17Q20 .81 20.49 3.17Z"/></svg>;
/** 柱子最高和最矮多少，按卡片大小 */
const TALL:Record<CardSize,[number,number]>={s:[0,0],m:[90,54],x:[90,54],l:[112,70],w:[178,86]},TALL_PHONE:Record<CardSize,[number,number]>={...TALL,m:[74,48],l:[116,62]};
const BY={center:['各中心','你们中心','你们'],department:['各部门','你们部门','你们'],person:['每人','你','你']} as const;
export const scopeName=(scope:AirScope)=>scope.id||'全公司';

export function AirCard({face,size,phone,onGo,onFilter}:{face:AirFace;size:CardSize;phone:boolean;onGo:(to:CardGo)=>void;onFilter:(button:HTMLElement)=>void}){
  const {matter,scope,scopes,period,counted}=face,big=size==='l'||size==='w',rows=scope?.rows??[],own=rows.findIndex(row=>row.mine),won=!!counted?.published;
  const top=rows[0]?.n??1,[most,least]=(phone?TALL_PHONE:TALL)[size],height=(n:number)=>Math.round(least+(most-least)*(n-1)/Math.max(1,top-1));
  const rank=(n:number)=>1+rows.filter(row=>row.n>n).length,mine=rows[own],ahead=mine&&rows.filter(row=>row.n>mine.n).pop();
  // 提报期里才说还差几项，这时候还来得及
  const gap=period?.stage==='collecting'&&counted?.id===period.id&&ahead?ahead.n-mine.n+1:0,to=gap?rank(ahead!.n)===1?'一':` ${rank(ahead!.n)}`:'';
  const [each,us,we]=BY[scope?.by??'center'],what=won?'获奖':'提报',when=counted?month(counted):'';
  const caption=`${when}${each}${what}数`,total=scope?`${caption}，${scopeName(scope)} ${scope.total} 项`:'';
  // 前三名按领奖台的样子排：第一名在中间；自己不在前三就排在最右边
  const narrow=phone&&!!scope?.id,order=(narrow?(size==='m'?(own>0?[0]:[1,0]):own>2?[1,0]:[1,0,2]):[1,0,2]).filter(at=>rows[at]);
  if(own>=0&&!order.includes(own)&&(own>2||narrow))order.push(own);
  const line=size==='m'||size==='x'?!mine?rows.length?phone?caption:total:matter.note:phone?`${when}${we}${what} ${mine.n} 项`
    :size==='m'&&gap?`${when}${we}第 ${rank(mine.n)}，再报 ${gap} 项到第${to} 名`:`${when}${us}${won?` ${mine.n} 项获奖`:gap?'':`提报 ${mine.n} 项`}${gap?'':'，'}排第 ${rank(mine.n)}${gap?`，再报 ${gap} 项就到第${to} 名`:''}`:matter.note;
  const filter=scopes.length>1&&size!=='s'&&!(phone&&size==='m');
  return <div className="air-card" data-size={size} data-phone={phone||undefined} aria-busy={face.loading||undefined}>
    <b>AI成果共享</b><span className="air-card__icon">{APP_ICONS.airesults.card}</span>
    {filter&&<button type="button" className="air-card__filter" aria-label="筛选" title="筛选" data-on={!!scope?.id||undefined} onClick={event=>onFilter(event.currentTarget)}><Filter size={20}/></button>}
    {size!=='s'&&rows.length>0&&<span className="air-card__bars" data-narrow={narrow||undefined} key={scope!.id} aria-hidden="true">{order.map(at=>{
      const row=rows[at],short=row.mine&&gap?height(ahead!.n===top?top:ahead!.n)-height(row.n)-4:0;
      return <span key={row.name} data-main={row.mine||own<0&&!at||undefined} style={{height:height(row.n)}}>{row.n===top&&<Star/>}{short>=9&&at<3&&<i style={{height:short}}/>}<strong>{row.n}</strong><small>{row.mine?we:scope!.by==='center'?row.name.replace('中心',''):row.name}</small></span>;})}</span>}
    <span className="air-card__matter"><strong>{size==='s'||phone&&size==='m'?matter.brief??matter.title:matter.title}</strong><small>{size==='s'?matter.briefNote??matter.note:line}</small></span>
    {big&&matter.button&&<button type="button" className="air-card__go" onClick={()=>onGo(matter.button![1])}>{matter.button[0]}</button>}
    {(size==='w'||size==='x')&&period&&<ol className="air-card__steps">{stepsOf(period).map(step=><li key={step.name} data-state={step.state}>{step.name}<small>{step.day}</small></li>)}</ol>}
    {big&&<span className="air-card__caption" data-alone={!filter||undefined}>{!rows.length?scope?`${when}${scopeName(scope)}还没有人${what}`:'':phone?caption:size==='w'&&gap?`${total}，${we}再报 ${gap} 项就到第${to} 名`:total}</span>}
    {size!=='s'&&rows.length>0&&<span className="sr-only">{total}：{rows.slice(0,3).map(row=>`${row.mine?we:row.name} ${row.n} 项`).join('，')}{own>2?`，${we} ${mine.n} 项`:''}</span>}
  </div>;
}
