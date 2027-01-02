// 团队项目页：进度条、你可能想聊、我的聊天、项目资料、给 AI 的说明。任务在待办里，这里不重复列。
import {lazy,Suspense,useCallback,useContext,useEffect,useRef,useState} from 'react';
import {addTeamProjectFile,fetchTeamProjectPage,removeTeamProjectFile,restoreTeamProjectFile,saveTeamProjectNote,saveTeamProjectWriters,saveWorkManagementProject,teamProjectFileUrl,type TeamProjectFile,type TeamProjectPage as Page} from '../api';
import {fileGlyph,LibraryIcon} from '../components/FileIcons';
import {DiscardChangesDialog} from '../components/Interaction';
import {NavIcon} from '../components/NavIcon';
import {Panel} from '../components/Pop';
import {ProjectMark,projectLook} from '../components/ProjectMark';
import {toast} from '../components/Toaster';
import {UserAvatar} from '../components/UserAvatar';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {Check,ChevronRight,CircleCheck,Download,MessageCircle,MoreHorizontal,Palette,Pencil,Upload,UsersRound,X} from '../icons';
import {dueText,type TeamState} from '../teamState';
import {TeamDrop} from './teamShare';
import type {Conversation,Project} from '../types';
import type {ProjectAsk} from '../workbenches/projectAsk';
import {addDays,beijingDay,daysBetween} from '../workbenches/workManagementProgress';
import {WORK_SAVED} from '../workbenches/workSaved';
import {formatOf,useFiles,type Openable} from './openable';
import {List,Marks,nearDay,Note,Tool,Topics,type Mark,type Topic} from './projectParts';

const ProjectLook=lazy(()=>import('../components/ProjectLook'));
export const ACCEPT='.png,.jpg,.jpeg,.webp,.gif,.bmp,.pdf,.docx,.xlsx,.pptx,.html,.md,.txt,.csv,.zip';
export type TeamProps={team:TeamState|null;me:string;myAvatar?:number|null;/** 去待办里看这个项目 */onBoard:(project:string)=>void;onEdit:(ask:ProjectAsk)=>void;onLook:(project:string,look:Pick<Project,'icon'|'color'>)=>Promise<void>};
const failed=(error:unknown)=>toast((error as Error).message||'没有成功，再试一次',{tone:'error'});
const quoted=(title:string)=>title.length>14?title.slice(0,14)+'…':title;

