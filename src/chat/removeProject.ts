import {toast} from '../components/Toaster';
import type {Project} from '../types';

/** 移除个人项目：先问过才到这里；能原样放回来，所以还给撤销。 */
export async function removeProject(project:Project,change:(project:Project,changes:{removed:boolean})=>Promise<Project>):Promise<boolean>{
  let gone:Project;
  try{gone=await change(project,{removed:true});}catch{toast('没有移除，再试一次',{tone:'error'});return false;}
  toast(`移除了「${project.title}」，聊天和文件都留着`,{action:{label:'撤销',onClick:()=>void change(gone,{removed:false}).then(()=>toast('放回来了'),()=>toast('没有放回来，再试一次',{tone:'error'}))}});
  return true;
}
