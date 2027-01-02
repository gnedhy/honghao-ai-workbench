// 任务详情：电脑上只亮着点的那张卡，详情贴在旁边；手机从底部升上来。点哪里就改哪里，改完就存。
import {DoneButton} from '../components/DoneButton';
import {MOVE} from '../components/settle';
import {useEffect,useLayoutEffect,useRef,useState,type KeyboardEvent,type ReactNode} from 'react';
import {CalendarDays,Check,ChevronDown,MoreDots,X} from '../icons';
import {uploadWorkFile,type WorkFile,type WorkPerson,type WorkReview} from '../api';
import {createClientId} from '../clientId';
import {DiscardChangesDialog,useUnsavedChanges} from '../components/Interaction';
import {PopPanel} from '../components/PopPanel';
import {ProjectMark,projectLook} from '../components/ProjectMark';
import {useSheetDrag,useSheetMode} from '../components/sheet';
import {toast} from '../components/Toaster';
import {UserAvatar} from '../components/UserAvatar';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {copyText} from '../copyText';
import {lessMotion} from '../motion';
import type {CurrentUser} from '../types';
import {useCardDialog} from './cardDialog';
import {PersonMenu} from './WorkManagementPeople';
import {Calendar} from './workManagementDates';
import {FileList,fitFiles,useFiles} from './workManagementFiles';
import {beijingDay,daysBetween,isTaskOverdue,type Project} from './workManagementProgress';
import {mayEdit,mayMove,newestFirst,priorities,priorityIndex,reviewNote,shortDay,StageMark,stages,type Stage,type Sub,type Work} from './workManagementShared';
import './workManagementTask.css';

const today=()=>beijingDay(new Date());
const hourMinute=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hour12:false});
/** 今天 10:20、12-28 */
const when=(at:string)=>{const day=beijingDay(new Date(at));return day===today()?'今天 '+hourMinute.format(new Date(at)):shortDay(day);};
/** 输入法选字时的回车不算。 */
const entered=(event:KeyboardEvent)=>event.key==='Enter'&&!event.nativeEvent.isComposing&&!event.shiftKey;
/** 文字里的网址可以点。 */
const linked=(text:string):ReactNode[]=>text.split(/(https?:\/\/[^\s，。；、）】》]+)/g).map((part,index)=>index%2?<a key={index} href={part} target="_blank" rel="noreferrer">{part}</a>:part);

/** 直接在原处写：点别处就存，回车（一行的）也存，Esc 放回原来的字。 */
function Words({value,label,hint,max,single=false,className,autoFocus=false,onSave,onEnter,onEmpty}:{value:string;label:string;hint?:string;max:number;single?:boolean;className?:string;autoFocus?:boolean;/** 返回 false 是没存成 */onSave:(text:string)=>Promise<boolean>|void;/** 回车以后接着做什么 */onEnter?:()=>void;/** 什么都没写就走开 */onEmpty?:()=>void}) {
 const box=useRef<HTMLDivElement>(null);
 useEffect(()=>{const node=box.current;if(!autoFocus||!node)return;node.focus({preventScroll:true});getSelection()?.selectAllChildren(node);getSelection()?.collapseToEnd();},[autoFocus]);
 const save=async(node:HTMLElement)=>{
  let text=(node.innerText??'').replace(/ /g,' ').trim();if(single)text=text.replace(/\s*\n\s*/g,' ');
  if(text.length>max){text=text.slice(0,max);toast(label+'最多 '+max+' 个字，后面的没有存',{tone:'info'});}
  if(!text){node.textContent='';if(!value)onEmpty?.();}
  if(text===value.trim())return;
  if(await onSave(text)===false){node.textContent=value;if(text){void copyText(text).catch(()=>{});toast('没有存上，你写的已经复制好，可以再贴上',{tone:'error'});}}
 };
 return <div ref={box} key={value} className={className} contentEditable="plaintext-only" suppressContentEditableWarning role="textbox" aria-label={label} aria-multiline={!single} data-hint={hint} spellCheck={false} onBlur={event=>void save(event.currentTarget)}
  onKeyDown={event=>{if(single&&entered(event)){event.preventDefault();const text=event.currentTarget.textContent?.trim();event.currentTarget.blur();if(text)onEnter?.();}else if(event.key==='Escape'&&event.currentTarget.innerText.trim()!==value.trim()){event.preventDefault();event.stopPropagation();event.currentTarget.textContent=value;event.currentTarget.blur();}}}>{value}</div>;
}
/** 挨着按钮的日历；能清掉的，下面多一行。 */
export function DayPanel({label,value,anchor,none,onPick,onClose}:{label:string;value:string;anchor:Element;none?:string;onPick:(date:string)=>void;onClose:()=>void}) {
 return <PopPanel plain label={label} width={324} className="wd-day" anchor={()=>anchor} onClose={onClose}><div className="wm-cal" onClick={event=>{if((event.target as Element).closest('[data-day]'))onClose();}}><Calendar start={value} end={value} focus={value} onPick={onPick}/></div>
  {none&&value&&<button type="button" className="wd-day__none" onClick={()=>{onPick('');onClose();}}>{none}</button>}</PopPanel>;
}
/** 提醒：先看到要发的话，能改，再发。 */
export function RemindPanel({work,anchor,onClose,onSend}:{work:Work;anchor:()=>Element|null;onClose:()=>void;onSend:(note:string)=>Promise<boolean>}) {
 const late=work.due?daysBetween(work.due,today()):-1,[note,setNote]=useState('「'+work.title+'」'+(late>0?'已经超期 '+late+' 天':late===0?'今天要交':'现在做到哪了')+'，方便时更新一下进展。'),[sending,setSending]=useState(false);
 const again=work.reminded&&beijingDay(new Date(work.reminded.at))===today();
 return <PopPanel plain sheet label={'提醒'+work.owner} width={340} className="wd-remind" anchor={anchor} onClose={onClose}><h5>提醒{work.owner}{work.reminded&&<em>{again?'今天提醒过一次':shortDay(beijingDay(new Date(work.reminded.at)))+' 提醒过'}</em>}</h5>
  <textarea aria-label="提醒的话" maxLength={200} value={note} onChange={event=>setNote(event.target.value)}/>{work.ownerUnbound&&<p>{work.owner}没有绑定企业微信，收不到提醒，自己说一声</p>}
  <footer><button type="button" onClick={onClose}>取消</button><button type="button" disabled={sending||!note.trim()||work.ownerUnbound} onClick={async()=>{setSending(true);if(await onSend(note.trim()))onClose();else setSending(false);}}>发提醒</button></footer></PopPanel>;
}

