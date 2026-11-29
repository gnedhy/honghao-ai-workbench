import {useState,type ReactNode} from "react";
import {fetchJson} from "../api";
import {Drawer} from "../components/Drawer";
import {useUnsavedChanges} from "../components/Interaction";
import {FormFooter} from "../components/WorkbenchLayout";
import {WorkbenchOptionMenu} from "../components/WorkbenchMenus";
import {MeetingsTranscript} from "./MeetingsTranscript";
import {actionNames,base,save,statusNames,type Action,type Meeting,type Task,type TaskEvent,type Workspace} from "./meetingsModel";

export type Editor = {kind:"import"} | {kind:"draft";record:Meeting;seq:number;task?:Task} | {kind:"item";record:Meeting;task:Task;history:TaskEvent[];actions:Action[]} | {kind:"dispatch";tasks:Task[]} | {kind:"deleteMeeting";record:Meeting};
export function MeetingsEditor({editor,data,actor,onClose,onSaved,onEdit}:{editor:Editor;data:Workspace;actor:string;onClose:()=>void;onEdit:(task:Task)=>Promise<void>;onSaved:(id?:string)=>Promise<void>}) {
  const task="task" in editor ? editor.task : undefined;
  const [title,setTitle]=useState(task?.title??"");
  const [day,setDay]=useState(task?.due?.slice(0,10)??"");
  const [hour,setHour]=useState(task?.due?.slice(11,13)??"17");
  const [owner,setOwner]=useState(task?.owner_id??"");
  const [reviewer,setReviewer]=useState(task?.reviewer_id??"");
  const [mode,setMode]=useState<string>(task?.mode??"confirm");
  const [helper,setHelper]=useState("");
  const [reason,setReason]=useState("");
  const [action,setAction]=useState<Action|null>(null);
  const [dirty,setDirty]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [stale,setStale]=useState(false);
  const [transcript,setTranscript]=useState<File>();
  const [audio,setAudio]=useState<File>();
  const [selected,setSelected]=useState(editor.kind==="dispatch"?editor.tasks.filter(t=>t.owner_id&&t.due):[]);
  const [deleting,setDeleting]=useState(false);
  const leave=useUnsavedChanges(dirty,busy,"关闭后，本次未保存的内容将不会保留。","workbench-before-leave");
  const due=day?day+"T"+hour+":00":null;
  const options=data.members.map(m=>({value:m.id,label:m.display_name}));
  const people=(label:string,value:string,change:(v:string)=>void,exclude="")=><label>{label}<WorkbenchOptionMenu label={label} value={value} options={[{value:"",label:"未指定"},...options.filter(o=>o.value!==exclude)]} onSelect={v=>{change(v);setDirty(true);}}/></label>;
  const deadline=<div className="admin-form-grid"><label>截止日期<input type="date" value={day} onChange={e=>setDay(e.target.value)}/></label><label>整点<WorkbenchOptionMenu label="整点" value={hour} options={Array.from({length:24},(_,i)=>{const h=String(i).padStart(2,"0");return {value:h,label:h+":00"};})} onSelect={v=>{setHour(v);setDirty(true);}}/></label></div>;
  const heading=editor.kind==="import"?"导入会议":editor.kind==="dispatch"?"派发前澄清":editor.kind==="deleteMeeting"?"删除会议":editor.kind==="draft"?(task?"编辑共享草稿":"新建共享草稿"):task!.title;
  async function submit() {
    if(busy || stale) return;
    setError("");setBusy(true);
    try {
      let mid:string|undefined;
      if(editor.kind==="import") {
        if(!transcript || !title.trim() || !day) throw new Error("请填写会议名称、日期并选择逐字稿");
        const form=new FormData();form.set("title",title.trim());form.set("date",day);form.set("transcript",transcript);if(audio) form.set("audio",audio);
        mid=(await fetchJson<{id:string}>(base,{method:"POST",body:form})).id;
      } else if(editor.kind==="deleteMeeting") {
        await save("/records/"+editor.record.id,"DELETE",{});
      } else if(editor.kind==="dispatch") {
        await save("/drafts/dispatch","POST",{items:selected.map(({id,version})=>({id,version}))});
      } else if(editor.kind==="draft") {
        const fields={title:title.trim(),due,mode,owner_id:owner||null,reviewer_id:reviewer||null};
        if(task && deleting) await save("/drafts/"+task.id,"DELETE",{version:task.version});
        else if(task) await save("/drafts/"+task.id,"PUT",{...fields,version:task.version});
        else await save("/records/"+editor.record.id+"/drafts","POST",{...fields,cue_seq:editor.seq});
      } else if(action && task) {
        await save("/tasks/"+task.id+"/transition","POST",{version:task.version,action,reason,
          due:["adjust","reassign"].includes(action)?due:null,owner_id:action==="reassign"?owner:null,helper_id:["blocked","correct_blocked"].includes(action)?helper||null:null});
      }
      setDirty(false);await onSaved(mid);
    } catch(e) {setError(e instanceof Error?e.message:"操作失败");setStale((e as {status?:number}).status===409);}
    finally {setBusy(false);}
  }
  let fields:ReactNode;
  if(editor.kind==="import") fields=<><label>会议名称<input value={title} maxLength={100} required onChange={e=>setTitle(e.target.value)}/></label><label>会议日期<input type="date" value={day} required onChange={e=>setDay(e.target.value)}/></label><label>逐字稿（JSON 或 TXT，1 MiB 以内）<input type="file" accept=".json,.txt" required onChange={e=>setTranscript(e.target.files?.[0])}/></label><label>录音（可选，PCM WAV，16 MiB 以内）<input type="file" accept=".wav" onChange={e=>setAudio(e.target.files?.[0])}/></label></>;
  else if(editor.kind==="deleteMeeting") fields=<p>确认移除《{editor.record.title}》？会议及草稿记录将保留在历史数据中。</p>;
  else if(editor.kind==="dispatch") fields=<>{editor.tasks.map(t=><div key={t.id} className="audit-toolbar"><label className="account-workbench-controls"><input type="checkbox" checked={selected.some(r=>r.id===t.id)} disabled={!t.owner_id||!t.due} onChange={e=>setSelected(e.target.checked?[...selected,t]:selected.filter(r=>r.id!==t.id))}/><span>{t.title} · {(!t.owner_id||!t.due)?[!t.owner_id&&"待明确负责人",!t.due&&"待明确截止时间"].filter(Boolean).join("、"):"可派发"}</span></label>{(!t.owner_id||!t.due)&&<button type="button" className="secondary-button" onClick={async()=>{if(await leave.request())await onEdit(t);}}>补全分工</button>}</div>)}</>;
  else if(editor.kind==="draft") fields=<><MeetingsTranscript record={editor.record} seq={editor.seq}/><label>事项标题<input value={title} required maxLength={100} onChange={e=>setTitle(e.target.value)}/></label>{people("负责人",owner,v=>{setOwner(v);if(v===reviewer)setReviewer("");})}{deadline}<label>承接方式<WorkbenchOptionMenu label="承接方式" value={mode} options={[{value:"confirm",label:"先确认承接"},{value:"direct",label:"直接执行"}]} onSelect={v=>{setMode(v);setDirty(true);}}/></label>{people("验收人",reviewer,setReviewer,owner)}{task && <button type="button" className="secondary-button" onClick={()=>setDeleting(!deleting)}>{deleting?"取消删除":"删除草稿"}</button>}</>;
  else fields=<><p>{statusNames[editor.task.status]} · {editor.task.owner??"未指定"} · {editor.task.due?.slice(0,16).replace("T"," ")}</p><MeetingsTranscript record={editor.record} seq={editor.task.cue_seq}/>
    <h3>事项记录</h3>{editor.history.map((e,i)=><p key={i}><strong>{actionNames[e.kind as Action]??({create:"新建草稿",edit:"编辑草稿"}[e.kind])}</strong> · {e.actor} · {e.at.slice(0,10)} {e.payload.reason} {e.payload.due?.slice(0,16).replace("T"," ")}</p>)}
    {editor.task.proposed_due&&<p>建议截止时间 {editor.task.proposed_due.replace("T"," ")}</p>}
    {!action?<div className="audit-toolbar">{editor.actions.map(a=><button className="secondary-button" type="button" key={a} onClick={()=>setAction(a)}>{actionNames[a]}</button>)}</div>:<>
      <h3>{actionNames[action]}</h3>{action==="reassign" && people("新负责人",owner,setOwner,reviewer)}{["adjust","reassign"].includes(action)&&deadline}
      {["blocked","correct_blocked"].includes(action)&&people("请人协助",helper,setHelper,actor)}
      <label>说明<textarea value={reason} maxLength={1500} onChange={e=>setReason(e.target.value)}/></label></>}
  </>;
  return <><Drawer title={heading} onClose={onClose} busy={busy} beforeClose={leave.request}>{close=><form className={editor.kind==="dispatch"?"settings-activation":"admin-form-grid"} style={{width:"100%",gridTemplateColumns:"minmax(0,1fr)"}} onChange={()=>setDirty(true)} onSubmit={e=>{e.preventDefault();void submit();}}>{fields}
    <FormFooter status={error&&<span role="alert">{error}</span>}><button type="button" className="secondary-button" disabled={busy} onClick={close}>关闭</button>
    {stale&&<button type="button" className="secondary-button" onClick={async()=>{if(await leave.request())await onSaved();}}>重新加载</button>}
    {(editor.kind!=="item"||action)&&<button type="submit" className={deleting||editor.kind==="deleteMeeting"||action==="return"?"secondary-button settings-discard-action":"primary-button"} disabled={busy||stale||editor.kind==="dispatch"&&!selected.length}>{busy?"正在保存":deleting||editor.kind==="deleteMeeting"?"确认删除":editor.kind==="dispatch"?"派发选中事项":editor.kind==="import"?"导入":action?"提交":"保存草稿"}</button>}</FormFooter></form>}</Drawer>{leave.confirmation}</>;
}
