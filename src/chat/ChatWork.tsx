import {Suspense,useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {useCardState} from './heldCard';
import {ArrowUp,AskArrow,Check,ChevronDown,Talk,X} from '../icons';
import {acceptTask,createProject,fetchExecution,startExecution,stopExecution,submitConversation,type ConversationExecution} from '../api';
import {createClientId} from '../clientId';
import {ProjectPill,type PillProject} from '../components/ProjectPill';
import {toast} from '../components/Toaster';
import {MOVE} from '../components/settle';
import {lessMotion} from '../motion';
import {shortReason,taskTitle} from '../taskPresentation';
import type {ExecutionMode,Project} from '../types';
import {shortTitle} from './shortTitle';
import {ExecutionQuestion} from './ExecutionQuestion';
import MessageBody from './LazyMessageBody';
import {PlanCard} from './PlanCard';
import type {WorkFrom} from '../workbenches/aiArrival';
import {ReplySource} from './ReplySource';
import {FileVersions} from './WorkspaceFiles';
import {useReplyContext} from './useHandoff';
import {EXECUTE_PLAN} from './plans';
import {keepSignal,whyNot,type ChatWork,type Sorted} from './useChatWork';
import {useCardShape} from './cardMotion';
import './chatWork.css';

type Selection={model:string;effort:string}|undefined;
type Common={owner:string;selection:Selection;library:boolean;onChange:()=>void;onOpen:(work:ChatWork)=>void;onLost:(error:unknown)=>boolean};

/** 正在做、等回答的时候，读这一次运行的详情（要回答的问题在里面）。 */
function useRun(work:ChatWork,owner:string,on:boolean,onLost:(error:unknown)=>boolean){
  const [run,setRun]=useState<ConversationExecution|null>(null);
  const id=work.run?.id,message=work.run?.input_message_id;
  useEffect(()=>{
    if(!on||!message)return;
    const stop=new AbortController();
    fetchExecution(work.conversation_id,message,stop.signal,owner).then(value=>{if(!stop.signal.aborted)setRun(value);}).catch(error=>{if(!stop.signal.aborted)onLost(error);});
    return()=>stop.abort();
  },[on,message,id,work.conversation_id,owner,onLost]);
  return on&&run?.id===id?run:null;
}

/** 太长的回复先露出开头，点一下看全。 */
export function Answer({children}:{children:ReactNode}){
  const body=useRef<HTMLDivElement>(null),[long,setLong]=useState(false),[open,setOpen]=useState(false);
  useEffect(()=>{
    const node=body.current!,watch=new ResizeObserver(()=>setLong(node.scrollHeight>190));
    watch.observe(node.firstElementChild??node);return()=>watch.disconnect();
  },[]);
  return <><div className="chat-work__answer" ref={body} data-clipped={long&&!open||undefined}><div>{children}</div></div>
    {long&&<button type="button" className="chat-work__more" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?'收起':'看全部'}<ChevronDown size={14} aria-hidden="true"/></button>}</>;
}

