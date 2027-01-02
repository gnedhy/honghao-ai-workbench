import {lazy,Suspense,useRef,useState,type ReactNode} from 'react';
import {fetchJson,workspaceHeaders} from '../api';
import {Folder,List,Plug,Plus,Settings,Target,Upload,Zap} from '../icons';
import {linkName} from './linkState';
import {PluginIcon} from '../components/PluginIcon';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import type {Skill} from './Skills';
import type {FileVersion} from './fileVersions';

const LibraryPick=lazy(()=>import('./LibraryPick'));
export type PlusActions={
  /** 现在开着的模式 */mode?:string;onMode?:(mode:'plan'|'goal')=>void;
  /** 技能按项目给 */project?:string|null;onSkill?:(skill:Skill)=>void;onAllSkills?:()=>void;
  connectors?:boolean;onManage?:()=>void;
};
type Connection={name:string;description:string;state:string};
const STATE:Record<string,string>={connected:'可用',degraded:'部分可用',unavailable:'连不上',unconfigured:'待配置'};
const SHOWN=6;

/** 输入框的「+」：上传、从资料库选、技能、连接器、计划和目标模式。 */
export function PlusMenu({owner,off,actions={},upload,picked,onPicked,onUnpicked}:{owner:string;off:boolean;actions?:PlusActions;upload?:()=>void;picked:readonly string[];onPicked:(file:FileVersion)=>void;onUnpicked:(id:string)=>void}) {
  const [skills,setSkills]=useState<Skill[]|null>(null),[links,setLinks]=useState<Connection[]|null>(null),[library,setLibrary]=useState(false);
  const box=useRef<HTMLDivElement>(null);
  const open=()=>{
    const init={headers:workspaceHeaders(owner)};
    if(actions.onSkill)void fetchJson<Skill[]>('/api/skills'+(actions.project?'?project_id='+encodeURIComponent(actions.project):''),init).then(rows=>setSkills(rows.filter(row=>row.enabled)),()=>setSkills(old=>old??[]));
    if(actions.connectors)void fetchJson<Connection[]>('/api/mcp-connections',init).then(setLinks,()=>setLinks(old=>old??[]));
  };
  const wait=(text:string)=>[{value:'wait',label:text,disabled:true}];
  const row=(icon:ReactNode,value:string,label:string)=>({value,label,icon});
  const options=[
    ...(upload?[row(<Upload size={22}/>,'file','上传文件'),row(<Folder size={22}/>,'library','从资料库选')]:[]),
    ...(actions.onSkill?[{...row(<Zap size={22}/>,'skills','技能'),children:[...(skills===null?wait('正在读取…'):skills.length?skills.slice(0,SHOWN).map(skill=>({value:'skill:'+skill.id,label:skill.title,description:skill.description,icon:<PluginIcon name={skill.title}/>})):wait('还没有能用的技能')),
      ...(skills&&skills.length>SHOWN?[{value:'all',label:`全部 ${skills.length} 个技能`,icon:<Zap size={22}/>,apart:true}]:[]),
      ...(actions.onManage?[{value:'manage',label:'管理技能',icon:<Settings size={22}/>,apart:!(skills&&skills.length>SHOWN)}]:[])]}]:[]),
    ...(actions.connectors?[{...row(<Plug size={22}/>,'links','连接器'),children:[...(links===null?wait('正在读取…'):links.length?links.map(link=>({value:'link:'+link.name,label:linkName(link.name),description:link.description,icon:<PluginIcon name={linkName(link.name)} kind="link"/>,note:<small className="plus-menu__state" data-bad={link.state!=='connected'||undefined}>{STATE[link.state]??link.state}</small>})):wait('还没有开通连接器')),
      ...(actions.onManage?[{value:'manage',label:'管理连接器',icon:<Settings size={22}/>,apart:true}]:[])]}]:[]),
    ...(actions.onMode?[row(<List size={22}/>,'plan','计划模式'),row(<Target size={22}/>,'goal','目标模式')]:[]),
  ];
  const choose=(value:string)=>{
    if(value==='file')upload?.();
    else if(value==='library')setLibrary(true);
    else if(value==='plan'||value==='goal')actions.onMode?.(value);
    else if(value==='all')actions.onAllSkills?.();
    else if(value==='manage'||value.startsWith('link:'))actions.onManage?.();
    else{const skill=skills?.find(item=>'skill:'+item.id===value);if(skill)actions.onSkill?.(skill);}
  };
  return <div ref={box} className="workspace-file-trigger" aria-disabled={off} inert={off}>
    <WorkbenchOptionMenu key={off?'off':'on'} className="workspace-file-menu plus-menu" label="添加" value={actions.mode??''} anchorSelector=".composer" align="l" onOpen={open} display={<Plus size={22}/>} options={options} onSelect={choose}/>
    {library&&<Suspense fallback={null}><LibraryPick owner={owner} anchor={()=>box.current?.querySelector('summary')??null} picked={picked} onPicked={onPicked} onUnpicked={onUnpicked} onClose={()=>setLibrary(false)}/></Suspense>}
  </div>;
}
