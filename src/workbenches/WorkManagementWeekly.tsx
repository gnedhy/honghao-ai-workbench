// 团队工作的「每周总结」：左边是 AI 按任务写的周报，能改、复制、定稿；右边是这一周到期的任务和往期周报。
import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,type CSSProperties,type KeyboardEvent,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {ArrowUp,ChevronLeft,ChevronRight,Clock,Copy,FileText,Pencil,Square,Trash2} from 'lucide-react';
import {editWorkManagementSentence,fetchWorkManagementReport,finalizeWorkManagementReport,saveWorkManagementSchedule,stopWorkManagementReport,writeWorkManagementReport,type WorkManagementReportState,type WorkManagementSchedule,type WorkManagementSentence} from '../api';
import {DiscardChangesDialog} from '../components/Interaction';
import {Switch} from '../components/Switch';
import {toast} from '../components/Toaster';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {DashboardPanel,EmptyState,PageState,WorkbenchLoading} from '../components/WorkbenchLayout';
import {copyText} from '../copyText';
import type {CurrentUser} from '../types';
import {addDays,beijingDay,mondayOf,shortDate,weekdayOf} from './workManagementProgress';
import {OwnerAvatar,ownedByMe,type Work} from './workManagementShared';
import {EmptyRows,ReportEmpty} from './WorkManagementEmpty';

const SECTIONS=[['progress','本周进展'],['issues','遇到的问题'],['plan','下周规划']] as const;
const weekName=(week:string)=>shortDate(week)+' 至 '+shortDate(addDays(week,4));
const weekday=(index:number)=>'周'+'一二三四五六日'[index];
const clock=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hour12:false});
const moment=(time:string)=>(beijingDay(time)===beijingDay(new Date())?'今天':shortDate(beijingDay(time)))+' '+clock.format(new Date(time));
/** 下次自动写的时间：当天写「今天 17:00」，本周写「周五 17:00」，再往后带上日期。 */
const nextTime=(time:string)=>{const date=beijingDay(time),today=beijingDay(new Date()),at=clock.format(new Date(time));return date===today?'今天 '+at:(date>addDays(mondayOf(today),6)?shortDate(date)+' ':'')+weekday(weekdayOf(date))+' '+at;};
const isDone=(task:Work)=>task.stage==='已完成';
const inWeek=(date:string,week:string)=>date>=week&&date<=addDays(week,6);
type Shape={id:string;x1:number;y1:number;x2:number;y2:number};
type Props={rows:Work[];currentName:string;currentUser?:CurrentUser;loaded:boolean;error:string;actionSlot?:HTMLElement|null;onRetry:()=>void;onOpenTask:(task:Work)=>void;onArrange:()=>void};

