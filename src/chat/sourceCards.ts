import type {WebReference,WorkbenchId} from '../types';

export type Evidence={denied_queries?:number;failed_queries?:number;no_business_calls?:boolean;state:'none'|'complete'|'incomplete';references?:WebReference[];sources:{scope:WorkbenchId|'crm'|'mes';title:string;/** 查的是什么，例如「拜访记录」 */subject?:string;records:string;queried_at:string;price_dates:string[];units:string[];basis:string;coverage?:string;complete:boolean;inherited:boolean}[]};

type Source=Evidence['sources'][number];
export type SourceLine={name:string;count?:number;scope?:string;state?:string;warn?:boolean;href?:string};
export type SourceCard={key:string;kind:'system'|'results'|'web'|'file';title:string;when?:string;lines:SourceLine[]};
// 查目录只是准备工作，不是数据来源
const CATALOG='可查内容目录';
const STATES:Record<string,string>={complete:'已取全',empty:'没有匹配记录',partial:'只查了一部分',ambiguous_customer:'客户没有确定',customer_not_found:'没找到这个客户'};
const unique=(items:string[])=>[...new Set(items.filter(Boolean))];
const clock=(value:number)=>new Date(value).toLocaleString('zh-CN',{month:'long',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
const day=(value?:string)=>value&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'long',day:'numeric'}):'';

/** 同类查询的范围合成一句：对象最多列两个；日期段多于两段时写起止和段数，不假装是连续的一整段。 */
export function scopeText(records:string[]){
  const parts=records.map(text=>{const found=text.match(/(?:^| · )(\d{4}-\d\d-\d\d(?: 至 \d{4}-\d\d-\d\d)?)$/);return {who:found?text.slice(0,found.index):text,range:found?.[1]??''};});
  const who=unique(parts.map(part=>part.who)),ranges=unique(parts.map(part=>part.range)).sort();
  const days=ranges.flatMap(range=>range.split(' 至 ')).sort();
  return [who.length>2?`${who.slice(0,2).join('、')} 等 ${who.length} 项`:who.join('、'),
    ranges.length>2?`${days[0]} 至 ${days[days.length-1]}，分 ${ranges.length} 段`:ranges.join('、')].filter(Boolean).join(' · ');
}
function stateOf(sources:Source[]){
  const states=sources.map(({complete,coverage})=>({text:!complete?'数值无法还原':coverage?STATES[coverage]??'范围没有确认':'',warn:!complete||!!coverage&&coverage!=='complete'&&coverage!=='empty'}));
  const warned=states.filter(state=>state.warn);
  if(warned.length){const texts=unique(warned.map(state=>state.text)),text=texts.length>1?'没有取全':texts[0];
    return {state:warned.length<states.length?`${warned.length} 次${text}`:text,warn:true};}
  return {state:states.every(state=>state.text===states[0].text)?states[0].text:'已取全',warn:false};
}
/** 同一个系统一张卡片，卡片里每种内容一行；网页和资料库文件也各是一张。 */
export function sourceCards(value:Evidence):SourceCard[]{
  const systems=new Map<string,Map<string,Source[]>>();
  for(const source of value.sources){
    if(source.subject===CATALOG)continue;
    const lines=systems.get(source.scope)??new Map<string,Source[]>();systems.set(source.scope,lines);
    const name=source.subject||source.title;lines.set(name,[...lines.get(name)??[],source]);
  }
  const cards:SourceCard[]=[...systems].map(([scope,lines])=>{
    const all=[...lines.values()].flat(),times=all.map(source=>Date.parse(source.queried_at)).filter(Number.isFinite);
    const first=clock(Math.min(...times)),last=clock(Math.max(...times));
    return {key:scope,kind:scope==='crm'||scope==='mes'?'system':'results',title:all[0].title,
      when:times.length?(first===last?first:`${first} 至 ${last.split(' ')[0]===first.split(' ')[0]?last.split(' ')[1]:last}`)+' 查询':undefined,
      lines:[...lines].map(([name,sources])=>({name,count:sources.length>1?sources.length:undefined,...stateOf(sources),
        // AI成果共享的范围以查询对象开头，名称里已经有了就不再重复
        scope:scopeText(sources.map(source=>source.records.startsWith(name)?source.records.slice(name.length).replace(/^ · /,''):source.records))}))};
  });
  const web=value.references?.filter(ref=>ref.site)??[],files=value.references?.filter(ref=>!ref.site)??[];
  if(web.length)cards.push({key:'web',kind:'web',title:'网页',lines:web.map(ref=>({name:ref.title,href:ref.url,scope:[ref.site,day(ref.date)].filter(Boolean).join(' · ')}))});
  if(files.length)cards.push({key:'file',kind:'file',title:'资料库文件',lines:files.map(ref=>({name:ref.title,href:ref.url}))});
  return cards;
}
