import {Suspense,lazy,useContext,useEffect,useRef,useState} from 'react';
import {removeProject} from './removeProject';
import {fetchJson,fetchProjectInstructions,updateProjectInstructions,workspaceHeaders} from '../api';
import {fileGlyph,LibraryIcon} from '../components/FileIcons';
import {ProjectMark} from '../components/ProjectMark';
import {DiscardChangesDialog} from '../components/Interaction';
import {toast} from '../components/Toaster';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {MessageCircle,MoreHorizontal,Palette,Pencil,Upload,X} from '../icons';
import {NavIcon} from '../components/NavIcon';
import {taskTitle} from '../taskPresentation';
import type {Conversation,Project,ProjectInstructions,TaskItem} from '../types';
import {RenameChat} from './chatMenu';
import {fileName,formatOf} from './fileFacts';
import type {FileVersion} from './fileVersions';
import {addProjectFile} from './libraryUpload';
import {beijingDay,daysBetween} from '../workbenches/workManagementProgress';
import {List,Marks,nearDay,Note,Tool,Topics,type Topic} from './projectParts';
import {TeamDrop} from './teamShare';
import TeamProjectPage,{ACCEPT,type TeamProps} from './TeamProjectPage';

const FilePreview=lazy(()=>import('./ProjectFile')),ProjectLook=lazy(()=>import('../components/ProjectLook'));
export type ProjectPageProps={project:Project;owner:string;chats:Conversation[];tasks:TaskItem[];onChat:(id:string)=>void;onTask:(task:TaskItem)=>void;onLibrary?:(project:string)=>void;
  onChange:(project:Project,changes:Pick<Project,'icon'|'color'|'removed'>&{title?:string})=>Promise<Project>;onUse:(files:FileVersion[])=>void;onLost:(error:unknown)=>boolean;/** 新开一段聊天，直接问这一句 */onAsk:(text:string,files?:FileVersion[])=>void;/** 团队项目才用得上 */teamwork?:Omit<TeamProps,'me'>};
const short=(text:string)=>text.length>12?text.slice(0,12)+'…':text;

const tone=(task:TaskItem)=>task.plan_ready||task.status==='waiting'?'wait':task.status==='review'?'review':task.status==='failed'||task.status==='blocked'?'bad':task.status==='running'?'run':'idle';
const rank={review:0,wait:1,bad:2,run:3,idle:4};

/** 给 AI 的说明：只在这个项目里照着做 */
function Notes({project,owner}:{project:string;owner:string}) {
  const [value,setValue]=useState<ProjectInstructions|null>(null),[failed,setFailed]=useState(false),[turn,setTurn]=useState(0);
  useEffect(()=>{const stop=new AbortController();setFailed(false);
    fetchProjectInstructions(project,stop.signal,owner).then(setValue).catch(()=>{if(!stop.signal.aborted)setFailed(true);});return()=>stop.abort();},[project,owner,turn]);
  return <Note text={value&&(value.source==='project'?value.content??'':'')} can max={16000} failed={failed} onRetry={()=>setTurn(turn+1)} hint="写下这个项目的叫法、格式和要注意的，AI 在这个项目里都会照着做。" onSave={async text=>{
    try{setValue(await updateProjectInstructions(project,{revision:value!.revision,content:text||null},owner));return true;}
    catch(error){if((error as {status?:number}).status===409){setTurn(turn+1);toast('别处刚改过，已经读到最新的，再存一次就好',{tone:'error'});}else toast('没有存上，再试一次',{tone:'error'});return false;}}}/>;
}

