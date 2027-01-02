import {fetchJson,responseJson,workspaceHeaders,workspaceRead} from '../api';

export type FileVersion={id:string;family?:string;project_id:string|null;path:string;version:number;size_bytes:number;kind:'original'|'artifact';run_id:string|null;validation:{format:string;files?:number;slides?:number;pages?:number;paragraphs?:number;sheets?:string[];width?:number;height?:number};/** 只有成果有：哪件工作做的，当时那句话，在哪段聊天 */work?:{id:string;title:string|null;ask:string;conversation_id:string}|null;created_at:string;changes?:{added:number;removed:number}};
export const fileError=(error:unknown)=>error instanceof Error?error.message:'没有成功，再试一次';
/** 改名、换项目、删除和撤销，对同一个文件的全部版本生效 */
export async function editFiles(owner:string,ids:string[],change:{name:string}|{project_id:string|null}|{removed:boolean}){
  const response=await fetch('/api/ai-files',{method:'PATCH',headers:{...workspaceHeaders(owner),'Content-Type':'application/json'},body:JSON.stringify({ids,...change})});
  if(!response.ok)await responseJson(response);
}
export function listFileVersions(query:string|URLSearchParams, owner:string, signal:AbortSignal) {
  return fetchJson<FileVersion[]>('/api/ai-files?'+query,workspaceRead(signal,owner));
}
