import {ClipboardList,FileText,Clock3} from "lucide-react";
import {DashboardPanel,EmptyState} from "../components/WorkbenchLayout";
import {Heading,mineLabels,Status} from "./MeetingsLedger";
import {type Overview,type Task} from "./meetingsModel";
import styles from "../components/WorkbenchSurface.module.css";
import sales from "./SalesWorkbench.module.css";
import css from "./Meetings.module.css";

const colors=["#3f7d68","#587694","#3d74a8","#c97732","#966e47","#bc5854"];
export function MeetingsOverview({data,open,record,showNotices,showBrief,organizer}:{data:Overview;open:(t:Task)=>void;record:(id:string)=>void;showNotices:()=>void;showBrief:()=>void;organizer:boolean}) {
  const {tasks,closed,issued,risks,mine,briefing}=data;
  const progress=issued?Math.round(100*closed/issued):0;
  const todo=tasks.filter(t=>mine[t.id]?.length);
  return <>
    <DashboardPanel><Heading title={briefing?"最新简报 · 第 "+briefing.version+" 版":"最新项目简报"} action={<button onClick={showBrief}>查看简报与历史</button>}/>
      <p>{briefing?briefing.sections.risks.length?"当前有 "+briefing.sections.risks.length+" 项分工需要关注，"+briefing.sections.risks[0].text+"。":briefing.sections.conclusions.at(-1)?.text??"已有新的项目进展":"暂无生效简报"}</p>
      <div className={css.progress}><progress aria-label="项目整体进度" max={100} value={progress}/><span>{progress}% · 已完成 {closed} / {issued} 项分工</span></div>
    </DashboardPanel>
    {!data.meetings.length&&<EmptyState compact icon={FileText} title={organizer?"先导入一场会议，再把分工派给负责人":"组织者导入会议后，这里会显示最新进展"}/>}
    <div className={css.twoCols}>
      <DashboardPanel><Heading title="我要办什么" action={<button onClick={showNotices}>全部提醒{data.unread>0&&" · "+data.unread+" 条未读"}</button>}/>
        <div className={styles.moverList}>{todo.map(t=><div key={t.id}><span><strong>{t.title}</strong><small>{mine[t.id].map(k=>mineLabels[k]).join(" · ")}</small></span><button className="secondary-button" onClick={()=>open(t)}>{t.status==="draft"?"整理分工":"去处理"}</button></div>)}</div>
        {!todo.length&&<EmptyState compact icon={ClipboardList} title="当前没有需要你处理的事"/>}
      </DashboardPanel>
      <div className={css.column}><DashboardPanel><Heading title="哪里有风险"/><div className={styles.moverList}>
        {tasks.filter(t=>risks.includes(t.id)).sort((a,b)=>(a.due??"").localeCompare(b.due??"")).map(t=><div key={t.id}><span><button className={styles.materialLink} onClick={()=>open(t)}>{t.title}</button><small>{t.owner} · {t.due?.slice(0,16).replace("T"," ")}</small></span><Status task={t}/></div>)}</div>
        {!risks.length&&<EmptyState compact icon={Clock3} title="暂无逾期或受阻事项"/>}</DashboardPanel>
        <DashboardPanel><Heading title="近期会议"/><div className={styles.moverList}>{data.meetings.filter(m=>data.recent.includes(m.id)).map(m=><div key={m.id}><span><button className={styles.materialLink} onClick={()=>record(m.id)}>{m.title}</button><small>{m.date}</small></span></div>)}</div></DashboardPanel></div>
    </div></>;
}

export function Metrics({rows}:{rows:(string|number)[][]}) {
  return <div className={sales.root}><div className={"workbench-metrics "+styles.metrics}>{rows.map(([label,value,note])=><div key={label}><small>{label}</small><strong>{value}</strong><span>{note}</span></div>)}</div></div>;
}

export function StatusRing({counts,issued,label}:{counts:readonly (readonly [string,number])[];issued:number;label:string}) {
  let offset=0;
  return <div className={css.chart}><div className={styles.pieChart}>
    <svg width="100%" height="100%" viewBox="-95 -95 190 190" aria-hidden="true"><g fill="none" strokeWidth="14" transform="rotate(-90)">
      <circle r="60" stroke="#edf0f1"/>{counts.map(([name,n],i)=>{
        const start=offset;
        offset+=n;
        return n>0&&<circle key={name} r="60" pathLength={issued} stroke={colors[i]} strokeDasharray={n+" "+issued} strokeDashoffset={-start}/>;
      })}
    </g></svg><strong>{label}</strong></div><div className={styles.chartLegend}>{counts.map(([name,n],i)=><span key={name}><i style={{background:colors[i]}}/>{name}<strong>{n}</strong></span>)}</div></div>;
}
