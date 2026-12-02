import {CartesianGrid,Line,LineChart,ResponsiveContainer,Tooltip,XAxis,YAxis} from "recharts";
import {useEffect,useState,type ReactNode} from "react";
import {FileText} from "lucide-react";
import {fetchJson} from "../api";
import {DashboardPanel,EmptyState,LedgerFrame,LedgerToolbar,PageState,WorkbenchLoading} from "../components/WorkbenchLayout";
import {SearchField} from "../components/SearchField";
import {WorkbenchOptionMenu} from "../components/WorkbenchMenus";
import {Heading,scrollHint,searchClass} from "./MeetingsLedger";
import {Metrics,StatusRing} from "./MeetingsOverview";
import {base,statusNames,type Overview,type Task} from "./meetingsModel";
import styles from "../components/WorkbenchSurface.module.css";
import sales from "./SalesWorkbench.module.css";
import research from "./ResearchWorkbench.module.css";
import css from "./Meetings.module.css";

type Stats={issued:number;closed:number;eligible:number;on_time:number;missing:number;overdue:number;blocked:number;returns:number;adjustments:number;approvals:number;reassignments:number;blocked_seconds:number;reviewed:number;first_pass:number;statuses:Partial<Record<Task["status"],number>>;deadlines:number[]};
type Person=Stats&{id:string;name:string};
type Own=Pick<Task,"id"|"title"|"due"|"status">&{initial_due:string|null;on_time:boolean|null;returns?:number;approvals?:number;adjustments?:number;blocked_seconds?:number};
type Meeting=Stats&{id:string;title:string;date:string;source:string;output:number;response_seconds:number;responses:number};
type Tasks={project:Stats;me:Stats;tasks:Own[]};
type Meetings={meetings:Meeting[];previous:(Meeting&{tasks:Pick<Own,"id"|"title"|"due"|"status">[]})|null};
type Props={overview:Overview;organizer:boolean;record:(id:string)=>void;task:(id:string)=>void;person:(id:string)=>void};
const percent=(n:number,d:number)=>d?Number((100*n/d).toFixed(1))+"%":"—";
const duration=(s=0)=>s>=86400?(s/86400).toFixed(1)+" 天":Number((s/3600).toFixed(1))+" 小时";
const onTime=(s:Stats)=>percent(s.on_time,s.eligible);
const shortDate=(s:string|null)=>s?.slice(0,16).replace("T"," ")??"—";
const deadlineNames=["已逾期未关闭","24 小时内到期","本周内到期","本周之后"];
type Line={id:string;name:string;filter:string;cells:ReactNode[]};
function Bar({count,total,color}:{count:number;total:number;color:string}){
  return <svg width="100%" height="7" aria-hidden="true"><rect width="100%" height="7" rx="3" fill="#edf0f1"/><rect width={(total?100*count/total:0)+"%"} height="7" rx="3" fill={color}/></svg>;
}
function DeadlineBars({stats}:{stats:Stats}){
  return <><Heading title="按期限分布" detail="已派发且未关闭"/>{stats.deadlines.map((n,i)=><div key={i}><small>{deadlineNames[i]} · {n} 项</small><Bar count={n} total={stats.issued-stats.closed} color={["#bc5854","#c97732","#587694","#3f7d68"][i]}/></div>)}</>;
}
function Ledger({title,columns,lines,open,tableClass=""}:{tableClass?:string;title:string;columns:string[];lines:Line[];open:(id:string)=>void}){
  const [search,setSearch]=useState(""),[filter,setFilter]=useState("");
  const rows=lines.filter(r=>r.name.includes(search.trim())&&(!filter||r.filter===filter));
  return <><Heading title={title}/><LedgerFrame><LedgerToolbar><SearchField className={searchClass} type="search" label={"搜索"+columns[0]} value={search} onValue={setSearch}/><WorkbenchOptionMenu label="筛选" value={filter} onSelect={setFilter} options={["",...new Set(lines.map(r=>r.filter))].map(value=>({value,label:value||"全部"}))}/></LedgerToolbar><div className={styles.ledgerTableWrap} tabIndex={0}><table className={styles.table+" "+tableClass}><thead><tr>{columns.map(c=><th key={c}>{c}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.id}><td><button className={styles.materialLink} onClick={()=>open(r.id)}>{r.name}</button></td>{r.cells.map((v,i)=><td key={i}>{v}</td>)}</tr>)}</tbody></table></div>{!rows.length&&<EmptyState compact icon={FileText} title={lines.length?"无匹配记录":"此周期暂无记录"}/>}<div className={styles.paginationBar}>共 {rows.length} 条 {scrollHint}</div></LedgerFrame></>;
}
function TasksView({data,people,person,task}:{data:Tasks;people?:Person[];person:Props["person"];task:Props["task"]}){
  const {project:p,me}=data;
  const [sort,setSort]=useState(0);
  const rank=(a:Person)=>[a.issued,a.eligible?a.on_time/a.eligible:-1,a.blocked_seconds][sort];
  const ordered=people?.slice().sort((a,b)=>rank(b)-rank(a)||a.name.localeCompare(b.name));
  const counts=(["done","active","acceptance","pending","adjustment","blocked"] as const).map(s=>[statusNames[s],p.statuses[s]??0] as const);
  return <><Metrics rows={[
    ["按期关闭准时率",onTime(p),p.on_time+" / "+p.eligible+" · "+p.missing+" 件缺少基准"+(people?"":" · 我的 "+onTime(me))],
    ["验收退回次数",p.returns+" 次","一次通过率 "+percent(p.first_pass,p.reviewed)+(people?"":" · 我的 "+me.returns+" 次")],
    ["调整申请次数",p.adjustments+" 次","已批准 "+p.approvals+" · 改派 "+p.reassignments+(people?"":" · 我的 "+me.adjustments+" 次")],
    ["累计受阻时长",duration(p.blocked_seconds),people?"按自然时间累计":"我的 "+duration(me.blocked_seconds)]
  ]}/><div className={styles.dashboardGrid+" "+sales.dashboardGrid}><div className={css.column}>
    {ordered?<DashboardPanel><Heading title="成员执行排行" detail="仅组织者与管理员可见" action={<div className={styles.moverSwitch}>{["承接量","准时率","受阻时间"].map((v,i)=><button key={v} aria-pressed={i===sort} onClick={()=>setSort(i)}>{v}</button>)}</div>}/><div className={sales.rankList+" "+styles.moverList}>{ordered.slice(0,5).map((v,i)=><div key={v.id}><b>{i+1}</b><span><button className={styles.materialLink} onClick={()=>person(v.id)}><strong>{v.name}</strong></button><small>跟进中 {v.issued-v.closed} · 逾期 {v.overdue} · 退回 {v.returns}</small></span><strong>{[v.issued+" 项",onTime(v),duration(v.blocked_seconds)][sort]}</strong></div>)}</div></DashboardPanel>:
    <DashboardPanel><Heading title="我的待办表现" detail="本人执行数据与项目整体对照"/><Metrics rows={[["我承接总计",me.issued,"已关闭 "+me.closed],["我的准时率",onTime(me),"项目 "+onTime(p)],["我的退回 / 调整",me.returns+" / "+me.adjustments,"已批准 "+me.approvals],["我的受阻 / 逾期",duration(me.blocked_seconds),me.overdue+" 项逾期"]]}/><DeadlineBars stats={p}/></DashboardPanel>}
    </div><div className={css.column}><DashboardPanel><Heading title="按状态分布" detail={"已派发 "+p.issued+" 项"}/><StatusRing counts={counts} issued={p.issued} label={p.issued+" 项"}/></DashboardPanel>{people&&<DashboardPanel><DeadlineBars stats={p}/></DashboardPanel>}</div></div>
    {people?<Ledger title="按人统计明细" open={person} columns={["成员","总承接","跟进中","当前受阻","当前逾期","准时率","退回次数","调整次数","累计受阻"]} lines={people.map(v=>({id:v.id,name:v.name,filter:v.name,cells:[v.issued,v.issued-v.closed,v.blocked,v.overdue,onTime(v),v.returns,v.adjustments,duration(v.blocked_seconds)]}))}/>:
      <Ledger title="我负责的待办明细" open={task} columns={["事项名称","当前状态","约定截止","准时情况","退回","调整","受阻"]} lines={data.tasks.map(v=>({id:v.id,name:v.title,filter:statusNames[v.status],cells:[statusNames[v.status],shortDate(v.due),(!v.initial_due?"缺基准":v.on_time===null?"未关闭":v.on_time?"按期关闭":"逾期关闭")+(v.approvals?" · 改过期":""),v.returns??0,v.adjustments??0,duration(v.blocked_seconds)]}))}/>}</>;
}
function MeetingTrend({rows}:{rows:Meeting[]}){
  return <div className={styles.lineChart}><ResponsiveContainer width="100%" height="100%"><LineChart data={rows.slice().reverse()} accessibilityLayer margin={{top:8,right:12,bottom:4,left:0}}><CartesianGrid vertical={false} stroke="#edf0f1"/><XAxis padding={{left:24,right:24}} dataKey="date" tickFormatter={v=>String(v).slice(5)} tickLine={false}/><YAxis allowDecimals={false} width={32} tickLine={false}/><Tooltip/>{(["output","closed"] as const).map((key,i)=><Line key={key} dataKey={key} name={i?"已关闭":"产出待办"} type="monotone" stroke={i?"#708ba4":"#334450"} strokeWidth={2} dot={{r:3,fill:"#fff"}} isAnimationActive={false}/>)}</LineChart></ResponsiveContainer></div>;
}
function MeetingsView({data,record,task}:{data:Meetings;record:Props["record"];task:Props["task"]}){
  const rows=data.meetings,prev=data.previous,total=rows.reduce((n,r)=>n+r.output,0),issued=rows.reduce((n,r)=>n+r.issued,0);
  return <><Metrics rows={[["统计期会议场次",rows.length+" 场","按会议日期"],["场均产出待办",rows.length?(total/rows.length).toFixed(1):"—","共 "+total+" 项"],["上次会议闭环率",prev?percent(prev.closed,prev.issued):"—",prev?.title??"无上次会议"],["派发转化率",percent(issued,total),"已派发 "+issued+" 项"]]}/>
    <div className={styles.dashboardGrid+" "+sales.dashboardGrid}><DashboardPanel><Heading title="各场会议产出与闭环趋势" detail="按会议日期顺序 · 深灰为产出待办，蓝色为已关闭"/><MeetingTrend rows={rows}/></DashboardPanel><DashboardPanel><Heading title="上次会议产出的待办现在的情况" detail={prev?.title}/>{prev?<><button className={styles.materialLink} onClick={()=>record(prev.id)}>进入上次会议</button><p>已关闭 {prev.closed} / {prev.issued} · {percent(prev.closed,prev.issued)}</p><Bar total={prev.issued} count={prev.closed} color="#3f7d68"/><div className={styles.moverList}>{prev.tasks.slice(0,5).map(v=><div key={v.id}><span><button className={styles.materialLink} onClick={()=>task(v.id)}>{v.title}</button><small>{shortDate(v.due)}</small></span>{statusNames[v.status]}</div>)}</div></>:<EmptyState compact icon={FileText} title="暂无上次会议"/>}</DashboardPanel></div>
    <Ledger tableClass={research.formulaTable+" "+css.effects} title="会议效果台账" open={record} columns={["会议名称","会议日期","产出待办","派发转化率","闭环率","准时率","一次通过率","退回 / 改期","承接响应"]} lines={rows.map(v=>({id:v.id,name:v.title,filter:v.source==="audio"?"附录音":"文字记录",cells:[v.date,v.output,percent(v.issued,v.output),percent(v.closed,v.issued),onTime(v),percent(v.first_pass,v.reviewed),v.returns+" / "+v.approvals,v.responses?duration(v.response_seconds/v.responses):"—"]}))}/></>;
}
export default function MeetingAnalytics({overview,organizer,person,record,task}:Props){
  const [tab,setTab]=useState("tasks"),[days,setDays]=useState("30"),[retry,setRetry]=useState(0);
  const [result,setResult]=useState<{tasks?:Tasks;people?:Person[];meetings?:Meetings}|null>(null),[error,setError]=useState("");
  useEffect(()=>{const c=new AbortController();setResult(null);setError("");
    const end=new Date(Date.now()+8*3600000), start=new Date(end.getTime()-(+days-1)*86400000);
    const get=<T,>(path:string)=>fetchJson<T>(base+"/analytics/"+path+"?from="+start.toISOString().slice(0,10)+"&to="+end.toISOString().slice(0,10),{signal:c.signal});
    const load=async()=>tab==="meetings"?{meetings:await get<Meetings>("meetings")}:
      await Promise.all([get<Tasks>("tasks"),organizer?get<{people:Person[]}>("tasks/people"):null]).then(([tasks,ranking])=>({tasks,people:ranking?.people}));
    void load().then(v=>{if(!c.signal.aborted)setResult(v)}).catch(e=>{if(!c.signal.aborted)setError(String(e))});return ()=>c.abort();
  },[tab,days,organizer,retry,overview]);
  const title=tab==="tasks"?"待办分析":"会议分析";
  return <article className={"workbench-detail meeting-page "+css.page}><header className={styles.header+" "+sales.sectionHeading}><div><small className={styles.eyebrow}>会议助手 · 统计分析 · {organizer?"组织者 / 管理员":"项目整体及本人"}</small><h1>{title}</h1><p>{tab==="tasks"?"按会议日期选取事项，查看截至周期末的执行情况。":"按会议日期查看产出、闭环和承接情况。"}</p></div><div className={styles.actions}><div className={styles.moverSwitch}>{["tasks","meetings"].map((k,i)=><button key={k} aria-pressed={k===tab} onClick={()=>setTab(k)}>{i?"会议分析":"待办分析"}</button>)}</div><WorkbenchOptionMenu value={days} label="统计周期" onSelect={setDays} options={["7","30","90","365"].map(value=>({value,label:"近 "+value+" 天"}))}/></div></header>
    {error?<PageState error onRetry={()=>setRetry(retry+1)}>{error}</PageState>:!result?<WorkbenchLoading compact title="正在读取统计"/>:result.tasks?<>{!result.tasks.project.issued&&<EmptyState compact icon={FileText} title="本期暂无已派发事项"/>}<TasksView data={result.tasks} people={result.people} person={person} task={task}/></>:result.meetings?.meetings.length?<MeetingsView data={result.meetings} record={record} task={task}/>:<EmptyState icon={FileText} title="导入第一场会议后这里会有数字"/>}</article>;
}
