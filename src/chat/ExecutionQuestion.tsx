import {useEffect,useRef,useState} from 'react';
import {ArrowRight,Pencil,X} from 'lucide-react';
import {fetchJson,workspaceJson,type ConversationExecution} from '../api';

export function ExecutionQuestion({run,owner,hidden,onClose,onAnswered,onAccessLost}:{run:ConversationExecution;owner:string;hidden:boolean;onClose:()=>void;onAnswered:()=>void;onAccessLost:(error:unknown)=>boolean}) {
  const answers=useRef<Record<string,string[]>>({});
  const [step,setStep]=useState(0);
  const [custom,setCustom]=useState('');
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{if(!hidden)heading.current?.focus({preventScroll:true});},[step,hidden]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const sending=useRef(false);
  const pending=useRef<Record<string,string[]>|null>(null);
  const question=run.question!;
  const item=question.questions[step];
  const submit=async()=>{
    if(sending.current)return;
    sending.current=true;setBusy(true);setError('');
    const snapshot=pending.current??{...answers.current};
    pending.current=snapshot;
    try{
      await fetchJson(`/api/conversations/${run.conversation_id}/executions/${run.id}/answer`,workspaceJson('POST', {question_id:question.id,answers:snapshot}, owner));
      onAnswered();
    }catch(failure){
      if(!onAccessLost(failure)){
        const status=(failure as {status?:number}).status;
        if(status&&status<500){pending.current=null;onAnswered();}
        setError('回答尚未确认，请重试。');
      }
    }finally{sending.current=false;setBusy(false);}
  };
  const answer=(value:string[])=>{
    if(sending.current||pending.current)return;
    answers.current[item.id]=value;
    if(step===question.questions.length-1)void submit();
    else {setCustom('');setStep(step+1);}
  };
  return <form hidden={hidden} className="execution-questions" data-step={question.questions.length>1?step:undefined} aria-label="计划问题" onSubmit={event=>{event.preventDefault();if(custom.trim())answer([custom.trim()]);}}>
    <header><h3 key={step} ref={heading} tabIndex={-1}>{item.question}</h3><button type="button" className="execution-questions__close" aria-label="收起问题" onClick={onClose}><X size={15}/></button></header>
    <div key={step} className="execution-questions__body" role="group" aria-label={item.question}>
      {item.options?.map((option,index)=><button type="button" className="execution-questions__option" key={option.label} disabled={busy||Boolean(pending.current)} onClick={()=>answer([option.label])}><span className="execution-questions__number">{index+1}</span><span>{option.label}{option.description&&<small>{option.description}</small>}</span><ArrowRight size={16} className="execution-questions__arrow"/></button>)}
    </div>
    {error&&<p role="alert">{error}<button type="button" className="secondary-button" disabled={busy} onClick={()=>void submit()}>重试回答</button></p>}
    <footer><Pencil size={16} aria-hidden="true"/><input type="text" aria-label={`${item.header}：补充回答`} placeholder="其他想法，直接告诉我…" maxLength={4000} disabled={busy||Boolean(pending.current)} value={custom} onChange={event=>setCustom(event.target.value)}/><button type="button" className="execution-questions__send" disabled={busy||Boolean(pending.current)} onClick={()=>answer(custom.trim()?[custom.trim()]:[])}>{busy?'提交中…':custom.trim()?'发送':'跳过'}</button></footer>
  </form>;
}
