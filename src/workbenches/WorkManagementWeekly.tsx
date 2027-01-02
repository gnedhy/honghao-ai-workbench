// 「待办」的周报：左边是 AI 按任务写的周报，点一句就能改、让 AI 改；右边是进展、这一周到期的和往期。
import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {ChevronLeft,ChevronRight,Check,Copy,MoreDots,Pencil,X} from '../icons';
import {editWorkManagementSentence,fetchWorkManagementReport,finalizeWorkManagementReport,saveWorkManagementSchedule,stopWorkManagementReport,writeWorkManagementReport,type WorkManagementReport,type WorkManagementReportState,type WorkManagementSchedule,type WorkManagementSentence} from '../api';
import {DiscardChangesDialog} from '../components/Interaction';
import {PillMenu} from '../components/MoreMenu';
import {PopPanel} from '../components/PopPanel';
import {useSheetMode} from '../components/sheet';
import {toast} from '../components/Toaster';
import {WorkbenchLoading} from '../components/WorkbenchLayout';
import {copyText} from '../copyText';
import type {CurrentUser} from '../types';
import {ProgressCurve} from './ProgressCurve';
import {setReportTalk} from './reportTalk';
import {addDays,beijingDay,daysBetween,isTaskOverdue,mondayOf,teamTrend,weekdayOf,type Project} from './workManagementProgress';
import {refresh} from '../components/settle';
import {isWho,type Who} from './WorkManagementTools';
import {ownedByMe,shortDay,StageMark,type Work} from './workManagementShared';

const SECTIONS=[['progress','本周进展'],['issues','遇到的问题'],['plan','下周规划']] as const;
const weekName=(week:string)=>shortDay(week)+' 至 '+shortDay(addDays(week,4));
const weekday=(index:number)=>'周'+'一二三四五六日'[index];
const clock=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hour12:false});
const moment=(time:string)=>(beijingDay(time)===beijingDay(new Date())?'今天':(daysBetween(beijingDay(time),beijingDay(new Date()))<7?weekday(weekdayOf(beijingDay(time))):shortDay(beijingDay(time))))+' '+clock.format(new Date(time));
/** 下次自动写的时间：当天写「今天 17:00」，本周写「周五 17:00」，再往后带上日期。 */
const nextTime=(time:string)=>{const date=beijingDay(time),today=beijingDay(new Date()),at=clock.format(new Date(time));return date===today?'今天 '+at:(date>addDays(mondayOf(today),6)?shortDay(date)+' ':'')+weekday(weekdayOf(date))+' '+at;};
const isDone=(task:Work)=>task.stage==='已完成';
const inWeek=(date:string,week:string)=>date>=week&&date<=addDays(week,6);
type Props={rows:Work[];projects:Project[];who:Who;currentName:string;currentUser:CurrentUser;loaded:boolean;error:string;onRetry:()=>void;onOpenTask:(task:Work)=>void;onArrange:()=>void};