/** 步骤前面的圈：打勾时圈弹一下，勾画出来 */
function StepTick({done=false}:{done?:boolean}) {
 const node=useRef<HTMLElement>(null),was=useRef(done);
 useLayoutEffect(()=>{const old=was.current;was.current=done;if(!done||old||lessMotion())return;node.current?.animate([{scale:.6},{scale:1}],MOVE.back);
  node.current?.querySelectorAll<SVGPathElement>('svg path').forEach(path=>{const length=path.getTotalLength();path.style.strokeDasharray=String(length);void path.animate([{strokeDashoffset:length},{strokeDashoffset:0}],{...MOVE.show,delay:70,fill:'both'}).finished.then(()=>{path.style.strokeDasharray='';}).catch(()=>{});});},[done]);
 return <i ref={node}>{done&&<Check size={12/* ds-allow: 尺寸照定稿 */}/>}</i>;
}

export type TaskMode='submit'|'return';
type Props={item:Work;stored?:Work;people:WorkPerson[];projects:Project[];me:CurrentUser;/** 打开就是写完成情况，或写退回原因 */mode?:TaskMode;/** 退回到哪一列 */back?:Stage;/** 从提醒卡片进来，光标直接放到写进展的地方 */atNodes?:boolean;/** 没有开着通知时不给 */onRemind?:(work:Work,note:string)=>Promise<boolean>;
 onSave:(work:Work,message:string)=>Promise<boolean>;onCreate:(work:Work)=>Promise<boolean>;onStage:(work:Work,to:Stage,extra:Partial<Work>,message:string)=>Promise<boolean>;onDelete:(work:Work)=>Promise<boolean>;onClose:()=>void};
