// 新建、编辑团队项目：和新建任务同一张卡，从底部输入框长出来。
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {useCardState} from '../chat/heldCard';
import {useCardShape} from '../chat/cardMotion';
import {ArrowUp,AskArrow,ChevronDown} from '../icons';
import {saveWorkManagementProject} from '../api';
import {DiscardChangesDialog} from '../components/Interaction';
import ProjectLook from '../components/ProjectLook';
import {ProjectMark,projectLook} from '../components/ProjectMark';
import {toast} from '../components/Toaster';
import {UserAvatar} from '../components/UserAvatar';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import type {CurrentUser} from '../types';
import {DayMenu} from './workManagementDates';
import {arrival,dayLabel,WORK_SAVED} from './workManagementShared';
import {sayProject,startProject} from './projectSay';
import type {ProjectAsk} from './projectAsk';
import '../chat/chatWork.css';
import './workManagementTask.css';
import './arrangeCard.css';


export default function ProjectCard({ask,me,onAsk,onClose}:{ask:ProjectAsk;me:CurrentUser;/** 没有聊天时不给 */onAsk?:(text:string)=>void;/** 存好了带 true */onClose:(saved?:boolean)=>void}) {
 const [first]=useState(()=>ask.said?startProject(ask.form,ask.said,ask.people,me):ask.form),[form,setForm]=useCardState(ask,'form',()=>first),[line,setLine]=useState(''),[busy,setBusy]=useState(false),[failed,setFailed]=useState(''),[leaving,setLeaving]=useState(false),[look,setLook]=useState(false);
 const box=useRef<HTMLElement>(null),name=useRef<HTMLTextAreaElement>(null),mark=useRef<HTMLButtonElement>(null),fly=useCardShape(box);
 const title=form.name.trim(),late=Boolean(form.end&&form.end<form.start),taken=ask.names.includes(title),ready=Boolean(title&&form.end)&&!late&&!taken,shape=projectLook(form.id??'new',form);
 useEffect(()=>{if(!ask.form.id&&matchMedia('(hover:hover)').matches)name.current?.focus({preventScroll:true});else box.current?.focus({preventScroll:true});},[ask]);
 useLayoutEffect(()=>{setFailed('');},[form]);
 const cancel=()=>{if(busy)return;if(JSON.stringify(form)===JSON.stringify(first))onClose();else setLeaving(true);};
 const save=async()=>{
  if(!ready||busy)return;setBusy(true);
  try{
   const before=new Set(ask.form.id?[ask.form.id]:[]),state=await saveWorkManagementProject({...form,name:title,...(form.id?{}:shape)});
   const made=form.id??state.projects.filter(item=>item.name===title&&!before.has(item.id)).at(-1)?.id;
   if(made){arrival.project=made;fly(`[data-project="${CSS.escape(made)}"]`);}
   window.dispatchEvent(new Event(WORK_SAVED));toast(form.id?'已保存':`已新建「${title}」`,{tone:'success'});onClose(true);
  }catch(reason){setFailed('没有保存：'+(reason as Error).message);setBusy(false);if((reason as {status?:number}).status===409)window.dispatchEvent(new Event(WORK_SAVED));}
 };
 const say=()=>{const text=line.trim();if(!text)return;const next=sayProject(form,text,ask.people,me);if(!next){toast('没听明白要改什么，换个说法试试',{tone:'info'});return;}setForm(next);setLine('');};
 const day=(key:'start'|'end',label:string)=><div><dt>{label}</dt><dd data-menu-end><DayMenu label={label+'日期'} value={form[key]} onChange={date=>setForm(old=>({...old,[key]:date}))} display={<><span data-empty={!form[key]||undefined}>{form[key]?dayLabel(form[key]):'选日期'}</span><ChevronDown size={16} aria-hidden="true"/></>}/></dd></div>;
 const face=(id:string|undefined,display:string)=><UserAvatar className="arrange__face" user={{id:id??'none',display_name:display||'同',avatar_id:id===me.id?me.avatar_id:ask.people.find(item=>item.id===id)?.avatar_id??null}}/>;
 return <section ref={box} tabIndex={-1} className="hand-off arrange project-card" role="dialog" aria-label={form.id?'编辑项目':'新建项目'} onKeyDown={event=>{
   if(event.nativeEvent.isComposing||event.defaultPrevented)return;
   if(event.key==='Escape'){event.preventDefault();event.stopPropagation();cancel();}}}>
  <div className="hand-off__card">
   <div className="project-card__head"><button ref={mark} type="button" aria-label="换图标" data-tooltip="换图标" disabled={busy} onClick={()=>setLook(true)}><ProjectMark {...shape} size={26/* ds-allow: 尺寸照定稿 */}/></button>
    <textarea ref={name} rows={1} maxLength={60} placeholder="项目名称" aria-label="项目名称" value={form.name} disabled={busy} onKeyDown={event=>{if(event.key==='Enter'&&!event.nativeEvent.isComposing){event.preventDefault();void save();}}} onChange={event=>setForm({...form,name:event.target.value.replace(/\n/g,'')})}/></div>
   <dl><div><dt>负责人</dt><dd data-menu-end><WorkbenchOptionMenu label="负责人" value={form.ownerUserId??''} className="arrange__pick" disabled={busy} display={<>{face(form.ownerUserId,form.owner)}<span>{form.ownerUserId===me.id?'我':form.owner||'选人'}</span><ChevronDown size={16} aria-hidden="true"/></>}
      options={ask.people.map(person=>({value:person.id,label:person.id===me.id?`我（${person.name}）`:person.name,icon:face(person.id,person.name),description:person.department||undefined}))} onSelect={id=>setForm({...form,ownerUserId:id,owner:ask.people.find(person=>person.id===id)?.name??''})}/></dd></div>
    {day('start','开始')}{day('end','结束')}</dl>
   {(late||taken||failed)&&<p role="alert" className="project-card__bad">{late?'结束要晚于开始':taken?'已经有叫这个名字的项目了':failed}</p>}
   <footer><button type="button" className="secondary-button" disabled={busy} onClick={cancel}>取消</button><button type="button" className="primary-button" disabled={!ready||busy} onClick={()=>void save()}>{busy?'正在保存':form.id?'保存':'新建项目'}</button></footer>
  </div>
  <div className="hand-off__row"><label data-on={line.trim()?'':undefined}><input type="text" enterKeyHint="send" aria-label="说一句，填进卡片" placeholder={form.id?'比如：往后推一周':'比如：下月底前做完'} maxLength={200} value={line} disabled={busy} onChange={event=>setLine(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'&&!event.nativeEvent.isComposing){event.preventDefault();say();}}}/>
    <button type="button" aria-label="填进卡片" disabled={!line.trim()} onClick={say}><ArrowUp size={18}/></button></label>
   {onAsk&&<button type="button" disabled={busy} onClick={()=>onAsk(line.trim())}><AskArrow size={20} aria-hidden="true"/>去提问</button>}</div>
  {look&&<ProjectLook project={{id:'',title:'',revision:0,...shape}} anchor={()=>mark.current} onPick={async(row,next)=>{setForm(old=>({...old,...next}));return {...row,...next};}} onClose={()=>setLook(false)}/>}
  {leaving&&<DiscardChangesDialog title="改动还没保存" description="" confirmLabel="放弃改动" cancelLabel="返回" onCancel={()=>setLeaving(false)} onDiscard={()=>{setLeaving(false);onClose();}}/>}
 </section>;
}
