import {useState} from 'react';
import type {ConversationUpdate} from '../api';
import {ProjectMark} from '../components/ProjectMark';
import {toast} from '../components/Toaster';
import type {Project} from '../types';
import './fileInto.css';

const KEY='honghao-file-into-asked';
const asked=():string[]=>{try{return JSON.parse(localStorage.getItem(KEY)??'[]') as string[];}catch{return [];}};

/** 还没归项目的聊天里提到了哪个项目：只认写全的名字，同时提到两个就不猜。 */
export const mentioned=(texts:string[],projects:Project[])=>{for(const text of [...texts].reverse()){const hit=projects.filter(row=>text.includes(row.title.trim()));if(hit.length===1)return hit[0];}return null;};

/** 聊到某个项目时问一次要不要归进去；答过就不再问这段聊天。 */
export function FileInto({chat,project,onChange}:{chat:string;project:Project;onChange:(changes:ConversationUpdate)=>Promise<boolean>}){
  const [over,setOver]=useState(()=>asked().includes(chat)),[busy,setBusy]=useState(false);
  if(over)return null;
  const done=()=>{setOver(true);try{localStorage.setItem(KEY,JSON.stringify([...asked(),chat].slice(-300)));}catch{/* 存不下就下次再问 */}};
  const into=async()=>{setBusy(true);try{if(await onChange({project_id:project.id})){done();toast(`已归到「${project.title}」`);}}catch{toast('没有改成，再试一次',{tone:'error'});}finally{setBusy(false);}};
  return <div className="file-into"><p>这段和「{project.title}」有关，要归进去吗？</p><div>
    <button type="button" disabled={busy} onClick={()=>void into()}><ProjectMark icon={project.icon} color={project.color} size={18}/>归进去</button>
    <button type="button" disabled={busy} onClick={done}>不用</button></div></div>;
}