export function TaskDialog(props:Props) {
 const {item,stored,people,projects,me,onRemind}=props,[isNew]=useState(!stored),phone=useSheetMode(),now=today();
 const latest=useRef(props);latest.current=props;
 // 新建的写在这里；改别人的任务要写原因，也先攒着
 const [draft,setDraft]=useState<Partial<Work>>({}),[fresh,setFresh]=useState<File[]>([]);
 const [held,setHeld]=useState<Work|null>(null),base:Work=isNew?item:held??stored??item,work:Work={...base,...draft},pending=!isNew&&Object.keys(draft).length>0;
 const [mode,setMode]=useState<TaskMode|undefined>(props.mode),[said,setSaid]=useState(''),[line,setLine]=useState(''),[day,setDay]=useState(''),[reason,setReason]=useState(''),[busy,setBusy]=useState(false);
 const [picking,setPicking]=useState<{label:string;value:string;anchor:Element;none?:string;onPick:(date:string)=>void}|null>(null),[deleting,setDeleting]=useState<Element|null>(null),[reminding,setReminding]=useState<Element|null>(null);
 const [editing,setEditing]=useState(''),[adding,setAdding]=useState(0),[touched,setTouched]=useState(''),[short,setShort]=useState(true);
 const more=useRef<HTMLSpanElement>(null),picker=useRef<HTMLInputElement>(null);
 const proof=useFiles(base.id),logged=useFiles(base.id),own=useFiles(base.id,work.files?.length);
 const mine=base.ownerUserId===me.id,closed=!isNew&&(base.stage==='待验收'||base.stage==='已完成'),editable=isNew||mayEdit(base),canLog=isNew||base.canLog===true,assignable=isNew?people.length>1:base.canAssign===true;
 const owner=people.find(person=>person.id===work.ownerUserId),nobody=!isNew&&base.stage!=='已完成'&&Boolean(base.ownerLeft)&&work.ownerUserId===base.ownerUserId,name=nobody?'没人负责':work.ownerUserId===me.id?'我':work.owner||'没人负责',reviewers=(isNew||work.ownerUserId!==base.ownerUserId?owner?.reviewers:base.reviewers)??[];
 const checker=base.canReview===true?'自己验收':reviewers.join('、')||'上一级',dirty=Boolean(said.trim()||line.trim()||logged.items.length||proof.items.length||pending||isNew&&(Object.keys(draft).length||fresh.length));

 /* —— 存 —— 一件存完再存下一件，免得前后两次改动撞在一起 */
 const chain=useRef(Promise.resolve(true));
 const run=(job:(work:Work)=>Promise<boolean>)=>{const next=chain.current.then(async()=>{await new Promise(done=>setTimeout(done));return job(latest.current.stored??latest.current.item);});chain.current=next.catch(()=>false);return next;};
 const change=(patch:Partial<Work>,message='')=>{
  if(isNew){setDraft(old=>({...old,...patch}));return Promise.resolve(true);}
  if(base.needsReason&&!('ownerUserId' in patch)){setDraft(old=>Object.fromEntries(Object.entries({...old,...patch}).filter(([key,value])=>JSON.stringify(value||'')!==JSON.stringify(base[key as keyof Work]||''))) as Partial<Work>);return Promise.resolve(true);}
  return run(now=>latest.current.onSave({...now,...patch},message));
 };
 const changeSubs=(edit:(subs:Sub[])=>Sub[],message='')=>{if(isNew){setDraft(old=>({...old,subs:edit(old.subs??item.subs)}));return Promise.resolve(true);}return run(now=>latest.current.onSave({...now,subs:edit(now.subs)},message));};
 const replace=(id:string|undefined,patch:Partial<Sub>)=>(subs:Sub[])=>subs.map(sub=>sub.id===id?{...sub,...patch}:sub);

 /* —— 开和关 —— */
 const leave=useUnsavedChanges(dirty,false,'','workbench-before-leave',{title:'写的内容还没提交',confirm:'不要了',cancel:'接着写'});
 const {dialog,panel,lit,place,shut}=useCardDialog({id:item.id,phone,onClose:props.onClose,first:box=>box.querySelector<HTMLElement>(props.atNodes?'.wd-log input':isNew?'.wd-title':'textarea')});
 useLayoutEffect(place,[place,base.stage,base.revision,mode]);
 const out=async()=>{(document.activeElement as HTMLElement|null)?.blur?.();if(await leave.request())shut();};
 const drag=useSheetDrag(()=>panel.current,()=>void out());
 /** 写到一半的「提交」「退回」先放下 */
 const cancelMode=async()=>{if(await leave.request()){setSaid('');proof.setItems([]);if(props.mode)shut();else setMode(undefined);}};
 const enter=(next:TaskMode)=>{setMode(next);requestAnimationFrame(()=>panel.current?.querySelector('textarea')?.focus({preventScroll:true}));};

 /* —— 换状态 —— */
 const go=async(to:Stage,extra:Partial<Work>,message:string,close=false)=>{setBusy(true);const done=await run(now=>latest.current.onStage(now,to,extra,message));setBusy(false);if(done&&close)shut();return done;};
 const pickStage=(to:Stage)=>{
  // 高层改别人的状态也要写原因，和改内容一起攒着；通过和退回不用
  if(base.needsReason&&base.stage!=='待验收'&&to!=='已完成')return void change({stage:to});
  if(to===base.stage)return;
  if(to==='待验收'&&base.stage!=='已完成')return enter('submit');
  if(base.stage==='待验收'&&to!=='已完成'){if(base.canReview&&!base.submission?.mine)return enter('return');return void go(to,{},'已撤回，回到「'+to+'」');}
  void go(to,pending?{...draft,editReason:reason.trim()}:{},to==='已完成'?'已通过，放进「已完成」':'已改到「'+to+'」',to==='已完成').then(done=>{if(done)setDraft({});});
 };
 /** 按钮打完勾之前，面板先停在原来的样子 */
 const hold=async(act:()=>Promise<boolean>)=>{setHeld(base);const done=await act();if(!done)setHeld(null);return done;};
 const submit=()=>go('待验收',{submit:{note:said.trim(),files:proof.ready.map(file=>file.id)}},'已提交，等'+checker+(base.canReview===true?'':'验收'));
 const giveBack=()=>go(props.back??'处理中',{returnReason:said.trim()},'已退回');

 /* —— 进展、步骤、文件 —— */
 const log=async()=>{
  const files=logged.ready,title=line.trim()||(files.length?'加了文件':'');if(!title||logged.busy||busy)return;
  const due=day||now;setBusy(true);
  const done=await changeSubs(subs=>[...subs,{id:createClientId(),title,done:due<=now,due,files,step:false}]);setBusy(false);
  if(done){setLine('');setDay('');logged.setItems([]);toast('进展记下了');}
 };
 const attach=useRef(false);
 const attachNow=useRef(()=>{});attachNow.current=()=>{if(attach.current||own.busy||!own.ready.length)return;attach.current=true;const added=own.ready;own.setItems([]);void change({files:[...(work.files??[]),...added]}).then(()=>{attach.current=false;});};
 useEffect(()=>attachNow.current(),[own.items]);
 const addFiles=(list:globalThis.FileList|null)=>{if(!list?.length)return;if(isNew)setFresh([...fresh,...fitFiles(list,fresh.length)]);else own.add(list);};
 const steps=work.subs.filter(sub=>sub.step),notes=newestFirst(work.subs.filter(sub=>!sub.step)).map(({sub})=>({at:sub.due||(sub.done?'':'9999'),sub}));
 // 指派、提醒和替别人改的，也按日期排在进展里
 const facts=isNew?[]:[base.reminded&&{at:beijingDay(new Date(base.reminded.at)),text:(base.reminded.mine?'你':base.reminded.by)+'提醒了一次'},base.assigned&&{at:beijingDay(new Date(base.assigned.at)),text:base.assigned.by+(base.assigned.from?(base.assigned.from===base.assigned.by?'':'从'+base.assigned.from)+'换给':'指派给')+(mine?'你':base.owner)},base.edited&&{at:beijingDay(new Date(base.edited.at)),text:base.edited.by+'改了'+base.edited.changes.join('、')+'：'+base.edited.reason}].filter(Boolean) as {at:string;text:string}[];
 const history:{at:string;sub?:Sub;text?:string}[]=[...notes,...facts].map((entry,index)=>({entry,index})).sort((a,b)=>b.entry.at.localeCompare(a.entry.at)||a.index-b.index).map(({entry})=>entry);
 if(nobody)history.unshift({at:'',text:'原负责人已离职'+(assignable?'':'，等上级重新指派')});
 const shown=short?history.slice(0,8):history;

 const create=async()=>{
  const title=(panel.current?.querySelector('.wd-title')?.textContent??work.title).trim();if(!title){panel.current?.querySelector<HTMLElement>('.wd-title')?.focus();return toast('先写要做什么',{tone:'info'});}
  setBusy(true);const whole={...item,...draft,title};
  if(!await latest.current.onCreate(whole)){setBusy(false);return;}
  if(fresh.length){const files=await Promise.all(fresh.map(file=>uploadWorkFile(whole.id,file).catch((error:Error)=>{toast(file.name+'没有传上：'+error.message,{tone:'error'});return null;}))),ready=files.filter((file):file is WorkFile=>Boolean(file));if(ready.length)await run(now=>latest.current.onSave({...now,files:ready},''));}
  setDraft({});setFresh([]);setBusy(false);shut();
 };
 const keep=async()=>{if(!reason.trim())return;setBusy(true);const done=await run(now=>draft.stage?latest.current.onStage(now,draft.stage,{...draft,editReason:reason.trim()},'已改到「'+draft.stage+'」'):latest.current.onSave({...now,...draft,editReason:reason.trim()},'改好了'));setBusy(false);if(done){setDraft({});setReason('');}};

 /* —— 画 —— */
 const late=!closed&&isTaskOverdue(work)?daysBetween(work.due,now):0,dueText=!work.due?'随时':late>0?<>{shortDay(work.due)}<b>超 {late} 天</b></>:work.due===now?'今天截止':daysBetween(now,work.due)===1?'明天截止':shortDay(work.due)+' 截止';
 const ask=(label:string,value:string,onPick:(date:string)=>void,none?:string)=>(event:React.MouseEvent<HTMLElement>)=>setPicking({label,value,anchor:event.currentTarget,none,onPick});
 const pickDue=(due:string)=>void change({due,...(due&&work.start&&work.start>due?{start:undefined}:{})}),pickStart=(start:string)=>void change({start:start||undefined,...(start&&work.due&&work.due<start?{due:''}:{})});
 const chip=(key:string,text:ReactNode,onClick:((event:React.MouseEvent<HTMLElement>)=>void)|null)=>onClick?<button key={key} type="button" className="wd-chip" onClick={onClick}>{text}</button>:<span key={key} className="wd-chip">{text}</span>;
 const project=projects.find(one=>one.id===work.projectId),look=(one:Project)=><ProjectMark {...projectLook(one.id,one)} size={22}/>;
 const face=<>{name==='没人负责'?<i className="wd-face is-nobody" aria-hidden="true">?</i>:<UserAvatar className="wd-face" user={{id:work.ownerUserId||name,display_name:work.owner||name,avatar_id:work.ownerUserId===me.id?me.avatar_id:owner?.avatar_id}}/>}<span>{name}</span></>;
 const give=(person:WorkPerson)=>void change({owner:person.name,ownerUserId:person.id},'已交给'+(person.id===me.id?'自己':person.name));
 const choices=isNew?[]:stages.filter(stage=>mayMove(base,stage,true));
 const priority=priorities[priorityIndex(work.priority)],pickPriority=(value:string)=>void change({priority:value});
 const moreItems=[...(editable?[{value:'priority',label:'优先级',children:priorities.map(one=>({value:'p:'+one,label:one}))},{value:'start',label:'开始日期'},...(work.due&&!closed?[{value:'repeat',label:work.repeat?'不再每周重复':'每周重复'}]:[])]:[]),...(canLog?[{value:'step',label:'加一个步骤'}]:[]),...(editable&&!closed?[{value:'file',label:'加文件'}]:[]),...(!isNew&&editable&&base.canDelete!==false&&(base.stage!=='待验收'||base.canReview!==false)?[{value:'delete',label:'删除任务'}]:[])];
 const pickMore=(value:string)=>{const at=more.current!;
  if(value.startsWith('p:'))pickPriority(value.slice(2));else if(value==='repeat')void change({repeat:work.repeat?'':'weekly'});else if(value==='start')window.setTimeout(()=>setPicking({label:'开始日期',value:work.start??'',anchor:at,none:'不定开始日期',onPick:pickStart}),60);
  else if(value==='step')setAdding(count=>count+1);else if(value==='file')picker.current?.click();else if(value==='delete')setDeleting(at);};
 const head=<header className="wd-head" {...(phone?drag:{})}>{mode?<b>{mode==='submit'?'提交验收':'退回'}</b>:isNew?<b>新任务</b>
   :choices.length>1?<WorkbenchOptionMenu label="状态" className="wd-stage" value="" display={<><StageMark stage={work.stage} dot/>{work.stage}<ChevronDown size={16}/></>} options={choices.map(stage=>({value:stage,label:stage==='待验收'&&!closed?'提交验收':stage,icon:<StageMark stage={stage} dot/>}))} onSelect={stage=>pickStage(stage as Stage)}/>:<span className="wd-stage"><StageMark stage={work.stage} dot/>{work.stage}</span>}
  <span ref={more}>{!mode&&moreItems.length>0&&<WorkbenchOptionMenu label="更多" value="" className="wd-more" align="r" display={<MoreDots size={20}/>} options={moreItems} onSelect={pickMore}/>}<button type="button" aria-label="关闭" onClick={()=>void(mode?cancelMode():out())}><X size={20}/></button></span></header>;
 const review=(title:string,data:WorkReview,kind:string)=><section className="wd-box" data-kind={kind}><h3>{title}<small>{data.mine?'你':data.by} {when(data.at)}</small></h3><p>{data.note?linked(data.note):kind==='back'?'':'没有写说明'}</p><FileList files={data.files}/></section>;
 const writing=mode&&<><div className="wd-body"><h2>{base.title}</h2><section {...(mode==='submit'?proof.zone:{})}><h3>{mode==='submit'?<>完成情况<small>选填</small></>:'要改哪里'}</h3>
   <textarea aria-label={mode==='submit'?'完成情况':'要改哪里'} maxLength={mode==='submit'?5000:1000} placeholder={mode==='submit'?'做了什么、结果怎样':'写清要改什么，对方照着改'} value={said} onChange={event=>setSaid(event.target.value)}/><FileList files={proof.items} onRemove={proof.remove}/>
   {mode==='submit'&&!reviewers.length&&<p className="wd-warn">{reviewNote(base)}</p>}{mode==='submit'&&reviewers.length>0&&reviewers.every(one=>base.unreachable?.includes(one))&&<p className="wd-warn">{reviewers.join('、')}没有绑定企业微信，收不到通知，自己说一声</p>}</section></div>
  <footer className="wd-foot">{mode==='submit'?proof.button:<button type="button" onClick={()=>void cancelMode()}>取消</button>}<DoneButton disabled={busy||proof.busy||mode==='return'&&!said.trim()} onDo={()=>hold(mode==='submit'?submit:giveBack)} onDone={shut}>{mode==='submit'?'提交给'+checker:'退回给'+base.owner}</DoneButton></footer></>;
 const note=<section key="note"><h3>要求</h3>{editable?<Words value={work.note} label="要求" className="wd-words" max={5000} hint="还没写要求，点这里写" onSave={text=>change({note:text})}/>:<p className={work.note?'wd-text':'wd-none'}>{work.note?linked(work.note):'没有写要求'}</p>}</section>;
 const footer=isNew?<footer className="wd-foot"><button type="button" onClick={()=>void out()}>取消</button><button type="button" className="is-main" disabled={busy} onClick={()=>void create()}>安排</button></footer>
  :pending?<footer className="wd-foot"><label className="wd-log"><input aria-label="为什么改" maxLength={200} autoFocus placeholder="不是你的任务，写一句为什么改" value={reason} onChange={event=>setReason(event.target.value)} onKeyDown={event=>{if(entered(event)){event.preventDefault();void keep();}}}/><button type="button" aria-label="不改了" data-tooltip="不改了" onClick={()=>{setDraft({});setReason('');}}><X size={18}/></button></label><button type="button" className="is-main" disabled={busy||!reason.trim()} onClick={()=>void keep()}>保存</button></footer>
  :base.stage==='待验收'?base.canReview!==false?<footer className="wd-foot is-even"><button type="button" disabled={busy} onClick={()=>base.submission?.mine?void go('处理中',{},'已撤回，回到「处理中」'):enter('return')}>{base.submission?.mine?'撤回，再改改':'退回'}</button><DoneButton disabled={busy} onDo={()=>hold(()=>go('已完成',{},'已通过，放进「已完成」'))} onDone={shut}>通过</DoneButton></footer>
   :base.canWithdraw&&<footer className="wd-foot is-even"><button type="button" disabled={busy} onClick={()=>void go('处理中',{},'已撤回，回到「处理中」')}>撤回，再改改</button></footer>
  :closed?null:(base.ownerLeft||!base.ownerUserId)&&assignable?<footer className="wd-foot is-even"><PersonMenu people={people} value={work.ownerUserId} name="指派给一个人" onSelect={give}/></footer>
  :canLog?<footer className="wd-foot"><FileList files={logged.items} onRemove={logged.remove}/><div className="wd-log" {...logged.zone}><input aria-label="写一句进展" maxLength={2000} enterKeyHint="send" placeholder="写一句进展" value={line} onChange={event=>setLine(event.target.value)} onKeyDown={event=>{if(entered(event)){event.preventDefault();void log();}}}/>
     <span data-on={logged.items.length>0||undefined}>{logged.button}</span><button type="button" aria-label="进展日期" data-tooltip={day?shortDay(day):'哪天的'} data-on={day||undefined} onClick={ask('进展日期',day||now,date=>setDay(date===now?'':date))}><CalendarDays size={18}/></button></div>
    {line.trim()||logged.items.length?<button type="button" className="is-main" disabled={busy||logged.busy} onClick={()=>void log()}>记下</button>:mine?mayMove(base,'待验收')&&<button type="button" className="is-main" onClick={()=>enter('submit')}>{base.returned?'重新提交':'提交验收'}</button>:base.canRemind&&onRemind&&<button type="button" className="is-main" onClick={event=>setReminding(event.currentTarget)}>提醒{base.owner}</button>}</footer>
  :base.canRemind&&onRemind&&<footer className="wd-foot is-even"><button type="button" className="is-main" onClick={event=>setReminding(event.currentTarget)}>{base.reminded&&beijingDay(new Date(base.reminded.at))===now?'再提醒'+base.owner+'一次':'提醒'+base.owner+'更新进展'}</button></footer>;
 /** 清空文字就是不要这一步，给一次撤销 */
 const dropStep=async(sub:Sub)=>{
  const at=work.subs.findIndex(one=>one.id===sub.id),done=await changeSubs(subs=>subs.filter(one=>one.id!==sub.id));
  if(done)toast('步骤删掉了',{action:{label:'撤销',onClick:()=>void changeSubs(subs=>subs.some(one=>one.id===sub.id)?subs:[...subs.slice(0,at),sub,...subs.slice(at)])}});
  return done;
 };
 const stepRow=(sub:Sub|null,key:string)=><div key={key} className="wd-step" data-done={sub?.done||undefined}>{canLog?<button type="button" role="checkbox" aria-checked={sub?.done??false} aria-label={(sub?sub.title+'，':'')+'做完了'} disabled={!sub} onClick={()=>void changeSubs(replace(sub!.id,{done:!sub!.done}))}><StepTick done={sub?.done}/></button>:<i>{sub?.done&&<Check size={12/* ds-allow: 尺寸照定稿 */}/>}</i>}
  {canLog?<Words value={sub?.title??''} label="步骤" className="wd-step__text" single max={2000} hint="写这一步做什么" autoFocus={!sub} onEmpty={sub?undefined:/* 等这一下点完再收走空行，不然面板先矮一截，手指会点空 */()=>window.setTimeout(()=>setAdding(count=>count===adding?0:count),250)} onSave={text=>{if(sub)return text?changeSubs(replace(sub.id,{title:text})):dropStep(sub);if(text)return changeSubs(subs=>[...subs,{id:createClientId(),title:text,done:false,due:'',files:[],step:true}]).then(done=>{if(done)setAdding(count=>count===adding?0:count);return done;});}} onEnter={!sub||sub===steps[steps.length-1]?()=>window.setTimeout(()=>setAdding(count=>count+1),60):undefined}/>:<span className="wd-step__text">{sub?.title}</span>}
  {canLog?<button type="button" className="wd-step__day" disabled={!sub} onClick={ask('这一步的日期',sub?.due??'',date=>void changeSubs(replace(sub!.id,{due:date})),'不定日期')}>{sub?.due?shortDay(sub.due):'日期'}</button>:sub?.due&&<span className="wd-step__day">{shortDay(sub.due)}</span>}</div>;
 const entry=({sub,text,at}:{at:string;sub?:Sub;text?:string},index:number)=>sub?<li key={sub.id??index} data-plan={!sub.done||undefined}>{!sub.done&&canLog?<button type="button" className="wd-tick" aria-label={sub.title+'，做完了'} data-tooltip="做完了" onClick={()=>void changeSubs(replace(sub.id,{done:true,due:now})).then(done=>done&&toast('记成做完了'))}/>:<i/>}
   <div>{editing===sub.id?<Words value={sub.title} label="进展" max={2000} single autoFocus onSave={value=>{setEditing('');if(value)return changeSubs(replace(sub.id,{title:value}));}}/>:<span>{linked(sub.title)}</span>}<FileList files={sub.files??[]}/></div><time>{sub.due?shortDay(sub.due):''}</time>
   {canLog&&<span id={'wd-log-'+sub.id} data-open={touched===sub.id||undefined}><WorkbenchOptionMenu label="改这条进展" value="" className="wd-line-more" align="r" display={<MoreDots size={16}/>} options={[{value:'text',label:'改内容'},{value:'day',label:'改日期'},{value:'delete',label:'删除'}]} onOpen={()=>setTouched(sub.id??'')}
     onSelect={value=>{const id=sub.id??'';if(value==='text')setEditing(id);else if(value==='day')window.setTimeout(()=>setPicking({label:'进展日期',value:sub.due||now,anchor:document.getElementById('wd-log-'+id)!,onPick:date=>void changeSubs(replace(id,{due:date,done:sub.done&&date<=now||date<now}))}),60);else void changeSubs(subs=>subs.filter(one=>one.id!==id),'这条进展删掉了');}}/></span>}</li>
  :<li key={'fact-'+index} data-fact=""><i/><div><span>{text}</span></div><time>{at&&shortDay(at)}</time></li>;
 const lost=[base.subs.filter(sub=>!sub.step).length&&base.subs.filter(sub=>!sub.step).length+' 条进展',base.subs.filter(sub=>sub.step).length&&base.subs.filter(sub=>sub.step).length+' 个步骤',base.files?.length&&base.files.length+' 个文件'].filter(Boolean).join('、');
 return <dialog ref={dialog} className="wd" aria-label={isNew?'新任务':base.title} onCancel={event=>{event.preventDefault();if(event.target===event.currentTarget)void(mode?cancelMode():out());}} onClick={event=>{if(event.target===event.currentTarget)void out();}}>
  <div ref={lit} className="wd-lit" aria-hidden="true" inert/>
  <div ref={panel} className="wd-panel" tabIndex={-1} onDragOver={!isNew&&editable&&!closed?own.zone.onDragOver:undefined} onDrop={!isNew&&editable&&!closed?own.zone.onDrop:undefined}>{head}{writing||<><div className="wd-body">
   {editable?<Words value={work.title} label="任务名" className="wd-title" single max={200} hint="要做什么" onSave={text=>text?change({title:text}):isNew?undefined:Promise.resolve(false)}/>:<h2>{work.title}</h2>}
   <div className="wd-chips">{assignable?<PersonMenu people={people} value={work.ownerUserId} name={name} display={face} onSelect={give}/>:<span className="wd-chip is-face">{face}</span>}
    {chip('due',dueText,editable?ask('截止日期',work.due,pickDue,'不定日期'):null)}
    {editable?<WorkbenchOptionMenu label="项目" className="wd-chip" value="-" display={<span data-none={!project||undefined}>{project?.name??'归到项目'}</span>} options={[...projects.filter(one=>!one.ended||one.id===work.projectId).map(one=>({value:one.id,label:one.name,icon:look(one)})),...(project?[{value:'',label:'不归项目',apart:true}]:[])]} onSelect={id=>void change({projectId:id||undefined})}/>:project&&chip('project',project.name,null)}
    {work.repeat&&chip('repeat','每周重复',null)}
    {work.start&&chip('start',shortDay(work.start)+' 开始',editable?ask('开始日期',work.start,pickStart,'不定开始日期'):null)}
    {priority!=='重要不紧急'&&(editable?<WorkbenchOptionMenu label="优先级" className="wd-chip" value="" display={priority} options={priorities.map(one=>({value:one,label:one}))} onSelect={pickPriority}/>:chip('priority',priority,null))}</div>
   <p className="wd-by" data-warn={!isNew&&base.stage!=='已完成'&&!nobody&&!reviewers.length&&base.canReview!==true||undefined}>{base.canReview===true&&!isNew?'由你验收':reviewers.length?'由'+reviewers.join('、')+'验收':isNew||nobody?'':'还没有人能验收，让管理员在「用户和权限」里设置'}</p>
   {base.returned&&review('退回原因',base.returned,'back')}{base.submission&&(closed||base.returned)&&review(base.returned?'上次提交':'完成情况',base.submission,'done')}
   {work.stage==='待跟进'&&<section><h3>待跟进原因</h3>{editable?<Words value={work.followUp??''} label="待跟进原因" className="wd-words" single max={30} hint="在等什么，或卡在哪里" onSave={text=>change({followUp:text})}/>:<p className={work.followUp?'wd-text':'wd-none'}>{work.followUp||'没有写'}</p>}</section>}
   {note}
   {(steps.length>0||adding>0)&&<section><h3>步骤</h3>{steps.map(sub=>stepRow(sub,sub.id??sub.title))}{adding>0&&stepRow(null,'new-'+adding)}</section>}
   {((work.files?.length??0)>0||own.items.length>0||fresh.length>0)&&<section><h3>文件</h3><FileList files={[...(work.files??[]),...own.items,...fresh.map((file,index)=>({id:'fresh-'+index,name:file.name,size:file.size,image:false,held:true}))]} onRemove={editable&&!closed?id=>{if(id.startsWith('fresh-'))setFresh(old=>old.filter((_,index)=>'fresh-'+index!==id));else if((work.files??[]).some(file=>file.id===id))void change({files:work.files!.filter(file=>file.id!==id)},'文件拿掉了');else own.remove(id);}:undefined}/></section>}
   {!isNew&&<section><h3>进展</h3>{shown.length?<ol className="wd-logs">{shown.map(entry)}</ol>:<p className="wd-none">还没有进展</p>}{history.length>shown.length&&<button type="button" className="wd-older" onClick={()=>setShort(false)}>更早的 {history.length-shown.length} 条</button>}</section>}</div>{footer}</>}
   <input ref={picker} type="file" multiple hidden aria-label="选择文件" accept={own.accept} onChange={event=>{addFiles(event.target.files);event.target.value='';}}/></div>
  {picking&&<DayPanel {...picking} onClose={()=>setPicking(null)}/>}
  {reminding&&onRemind&&<RemindPanel work={base} anchor={()=>reminding} onClose={()=>setReminding(null)} onSend={text=>onRemind(base,text)}/>}
  {leave.confirmation}
  {deleting&&<DiscardChangesDialog at={deleting} title={'删除「'+base.title+'」？'} description={(lost?lost+'会一起删掉，':'')+'不能恢复。'} cancelLabel="取消" confirmLabel="删除" disabled={busy} onCancel={()=>setDeleting(null)} onDiscard={async()=>{setBusy(true);const done=await run(now=>latest.current.onDelete(now));setBusy(false);setDeleting(null);if(done)shut();}}/>}
 </dialog>;
}
