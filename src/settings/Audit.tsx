import {useEffect,useRef,useState,type ReactNode} from 'react';
import {fetchAuditEvents} from '../api';
import {MoreMenu,PillMenu} from '../components/MoreMenu';
import {useSheetMode} from '../components/sheet';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {Award,Check,ChevronLeft,ChevronRight,FolderKanban,List,Lock,MoreHorizontal,Search,Sliders,ToggleSwitch,TriangleAlert,User,X,type LucideIcon} from '../icons';
import type {AuditEvent,AuditPage} from '../types';
import {useStaticJson} from '../useStaticJson';
import {Fail,None,Tools,Wait,Warn} from './frame';
import {Toggle} from './ui';
import './audit.css';

const PERIODS=[{value:'all',label:'全部时间'},{value:'1',label:'今天'},{value:'7',label:'近 7 天'},{value:'30',label:'近 30 天'}];
const ICONS:Record<string,LucideIcon>={all:List,security:Lock,accounts:User,modules:ToggleSwitch,ai:Sliders,airesults:Award,workmanagement:FolderKanban,other:MoreHorizontal};
/** 选的时间：近几天，或者图上点的那一天（日期） */
const rangeOf=(time:string)=>{
  if(time==='all')return {};
  if(time.includes('-'))return {since:new Date(`${time}T00:00:00+08:00`).toISOString(),until:new Date(Date.parse(`${time}T00:00:00+08:00`)+864e5).toISOString()};
  const start=new Date();start.setHours(0,0,0,0);start.setDate(start.getDate()-Number(time)+1);return {since:start.toISOString()};
};
const dayOf=(value:string)=>{const date=new Date(value),today=new Date(),yesterday=new Date(today);yesterday.setDate(today.getDate()-1);if(date.toDateString()===today.toDateString())return '今天';if(date.toDateString()===yesterday.toDateString())return '昨天';const text=date.toLocaleDateString('sv');return date.getFullYear()===today.getFullYear()?text.slice(5):text;};
const timeOf=(value:string)=>new Date(value).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false});
const FIRST={category:'all',actor:'all',time:'all',hideLogins:true,attentionOnly:false,page:1};
const VIEW='honghao-audit-view';
type View={paged:boolean;size:number};
const readView=():View=>{try{const value=JSON.parse(localStorage.getItem(VIEW)??'') as View;return {paged:value.paged!==false,size:[25,50,100].includes(value.size)?value.size:25};}catch{return {paged:true,size:25};}};

