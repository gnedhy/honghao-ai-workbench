import {useEffect,useRef,useState} from 'react';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {useUnloadGuard,useUnsavedChanges} from '../components/Interaction';
import {ChevronRight,Seal} from '../icons';
import {dayText} from '../chat/fileFacts';
import {pastOf,shapeOf,whereOf,type Change,type Knowledge,type KnowledgeMore} from './brainData';

export type Related={row:Knowledge;reason:string}[];
/** 点开一条：内容、有关的、改过的；能改的人在下面停用、改、定口径。 */
export function BrainDialog({row,more,related,busy,onOpen,onClose,onChange,onStop,onRemove,onUse,onChat}:{
  row:Knowledge;more:KnowledgeMore|null;related:Related;busy:boolean;onOpen:(id:string)=>void;onClose:()=>void;
  /** 存好了返回 true */onChange:(change:Change)=>Promise<boolean>;onStop:()=>void;onRemove:()=>void;onUse?:()=>void;onChat?:(conversation:string)=>void;
}){
  const [draft,setDraft]=useState<{title:string;body:string}|null>(null),[wrong,setWrong]=useState(''),words=useRef<HTMLTextAreaElement>(null),page=useRef<HTMLDivElement>(null),editing=draft!==null;
  const dirty=draft!==null&&(draft.title!==row.title||draft.body!==row.body),leave=useUnsavedChanges(dirty,busy,'离开以后，刚改的不会保留。');
  useUnloadGuard(dirty);
  useEffect(()=>{setDraft(null);setWrong('');page.current?.scrollTo(0,0);},[row.id]);
  useEffect(()=>{if(editing){const field=words.current;field?.focus();field?.setSelectionRange(0,0);field?.scrollTo(0,0);}},[editing]);
  const mine=row.layer==='personal',shape=shapeOf(row),said=more?.sources?.[0],past=row.can_edit&&!mine&&more?.history?pastOf(more.history):[];
  const save=async()=>{
    const title=draft!.title.trim(),body=draft!.body.trim();
    if(!title||!body){setWrong('标题和内容都要写');return;}
    if(title===row.title&&body===row.body||await onChange({title,body}))setDraft(null);
  };
  return <DialogPane label={row.title} className="brain-pane" busy={busy} guard={leave.request} onClose={onClose}
    header={close=><><span className="brain-from">{whereOf(row)}{row.status==='official'?<i><Seal size={18}/>正式口径</i>:!row.remark&&!mine&&<em>{row.status==='verified'?'已核实':'AI 整理'}</em>}{row.remark&&<em className="is-old">{row.remark}</em>}</span><span className="pane__gap"/><PaneClose onClick={close}/></>}
    footer={draft?<><button type="button" className="pane-act" disabled={busy} onClick={()=>setDraft(null)}>取消</button><button type="button" className="pane-act is-main" disabled={busy} onClick={()=>void save()}>存下来</button></>
      :<>{row.can_edit&&<><button type="button" className="pane-act" disabled={busy} onClick={mine?onRemove:onStop}>{mine?'删掉':'停用'}</button>
        <button type="button" className="pane-act" disabled={busy} onClick={()=>setDraft({title:row.title,body:row.body})}>改</button>
        {!mine&&row.status!=='official'&&<button type="button" className="pane-act" disabled={busy} onClick={()=>void onChange({status:'official'})}>定为正式口径</button>}</>}
        {onUse&&<button type="button" className="pane-act is-main" disabled={busy} onClick={onUse}>用它提问</button>}</>}>
    <div ref={page} className="pane__body brain-text" tabIndex={-1}>
      {draft?<><label className="brain-field"><span>标题</span><input className="text-input" maxLength={80} value={draft.title} onChange={event=>setDraft({...draft,title:event.target.value})}/></label>
        <label className="brain-field"><span>内容</span><textarea ref={words} className="text-area" maxLength={4000} value={draft.body} onChange={event=>setDraft({...draft,body:event.target.value})}/></label>{wrong&&<p className="brain-wrong" role="alert">{wrong}</p>}</>
      :<><h2>{row.title}</h2>
        {shape.answer?<div className="brain-qa"><p>{shape.answer[0]}</p><p>{shape.answer[1]}</p></div>:<><p className="brain-lead">{shape.lead}</p>{shape.steps&&<ol>{shape.steps.map((step,index)=><li key={index}>{step}</li>)}</ol>}</>}
        {said&&<><h4>{said.said_by==='资料里说的'?'资料里写的':said.said_by==='本人认可的'?'你当时认可的':'你当时说的'}</h4><div className="brain-said">{said.quote}</div>
          {said.conversation_id&&said.conversation&&onChat&&<button type="button" className="brain-go" onClick={()=>onChat(said.conversation_id!)}>回到那段聊天<ChevronRight size={16}/></button>}</>}
        {related.length>0&&<><h4>有关的</h4><div className="brain-rows">{related.map(({row:other,reason})=><button key={other.id} type="button" onClick={()=>onOpen(other.id)}><span>{other.title}</span><small>{reason}</small></button>)}</div></>}
        {past.length>0&&<><h4>改过的</h4><div className="brain-rows">{past.map(old=><div key={old.key}><s>{old.text}</s><small>{old.by}改，{dayText(old.at)}</small></div>)}</div></>}
        {row.can_edit&&!mine&&row.status==='official'&&!row.managers_only&&row.pinned!==undefined&&<button type="button" className="brain-pin" role="switch" aria-checked={row.pinned} aria-busy={busy||undefined} onClick={()=>void onChange({pinned:!row.pinned})}><span><b>放在重点知识</b><small>显示在「{row.place}」最上面，最多 3 条</small></span><i className="plugin-track"/></button>}</>}
    </div>
    {leave.confirmation}
  </DialogPane>;
}
