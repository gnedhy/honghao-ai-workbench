// 新建任务、任务详情，以及提交验收、退回和撤回的弹窗。首次打开时才下载。
import {useEffect,useLayoutEffect,useRef,useState,type KeyboardEvent,type ReactNode} from 'react';
import {CalendarDays,Check,Pencil,Trash2} from 'lucide-react';
import type {WorkPerson,WorkReview} from '../api';
import {createClientId} from '../clientId';
import {Drawer} from '../components/Drawer';
import {DiscardChangesDialog,useUnsavedChanges} from '../components/Interaction';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {PageState} from '../components/WorkbenchLayout';
import {PersonMenu} from './WorkManagementPeople';
import {DatesMenu,DayMenu} from './workManagementDates';
import {FileList,useFiles} from './workManagementFiles';
import {beijingDay,daysBetween,shortDate,type Project} from './workManagementProgress';
import {dayText,mayEdit,mayMove,newestFirst,priorities,priorityIndex,PriorityMark,rangeText,reviewNote,StageMark,stages,whenText,type ReviewAsk,type Stage,type Sub,type Work} from './workManagementShared';
import './workManagementTask.css';

const today=()=>beijingDay(new Date());
const stamp=(at:string)=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(at));
/** 输入法选字时的回车不算。 */
const entered=(event:KeyboardEvent)=>event.key==='Enter'&&!event.nativeEvent.isComposing&&!event.shiftKey;
function AutoText({value,onChange,single=false,...rest}:{value:string;onChange:(value:string)=>void;single?:boolean}&Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>,'value'|'onChange'>) {
 const ref=useRef<HTMLTextAreaElement>(null);
 useLayoutEffect(()=>{
  const element=ref.current;if(!element)return;
  let width=0;
  const observer=new ResizeObserver(()=>{if(element.clientWidth!==width){width=element.clientWidth;fit();}});
  const fit=()=>{element.style.height='0px';element.style.height=element.scrollHeight+element.offsetHeight-element.clientHeight+'px';};
  fit();width=element.clientWidth;observer.observe(element);return()=>observer.disconnect();
 },[value]);
 return <textarea ref={ref} rows={1} value={value} onChange={event=>onChange(single?event.target.value.replace(/\n/g,' '):event.target.value)} onKeyDown={single?event=>{if(event.key==='Enter')event.preventDefault();}:undefined} {...rest}/>;
}
/** 文字里的网址可以点。 */
const linked=(text:string):ReactNode[]=>text.split(/(https?:\/\/[^\s，。；、）】》]+)/g).map((part,index)=>index%2?<a key={index} href={part} target="_blank" rel="noreferrer">{part}</a>:part);
function Review({title,review,tinted=false}:{title:string;review:WorkReview;tinted?:boolean}) {
 return <section className={'wm-part'+(tinted?' is-returned':'')}><h3>{title}<small>{review.by} {stamp(review.at)}</small></h3>
  {(review.note||!review.files.length)&&<p className={review.note?undefined:'is-none'}>{review.note?linked(review.note):'没有写完成情况。'}</p>}<FileList files={review.files}/></section>;
}

/** 提交验收、退回、撤回：点了确定才保存，没存成时写的内容还在。 */
export function ActionDialog({ask,work,saved,onCancel,onGo}:{ask:ReviewAsk;work:Work;saved:boolean;onCancel:()=>void;onGo:(extra:Partial<Work>)=>Promise<void>}) {
 const submit=ask.kind==='submit',field=useRef<HTMLDivElement>(null);
 const [note,setNote]=useState(submit?work.submission?.note??'':''),files=useFiles(work.id,submit?work.submission?.files:[]),[saving,setSaving]=useState(false);
 useEffect(()=>{field.current?.querySelector('textarea')?.focus();},[]);
 return <DiscardChangesDialog intent="primary" title={ask.title} description={<><strong>{work.title}</strong>{ask.text&&<><br/>{ask.text}</>}</>} cancelLabel="取消" confirmLabel={ask.action} disabled={saving} confirmDisabled={files.busy||ask.kind==='return'&&!note.trim()} onCancel={onCancel}
  onDiscard={async()=>{setSaving(true);await onGo(submit?{submit:{note:note.trim(),files:files.ready.map(file=>file.id)}}:ask.kind==='return'?{returnReason:note.trim()}:{});setSaving(false);}}>
  {ask.kind!=='withdraw'&&<div className="wm-act" ref={field}><strong>{submit?<>完成情况<small>选填</small></>:<>退回原因<em>*</em></>}</strong>
   <div className="wm-act-box" {...(submit&&saved?files.zone:{})}><AutoText aria-label={submit?'完成情况':'退回原因'} aria-required={!submit} maxLength={submit?5000:1000} placeholder={submit?'做了什么、结果怎么样，可以贴链接':'哪里要改、改成什么样'} value={note} onChange={setNote}/>
    {submit&&saved&&<><FileList files={files.items} onRemove={files.remove}/><div className="wm-act-foot">{files.button}<small>文件可以直接拖进来或粘贴</small></div></>}</div></div>}
 </DiscardChangesDialog>;
}