/** 审计日志：谁在什么时候做了什么。上面是近 30 天每天多少条，点一天只看那天。 */
export function Audit() {
  const phone=useSheetMode(),[labels,labelsFailed,again]=useStaticJson<typeof import('../components/auditLabels.json')>(new URL('../components/auditLabels.json?no-inline',import.meta.url).href);
  const [query,setQuery]=useState(FIRST),[view,setView]=useState(readView),[data,setData]=useState<AuditPage|null>(null),[failed,setFailed]=useState(false),[loading,setLoading]=useState(true),[attempt,setAttempt]=useState(0),list=useRef<HTMLDivElement>(null);
  const change=(next:Partial<typeof FIRST>)=>setQuery(current=>({...current,page:1,...next}));
  const show=(next:Partial<View>)=>{const value={...view,...next};setView(value);change({});try{localStorage.setItem(VIEW,JSON.stringify(value));}catch{/* 存不了就只管这一次 */}};
  useEffect(()=>{
    const controller=new AbortController(),live=()=>!controller.signal.aborted;setFailed(false);setLoading(true);
    void fetchAuditEvents({category:query.category,actor:query.actor==='all'?undefined:query.actor,...rangeOf(query.time),hide_logins:query.hideLogins,attention_only:query.attentionOnly,page:query.page,limit:view.size},controller.signal)
      // 翻看时有新记录，下一段开头会和前面重复，按编号去掉
      .then(next=>{if(!live())return;setData(current=>!view.paged&&query.page>1&&current?{...next,items:[...current.items,...next.items.filter(item=>!current.items.some(row=>row.id===item.id))]}:next);if((view.paged||query.page===1)&&list.current)list.current.scrollTop=0;})
      .catch(()=>{if(live())setFailed(true);}).finally(()=>{if(live())setLoading(false);});
    return()=>controller.abort();
  },[query,view,attempt]);
  const total=data?.total??0,more=!view.paged&&(data?.items.length??0)<total,end=useRef<HTMLDivElement>(null),ready=more&&!loading&&!failed;
  useEffect(()=>{
    const element=end.current;if(!element||!ready)return;
    const watch=new IntersectionObserver(found=>{if(found.some(item=>item.isIntersecting))setQuery(current=>({...current,page:current.page+1}));},{rootMargin:'160px'});
    watch.observe(element);return()=>watch.disconnect();
  },[ready,data]);
  if(labelsFailed||failed&&!data)return <div className="sx-card sx-fill"><Fail title="审计日志无法读取" onAction={()=>{if(labelsFailed)again();setAttempt(value=>value+1);}}/></div>;
  if(!labels||!data)return <div className="sx-card sx-fill"><Wait>正在读取审计日志</Wait></div>;
  const names=labels.names as Record<string,string>,kinds=labels.targets as Record<string,string>,category=(id:string)=>labels.categories.find(item=>item.value===id)?.label??'其他';
  const target=(event:AuditEvent)=>{
    const name=event.target_name||names[`${event.target_type}:${event.target_id}`];
    if(name)return name===event.actor_name||name===category(event.category)?'':name;
    // 只有一串编号、又查不到名字的，写出来也看不懂，就空着
    if(!event.target_id||/^[0-9a-f-]{32,}$/i.test(event.target_id))return '';
    return `${kinds[event.target_type]??event.target_type} ${event.target_id}`;
  };
  const days=new Map<string,AuditEvent[]>();
  for(const item of data.items){const day=dayOf(item.created_at);days.set(day,[...(days.get(day)??[]),item]);}
  const actors=[{value:'all',label:'全部人员'},...data.actors.map(item=>({value:item.id,label:item.name}))],types=labels.categories.map(item=>{const Icon=ICONS[item.value]??MoreHorizontal;return {...item,icon:<Icon size={18}/>};});
  const clear=()=>setQuery({...FIRST,hideLogins:query.hideLogins}),filtered=query.category!=='all'||query.actor!=='all'||query.time!=='all'||query.attentionOnly;
  const pill=(label:string,key:'category'|'actor'|'time',options:{value:string;label:string;icon?:ReactNode}[])=>{const on=query[key]!=='all',text=on?options.find(item=>item.value===query[key])?.label??query[key].slice(5):label;
    return <span className="au-pill" data-on={on||undefined}><PillMenu label={label} text={text} value={query[key]} options={options} onSelect={value=>change({[key]:value})}/>{on&&<button type="button" aria-label={`清除${label}`} onClick={()=>change({[key]:'all'})}><X size={14}/></button>}</span>;};
  const ways=[{value:'flow',label:'连续显示',note:!view.paged&&<Check size={16}/>},{value:'page',label:'分页显示',note:view.paged&&<Check size={16}/>},...[25,50,100].map(size=>({value:String(size),label:String(size),note:view.size===size&&<Check size={16}/>,...(size===25&&{apart:true,head:'每页条数'})}))];
  const choose=(value:string)=>show(value==='flow'?{paged:false}:value==='page'?{paged:true}:{size:Number(value)});
  const peak=Math.max(1,...data.daily.map(day=>day.total)),pages=Math.max(1,Math.ceil(total/view.size)),turn=(step:number)=>setQuery(current=>({...current,page:current.page+step}));
  const hide=<label className="au-hide"><span>隐藏登录成功</span><Toggle label="隐藏登录成功" on={query.hideLogins} onChange={()=>change({hideLogins:!query.hideLogins})}/></label>;
  const alert=(data.attention>0||query.attentionOnly)&&<button type="button" className="au-alert" aria-pressed={query.attentionOnly} title="登录失败、删除账号或部门、解除绑定" onClick={()=>change({attentionOnly:!query.attentionOnly})}><TriangleAlert size={16} aria-hidden="true"/>需留意 {data.attention.toLocaleString()}</button>;
  return <div className="sx-page sx-page--fill au">
    <Tools>{phone?<MoreMenu label="显示方式" align="r" options={ways} onSelect={choose}/>:<WorkbenchOptionMenu label="显示方式" value="" display="显示方式" align="r" className="au-view" options={ways} onSelect={choose}/>}</Tools>
    {phone&&<small className="au-sub">仅记录操作人、对象和时间，不记录内容</small>}
    <div className="au-filters">{pill('类型','category',types)}{pill('人员','actor',actors)}{pill('时间','time',PERIODS)}{!phone&&<>{alert}{hide}</>}</div>{phone&&<div className="au-filters">{hide}{alert}</div>}
    {failed&&<Warn onAction={()=>setAttempt(value=>value+1)}>{query.page>1&&!view.paged?'更早的日志无法读取。':'审计日志无法更新，当前显示的是上次读取的内容。'}</Warn>}
    <section className="sx-card au-log" aria-busy={loading}>
      <div className="au-chart"><div role="group" aria-label="近 30 天每天的日志条数" data-picked={query.time.includes('-')||undefined}>{data.daily.map(day=><button key={day.date} type="button" aria-pressed={query.time===day.date} aria-label={`${day.date.slice(5)}，${day.total} 条${day.attention?`，${day.attention} 条需留意`:''}`} title={`${day.date.slice(5)}　${day.total} 条${day.attention?`，${day.attention} 条需留意`:''}`} onClick={()=>change({time:query.time===day.date?'all':day.date})}>{day.attention>0&&<s/>}<b style={{height:`${day.total/peak*78}%`}}/></button>)}</div>
        <p aria-hidden="true">{[0,7,14,21,29].map(at=><span key={at}>{at===29?'今天':data.daily[at]?.date.slice(5)}</span>)}</p></div>
      {!data.items.length?<None icon={Search} title="没有符合条件的日志" note={filtered?'可减少筛选条件后再查看':undefined}>{filtered&&<button type="button" className="sx-btn" onClick={clear}>清除筛选</button>}</None>
        :<div ref={list} className="au-rows" data-loading={loading&&(view.paged||query.page===1)||undefined}>{[...days].map(([day,rows])=><section key={day} aria-label={day}><h4>{day}</h4>{rows.map(event=>{const what=(labels.actions as Record<string,string>)[event.action]??event.action,about=target(event),who=event.actor_name??(event.action==='login.failed'?'未登录':'系统');
          return phone?<div key={event.id} data-bad={event.attention||undefined}><p>{who}<b>{what}</b></p><time dateTime={event.created_at}>{timeOf(event.created_at)}</time><small>{[category(event.category),about].filter(Boolean).join(' · ')}</small></div>
            :<div key={event.id} data-bad={event.attention||undefined}><time dateTime={event.created_at}>{timeOf(event.created_at)}</time><span title={who}>{who}</span><p title={what}>{what}</p><u title={about}>{about}</u><em>{category(event.category)}</em></div>;})}</section>)}
          {!view.paged&&<div ref={end} className="au-end" role="status">{more?'正在读取更早的日志':'已显示全部日志'}</div>}</div>}
    </section>
    <footer className="au-foot"><span>共 {total.toLocaleString()} 条{!phone&&'，仅记录操作人、对象和时间，不记录内容'}</span>{view.paged&&pages>1&&<nav aria-label="翻页"><button type="button" className="sx-icon" aria-label="上一页" disabled={query.page===1||loading} onClick={()=>turn(-1)}><ChevronLeft size={18}/></button>{query.page} / {pages}<button type="button" className="sx-icon" aria-label="下一页" disabled={query.page>=pages||loading} onClick={()=>turn(1)}><ChevronRight size={18}/></button></nav>}</footer>
  </div>;
}