export function WorkManagementWeekly({rows,projects,who,currentName,currentUser,loaded,error,onRetry,onOpenTask,onArrange}:Props) {
 const today=beijingDay(new Date()),thisWeek=mondayOf(today),phone=useSheetMode();
 // 周一打开先看上周那份，看一眼再定稿
 const [week,setWeek]=useState(weekdayOf(today)?thisWeek:addDays(thisWeek,-7)),[state,setState]=useState<WorkManagementReportState|null>(null),[failure,setFailure]=useState(''),[sending,setSending]=useState(false);
 const [picked,setPicked]=useState(''),[mode,setMode]=useState<'reason'|null>(null),[focus,setFocus]=useState(0),[trouble,setTrouble]=useState('');
 const [confirm,setConfirm]=useState<{kind:'final'|'rewrite';at:Element}|null>(null),[more,setMore]=useState(false),[opened,setOpened]=useState(''),[menu,setMenu]=useState<Element|null>(null),[folded,setFolded]=useState(true),[before,setBefore]=useState<WorkManagementReport|null>(null);
 const root=useRef<HTMLDivElement>(null),[line,setLine]=useState<number[]|null>(null);
 const home=useRef<WorkManagementReportState['units']>([]);if(state?.units.length)home.current=state.units;
 // 看某个部门就看那个部门的；看某个人，看他部门的，和他无关的变淡
 const unitOf=(name:string)=>home.current.find(item=>item.name===name)?.id??'';
 const unit=who.kind==='all'?'':who.kind==='department'?unitOf(who.name):unitOf(rows.find(task=>isWho(task,who,currentUser))?.department??'');
 // mine：这次是我让 AI 写的，写完才提示。
 // 正在看哪一周、哪个部门；空的部门由后台给出自己那一份。
 const shown=week+'|'+unit,shownWeek=useRef(shown),mine=useRef<{kind:string;sentence:string|null}|null>(null);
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
 const close=useCallback(()=>{setPicked('');setMode(null);setTrouble('');},[]);
 const turned=useRef(false);
 useLayoutEffect(()=>{if(state&&turned.current){turned.current=false;refresh(document.querySelector('.wm.is-weekly'));}},[state]);
 const go=(target:string)=>{turned.current=true;setWeek(target);setState(null);setFailure('');mine.current=null;close();setFolded(true);};
 useEffect(()=>{setState(old=>old&&unit&&old.department!==unit?null:old);mine.current=null;close();setFolded(true);setOpened('');},[unit,close]);
 // 这一周还没写，下面带着上一周那份
 const blank=Boolean(state&&!written);
 useEffect(()=>{setBefore(null);if(!blank)return;let live=true;void fetchWorkManagementReport(addDays(week,-7),unit).then(next=>{if(live&&next.report?.generated_at)setBefore(next.report);}).catch(()=>{});return()=>{live=false;};},[blank,week,unit]);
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
   if(own.kind!=='write')setTrouble(job.error);
  } else if(own.sentence) {
   const id=own.sentence;close();
   if(sentences.find(item=>item.id===id)?.undoable)toast('这一句改好了',{action:undo(id,{undo:true})});else toast('这一句没有变化');
  } else {
   const kept=own.kind==='revise'?sentences.filter(item=>item.source==='human').length:0;
   toast(own.kind==='revise'?'周报改好了'+(kept?'，人改过的 '+kept+' 句没动':''):'周报写好了，看一眼再定稿');
  }
 };});
 useEffect(()=>finish.current(),[report]);

 const saveText=async(item:WorkManagementSentence,node:HTMLElement)=>{
  const text=(node.textContent??'').trim();
  if(!text||text===item.text+item.reason){node.textContent=item.text+item.reason;return;}
  const message=await edit(item.id,{text});
  if(message){node.textContent=item.text+item.reason;const why=message.includes('其他人更新')?'别人刚改过这份周报，已经换成最新的。':message+' ';
   const copied=await copyText(text).then(()=>true,()=>false);toast('没有保存：'+why+(copied?'你写的已经复制好，可以再贴上':'你写的是：'+text),{tone:'error',duration:copied?6000:20000});}
 };
 const say=async(text:string)=>{
  if(running){toast('还在改，等它改完再说',{tone:'info'});return false;}
  setTrouble('');
  if(!written){const message=await write(text);if(message)toast(message,{tone:'error'});return !message;}
  const item=sentences.find(row=>row.id===picked);
  const message=item&&mode==='reason'?await edit(item.id,{reason:/[。！？.!?]$/.test(text)?text:text+'。'}):await write(text,item?.id??null);
  if(message)setTrouble(message);else if(item&&mode==='reason')close();
  return !message;
 };
 const remove=async(item:WorkManagementSentence)=>{close();const message=await edit(item.id,{deleted:true});if(message)toast('没有删除：'+message,{tone:'error'});else toast('删掉了一句',{action:undo(item.id,{deleted:false})});};
 const unitName=state?.units.find(item=>item.id===at)?.name??'',parts=state?.parts??[];
 const copy=async()=>{
  const plain=(name:string,list:WorkManagementSentence[],of=week)=>[name+'周报 '+weekName(of),...SECTIONS.map(([key,title])=>[title,...list.filter(item=>item.section===key).map(item=>(item.label?item.label+'：':'')+item.text+item.reason)]).map(block=>block.length>1?block.join('\n'):block[0]+'\n这周没有')].join('\n\n');
  const text=[plain(unitName,written?sentences:before?.sentences??[],written?week:addDays(week,-7)),...parts.flatMap(part=>part.report?.generated_at?[plain(part.name,part.report.sentences)]:[])].join('\n\n');
  try {await copyText(text);toast('已复制');} catch {toast('没复制成，再试一次',{tone:'error'});}
 };
 const missing=sentences.filter(item=>item.missing);
 const finalize=async(value:boolean)=>{setConfirm(null);const message=await send(finalizeWorkManagementReport(week,at,{revision:report!.revision,final:value}));if(message)toast('没有保存：'+message,{tone:'error'});else toast(value?'已定稿':'可以接着改了');close();};
 const rewrite=(at:Element)=>{if(sentences.some(item=>item.source==='human'))setConfirm({kind:'rewrite',at});else void write().then(message=>message&&toast(message,{tone:'error'}));};
 const askReason=(id:string)=>{setConfirm(null);setPicked(id);setMode('reason');setTrouble('');setFocus(count=>count+1);};


 const byId=useMemo(()=>new Map(rows.map(task=>[task.id,task])),[rows]);
 // 部门的页面把下面小组的任务也算上；只看一个人时，右边只留他的
 const me=who.kind==='person'?who:state?.mine?{kind:'person' as const,id:currentUser.id,name:currentName}:null,mineOnly=(task:Work)=>!me||isWho(task,me,currentUser);
 const inside=useMemo(()=>{const family=new Set([at,...(state?.below??[])]);return rows.filter(task=>task.departmentId&&family.has(task.departmentId));},[rows,at,state]);
 const own=inside.filter(mineOnly),due=own.filter(task=>task.due&&inWeek(task.due,week)).sort((a,b)=>a.due.localeCompare(b.due)||Number(isDone(a))-Number(isDone(b))||a.title.localeCompare(b.title,'zh-CN'));
 const done=due.filter(isDone),big=due.length>7,trend=teamTrend(own,projects,today);
 const active=sentences.find(item=>item.id===picked),linked=new Set(active?.tasks),extra=active?active.basis.filter(item=>!due.some(task=>task.id===item.id)):[],listed=big&&folded&&!done.some(task=>linked.has(task.id))?due.filter(task=>!isDone(task)):due;

 // 底部输入框：选中一句就改这一句，没选就改整份
 const busyLine=running&&job?.sentence?sentences.find(item=>item.id===job.sentence):undefined,line0=busyLine??(editable?active:undefined);
 const doing=useRef({say,stop,close});doing.current={say,stop,close};
 useEffect(()=>{
  if(!state||!at)return;
  const able=canEdit&&!final&&(written||state.material);
  setReportTalk({hint:!able||whole?'问问这份周报':!written?'让 AI 现在写，或问一句':mode==='reason'?'因为什么，写一句就行':active?'想怎么改，比如写短一点':'让 AI 改这份周报，或问一句',line:line0?line0.text+line0.reason:'',focus,
   send:able?text=>doing.current.say(text):null,stop:busyLine?()=>doing.current.stop():undefined,clear:()=>doing.current.close()});
 },[state,at,canEdit,final,whole,written,mode,active,line0,busyLine,job,focus]);
 useEffect(()=>()=>setReportTalk(null),[]);
 // 点别处取消选中
 useEffect(()=>{if(!picked)return;const away=(event:PointerEvent)=>{if(!(event.target as Element).closest?.('.wk-line,.page-dock,[class*=toast],.pop,.pop-panel'))window.setTimeout(()=>doing.current.close(),160);};
  const key=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!event.defaultPrevented)doing.current.close();};
  document.addEventListener('pointerdown',away);document.addEventListener('keydown',key);return()=>{document.removeEventListener('pointerdown',away);document.removeEventListener('keydown',key);};},[picked]);

 // 电脑：从选中的一句连一条线到右边用到的任务
 const measure=useCallback(()=>{
  const box=root.current,row=box?.querySelector('.wk-line[data-on]'),to=box?.querySelector('.wk-task[data-linked]');
  if(!box||!row||!to||phone||to.getBoundingClientRect().left<row.getBoundingClientRect().right){setLine(null);return;}
  const base=box.getBoundingClientRect(),a=row.getBoundingClientRect(),b=to.getBoundingClientRect();
  setLine([a.right-base.left,a.top+a.height/2-base.top,b.left-base.left,b.top+b.height/2-base.top]);
 },[phone]);
 useLayoutEffect(()=>{measure();},[measure,picked,state,folded,rows]);
 useEffect(()=>{const size=new ResizeObserver(()=>measure());size.observe(root.current!);return()=>size.disconnect();},[measure]);

 const sentence=(item:WorkManagementSentence,fixed=false)=>{
  const on=!fixed&&picked===item.id,edits=on&&editable&&!running,busy=!fixed&&running&&job?.sentence===item.id,far=me&&!item.tasks.some(id=>{const task=byId.get(id);return task&&mineOnly(task);});
  return <div key={item.id} className="wk-line" data-on={on||undefined} data-busy={busy||undefined} data-far={far||undefined} {...(fixed?{}:{'data-sentence':item.id,tabIndex:0,onClick:()=>{if(!on){setPicked(item.id);setMode(null);setTrouble('');}},onKeyDown:(event:React.KeyboardEvent)=>{if(event.target===event.currentTarget&&event.key==='Enter'){event.preventDefault();setPicked(item.id);setMode(null);}}})}>
   <em>{item.label}</em><span><span key={item.text+item.reason+edits} className="wk-text" {...(edits?{contentEditable:'plaintext-only' as const,suppressContentEditableWarning:true,role:'textbox','aria-label':'修改「'+item.label+'」',onBlur:(event:React.FocusEvent<HTMLElement>)=>void saveText(item,event.currentTarget),
     onKeyDown:(event:React.KeyboardEvent<HTMLElement>)=>{if(event.nativeEvent.isComposing)return;if(event.key==='Enter'){event.preventDefault();event.currentTarget.blur();}else if(event.key==='Escape'){event.stopPropagation();event.currentTarget.textContent=item.text+item.reason;event.currentTarget.blur();}}}:{})}>{item.text}{item.reason}</span>
    {!fixed&&item.missing&&editable&&!running&&<button type="button" className="wk-reason" onClick={event=>{event.stopPropagation();askReason(item.id);}}>补一句原因</button>}</span>
   {edits&&<div className="wk-tools" role="group" aria-label={'「'+item.label+'」的操作'} onMouseDown={event=>event.preventDefault()} onClick={event=>event.stopPropagation()}><button type="button" onClick={()=>{setMode(null);setFocus(count=>count+1);}}><Pencil size={16}/>让 AI 改</button><button type="button" onClick={()=>void remove(item)}><X size={16}/>删除</button></div>}
  </div>;
 };
 const block=(list:WorkManagementSentence[],fixed=false,names:Record<string,string>={})=>SECTIONS.map(([key,title])=>{const lines=list.filter(item=>item.section===key);return lines.length>0&&<section key={key} aria-label={names[key]??title}><h5>{names[key]??title}</h5>{lines.map(item=>sentence(item,fixed))}</section>;});
 const pickWrite=()=>void write().then(message=>message&&toast(message,{tone:'error'}));
 const early=week===thisWeek,note=schedule?.enabled?nextAt&&early?nextTime(nextAt)+' 自动写'+(canEdit?'，也可以现在写':''):canEdit?'可以现在写':'':canEdit?'自动写已关掉，可以现在写':'';
 const tell=(title:string,text:ReactNode,button?:ReactNode)=><div className="wk-tell"><span><b>{title}</b>{text&&<p>{text}</p>}</span>{button}</div>;
 const finish2=(at:Element)=>missing.length?setConfirm({kind:'final',at}):void finalize(true),ready=Boolean(state&&loaded),acts=ready&&canEdit&&written&&!whole&&(final?<button type="button" className="is-plain" disabled={sending} onClick={()=>void finalize(false)}>重新编辑</button>:<button type="button" className="is-main" disabled={sending||running} onClick={event=>finish2(event.currentTarget)}>定稿</button>);
 let body:ReactNode;
 if(!state||!loaded)body=failure||error?tell('没有读到周报',failure||error,<button type="button" className="is-plain" onClick={()=>{onRetry();void load();}}>再试一次</button>):<WorkbenchLoading skeleton="text" title="正在读取周报"/>;
 else if(!at)body=tell('还没有你的周报','你还没有分到部门，分好以后这里就有');
 else if(whole)body=tell(job!.kind==='write'?'AI 正在写':'AI 正在改',<Clocked since={job!.started_at}/>,canEdit&&<button type="button" className="is-plain" onClick={stop}>停止</button>);
 else if(!written)body=job?.state==='failed'?tell('没写成',job.error,canEdit&&<button type="button" className="is-main" disabled={sending} onClick={pickWrite}>再写一次</button>)
  :!state.material?tell(early?'本周还没有任务':'这一周没有任务',parts.length?'下面各部门的在这里看':'安排了任务，AI 才有东西写',!parts.length&&early&&<button type="button" className="is-plain" onClick={onArrange}>去看待办</button>)
  :tell(early?'本周的周报还没写':'这一周的周报还没写',note,canEdit&&<button type="button" className="is-main" disabled={sending} onClick={pickWrite}>让 AI 现在写</button>);
 else body=<><h3 className="wk-title">{unitName}周报</h3>
   <p className="wk-note">{final?report!.finalized_name+' 定稿，'+moment(report!.finalized_at!):'AI '+moment(report!.generated_at!)+' 写好'+(report!.changed>0?'，之后有 '+report!.changed+' 件任务变了':'')}{editable&&report!.changed>0&&<button type="button" disabled={running||sending} onClick={event=>rewrite(event.currentTarget)}>按最新任务重写</button>}</p>
   {job?.state==='failed'&&job.kind==='write'&&<p className="wk-bad" role="alert">没重写成：{job.error}</p>}{trouble&&<p className="wk-bad" role="alert">{trouble}</p>}
   {block(sentences)}{!sentences.length&&<p className="wk-none">这一份里没有内容</p>}</>;
 const partList=state&&loaded&&!whole&&parts.length>0&&<><h5 className="wk-parts">下面各部门的周报</h5>{parts.map(part=>{const ready=part.report?.generated_at?part.report:null,on=opened===part.id;return <div key={part.id}><button type="button" className="wk-part" aria-expanded={on} onClick={()=>setOpened(on?'':part.id)}><ChevronRight size={18}/>{part.name}<em>{ready?ready.status==='final'?'已定稿':'草稿':'还没写'}</em></button>
  {on&&(ready?<div className="wk-inner">{block(ready.sentences,true)}</div>:<p className="wk-none is-inner">还没写{part.report?.job?.state==='running'?'，AI 正在写':'，到时间会自动写'}</p>)}</div>;})}</>;
 let last='';
 const row=(task:Work,free=false)=>{const name='周'+'一二三四五六日'[weekdayOf(task.due||today)],day=free||name===last?'':name;if(!free)last=name;const late=isTaskOverdue(task)&&task.stage!=='待验收',owner=ownedByMe(task,currentName,currentUser)?'我':task.owner;
  return <button key={task.id} type="button" className="wk-task" data-linked={linked.has(task.id)||undefined} data-far={active&&!linked.has(task.id)||undefined} onClick={()=>onOpenTask(task)}><small>{day}</small><i>{isDone(task)?<Check size={16}/>:<StageMark stage={task.stage} dot/>}</i><span title={task.title}>{task.title}</span><em data-late={late||task.ownerLeft&&!isDone(task)||undefined}>{isDone(task)?owner:task.ownerLeft?'没人负责':late?'超 '+daysBetween(task.due,today)+' 天':task.stage==='待验收'&&task.canReview?'等你验收':owner}</em></button>;};
 const past=(state?.written??[]).filter(item=>item<thisWeek&&item!==week);
 const paper=<div className="wk-card is-paper"><header><button type="button" aria-label="上一周" onClick={()=>go(addDays(week,-7))}><ChevronLeft size={18}/></button><span className="wk-week">{weekName(week)}</span><button type="button" aria-label="下一周" disabled={week>=thisWeek} onClick={()=>go(addDays(week,7))}><ChevronRight size={18}/></button>
   {ready&&written&&!whole&&<span className="wk-state">{final?'已定稿':'草稿'}</span>}{week<addDays(thisWeek,-7)&&<button type="button" className="wt-today" onClick={()=>go(thisWeek)}>回到本周</button>}
   <div>{ready&&written&&!whole&&<button type="button" aria-label="复制" data-tooltip="复制" onClick={()=>void copy()}><Copy size={18}/></button>}{canEdit&&schedule&&<button type="button" aria-label="更多" aria-haspopup="dialog" aria-expanded={Boolean(menu)} onClick={event=>setMenu(event.currentTarget)}><MoreDots size={18}/></button>}{!phone&&acts}</div></header>
   {state&&failure&&<p className="wk-bad" role="alert">没有刷新成，下面是上次读到的</p>}{body}{partList}{phone&&acts&&<footer><button type="button" onClick={()=>void copy()}>复制</button>{acts}</footer>}</div>;
 const curve=<div className="wk-card"><h4>进展{trend.hasDue&&<em data-late={trend.behind>0||undefined}>{trend.behind?'比计划慢 '+trend.behind+' 件':'按计划'}</em>}</h4>{trend.hasDue?<><ProgressCurve trend={trend} week={week} height={phone?150:128}/><p className="wk-legend"><span><i/>做完的</span><span><i/>按计划该做完的</span></p></>:<p className="wk-none">有截止日期的任务，才画得出进展</p>}</div>;
 const list=<div className="wk-card"><h4 className="is-tight">{early?'本周到期':'这一周到期'}{due.length>0&&<em>{done.length} / {due.length} 件完成</em>}</h4>
   {extra.map(item=>{const task=byId.get(item.id);return task?row(task,true):<div key={item.id} className="wk-task" data-linked=""><small/><i>{item.stage==='已完成'&&<Check size={16}/>}</i><span>{item.title}</span><em>{item.gone?'已删除':item.stage}</em></div>;})}
   {listed.map(task=>row(task))}{!due.length&&<p className="wk-none">这一周没有到期的任务</p>}{big&&done.length>0&&<button type="button" className="wk-task is-fold" aria-expanded={!folded} onClick={()=>setFolded(!folded)}><small/><i><ChevronRight size={16}/></i><span>{folded?'已完成 '+done.length+' 件':'收起'}</span></button>}</div>;
 const old=blank&&!whole&&before&&<div className="wk-card is-paper"><header className="is-last">上周<span className="wk-state">{before.status==='final'?'已定稿':'草稿'}</span><div><button type="button" aria-label="复制上周的周报" onClick={()=>void copy()}><Copy size={18}/></button></div></header>{block(before.sentences,true,{progress:'上周进展',plan:'说好这周要做的'})}</div>;
 const history=<div className="wk-card is-past"><h4>往期周报</h4>{past.slice(0,more?undefined:3).map(item=><button key={item} type="button" onClick={()=>go(item)}>{weekName(item)}{state?.complete&&<em>完成 {inside.filter(task=>isDone(task)&&task.completedAt&&inWeek(beijingDay(task.completedAt),item)).length} 件</em>}<ChevronRight size={16}/></button>)}{!past.length&&<p className="wk-none">还没有往期的</p>}{past.length>3&&!more&&<button type="button" onClick={()=>setMore(true)}>看更早的<ChevronRight size={16}/></button>}</div>;
 return <div ref={root} className="wk" data-unit={at}>{!ready?phone?paper:<><div>{paper}</div><div>{!(failure||error)&&<WorkbenchLoading title="正在读取进展"/>}</div></>:phone?<>{paper}{curve}{list}{old}{history}</>:<><div>{paper}{old}</div><div>{curve}{list}{history}</div></>}
  {line&&<svg className="wk-link" aria-hidden="true"><path d={`M${line[0]} ${line[1]}C${line[0]+30} ${line[1]} ${line[2]-30} ${line[3]} ${line[2]} ${line[3]}`}/><circle cx={line[0]} cy={line[1]} r="3.5"/><circle cx={line[2]} cy={line[3]} r="3.5"/></svg>}
  {menu&&schedule&&<Timer unit={at} schedule={schedule} anchor={()=>menu} onClose={()=>setMenu(null)} onSaved={next=>setState(old=>old&&{...old,schedule:next})}/>}
  {confirm?.kind==='final'&&<DiscardChangesDialog at={confirm.at} title={`还有 ${missing.length} 处原因没补`} description="" cancelLabel="去补" confirmLabel="仍然定稿" intent="primary" onCancel={()=>askReason(missing[0].id)} onDiscard={()=>void finalize(true)}/>}
  {confirm?.kind==='rewrite'&&<DiscardChangesDialog at={confirm.at} title="你改过的句子会被换掉" description={`有 ${sentences.filter(item=>item.source==='human').length} 句是人改过的`} cancelLabel="返回" confirmLabel="重写" intent="primary" onCancel={()=>setConfirm(null)} onDiscard={()=>{setConfirm(null);void write('',null,true).then(message=>message&&toast(message,{tone:'error'}));}}/>}
 </div>;
}
const DAYS=Array.from({length:7},(_,index)=>({value:String(index+1),label:weekday(index)}));
const TIMES=Array.from({length:48},(_,index)=>{const time=String(index>>1).padStart(2,'0')+(index%2?':30':':00');return {value:time,label:time};});
/** 每周自动写：改了就存，没有另外的保存按钮。 */
function Timer({unit,schedule,anchor,onSaved,onClose}:{unit:string;schedule:WorkManagementSchedule;anchor:()=>Element|null;onSaved:(next:WorkManagementSchedule)=>void;onClose:()=>void}) {
 const [saving,setSaving]=useState(false),{weekday:day,time,source}=schedule,enabled=schedule.enabled&&!source;
 const save=async(change:{enabled?:boolean;weekday?:number;time?:string})=>{setSaving(true);try {onSaved(await saveWorkManagementSchedule(unit,{enabled,weekday:day,time,...change}));} catch(reason) {toast('没有保存：'+(reason as Error).message,{tone:'error'});} finally {setSaving(false);}};
 return <PopPanel plain sheet label="每周自动写" width={264} className="wk-timer" anchor={anchor} onClose={onClose}><button type="button" className="wt-row wt-switch" role="switch" aria-checked={enabled} disabled={saving} onClick={()=>void save({enabled:!enabled})}>每周自动写<i aria-hidden="true"/></button>
  <div className="wt-row" data-off={!enabled||undefined}>时间<PillMenu label="星期几写" text={weekday(day-1)} value={String(day)} options={DAYS} disabled={saving||!enabled} onSelect={value=>void save({weekday:Number(value)})}/><PillMenu label="几点写" text={time} value={time} options={TIMES} disabled={saving||!enabled} onSelect={value=>void save({time:value})}/></div>
  <p>{source?'现在跟着'+source+'的时间，打开后按这里的。':''}这周有人改过或已定稿，就不再重写。{!source&&<><br/>下级的周报跟着这个时间</>}</p></PopPanel>;
}
/** 已用几秒 */
export function Clocked({since,text='先忙别的，写好了会在这里'}:{since:string;text?:string}) {
 const [now,setNow]=useState(()=>Date.now());
 useEffect(()=>{const timer=window.setInterval(()=>setNow(Date.now()),1000);return()=>window.clearInterval(timer);},[]);
 const seconds=Math.max(0,Math.round((now-Date.parse(since))/1000));
 return <>已用 {seconds<60?seconds+' 秒':Math.floor(seconds/60)+' 分 '+seconds%60+' 秒'}{text&&'，'+text}</>;
}
