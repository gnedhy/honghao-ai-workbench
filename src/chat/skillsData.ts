import {fetchJson,responseJson,workspaceHeaders,workspaceJson} from '../api';
import type {Project} from '../types';
import {inWecom} from './fileFacts';

export type Skill={id:string;title:string;project_id:string|null;revision:number;enabled:boolean;official?:boolean;builtin?:boolean;adapted?:boolean;description?:string;requirements?:string;source?:string;slug?:string};
export type SkillDetail=Skill&{content:string;files:string[]};
export const SKILL_LIMIT=1048576;

export const listSkills=(owner:string,project:string|null,signal?:AbortSignal)=>fetchJson<Skill[]>('/api/skills'+(project?'?project_id='+encodeURIComponent(project):''),{signal,headers:workspaceHeaders(owner)});
/** 自己的和每个项目里的，合成一份；个别项目没读出来时告诉外面有几个。 */
export async function listAllSkills(owner:string,projects:readonly Project[],signal:AbortSignal){
  const base=await listSkills(owner,null,signal),known=new Set(base.map(row=>row.id));let missed=0;
  const more=await Promise.all(projects.map(project=>listSkills(owner,project.id,signal).catch(()=>{missed++;return [] as Skill[];})));
  const extra=more.flat().filter(row=>!known.has(row.id)&&known.add(row.id));
  return {rows:[...base.filter(row=>!row.builtin),...extra,...base.filter(row=>row.builtin)],missed};
}
/** 技能文件开头写给系统看的那几行不显示，只取里面的一句说明。 */
export function readSkill(detail:SkillDetail){
  const head=detail.content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  const said=head?.[1].match(/^description:[ \t]*(.+)$/m)?.[1].trim().replace(/^(["'])(.*)\1$/,'$2')??'';
  const body=head?detail.content.slice(head[0].length):detail.content;
  return {about:detail.description||(/^[>|]/.test(said)?'':said),body:body.replace(/^\s*# [^\r\n]+(?:\r?\n|$)/,'')};
}

const packed=async(id:string,owner:string)=>{
  const response=await fetch(`/api/skills/${id}/download`,{headers:workspaceHeaders(owner)});
  if(!response.ok){await responseJson(response);throw new Error('没有下载下来，再试一次');}
  return response.blob();
};
export async function downloadSkill(skill:Skill,owner:string){
  if(inWecom()){location.assign(`/api/skills/${skill.id}/download`);return;}
  const url=URL.createObjectURL(await packed(skill.id,owner)),link=document.createElement('a');
  link.href=url;link.download=skill.title+'.zip';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
/** 移除前留一份，点「撤销」再放回去；没留成也照样移除，只是没有撤销。 */
export async function keepSkill(skill:Skill,owner:string){
  const copy=await packed(skill.id,owner).catch(()=>null);
  return copy&&(async()=>{
    const query=new URLSearchParams({title:skill.title,filename:'skill.zip'});if(skill.project_id)query.set('project_id',skill.project_id);
    const {id}=await fetchJson<{id:string}>('/api/skills?'+query,{method:'POST',headers:workspaceHeaders(owner),body:copy});
    if(!skill.enabled)await fetchJson<void>('/api/skills/'+id,workspaceJson('PATCH',{revision:1,enabled:false},owner));
  });
}

/** 从别处直接打开插件页的某个页签 */
let wantedTab:'skills'|'links'|null=null;
export const PLUGIN_TAB='honghao-plugin-tab';
export const openPluginTab=(tab:'skills'|'links')=>{wantedTab=tab;window.dispatchEvent(new Event(PLUGIN_TAB));};
export const takePluginTab=()=>{const tab=wantedTab;wantedTab=null;return tab;};