export function WorkManagementWeekly({rows,currentName,currentUser,loaded,error,actionSlot,onRetry,onOpenTask,onArrange}:Props) {
 const thisWeek=mondayOf(beijingDay(new Date()));
 const [week,setWeek]=useState(thisWeek),[unit,setUnit]=useState(''),[state,setState]=useState<WorkManagementReportState|null>(null),[failure,setFailure]=useState(''),[sending,setSending]=useState(false);
 const [hovered,setHovered]=useState(''),[picked,setPicked]=useState(''),[mode,setMode]=useState<'text'|'reason'|'ai'|null>(null),[draft,setDraft]=useState(''),[trouble,setTrouble]=useState('');
 const [confirm,setConfirm]=useState<'final'|'rewrite'|null>(null),[wholeTrouble,setWholeTrouble]=useState(''),[more,setMore]=useState(false);
 const root=useRef<HTMLDivElement>(null),[narrow,setNarrow]=useState(false),[lines,setLines]=useState<Shape[]>([]);
 // mine：这次是我让 AI 写的，写完才提示；leaving：Esc 取消时不要当成失焦保存。
 // 正在看哪一周、哪个部门；空的部门由后台给出自己那一份。
 const shown=week+'|'+unit,shownWeek=useRef(shown),mine=useRef<{kind:string;sentence:string|null}|null>(null),leaving=useRef(false);
 useLayoutEffect(()=>{shownWeek.current=shown;},[shown]);
 const report=state?.report??null,job=report?.job??null,running=job?.state==='running',written=Boolean(report?.generated_at),final=report?.status==='final';
 const canEdit=state?.can_edit??false,at=state?.department??unit;
 const editable=canEdit&&written&&!final,whole=running&&!job?.sentence,sentences=useMemo(()=>report?.sentences??[],[report]);

 // 晚到的旧结果不覆盖新的。
 const take=useCallback((from:string,next:WorkManagementReportState)=>{if(shownWeek.current===from)setState(old=>old?.report&&next.report&&old.report.revision>next.report.revision?old:next);},[]);
 const load=useCallback(()=>fetchWorkManagementReport(week,unit).then(next=>{take(shown,next);if(shownWeek.current===shown)setFailure('');}).catch((reason:Error)=>{if(shownWeek.current===shown)setFailure(reason.message);}),[take,week,unit,shown]);
 useEffect(()=>{void load();},[load,rows]);
 useEffect(()=>{if(!running)return;const timer=window.setInterval(()=>void load(),2000);return()=>window.clearInterval(timer);},[running,load]);
 // 到点后自己刷新，看得到开始写；还没开始时隔一会儿再看。
 const schedule=state?.schedule,nextAt=schedule?.next_at??null;
 useEffect(()=>{if(!nextAt||running)return;const timer=window.setTimeout(()=>void load(),Math.max(15000,Date.parse(nextAt)-Date.now()+5000));return()=>window.clearTimeout(timer);},[state,nextAt,running,load]);
 const go=(target:string,where=at)=>{setWeek(target);setUnit(where);setState(null);setFailure('');mine.current=null;close();setPicked('');setWholeTrouble('');};
 const close=()=>{setMode(null);setTrouble('');setDraft('');};
 /** 成功返回空字符串，失败返回原因；版本不对时先读最新的，自己的文字留在输入框里。 */
 const send=async(request:Promise<WorkManagementReportState>)=>{
  const from=shown;setSending(true);
  try {take(from,await request);return '';}
  catch(reason) {if((reason as {status?:number}).status===409)await load();return (reason as Error).message;}
  finally {setSending(false);}
 };
 const edit=(id:string,body:{text?:string;reason?:string;deleted?:boolean;undo?:boolean},revision=report!.revision)=>send(editWorkManagementSentence(week,at,id,{...body,revision}));
 const undo=(id:string,body:{deleted?:boolean;undo?:boolean})=>({label:'撤销',onClick:()=>{const now=latest.current;if(now)void edit(id,body,now).then(message=>message&&toast('没有撤销：'+message,{tone:'error'}));}});
 const latest=useRef(0);useLayoutEffect(()=>{latest.current=report?.revision??0;},[report]);
 const write=async(ask='',sentence:string|null=null,replace=false)=>{
  const message=await send(writeWorkManagementReport(week,at,{revision:report?.revision??0,ask,sentence,replace}));
  // 接受之后再记；提前记会在发送中的那次重绘里被当成已经写完。
  if(!message&&shownWeek.current===shown)mine.current={kind:sentence?'sentence':ask?'revise':'write',sentence};
  return message;
 };
 const stop=()=>{mine.current=null;void send(stopWorkManagementReport(week,at)).then(message=>message&&toast(message,{tone:'error'}));};
 // 写完后的提示要用最新的句子和函数，所以存在 ref 里，只在周报有变化时执行。
 const finish=useRef(()=>{});
 useLayoutEffect(()=>{finish.current=()=>{
  const own=mine.current;
  if(!own||running||!report)return;
  mine.current=null;
  if(job?.state==='failed') {
   if(own.sentence)setTrouble(job.error);else if(own.kind==='revise')setWholeTrouble(job.error);
  } else if(own.sentence) {
   const id=own.sentence;close();
   if(sentences.find(item=>item.id===id)?.undoable)toast('这一句改好了。',{action:undo(id,{undo:true})});else toast('这一句没有变化。');
  } else {
   const kept=own.kind==='revise'?sentences.filter(item=>item.source==='human').length:0;
   toast(own.kind==='revise'?'整份改好了。'+(kept?'人改过的 '+kept+' 句没动。':''):'周报写好了。');
  }
 };});
 useEffect(()=>finish.current(),[report]);

 const startEdit=(item:WorkManagementSentence)=>{setPicked(item.id);if(!editable||whole||running&&job?.sentence===item.id)return;leaving.current=false;setMode('text');setDraft(item.text+item.reason);setTrouble('');};
 const saveText=async(item:WorkManagementSentence)=>{
  if(leaving.current)return;
  const text=draft.trim();
  if(!text||text===item.text+item.reason){close();return;}
  const message=await edit(item.id,{text});
  if(message)setTrouble(message);else close();
 };
 const saveReason=async(item:WorkManagementSentence)=>{
  if(!draft.trim())return;
  const message=await edit(item.id,{reason:draft.trim()});
  if(message)setTrouble(message);else close();
 };
 const remove=async(item:WorkManagementSentence)=>{close();const message=await edit(item.id,{deleted:true});if(message)toast('没有删除：'+message,{tone:'error'});else toast('已删除这一句。',{action:undo(item.id,{deleted:false})});};
 const unitName=state?.units.find(item=>item.id===at)?.name??'',parts=state?.parts??[];
 const copy=async()=>{
  const plain=(name:string,list:WorkManagementSentence[])=>[name+'周报 '+weekName(week),...SECTIONS.map(([key,title])=>[title,...list.filter(item=>item.section===key).map(item=>(item.label?item.label+'：':'')+item.text+item.reason)]).map(block=>block.length>1?block.join('\n'):block[0]+'\n这周没有')].join('\n\n');
  const text=[plain(unitName,sentences),...parts.flatMap(part=>part.report?.generated_at?[plain(part.name,part.report.sentences)]:[])].join('\n\n');
  try {await copyText(text);toast('已复制');} catch {toast('没有复制成功，请再试一次。',{tone:'error'});}
 };
 const missing=sentences.filter(item=>item.missing);
 const finalize=async(value:boolean)=>{setConfirm(null);const message=await send(finalizeWorkManagementReport(week,at,{revision:report!.revision,final:value}));if(message)toast('没有保存：'+message,{tone:'error'});else toast(value?'周报已定稿。':'可以继续编辑了。');close();};
 const rewrite=()=>{if(sentences.some(item=>item.source==='human'))setConfirm('rewrite');else void write().then(message=>message&&toast(message,{tone:'error'}));};
 const goMissing=()=>{setConfirm(null);const item=missing[0];setPicked(item.id);setMode('reason');setDraft('');setTrouble('');};

 const byId=useMemo(()=>new Map(rows.map(task=>[task.id,task])),[rows]);
 // 部门的页面把下面小组的任务也算上。
 const inside=useMemo(()=>{const family=new Set([at,...(state?.below??[])]);return rows.filter(task=>task.departmentId&&family.has(task.departmentId));},[rows,at,state]);
 const due=useMemo(()=>inside.filter(task=>task.due&&inWeek(task.due,week)).sort((a,b)=>a.due.localeCompare(b.due)||Number(isDone(a))-Number(isDone(b))||a.title.localeCompare(b.title,'zh-CN')),[inside,week]);
 const doneCount=due.filter(isDone).length,days=[...new Set(due.map(task=>task.due))];
 const material=state?.material;
 const activeId=mode?picked:hovered||picked,active=sentences.find(item=>item.id===activeId);
 const extra=active?active.basis.filter(item=>!due.some(task=>task.id===item.id)):[];
 const linked=new Set(active?.tasks);
 const measure=useCallback(()=>{
  const box=root.current,row=box?.querySelector('[data-sentence="'+CSS.escape(activeId||'-')+'"]'),list=box?.querySelector('.wmr-tasks');
  if(!box||!row||!list||narrow){setLines(old=>old.length?[]:old);return;}
  const base=box.getBoundingClientRect(),from=row.getBoundingClientRect(),view=list.getBoundingClientRect();
  setLines([...list.querySelectorAll<HTMLElement>('.is-linked')].flatMap(item=>{const to=item.getBoundingClientRect(),middle=to.top+to.height/2;
   return middle<view.top||middle>view.bottom?[]:[{id:item.dataset.task!,x1:from.right-base.left,y1:from.top+from.height/2-base.top,x2:to.left-base.left,y2:middle-base.top}];}));
 },[activeId,narrow]);
 useLayoutEffect(()=>{measure();},[measure,state,mode,draft,rows,trouble,more]);
 useEffect(()=>{
  const box=root.current!,observer=new ResizeObserver(()=>{setNarrow(box.clientWidth<960);measure();});observer.observe(box);
  document.addEventListener('scroll',measure,true);return()=>{observer.disconnect();document.removeEventListener('scroll',measure,true);};
 },[measure]);

 const avatar=(task:Work)=>!ownedByMe(task,currentName,currentUser)&&<OwnerAvatar work={task} currentName={currentName} currentUser={currentUser}/>;
 const taskRow=(task:Work)=><button type="button" key={task.id} data-task={task.id} className={'wmr-task'+(linked.has(task.id)?' is-linked':'')} onClick={()=>onOpenTask(task)}>
  <i className={isDone(task)?'is-done':task.due&&task.due<=addDays(week,6)?'is-late':undefined} aria-hidden="true"/><span className="wmr-task-name" title={task.title}>{task.title}</span>{!isDone(task)&&<small className={!task.followUp&&!(task.due&&task.due<=addDays(week,6))?'is-later':undefined} title={task.followUp||task.stage}>{task.followUp||task.stage}</small>}{avatar(task)}</button>;
 const row=(item:WorkManagementSentence)=>{
  const here=picked===item.id,busy=running&&job?.sentence===item.id,editing=here&&mode==='text',asking=here&&mode==='ai'||busy;
  const tools=editable&&!whole&&!busy&&!(here&&(mode==='ai'||mode==='reason'))&&<div className="wmr-tools" role="group" aria-label={'「'+item.label+'」的操作'} onMouseDown={event=>event.preventDefault()}>
   <button type="button" disabled={running} onClick={()=>{leaving.current=true;setPicked(item.id);setMode('ai');setDraft('');setTrouble('');}}><span className="workbench-ai-orb" aria-hidden="true"/>AI 修改</button>
   <button type="button" onClick={()=>{leaving.current=true;void remove(item);}}><Trash2 size={16} strokeWidth={1.75}/>删除</button>
   {narrow&&<WorkbenchOptionMenu label="用到的任务" value="" display={'用到 '+item.tasks.length+' 件任务'} options={item.basis.map(task=>({value:task.id,label:task.title}))} onSelect={id=>{const task=byId.get(id);if(task)onOpenTask(task);else toast(item.basis.find(old=>old.id===id)?.gone?'这件任务已经删除。':'这件任务不在你能看到的范围里。');}}/>}</div>;
  return <div key={item.id} data-sentence={item.id} className={'wmr-row'+(item.id===activeId?' is-active':'')+(busy?' is-busy':'')} onMouseEnter={()=>setHovered(item.id)} onMouseLeave={()=>setHovered('')}
   onFocus={()=>{if(!mode){setPicked(item.id);setHovered('');}}}>
   <strong>{item.label}</strong>
   <div className="wmr-body">
    {editing?<GrowingText value={draft} label={'修改「'+item.label+'」'} disabled={sending} onChange={setDraft} onBlur={()=>void saveText(item)}
      onKeyDown={event=>{if(event.nativeEvent.isComposing)return;if(event.key==='Escape'){event.stopPropagation();leaving.current=true;close();}else if(event.key==='Enter'){event.preventDefault();event.currentTarget.blur();}}}/>
     :<p>{editable&&!whole?<span role="button" tabIndex={0} aria-label={'修改：'+item.text+item.reason} aria-disabled={busy} onClick={()=>startEdit(item)} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();startEdit(item);}}}>{item.text}{item.reason}</span>
       :<span tabIndex={0} onClick={()=>setPicked(item.id)}>{item.text}{item.reason}</span>}
      {item.missing&&editable&&!whole&&!(here&&mode==='reason')&&<button type="button" className="wmr-reason" onClick={()=>{setPicked(item.id);setMode('reason');setDraft('');setTrouble('');}}><Pencil size={14} strokeWidth={1.75}/>补一句原因</button>}</p>}
    {here&&mode==='reason'&&<div className="wmr-reason-line"><input autoFocus aria-label={'「'+item.label+'」没完成的原因'} placeholder="写一句原因，回车保存" maxLength={300} value={draft} disabled={sending} onChange={event=>setDraft(event.target.value)}
      onKeyDown={event=>{if(event.nativeEvent.isComposing)return;if(event.key==='Enter'){event.preventDefault();void saveReason(item);}else if(event.key==='Escape'){event.stopPropagation();close();}}}/>
      <button type="button" className="secondary-button" disabled={sending||!draft.trim()} onClick={()=>void saveReason(item)}>保存</button></div>}
    {asking&&<AskLine label={'让 AI 修改「'+item.label+'」'} placeholder="想怎么改这一句，比如写短一点" autoFocus running={busy} disabled={sending||running} onStop={stop} onCancel={close} onSend={async text=>{setTrouble('');const message=await write(text,item.id);if(message)setTrouble(message);return !message;}}/>}
    {here&&trouble&&<p className="wmr-trouble" role="alert">{trouble}{mode==='text'&&<> <button type="button" onClick={()=>void saveText(item)}>保存我的</button> <button type="button" onClick={close}>不保存</button></>}</p>}
   </div>{tools}
  </div>;
 };
 let body:ReactNode;
 if(!state||!loaded)body=failure||error?<PageState error className="wm-state" onRetry={()=>{onRetry();void load();}}><p>{failure||error}</p></PageState>:<WorkbenchLoading local skeleton="text" title="正在读取周报"/>;
 else if(!at)body=<EmptyState icon={FileText} title="你还没有所属部门，暂时没有每周总结"/>;
 else if(!written)body=running?<div className="wmr-writing"><Writing since={job!.started_at} text="正在写周报"/><p>可以先离开，写好后回来看。</p>{canEdit&&<button type="button" className="secondary-button" onClick={stop}>停止</button>}</div>
  :job?.state==='failed'?<PageState error className="wm-state" onRetry={canEdit?()=>void write().then(message=>message&&toast(message,{tone:'error'})):undefined}><p>周报没写成：{job.error}</p></PageState>
  :!material?<ReportEmpty title={unitName+'周报'} say={(week===thisWeek?'本周':'这一周')+(parts.length?'没有自己的任务':'还没有任务')} sections={parts.length?[]:SECTIONS.map(item=>item[1])}>{!parts.length&&<button type="button" className="secondary-button" onClick={onArrange}>去工作安排</button>}</ReportEmpty>
  :<ReportEmpty title={unitName+'周报'} say={week===thisWeek?'本周的周报还没写':'这一周的周报还没写'} sections={SECTIONS.map(item=>item[1])}>{canEdit&&<button type="button" className="secondary-button" disabled={sending} onClick={()=>void write().then(message=>message&&toast(message,{tone:'error'}))}><span className="workbench-ai-orb" aria-hidden="true"/>让 AI 写{week===thisWeek?'本周':'这周'}周报</button>}{nextAt&&week===thisWeek&&beijingDay(nextAt)<=addDays(week,6)&&<p className="wmr-next">{nextTime(nextAt)} 自动写{canEdit&&'，也可以现在写'}</p>}</ReportEmpty>;
 else body=<div className={'wmr-paper'+(whole?' is-writing':'')}>
   <h2>{unitName}周报</h2>
   <p className="wmr-sub">{final?report!.finalized_name+' 定稿，'+moment(report!.finalized_at!):'AI 按本周的任务写好，'+moment(report!.generated_at!)}{!final&&!whole&&week===thisWeek&&nextAt&&' · 下次 '+nextTime(nextAt)+' 自动写'}
    {!final&&report!.changed>0&&!whole&&<> · 之后有 {report!.changed} 件任务变了{canEdit&&<button type="button" disabled={running||sending} onClick={rewrite}>按最新任务重写</button>}</>}</p>
   {job?.state==='failed'&&job.kind==='write'&&<PageState error className="wmr-stale" onRetry={canEdit?rewrite:undefined}><span>没有重写成：{job.error}</span></PageState>}
   {SECTIONS.map(([key,title])=>{const own=sentences.filter(item=>item.section===key);return <section key={key} aria-label={title}><h3>{title}</h3>{own.length?own.map(row):<p className="wmr-none">这周没有</p>}</section>;})}
   {editable&&<div className="wmr-whole">{whole&&<Writing since={job!.started_at} text={job!.kind==='write'?'正在按最新任务重写':'正在改整份'}/>}
     <AskLine label="让 AI 改整份周报" placeholder="让 AI 改整份，比如写短一点" running={whole} disabled={sending||running} onStop={stop} onSend={async text=>{setWholeTrouble('');close();const message=await write(text);if(message)setWholeTrouble(message);return !message;}}/>
     {wholeTrouble&&<p className="wmr-trouble" role="alert">{wholeTrouble}</p>}</div>}
  </div>;
 // 下属小组的内容直接带出来，只读；小组改了这里跟着变。
 const partList=state&&loaded&&parts.length>0&&<div className="wmr-parts"><p className="wmr-sub">下属部门和小组，内容自动带过来</p>{parts.map(part=>{const own=part.report?.generated_at?part.report.sentences:[];return <section key={part.id} aria-label={part.name+'周报'}>
  <header><h3>{part.name}</h3>{part.report?.generated_at&&<span className="wmr-pill">{part.report.status==='final'?'已定稿':'草稿'}</span>}<button type="button" onClick={()=>go(week,part.id)}>打开<ChevronRight size={14} strokeWidth={1.75}/></button></header>
  {own.length?SECTIONS.map(([key,title])=>{const list=own.filter(item=>item.section===key);return list.length>0&&<div key={key}><h4>{title}</h4>{list.map(item=><p key={item.id}><strong>{item.label}</strong><span>{item.text}{item.reason}</span></p>)}</div>;}):<p className="wmr-none">这周还没写</p>}
 </section>;})}</div>;
 const past=(state?.written??[]).filter(item=>item!==thisWeek);
 return <div ref={root} className={'wmr'+(narrow?' is-narrow':'')}>
  {actionSlot&&written&&createPortal(<div className="wmr-actions"><button type="button" className="secondary-button" onClick={()=>void copy()}><Copy size={16} strokeWidth={1.75}/>复制</button>
   {canEdit&&(final?<button type="button" className="secondary-button" disabled={sending} onClick={()=>void finalize(false)}>重新编辑</button>:<button type="button" className="primary-button" disabled={sending||running} onClick={()=>missing.length?setConfirm('final'):void finalize(true)}>定稿</button>)}</div>,actionSlot)}
  <DashboardPanel className="wmr-panel wmr-report" aria-label="周报">
   <header><button type="button" className="icon-button" aria-label="上一周" onClick={()=>go(addDays(week,-7))}><ChevronLeft size={16} strokeWidth={1.75}/></button><strong>{weekName(week)}</strong>
    <button type="button" className="icon-button" aria-label="下一周" disabled={week>=thisWeek} onClick={()=>go(addDays(week,7))}><ChevronRight size={16} strokeWidth={1.75}/></button>{state&&state.units.length>1&&<WorkbenchOptionMenu side="right" className="wmr-unit" label="部门或小组" value={at} display={unitName} options={state.units.map(item=>({value:item.id,label:'\u3000'.repeat(item.depth)+item.name}))} onSelect={id=>go(week,id)}/>}<span className="wmr-head-end">{schedule&&(canEdit?<Timer unit={at} schedule={schedule} onSaved={next=>setState(old=>old&&{...old,schedule:next})}/>:schedule.enabled&&<span className="wmr-timer-text"><Clock size={16} strokeWidth={1.75} aria-hidden="true"/>每{weekday(schedule.weekday-1)} {schedule.time}</span>)}{written&&<span className="wmr-pill">{final?'已定稿':'草稿'}</span>}</span></header>
   {state&&failure&&<PageState error className="wmr-stale" onRetry={()=>void load()}><span>没有刷新成功，下面是上次读到的内容。</span></PageState>}
   {body}{partList}
  </DashboardPanel>
  <div className="wmr-side">
   <DashboardPanel className="wmr-panel wmr-due" aria-labelledby="wmr-due">
    <h2 id="wmr-due">{(state?.mine?'我':'')+(week===thisWeek?'本周到期':'这一周到期')}</h2>
    {!loaded?error?<PageState error onRetry={onRetry}><span>{error}</span></PageState>:<WorkbenchLoading local compact title="正在读取任务"/>
     :<>{due.length>0&&<><p className="wmr-big"><strong>{doneCount}</strong> / {due.length} 件完成</p>
      <div className={'wmr-cells'+(due.length>12?' is-bar':'')} style={{'--wmr-done':doneCount/due.length*100+'%'} as CSSProperties} aria-hidden="true">{due.length>12?<i/>:due.map((task,index)=><i key={task.id} className={index<doneCount?'is-done':'is-late'}/>)}</div></>}
      {due.length||extra.length?<div className="wmr-tasks">
       {extra.length>0&&<section><h3>这一句还用到</h3>{extra.map(item=>{const task=byId.get(item.id);return task?taskRow(task):<div key={item.id} data-task={item.id} className={'wmr-task is-linked'+(item.gone?' is-gone':'')}><i className={item.stage==='已完成'?'is-done':undefined} aria-hidden="true"/><span className="wmr-task-name" title={item.title}>{item.title}</span><small>{item.gone?'已删除':item.stage}</small></div>;})}</section>}
       {days.map(date=><section key={date}><h3><b>{weekday(weekdayOf(date))}</b> {shortDate(date)}</h3>{due.filter(task=>task.due===date).map(taskRow)}</section>)}
      </div>:<><p className="wme-say">{(week===thisWeek?'本':'这一')+'周没有到期的任务'}</p><EmptyRows widths={[52,42]}/></>}</>}
   </DashboardPanel>
   <DashboardPanel className="wmr-panel wmr-past" aria-labelledby="wmr-past">
    <h2 id="wmr-past">往期周报</h2>
    {week!==thisWeek&&<button type="button" onClick={()=>go(thisWeek)}><strong>回到本周</strong><ChevronRight size={16} strokeWidth={1.75}/></button>}
    {past.slice(0,more?undefined:2).map(item=><button type="button" key={item} aria-current={item===week||undefined} onClick={()=>go(item)}><strong>{weekName(item)}</strong>{state?.complete&&<small>完成 {inside.filter(task=>isDone(task)&&task.completedAt&&inWeek(beijingDay(task.completedAt),item)).length} 件</small>}<ChevronRight size={16} strokeWidth={1.75}/></button>)}
    {!past.length&&<p className="wmr-none">还没有往期周报</p>}
    {past.length>2&&!more&&<button type="button" className="wmr-more" onClick={()=>setMore(true)}>查看更多</button>}
   </DashboardPanel>
  </div>
  {lines.length>0&&<svg className="wmr-lines" aria-hidden="true">{lines.map(({id,x1,y1,x2,y2})=><g key={id}><path d={'M'+x1+' '+y1+'C'+(x1+x2)/2+' '+y1+' '+(x1+x2)/2+' '+y2+' '+x2+' '+y2}/><circle cx={x1} cy={y1} r="3.5"/><circle cx={x2} cy={y2} r="3.5"/></g>)}</svg>}
  {confirm==='final'&&<DiscardChangesDialog title={'还有 '+missing.length+' 处原因没补'} description="定稿后内容只读，需要时可以重新编辑。" cancelLabel="去补" confirmLabel="仍然定稿" intent="primary" onCancel={goMissing} onDiscard={()=>void finalize(true)}/>}
  {confirm==='rewrite'&&<DiscardChangesDialog title="按最新任务重写？" description={'有 '+sentences.filter(item=>item.source==='human').length+' 句是人改过的，重写后会换成 AI 新写的内容。'} cancelLabel="取消" confirmLabel="重写" onCancel={()=>setConfirm(null)} onDiscard={()=>{setConfirm(null);void write('',null,true).then(message=>message&&toast(message,{tone:'error'}));}}/>}
 </div>;
}
const DAYS=Array.from({length:7},(_,index)=>({value:String(index+1),label:weekday(index)}));
const TIMES=Array.from({length:48},(_,index)=>{const time=String(index>>1).padStart(2,'0')+(index%2?':30':':00');return {value:time,label:time};});
/** 定时写周报：改了就存，没有另外的保存按钮。 */
function Timer({unit,schedule,onSaved}:{unit:string;schedule:WorkManagementSchedule;onSaved:(next:WorkManagementSchedule)=>void}) {
 const [open,setOpen]=useState(false),[saving,setSaving]=useState(false),box=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(!open)return;const down=(event:PointerEvent)=>{if(!box.current?.contains(event.target as Node))setOpen(false);};
  // 保存时开关会暂时停用、丢掉焦点，所以 Esc 在整页上听；下拉开着时先让下拉自己关。
  const key=(event:globalThis.KeyboardEvent)=>{if(event.key==='Escape'&&!event.defaultPrevented&&!box.current?.querySelector('details[open]')){setOpen(false);box.current?.querySelector('button')?.focus();}};
  document.addEventListener('pointerdown',down);document.addEventListener('keydown',key);return()=>{document.removeEventListener('pointerdown',down);document.removeEventListener('keydown',key);};},[open]);
 // 跟着上级部门的定时时，自己的开关是关的；打开就按自己的。
 const {weekday:day,time,source}=schedule,enabled=schedule.enabled&&!source;
 const save=async(change:{enabled?:boolean;weekday?:number;time?:string})=>{setSaving(true);try {onSaved(await saveWorkManagementSchedule(unit,{enabled,weekday:day,time,...change}));} catch(reason) {toast('没有保存：'+(reason as Error).message,{tone:'error'});} finally {setSaving(false);}};
 // 时间有 48 个，打开时滚到选中的那个。
 const reveal=()=>window.setTimeout(()=>box.current?.querySelector('.wmr-timer-time [aria-pressed="true"]')?.scrollIntoView({block:'center'}),60);
 return <div ref={box} className="wmr-timer">
  <button type="button" className="wmr-timer-text" aria-haspopup="dialog" aria-expanded={open} aria-label={schedule.enabled?'定时：每'+weekday(day-1)+' '+time:'定时'} onClick={()=>setOpen(!open)}><Clock size={16} strokeWidth={1.75} aria-hidden="true"/>{schedule.enabled?'每'+weekday(day-1)+' '+time:'定时'}</button>
  {open&&<div role="dialog" aria-label="定时写周报" className="wmr-timer-panel">
   <div><strong>每周自动写</strong><Switch aria-label="每周自动写" aria-checked={enabled} busy={saving} onClick={()=>void save({enabled:!enabled})}/></div>
   <div><WorkbenchOptionMenu side="right" label="星期几写" value={String(day)} options={DAYS} disabled={saving} onSelect={value=>void save({weekday:Number(value)})}/>
    <WorkbenchOptionMenu side="right" className="wmr-timer-time" label="几点写" value={TIMES.some(item=>item.value===time)?time:''} display={time} options={TIMES} disabled={saving} onOpen={reveal} onSelect={value=>void save({time:value})}/></div>
   {source&&<p>现在跟着{source}的定时，打开后按这里的</p>}
   <p>这周有人改过或已定稿，就不再重写</p></div>}
 </div>;
}
function Writing({since,text}:{since:string;text:string}) {
 const [now,setNow]=useState(()=>Date.now());
 useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),1000);return()=>window.clearInterval(timer);},[]);
 const seconds=Math.max(0,Math.round((now-Date.parse(since))/1000));
 return <p className="wmr-dot" role="status"><i aria-hidden="true"/>{text}<span aria-hidden="true">{seconds<60?seconds+' 秒':Math.floor(seconds/60)+' 分 '+seconds%60+' 秒'}</span></p>;
}
function AskLine({label,placeholder,running,disabled,autoFocus=false,onSend,onStop,onCancel}:{label:string;placeholder:string;running:boolean;disabled:boolean;autoFocus?:boolean;onSend:(text:string)=>Promise<boolean>;onStop:()=>void;onCancel?:()=>void}) {
 const [text,setText]=useState('');
 const submit=()=>{if(text.trim()&&!disabled&&!running)void onSend(text.trim()).then(done=>{if(done&&!onCancel)setText('');});};
 return <div className={'wmr-ask'+(running?' is-busy':'')}><span className="workbench-ai-orb" aria-hidden="true"/>
  <input autoFocus={autoFocus} aria-label={label} placeholder={placeholder} maxLength={1000} value={text} readOnly={running} onChange={event=>setText(event.target.value)}
   onKeyDown={event=>{if(event.nativeEvent.isComposing)return;if(event.key==='Enter'){event.preventDefault();submit();}else if(event.key==='Escape'&&onCancel&&!running){event.stopPropagation();onCancel();}}}/>
  {running?<button type="button" aria-label="停止" onClick={onStop}><Square size={14} fill="currentColor"/></button>:<button type="button" aria-label="发送" disabled={disabled||!text.trim()} onClick={submit}><ArrowUp size={16} strokeWidth={2}/></button>}</div>;
}
/** 高度跟着文字走，光标落在末尾。 */
function GrowingText({value,label,disabled,onChange,onBlur,onKeyDown}:{value:string;label:string;disabled:boolean;onChange:(value:string)=>void;onBlur:()=>void;onKeyDown:(event:KeyboardEvent<HTMLTextAreaElement>)=>void}) {
 const ref=useRef<HTMLTextAreaElement>(null);
 useLayoutEffect(()=>{const area=ref.current!;area.style.height='0px';area.style.height=area.scrollHeight+'px';},[value]);
 useEffect(()=>{const area=ref.current!;area.focus();area.setSelectionRange(area.value.length,area.value.length);},[]);
 return <textarea ref={ref} rows={1} aria-label={label} maxLength={1000} value={value} readOnly={disabled} onChange={event=>onChange(event.target.value)} onBlur={onBlur} onKeyDown={onKeyDown}/>;
}
