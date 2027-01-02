import {Suspense,lazy,useEffect,useLayoutEffect,useRef,useState,type Dispatch,type RefObject,type SetStateAction} from 'react';
import {fetchJson,workspaceJson} from '../api';
import type {FeedbackDraft} from '../appFeedback';
import AnswerEvidence,{type Evaluation,type Evidence} from '../chat/AnswerEvidence';
import MessageBody from '../chat/LazyMessageBody';
import {retry} from '../chat/retry';
import {copyText} from '../copyText';
import {Plus,X} from '../icons';
import type {CurrentUser} from '../types';
import {reasonOf,say,sayBad} from './stack';
import {Btn,Card,Chips,Fold,Note,Reading,SaveBar,State,Title,Trouble} from './ui';

// 用到才下载；下载不到时说一声，按钮可以再点
const missing=<T,>()=>({default:(({onClose}:{onClose:()=>void})=>{useEffect(()=>{sayBad('没有打开，刷新页面再试');onClose();},[onClose]);return null;}) as unknown as T});
const ReplyImage=lazy(()=>retry(()=>import('../chat/ReplyImage')).catch(()=>missing<typeof import('../chat/ReplyImage')['default']>()));
const ImagePreview=lazy(()=>retry(()=>import('../chat/ImagePreview')).catch(()=>missing<typeof import('../chat/ImagePreview')['default']>()));

export type Status='待处理'|'处理中'|'已处理';
type Retest={run_id:string;ended_at:string;answer:string;status_label:string;rules:string;evidence:Evidence};
export type Feedback={
  id:string;owner_id:string;owner_name:string;kind:string;reason?:string;text:string;context:string;version:string;created_at:string;status:Status;result:string;
  evidence?:Evidence;evaluation?:Evaluation|null;retest?:Retest|null;message_id?:string;answer?:string;question?:string|null;run_id?:string;files?:{id:string;path:string}[];
  result_at:string|null;revision:number;unread:boolean;has_image:boolean;
};
type Check={problem:string;cause:string;suggestion:string};
export const STATUSES:Status[]=['待处理','处理中','已处理'],TONES={待处理:'wait',处理中:'doing',已处理:'done'} as const;
const KINDS=[{id:'问题反馈',label:'遇到问题'},{id:'功能建议',label:'想要改进'}] as const;
const two=(value:number)=>String(value).padStart(2,'0');
export const firstLine=(text:string)=>text.trim().split('\n')[0];
export const when=(value:string)=>{const at=new Date(value),now=new Date(),day=`${two(at.getMonth()+1)}-${two(at.getDate())}`;return at.toDateString()===now.toDateString()?`今天 ${two(at.getHours())}:${two(at.getMinutes())}`:at.getFullYear()===now.getFullYear()?day:`${at.getFullYear()}-${day}`;};
export const request=<T,>(path='',method='GET',body?:unknown,signal?:AbortSignal)=>fetchJson<T>(`/api/feedback${path}`,{signal,...(body===undefined?{method}:workspaceJson(method,body))});
const statusOf=(error:unknown)=>(error as {status?:number}).status??0;
export type Shared={busy:boolean;setBusy:(busy:boolean)=>void;life:RefObject<AbortController|null>};

