import {useState} from 'react';
import {Ban,Check,ChevronDown,Plus,X} from '../icons';
import type {ProjectColor,ProjectIcon} from '../types';
import {ProjectMark} from './ProjectMark';
import {WorkbenchOptionMenu} from './WorkbenchMenus';
import './projectPill.css';

export type PillProject={id:string;title:string;icon?:ProjectIcon;color?:ProjectColor;/** 菜单里的分组小字 */group?:string};
/** 归到哪个项目：卡片和旁边的聊天最上面都是它。 */
export function ProjectPill({projects,value,disabled,onChange,onNew,onName,plain}:{projects:PillProject[];value:string|null;disabled?:boolean;onChange:(id:string|null)=>void;/** 打开新建窗口 */onNew?:()=>void;
  /** 就在这里起个名字，等这件事办的时候再建 */onName?:(title:string)=>void;/** 没有底色的小号，几件事的卡片用 */plain?:boolean}) {
  const [naming,setNaming]=useState<string|null>(null),now=projects.find(row=>row.id===value),make=onName?()=>setNaming(''):onNew;
  if(naming!==null)return <form className="project-pill project-pill--name" onSubmit={event=>{event.preventDefault();const title=naming.trim();if(!title)return;setNaming(null);onName?.(title);}}>
    <ProjectMark size={18}/><input autoFocus maxLength={14} placeholder="新项目叫什么" aria-label="新项目的名字" value={naming} onChange={event=>setNaming(event.target.value)} onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();setNaming(null);}}}/>
    <button type="submit" aria-label="用这个名字"><Check size={16}/></button><button type="button" aria-label="不新建" onClick={()=>setNaming(null)}><X size={16}/></button></form>;
  return <div className="project-pill" data-plain={plain||undefined}>{now&&!plain&&'归到'}<span>
    <WorkbenchOptionMenu label="归到哪个项目" className="project-pill__menu" value={now?.id??'out'} disabled={disabled} onSelect={id=>id==='new'?make?.():onChange(id==='out'?null:id)}
      display={<>{now&&<ProjectMark icon={now.icon} color={now.color} size={plain?20:18}/>}<span>{now?.title??'不归项目'}</span><ChevronDown size={14}/></>}
      options={[...projects.map((row,index)=>({value:row.id,label:row.title,head:row.group!==projects[index-1]?.group?row.group:undefined,icon:<ProjectMark icon={row.icon} color={row.color}/>})),
        ...(make?[{value:'new',label:'新建项目',icon:<Plus size={20}/>,apart:projects.length>0}]:[]),{value:'out',label:'不归项目',icon:<Ban size={20}/>,apart:!make&&projects.length>0}]}/>
    {now&&!plain&&<button type="button" aria-label="移出项目" data-tooltip="移出项目" disabled={disabled} onClick={()=>onChange(null)}><X size={14}/></button>}</span></div>;
}