/** 提醒负责人：内容按逾期、今天到期写好，可以改；点了发送才发。 */
export function RemindDialog({work,onCancel,onSend}:{work:Work;onCancel:()=>void;onSend:(note:string)=>Promise<void>}) {
 const late=work.due?daysBetween(work.due,today()):-1,due=late>0?'逾期 '+late+' 天':late===0?'今天到期':work.due&&dayText(work.due)+'截止';
 const [note,setNote]=useState(late>0?'已逾期 '+late+' 天，请更新进展或调整日期。':late===0?'今天到期，请更新进展。':'请更新任务节点。'),[sending,setSending]=useState(false);
 return <DiscardChangesDialog intent="primary" title={'提醒'+work.owner+'更新进展'} description={<><strong>{work.title}</strong>{due&&<><br/>{due}</>}</>} cancelLabel="取消" confirmLabel="发送" disabled={sending} confirmDisabled={!note.trim()||work.ownerUnbound} onCancel={onCancel}
  onDiscard={async()=>{setSending(true);await onSend(note.trim());setSending(false);}}>
  <div className="wm-act"><strong>提醒内容</strong><div className="wm-act-box"><AutoText aria-label="提醒内容" aria-required="true" maxLength={200} value={note} onChange={setNote}/></div>
   <small className={work.ownerUnbound?'is-warning':undefined}>{work.ownerUnbound?work.owner+'没有绑定企业微信，收不到提醒，请自己说一声。':'发到对方的企业微信，点开就是这件任务。'+(work.reminded?remindedText(work)+'。':'')}</small></div>
 </DiscardChangesDialog>;
}
const remindedText=(work:Work)=>work.reminded?whenText(work.reminded.at)+(work.reminded.mine?' 已提醒':' '+work.reminded.by+'提醒过')+work.owner:'';

