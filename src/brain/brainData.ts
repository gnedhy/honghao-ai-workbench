import {fetchJson,workspaceHeaders,workspaceJson,workspaceRead} from '../api';

export type Layer='personal'|'department'|'center'|'company';
export type Status='ai'|'verified'|'official'|'stopped';
export type Knowledge={id:string;layer:Layer;/** 我的、部门名、中心名、企业 */place:string;title:string;body:string;kind:string;topic:string;status:Status;/** 可能过期、临时安排等 */remark:string;can_edit:boolean;/** 仅管理层可见的不能设成重点 */managers_only?:boolean;version:number;updated_at:string;pinned?:boolean;pinned_at?:string|null};
type Past={version:number;title:string;body:string;status:Status;editor_name:string;at:string};
export type KnowledgeMore=Knowledge&{/** 只给能改的人 */history?:Past[];/** 只有「我的」有 */sources?:{said_by:string;quote:string;conversation_id:string|null;conversation:string|null}[];unpinned?:{id:string;title:string}|null};
export type Link={one:string;other:string;reason:string};
export type Change=Partial<Pick<Knowledge,'title'|'body'|'pinned'>>&{status?:Status};

const at=(id='')=>'/api/second-brain/items'+(id&&'/'+encodeURIComponent(id));
export const listKnowledge=(owner:string,signal?:AbortSignal,query='')=>fetchJson<Knowledge[]>(at()+query,workspaceRead(signal,owner));
export const readKnowledge=(owner:string,id:string,signal?:AbortSignal)=>fetchJson<KnowledgeMore>(at(id),workspaceRead(signal,owner));
export const listLinks=(owner:string,signal?:AbortSignal)=>fetchJson<Link[]>('/api/second-brain/links',workspaceRead(signal,owner));
export const changeKnowledge=(owner:string,row:Knowledge,change:Change)=>fetchJson<KnowledgeMore>(at(row.id),workspaceJson('PATCH',{version:row.version,...change},owner));
/** 页面关掉时也要发得出去，所以带 keepalive */
export const removeKnowledge=(owner:string,id:string)=>fetchJson<void>(at(id),{method:'DELETE',headers:workspaceHeaders(owner),keepalive:true});

const NUMBERED=/^\s*(?:\d+\s*[.、．)）]|[-•·])\s*/;
/** 正文怎么排：一问一答、几步，或就是一段话 */
export function shapeOf({title,body,kind}:Pick<Knowledge,'title'|'body'|'kind'>):{lead:string;steps?:string[];answer?:[string,string]}{
  const asked=body.match(/^\s*问[：:]\s*(.+?)\s*\n+\s*答[：:]\s*([\s\S]+)$/);
  if(asked)return {lead:asked[2].split('\n')[0],answer:[asked[1],asked[2].trim()]};
  if(kind==='常见问答'&&/[？?]$/.test(title))return {lead:body.split('\n')[0],answer:[title,body.trim()]};
  const lines=body.split('\n').map(line=>line.trim()).filter(Boolean),steps=lines.filter(line=>NUMBERED.test(line)).map(line=>line.replace(NUMBERED,'')),rest=lines.filter(line=>!NUMBERED.test(line));
  return steps.length>1?{lead:rest.join('\n')||steps.join(' '),steps}:{lead:lines.join('\n')};
}
/** 「销售部 · 样品」 */
export const whereOf=(row:Knowledge)=>[row.place,row.topic].filter(Boolean).join(' · ');
/** 带进输入框的样子 */
export const quoteOf=(row:Knowledge)=>`第二大脑《${row.title}》（${row.place}${row.status==='official'?'，正式口径':''}）\n${row.body}`;
/** 改过的：每一版原来怎么写，后来谁改的 */
export function pastOf(rows:Past[]){
  return [...rows].sort((a,b)=>b.version-a.version).flatMap((next,index,all)=>{
    const old=all[index+1];if(!old)return [];
    const text=old.title!==next.title?old.title:old.body!==next.body?old.body.split('\n')[0]:'';
    return text?[{key:old.version,text,by:next.editor_name,at:next.at}]:[];
  });
}
const RANK:Record<Layer,number>={department:0,center:1,company:2,personal:3};
export const placeKey=(row:Knowledge)=>row.layer+'/'+row.place;
/** 看得到哪些地方：部门、中心、企业 */
export const placesOf=(rows:Knowledge[])=>[...new Map(rows.filter(row=>row.layer!=='personal').map(row=>[placeKey(row),{id:placeKey(row),label:row.place,layer:row.layer}])).values()].sort((a,b)=>RANK[a.layer]-RANK[b.layer]);
/** 重点：负责人放上来的在前；还没放时先用最近更新的正式口径。看「公共」时部门、中心、企业先各取一条 */
export function keyOf(rows:Knowledge[],everywhere:boolean){
  const official=rows.filter(row=>row.layer!=='personal'&&row.status==='official'),pinned=official.filter(row=>row.pinned).sort((a,b)=>(b.pinned_at??'').localeCompare(a.pinned_at??'')),from=pinned.length?pinned:official;
  if(!everywhere)return from.slice(0,3);
  const first=(['department','center','company'] as const).flatMap(layer=>from.find(row=>row.layer===layer)??[]);
  const chosen=new Set([...first,...from.filter(row=>!first.includes(row))].slice(0,3));
  return from.filter(row=>chosen.has(row));
}
