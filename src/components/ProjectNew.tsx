import {useState} from 'react';
import type {Project,ProjectColor,ProjectIcon} from '../types';
import {lessMotion} from '../motion';
import {PopPanel} from './PopPanel';
import {ProjectMark,projectColors,projectIcons} from './ProjectMark';
import './projectNew.css';

export type ProjectDraft={title:string;icon:ProjectIcon;color:ProjectColor};
const icons=Object.keys(projectIcons) as ProjectIcon[],colors=Object.keys(projectColors) as ProjectColor[];

/** 新建项目：起个名字、换个图标、选谁能看 */
export default function ProjectNew({mine,team,teamNames,projects,anchor,onMine,onTeam,onClose}:{mine:boolean;/** 能不能建团队项目 */team:boolean;teamNames:string[];projects:Project[];anchor:()=>Element|null;
  onMine:(draft:ProjectDraft)=>Promise<void>;onTeam:(title:string)=>Promise<void>;onClose:()=>void}) {
  const [own,setOwn]=useState(mine||!team),[title,setTitle]=useState(''),[turn,setTurn]=useState(projects.length),[busy,setBusy]=useState(false),[failed,setFailed]=useState(false);
  const name=title.trim(),taken=own?projects.some(row=>!row.removed&&row.title===name):teamNames.includes(name),icon=icons[turn%icons.length],color=colors[turn%colors.length];
  const make=async()=>{
    if(!name||taken||busy)return;
    setBusy(true);setFailed(false);
    try{if(own)await onMine({title:name,icon,color});else await onTeam(name);onClose();}catch{setFailed(true);setBusy(false);}
  };
  return <PopPanel label="新建项目" width={320} className="project-new" anchor={anchor} onClose={onClose}><form onSubmit={event=>{event.preventDefault();void make();}}>
    <div className="project-new__name">{own&&<button type="button" aria-label="换图标" title="换图标" onClick={event=>{setTurn(turn+1);if(!lessMotion())event.currentTarget.firstElementChild?.animate([{scale:.7},{scale:1}],{duration:400,easing:getComputedStyle(document.documentElement).getPropertyValue('--ds-spring-tap').trim()||'ease-out'});}}><ProjectMark icon={icon} color={color} size={24}/></button>}
      <input aria-label="项目名称" placeholder="项目名称" maxLength={60} value={title} disabled={busy} onChange={event=>{setTitle(event.target.value);setFailed(false);}}/></div>
    {team&&<div className="project-new__who" role="group" aria-label="谁能看"><button type="button" aria-pressed={!own} onClick={()=>setOwn(false)}>团队一起用</button><button type="button" aria-pressed={own} onClick={()=>setOwn(true)}>只有我能看</button></div>}
    <p role={failed||taken?'alert':undefined}>{failed?'没有建成，再试一次':taken?'已经有这个名字了':own?'放自己的聊天和文件，只有你能看。':'待办里也会有，同事看得到里面的任务。先排一个月，日期以后能改。'}</p>
    <footer><button type="button" onClick={onClose}>取消</button><button type="submit" disabled={!name||taken||busy}>{busy?'正在新建':'新建'}</button></footer>
  </form></PopPanel>;
}
