import {useEffect,useRef,useState} from 'react';
import {ArrowRight,Pencil,X} from 'lucide-react';
import {fetchJson,workspaceJson,type ConversationExecution} from '../api';

export function ExecutionQuestion({run,owner,hidden,onClose,onAnswered,onAccessLost}:{run:ConversationExecution;owner:string;hidden:boolean;onClose:()=>void;onAnswered:()=>void;onAccessLost:(error:unknown)=>boolean}) {
  const question=run.question!,items=question.questions,several=items.length>1;
  const [chosen,setChosen]=useState<Record<string,string>>(()=>several?Object.fromEntries(items.map(item=>[item.id,item.options?.[0]?.label??''])):{});
  const [custom,setCustom]=useState<Record<string,string>>({});
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{if(!hidden)heading.current?.focus({preventScroll:true});},[hidden]);
  const [remember,setRemember]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const sending=useRef(false);
  const pending=useRef<Record<string,string[]>|null>(null);
  const locked=busy||Boolean(pending.current);
  const submit=async(answers:Record<string,string[]>)=>{
    if(sending.current)return;
    sending.current=true;setBusy(true);setError('');
    const snapshot=pending.current??answers;
    pending.current=snapshot;
    try{
      await fetchJson(`/api/conversations/${run.conversation_id}/executions/${run.id}/answer`,workspaceJson('POST', {question_id:question.id,answers:snapshot,remember}, owner));
      onAnswered();
    }catch(failure){
      if(!onAccessLost(failure)){
        const status=(failure as {status?:number}).status;
        if(status&&status<500){pending.current=null;onAnswered();}
        setError('回答尚未确认，请重试。');
      }
    }finally{sending.current=false;setBusy(false);}
  };
  const skip=()=>void submit(Object.fromEntries(items.map(item=>[item.id,[]])));
  const written=(id:string)=>custom[id]?.trim()??'';
  const filled=()=>Object.fromEntries(items.map(({id})=>[id,[written(id)||chosen[id]].filter(Boolean)]));
  const retry=error&&<p role="alert">{error}<button type="button" className="secondary-button" disabled={busy} onClick={()=>void submit(filled())}>重试回答</button></p>;
  const close=<button type="button" className="execution-questions__close" aria-label="收起问题" onClick={onClose}><X size={16}/></button>;
  const always=question.can_remember&&<label className="execution-questions__remember"><input type="checkbox" checked={remember} disabled={locked} onChange={event=>setRemember(event.target.checked)}/><span>以后都按这个<small>下次预先选好，仍由你确认</small></span></label>;
  if(several)return <form hidden={hidden} className="execution-questions" data-several aria-label="补充信息" onSubmit={event=>{event.preventDefault();void submit(filled());}}>
    <header><h3 ref={heading} tabIndex={-1}>补充这几项，我接着做</h3>{close}</header>
    <div className="execution-questions__body fading-scrollbar">
      {items.map(item=><div className="execution-questions__item" key={item.id} role="group" aria-label={item.question}>
        <strong>{item.question}</strong>
        {!!item.options?.length&&<div className="execution-questions__choices">{item.options.map(option=><button type="button" key={option.label} aria-pressed={!written(item.id)&&chosen[item.id]===option.label} disabled={locked} onClick={()=>{setChosen(current=>({...current,[item.id]:option.label}));setCustom(current=>({...current,[item.id]:''}));}}><span>{option.label}</span>{option.description&&<small>{option.description}</small>}</button>)}</div>}
        <input type="text" aria-label={`${item.header}：补充回答`} placeholder={item.options?.length?'都不合适，直接填写':'直接填写'} maxLength={4000} disabled={locked} value={custom[item.id]??''} onChange={event=>setCustom(current=>({...current,[item.id]:event.target.value}))}/>
      </div>)}
    </div>
    {retry}
    <footer>{always}<button type="button" className="secondary-button" disabled={locked} onClick={skip}>跳过，由 AI 判断</button><button type="submit" className="primary-button" disabled={locked}>{busy?'提交中…':'确认并继续'}</button></footer>
  </form>;
  const [item]=items,own=written(item.id);
  const pick=(value:string)=>{setChosen({[item.id]:value});void submit({[item.id]:[value]});};
  return <form hidden={hidden} className="execution-questions" aria-label="补充信息" onSubmit={event=>{event.preventDefault();if(own)void submit(filled());}}>
    <header><h3 ref={heading} tabIndex={-1}>{item.question}</h3>{close}</header>
    <div className="execution-questions__body fading-scrollbar" role="group" aria-label={item.question}>
      {item.options?.map((option,index)=><button type="button" className="execution-questions__option" key={option.label} disabled={locked} onClick={()=>pick(option.label)}><span className="execution-questions__number">{index+1}</span><span>{option.label}{option.description&&<small>{option.description}</small>}</span><ArrowRight size={16} className="execution-questions__arrow"/></button>)}
    </div>
    {retry}
    {always}
    <footer><Pencil size={16} aria-hidden="true"/><input type="text" aria-label={`${item.header}：补充回答`} placeholder="其他想法，直接告诉我…" maxLength={4000} disabled={locked} value={custom[item.id]??''} onChange={event=>setCustom({[item.id]:event.target.value})}/><button type="button" className="execution-questions__send" disabled={locked} onClick={()=>own?void submit(filled()):skip()}>{busy?'提交中…':own?'发送':'跳过'}</button></footer>
  </form>;
}
