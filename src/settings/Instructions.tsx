import {useRef,useState} from 'react';
import '../components/textField.css';
import {Tools,Warn} from './frame';
import {say} from './stack';
import {useGuard} from './ui';

export type TextRecord={content:string;revision:number;updated_at:string|null};
const LIMIT=16000;
export const denied=(error:unknown)=>[401,403].includes((error as {status?:number})?.status??0);
export const failureText=(error:unknown)=>{
  if(error instanceof Error&&(error instanceof TypeError||/Failed to fetch|NetworkError|Network request failed|Load failed/i.test(error.message)))return '网络未连接，已填写的内容仍在，请重试。';
  return error instanceof Error&&error.message?error.message:'操作未完成，请重试。';
};
export const dateText=(value:string)=>new Date(value).toLocaleString('zh-CN',{dateStyle:'medium',timeStyle:'short'});

/** 写指令：整页直接改。别的窗口先存过时，先读最新的再核对。 */
export function InstructionForm({name,note,initial,saved,onSave,onReload}:{
  name:string;note:string;initial:TextRecord;saved:(value:string)=>string;
  onSave:(content:string,revision:number)=>Promise<TextRecord>;onReload:()=>Promise<TextRecord>;
}) {
  const [base,setBase]=useState(initial),[draft,setDraft]=useState(initial.content),[busy,setBusy]=useState(false),[error,setError]=useState(''),[blocked,setBlocked]=useState(false);
  const [conflict,setConflict]=useState(false),[latest,setLatest]=useState<string|null>(null);
  const writing=useRef(false),dirty=draft!==base.content;
  const discard=()=>{setDraft(base.content);setError('');setLatest(null);setConflict(false);};
  useGuard({dirty,busy,discard,text:'已修改的内容不会保留。'});
  const run=async(work:()=>Promise<void>)=>{
    if(writing.current)return;
    writing.current=true;setBusy(true);setError('');
    try{await work();}catch(reason){setBlocked(denied(reason));setConflict((reason as {status?:number}).status===409);setError(failureText(reason));}
    finally{writing.current=false;setBusy(false);}
  };
  const save=()=>run(async()=>{const value=await onSave(draft,base.revision);setBase(value);setDraft(value.content);setLatest(null);say(saved(draft));});
  const reread=()=>run(async()=>{const value=await onReload();setBase(value);setLatest(value.content);setConflict(false);});
  return <div className="sx-page sx-page--fill">
    <Tools>{dirty&&<button type="button" className="sx-btn" disabled={busy} onClick={discard}>取消</button>}<button type="button" className="sx-btn is-main" disabled={!dirty||busy||blocked||conflict} onClick={()=>void save()}>{busy?'正在保存':'保存'}</button></Tools>
    {error&&<Warn action="读取最新内容" onAction={conflict&&!blocked?()=>void reread():undefined}>{conflict?'其他窗口刚保存过一版，请读取最新内容并核对后再保存。你填写的内容仍在。':error}</Warn>}
    {latest!==null&&<section className="sx-card sx-latest" aria-label="最新保存的内容"><h3>最新保存的内容<small>核对后再保存</small></h3><pre>{latest||'（空）'}</pre></section>}
    <div className="sx-card sx-edit"><textarea aria-label={`${name}内容`} value={draft} maxLength={LIMIT} disabled={busy||blocked} placeholder="填写沟通习惯、格式偏好和不要做的事" onChange={event=>setDraft(event.target.value)}/>
      <footer><span>{note}{base.updated_at&&<><br/>上次保存：{dateText(base.updated_at)}</>}</span><em>{draft.length.toLocaleString()} / {LIMIT.toLocaleString()}</em></footer></div>
  </div>;
}