/** 从第一次聊到今天：聊天和文件落在各自那天 */
function Timeline({talks,files,onChat,onFile}:{talks:Conversation[];files:FileVersion[];onChat:(id:string)=>void;onFile:(file:FileVersion)=>void}) {
  const today=beijingDay(new Date()),items=[...talks.filter(row=>row.last_message_at).map(row=>({id:row.id,day:beijingDay(row.last_message_at!),name:row.title,kind:'聊天',icon:<MessageCircle size={16}/>,go:()=>onChat(row.id)})),
    ...files.map(row=>({id:row.id,day:beijingDay(row.created_at),name:fileName(row.path),kind:row.kind==='artifact'?'AI 做的文件':'传的文件',icon:<LibraryIcon name={fileGlyph(formatOf(row))} size={16}/>,go:()=>onFile(row)}))];
  // 都在同一天时排不开，不画
  if(items.length<3||items.every(item=>item.day===items[0].day))return null;
  const from=items.reduce((first,item)=>item.day<first?item.day:first,today),days=Math.max(1,daysBetween(from,today));
  return <section className="project-page__go"><div className="project-page__sum"><b>{[talks.length?`聊了 ${talks.length} 次`:'',files.length?`${files.length} 份文件`:''].filter(Boolean).join('，')}</b></div>
    <Marks marks={items.map(item=>({id:item.id,at:daysBetween(from,item.day)/days*100,name:item.name,about:`${item.kind}，${item.day===today?'今天':item.day.slice(5)}`,face:<span className="project-marks__face">{item.icon}</span>,go:item.go}))}/>
    <div className="project-page__line"/><div className="project-page__ends"><span>{from===today?'今天':from.slice(5)}</span>{from!==today&&<span>今天</span>}</div></section>;
}

