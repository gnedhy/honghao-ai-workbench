import {useEffect,useState,type ReactNode} from 'react';
import {NavIcon} from '../components/NavIcon';
import {PluginIcon} from '../components/PluginIcon';
import {UserAvatar} from '../components/UserAvatar';
import {ArrowUp,Check,MessageCircle} from '../icons';
import {lessMotion} from '../motion';
import type {CurrentUser} from '../types';
import {Art} from '../workbenches/airesultsArt';
import {useAir} from '../workbenches/airesultsData';

const Say=({children}:{children:string})=><div className="wl-say"><p>{children}</p><i><ArrowUp size={18}/></i></div>;
const Row=({name,children}:{name:string;children:ReactNode})=><div className="wl-row"><span>{name}</span><b>{children}</b></div>;
const Done=({children}:{children:string})=><div className="wl-done"><i><Check size={14}/></i>{children}</div>;

const MONTHS=[['8月',65],['9月',74],['10月',70],['11月',84],['12月',93],['1月',100]] as const;
/** 聊天里图表回复的样子，配色和它一样；数是编的，写明示例 */
const Chart=()=><div className="wl-chart"><p><b>860</b><span>万元</span><em>比上月多 7.5%</em><small>示例数据</small></p>
  <div className="wl-bars">{MONTHS.map(([name,height],at)=><div key={name} data-now={at===MONTHS.length-1||undefined}><i style={{height:`calc((100% - 24px) * ${height/100})`,animationDelay:`${.12+at*.07}s`}}/><span>{name}</span></div>)}</div>
  <div className="wl-ring"><svg viewBox="0 0 84 84"><circle cx="42" cy="42" r="36"/><circle cx="42" cy="42" r="36" pathLength="100"/></svg><b>86%</b><span>目标完成</span></div></div>;

/** 一句话能做的几样。自己轮着放，点了就停在那一样。 */
export function SayScene({user,tasks,data,wecom}:{user:CurrentUser;tasks:boolean;/** 能不能查公司系统 */data:boolean;/** 能不能连企业微信 */wecom:boolean}) {
  const all=[
    {name:'问个问题',say:data?'这个月卖得怎么样？':'把这张销售表画成图',title:'本月销售',body:<Chart/>,done:'有数字的回答，直接画成图'},
    {name:'写份材料',say:'把会议记录整理成一页纪要',title:'新品评审会纪要',body:<div className="wl-doc">{[92,100,76,0,96,84].map((width,at)=><s key={at} style={{width:`${width}%`}}/>)}</div>,done:'做好的文件，都存在资料库'},
    ...(tasks?[{name:'安排事情',say:'让我这周五前把包装尺寸问清楚',title:'把包装尺寸问清楚',body:<><Row name="负责人"><UserAvatar user={user} className="wl-face"/>我</Row><Row name="截止">这周五</Row><Row name="提醒">提前一天</Row></>,done:'确认以后，就在待办里'}]:[]),
    ...(wecom?[{name:'企业微信',say:'我明天有哪些会',title:<><PluginIcon name="企业微信" kind="link" size={24}/>明天有 2 个会</>,body:<div className="wl-meets"><div><time>09:30</time><span>新品评审会<small>二楼小会议室</small></span></div><div><time>14:00</time><span>包装打样讨论<small>线上</small></span></div></div>,done:'连一次企业微信，就能查、能约'}]:[]),
  ];
  const [at,setAt]=useState(0),[held,setHeld]=useState(false),now=all[at%all.length];
  useEffect(()=>{if(held||lessMotion())return;const timer=setTimeout(()=>setAt(value=>(value+1)%all.length),4200);return()=>clearTimeout(timer);},[at,held,all.length]);
  return <div className="wl-talk"><div key={now.name} className="wl-turn"><Say>{now.say}</Say><div className="wl-card"><h3>{now.title}</h3>{now.body}<Done>{now.done}</Done></div></div>
    <div className="wl-picks">{all.map((item,index)=><button key={item.name} type="button" aria-pressed={item===now} onClick={()=>{setHeld(true);setAt(index);}}>{item.name}</button>)}</div></div>;
}

