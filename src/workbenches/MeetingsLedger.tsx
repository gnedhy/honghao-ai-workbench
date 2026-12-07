import {SearchField} from "../components/SearchField";
import {useState,type ReactNode} from "react";
import {ClipboardList,FileText} from "lucide-react";
import {DashboardPanel,EmptyState,LedgerFrame,LedgerToolbar} from "../components/WorkbenchLayout";
import {WorkbenchOptionMenu} from "../components/WorkbenchMenus";
import styles from "../components/WorkbenchSurface.module.css";
import css from "./Meetings.module.css";
import {statusNames,type RecordInfo,type Task,type Overview} from "./meetingsModel";

export function Status({task}:{task:Task}) {
  const tone=task.status==="done"?styles.statusOk:task.status==="blocked"?styles.statusMissing:styles.statusPending;
  return <b className={styles.statusPill+" "+tone}>{statusNames[task.status]}</b>;
}
export function Heading({title,detail,action}:{title:string;detail?:string;action?:ReactNode}) {
  return <header className={styles.panelHeading}><div>{detail&&<small>{detail}</small>}<h2>{title}</h2></div>{action}</header>;
}
export const searchClass="search-field--compact "+styles.searchField+" "+css.search;
export const scrollHint=<small className={css.hint}>左右滑动查看更多列</small>;
export function RecordLedger({records,open,tasks}:{records:RecordInfo[];tasks:Task[];open:(id:string)=>void}) {
  const [query,setQuery]=useState("");
  const [filter,setFilter]=useState("");
  const progress=(id:string)=>{
    const work=tasks.filter(t=>t.meeting_id===id);
    const issued=work.filter(t=>t.status!=="draft"),closed=issued.filter(t=>t.status==="done").length;
    const label=work.some(t=>t.status==="draft")?"待派出":issued.length&&issued.length===closed?"已闭环":issued.length?"跟进中":"已记录";
    return {label,issued:issued.length,closed};
  };
  const rows=records.map(m=>({...m,...progress(m.id)})).filter(m=>m.title.includes(query.trim())&&(filter!=="draft"||m.label==="待派出")&&(filter!=="audio"||m.has_audio));
  return <><LedgerFrame className={css.ledger+" "+css.records}><LedgerToolbar><SearchField className={searchClass} type="search" label="搜索会议名称" value={query} onValue={setQuery}/><div className={styles.moverSwitch}>{[["","全部会议"],["draft","待派出"],["audio","附录音"]].map(([k,v])=><button key={k} aria-pressed={filter===k} onClick={()=>setFilter(k)}>{v}</button>)}</div></LedgerToolbar>
    <div className={styles.ledgerTableWrap} tabIndex={0}><table className={styles.table}><thead><tr>{["会议名称","会议日期","记录形式","会后分工进展"].map(c=><th key={c}>{c}</th>)}</tr></thead><tbody>{rows.map(m=><tr className="meeting-row" key={m.id} onClick={()=>open(m.id)}><td><button className={styles.materialLink}>{m.title}</button> <small className={styles.statusPill}>{m.label}</small></td><td>{m.date}</td><td>{m.has_audio?"附录音":"文字记录"}</td><td>{m.closed} 已完成 / {m.issued} 已派出</td></tr>)}</tbody></table></div>
    {!rows.length&&<EmptyState icon={FileText} title={query?"没有匹配的会议":"暂无会议记录"}/>}<div className={styles.paginationBar}>{scrollHint}</div></LedgerFrame></>;
}
export function DraftPanel({tasks,open,action}:{tasks:Task[];open:(t:Task)=>void;action?:ReactNode}) {
  return <DashboardPanel><Heading title={`待派出分工 · ${tasks.length}`} action={action}/><div className={styles.moverList}>{tasks.map(t=><div className="meeting-row" key={t.id}><FileText size={16}/><span><button className={styles.materialLink} onClick={()=>open(t)}>{t.title}</button><small>{t.owner??"待明确负责人"} · {t.due?.slice(0,16).replace("T"," ")??"待明确截止时间"}</small></span><Status task={t}/></div>)}</div>{!tasks.length&&<EmptyState compact icon={ClipboardList} title="暂无待派出分工"/>}</DashboardPanel>;
}
export function IssuedTasks({tasks,open}:{tasks:Task[];open:(t:Task)=>void}) {
  return <DashboardPanel><Heading title="已派出分工"/>{tasks.length?<table className={styles.table+" "+css.issued}><thead><tr><th>事项与状态</th><th>负责人</th><th>截止时间</th></tr></thead>
    <tbody>{tasks.map(t=><tr key={t.id}><td><button className={styles.materialLink} onClick={()=>open(t)}>{t.title}</button> <Status task={t}/></td><td>{t.owner}</td><td>{t.due?.slice(0,16).replace("T"," ")}</td></tr>)}</tbody>
  </table>:<EmptyState compact icon={ClipboardList} title="暂无已派出分工"/>}</DashboardPanel>;
}
export const mineLabels={accept:"待承接",help:"待协助",pass:"待验收",approve:"待审批调整",dispatch:"待派出分工",overdue:"本人负责且已逾期",due_soon:"快到期"};
export function TaskLedger({tasks,userId,data,open,title="已派出待办",initial="",includeDrafts=false}:{tasks:Task[];userId:string;data:Overview;open:(t:Task)=>void;title?:string;initial?:string;includeDrafts?:boolean}) {
  const [tab,setTab]=useState(0),[query,setQuery]=useState(""),[group,setGroup]=useState(initial);
  const source=includeDrafts&&(group==="mine"||group==="dispatch")?data.tasks:tasks;
  const rows=source.filter(t=>(tab===0||tab===1&&t.status!=="done"||tab===2&&t.status==="done"||tab===3&&[t.owner_id,t.reviewer_id,t.helper_id].includes(userId))
    &&t.title.includes(query.trim())&&(!group||group===t.owner_id||group==="risks"&&data.risks.includes(t.id)||group==="mine"&&!!data.mine[t.id]||data.mine[t.id]?.some(key=>key===group)));
  return <><Heading title={source===data.tasks?"需要我处理":title}/><LedgerFrame className={css.ledger+" "+css.tasks}><LedgerToolbar><SearchField className={searchClass} type="search" label="搜索事项名称" value={query} onValue={setQuery}/><div className={styles.moverSwitch+" "+css.tabs} aria-label="事项筛选">{["项目全部","跟进中","已关闭","与我有关"].map((f,i)=><button key={f} aria-pressed={tab===i} onClick={()=>setTab(i)}>{f}</button>)}</div>
    <WorkbenchOptionMenu label="处理范围" value={group} onSelect={setGroup} options={Object.entries({"":"全部范围",risks:"逾期与受阻",mine:"需要我处理",...mineLabels,...Object.fromEntries(data.members.filter(m=>m.id===group).map(m=>[m.id,m.display_name]))}).filter(([k])=>k!=="dispatch"||includeDrafts).map(([value,label])=>({value,label}))}/></LedgerToolbar>
    <div className={styles.ledgerTableWrap} tabIndex={0}><table className={styles.table}><thead><tr>{["分工与状态","负责人","什么时候完成","来源会议"].map(c=><th key={c}>{c}</th>)}</tr></thead><tbody>{rows.map(t=><tr key={t.id} className="meeting-row" onClick={()=>open(t)}><td><button className={styles.materialLink}>{t.title}</button> <Status task={t}/></td><td>{t.owner??"待明确"}</td><td>{t.due?.slice(0,16).replace("T"," ")??"待明确"}</td><td>{data.meetings.find(m=>m.id===t.meeting_id)?.title}</td></tr>)}</tbody></table></div>
    {!rows.length&&<EmptyState icon={ClipboardList} title={tasks.length?"没有匹配的事项":"暂无已派发事项"}/>}<div className={styles.paginationBar}>共 {rows.length} 项 {scrollHint}</div></LedgerFrame></>;
}
