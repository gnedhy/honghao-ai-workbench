import {useUnsavedChanges} from '../components/Interaction';

/** 修改已发送的提问：回车发送，Esc 取消。 */
export function MessageEdit({text,draft,busy,onDraft,onSend}:{text:string;draft:string;busy:boolean;onDraft:(value:string|null)=>void;onSend?:(text:string)=>Promise<void>}){
  const leave=useUnsavedChanges(draft!==text,busy,'放弃对这条消息的修改？','workbench-before-leave');
  const ready=Boolean(draft.trim())&&draft.trim()!==text.trim()&&!busy;
  const send=()=>{if(ready&&onSend)void onSend(draft.trim());};
  return <form className="user-message-edit" onSubmit={event=>{event.preventDefault();send();}}>
    <textarea aria-label="修改消息" autoFocus rows={1} maxLength={10_000} value={draft} disabled={busy} onChange={event=>onDraft(event.target.value)}
      onFocus={event=>event.currentTarget.setSelectionRange(event.currentTarget.value.length,event.currentTarget.value.length)}
      onKeyDown={event=>{
        if(event.nativeEvent.isComposing)return;
        if(event.key==='Escape'){event.preventDefault();onDraft(null);}
        else if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();send();}
      }}/>
    <div><small>发送后，下面的回复会重新生成</small><button className="secondary-button" type="button" disabled={busy} onClick={()=>onDraft(null)}>取消</button><button className="primary-button" type="submit" disabled={!ready}>发送</button></div>
    {leave.confirmation}
  </form>;
}
