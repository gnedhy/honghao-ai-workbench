import {useState} from 'react';
import type {Project} from '../types';
import {PopPanel} from './PopPanel';
import {ProjectMark,projectColors,projectIconOf,projectIcons} from './ProjectMark';
import {toast} from './Toaster';
import './projectLook.css';

/** 图标和颜色：点了马上换，选完点外面关掉 */
export default function ProjectLook({project,anchor,onPick,onClose}:{project:Project;anchor:()=>Element|null;onPick:(project:Project,look:Pick<Project,'icon'|'color'>)=>Promise<Project>;onClose:()=>void}) {
  const [at,setAt]=useState(project),[busy,setBusy]=useState(false),icon=projectIconOf(at.icon),color=at.color??'blue';
  const pick=async(look:Pick<Project,'icon'|'color'>)=>{
    if(busy)return;
    setBusy(true);setAt({...at,...look});
    try{setAt(await onPick(at,{icon,color,...look}));}
    catch{setAt(at);toast('没有换成，再试一次',{tone:'error'});}
    finally{setBusy(false);}
  };
  return <PopPanel label="图标和颜色" plain className="project-look" width={276} anchor={anchor} onClose={onClose}>
    <div className="project-look__icons">{(Object.keys(projectIcons) as (keyof typeof projectIcons)[]).map(key=><button key={key} type="button" aria-label={projectIcons[key]![0]} title={projectIcons[key]![0]} aria-pressed={key===icon} onClick={()=>void pick({icon:key})}><ProjectMark icon={key} color={color} size={24}/></button>)}</div>
    <div className="project-look__colors">{(Object.keys(projectColors) as (keyof typeof projectColors)[]).map(key=><button key={key} type="button" aria-label={projectColors[key]} title={projectColors[key]} aria-pressed={key===color} className={`project-mark--${key}`} onClick={()=>void pick({color:key})}><i/></button>)}</div>
  </PopPanel>;
}