export function WorkCard({work,line,owner,selection,library,onChange,onOpen,onLost}:Common&{work:ChatWork;line:boolean}){
  const {task,run}=work,state=task.status;
  const [busy,setBusy]=useState(false),[changing,setChanging]=useState(false),[text,setText]=useState('');
  const live=useRun(work,owner,!line&&state==='waiting',onLost);
  const act=async(action:()=>Promise<unknown>,failed:string)=>{
    if(busy)return;setBusy(true);
    try{await action();setText('');setChanging(false);}
    catch(error){if(!onLost(error))toast((error as {status?:number}).status===409?'这件事刚有变化，已经换成最新的':whyNot(error,failed),{tone:'error'});}
    finally{setBusy(false);onChange();}
  };
  // 状态一变，卡片从原来的高度撑到新的高度，换上来的内容淡入
  const box=useRef<HTMLElement>(null),tall=useRef({high:0,look:''}),look=[state,line,changing,task.plan_ready].join();
  useLayoutEffect(()=>{const node=box.current,was=tall.current;if(!node)return;const high=node.offsetHeight;tall.current={high,look};
    if(!was.high||was.look===look||lessMotion())return;
    if(was.high!==high)node.animate([{height:`${was.high}px`,overflow:'hidden'},{height:`${high}px`,overflow:'hidden'}],{duration:300,easing:MOVE.show.easing});
    for(const part of node.children)part.animate({opacity:[0,1]},{duration:240});});
  // 接着交代一句，马上接着做
  const tell=(content:string,mode:ExecutionMode='default',key=createClientId())=>act(async()=>{
    const sent=await submitConversation(work.conversation_id,'work',content,key,task.id,owner,[],mode,[]);
    await startExecution(work.conversation_id,sent.message.id,owner,selection);
  },'没有交出去，再试一次');
  const begin=()=>act(()=>startExecution(work.conversation_id,work.message_id,owner,selection),'没有开始，再试一次');
  const files=library&&run?.ended_at?<FileVersions owner={owner} runId={run.id} terminal onAccessLost={onLost}/>:null;
  const moving=state==='queued'||state==='running',plan=state==='review'&&task.plan_ready;
  const dot=line||state==='completed'?<i className="chat-work__check"><Check size={14}/></i>:state==='running'?<i className="chat-work__ring"/>:<i className="chat-work__dot"/>;
  const word=line?'做好了，成果放在下面':state==='created'?'还没开始':state==='queued'?'排队中，轮到就开始':state==='running'?task.progress_label&&task.progress_label!=='正在处理请求'?task.progress_label:'AI 正在做，可以接着聊'
    :state==='waiting'?'等你回答':plan?'计划写好了，看过再开始':state==='review'?changing?'要改哪里':'做好了，等你验收':state==='completed'?'你通过了':state==='stopped'?'你停下的':`没做成，${shortReason(task)}`;
  const field=(label:string)=><input className="chat-work__field" type="text" aria-label={label} placeholder={label} maxLength={4000} value={text} disabled={busy} onChange={event=>setText(event.target.value)}/>;
  return <section ref={box} className="chat-work" data-task={task.id} data-state={line?'line':plan||state==='waiting'?'wait':state} aria-label={`交给 AI 的事：${taskTitle(task)}`}>
    <header>{dot}<button type="button" onClick={()=>onOpen(work)}><strong>{taskTitle(task)}</strong><small role="status">{word}</small></button>
      {!line&&state==='created'&&<button type="button" data-main disabled={busy} onClick={()=>void begin()}>开始</button>}
      {!line&&moving&&run&&<button type="button" disabled={busy} onClick={()=>void act(()=>stopExecution(work.conversation_id,run.id,owner),'没有停下，再试一次')}>{state==='queued'?'取消':'停止'}</button>}
    </header>
    {!line&&state==='waiting'&&live?.question&&<ExecutionQuestion key={live.question.id} run={live} owner={owner} bare onAnswered={onChange} onAccessLost={onLost}/>}
    {!line&&plan&&run&&work.plan&&<PlanCard bare plan={{text:work.plan,version:1,state:null,download:`/api/conversations/${work.conversation_id}/executions/${run.id}/plan?actor=${owner}`,
      confirm:{busy,text,onText:setText,onExecute:()=>void tell(EXECUTE_PLAN,'default',run.id),onRevise:value=>void tell(value,'plan')}}} render={value=><Suspense fallback={value}><MessageBody pending still content={value}/></Suspense>}/>}
    {!line&&state==='review'&&!plan&&run&&<>
      {work.answer&&!changing&&<Answer><Suspense fallback={work.answer}><MessageBody pending still content={work.answer}/></Suspense></Answer>}
      {!changing&&files}
      {changing?<form onSubmit={event=>{event.preventDefault();if(text.trim())void tell(text.trim());}}>
        <textarea autoFocus aria-label="要改哪里" placeholder="写清要改什么，AI 照着改" maxLength={4000} value={text} disabled={busy} onChange={event=>setText(event.target.value)} onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();setChanging(false);}}}/>
        <footer><button type="button" disabled={busy} onClick={()=>{setChanging(false);setText('');}}>取消</button><button type="submit" data-main disabled={busy||!text.trim()}>退回给 AI</button></footer></form>
        :<footer><button type="button" disabled={busy} onClick={()=>setChanging(true)}>退回</button>
          <button type="button" data-main disabled={busy} onClick={()=>void act(async()=>{await acceptTask(task,run.id,owner);},'没有通过，再试一次')}>通过</button></footer>}</>}
    {!line&&state==='completed'&&files}
    {!line&&['stopped','failed','blocked'].includes(state)&&<form onSubmit={event=>{event.preventDefault();void tell(text.trim()||'接着把这件事做完。');}}>
      <footer>{field('补充一句，不写也行')}<button type="submit" data-main disabled={busy}>继续做</button></footer></form>}
  </section>;
}