/** 新建时的关键节点：回车接着写下一个，日期可以不选。 */
function KeyNodes({subs,text,setText,onChange}:{subs:Sub[];text:string;setText:(text:string)=>void;onChange:(subs:Sub[])=>void}) {
 const [due,setDue]=useState('');
 return <>
  {subs.length>0&&<ol className="wm-nodes">{subs.map((sub,index)=><li key={sub.id} className="is-plan"><i/>{subs.some(one=>one.due)&&<time>{sub.due?dayText(sub.due):'未定'}</time>}<span>{sub.title}</span>
   <span className="wm-node-tools"><button type="button" className="icon-button" aria-label={'删除节点 '+sub.title} onClick={()=>onChange(subs.filter((_,at)=>at!==index))}><Trash2 size={14} strokeWidth={1.75}/></button></span></li>)}</ol>}
  <div className="wm-node-new"><input aria-label="关键节点" maxLength={2000} enterKeyHint="next" placeholder="关键节点，选填，回车接着写下一个" value={text} onChange={event=>setText(event.target.value)}
   onKeyDown={event=>{if(!entered(event))return;event.preventDefault();if(text.trim()){onChange([...subs,{id:createClientId(),title:text.trim(),done:false,due}]);setText('');setDue('');}}}/>
   <DayMenu label="节点日期" value={due} onChange={setDue} display={<>{due&&dayText(due)}<CalendarDays size={16} strokeWidth={1.75}/></>}/></div>
 </>;
}
/** 详情里的节点：写一句回车就存好，新的在上面。 */
function Nodes({work,saved,text,setText,onSave}:{work:Work;saved:boolean;text:string;setText:(text:string)=>void;onSave:(subs:Sub[],message:string)=>Promise<boolean>}) {
 const [due,setDue]=useState(''),[all,setAll]=useState(false),[saving,setSaving]=useState(false),[touched,setTouched]=useState(-1);
 const [editing,setEditing]=useState<{index:number;title:string;due:string}|null>(null),files=useFiles(work.id);
 const canLog=saved?work.canLog===true:true,list=newestFirst(work.subs),shown=all?list:list.slice(0,5);
 const store=async(subs:Sub[],message:string)=>{setSaving(true);const done=await onSave(subs,message);setSaving(false);return done;};
 const replace=(index:number,patch:Partial<Sub>)=>work.subs.map((sub,at)=>at===index?{...sub,...patch}:sub);
 async function add() {
  const title=text.trim()||files.ready[0]?.name;
  if(!title||files.busy||saving)return;
  const date=due||today();
  if(await store([...work.subs,{title,done:date<=today(),due:date,files:files.ready}],'')){setText('');setDue('');files.setItems([]);}
 }
 async function finish() {
  if(!editing?.title.trim())return;
  const old=work.subs[editing.index],patch={title:editing.title.trim(),due:editing.due,done:old.done&&(!editing.due||editing.due<=today())};
  if(patch.title===old.title&&patch.due===old.due||await store(replace(editing.index,patch),'节点已修改。'))setEditing(null);
 }
 if(!canLog&&!work.subs.length)return null;
 return <section className="wm-part" data-part="nodes"><h3>节点</h3>
  {canLog&&<div className="wm-node-box" {...(saved?files.zone:{})}><div className="wm-node-new"><input aria-label="写一条节点" maxLength={2000} enterKeyHint="done" placeholder="写一句今天的进展，回车记下" value={text} onChange={event=>setText(event.target.value)}
    onKeyDown={event=>{if(entered(event)){event.preventDefault();void add();}}}/>
    {(text.trim()||files.ready.length>0)&&<button type="button" className="secondary-button" disabled={files.busy||saving} onClick={()=>void add()}>记下</button>}
    {saved&&files.button}<DayMenu label="节点日期" value={due||today()} onChange={date=>setDue(date===today()?'':date)} display={<>{due&&dayText(due)}<CalendarDays size={16} strokeWidth={1.75}/></>}/></div>
   <FileList files={files.items} onRemove={files.remove}/></div>}
  {shown.length>0&&<ol className="wm-nodes">{shown.map(({sub,index})=>editing?.index===index
   ?<li key={sub.id??index} className="wm-node-edit"><div className="wm-node-new"><input autoFocus aria-label="修改节点" maxLength={2000} value={editing.title} onChange={event=>setEditing({...editing,title:event.target.value})}
     onKeyDown={event=>{if(entered(event)){event.preventDefault();void finish();}else if(event.key==='Escape'){event.preventDefault();event.stopPropagation();setEditing(null);}}}/>
     <DayMenu label="修改节点日期" value={editing.due||today()} onChange={date=>setEditing({...editing,due:date})} display={<>{editing.due&&dayText(editing.due)}<CalendarDays size={16} strokeWidth={1.75}/></>}/>
     <button type="button" className="secondary-button" onClick={()=>setEditing(null)}>取消</button><button type="button" className="primary-button" disabled={!editing.title.trim()||saving} onClick={()=>void finish()}>保存</button></div></li>
   :<li key={sub.id??index} className={(sub.done?'':'is-plan')+(touched===index?' is-touched':'')} onClick={canLog?()=>setTouched(touched===index?-1:index):undefined}>
    {sub.done||!canLog?<i>{sub.done&&<Check size={14} strokeWidth={2.5} aria-label="已完成"/>}</i>:<button type="button" className="wm-node-check" disabled={saving} aria-label={'完成节点 '+sub.title} data-tooltip="标为已完成" onClick={event=>{event.stopPropagation();void store(replace(index,{done:true,due:today()}),'节点已完成。');}}/>}
    <time>{sub.due?dayText(sub.due):!sub.done&&'未定'}</time><div><span>{linked(sub.title)}</span><FileList files={sub.files??[]}/></div>
    {canLog&&<span className="wm-node-tools" onClick={event=>event.stopPropagation()}><button type="button" className="icon-button" aria-label={'修改节点 '+sub.title} onClick={()=>setEditing({index,title:sub.title,due:sub.due})}><Pencil size={14} strokeWidth={1.75}/></button>
     <button type="button" className="icon-button" aria-label={'删除节点 '+sub.title} disabled={saving} onClick={()=>void store(work.subs.filter((_,at)=>at!==index),'节点已删除。')}><Trash2 size={14} strokeWidth={1.75}/></button></span>}</li>)}</ol>}
  {list.length>shown.length&&<button type="button" className="wm-node-more" onClick={()=>setAll(true)}>更早的 {list.length-shown.length} 条</button>}
 </section>;
}