/** 写一条：类型、内容、一张截图。 */
export function Write({draft,onDraftChange,context,version,busy,setBusy,life,onDrop,onSent}:Shared&{draft:FeedbackDraft;onDraftChange:Dispatch<SetStateAction<FeedbackDraft>>;context:string;version:string;onDrop:()=>void;onSent:()=>void}) {
  const [loading,setLoading]=useState(false),[error,setError]=useState(''),file=useRef<HTMLInputElement>(null),turn=useRef(0);
  useEffect(()=>()=>{turn.current++;},[]);
  const pick=async(chosen?:File)=>{
    if(!chosen)return;
    const now=++turn.current;setError('');
    if(!['image/png','image/jpeg','image/webp'].includes(chosen.type)||chosen.size>5*1024*1024||!chosen.size){setError('只能放 5 MB 以内的 PNG、JPG 或 WebP 图片。');return;}
    setLoading(true);
    try{
      const data=await new Promise<string>((done,fail)=>{const reader=new FileReader();reader.onload=()=>done(String(reader.result));reader.onerror=()=>fail(new Error('这张图读不出来，换一张。'));reader.readAsDataURL(chosen);});
      await new Promise<void>((done,fail)=>{const picture=new Image();picture.onload=()=>done();picture.onerror=()=>fail(new Error('这张图读不出来，换一张。'));picture.src=data;});
      if(now===turn.current)onDraftChange(old=>({...old,image:data}));
    }catch(reason){if(now===turn.current)setError((reason as Error).message);}finally{if(now===turn.current)setLoading(false);}
  };
  const send=async()=>{
    if(busy||loading||!draft.text.trim())return;
    setBusy(true);setError('');
    try{await request('','POST',{kind:draft.kind,text:draft.text.trim(),context,version,...(draft.image?{image:draft.image}:{})},life.current?.signal);if(!life.current?.signal.aborted){setBusy(false);onSent();}}
    catch(reason){if(!life.current?.signal.aborted){setBusy(false);setError(reasonOf(reason,'没提交上，再试一次。'));}}
  };
  return <><Chips label="反馈类型" value={draft.kind as '问题反馈'} items={KINDS} disabled={busy} onChange={kind=>onDraftChange(old=>({...old,kind}))}/>
    <textarea className="text-area" aria-label="反馈内容" maxLength={2000} disabled={busy} value={draft.text} placeholder={draft.kind==='功能建议'?'想在哪里改，改了能省什么事':'在哪里、做了什么、出了什么问题'} onChange={event=>{setError('');onDraftChange(old=>({...old,text:event.target.value}));}}
      onPaste={event=>{const image=[...event.clipboardData.files].find(item=>item.type.startsWith('image/'));if(image){event.preventDefault();void pick(image);}}}/>
    <div className="fk-shot">{draft.image?<span><img src={draft.image} alt="要一起提交的截图"/><b>屏幕截图</b><button type="button" aria-label="拿掉截图" disabled={busy} onClick={()=>onDraftChange(old=>({...old,image:''}))}><X size={16}/></button></span>
      :<button type="button" disabled={busy||loading} onClick={()=>file.current?.click()}><Plus size={16} aria-hidden="true"/>{loading?'正在读取图片':'加一张截图'}</button>}
      <input ref={file} type="file" hidden aria-label="选截图" accept="image/png,image/jpeg,image/webp" onChange={event=>{void pick(event.target.files?.[0]);event.target.value='';}}/></div>
    {error&&<p className="st-error" role="alert">{error}</p>}
    <Note>会带上页面「{context}」和版本 {version}。只有你和管理员能看到。没写完关掉也会留着。</Note>
    <SaveBar show text={draft.text.length>1800?`还能写 ${2000-draft.text.length} 个字`:''}><button type="button" disabled={busy||loading} onClick={onDrop}>不写了</button><button type="button" className="is-main" disabled={busy||loading||!draft.text.trim()} onClick={()=>void send()}>{busy?'正在提交':'提交'}</button></SaveBar></>;
}

/** 一条反馈：本人看结果，管理员在这里处理。 */
export function One({row,me,busy,setBusy,life,mark,load,onChange}:Shared&{row:Feedback;me:CurrentUser;mark:(dirty:boolean)=>void;load:()=>Promise<Feedback[]>;onChange:(row:Feedback)=>void}) {
  const [status,setStatus]=useState(row.status),[result,setResult]=useState(row.result||''),[error,setError]=useState(''),[shot,setShot]=useState(false),admin=me.is_system_admin,mine=row.owner_id===me.id;
  const changed=status!==row.status||result!==(row.result||''),needsResult=status==='已处理'&&!result.trim(),early=status!=='已处理'&&!!result.trim(),image=`/api/feedback/${encodeURIComponent(row.id)}/image`;
  useLayoutEffect(()=>mark(admin&&changed),[admin,changed,mark]);
  const save=async()=>{
    setBusy(true);setError('');
    try{
      const next=await request<Feedback>(`/${encodeURIComponent(row.id)}`,'PATCH',{status,result:result.trim(),revision:row.revision},life.current?.signal);
      if(life.current?.signal.aborted)return;
      setStatus(next.status);setResult(next.result||'');onChange({...row,...next});say(mine?'保存了':`保存了，${row.owner_name}会收到通知`);
    }catch(reason){
      if(life.current?.signal.aborted)return;
      if(statusOf(reason)===409){const latest=(await load().catch(()=>[] as Feedback[])).find(item=>item.id===row.id);if(latest)onChange(latest);setError('别的管理员刚改过这条。你写的还在，核对一下再保存。');}
      else setError(reasonOf(reason,'没保存上，再试一次。'));
    }finally{setBusy(false);}
  };
  return <><div className="fk-meta"><State tone={TONES[row.status]}>{row.status}</State><small>{[mine?'我提的':row.owner_name,when(row.created_at),row.context,row.version].filter(Boolean).join(' · ')}</small></div>
    <p className="fk-body">{row.text.trim()}</p>
    {row.has_image&&<button type="button" className="fk-file" onClick={()=>setShot(true)}><img src={image} alt=""/><span><b>屏幕截图</b><small>点开看大图</small></span></button>}
    {admin?<><Title>处理</Title><Chips label="处理状态" value={status} items={STATUSES.map(id=>({id,label:id}))} disabled={busy} onChange={setStatus}/>
        <textarea className="text-area" aria-label="处理结果" maxLength={2000} disabled={busy} value={result} placeholder="改了什么、怎么解决，或者为什么先不做。对方能看到" onChange={event=>setResult(event.target.value)}/>
        {row.result&&row.result_at&&<Note>结果是 {when(row.result_at)} 写的</Note>}{error&&<p className="st-error" role="alert">{error}</p>}
        <SaveBar show text={needsResult?'写了结果才能标成已处理':early?'写了结果，要选已处理':''}><button type="button" className="is-main" disabled={busy||!changed||needsResult||early} onClick={()=>void save()}>{busy?'保存中':'保存'}</button></SaveBar></>
      :row.result?<><Title>处理结果</Title><p className="fk-body">{row.result}</p>{row.result_at&&<Note>{when(row.result_at)}</Note>}</>:<Note>{row.status==='处理中'?'管理员正在处理，有结果会通知你。':'收到了，等管理员处理。'}</Note>}
    {shot&&<Suspense fallback={null}><ImagePreview src={image} alt="反馈截图" onClose={()=>setShot(false)}/></Suspense>}</>;
}