export type Place='todo'|'library'|'plugins'|'apps';
const Line=({width,done}:{width:number;done?:boolean})=><div data-done={done||undefined}><i>{done&&<Check size={14}/>}</i><s style={{width:`${width}%`}}/></div>;
const PAPER={text:'M16 42h34M16 52h44M16 62h44M16 72h28',slide:'M16 42h44v24H16zM16 76h30',table:'M16 44h44v34H16zM16 55h44M16 66.5h44M31 44v34M45.5 44v34'};
const Paper=({kind}:{kind:keyof typeof PAPER})=><svg viewBox="0 0 76 96" width="76" height="96" data-kind={kind}><path className="is-page" d="M10 1h40l25 25v59a10 10 0 0 1-10 10H10A10 10 0 0 1 1 85V11A10 10 0 0 1 10 1z"/><path d="M50 1v17a8 8 0 0 0 8 8h17"/><path className="is-line" d={PAPER[kind]}/></svg>;
const ART:Record<Place,ReactNode>={
  todo:<div className="wl-lines"><Line done width={52}/><Line width={78}/><Line width={64}/></div>,
  library:<div className="wl-papers"><Paper kind="text"/><Paper kind="slide"/><Paper kind="table"/></div>,
  plugins:<div className="wl-plugs">{['客户管理','企业微信','生产系统'].map(name=><PluginIcon key={name} name={name} kind="link" size={56}/>)}</div>, // ds-allow: 插画里的图标
  apps:<svg viewBox="0 0 200 100" width="200" height="100" className="wl-steps"><rect x="22" y="52" width="46" height="70" rx="10"/><rect x="77" y="28" width="46" height="90" rx="10"/><rect x="132" y="64" width="46" height="60" rx="10"/><path d="M100 2c1.800 7.600 3.400 9.200 11 11-7.600 1.800-9.200 3.400-11 11-1.800-7.600-3.400-9.200-11-11 7.600-1.800 9.200-3.400 11-11z"/></svg>,
};
/** 常用的几处，只放这个人能进的 */
export const PlaceScene=({places}:{places:{id:Place;name:string;note:string}[]})=><div className="wl-places" data-count={places.length}>{places.map(({id,name,note})=><div key={id} data-place={id}><div className="wl-art">{ART[id]}</div><h3><NavIcon name={id}/>{name}</h3><p>{note}</p></div>)}</div>;


const LATER:{id:'chat'|'todo'|'library'|'plugins';name:string}[]=[{id:'chat',name:'聊天'},{id:'todo',name:'待办'},{id:'library',name:'资料库'},{id:'plugins',name:'插件'}];
/** 只开通了成果共享的人：上面两处现在就能用，下面虚线里是还没开通的 */
export function AwardScene({uses}:{uses:{tasks:boolean;team:boolean;library:boolean;plugins:boolean}}) {
  const air=useAir(),period=air.ready?air.overview.period:null,end=period?.stage==='collecting'?new Date(period.closes_at):null;
  const later=LATER.filter(({id})=>id==='chat'||!(id==='todo'?uses.tasks||uses.team:uses[id]));
  return <div className="wl-places" data-count="award">
    <div data-place="apps"><div className="wl-art">{ART.apps}</div><h3>提报成果</h3><p>{end?`${end.getMonth()+1} 月 ${end.getDate()} 日截止`:'用 AI 省了事，就报上来'}</p></div>
    <div data-place="cases"><div className="wl-art"><Art kind="skill"/></div><h3>看案例</h3><p>同事怎么做的</p></div>
    <section className="wl-later"><small>还没开通</small><div>{later.map(({id,name})=><span key={id}>{id==='chat'?<MessageCircle size={20}/>:<NavIcon name={id}/>}{name}</span>)}</div></section>
  </div>;
}
