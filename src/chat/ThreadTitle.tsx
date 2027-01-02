import {useRef,useState,type ReactNode} from 'react';
import type {ConversationUpdate} from '../api';
import {Archive,FolderPlain,Info,Pencil,Pin} from '../icons';
import {projectChoices,RenameChat} from './chatMenu';
import {toast} from '../components/Toaster';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import type {Project} from '../types';

/** 聊天标题：点开置顶、改名、归到项目、看资料和用量、归档。 */
export function ThreadTitle({title,pinned,projects,projectId,locked,onChange,onNewProject,facts}:{title:string;pinned:boolean;projects:Project[];projectId:string|null;locked:boolean;
  onChange:(changes:ConversationUpdate)=>Promise<boolean>;onNewProject:()=>void;facts:(anchor:()=>Element|null,close:()=>void)=>ReactNode}){
  const root=useRef<HTMLSpanElement>(null),[panel,setPanel]=useState<'name'|'facts'|null>(null),[busy,setBusy]=useState(false);
  const anchor=()=>root.current?.querySelector('summary')??null,close=()=>setPanel(null);
  const change=async(changes:ConversationUpdate,said:string,undo?:ConversationUpdate)=>{
    setBusy(true);
    try{if(await onChange(changes)){toast(said,undo?{action:{label:'撤销',onClick:()=>void onChange(undo).catch(()=>{})}}:{});return true;}}
    catch{toast('没有改成，再试一次',{tone:'error'});}
    finally{setBusy(false);}
    return false;
  };
  const pick=(value:string)=>{
    if(value==='pin')void change({pinned:!pinned},pinned?'已取消置顶':'已置顶');
    else if(value==='name')setPanel('name');
    else if(value==='facts')setPanel('facts');
    else if(value==='archive')void change({archived:true},'已归档，在「归档的聊天」里能找回',{archived:false});
    else if(value==='new')onNewProject();
    else if(value==='out'){if(projectId)void change({project_id:null},'已移出项目',{project_id:projectId});}
    else void change({project_id:value},`已归到「${projects.find(row=>row.id===value)?.title}」`,{project_id:projectId});
  };
  return <span ref={root}><WorkbenchOptionMenu className="thread-title" align={matchMedia('(min-width: 768px)').matches?'r':undefined} label={`${title}，点开改名、归到项目或归档`} value={projectId??'out'} disabled={busy} onSelect={pick} display={<>{title}</>}
    options={[{value:'pin',label:pinned?'取消置顶':'置顶',icon:<Pin size={20}/>},{value:'name',label:'改名',icon:<Pencil size={20}/>},
      {value:'project',label:'归到项目',icon:<FolderPlain size={20}/>,swap:true,disabled:locked,title:locked?'AI 做完以后可以归到项目':undefined,children:projectChoices(projects)},
      {value:'facts',label:'资料和用量',icon:<Info size={20}/>},{value:'archive',label:'归档',icon:<Archive size={20}/>,disabled:locked,title:locked?'AI 做完以后可以归档':undefined}]}/>
    {panel==='facts'&&facts(anchor,close)}
    {panel==='name'&&<RenameChat title={title} anchor={anchor} onClose={close} onSave={async name=>name===title||change({title:name},'名字改好了')}/>}
  </span>;
}
