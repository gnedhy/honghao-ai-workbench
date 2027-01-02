import {BrandPair,SLOGAN} from '../components/BrandPair';
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {fetchJson,workspaceHeaders,type ServiceConnection} from '../api';
import {Pal} from '../buddy/Pal';
import {authorIds,mergedAt,ordered,type ChangelogEntry,type ChangelogGroup} from '../components/changelogOrder';
import {BrandIcon} from '../components/ModelBrand';
import {useSheetMode} from '../components/sheet';
import {UserAvatar} from '../components/UserAvatar';
import {ChevronRight,Maximize,Minimize} from '../icons';
import {Fail,Tools,Wait} from './frame';
import {useStack} from './ui';
import {readNoticeDesk,SentList,sentLine,UpdateNotice,type NoticeDesk} from './UpdateNotice';
import './about.css';

/** 更新日志里的人只记账号编号，名字和头像按账号资料取，不写进仓库。 */
type Author={id:string;display_name:string;avatar_id:number|null};
const changelogUrl=new URL('../components/changelog.json',import.meta.url).href;
const dayOf=(date:string)=>{const today=new Date(),shift=(days:number)=>new Date(today.getFullYear(),today.getMonth(),today.getDate()-days).toLocaleDateString('sv');return date===shift(0)?'今天':date===shift(1)?'昨天':date.startsWith(String(today.getFullYear()))||Date.now()-Date.parse(date)<183*864e5?date.slice(5):date;};
const nameOf=(entry:ChangelogEntry)=>entry.version??dayOf(entry.date);
const total=(entry:ChangelogEntry)=>entry.groups.reduce((sum,group)=>sum+group.items.length,0);
const small=(paths:ReactNode)=><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths}</svg>;
const ROLE_ICONS={开发:small(<path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.6 5l-3.2 14"/>),测试:small(<path d="M9 3.5h6M10 3.5v5.7L4.9 17.6a2 2 0 0 0 1.7 3h10.8a2 2 0 0 0 1.7-3L14 9.2V3.5M7.4 14.5h9.2"/>),'审批+发布':small(<><circle cx="12" cy="12" r="9"/><path d="m8.2 12.3 2.6 2.6 5-5.4"/></>)};
type Role=keyof typeof ROLE_ICONS;

const Brick=({x,y,wide=2}:{x:number;y:number;wide?:number})=><g>{Array.from({length:wide},(_,at)=><rect key={at} x={x+8+at*28} y={y-7} width="16" height="12" rx="3"/>)}<rect x={x} y={y} width={wide*28+4} height="28" rx="6"/></g>;
const WALL=[[4,112],[68,112,3],[160,112],[224,112,3],[316,112],[380,112,3],[472,112,3],[208,80],[272,80],[352,80,3],[444,80,4],[260,48,3],[416,48],[480,48,3],[500,16]];
const WALL_PHONE=[[-12,124,6],[164,124,7],[-30,156,6],[146,156,8],[-30,92],[34,92],[98,92,3],[190,92],[254,92],[318,92]];

/** 关于搭子：是谁的平台、现在是哪一版，和每一版更新了什么。 */
export function About({ownerId,connection,chat,admin,at=''}:{/** 管理员能把更新发给同事 */admin:boolean;/** 从通知点进来要看的那一天 */at?:string;ownerId:string;connection:ServiceConnection;/** 没开通聊天的人，引擎那格写「未启用」 */chat:boolean}) {
  const phone=useSheetMode(),{top,push,pop}=useStack();
  const [entries,setEntries]=useState<ChangelogEntry[]|null>(null),[authors,setAuthors]=useState<Record<string,Author>>({}),[failed,setFailed]=useState(false),[again,setAgain]=useState(0),[engine,setEngine]=useState('正在读取'),[day,setDay]=useState(at),[desk,setDesk]=useState<NoticeDesk|null>(null),[panel,setPanel]=useState<'send'|'sent'|null>(null);
  const readDesk=()=>{if(admin)void readNoticeDesk().then(setDesk,()=>{});},first=useRef(readDesk);
  useEffect(()=>first.current(),[]);
  useEffect(()=>{
    let live=true;setFailed(false);
    void fetchJson<ChangelogEntry[]>(changelogUrl).then(async value=>{
      if(!live)return;
      setEntries([...value].sort((a,b)=>b.date.localeCompare(a.date)));
      const ids=authorIds(value);
      if(ids.length){const found=await fetchJson<Record<string,Author>>(`/api/changelog/authors?avatars=1&ids=${ids.join(',')}`).catch(()=>({}));if(live)setAuthors(found);}
    }).catch(()=>{if(live)setFailed(true);});
    return()=>{live=false;};
  },[again]);
  useEffect(()=>{
    if(!chat)return;
    const controller=new AbortController(),show=(text:string)=>{if(!controller.signal.aborted)setEngine(text);};
    void fetchJson<{status:string;version?:string;reason:string|null}>('/api/conversations/runtime-status',{signal:controller.signal,headers:workspaceHeaders(ownerId)})
      .then(value=>show(value.status==='configured'&&typeof value.version==='string'?value.version:value.reason==='runtime_not_configured'?'未配置':'未连接')).catch(()=>show('未连接'));
    return()=>controller.abort();
  },[ownerId,chat]);
  const latest=entries?.[0],picked=(phone?top?.arg:day)||latest?.date,entry=entries?.find(item=>item.date===picked)??latest,big=top?.id==='log';
  // 放大和还原的按钮互相替换，光标跟过去
  const sized=useRef<HTMLButtonElement>(null),was=useRef(big);
  useEffect(()=>{if(was.current!==big){was.current=big;sized.current?.focus({preventScroll:true});}},[big]);
  // 手机上从通知点进来，要看的不是最新一版时直接打开那一版
  const landed=useRef(!at);
  useEffect(()=>{if(landed.current||!entries)return;landed.current=true;const found=entries.find(item=>item.date===at);if(phone&&found&&found!==entries[0])push({id:'version',arg:at,title:nameOf(found)});},[entries,phone,at,push]);
  const sentOf=(item:ChangelogEntry)=>desk?.sent.filter(row=>row.day===item.date)??[];
  const tell=(item:ChangelogEntry)=>{const [last]=sentOf(item);return desk&&<div className="ab-tell">{last&&<button type="button" className="pe-try" onClick={()=>setPanel('sent')}>{sentLine(last)}</button>}<button type="button" className="sx-btn" onClick={()=>setPanel('send')}>{last?'再发':'通知同事'}</button></div>;};
  const head=(item:ChangelogEntry,tool=false)=><header><b>{nameOf(item)}</b><small>{[item.version&&dayOf(item.date),!(phone&&sentOf(item).length)&&`${total(item)} 项更新`].filter(Boolean).join(' · ')}</small>{tell(item)}{tool&&<button ref={sized} type="button" className="sx-icon" aria-label="放大更新日志" title="放大" onClick={()=>push({id:'log',title:'更新日志'})}><Maximize size={18}/></button>}</header>;
  const groups=(item:ChangelogEntry)=><div className="ab-groups" key={item.date} tabIndex={-1}>{ordered(item.groups).map((group,at)=><Update key={at} group={group} date={item.date} latest={item===latest&&at===0} authors={authors}/>)}</div>;
  const panels=entry&&desk&&(panel==='send'?<UpdateNotice entry={entry} desk={desk} onSent={()=>{setPanel(null);readDesk();}} onClose={()=>setPanel(null)}/>:panel==='sent'&&<SentList name={nameOf(entry)} rows={sentOf(entry)} onClose={()=>setPanel(null)}/>);
  if(phone&&top?.id==='version'&&entry)return <div className="sx-page">{panels}<div className="ab-sub"><small>{[entry.version&&dayOf(entry.date),`${total(entry)} 项更新`].filter(Boolean).join(' · ')}</small>{tell(entry)}</div><section className="sx-card ab-one">{groups(entry)}</section></div>;
  const body=failed?<div className="sx-card sx-fill"><Fail title="更新日志无法读取" onAction={()=>setAgain(value=>value+1)}/></div>:!entry||!entries?<div className="sx-card sx-fill"><Wait>正在读取更新日志</Wait></div>
    :phone?<><section className="sx-card ab-one">{head(latest!)}{groups(latest!)}</section>{entries.length>1&&<section className="sx-card ab-old"><h3>以前的更新</h3>{entries.slice(1).map(item=><button key={item.date} type="button" onClick={()=>push({id:'version',arg:item.date,title:nameOf(item)})}><span>{nameOf(item)}</span><small>{item.version&&dayOf(item.date)}</small><ChevronRight size={16} aria-hidden="true"/></button>)}</section>}</>
    :<section className="sx-card ab-log"><nav aria-label="版本"><h3>{big?'版本':'更新日志'}</h3><div>{entries.map(item=><button key={item.date} type="button" aria-current={item===entry?'true':undefined} onClick={()=>setDay(item.date)}><span>{nameOf(item)}</span><small>{item.version&&dayOf(item.date)}</small></button>)}</div></nav><div>{head(entry,!big)}{groups(entry)}</div></section>;
  return <div className="sx-page sx-page--fill">{panels}
    {big&&!phone?<Tools><button ref={sized} type="button" className="sx-icon" aria-label="还原更新日志" title="还原" onClick={()=>pop()}><Minimize size={18}/></button></Tools>
      :<section className="ab-hero"><svg className="ab-wall" viewBox="0 0 560 136" aria-hidden="true">{WALL.map(([x,y,wide])=><Brick key={`${x}-${y}`} x={x} y={y} wide={wide}/>)}</svg><svg className="ab-wall is-phone" viewBox="0 0 353 190" aria-hidden="true">{WALL_PHONE.map(([x,y,wide])=><Brick key={`${x}-${y}`} x={x} y={y} wide={wide}/>)}</svg>
        <div className="ab-brand"><BrandPair/><p>{SLOGAN}</p></div>
        <div className="ab-facts"><div><i className="is-brick"><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path fill="currentColor" d="M6.2 5.5h3.6a1 1 0 0 1 1 1V9h2.4V6.5a1 1 0 0 1 1-1h3.6a1 1 0 0 1 1 1V9h.7a1.5 1.5 0 0 1 1.5 1.5V17a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17v-6.5A1.5 1.5 0 0 1 4.5 9h.7V6.5a1 1 0 0 1 1-1z"/></svg></i><span><b>{connection.state==='online'?connection.health.api_version:'未连接'}</b><small>{['版本',latest&&connection.state==='online'&&`${dayOf(latest.date)}更新`].filter(Boolean).join(' · ')}</small></span></div>
          <div><i><BrandIcon brand="openai" size={24}/></i><span><b>{chat?engine:'未启用'}</b><small>Codex Harness</small></span></div></div></section>}
    {body}
  </div>;
}

function Update({group,date,latest,authors}:{group:ChangelogGroup;date:string;latest:boolean;authors:Record<string,Author>}) {
  const one=group.items.length===1&&group.items[0][0]===group.title;
  const people:[string|undefined,Role[]][]=group.dev?[[group.dev,['开发']],[group.test,['测试']],[group.by,['审批+发布']]]:group.test?[[group.test,['测试']],[group.by,['开发','审批+发布']]]:[[group.by,['开发','审批+发布']]];
  return <section><h4><span>{group.title}{latest&&<i>最新</i>}</span>{group.merged_at&&<time dateTime={group.merged_at}>{mergedAt(group.merged_at,date)}</time>}</h4>
    <div className="ab-people">{people.map(([id,roles])=>{const user=authors[id??''];return user&&<span key={user.id} title={roles.join('、')}>{user.display_name==='克老师'||user.display_name==='克同学'?<i className="ab-face companion-face" aria-hidden="true"><Pal still head who={user.display_name==='克老师'?'owl':'cat'}/></i>:<UserAvatar user={user} className="ab-face"/>}{user.display_name}{roles.map(role=><em key={role}>{ROLE_ICONS[role]}<small>{role}</small></em>)}</span>;})}</div>
    <dl>{one?<div>{group.items[0].slice(1).map(text=><dd key={text}>{text}</dd>)}</div>:group.items.map(([title,...more],at)=><div key={at}><dt>{title}</dt>{more.map(text=><dd key={text}>{text}</dd>)}</div>)}</dl>
  </section>;
}
