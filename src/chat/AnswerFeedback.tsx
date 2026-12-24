import {useEffect,useId,useRef,useState} from 'react';
import {ThumbsUp,ThumbsDown,Undo2} from 'lucide-react';
import {Drawer} from '../components/Drawer';
import {toast} from '../components/Toaster';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {feedbackRequest,type Rating} from './answerFeedbackApi';
const REASONS=['内容不准确','没有完成要求','文件或排版问题','其他'];
const EMPTY:Rating={vote:null,reason:'',note:''};
const THUMB='M5.4 6.7H4.7C2.7 6.7 1.8 8.3 1.8 10.45S2.7 14.2 4.7 14.2h5.6c1.1 0 1.9-.6 2.2-1.7l.65-2.7c.35-1.6-.5-2.8-2-2.8H9.8l.4-2.5C10.45 2.9 9.7 1.8 8.7 1.8c-.6 0-.95.35-1.2.95L5.4 6.7Z';
/** 点赞在前，点踩在右下、被挡住一角，中间留一圈空隙，看起来是一个图标。用遮罩挖空，悬停换底色也不会露出边。 */
function ThumbsIcon(){
 const id=useId(),thumb='M5.4 6.7v7.5'+THUMB;
 return <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <mask id={id} maskUnits="userSpaceOnUse" x={0} y={0} width={24} height={24}><path fill="#fff" stroke="none" d="M0 0h24v24H0z"/><path d={THUMB} fill="#000" stroke="#000" strokeWidth={3.5}/></mask>
  <path d={thumb}/><g mask={`url(#${id})`}><path transform="rotate(180 12 12)" d={thumb}/></g>
 </svg>;
}
/** 一个按钮收两种评价：点开小菜单，「有帮助」点了就完成，「需改进」再选问题点、补一句说明。 */
export default function AnswerFeedback({messageId,initial}:{messageId:string;initial?:Rating|null}){
 const [rating,setRating]=useState<Rating>(initial??EMPTY),[draft,setDraft]=useState(rating),[busy,setBusy]=useState(false),[open,setOpen]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const lifetime=useRef<AbortController|null>(null),saving=useRef(false);
 useEffect(()=>{const c=new AbortController();lifetime.current=c;return()=>c.abort()},[messageId]);
 async function save(value:Rating){if(saving.current)return;const c=lifetime.current;if(!c)return;saving.current=true;setBusy(true);setError('');try{const r=await feedbackRequest<Rating>('/'+messageId,c.signal,value);if(!c.signal.aborted){setRating(r);setOpen(false);setNotice(r.vote?'感谢反馈':'已撤销评价')}}catch(e){if(!c.signal.aborted){const text=(e as Error).message;if(value.vote==='down')setError(text);else toast(text,{tone:'error'})}}finally{saving.current=false;if(!c.signal.aborted)setBusy(false)}}
 const {vote}=rating;
 const pick=(value:string)=>{if(value==='down'){setDraft(vote==='down'?rating:{...EMPTY,vote:'down'});setError('');setOpen(true)}else if(value==='undo')void save(EMPTY);else if(vote!=='up')void save({...EMPTY,vote:'up'})};
 return <><WorkbenchOptionMenu className="answer-feedback-menu" side="right" label="反馈" value={vote??''} disabled={busy} onSelect={pick}
  display={<span className="answer-feedback-icon" data-tooltip="反馈" data-vote={vote??undefined}>{vote==='up'?<ThumbsUp size={14}/>:vote==='down'?<ThumbsDown size={14}/>:<ThumbsIcon/>}</span>}
  options={[{value:'up',label:'有帮助',icon:<ThumbsUp size={16}/>},{value:'down',label:'需改进',icon:<ThumbsDown size={16}/>},...(vote?[{value:'undo',label:'撤销评价',icon:<Undo2 size={16}/>}]:[])]}/><span className="sr-only" role="status">{notice}</span>
 {open&&<Drawer title="哪里需要改进？" closeLabel="关闭反馈" className="workspace-file-dialog feedback-dialog" busy={busy} onClose={()=>setOpen(false)}><form className="answer-feedback-form" onSubmit={e=>{e.preventDefault();void save(draft)}}><fieldset disabled={busy}>
  <div className="answer-feedback-reasons" role="group" aria-label="问题点">{REASONS.map(r=><button className="secondary-button" type="button" key={r} aria-pressed={draft.reason===r} onClick={()=>setDraft({...draft,reason:r})}>{r}</button>)}</div>
  {(draft.reason||draft.note)&&<textarea value={draft.note} maxLength={1000} aria-label="补充说明" placeholder={draft.reason==='其他'?'说说哪里需要改进':'补充说明（选填）'} onChange={e=>setDraft({...draft,note:e.target.value})}/>}
  {error&&<p role="alert" className="feedback-error">{error}</p>}
  <footer className="feedback-actions"><small>仅管理员可见，自动关联当前回答</small><button className="primary-button" type="submit" disabled={!draft.reason||(draft.reason==='其他'&&!draft.note.trim())}>{busy?'正在提交…':'提交反馈'}</button></footer></fieldset></form></Drawer>}</>;
}
