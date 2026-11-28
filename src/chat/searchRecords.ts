import {fetchJson,workspaceHeaders} from '../api.ts';
import type {FileVersion} from './WorkspaceFiles';

export type SearchRecord={id:string;sourceId:string;kind:'workbench'|'file';scope:'工作台'|'文件';title:string;meta:string;file?:FileVersion};
type Row={id:string;code?:string;name?:string;unit?:string;published_price?:string|null;published_price_date?:string;inventory_price?:string|null;latest_cost?:string|null;inventory_cost?:string|null};
const sources={procurement:['采购','/api/workbenches/procurement/overview?read_mode=ledger','materials'],research:['研发','/api/workbenches/research/pages/products?kind=products','items'],sales:['销售','/api/workbenches/sales/read/catalog?','products']} as const;
export async function searchRecords(query:string,scopes:string[],files:boolean,owner:string,signal:AbortSignal){
  const rows:SearchRecord[]=[];const errors:string[]=[];
  await Promise.all([...scopes.filter(scope=>scope in sources),...(files?['files']:[])].map(async scope=>{
    const source=sources[scope as keyof typeof sources];
    try{
      if(scope==='files'){
        const found=await fetchJson<FileVersion[]>('/api/ai-files?'+new URLSearchParams({q:query,limit:'5'}),{signal,headers:workspaceHeaders(owner)});
        rows.push(...found.map(file=>({id:'file:'+file.id,sourceId:file.id,kind:'file' as const,scope:'文件' as const,title:file.path,meta:`资料空间 · v${file.version} · 用于新聊天`,file})));
      }else{
        const data=await fetchJson<Record<string,Row[]>>(source[1]+'&'+new URLSearchParams({...scope==='procurement'?{filters:JSON.stringify({search:query})}:{search:query},page_size:'5'}),{signal,headers:workspaceHeaders(owner)});
        const price=(value:string|null|undefined)=>value==null?'未记录':value+' 元/kg';
        rows.push(...data[source[2]].map(row=>({id:scope+':'+row.id,sourceId:scope,kind:'workbench' as const,scope:'工作台' as const,title:row.code||row.name||'未命名',meta:scope==='procurement'?`采购 · 行情价 ${row.published_price??'未记录'}${row.published_price==null?'':' 元/'+(row.unit||'单位未记录')} · 库存价 ${row.inventory_price??'未记录'} · ${row.published_price_date||'日期未记录'}`:`${source[0]} · 行情优先 ${price(row.latest_cost)} · 库存优先 ${price(row.inventory_cost)}`})));
      }
    }catch(error){if(signal.aborted)return;if(![403,404].includes((error as {status?:number}).status??0))errors.push(source?.[0]??'资料空间');}
  }));
  return {rows:rows.sort((a,b)=>a.id.localeCompare(b.id)),error:errors.length?errors.join('、')+'读取失败，请重新搜索。':''};
}