export default function TeamProjectPage({project,team,me,myAvatar,talks,onChat,onAsk,onBoard,onEdit,onLook}:TeamProps&{project:Project;talks:Conversation[];onChat:(id:string)=>void;onAsk:(text:string)=>void}) {
  const id=project.team_id!,row=team?.projects.find(item=>item.id===id),tasks=(team?.tasks??[]).filter(task=>task.project_id===id);
  const [page,setPage]=useState<Page|null>(null),[lost,setLost]=useState(false),[turn,setTurn]=useState(0),[panel,setPanel]=useState<'look'|'end'|'writers'|null>(null),[removing,setRemoving]=useState<TeamProjectFile|null>(null),[adding,setAdding]=useState(0);
  const head=useRef<HTMLElement>(null),list=useRef<HTMLDivElement>(null),picker=useRef<HTMLInputElement>(null),[viewer,open]=useFiles();
  useEffect(()=>{const stop=new AbortController();setLost(false);fetchTeamProjectPage(id,stop.signal).then(setPage).catch(()=>{if(!stop.signal.aborted)setLost(true);});return()=>stop.abort();},[id,turn]);
  useEffect(()=>{const again=()=>setTurn(number=>number+1);window.addEventListener(WORK_SAVED,again);return()=>window.removeEventListener(WORK_SAVED,again);},[]);
  const today=beijingDay(new Date()),leads=row?row.owner_user_id===me:false,look=row?projectLook(row.id,row):{icon:project.icon,color:project.color};
  const undone=tasks.filter(task=>task.stage!=='已完成'),done=tasks.length-undone.length,late=undone.filter(task=>task.stage!=='待验收'&&task.due&&task.due<today).sort((a,b)=>a.due!.localeCompare(b.due!)),week=undone.filter(task=>task.due&&task.due>=today&&task.due<=addDays(today,6));

  const end=async(ended:boolean)=>{
    if(!row)return;
    const change=async(from:typeof row,to:boolean)=>{const state=await saveWorkManagementProject({id:from.id,name:from.name,ownerUserId:from.owner_user_id??undefined,start:from.start,end:from.end,ended:to,revision:from.revision,icon:from.icon??undefined,color:from.color??undefined});window.dispatchEvent(new Event(WORK_SAVED));return state.projects.find(item=>item.id===from.id);};
    try{const saved=await change(row,ended);toast(ended?`已结束「${row.name}」`:'已重新打开',{tone:'success',...(ended&&saved?{action:{label:'撤销',onClick:()=>void change(saved,false).catch(failed)}}:{})});}catch(error){failed(error);window.dispatchEvent(new Event(WORK_SAVED));}
  };
  const edit=()=>row&&onEdit({form:{id:row.id,name:row.name,owner:row.owner_name,ownerUserId:row.owner_user_id??undefined,start:row.start,end:row.end,ended:row.ended,revision:row.revision,icon:row.icon??undefined,color:row.color??undefined},people:team!.people,names:team!.projects.filter(item=>item.id!==id).map(item=>item.name)});
  const add=async(files:File[])=>{for(const file of files){setAdding(number=>number+1);try{setPage(await addTeamProjectFile(id,file));toast(`「${file.name}」传好了，项目里的人都能看`);}catch(error){toast(`「${file.name}」没有传上：${(error as Error).message}`,{tone:'error'});}finally{setAdding(number=>number-1);}}};
  const offer=useContext(TeamDrop),canAdd=!!page?.can_add,adder=useRef(add);adder.current=add;
  useEffect(()=>{if(!canAdd)return;offer?.(files=>void adder.current(files));return()=>offer?.(null);},[offer,canAdd]);
  const remove=async(file:TeamProjectFile)=>{try{setPage(await removeTeamProjectFile(id,file.id));toast(`已删除「${file.name}」`,{action:{label:'撤销',onClick:()=>void restoreTeamProjectFile(id,file.id).then(setPage).catch(failed)}});}catch(error){failed(error);setTurn(turn+1);}};
  const openable=(file:TeamProjectFile):Openable=>{const src=teamProjectFileUrl(id,file.id);return {id:file.id,name:file.name,size:file.size,image:file.image,src,download:src+'?download=true',view:file.name.toLowerCase().endsWith('.zip')?undefined:src+'/preview?reader=pages'};};
  const save=useCallback(async(text:string)=>{
    try{setPage(await saveTeamProjectNote(id,page!.note.revision,text));return true;}
    catch(error){failed(error);if((error as {status?:number}).status===409)fetchTeamProjectPage(id).then(setPage).catch(()=>{});return false;}
  },[id,page]);

  const topics:Topic[]=[...(late.length?[`「${quoted(late[0].title)}」卡在哪了`]:[]),...(week.length?['这周要交什么']:[]),...(tasks.length?[undone.length?leads?'写一段进度发给领导':'我手上还有哪几件':'写一份项目总结',...(late.length?[]:['现在进展怎么样']),'接下来先做哪件']:['这个项目可以拆成哪些事','帮我排一个时间表','写一段项目介绍'])].map(text=>({text,go:()=>onAsk(text.startsWith('「')?`「${late[0].title}」卡在哪了`:text)}));
  const mayEdit=!!row?.can_edit;
  return <article className="project-page"><header ref={head}><ProjectMark {...look} size={40/* ds-allow: 尺寸照定稿 */}/>
      <div><h1>{row?.name??project.title}</h1><p>团队项目{row&&(row.ended?'，已结束':leads?'，负责人是你':row.owner_name?`，负责人是${row.owner_name}`:'，还没有负责人')}</p></div>
      {row&&<WorkbenchOptionMenu className="project-page__more" label="项目设置" value="" display={<MoreHorizontal size={22}/>} options={[...(mayEdit&&!row.ended?[{value:'edit',label:'编辑项目',icon:<Pencil size={20}/>}]:[]),{value:'look',label:'图标和颜色',icon:<Palette size={20}/>},{value:'board',label:'在待办里看',icon:<NavIcon name="todo"/>},...(mayEdit?[{value:'end',label:row.ended?'重新打开':'结束项目',icon:<CircleCheck size={20}/>}]:[])]}
        onSelect={value=>{if(value==='edit')edit();else if(value==='board')onBoard(id);else if(value==='end'&&row.ended)void end(false);else setPanel(value as 'look');}}/>}</header>
    {row&&<Progress row={row} tasks={tasks} done={done} today={today} me={me} myAvatar={myAvatar} faces={page?.faces??{}} onBoard={()=>onBoard(id)}/>}
    <Topics topics={topics}/>
    <List title="我的聊天" note="只有你能看" rows={talks} none="还没有。在下面问一句，就会留在这里。">{chat=><button type="button" key={chat.id} onClick={()=>onChat(chat.id)}><MessageCircle size={20}/><b>{chat.title}</b>{chat.last_message_at&&<time>{nearDay(chat.last_message_at)}</time>}</button>}</List>
    <div ref={list} className="project-page__files"><List title="项目资料" note="项目里的人都能看" rows={page?.files??(lost?[]:null)} none={lost?'没有读出来，刷新页面再试一次。':page?.can_add?'还没有。传上来的文件，大家在聊天里提问时，AI 也会看。':'还没有。'} tools={page?.can_add&&<><Tool label={adding?'正在传':'传文件'} icon={adding?<i className="pane-spin" aria-hidden="true"/>:<Upload size={18}/>} onClick={()=>{if(!adding)picker.current?.click();}}/><input ref={picker} type="file" multiple hidden accept={ACCEPT} aria-label="选择项目资料" onChange={event=>{void add([...event.target.files??[]]);event.target.value='';}}/></>}>
      {file=><div key={file.id} className="project-page__file" data-file={file.id}><button type="button" onClick={()=>open(openable(file),page!.files.map(openable))}><LibraryIcon name={fileGlyph(formatOf(file.name))}/><b title={file.name}>{file.name}</b><em>{file.mine?'你':file.by}</em><time>{nearDay(file.at)}</time></button>
        <WorkbenchOptionMenu className="project-page__file-more" label={file.name+'：更多'} value="" display={<MoreHorizontal size={18}/>} options={[{value:'get',label:'下载',icon:<Download size={20}/>},...(file.can_delete?[{value:'remove',label:'删除',icon:<X size={20}/>}]:[])]}
          onSelect={value=>{if(value==='remove'){setRemoving(file);return;}const link=document.createElement('a');link.href=teamProjectFileUrl(id,file.id)+'?download=true';link.download=file.name;link.click();}}/></div>}</List></div>
    {(!page||page.can_write||page.note.text)&&<Note text={page?page.note.text:null} can={!!page?.can_write} max={12000} failed={lost} onRetry={()=>setTurn(turn+1)} about={page?.note.text?`${page.note.by}写的，${nearDay(page.note.at!)}`:undefined}
      hint="写下这个项目的叫法、格式和要注意的，大家在这个项目里聊天，AI 都会照着做。" tools={page?.leads&&<Tool label="谁能写" icon={<UsersRound size={18}/>} onClick={()=>setPanel('writers')}/>} onSave={save}/>}
    {panel==='writers'&&page&&<Writers page={page} onClose={()=>setPanel(null)} onSave={async people=>{try{setPage(await saveTeamProjectWriters(id,people));}catch(error){failed(error);}}}/>}
    {panel==='look'&&row&&<Suspense fallback={null}><ProjectLook project={{...project,...look}} anchor={()=>head.current?.querySelector('.project-mark')??null} onPick={async(from,next)=>{await onLook(id,next);return {...from,...next};}} onClose={()=>setPanel(null)}/></Suspense>}
    {panel==='end'&&row&&<DiscardChangesDialog at={head.current?.querySelector('summary')??head.current} title={`结束「${row.name}」？`} description={`${undone.length?`还有 ${undone.length} 件没做完。`:''}任务都留着，之后在「已结束」里可以重新打开。`} cancelLabel="取消" confirmLabel="结束" onCancel={()=>setPanel(null)} onDiscard={()=>{setPanel(null);void end(true);}}/>}
    {removing&&<DiscardChangesDialog at={list.current?.querySelector(`[data-file="${removing.id}"] summary`)??list.current} title={`删除「${removing.name}」？`} description="项目里的人都看不到它了，AI 也不再参考。" cancelLabel="取消" confirmLabel="删除" onCancel={()=>setRemoving(null)} onDiscard={()=>{setRemoving(null);void remove(removing);}}/>}
    {viewer}
  </article>;
}