/** 项目页：一个项目的聊天、在做的事、资料和给 AI 的说明放在一处，下面的输入框说一句就归到这里 */
export default function ProjectPage(props:ProjectPageProps) {
  const {project,chats,owner,teamwork,onChat,onAsk}=props,talks=chats.filter(row=>row.project_id===project.id&&!row.archived&&!row.origin_conversation_id).sort((a,b)=>(b.last_message_at??'').localeCompare(a.last_message_at??''));
  return project.team_id&&teamwork?<TeamProjectPage {...teamwork} me={owner} project={project} talks={talks} onChat={onChat} onAsk={text=>onAsk(text)}/>:<OwnProjectPage {...props} talks={talks}/>;
}
function OwnProjectPage({project,owner,talks,tasks,onChat,onTask,onLibrary,onChange,onUse,onLost,onAsk}:ProjectPageProps&{talks:Conversation[]}) {
  const [files,setFiles]=useState<FileVersion[]|null>(null),[reading,setReading]=useState<FileVersion|null>(null),[panel,setPanel]=useState<'name'|'look'|'remove'|null>(null);
  const head=useRef<HTMLElement>(null),mine=project.owner_id===owner;
  // 没有资料库权限的人读文件会被拒绝，不读，也不显示「资料」
  const canRead=!!onLibrary,[turn,setTurn]=useState(0),[adding,setAdding]=useState(0),picker=useRef<HTMLInputElement>(null);
  useEffect(()=>{if(!canRead)return;const stop=new AbortController();
    fetchJson<FileVersion[]>('/api/ai-files?'+new URLSearchParams({project_id:project.id,limit:'100'}),{signal:stop.signal,headers:workspaceHeaders(owner)}).then(rows=>{
      const seen=new Set<string>();
      setFiles([...rows].filter(row=>row.project_id===project.id).sort((a,b)=>b.created_at.localeCompare(a.created_at)).filter(row=>{const key=row.family??row.id;return !seen.has(key)&&seen.add(key);}));
    }).catch(error=>{if(!stop.signal.aborted&&!onLost(error))setFiles([]);});return()=>stop.abort();},[project.id,owner,onLost,canRead,turn]);
  const add=async(chosen:File[])=>{for(const file of chosen){setAdding(n=>n+1);try{await addProjectFile(project.id,file,owner);toast(`「${file.name}」传好了`);setTurn(n=>n+1);}catch(error){if(!onLost(error))toast(`「${file.name}」没有传上：${(error as Error).message}`,{tone:'error'});}finally{setAdding(n=>n-1);}}};
  const offer=useContext(TeamDrop),canAdd=canRead&&mine,adder=useRef(add);adder.current=add;
  useEffect(()=>{if(!canAdd)return;offer?.(chosen=>void adder.current(chosen));return()=>offer?.(null);},[offer,canAdd]);
  const works=tasks.filter(row=>row.project_id===project.id&&!['completed','stopped'].includes(row.status)).sort((a,b)=>rank[tone(a)]-rank[tone(b)]);
  const fresh=files?.[0],topics:Topic[]=[
    ...(talks[0]?[{text:`接着聊：${short(talks[0].title)}`,go:()=>onChat(talks[0].id)}]:[]),
    ...(fresh?[{text:`讲讲「${short(fileName(fresh.path))}」的重点`,go:()=>onAsk('讲讲这份文件的重点',[fresh])}]:[]),
    ...(talks.length?['聊过的里面还有哪些没定','列一下接下来要做的']:['这个项目从哪里开始','把要做的事列个清单','写一段项目介绍']).map(text=>({text,go:()=>onAsk(text)}))];
  return <article className="project-page"><header ref={head}><ProjectMark icon={project.icon} color={project.color} size={40/* ds-allow: 尺寸照定稿 */}/>
      <div><h1>{project.title}</h1><p>只有你能看</p></div>
      {(mine||onLibrary)&&<WorkbenchOptionMenu className="project-page__more" label="项目设置" value="" display={<MoreHorizontal size={22}/>} options={[...(mine?[{value:'name',label:'改名',icon:<Pencil size={20}/>},{value:'look',label:'图标和颜色',icon:<Palette size={20}/>}]:[]),...(onLibrary?[{value:'library',label:'在资料库里看',icon:<NavIcon name="library"/>}]:[]),...(mine?[{value:'remove',label:'移除项目',icon:<X size={20}/>}]:[])]}
        onSelect={value=>{if(value==='library')onLibrary?.(project.id);else setPanel(value as 'name');}}/>}</header>
    {(files||!canRead)&&<Timeline talks={talks} files={files??[]} onChat={onChat} onFile={setReading}/>}
    <Topics topics={topics}/>
    {works.length>0&&<List title="AI 在做的事" rows={works} none="">{row=><button type="button" key={row.id} onClick={()=>onTask(row)}><i data-tone={tone(row)}/><b>{taskTitle(row)}</b><time>{nearDay(row.created_at)}</time></button>}</List>}
    <List title="聊天" rows={talks} none="还没有。在下面问一句，就会留在这里。">{row=><button type="button" key={row.id} onClick={()=>onChat(row.id)}><MessageCircle size={20}/><b>{row.title}</b>{row.last_message_at&&<time>{nearDay(row.last_message_at)}</time>}</button>}</List>
    {canRead&&<List title="资料" rows={files} none={canAdd?'还没有。传上来的都放在这里，提问时带上就行。':'还没有。'} tools={canAdd&&<><Tool label={adding?'正在传':'传文件'} icon={adding?<i className="pane-spin" aria-hidden="true"/>:<Upload size={18}/>} onClick={()=>{if(!adding)picker.current?.click();}}/><input ref={picker} type="file" multiple hidden accept={ACCEPT} aria-label="选择项目资料" onChange={event=>{void add([...event.target.files??[]]);event.target.value='';}}/></>}>{row=><button type="button" key={row.id} onClick={()=>setReading(row)}><LibraryIcon name={fileGlyph(formatOf(row))}/><b>{fileName(row.path)}</b><em>{row.kind==='artifact'?'AI 做的':'传的'}</em><time>{nearDay(row.created_at)}</time></button>}</List>}
    {mine&&<Notes key={project.id} project={project.id} owner={owner}/>}
    {panel==='name'&&<RenameChat title={project.title} anchor={()=>head.current?.querySelector('summary')??null} onClose={()=>setPanel(null)} onSave={async title=>{if(title===project.title)return true;try{await onChange(project,{title});toast('名字改好了');return true;}catch{toast('没有改成，再试一次',{tone:'error'});return false;}}}/>}
    {panel==='look'&&<Suspense fallback={null}><ProjectLook project={project} anchor={()=>head.current?.querySelector('.project-mark')??null} onPick={onChange} onClose={()=>setPanel(null)}/></Suspense>}
    {panel==='remove'&&<DiscardChangesDialog at={head.current?.querySelector('summary')??head.current} title={`移除「${project.title}」？`} description="聊天和文件都会留着，只是不再归到这个项目。" cancelLabel="取消" confirmLabel="移除" onCancel={()=>setPanel(null)} onDiscard={()=>{setPanel(null);void removeProject(project,onChange);}}/>}
    {reading&&<Suspense fallback={null}><FilePreview file={reading} owner={owner} onLost={onLost} onUse={onUse} onClose={()=>setReading(null)}/></Suspense>}
  </article>;
}