type Props={/** 从提醒卡片进来，直接翻到写节点的地方。 */ atNodes?:boolean; /** 能不能提醒负责人；开关关着时没有。 */ onRemind?:(work:Work)=>void; item:Work; stored?:Work; people:WorkPerson[]; projects:Project[]; me?:string; remote:boolean; error:string; backLabel?:string; onBack?:()=>void; onClose:()=>void;
 onSave:(work:Work,isNew:boolean)=>Promise<boolean>; onNodes:(work:Work,subs:Sub[],message:string)=>Promise<boolean>; onDelete:(work:Work)=>Promise<boolean>;
 /** 换状态：要填写或确认的先弹窗，存好以后才调用 done。 */
 onStage:(work:Work,to:Stage,done:()=>void)=>void};
export function TaskDialog({atNodes,onRemind,item,stored,people,projects,me,remote,error,backLabel,onBack,onClose,onSave,onNodes,onStage,onDelete}:Props) {
 // 打开那一刻定下是不是新建，存好后关闭的动画里不变样。
 const [isNew]=useState(!stored),base=isNew?item:stored??item;
 // 只记改过的几项，其余跟着服务端走。
 const [draft,setDraft]=useState<Partial<Work>>({}),work:Work={...base,...draft},dirty=Object.keys(draft).length>0;
 const [node,setNode]=useState(''),[errors,setErrors]=useState<{title?:string;reason?:string}>({}),[saving,setSaving]=useState(false),[deleting,setDeleting]=useState(false);
 const allowClose=useRef(false),form=useRef<HTMLFormElement>(null);
 const leave=useUnsavedChanges(dirty||Boolean(node.trim()),false,'本次编辑尚未保存，关闭后将丢弃修改。','workbench-before-leave');
 useEffect(()=>{
  if(!atNodes)return;
  const part=form.current?.querySelector('[data-part=nodes]');
  part?.scrollIntoView({block:'center'});part?.querySelector('input')?.focus({preventScroll:true});
 },[atNodes]);
 const change=(patch:Partial<Work>)=>{
  setErrors({});
  setDraft(old=>Object.fromEntries(Object.entries({...old,...patch}).filter(([key,value])=>JSON.stringify(value||'')!==JSON.stringify(base[key as keyof Work]||''))) as Partial<Work>);
 };
 const own=isNew||mayEdit(base),closed=!isNew&&(base.stage==='待验收'||base.stage==='已完成'),fresh:Work=isNew?{...work,stage:'待执行'}:base;
 const reassigned=work.ownerUserId!==base.ownerUserId,assignable=people.some(person=>person.id!==work.ownerUserId)&&(isNew||base.canAssign===true),person=people.find(one=>one.id===work.ownerUserId);
 const reviewers=(isNew||reassigned?person?.reviewers:base.reviewers)??[];
 const choices=stages.filter(stage=>mayMove(fresh,stage,true)&&(!reassigned||isNew||stage!=='待验收'&&stage!=='已完成'||stage===base.stage));
 // 高层改别人的任务：指派、通过、退回以外的改动要写原因。
 const asksReason=!isNew&&Boolean(base.needsReason)&&Object.keys(draft).some(key=>!['owner','ownerUserId','editReason'].includes(key));
 const project=projects.find(one=>one.id===work.projectId),now=today(),open=work.stage!=='已完成';
 const dates=rangeText(work.start,work.due);
 /** 检查填写；通过时给出要保存的内容，没按回车的那条节点也算上。 */
 function ready():Work|null {
  const missing={title:work.title.trim()?undefined:'请填写任务名称。',reason:asksReason&&!work.editReason?.trim()?'请填写修改原因。':undefined};
  setErrors(missing);
  if(missing.title||missing.reason){requestAnimationFrame(()=>form.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus());return null;}
  const text=node.trim(),subs=text&&(isNew||!closed)?[...work.subs,isNew?{title:text,done:false,due:''}:{title:text,done:true,due:now}]:work.subs;
  return {...work,title:work.title.trim(),subs};
 }
 async function save(close:()=>void) {
  const next=ready();if(!next||saving)return;
  setSaving(true);const done=await onSave(next,isNew);setSaving(false);
  if(!done)return;
  if(isNew){allowClose.current=true;close();}else{setDraft({});setNode('');}
 }
 function go(to:Stage,close:()=>void) {
  const next=ready();
  if(next)onStage({...next,stage:base.stage},to,()=>{allowClose.current=true;close();});
 }
 function pickStage(to:Stage,close:()=>void) {
  if(!isNew&&to!==base.stage&&(to==='待验收'||to==='已完成'||base.stage==='待验收'))go(to,close);else change({stage:to});
 }
 const cell=(label:string,control:ReactNode)=><div className="wm-cell"><span>{label}</span>{control}</div>;
 const muted=(text:string)=><span className="is-none">{text}</span>;
 const stageMenu=(close:()=>void)=><WorkbenchOptionMenu label="状态" value={work.stage} disabled={choices.length<2} display={<><StageMark stage={work.stage} size={14}/>{work.stage}</>} options={choices.map(stage=>({value:stage,label:stage,icon:<StageMark stage={stage} size={14}/>}))} onSelect={stage=>pickStage(stage as Stage,close)} side="right"/>;
 const ownerText=<><span>{isNew&&work.ownerUserId===me?'自己':work.owner||'自己'}</span>{reviewers.length>0&&<small title={reviewers.join('、')}>由{reviewers.join('、')}验收</small>}</>;
 const facts=(close:()=>void)=><div className={'wm-facts'+(isNew?' is-new':'')}>
  {cell('负责人',assignable?<PersonMenu people={people} value={work.ownerUserId} name={work.owner} label={isNew?'负责人':'指派给'} display={ownerText} onSelect={one=>change({owner:one.name,ownerUserId:one.id})}/>:<div className="wm-fixed">{ownerText}</div>)}
  {cell('起止日期',<DatesMenu start={work.start} due={work.due} disabled={!own} onChange={(start,due)=>change({start:start||undefined,due})} display={<>{dates||muted('选日期')}{!isNew&&open&&work.due&&work.due<=now&&<em className={work.due<now?'is-late':undefined}>{work.due<now?'逾期':'今天到期'}</em>}</>}/>)}
  {cell('项目',<WorkbenchOptionMenu label="项目" disabled={!own} value={work.projectId??''} display={project?<span>{project.name}</span>:muted(isNew?'选项目':'不归项目')} options={[{value:'',label:'不归项目'},...projects.filter(one=>!one.ended||one.id===work.projectId).map(one=>({value:one.id,label:one.name}))]} onSelect={id=>change({projectId:id||undefined})} side="right"/>)}
  {cell('优先级',<WorkbenchOptionMenu label="优先级" disabled={!own} value={priorities[priorityIndex(work.priority)]} display={<><PriorityMark priority={work.priority}/>{priorities[priorityIndex(work.priority)]}</>} options={priorities.map(one=>({value:one,label:one,icon:<PriorityMark priority={one}/>}))} onSelect={priority=>change({priority})} side="right"/>)}
  {isNew&&cell('状态',stageMenu(close))}
 </div>;
 const top=(close:()=>void)=><section key="top" className="wm-part">
  {isNew?<label className="wm-name" htmlFor="wm-title">任务名称<em>*</em></label>:<div className="wm-stage-pick">{stageMenu(close)}</div>}
  <AutoText id="wm-title" single className="wm-title" aria-label="任务名称" aria-required="true" aria-invalid={Boolean(errors.title)} autoFocus={isNew} maxLength={200} disabled={!own} placeholder="一句话写清要做什么" value={work.title} onChange={title=>change({title})}/>
  {errors.title&&<small className="wm-field-error" role="alert">{errors.title}</small>}
  {facts(close)}
  {work.stage==='待跟进'&&<label className="wm-follow"><span>待跟进原因</span><input maxLength={30} disabled={!own} placeholder="如：等物业回复" value={work.followUp??''} onChange={event=>change({followUp:event.target.value})}/></label>}
  {!isNew&&base.ownerLeft&&!reassigned&&<small className="wm-hint is-warning">负责人已离职或没有账号，{assignable?'请重新指派。':'等上级重新指派。'}</small>}
  {!isNew&&!base.ownerLeft&&base.stage!=='已完成'&&remote&&!reviewers.length&&!reassigned&&<small className="wm-hint is-warning">{reviewNote(base)}</small>}
  {!isNew&&reassigned&&<small className="wm-hint">保存后指派给{work.owner}，任务归到{person?.department||'对方的部门'}。</small>}
  {!isNew&&!reassigned&&base.assigned&&<small className="wm-hint">{shortDate(beijingDay(base.assigned.at))} {base.assigned.by}{base.assigned.from?'从'+base.assigned.from+'换过来':'指派'}</small>}
  {base.edited&&<small className="wm-hint">{shortDate(beijingDay(base.edited.at))} {base.edited.by}改了{base.edited.changes.join('、')}：{base.edited.reason}</small>}
 </section>;
 const need=(own||work.note)&&<section key="need" className="wm-part"><h3>任务要求</h3>
  <AutoText className="wm-note" aria-label="任务要求" maxLength={5000} disabled={!own} placeholder="要做成什么样、交付什么" value={work.note} onChange={note=>change({note})}/>
  {isNew&&<KeyNodes subs={work.subs} text={node} setText={setNode} onChange={subs=>change({subs})}/>}</section>;
 const nodes=!isNew&&<Nodes key="nodes" work={base} saved={remote} text={node} setText={setNode} onSave={(subs,message)=>onNodes(base,subs,message)}/>;
 const result=base.submission&&<Review key="result" title={base.returned?'上次提交':'完成情况'} review={base.submission}/>;
 const order=(close:()=>void)=>base.returned?[top(close),<Review key="back" tinted title="退回原因" review={base.returned}/>,nodes,need,result]:closed?[top(close),result,need,nodes]:[top(close),need,nodes];
 const removable=!isNew&&own&&base.canDelete!==false&&(base.stage!=='待验收'||base.canReview!==false);
 const steps=(close:()=>void)=>isNew?<><button type="button" className="secondary-button" onClick={close}>取消</button><button type="submit" className="primary-button" disabled={saving}>创建任务</button></>
  :dirty?<><button type="button" className="secondary-button" onClick={()=>{setDraft({});setErrors({});}}>取消</button><button type="submit" className="primary-button" disabled={saving}>保存</button></>
  :base.stage==='待验收'?base.canReview!==false?<><button type="button" className="secondary-button" onClick={()=>go('处理中',close)}>退回</button><button type="button" className="primary-button" onClick={()=>go('已完成',close)}>通过</button></>
   :base.canWithdraw&&<button type="button" className="secondary-button" onClick={()=>go('处理中',close)}>撤回验收</button>
  :base.stage!=='已完成'&&(!remote||base.canLog&&base.canReview===false)&&mayMove(base,'待验收')&&<button type="button" className="primary-button" onClick={()=>go('待验收',close)}>{base.returned?'重新提交':'提交验收'}</button>;
 return <Drawer dock={false} title={isNew?'新建任务':'任务详情'} className="wm-modal" titleAction={removable&&<button type="button" className="icon-button" aria-label="删除任务" data-tooltip="删除任务" onClick={()=>setDeleting(true)}><Trash2 size={16} strokeWidth={1.75}/></button>} backLabel={backLabel} onBack={onBack} beforeClose={()=>allowClose.current||leave.request()} onClose={onClose}>{close=>{
  const buttons=steps(close),remind=!isNew&&!dirty&&base.canRemind&&onRemind;
  return <form ref={form} className="wm-task" onSubmit={event=>{event.preventDefault();void save(close);}}>
   <div className="wm-task-body">{order(close)}</div>
   {error&&<PageState error className="wm-form-error">{error}</PageState>}
   {(buttons||asksReason||remind)&&<footer className="wm-task-foot">
    {asksReason&&<label className="wm-follow"><span>修改原因<em>*</em></span><input aria-label="修改原因" aria-required="true" maxLength={200} placeholder="这不是你的任务，改内容要写原因" aria-invalid={Boolean(errors.reason)} value={work.editReason??''} onChange={event=>change({editReason:event.target.value})}/>
     {errors.reason&&<small className="wm-field-error" role="alert">{errors.reason}</small>}</label>}
    {remind&&<>{base.reminded&&<small className="wm-reminded">{remindedText(base)}</small>}<button type="button" className="secondary-button" onClick={()=>remind(base)}>{base.reminded?'再提醒':'提醒'}</button></>}
    {buttons}</footer>}
   {leave.confirmation}
   {deleting&&<DiscardChangesDialog title="删除这项任务？" description={'「'+base.title+'」和它的节点、附件将被删除，删除后无法恢复。'} cancelLabel="取消" confirmLabel="删除" disabled={saving} onCancel={()=>setDeleting(false)}
    onDiscard={async()=>{setSaving(true);const done=await onDelete(base);setSaving(false);setDeleting(false);if(done){allowClose.current=true;close();}}}/>}
  </form>;}}</Drawer>;
}