/** 对回答的评价：原来问了什么、答了什么、AI 看看哪里不对，还能拿来当考题。 */
export function Answer({row,busy,setBusy,life,mark,onLost}:Shared&{row:Feedback;mark:(dirty:boolean)=>void;onLost:(message:string)=>void}) {
  const [one,setOne]=useState<Feedback|null>(null),[failed,setFailed]=useState(''),[turn,setTurn]=useState(0),[check,setCheck]=useState<Check|null>(null),[checking,setChecking]=useState(false),[checkFailed,setCheckFailed]=useState(''),[picture,setPicture]=useState(false);
  const [quiz,setQuiz]=useState(false),[expected,setExpected]=useState(''),[run,setRun]=useState(''),[error,setError]=useState(''),[rules,setRules]=useState(false);
  const path=`/answers/${encodeURIComponent(row.id)}`,latest=useRef({row,onLost});latest.current={row,onLost};
  const changed=!!one&&expected!==(one.evaluation?.expected??'');
  useLayoutEffect(()=>mark(changed),[changed,mark]);
  useEffect(()=>{
    const controller=new AbortController();setFailed('');
    void request<Feedback>(`${path}/detail`,'GET',undefined,controller.signal).then(data=>{if(controller.signal.aborted)return;setOne({...latest.current.row,...data});setExpected(data.evaluation?.expected??'');setQuiz(!!data.evaluation);}).catch(reason=>{if(!controller.signal.aborted)setFailed(reasonOf(reason,'没有读出来，再试一次'));});
    // 切回来时再看一眼还有没有权限
    const recheck=()=>void request<Feedback>(`${path}/detail`,'GET',undefined,controller.signal).catch(reason=>{if(!controller.signal.aborted&&[401,403,404].includes(statusOf(reason)))latest.current.onLost(reasonOf(reason,'这条回答看不到了'));});
    window.addEventListener('focus',recheck);return()=>{controller.abort();window.removeEventListener('focus',recheck);};
  },[path,turn]);
  if(failed)return <Trouble onAction={()=>setTurn(value=>value+1)}>{failed}</Trouble>;
  if(!one||one.question==null||one.answer==null)return <Reading>正在读取回答</Reading>;
  const said=one.text===one.context?'':one.text,good=one.kind==='有帮助';
  const look=async()=>{
    setChecking(true);setCheckFailed('');
    try{const value=await request<Check>(`${path}/check`,'POST',{},life.current?.signal);if(!life.current?.signal.aborted)setCheck(value);}catch(reason){if(!life.current?.signal.aborted)setCheckFailed(reasonOf(reason,'AI 没看成，再试一次'));}finally{if(!life.current?.signal.aborted)setChecking(false);}
  };
  const report=()=>[['员工反馈',said||'没有写说明'],['用户提问',one.question],['问题',check?.problem],['可能原因',check?.cause],['处理建议',check?.suggestion],['运行编号',one.run_id]].filter(item=>item[1]).map(([name,value])=>`${name}：${value}`).join('\n');
  const evaluate=async(id?:string)=>{
    setBusy(true);setError('');
    try{
      if(id){const retest=await request<Retest>(`${path}/evaluation/run`,'PUT',{run_id:id,included_at:one.evaluation?.included_at},life.current?.signal);setOne({...one,retest});setRun('');say('对上了，结果在下面');}
      else{const evaluation=await request<Evaluation>(`${path}/evaluation`,'PUT',{expected},life.current?.signal);setOne({...one,evaluation,retest:null});say(one.evaluation?'标准更新了':'加进考题了');}
    }catch(reason){const code=statusOf(reason);if([401,403].includes(code)||!id&&code===404)onLost(reasonOf(reason,'这条回答看不到了'));else setError(reasonOf(reason,'没保存上，再试一次。'));}finally{setBusy(false);}
  };
  const text=(content:string)=><div className="st-md"><Suspense fallback={<p>{content}</p>}><MessageBody content={content}/></Suspense></div>;
  return <><div className="fk-talk"><p>{one.question}</p>{text(one.answer)}{one.evidence&&<AnswerEvidence data={one.evidence}/>}</div>
    {!!one.files?.length&&<Note>做好的文件：{one.files.map(item=>item.path).join('、')}</Note>}
    <Note>{[one.owner_name,when(one.created_at),good?'觉得有帮助':'需改进'].join(' · ')}{said?`：${said}`:''}</Note>
    {!good&&<><Title>AI 看了哪里不对</Title><Card className="st-text fk-check">{check?<dl><dt>问题</dt><dd>{check.problem}</dd><dt>可能的原因</dt><dd>{check.cause}</dd><dt>怎么改</dt><dd>{check.suggestion}</dd></dl>:checking?<Reading>AI 正在看</Reading>:checkFailed?<Trouble action="再看一次" onAction={()=>void look()}>{checkFailed}</Trouble>:null}
      <div className="st-acts">{!check&&!checking&&!checkFailed&&<Btn onClick={()=>void look()}>让 AI 看看</Btn>}<Btn onClick={()=>void copyText(report()).then(()=>say('问题说明复制好了')).catch(()=>sayBad('没复制上，再试一次'))}>复制给开发</Btn><Btn onClick={()=>setPicture(true)}>回答存成图片</Btn></div></Card></>}
    <div className="fk-quiz"><Fold title="拿来考 AI" open={quiz} onToggle={()=>setQuiz(!quiz)}>
      <p>写清楚答成什么样算对，以后改了 AI 就拿这道题再考一次。</p>
      <textarea className="text-area" aria-label="答成什么样算对" maxLength={2000} disabled={busy} value={expected} placeholder="比如：要把改过交期的也算进去，一共 16 张" onChange={event=>setExpected(event.target.value)}/>
      <div className="st-acts"><Btn disabled={busy||!expected.trim()||!changed} onClick={()=>void evaluate()}>{busy?'保存中':one.evaluation?'更新标准':'加进考题'}</Btn></div>
      <Note>{one.evidence?.state==='complete'?'这条回答查了哪些数据都有记录，':'这条回答查了哪些数据记录不全，'}答得对不对要人来看。</Note>
      {one.evaluation&&<>{one.retest?<><div className="fk-meta"><State tone={/未通过|失败|不一致/.test(one.retest.status_label)?'bad':/复核/.test(one.retest.status_label)?'wait':'done'}>{one.retest.status_label}</State><small>{when(one.retest.ended_at)} 考的 · {one.retest.run_id}</small></div>
          {one.retest.answer?text(one.retest.answer):<Note>这次没有写出回答。</Note>}<AnswerEvidence data={one.retest.evidence}/>
          <button type="button" className="fk-rules" aria-expanded={rules} onClick={()=>setRules(!rules)}>{rules?'收起核对规则':'看核对规则'}</button>{rules&&<p className="fk-body">{one.retest.rules}</p>}</>:<Note>还没有再考过</Note>}
        <form className="st-ask" onSubmit={event=>{event.preventDefault();if(run.trim()&&!changed)void evaluate(run.trim());}}><input className="text-input" aria-label="再考那次的运行编号" placeholder="再考那次的运行编号" maxLength={100} disabled={busy} value={run} onChange={event=>setRun(event.target.value)}/><Btn type="submit" disabled={busy||changed||!run.trim()}>核对</Btn></form></>}
      {error&&<p className="st-error" role="alert">{error}</p>}</Fold></div>
    {picture&&<Suspense fallback={null}><ReplyImage question={one.question} date={one.created_at} onClose={()=>setPicture(false)}><Suspense fallback={null}><MessageBody content={one.answer}/></Suspense></ReplyImage></Suspense>}</>;
}
