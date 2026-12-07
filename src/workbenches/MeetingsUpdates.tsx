import {useEffect,useState} from "react";
import {fetchJson} from "../api";
import {Drawer} from "../components/Drawer";
import {base,save,type Brief,type Overview,type Task} from "./meetingsModel";
import styles from "../components/WorkbenchSurface.module.css";

const statusLabels:Record<string,string>={published:"已生效",withdrawn:"已撤回",suggested:"待确认",discarded:"已丢弃"};
type Version=Pick<Brief,"id"|"status"|"version">;
type Evidence={archived:boolean;meeting_id:string;seq:number|null;task_id:string|null;words:string|null;title:string|null};
export function MeetingUpdates({start,data,organizer,close,reload,record,task}:{start:"brief"|"inbox";data:Overview;organizer:boolean;close:()=>void;reload:()=>Promise<void>;record:(id:string,seq?:number)=>void;task:(t:Task)=>Promise<void>}) {
  const [view,setView]=useState(start),[brief,setBrief]=useState<Brief|null>(start==="brief"?data.briefing:null);
  const [versions,setVersions]=useState<Version[]>([]),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
  const [archived,setArchived]=useState("");
  useEffect(()=>{
    if(view!=="brief")return;
    const c=new AbortController();
    void fetchJson<{briefings:Version[]}>(base+"/briefings",{signal:c.signal}).then(r=>setVersions(r.briefings)).catch(e=>{if(!c.signal.aborted)setMessage(e.message);});
    return ()=>c.abort();
  },[view,data]);
  async function run(fn:()=>Promise<void>){setBusy(true);setMessage("");try{await fn();}catch(e){setMessage((e as Error).message);}finally{setBusy(false);}}
  async function show(id:string){setBrief(await fetchJson<Brief>(base+"/briefings/"+id));setView("brief");setArchived("");}
  async function mark(ids:number[]){for(let i=0;i<ids.length;i+=200)await save("/notifications/read","POST",{ids:ids.slice(i,i+200)});if(ids.length)await reload();}
  const accessTask=async(id:string)=>{const t=data.tasks.find(t=>t.id===id);if(!t){setMessage("这条分工已经移除");return;}await task(t);close();};
  async function decide(action:"publish"|"discard"|"withdraw"){
    if(!brief)return;
    await save("/briefings/"+brief.id+"/"+action,"POST",action==="discard"?{version:brief.version}:{version:brief.version,expected_current_version:data.briefing_revision});
    await reload();const result=await fetchJson<{current_briefing_id:string|null}>(base+"/briefings");
    if(result.current_briefing_id)await show(result.current_briefing_id);else setBrief(null);
  }
  return <Drawer title={view==="inbox"?"全部提醒":"项目简报"} busy={busy} onClose={close}>
    {view==="inbox"?<><p>{data.unread} 条未读 <button className="secondary-button" disabled={busy||!data.unread} onClick={()=>void run(()=>mark(data.notifications.filter(n=>!n.read_at).map(n=>n.id)))}>全部标为已读</button></p>
      {data.notifications.map(n=><p key={n.id}><button className={styles.materialLink} disabled={busy} onClick={()=>void run(async()=>{if(!n.read_at)await mark([n.id]);if(n.briefing_id)await show(n.briefing_id);else if(n.task_id)await accessTask(n.task_id);})}>{!n.read_at&&"● "}{n.title} · {n.body}</button></p>)}
      {!data.notifications.length&&<p>暂无提醒</p>}</>:<>
      {brief?<><h3>第 {brief.version} 版 · {statusLabels[brief.status]}</h3>
        {Object.entries(brief.sections).filter(([,items])=>items.length>0).map(([key,items])=><section key={key}><h3>{{conclusions:"会议结论",progress:"事项进展",risks:"风险",actions:"下一步"}[key]}</h3>{items.map((i,n)=><p key={n}>{i.text} <button className={styles.materialLink} disabled={busy} onClick={()=>void run(async()=>{
          const e=await fetchJson<Evidence>(base+"/briefings/"+brief.id+"/evidence/"+i.evidence);if(e.archived){setArchived(e.words??e.title??"已归档");return;}if(e.task_id)await accessTask(e.task_id);else{close();record(e.meeting_id,e.seq??undefined);}
        })}>看出处</button></p>)}</section>)}
        {archived&&<blockquote>归档出处 · {archived}</blockquote>}
        {organizer&&brief.id===data.briefing?.id&&<button className="secondary-button settings-discard-action" disabled={busy} onClick={()=>void run(()=>decide("withdraw"))}>撤回此版简报</button>}
        {organizer&&brief.status==="suggested"&&(["publish","discard"] as const).map(a=><button key={a} disabled={busy} onClick={()=>void run(()=>decide(a))}>{a==="publish"?"发布":"丢弃"}</button>)}</>:<p>暂无生效简报</p>}
      {organizer&&<button className="secondary-button" disabled={busy} onClick={()=>void run(async()=>{const r=await save("/briefings/generate","POST",{}) as {id?:string;message?:string};await reload();if(r.id)await show(r.id);else setMessage(r.message??"没有新内容");})}>重新生成</button>}
      <h3>历史版本</h3>{versions.map(v=><button className="secondary-button" key={v.id} disabled={busy} onClick={()=>void run(()=>show(v.id))}>第 {v.version} 版</button>)}</>}
    {message&&<p role="status">{message}</p>}</Drawer>;
}
