import {lazy,Suspense,useCallback,useEffect,useRef,useState} from "react";
import {ArrowLeft,ArrowRight,Plus,Send,Trash2,Upload} from "lucide-react";
import {fetchJson} from "../api";
import {DashboardPanel,PageState,WorkbenchLoading} from "../components/WorkbenchLayout";
import {MEETINGS_PAGE_LABELS,type CurrentUser,type MeetingsPage} from "../types";
import {meetingLevel} from "../moduleAccess";
import {MeetingPersonal} from "./MeetingsPersonal";
import {MeetingUpdates} from "./MeetingsUpdates";
import type {Editor} from "./MeetingsEditor";
import {MeetingsTranscript} from "./MeetingsTranscript";
import {DraftPanel,Heading,RecordLedger,IssuedTasks,TaskLedger} from "./MeetingsLedger";
import {MeetingsOverview} from "./MeetingsOverview";
import {base,type Action,type Meeting,type Overview,type Task,type TaskEvent} from "./meetingsModel";
import styles from "../components/WorkbenchSurface.module.css";
import sales from "./SalesWorkbench.module.css";
import research from "./ResearchWorkbench.module.css";
import css from "./Meetings.module.css";

const MeetingsEditor=lazy(()=>import("./MeetingsEditor").then(m=>({default:m.MeetingsEditor})));
const MeetingAnalytics=lazy(()=>import("./MeetingsAnalytics"));
const descriptions={overview:"查看项目进度、风险和待处理事项。",records:"查看会议原文、录音和分工。",tasks:"补全草稿，跟进事项反馈与验收。",analytics:"待办与会议分析"};
type Props={user:CurrentUser;page:MeetingsPage;preview:boolean;onEnter:()=>void;onPage:(p:MeetingsPage)=>void};
export default function MeetingsWorkbench(props:Props) {
  return meetingLevel(props.user)===1?<MeetingPersonal key={props.user.id} preview={props.preview} onEnter={props.onEnter}/>:<ProjectMeetings key={props.user.id} {...props}/>;
}
function ProjectMeetings({user,page,preview,onEnter,onPage}:Props) {
  const [updates,setUpdates]=useState<"inbox"|"brief"|null>(null);
  const focusCue=useRef<number|undefined>(undefined);
  const [data,setData]=useState<Overview|null>(null);
  const [record,setRecord]=useState<Meeting|null>(null);
  useEffect(()=>{
    if(record&&focusCue.current){
      document.querySelector('[data-cue="'+focusCue.current+'"]')?.scrollIntoView({block:"center"});
      focusCue.current=undefined;
    }
  },[record]);
  const [editor,setEditor]=useState<Editor|null>(null);
  const [error,setError]=useState("");
  const [group,setGroup]=useState("");
  const destination=useRef<{id?:string;group?:string}>({});
  const reads=useRef<AbortController|null>(null);
  const organizer=(user.scope_levels.meetings??0)>=3;
  const read=useCallback(async <A,B,>(first:string,second:string|undefined,apply:(a:A,b:B|null)=>void)=>{
    reads.current?.abort();
    const request=new AbortController();
    reads.current=request;
    setError("");
    try {
      const init={signal:request.signal};
      const [a,b]=await Promise.all([fetchJson<A>(base+first,init),second?fetchJson<B>(base+second,init):null]);
      if(!request.signal.aborted)apply(a,b);
    } catch(e) {if(!request.signal.aborted){setData(null);setRecord(null);setEditor(null);setError((e as Error).message);}}
  },[]);
  const load=useCallback((id?:string)=>read<Overview,Meeting>("/overview",id&&"/records/"+id,(next,detail)=>{
    setData(next);setRecord(detail);window.dispatchEvent(new CustomEvent("meetings-unread",{detail:next.unread}));
  }),[read]);
  useEffect(()=>{
    setEditor(null);setUpdates(null);setRecord(null);
    const next=destination.current;destination.current={};
    setGroup(next.group??"");void load(next.id);
    return ()=>reads.current?.abort();
  },[load,page,user.id]);
  const goRecord=(id:string,seq?:number)=>{focusCue.current=seq;if(page==="records")void load(id);else{destination.current={id};onPage("records");}};
  const openTask=(t:Task)=>read<Task&{history:TaskEvent[];actions:Action[]},Meeting>("/tasks/"+t.id,"/records/"+t.meeting_id,(item,source)=>{
    if(source)setEditor(item.status==="draft"?{kind:"draft",task:item,record:source,seq:item.cue_seq}:{kind:"item",task:{...t,...item},record:source,history:item.history,actions:item.actions});
  });
  if(error) return <PageState error onRetry={()=>void load()}>{error}</PageState>;
  if(!data) return <WorkbenchLoading title="正在读取会议项目"/>;
  const drafts=data.tasks.filter(t=>t.status==="draft"),items=data.tasks.filter(t=>t.status!=="draft");
  const detail=page==="records"?record:null;
  const localDrafts=detail?drafts.filter(t=>t.meeting_id===detail.id):drafts;
  const importing=<button className="primary-button" onClick={()=>setEditor({kind:"import"})}><Upload size={15}/>导入会议</button>;
  const dispatch=localDrafts.length>0&&<button className="primary-button" onClick={()=>setEditor({kind:"dispatch",tasks:localDrafts})}><Send size={15}/>派给他们</button>;
  const drawer=editor&&<Suspense fallback={<WorkbenchLoading compact title="正在打开分工面板"/>}><MeetingsEditor key={editor.kind+("task" in editor?editor.task?.id??"":"")} onEdit={openTask} editor={editor} data={data} actor={user.id} onClose={()=>setEditor(null)} onSaved={async id=>{setEditor(null);if(id&&page!=="records")goRecord(id);else await load(id??(editor.kind==="deleteMeeting"?undefined:detail?.id));}}/></Suspense>;
  if(page==="analytics"&&!preview)return <><Suspense fallback={<WorkbenchLoading title="正在读取统计"/>}><MeetingAnalytics overview={data} organizer={organizer} record={goRecord} person={id=>{destination.current={group:id};onPage("tasks");}} task={id=>{const t=data.tasks.find(t=>t.id===id);if(t)void openTask(t);}}/></Suspense>{drawer}</>;
  return <article className={"workbench-detail meeting-page "+(preview?"":css.page)}>
    {detail&&!preview&&<button className={research.back} onClick={()=>setRecord(null)}><ArrowLeft size={15}/>返回会议列表</button>}
    <header className={styles.header+" "+sales.sectionHeading}><div><small className={styles.eyebrow}>会议助手 · 项目工作台</small><h1>{preview?"会议助手":detail?.title??MEETINGS_PAGE_LABELS[page]}</h1><p>{preview?descriptions.overview:detail?`${detail.date} · ${detail.cues.length} 段发言 · ${detail.has_audio?"附录音":"文字记录"}`:descriptions[page]}</p></div>
    <div className={styles.actions+" "+css.headerActions}>{preview?<button className="primary-button" onClick={onEnter}><ArrowRight size={15}/>进入会议助手</button>:<>
    {organizer&&detail&&[true,false].map(bulk=><button key={String(bulk)} className={bulk&&!localDrafts.length?"primary-button":"secondary-button"} onClick={()=>setEditor({kind:"draft",record:detail,seq:null,bulk})}><Plus size={15}/>{bulk?"批量加分工":"加一条分工"}</button>)}
    {organizer&&!detail&&(page==="records"||page==="overview")&&importing}
    {organizer&&detail&&!items.some(t=>t.meeting_id===detail.id)&&<button className="secondary-button settings-discard-action" onClick={()=>setEditor({kind:"deleteMeeting",record:detail})}><Trash2 size={15}/>删除会议</button>}</>}</div></header>
    {preview?<p>{data.meetings.length} 场会议 · {data.issued-data.closed} 项待跟进</p>:page==="overview"?<MeetingsOverview data={data} organizer={organizer} open={openTask} record={goRecord} showNotices={()=>setUpdates("inbox")} showBrief={()=>setUpdates("brief")}/>:page==="records"?detail?<div className={css.twoCols}><DashboardPanel className={css.transcript}><Heading title="会议原文与录音" detail={`${detail.cues.length} 段发言`}/><MeetingsTranscript key={detail.id} record={detail} onDraft={organizer?seq=>setEditor({kind:"draft",record:detail,seq}):undefined}/></DashboardPanel><div className={css.column}>{organizer&&<DraftPanel tasks={localDrafts} action={dispatch} open={openTask}/>}<IssuedTasks tasks={items.filter(t=>t.meeting_id===detail.id)} open={openTask}/></div></div>:<RecordLedger tasks={data.tasks} records={data.meetings} open={goRecord}/>:<>
    {organizer&&<DraftPanel tasks={drafts} action={dispatch} open={openTask}/>}<TaskLedger key={group} initial={group} includeDrafts={organizer} tasks={items} userId={user.id} data={data} open={openTask}/></>}
    {updates&&<MeetingUpdates start={updates} data={data} organizer={organizer} close={()=>setUpdates(null)} reload={()=>load()} record={goRecord} task={openTask}/>}
    {drawer}
  </article>;
}
