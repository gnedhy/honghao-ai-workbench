import {useRef,useState} from 'react';
import {Ban,Plus} from '../icons';
import {PopPanel} from '../components/PopPanel';
import {ProjectMark} from '../components/ProjectMark';
import type {Project} from '../types';

/** 分组小字：团队项目在前，自己的项目在后 */
export const teamHead=(rows:Project[],index:number)=>Boolean(rows[index].team_id)===Boolean(rows[index-1]?.team_id)&&index?undefined:rows[index].team_id?'团队项目':'我的项目';
/** 「归到项目」点开以后的那一屏：团队项目、我的项目、新建项目、不归项目 */
export const projectChoices=(projects:Project[])=>[
  ...projects.map((row,index)=>({value:row.id,label:row.title,head:teamHead(projects,index),icon:<ProjectMark icon={row.icon} color={row.color}/>})),
  {value:'new',label:'新建项目',icon:<Plus size={20}/>,apart:projects.length>0},{value:'out',label:'不归项目',icon:<Ban size={20}/>},
];

/** 改名字的小面板，侧栏、聊天标题和资料库共用 */
export function RenameChat({title,label='聊天名字',anchor,onSave,onClose}:{title:string;label?:string;anchor:()=>Element|null;/** 存好了返回 true */onSave:(title:string)=>Promise<boolean>;onClose:()=>void}) {
  const [name,setName]=useState(title),[busy,setBusy]=useState(false),input=useRef<HTMLInputElement>(null);
  return <PopPanel label="改名" width={320} anchor={anchor} onClose={onClose}><form onSubmit={event=>{event.preventDefault();if(!name.trim()){input.current?.focus();return;}setBusy(true);void onSave(name.trim()).then(done=>{if(done)onClose();else setBusy(false);});}}>
    <input ref={input} aria-label={label} maxLength={200} value={name} autoFocus onFocus={event=>event.currentTarget.select()} onChange={event=>setName(event.target.value)}/>
    <footer><button type="button" onClick={onClose}>取消</button><button type="submit" disabled={busy}>存下来</button></footer></form></PopPanel>;
}
