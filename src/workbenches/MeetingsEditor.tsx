import {useRef,useState,type ReactNode} from "react";
import {fetchJson} from "../api";
import {Drawer} from "../components/Drawer";
import {DiscardChangesDialog,useUnsavedChanges} from "../components/Interaction";
import {FormFooter} from "../components/WorkbenchLayout";
import {WorkbenchOptionMenu} from "../components/WorkbenchMenus";
import {Check,Clock3,PenLine,RefreshCw,Send,Trash2,Upload,X} from "lucide-react";
import research from "./ResearchWorkbench.module.css";
import sales from "./SalesWorkbench.module.css";
import css from "./Meetings.module.css";
import {Status} from "./MeetingsLedger";
import {MeetingsTranscript} from "./MeetingsTranscript";
import {actionNames,base,dueHours,save,type Action,type Meeting,type Task,type TaskEvent,type Workspace} from "./meetingsModel";

export type Editor = {kind:"import"} | {kind:"draft";record:Meeting;seq:number|null;task?:Task;bulk?:boolean} | {kind:"item";record:Meeting;task:Task;history:TaskEvent[];actions:Action[]} | {kind:"dispatch";tasks:Task[]} | {kind:"deleteMeeting";record:Meeting};
export function MeetingsEditor({editor,data,actor,onClose,onSaved,onEdit}:{editor:Editor;data:Workspace;actor:string;onClose:()=>void;onEdit:(task:Task)=>Promise<void>;onSaved:(id?:string)=>Promise<void>}) {
  const form=useRef<HTMLFormElement>(null);
  const task="task" in editor ? editor.task : undefined;
  const [title,setTitle]=useState(task?.title??"");
  const defaultDay=editor.kind==="draft"&&!task?new Date(Date.parse(editor.record.date)+7*86400000).toISOString().slice(0,10):"";
  const [day,setDay]=useState(task?.due?.slice(0,10)??defaultDay);
  const [cue,setCue]=useState(editor.kind==="draft"?editor.seq:null);
  const [pasted,setPasted]=useState("");
  const [reopenBlocked,setReopenBlocked]=useState(false);
  const [hour,setHour]=useState(task?.due?.slice(11,13)??"18");
  const [owner,setOwner]=useState(task?.owner_id??"");
  const [reviewer,setReviewer]=useState(task?.reviewer_id??"");
  const [mode,setMode]=useState<string>(task?.mode??"direct");
  const [helper,setHelper]=useState("");
  const [reason,setReason]=useState("");
  const [action,setAction]=useState<Action|null>(null);
  const [dirty,setDirty]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [stale,setStale]=useState(false);
  const [selected,setSelected]=useState(editor.kind==="dispatch"?editor.tasks.filter(t=>t.owner_id&&t.due):[]);
  const [deleting,setDeleting]=useState(false);
  const leave=useUnsavedChanges(dirty,busy,"关闭后，本次未保存的内容将不会保留。","workbench-before-leave");
  const changingDue=action==="reschedule"||action==="reassign";
  const requestingHelp=action==="blocked"||action==="correct_blocked";
  const confirmingDelete=editor.kind==="deleteMeeting";
  const due=day?day+"T"+hour+":00":null;
  const options=data.members.map(m=>({value:m.id,label:m.display_name,level:m.access_level}));
  const changeOption=(change:(v:string)=>void)=>(v:string)=>{change(v);setDirty(true);};
  const people=(label:string,value:string,change:(v:string)=>void,exclude="")=><div className={research.ownerField}><span>{label}</span><WorkbenchOptionMenu label={label} value={value} options={[{value:"",label:"未指定"},...options.filter(o=>o.value!==exclude&&(!["验收人","请人协助"].includes(label)||o.level>=2))]} onSelect={changeOption(change)}/></div>;
  const deadline=<div className={sales.quoteOverview}><label>截止日期<input type="date" value={day} onChange={e=>setDay(e.target.value)}/></label><div className={research.ownerField}><span>整点</span><WorkbenchOptionMenu label="整点" value={hour} options={Array.from({length:24},(_,i)=>{const h=String(i).padStart(2,"0");return {value:h,label:h+":00"};})} onSelect={changeOption(setHour)}/></div></div>;
  const heading=editor.kind==="import"?"导入会议":editor.kind==="dispatch"?"派给他们":editor.kind==="deleteMeeting"?"删除会议":editor.kind==="draft"?(task?"修改分工":editor.bulk?"批量加分工":"加一条分工"):task!.title;
  async function submit(formElement:HTMLFormElement,deleteDraft=false) {
    if(busy || stale) return;
    setError("");setBusy(true);
    try {
      let mid:string|undefined;
      if(editor.kind==="import") {
        const form=new FormData(formElement);
        const name=String(form.get("title")).trim();
        if(!name) throw new Error("请填写会议名称");
        form.set("title",name);
        if(pasted.trim()){
          if((form.get("transcript") as File).name) throw new Error("请在粘贴文字和上传文件中选一种");
          form.set("transcript",new File([pasted],"会议记录.txt",{type:"text/plain"}));
        } else if(!(form.get("transcript") as File).name) throw new Error("请粘贴文字或选择逐字稿文件");
        if(!(form.get("audio") as File).name) form.delete("audio");
        mid=(await fetchJson<{id:string}>(base,{method:"POST",body:form})).id;
      } else if(editor.kind==="deleteMeeting") {
        await save("/records/"+editor.record.id,"DELETE",{});
      } else if(editor.kind==="dispatch") {
        await save("/drafts/dispatch","POST",{items:selected.map(({id,version})=>({id,version}))});
      } else if(editor.kind==="draft") {
        const fields={title:title.trim(),due,mode,owner_id:owner||null,reviewer_id:reviewer||null};
        if(task && deleteDraft) await save("/drafts/"+task.id,"DELETE",{version:task.version});
        else if(task) await save("/drafts/"+task.id,"PUT",{...fields,version:task.version});
        else if(editor.bulk){
          const items=title.split(/\r?\n/).map(s=>s.trim()).filter(Boolean).map(title=>({...fields,title,cue_seq:cue}));
          if(!items.length||items.length>200)throw new Error("请填写 1 到 200 行分工");
          const invalid=items.findIndex(t=>t.title.length>100);
          if(invalid>=0)throw new Error("第 "+(invalid+1)+" 行超过 100 字");
          await save("/records/"+editor.record.id+"/drafts/batch","POST",{items});
        } else await save("/records/"+editor.record.id+"/drafts","POST",{...fields,cue_seq:cue});
      } else if(action && task) {
        await save("/tasks/"+task.id+"/transition","POST",{version:task.version,action:action==="correct_progress"&&reopenBlocked?"correct_blocked":action,reason,
          due:changingDue?due:null,owner_id:action==="reassign"?owner:null,helper_id:requestingHelp?helper||null:null});
      }
      setDirty(false);await onSaved(mid);
    } catch(e) {setError(e instanceof Error?e.message:"操作失败");setStale((e as {status?:number}).status===409);}
    finally {setBusy(false);}
  }
  let fields:ReactNode;
  if(editor.kind==="import") fields=<><label>会议名称<input name="title" maxLength={100} required/></label><label>会议日期<input type="date" name="date" required/></label><label>粘贴会议文字<textarea value={pasted} onChange={e=>setPasted(e.target.value)}/></label><label>逐字稿（JSON 或 TXT，1 MiB 以内）<input type="file" name="transcript" accept=".json,.txt"/></label><label>录音（可选，PCM WAV，16 MiB 以内）<input type="file" name="audio" accept=".wav"/></label></>;
  else if(editor.kind==="deleteMeeting") fields=<p>确认移除《{editor.record.title}》？会议及草稿记录将保留在历史数据中。</p>;
  else if(editor.kind==="dispatch") fields=editor.tasks.map(t=>{
    const missing=[!t.owner_id&&"待明确负责人",!t.due&&"待明确截止时间"].filter(Boolean).join("、");
    return <div key={t.id} className="audit-toolbar">
      <label className="account-workbench-controls"><input type="checkbox" checked={selected.includes(t)} disabled={Boolean(missing)} onChange={e=>setSelected(e.target.checked?[...selected,t]:selected.filter(r=>r!==t))}/><span>{t.title} · {missing||"可派发"}</span></label>
      {missing&&<button type="button" className="secondary-button" onClick={async()=>{if(await leave.request())await onEdit(t);}}><PenLine size={14}/>补全分工</button>}
    </div>;
  });
  else if(editor.kind==="draft") {
    const advanced=<>{people("验收人",reviewer,setReviewer,owner)}<div className={research.ownerField}><span>承接方式</span><WorkbenchOptionMenu label="承接方式" value={mode} options={[{value:"confirm",label:"先确认承接"},{value:"direct",label:"直接执行"}]} onSelect={changeOption(setMode)}/></div></>;
    fields=<>{editor.bulk?<label>每行一条分工<textarea required rows={7} value={title} onChange={e=>setTitle(e.target.value)}/></label>:<label>事项标题<input value={title} required maxLength={100} onChange={e=>setTitle(e.target.value)}/></label>}{people("负责人",owner,v=>{setOwner(v);if(v===reviewer)setReviewer("");})}{deadline}
      {editor.bulk?<details className={css.advanced}><summary>更多选项</summary>{advanced}</details>:advanced}
      <section className={sales.drawerSection}><h3>引用原话（选填）</h3>{!task&&<WorkbenchOptionMenu label="引用原话" value={String(cue??"")} onSelect={v=>{setCue(v?Number(v):null);setDirty(true);}} options={[{value:"",label:"不引用原话"},...editor.record.cues.map(c=>({value:String(c.seq),label:c.speaker_label+" · "+c.words.slice(0,50)}))]}/>}<MeetingsTranscript record={editor.record} seq={cue}/></section></>;
  }
  else fields=<><div className={sales.quoteOverview}><div><span>事项状态</span><div><Status task={editor.task}/></div></div>{[
    ["负责人",editor.task.owner],["截止时间",editor.task.due?.slice(0,16).replace("T"," ")],["初始截止", (editor.task.initial_due?.slice(0,16).replace("T"," ")??"缺基准")+(editor.history.some(e=>e.kind==="approve"||e.kind==="reschedule")?" · 改过期":"")],["验收人",editor.task.reviewer],
    ["协助人",data.members.find(m=>m.id===editor.task.helper_id)?.display_name],["来源会议",editor.record.title]
  ].map(([label,value])=><div key={label}><span>{label}</span><strong>{value??"未指定"}</strong></div>)}</div>
    <section className={sales.drawerSection}><h3>会议原话依据</h3><MeetingsTranscript record={editor.record} seq={editor.task.cue_seq}/></section>
    <section className={sales.drawerSection+" "+sales.quoteTimeline}><h3>事项记录 · {editor.history.length} 条</h3>{editor.history.map((e,i)=><div key={i}><Clock3 size={14}/><span><strong>{actionNames[e.kind as Action]??({create:"新建草稿",edit:"编辑草稿"}[e.kind])} · {e.actor}</strong><small>{e.payload.reason} {e.payload.due?.slice(0,16).replace("T"," ")}</small></span><time>{new Date(e.at).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai",hour12:false})}</time></div>)}</section>
    {editor.task.proposed_due&&<p>建议截止时间 {editor.task.proposed_due.replace("T"," ")}</p>}
    {action&&<><h3>{action==="correct_progress"?"重新打开":actionNames[action]}</h3>{action==="correct_progress"&&<WorkbenchOptionMenu label="重新打开为" value={reopenBlocked?"blocked":"active"} options={[{value:"active",label:"进行中"},{value:"blocked",label:"受阻"}]} onSelect={v=>{setReopenBlocked(v==="blocked");setDirty(true);}}/>}{action==="reassign" && people("新负责人",owner,setOwner,reviewer)}{changingDue&&deadline}
      {requestingHelp&&people("请人协助",helper,setHelper,actor)}
      <label>说明{(action==="progress"||action==="complete"&&!task?.reviewer_id||action==="reschedule"&&Math.abs(dueHours(task?.initial_due,due))<=72)?"（选填）":""}<textarea autoFocus required={action==="reschedule"&&!(Math.abs(dueHours(task?.initial_due,due))<=72)} value={reason} maxLength={1500} onChange={e=>setReason(e.target.value)}/></label></>}
  </>;
  const primary=editor.kind==="item"?["accept","approve","pass","complete","progress","reopen"].find(a=>editor.actions.includes(a as Action)):null;
  const actions=editor.kind==="item"?editor.actions.filter(a=>a!=="adjust"&&a!=="correct_blocked").sort((a,b)=>Number(a===primary)-Number(b===primary)):[];
  return <><Drawer title={heading} label={editor.kind==="draft"?"项目待办 · 共享草稿":editor.kind==="item"?"项目待办 · 事项详情":"会议试点项目"} className={sales.productDrawer}
    titleAction={editor.kind==="draft"&&task&&<button type="button" aria-label="删除草稿" title="删除草稿" className={"icon-button "+research.dangerButton} disabled={busy||stale} onClick={()=>setDeleting(true)}><Trash2 size={16}/></button>}
    onClose={onClose} busy={busy} beforeClose={leave.request}>{close=><form ref={form} className={css.form+(editor.kind==="dispatch"?" settings-activation":" admin-form-grid")} onChange={()=>setDirty(true)} onSubmit={e=>{e.preventDefault();void submit(e.currentTarget);}}>{fields}
    {editor.kind==="item"&&actions.length>0&&<div><span>处理方式</span><WorkbenchOptionMenu label="处理方式" value={action??""} options={[{value:"",label:"选择操作"},...actions.map(a=>({value:a,label:a==="correct_progress"?"重新打开":actionNames[a]}))]} onSelect={v=>{setAction(v as Action||null);setDirty(Boolean(v));}}/></div>}
    <FormFooter className={sales.drawerFooter} status={error&&<span role="alert">{error}</span>}><button type="button" className="secondary-button" disabled={busy} onClick={close}><X size={14}/>关闭</button>
    {stale&&<button type="button" className="secondary-button" onClick={async()=>{if(await leave.request())await onSaved();}}><RefreshCw size={14}/>重新加载</button>}
    {(editor.kind!=="item"||action)&&<button type="submit" className={confirmingDelete||action==="return"?"secondary-button settings-discard-action":"primary-button"} disabled={busy||stale||editor.kind==="dispatch"&&!selected.length}>{confirmingDelete?<Trash2 size={14}/>:editor.kind==="dispatch"?<Send size={14}/>:editor.kind==="import"?<Upload size={14}/>:<Check size={14}/>} {busy?"正在保存":confirmingDelete?"确认删除":editor.kind==="dispatch"?"派给他们":editor.kind==="import"?"导入":action?(action==="correct_progress"?"重新打开":actionNames[action]):"保存分工"}</button>}</FormFooter></form>}</Drawer>
    {deleting&&<DiscardChangesDialog title="删除共享草稿？" description={task?.title} cancelLabel="取消删除" confirmLabel="确认删除" disabled={busy} confirmDisabled={stale} onCancel={()=>setDeleting(false)} onDiscard={()=>{if(form.current)void submit(form.current,true);}}>{error&&<p role="alert">{error}</p>}</DiscardChangesDialog>}{leave.confirmation}</>;
}
