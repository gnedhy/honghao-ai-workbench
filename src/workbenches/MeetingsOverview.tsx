import {ClipboardList,FileText,Clock3,ChevronRight} from "lucide-react";
import {DashboardPanel,EmptyState} from "../components/WorkbenchLayout";
import {Heading,mineLabels,Status} from "./MeetingsLedger";
import {statusNames,type Overview,type Task} from "./meetingsModel";
import styles from "../components/WorkbenchSurface.module.css";
import sales from "./SalesWorkbench.module.css";
import css from "./Meetings.module.css";

const colors=["#3f7d68","#587694","#3d74a8","#c97732","#966e47","#bc5854"];
export function MeetingsOverview({data,open,record,ledger,organizer}:{data:Overview;open:(t:Task)=>void;record:(id:string)=>void;ledger:(group:string)=>void;organizer:boolean}) {
  const {tasks,closed,issued,risks,mine}=data;
  const progress=issued?Math.round(100*closed/issued)+"%":"—";
  const counts=(["done","active","acceptance","pending","adjustment","blocked"] as Task["status"][]).map(s=>[statusNames[s],tasks.filter(t=>t.status===s).length] as const);
  return <><Metrics rows={[
    ["项目整体进度",progress,"已关闭 "+closed+" / 已派发 "+issued],
    ["当前跟进中",issued-closed+" 项",organizer?"另有 "+(tasks.length-issued)+" 项共享草稿":"已派发且尚未关闭"],
    ["逾期与受阻",risks.length+" 项","同一事项计一次"],["需要我处理",Object.keys(mine).length+" 项","按当前账号去重"]
  ]}/>
  <small className={sales.counts}>AI 简报 · 未启用</small>
  {!data.meetings.length&&<EmptyState compact icon={FileText} title="导入第一场会议后这里会有数字"/>}
  <div className={styles.dashboardGrid+" "+sales.dashboardGrid}><div className={css.column}>
  <DashboardPanel className={styles.moverList}><Heading title="逾期与受阻事项" detail="未关闭 · 按截止时间排序"/>{tasks.filter(t=>risks.includes(t.id)).sort((a,b)=>(a.due??"").localeCompare(b.due??"")).map(t=><div className="meeting-row" key={t.id}><Clock3 size={16}/><span><button className={styles.materialLink} onClick={()=>open(t)}>{t.title}</button><small>{t.owner} · {t.due?.slice(0,16).replace("T"," ")}</small></span><Status task={t}/></div>)}{!risks.length&&<EmptyState compact icon={Clock3} title="暂无逾期或受阻事项"/>}</DashboardPanel>
  <DashboardPanel className={styles.moverList}><Heading title="需要我处理" detail="当前账号 · 同一事项可有多种处理原因"/>{Object.entries(mineLabels).filter(([k])=>organizer||!["dispatch","approve"].includes(k)).map(([key,name])=><div className="meeting-row" key={key}><ClipboardList size={16}/><span><button className={styles.materialLink} onClick={()=>ledger(key)}>{name}</button></span><strong className={sales.counts}>{Object.values(mine).filter(a=>a.includes(key as keyof typeof mineLabels)).length} 项</strong><ChevronRight size={14}/></div>)}</DashboardPanel></div>
  <div className={css.column}>
  <DashboardPanel><Heading title="项目事项状态" detail="已派发事项 · 按状态统计"/><StatusRing counts={counts} issued={issued} label={progress}/></DashboardPanel>
  <DashboardPanel className={styles.moverList}><Heading title="近期会议" detail="按会议日期倒序"/>{data.meetings.filter(m=>data.recent.includes(m.id)).map(m=><div className="meeting-row" key={m.id}><FileText size={16}/><span><button className={styles.materialLink} onClick={()=>record(m.id)}>{m.title}</button><small>{m.date} · {m.cue_count} 段发言</small></span></div>)}{!data.recent.length&&<EmptyState compact icon={FileText} title="暂无会议记录"/>}</DashboardPanel></div></div></>;
}

export function Metrics({rows}:{rows:(string|number)[][]}) {
  return <div className={sales.root}><div className={"workbench-metrics "+styles.metrics}>{rows.map(([label,value,note])=><div key={label}><small>{label}</small><strong>{value}</strong><span>{note}</span></div>)}</div></div>;
}

export function StatusRing({counts,issued,label}:{counts:readonly (readonly [string,number])[];issued:number;label:string}) {
  let offset=0;
  return <div className={css.chart}><div className={styles.pieChart}>
    <svg width="100%" height="100%" viewBox="-95 -95 190 190" aria-hidden="true"><g fill="none" strokeWidth="24" transform="rotate(-90)">
      <circle r="60" stroke="#edf0f1"/>{counts.map(([name,n],i)=>{
        const start=offset;
        offset+=n;
        return n>0&&<circle key={name} r="60" pathLength={issued} stroke={colors[i]} strokeDasharray={n+" "+issued} strokeDashoffset={-start}/>;
      })}
    </g></svg><strong>{label}</strong></div><div className={styles.chartLegend}>{counts.map(([name,n],i)=><span key={name}><i style={{background:colors[i]}}/>{name}<strong>{n}</strong></span>)}</div></div>;
}