function Progress({row,tasks,done,today,me,myAvatar,faces,onBoard}:{row:TeamState['projects'][number];tasks:TeamState['tasks'];done:number;today:string;me:string;myAvatar?:number|null;faces:Record<string,number|null>;onBoard:()=>void}) {
  const dated=tasks.filter(task=>task.stage!=='已完成'&&task.due),from=[row.start,...dated.map(task=>task.due!)].reduce((a,b)=>a<b?a:b),to=row.end>today||row.ended?row.end:today,days=daysBetween(from,to)+1;
  const at=(day:string)=>Math.min(100,(daysBetween(from,day)+.5)/days*100),now=Math.max(0,Math.min(100,at(today))),inside=today>=from&&today<=to,behind=dated.filter(task=>task.due!<=today).length,black=!tasks.length?0:behind?now*done/(done+behind):done===tasks.length?100:now,left=daysBetween(today,row.end);
  const marks:Mark[]=dated.map(task=>{const late=task.stage!=='待验收'&&task.due!<today,name=task.owner_user_id===me?'你':task.owner_name||'没人负责';
    return {id:task.id,at:at(task.due!),name:task.title,late,about:`${name}，${task.stage==='待验收'?task.can_review?'等你验收':'等验收':late?`${task.due!.slice(5)} 到期，${dueText(task.due)}`:`${task.due!.slice(5)} 到期`}`,
      face:<UserAvatar className="project-marks__face" user={{id:task.owner_user_id??'none',display_name:task.owner_name||'?',avatar_id:task.owner_user_id===me?myAvatar??faces[me]:faces[task.owner_user_id??'']}}/>};});
  return <section className="project-page__go" data-bare={!marks.length||undefined}><button type="button" className="project-page__sum" aria-label={`做完 ${done} / ${tasks.length} 件，去待办里看`} onClick={onBoard}><b>{tasks.length?`做完 ${done} / ${tasks.length} 件`:'还没有任务'}</b><small>{row.ended?'已结束':left>0?`还有 ${left} 天`:left===0?'今天到期':`过了 ${-left} 天`}<ChevronRight size={16}/></small></button>
    {marks.length>0&&<Marks marks={marks}/>}
    <div className="project-page__bar"><span>{behind>0&&<u style={{width:now+'%'}}/>}{black>0&&<s style={{width:black+'%'}}/>}</span>{inside&&<q style={{left:now+'%'}}/>}</div>
    <div className="project-page__ends"><span>{from.slice(5)}</span>{inside&&now>9&&now<91&&<b style={{left:now+'%'}}>今天</b>}<span>{to.slice(5)}</span></div></section>;
}

/** 谁能一起写说明：只有项目负责人能加能去掉，点一下就生效 */
function Writers({page,onSave,onClose}:{page:Page;onSave:(people:string[])=>Promise<void>;onClose:()=>void}) {
  const [busy,setBusy]=useState('');
  return <Panel title="谁能一起写" width={300} onClose={onClose} className="project-writers"><p>{page.members.length?'你一直能写。勾上的人也能改这份说明。':'这个项目里还没有别人的任务。任务分给谁，就能在这里加谁。'}</p>
    {page.members.length>0&&<div role="group" aria-label="谁能一起写">{page.members.map(person=><button key={person.id} type="button" role="checkbox" aria-checked={person.writes} disabled={!!busy} onClick={async()=>{setBusy(person.id);await onSave(page.members.filter(item=>item.id===person.id?!item.writes:item.writes).map(item=>item.id));setBusy('');}}><UserAvatar className="project-writers__face" user={{id:person.id,display_name:person.name,avatar_id:person.avatar_id}}/><span>{person.name}</span><i>{person.writes&&<Check size={16}/>}</i></button>)}</div>}</Panel>;
}
