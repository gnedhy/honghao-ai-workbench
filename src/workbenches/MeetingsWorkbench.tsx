import {useCallback,useEffect,useRef,useState} from "react";
import {fetchJson} from "../api";
import {PageState,WorkbenchLoading} from "../components/WorkbenchLayout";
import type {CurrentUser,MeetingsPage} from "../types";
import {MeetingsEditor,type Editor} from "./MeetingsEditor";
import {MeetingsTranscript} from "./MeetingsTranscript";
import {base,statusNames,type Action,type Meeting,type Task,type TaskEvent,type Workspace} from "./meetingsModel";
import styles from "../components/WorkbenchSurface.module.css";
import {ClipboardList,FileText,ChevronRight} from "lucide-react";

type Props={user:CurrentUser;page:MeetingsPage;changePage:(page:MeetingsPage)=>void;preview:boolean;onEnter:()=>void};
export default function MeetingsWorkbench({user,page,changePage,preview,onEnter}:Props) {
  const [data,setData]=useState<Workspace|null>(null);
  const [record,setRecord]=useState<Meeting|null>(null);
  const [editor,setEditor]=useState<Editor|null>(null);
  const [error,setError]=useState("");
  const [filter,setFilter]=useState(0);
  const reads=useRef<AbortController|null>(null);
  const level=user.scope_levels.meetings??0;
  const load=useCallback(async(id?:string)=>{
    reads.current?.abort();const request=new AbortController();reads.current=request;
    setError("");
    try {
      const [next,detail]=await Promise.all([fetchJson<Workspace>(base,{signal:request.signal}),id?fetchJson<Meeting>(base+"/records/"+id,{signal:request.signal}):null]);
      if(!request.signal.aborted){setData(next);setRecord(detail);}
    } catch(e) {if(!request.signal.aborted)setError((e as Error).message);}
  },[]);
  useEffect(()=>{setEditor(null);void load();return ()=>reads.current?.abort();},[load,page,user.id]);
  const openTask=async(t:Task)=>{
    reads.current?.abort();const request=new AbortController();reads.current=request;
    try {
      const [source,item]=await Promise.all([fetchJson<Meeting>(base+"/records/"+t.meeting_id,{signal:request.signal}),fetchJson<Task&{history:TaskEvent[];actions:Action[]}>(base+"/tasks/"+t.id,{signal:request.signal})]);
      if(!request.signal.aborted)setEditor(item.status==="draft"?{kind:"draft",task:item,record:source,seq:item.cue_seq}:{kind:"item",task:{...t,...item},record:source,history:item.history,actions:item.actions});
    } catch(e) {if(!request.signal.aborted)setError((e as Error).message);}
  };
  if(error) return <PageState error onRetry={()=>void load(record?.id)}>{error}</PageState>;
  if(!data) return <WorkbenchLoading title="正在读取会议项目"/>;
  const drafts=data.tasks.filter(t=>t.status==="draft");
  const items=data.tasks.filter(t=>t.status!=="draft");
  const list=(tasks:Task[])=>tasks.map(t=><button type="button" className="meeting-row workbench-list-item" key={t.id} onClick={()=>void openTask(t)}><ClipboardList size={16}/><span><strong>{t.title}</strong><em>{t.owner??"待明确负责人"} · {t.due?.slice(0,16).replace("T"," ")??"待明确截止时间"}</em><small><b className={t.status==="done"?styles.statusOk:t.status==="blocked"?styles.statusMissing:t.status==="draft"?styles.statusPill:styles.statusPending}>{statusNames[t.status]}</b></small></span><ChevronRight size={15}/></button>);
  return <article className="workbench-detail meeting-page">
    <header className={styles.header}><div><small className={styles.eyebrow}>会议试点项目</small><h1>{preview?"会议助手":page==="tasks"?"项目待办":record?.title??"会议记录"}</h1></div>
      {preview?<button className="primary-button" onClick={onEnter}>进入会议助手</button>:page==="records"&&level>=3&&<button className="primary-button" onClick={()=>setEditor({kind:"import"})}>导入会议</button>}</header>
    {preview?<p>{data.meetings.length} 场会议 · {items.filter(t=>t.status!=="done").length} 项待跟进</p>:<>
      <nav className="audit-toolbar" aria-label="会议工作台页面"><button className="secondary-button" aria-pressed={page==="records"} onClick={()=>changePage("records")}>会议记录</button><button className="secondary-button" aria-pressed={page==="tasks"} onClick={()=>changePage("tasks")}>项目待办</button></nav>
      {page==="records"?record?<><div className="audit-toolbar"><button className="secondary-button" onClick={()=>setRecord(null)}>返回会议列表</button>{level>=3&&!items.some(t=>t.meeting_id===record.id)&&<button className="secondary-button" onClick={()=>setEditor({kind:"deleteMeeting",record})}>删除会议</button>}</div>
        <p>{record.date} · {record.cues.length} 段发言</p><MeetingsTranscript key={record.id} record={record} onDraft={level>=3?seq=>setEditor({kind:"draft",record,seq}):undefined}/>
        <h2>会后分工</h2>{list(data.tasks.filter(t=>t.meeting_id===record.id))}</>:<>{data.meetings.map(m=><button className="meeting-row workbench-list-item" key={m.id} onClick={()=>void load(m.id)}><FileText size={17}/><span><strong>{m.title}</strong><em>{m.date} · {m.has_audio?"附录音":"文字记录"}</em></span><ChevronRight size={15}/></button>)}{!data.meetings.length&&<PageState>暂无会议记录</PageState>}</>:<>
        {level>=3&&<section><header className={styles.sectionHeading}><h2>共享草稿</h2>{drafts.length>0&&<button className="primary-button" onClick={()=>setEditor({kind:"dispatch",tasks:drafts})}>派发前澄清</button>}</header>{list(drafts)}{!drafts.length&&<p>暂无待派发草稿</p>}</section>}
        <h2>已派发事项</h2><div className="segmented-control sliding-segments" aria-label="事项筛选">{["项目全部","跟进中","已关闭","与我有关"].map((f,i)=><button key={f} aria-pressed={filter===i} onClick={()=>setFilter(i)}>{f}</button>)}</div>
        {list(items.filter(t=>filter===0||filter===1&&t.status!=="done"||filter===2&&t.status==="done"||filter===3&&[t.owner_id,t.reviewer_id,t.helper_id].includes(user.id)))}{!items.length&&<p>暂无已派发事项</p>}</>}
    </>}
    {editor&&<MeetingsEditor key={editor.kind+("task" in editor?editor.task?.id??"":"")} onEdit={openTask} editor={editor} data={data} actor={user.id} onClose={()=>setEditor(null)} onSaved={async id=>{setEditor(null);await load(id??(editor.kind==="deleteMeeting"?undefined:record?.id));}}/>}
  </article>;
}
