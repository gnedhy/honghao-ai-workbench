import {useUnsavedChanges} from '../components/Interaction';

/** 修改已发送的提问：回车重新问，Esc 取消。 */
export function MessageEdit({text,draft,busy,onDraft,onSend}:{text:string;draft:string;busy:boolean;onDraft:(value:string|null)=>void;onSend?:(text:string)=>Promise<void>}){
  const leave=useUnsavedChanges(draft!==text,busy,'放弃对这条消息的修改？','workbench-before-leave');
  const ready=Boolean(draft.trim())&&draft.trim()!==text.trim()&&!busy;
  const send=()=>{if(ready&&onSend)void onSend(draft.trim());};
  return <form className="user-message-edit" onSubmit={event=>{event.preventDefault();send();}}>
    <textarea aria-label="改这句话" autoFocus rows={1} maxLength={10_000} value={draft} disabled={busy} onChange={event=>onDraft(event.target.value)}
      onFocus={event=>event.currentTarget.setSelectionRange(event.currentTarget.value.length,event.currentTarget.value.length)}
      onKeyDown={event=>{
        if(event.nativeEvent.isComposing)return;
        if(event.key==='Escape'){event.preventDefault();onDraft(null);}
        else if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();send();}
      }}/>
    <small>发出去以后，下面的回答会重新写</small>
    <footer><button type="button" disabled={busy} onClick={()=>onDraft(null)}>取消</button><button type="submit" disabled={!ready}>重新问</button></footer>
    {leave.confirmation}
  </form>;
}
