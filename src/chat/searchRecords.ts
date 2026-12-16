import {fetchJson,workspaceHeaders} from '../api.ts';
import type {FileVersion} from './WorkspaceFiles';

export type SearchRecord={id:string;sourceId:string;kind:'workbench'|'file';scope:'工作台'|'文件';title:string;meta:string;file?:FileVersion};
// 工作台目前只有 AI成果共享，它没有可搜索的台账；远程搜索只查资料库文件。
export async function searchRecords(query:string,files:boolean,owner:string,signal:AbortSignal){
  if(!files)return {rows:[] as SearchRecord[],error:''};
  try{
    const found=await fetchJson<FileVersion[]>('/api/ai-files?'+new URLSearchParams({q:query,limit:'5'}),{signal,headers:workspaceHeaders(owner)});
    const rows:SearchRecord[]=found.map(file=>({id:'file:'+file.id,sourceId:file.id,kind:'file' as const,scope:'文件' as const,title:file.path,meta:`资料库 · v${file.version} · 用于新聊天`,file}));
    return {rows:rows.sort((a,b)=>a.id.localeCompare(b.id)),error:''};
  }catch(error){
    if(signal.aborted||[403,404].includes((error as {status?:number}).status??0))return {rows:[],error:''};
    return {rows:[],error:'资料库读取失败，请重新搜索。'};
  }
}
