import {useEffect,useRef,useState} from 'react';
import {ThumbsUp,ThumbsDown} from '../icons';
import {PopPanel} from '../components/PopPanel';
import {toast} from '../components/Toaster';
import {feedbackRequest,type Rating} from './answerFeedbackApi';
// 前一个是后台认的写法，后一个是给人看的
const REASONS=[['内容不准确','内容不对'],['没有完成要求','没按要求做'],['文件或排版问题','文件或排版有问题'],['其他','其他']];
const EMPTY:Rating={vote:null,reason:'',note:''};
/** 有帮助、需改进各一个按钮，再点一次撤销；需改进在按钮旁边选问题点。 */
export default function AnswerFeedback({messageId,initial}:{messageId:string;initial?:Rating|null}){
  const [rating,setRating]=useState<Rating>(initial??EMPTY),[draft,setDraft]=useState<Rating|null>(null),[busy,setBusy]=useState(false);
  const down=useRef<HTMLButtonElement>(null),life=useRef<AbortController|null>(null);
  useEffect(()=>{const c=new AbortController();life.current=c;return()=>c.abort();},[messageId]);
  const save=async(value:Rating,said:string)=>{
    const c=life.current;if(!c||busy)return;setBusy(true);
    try{const next=await feedbackRequest<Rating>('/'+messageId,c.signal,value);if(!c.signal.aborted){setRating(next);setDraft(null);toast(said,{tone:'success'});}}
    catch(error){if(!c.signal.aborted)toast((error as Error).message,{tone:'error'});}
    finally{if(!c.signal.aborted)setBusy(false);}
  };
  const {vote}=rating,other=draft?.reason==='其他';
  return <>
    <button className="message-body__copy" type="button" aria-label="有帮助" data-tooltip="有帮助" aria-pressed={vote==='up'} disabled={busy} onClick={()=>void (vote==='up'?save(EMPTY,'已撤销评价'):save({...EMPTY,vote:'up'},'谢谢，记下了'))}><ThumbsUp size={18}/></button>
    <button ref={down} className="message-body__copy" type="button" aria-label="需改进" data-tooltip="需改进" aria-pressed={vote==='down'} disabled={busy} onClick={()=>vote==='down'?void save(EMPTY,'已撤销评价'):setDraft({...EMPTY,vote:'down'})}><ThumbsDown size={18}/></button>
    {draft&&<PopPanel label="哪里要改进" anchor={()=>down.current} onClose={()=>setDraft(null)}><form onSubmit={event=>{event.preventDefault();void save(draft,'已提交，谢谢');}}>
      <div className="pop-panel__picks" role="group" aria-label="问题点">{REASONS.map(([reason,said])=><button type="button" key={reason} aria-pressed={draft.reason===reason} onClick={()=>setDraft({...draft,reason})}>{said}</button>)}</div>
      <textarea value={draft.note} maxLength={1000} aria-label="补充说明" placeholder={other?'写一下哪里不对':'补充说明，不写也行'} onChange={event=>setDraft({...draft,note:event.target.value})}/>
      <p>只有管理员能看到，会带上这条回答</p>
      <footer><button type="button" onClick={()=>setDraft(null)}>取消</button><button type="submit" disabled={busy||!draft.reason||other&&!draft.note.trim()}>{busy?'正在提交…':'提交'}</button></footer>
    </form></PopPanel>}
  </>;
}
