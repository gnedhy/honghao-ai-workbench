import {useCallback,useEffect,useState} from "react";
import {fetchJson} from "../api";
import {DashboardPanel,PageState,WorkbenchLoading} from "../components/WorkbenchLayout";
import {WorkbenchOptionMenu} from "../components/WorkbenchMenus";
import {Heading} from "./MeetingsLedger";
import {actionNames,base,dueHours,save,statusNames,type Task,type Action} from "./meetingsModel";
import css from "./Meetings.module.css";
import styles from "../components/WorkbenchSurface.module.css";

type OwnTask=Pick<Task,"id"|"title"|"status"|"version"|"due"|"initial_due"> & {quote:string|null;needs_review:boolean;actions:Action[]};

export function MeetingPersonal({preview,onEnter}:{preview:boolean;onEnter:()=>void}) {
  const [rows,setRows]=useState<OwnTask[]>([]),[selected,select]=useState("");
  const [ready,setReady]=useState(false),[error,setError]=useState("");
  const load=useCallback(async(signal?:AbortSignal)=>{
    try{
      const data=await fetchJson<{tasks:OwnTask[]}>(base+"/mine",{signal});
      if(!signal?.aborted){setRows(data.tasks);setReady(true);setError("");}
    }catch(e){if(!signal?.aborted)setError((e as Error).message);}
  },[]);
  useEffect(()=>{const c=new AbortController();void load(c.signal);return ()=>c.abort();},[load]);
  if(error)return <PageState error onRetry={()=>void load()}>{error}</PageState>;
  if(!ready)return <WorkbenchLoading title="正在读取我的事"/>;
  const pending=rows.filter(t=>t.status!=="done"),done=rows.filter(t=>t.status==="done");
  const current=rows.find(t=>t.id===selected)??pending[0]??done[0];
  const pick=(t:OwnTask)=><button className={css.pick} data-urgent={t===pending[0]||undefined} key={t.id} aria-pressed={current?.id===t.id} onClick={()=>select(t.id)}><strong>{t.title}</strong><small>{statusNames[t.status]} · {t.due?.slice(0,16).replace("T"," ")}</small></button>;
  return <article className={"workbench-detail meeting-page "+css.page}><header className={styles.header}><div><h1>{preview?"会议助手":"我的事"}</h1><p>跟进派给你的分工，查看对应的会议原话。</p></div>{preview&&<button className="primary-button" onClick={onEnter}>进入会议助手</button>}</header>
    {preview?<p>还有 {pending.length} 件事待跟进</p>:<div className={css.twoCols}><div className={css.column}><DashboardPanel><Heading title="最急的事"/>{pending[0]?pick(pending[0]):<p>暂无待跟进的分工</p>}</DashboardPanel>
      {pending.length>1&&<DashboardPanel><Heading title="其他待办"/>{pending.slice(1).map(pick)}</DashboardPanel>}
      {done.length>0&&<DashboardPanel><details><summary>已完成 · {done.length} 项</summary>{done.map(pick)}</details></DashboardPanel>}</div>
      {current&&<OwnDetail key={current.id+":"+current.version} task={current} reload={()=>load()}/>}</div>}</article>;
}

function OwnDetail({task,reload}:{task:OwnTask;reload:()=>Promise<void>}){
  const actions=task.actions.filter(a=>a!=="adjust"&&a!=="correct_blocked");
  const [action,setAction]=useState<Action>(actions.includes("complete")?"complete":actions[0]);
  const [reason,setReason]=useState(""),[due,setDue]=useState(task.due?.slice(0,16)??"");
  const [block,setBlock]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const canDelay=actions.includes("reschedule");
  const remaining=Math.max(0,72-dueHours(task.initial_due,task.due));
  const delayHint=Number.isFinite(remaining)?"免审批还可推迟 "+Math.floor(remaining/24)+" 天"+(remaining%24?" "+remaining%24+" 小时":""):"缺少最初截止时间，改期需审批";
  const instant=Math.abs(dueHours(task.initial_due,due))<=72;
  const required=!(action==="reschedule"&&instant||action==="progress"||action==="accept"||action==="complete"&&!task.needs_review);
  async function submit(){
    setBusy(true);setError("");
    try{await save("/tasks/"+task.id+"/transition","POST",{version:task.version,action:action==="correct_progress"&&block?"correct_blocked":action,reason,...(action==="reschedule"?{due}:{})});await reload();}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <DashboardPanel><Heading title={task.title}/><p>{statusNames[task.status]} · 截止 {task.due?.slice(0,16).replace("T"," ")}</p>{canDelay&&<p>{delayHint} · {task.needs_review?"完成后需验收":"完成后无需验收"}</p>}{task.quote&&<blockquote>{task.quote}</blockquote>}
    {actions.length>0&&<form className={"admin-form-grid "+css.personalForm} onSubmit={e=>{e.preventDefault();void submit();}}>
      {action!=="reschedule"&&<div><span>处理方式</span><WorkbenchOptionMenu label="处理方式" value={action} onSelect={v=>setAction(v as Action)} options={actions.filter(a=>a!=="reschedule").map(value=>({value,label:value==="correct_progress"?"重新打开":actionNames[value]}))}/></div>}
      {action==="correct_progress"&&<label>重新打开为<select value={block?"blocked":"active"} onChange={e=>setBlock(e.target.value==="blocked")}><option value="active">进行中</option><option value="blocked">受阻</option></select></label>}
      {action==="reschedule"&&<label>新的截止时间<input type="datetime-local" required step={3600} value={due} onChange={e=>setDue(e.target.value)}/>最初截止 {task.initial_due?.slice(0,16).replace("T"," ")??"缺基准"} · {instant?"直接生效":"需要审批"}</label>}
      <label>说明{required?"":"（选填）"}<textarea maxLength={1500} required={required} value={reason} onChange={e=>setReason(e.target.value)}/></label>
      <div className={css.personalActions}>{canDelay&&<button type="button" className="secondary-button" disabled={busy} onClick={()=>setAction(action==="reschedule"?(actions.includes("complete")?"complete":actions[0]):"reschedule")}>{action==="reschedule"?"返回":"推迟"}</button>}
      <button className="primary-button" disabled={busy}>{action==="reschedule"?(instant?"确认改期":"申请改期"):action==="correct_progress"?"重新打开":actionNames[action]}</button></div></form>}
    {error&&<p role="alert">{error} <button onClick={()=>void reload()}>重新加载</button></p>}</DashboardPanel>;
}
