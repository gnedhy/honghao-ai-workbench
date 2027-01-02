import {useEffect,useRef,useState} from 'react';
import {Check} from '../icons';
import {fetchJson,workspaceJson,type ConversationExecution} from '../api';
import './chatWork.css';

// 填了一半的回答，切走再回来还在；送到的也记着，AI 接上之前不会又变回空白。只在这次打开期间有
const half=new Map<string,{answers:Record<string,string>;remember:boolean;sent:boolean}>();

/** AI 做到一半要问的：选项直接点，也能自己写，或者让它定。bare 时外面那张卡已经有标题。 */
export function ExecutionQuestion({run,owner,bare,onAnswered,onAccessLost}:{run:ConversationExecution;owner:string;bare?:boolean;onAnswered:()=>void;onAccessLost:(error:unknown)=>boolean}) {
  const question=run.question!,items=question.questions;
  const [answers,setAnswers]=useState<Record<string,string>>(()=>half.get(question.id)?.answers??{});
  const [remember,setRemember]=useState(()=>half.get(question.id)?.remember??false),[sent,setSent]=useState(()=>half.get(question.id)?.sent??false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  useEffect(()=>{half.set(question.id,{answers,remember,sent});},[question.id,answers,remember,sent]);
  // 发出去还没确认的回答：重试时原样再发，不会答成两份
  const sending=useRef(false),pending=useRef<Record<string,string[]>|null>(null);
  const submit=async(values:Record<string,string[]>)=>{
    if(sending.current||sent)return;
    sending.current=true;setBusy(true);setError('');
    const snapshot=pending.current??=values;
    try{
      await fetchJson(`/api/conversations/${run.conversation_id}/executions/${run.id}/answer`,workspaceJson('POST', {question_id:question.id,answers:snapshot,remember}, owner));
      half.set(question.id,{answers,remember,sent:true});setSent(true);onAnswered();
    }catch(failure){
      if(!onAccessLost(failure)){
        const status=(failure as {status?:number}).status;
        if(status&&status<500){pending.current=null;onAnswered();}
        setError('回答还没送到');
      }
    }finally{sending.current=false;setBusy(false);}
  };
  const said=(id:string)=>answers[id]?.trim()??'',filled=()=>Object.fromEntries(items.map(({id})=>[id,said(id)?[said(id)]:[]]));
  const locked=busy||sent||Boolean(error),lead=items.length>1?`先问 ${items.length} 件事，我接着做`:'先问一件事，我接着做';
  const form=<form className="ask-form" aria-label={lead} onSubmit={event=>{event.preventDefault();if(items.some(({id})=>said(id)))void submit(filled());}}>
    {items.map(item=>{
      const options=item.options??[],own=answers[item.id]!==undefined&&!options.some(option=>option.label===answers[item.id])?answers[item.id]:'';
      const set=(value:string)=>setAnswers(current=>({...current,[item.id]:value}));
      return <div key={item.id} role="group" aria-label={item.question}><p>{item.question}</p>
        <div className="ask-form__options">{options.map(option=><button type="button" key={option.label} aria-pressed={answers[item.id]===option.label} disabled={locked} onClick={()=>set(answers[item.id]===option.label?'':option.label)}>{option.label}{option.description&&<small>{option.description}</small>}</button>)}
          <input type="text" placeholder="自己写" aria-label={`${item.question}自己写`} maxLength={4000} disabled={locked} value={own} onChange={event=>set(event.target.value)}/></div></div>;
    })}
    {question.can_remember&&<label className="ask-form__keep"><input type="checkbox" checked={remember} disabled={locked} onChange={event=>setRemember(event.target.checked)}/><i aria-hidden="true"><Check size={12/* ds-allow: 尺寸照定稿 */}/></i><span>以后都按这个，下次先替我选好</span></label>}
    {error?<p className="thread-note" role="alert"><span>{error}</span><button type="button" disabled={busy} onClick={()=>void submit(filled())}>重试</button></p>
      :<footer><button type="button" disabled={locked} onClick={()=>void submit(Object.fromEntries(items.map(({id})=>[id,[]])))}>你来定</button><button type="submit" data-main disabled={locked||!items.some(({id})=>said(id))}>{busy?'正在发…':sent?'收到了，正在接着做':'接着做'}</button></footer>}
  </form>;
  return bare?form:<section className="chat-work" data-state="wait" aria-label={lead}><header><i className="chat-work__dot"/><strong>{lead}</strong></header>{form}</section>;
}