/** 卡片上起了名字、还没建的项目 */
const NEW='new:';
/** 话里说的项目：先找同名的，再找唯一一个名字对得上的 */
const plain=(text:string)=>text.replace(/\s+/g,'').toLowerCase();
const named=(projects:Project[],said:string|undefined,text:string)=>{const open=projects.filter(item=>!item.removed);if(!said){const told=open.filter(item=>plain(item.title).length>2&&plain(text).includes(plain(item.title))),[most]=[...told].sort((a,b)=>b.title.length-a.title.length);return most&&told.every(item=>most.title.includes(item.title))&&told.filter(item=>item.title===most.title).length===1?most.id:null;}const same=open.filter(item=>item.title===said),like=same.length?same:open.filter(item=>item.title.includes(said)||said.includes(item.title));return like.length===1?like[0].id:null;};
/** 明说换话题时，不默认带上前面聊的 */
const NEW_TOPIC=/换(?:一?个)?话题|(?:聊|说)(?:点|个|件)?别的/;
export type HandOffDraft={text:string;sorted:Sorted|null;/** 从哪条回复接着交代；没有就取最近一条 */answer?:string;messages:number;notes:string[];/** 接着一件做好的事往下做：上次的成果一起带上 */from?:WorkFrom;/** 和上次有什么不一样 */differs?:string};
/** 输入先出卡片：看一眼就能开始；没说清的在卡上问，不答就按建议来。 */
export function HandOff({draft,chat,owner,projects,projectId,onStart,onAsk,onProject,onCancel,onLost}:{draft:HandOffDraft;chat:string|null;owner:string;projects:Project[];projectId:string|null;
  onStart:(order:{title:string;content:string;with_context:boolean;submission_key:string;project_id:string|null})=>Promise<void>;onAsk?:()=>void;/** 卡片上新建了项目，侧栏要跟着更新 */onProject?:()=>void;onCancel:()=>void;onLost:(error:unknown)=>boolean}){
  const questions=draft.sorted?.questions??[];
  const [title,setTitle]=useCardState(draft,'title',()=>draft.sorted?.title||shortTitle(draft.text)),[content,setContent]=useCardState(draft,'content',()=>draft.text);
  const [picked,setPicked]=useCardState<number[]>(draft,'picked',()=>questions.map(item=>item.suggest)),[own,setOwn]=useCardState<string[]>(draft,'own',()=>questions.map(()=>''));
  const [project,setProject]=useCardState(draft,'project',()=>named(projects,draft.sorted?.project,draft.text)??projectId),[writing,setWriting]=useState(-1);
  const [more,setMore]=useState(''),[context,setContext]=useState(Boolean(chat&&draft.messages&&!NEW_TOPIC.test(draft.text))),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const key=useRef(createClientId()),sending=useRef(false),box=useRef<HTMLElement>(null),fly=useCardShape(box);
  const source=context&&chat&&draft.answer?`/api/conversations/${chat}/messages/${draft.answer}/work-context`:null;
  const ready=useReplyContext<{summary:string}>(source&&source+'/prepare',owner,onLost,true);
  useEffect(()=>{const line=box.current?.querySelector<HTMLInputElement>('.hand-off__row input');(line&&matchMedia('(hover:hover)').matches?line:box.current)?.focus({preventScroll:true});},[]);
  const add=()=>{if(!more.trim())return;setContent(value=>`${value.replace(/[。；，\s]+$/,'')}。${more.trim()}`);setMore('');};
  const told=(outcome:'start'|'cancel'|'ask')=>keepSignal(owner,'work',outcome,title,questions.map((item,i)=>({what:item.question,was:item.options[item.suggest]??'',now:own[i].trim()||(picked[i]>=0?item.options[picked[i]]:'')})));
  const start=async()=>{
    if(sending.current||!title.trim())return;sending.current=true;setBusy(true);setError('');
    const said=questions.map((item,i)=>own[i].trim()||(picked[i]>=0?item.options[picked[i]]:'')).map((value,i)=>value&&`- ${questions[i].question.replace(/[？?：:]\s*$/,'')}：${value}`).filter(Boolean);
    const extra=more.trim()?`。${more.trim()}`:'';
    try{
      let place=project;if(place?.startsWith(NEW)){place=(await createProject(place.slice(NEW.length),key.current,owner)).id;setProject(place);onProject?.();}
      fly(chat?'.chat-work':'.home-prompts__item--just');await onStart({title:title.trim(),content:(content.trim()||title.trim())+extra+(said.length?`\n\n${said.join('\n')}`:''),with_context:context,submission_key:key.current,project_id:place});told('start');}
    catch(failure){fly('');if(!onLost(failure))setError((failure as {status?:number}).status===409?(failure as Error).message:whyNot(failure,'没有交出去，再试一次'));}
    finally{sending.current=false;setBusy(false);}
  };
  const mine:PillProject[]=[...projects.filter(row=>!row.removed&&row.owner_id===owner).map(row=>({id:row.id,title:row.title,icon:row.icon,color:row.color,group:row.team_id?'团队项目':'我的项目'})),...(project?.startsWith(NEW)?[{id:project,title:project.slice(NEW.length)}]:[])];
  return <section ref={box} tabIndex={-1} className="hand-off" role="dialog" aria-label="交给 AI 的事" onKeyDown={event=>{if(event.key==='Escape'&&!event.defaultPrevented){event.preventDefault();event.stopPropagation();told('cancel');onCancel();}}}>
    <p className="hand-off__lead">{questions.length?`整理好了，有 ${questions.length} 处想和你确认`:'整理好了，看一眼就可以开始'}</p>
    <div className="hand-off__card">
      <div className="hand-off__top"><ProjectPill projects={mine} value={project} disabled={busy} onChange={setProject} onName={name=>setProject(NEW+name)}/></div>
      {draft.from&&<p className="hand-off__from">接着「{draft.from.title}」做{draft.differs&&'，'+draft.differs}</p>}
      <textarea className="hand-off__title" rows={1} aria-label="任务名" placeholder="要做什么" maxLength={200} value={title} disabled={busy} onKeyDown={event=>{if(event.key==='Enter')event.preventDefault();}} onChange={event=>setTitle(event.target.value.replace(/\n/g,''))}/>
      <textarea className="hand-off__want" rows={1} aria-label="具体要求" placeholder="还没说要求" maxLength={9000} value={content} disabled={busy} onChange={event=>setContent(event.target.value)}/>
      {context&&(source&&draft.answer?ready.error?<p role="alert">前面聊的没有带上 <button type="button" className="source-link" onClick={ready.retry}>重试</button></p>
        :<ReplySource title={`带上前面聊的 ${draft.messages} 条`} count={draft.messages} summary={ready.data?.summary} url={source} owner={owner} lost={onLost} onRemove={()=>setContext(false)}/>
        :<div className="hand-off__context"><Talk size={17/* ds-allow: 尺寸照定稿 */} aria-hidden="true"/>带上前面聊的 {draft.messages} 条<button type="button" aria-label="不带前面的聊天" onClick={()=>setContext(false)}><X size={14}/></button></div>)}
      {draft.notes.length>0&&<p>{draft.notes.join(' · ')}</p>}
      {questions.map((item,i)=>{const typed=own[i].trim(),set=(value:string)=>setOwn(rows=>rows.map((old,n)=>n===i?value:old));
        return <fieldset key={item.question} disabled={busy} aria-label={item.question}><p>{item.question}</p>
          {item.options.map((option,at)=><button key={option} type="button" aria-pressed={!typed&&picked[i]===at} onClick={()=>{setPicked(rows=>rows.map((value,n)=>n===i?value===at&&!typed?-1:at:value));set('');setWriting(-1);}}>{option}</button>)}
          {writing===i?<input autoFocus type="text" enterKeyHint="done" aria-label={`${item.question}自己写`} placeholder="写在这里" maxLength={200} value={own[i]} onChange={event=>set(event.target.value)} onBlur={()=>setTimeout(()=>setWriting(old=>old===i?-1:old),200)}
              onKeyDown={event=>{if(event.nativeEvent.isComposing||event.key!=='Enter'&&event.key!=='Escape')return;event.preventDefault();event.stopPropagation();if(event.key==='Escape')set('');setWriting(-1);}}/>
            :<button type="button" data-own="" aria-pressed={Boolean(typed)} onClick={()=>setWriting(i)}>{typed||'补充'}</button>}</fieldset>;})}
      {questions.length>0&&<p className="hand-off__tip">{questions.every((_,i)=>picked[i]>=0||own[i].trim())?'先帮你选好了，可以改':'没选的 AI 自己定，做完会写明'}</p>}
      {error&&<p role="alert">{error}</p>}
      <footer><button type="button" className="secondary-button" disabled={busy} onClick={()=>{told('cancel');onCancel();}}>取消</button>
        <button type="button" className="primary-button" disabled={busy||!title.trim()||!content.trim()&&!title.trim()||Boolean(source&&!ready.data&&!ready.error)} onClick={()=>void start()}>{busy?'正在交出去':'开始'}</button></footer>
    </div>
    <div className="hand-off__row"><label data-on={more.trim()?'':undefined}><input type="text" enterKeyHint="send" aria-label="再补一句" placeholder="再补一句" maxLength={1000} value={more} disabled={busy} onChange={event=>setMore(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'&&!event.nativeEvent.isComposing){event.preventDefault();add();}}}/>
        <button type="button" aria-label="补进卡片" disabled={!more.trim()} onClick={add}><ArrowUp size={18}/></button></label>
      {onAsk&&<button type="button" disabled={busy} onClick={()=>{told('ask');onAsk();}}><AskArrow size={20} aria-hidden="true"/>去提问</button>}</div>
  </section>;
}
