// AI成果共享的数据层：接口类型、读取与写入、界面用的成果形态。页面只从这里拿数据。
import {useSyncExternalStore} from 'react';
import {fetchJson} from '../api';

const BASE='/api/workbenches/airesults';
export type AirStage='upcoming'|'collecting'|'closed'|'reviewing'|'published';
export type AirNoticeKind='open'|'nudge'|'remind'|'publish';
export type AirPeriod={id:string;label:string;year:number;stage:AirStage;opens_at:string;closes_at:string;soon_days:number;closed_tip:string;closing_soon:boolean;
 review_started_at:string|null;published_at:string|null;locked_at:string|null;/** 已送审，还没按规则确定够人，这时不能公布。 */final_waiting?:boolean;notify:{open:boolean;remind:boolean;publish:boolean};notify_sent?:{open:string|null;remind:string|null;publish:string|null};
 notices?:Record<AirNoticeKind,{title:string;text:string}>;nudges?:{at:string;sent_at:string|null;manual:boolean}[];
 share:{at:string|null;place:string;done:boolean};cases?:number};
export type AirAttachment={id:string;role:'file'|'proof'|'deck';filename:string;content_type:string;size:number;image:boolean;created_at:string};
export type AirResult={/** 没获奖的原因类别，只有本人的提报里有。 */outcome?:string;main_kind:string;sub_kinds:string[];tier:number|null;recommended:boolean;share_order:number|null};
export type AirSubmission={id:string;period_id:string;code:string|null;owner_user_id:string|null;owner_name:string;owner_avatar_id?:number|null;owner_department:string;owner_department_path:string;
 name:string;kinds:string[];problem:string;usage:string;effect:string;reuse_scope:string;/** 谁在用的补充 */scope_note:string;/** 一起做的人 */partners:{id:string;name:string}[];/** 我的提报里才有：是不是我提报的，不是就是一起做的 */lead?:boolean;status:'draft'|'submitted';submitted_at:string|null;created_at:string;updated_at:string;
 attachments:AirAttachment[];missing:string[];result?:(AirResult&Record<string,unknown>)|null};
export type AirFields=Partial<Pick<AirSubmission,'name'|'kinds'|'problem'|'usage'|'effect'|'reuse_scope'|'scope_note'>>&{partners?:string[]};
export type AirState={level:number;period:AirPeriod|null;kinds:Record<string,string>;effects:string[];reuse_scopes:Record<string,string>;
 limits:{file_bytes:number;files_per_role:number;extensions:string[];deck_extensions:string[]};submit_link?:string};
/** 一个范围里的提报数，从多到少；公布以后数的是获奖。id 是空的就是全公司。 */
export type AirScope={id:string;by:'center'|'department'|'person';/** 部门归在哪个中心下面 */center?:string;total:number;rows:{name:string;n:number;mine:boolean}[]};
/** 应用页那张卡片要的：要补材料的项数、我还要审几项、等我确认名单的那一期、我获奖的那一项；数的是哪一期、能看的范围。 */
export type AirCardData={lacking:number;review:{total:number;done:number}|null;final:string|null;won:{id:string;name:string;tier:number}|null;counted:{id:string;published:boolean}|null;scopes:AirScope[]};
export type AirEntry={owner_name:string;department:string;department_path:string;submitted:number;awarded:number};
export type AirHistory={id:string;published:boolean;submitted:number;awarded:number|null;submitters:number;/** 从开放日起每天累计 */daily:number[];leaderboard:AirEntry[]};
export type AirOverview={period:AirPeriod|null;level:number;card:AirCardData;current:{submitted:number;submitters:number;departments:number;daily:number[]};
 previous:{period:AirPeriod;daily:number[]}|null;mine:{submitted:number;drafts:number};
 latest:{id:string;name:string;owner_name:string;department:string;kinds:string[];submitted_at:string;period_id:string;mine:boolean}[];
 library:{total:number;awarded:number;recommended:number;latest_period:string|null;latest_added:number};
 leaderboard:AirEntry[];/** 每一期的数，早的在前；没公布的期次 awarded 是空 */history:AirHistory[];center_sizes?:Record<string,number>};
export type AirMine={period:AirPeriod|null;current:AirSubmission[];past:{period:AirPeriod;items:AirSubmission[]}[]};
export type ApiCase={id:string;code:string;period_id:string;name:string;owner_name:string;owner_avatar_id?:number|null;department:string;department_path:string;reuse_scope:string;main_kind:string;sub_kinds:string[];
 tier:number|null;recommended:boolean;share_order:number|null;before_text:string;after_text:string;effect_text:string;pictures:{id:string;label:string}[];
 decks:{id:string;filename:string;size:number}[];rank:number|null;score?:number|null;standing?:string;legacy_forms?:string;problem?:string;usage?:string;effect?:string;
 method_text?:string;playbook?:AirPlaybook|null;rubric?:string[];review_comment?:string;review_ask?:string;review_compare?:string;story_edited_at?:string|null;story_edited_by?:string;files?:AirAttachment[]};
/** 评审结果里随成果保存的整理内容：实现思路、怎么借鉴，以及获奖封面。节点写法见 airesultsPlaybook.ts。 */
export type AirPlaybook={summary?:string;nodes?:string[];pattern?:string;scenes?:string[][];watch?:string;
 cover?:{icon?:string;pain:string;change:string;fig?:string;unit?:string;note?:string;flow:string[]}};

/** 界面用的成果：沿用设计预览的字段名，页面组件不用关心接口形状。 */
export type Case={id:string;code:string;period:string;month:string;rank:number;name:string;dept:string;deptPath:string;owner:string;ownerAvatar:number|null;score:number|null;
 /** 拟一档／拟二档／拟三档；未获奖时是评审内部状态（如候补）或空。 */ award:string; /** 一档／二档／三档，或评审内部状态。 */ group:string;
 tier:number|null;rec:boolean;shareOrder:number|null;kinds:string[];mainKind:string;forms:string;declared:string;
 before:string;after:string;why:string;method:string;origin:string;usage:string;decision:string;ask:string;compare:string;rubric:string[];
 pics:{label:string;src:string}[];decks:{id:string;filename:string;size:number;src:string}[];files:AirAttachment[];playbook:AirPlaybook|null;awardOrder:number;
 /** 发布以后谁改过案例介绍，只有评审人拿得到。 */ edited:{at:string;by:string}|null};

export const TIER_NAMES=['','一档','二档','三档'];
export const KIND_ORDER=['skill','automation','app','knowledge','agent'];
export const attachmentUrl=(id:string,download=false)=>`${BASE}/attachments/${id}${download?'?download=true':''}`;
export const monthOf=(period:string)=>`${Number(period.slice(5))}月`;
export const periodLabel=(period:string)=>`${Number(period.slice(5))} 月期`;

export function toCase(row:ApiCase,index:number,state:AirState):Case{
 const tier=row.tier, group=tier?TIER_NAMES[tier]:(row.standing??'');
 return {id:row.id,code:row.code,period:row.period_id,month:monthOf(row.period_id),rank:row.rank??index+1,name:row.name,dept:row.department,deptPath:row.department_path,
  owner:row.owner_name,ownerAvatar:row.owner_avatar_id??null,score:row.score??null,award:tier?'拟'+TIER_NAMES[tier]:(row.standing??''),group,tier,rec:row.recommended,shareOrder:row.share_order,
  kinds:[row.main_kind,...row.sub_kinds].map(kind=>state.kinds[kind]??kind),mainKind:state.kinds[row.main_kind]??row.main_kind,forms:row.legacy_forms??'',
  declared:state.reuse_scopes[row.reuse_scope]??'',before:row.before_text,after:row.after_text,why:row.effect_text,method:row.method_text??'',origin:row.problem??'',
  usage:row.usage??'',decision:row.review_comment??'',ask:row.review_ask??'',compare:row.review_compare??'',rubric:row.rubric??[],
  pics:row.pictures.map(picture=>({label:picture.label,src:attachmentUrl(picture.id)})),decks:row.decks.map(deck=>({...deck,src:attachmentUrl(deck.id)})),
  files:row.files??[],edited:row.story_edited_at?{at:row.story_edited_at,by:row.story_edited_by??''}:null,playbook:row.playbook??null,awardOrder:tier?tier*1000+(row.rank??index):99999};
}

/** 整个工作台共用的一份数据；loadAir 之后各页面用 useAir 读取。 */
export type Air={ready:boolean;error:string;level:number;state:AirState;periods:AirPeriod[];overview:AirOverview;cases:Case[];casePeriods:AirPeriod[];mine:AirMine};
let air:Air={ready:false,error:'',level:0,state:{level:0,period:null,kinds:{},effects:[],reuse_scopes:{},limits:{file_bytes:0,files_per_role:0,extensions:[],deck_extensions:[]}},
 periods:[],overview:{period:null,level:0,current:{submitted:0,submitters:0,departments:0,daily:[]},previous:null,mine:{submitted:0,drafts:0},latest:[],card:{lacking:0,review:null,final:null,won:null,counted:null,scopes:[]},
  library:{total:0,awarded:0,recommended:0,latest_period:null,latest_added:0},leaderboard:[],history:[]},cases:[],casePeriods:[],mine:{period:null,current:[],past:[]}};
const listeners=new Set<()=>void>();
const publish=(next:Partial<Air>)=>{air={...air,...next};listeners.forEach(listener=>listener());};
export const useAir=()=>useSyncExternalStore(listener=>{listeners.add(listener);return ()=>{listeners.delete(listener);};},()=>air);
export const getAir=()=>air;

let loading:Promise<void>|null=null;
/** 读取或刷新全部数据。并发调用合并成一次。 */
export function loadAir():Promise<void>{
 return loading??=(async()=>{
  if(air.error)publish({error:''});
  try{
   const [state,periods,overview,library,mine]=await Promise.all([fetchJson<AirState>(`${BASE}/state`),fetchJson<AirPeriod[]>(`${BASE}/periods`),
    fetchJson<AirOverview>(`${BASE}/overview`),fetchJson<{periods:AirPeriod[];items:ApiCase[]}>(`${BASE}/cases?detail=true`),fetchJson<AirMine>(`${BASE}/submissions/mine`)]);
   publish({ready:true,error:'',level:state.level,state,periods,overview,cases:library.items.map((row,index)=>toCase(row,index,state)),casePeriods:library.periods,mine});
  }catch(error){publish({error:error instanceof Error?error.message:'没有读出来'});}
  finally{loading=null;}
 })();
}

const json=(method:string,body?:unknown):RequestInit=>({method,headers:body===undefined?undefined:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
/** 写入后刷新整份数据，页面随之更新。 */
async function write<T>(path:string,init:RequestInit):Promise<T>{const result=await fetchJson<T>(BASE+path,init);await loadAir();return result;}
export const airGet=<T,>(path:string,signal?:AbortSignal)=>fetchJson<T>(BASE+path,{signal});
/** 只写不刷新整份数据，给自己管数据的页面用。 */
/** keepalive：页面关掉时也把请求发完。 */
export const airSend=<T,>(method:string,path:string,body?:unknown,signal?:AbortSignal,keepalive=false)=>fetchJson<T>(BASE+path,{...json(method,body),signal,keepalive});
export const airWrite=<T,>(method:string,path:string,body?:unknown)=>write<T>(path,json(method,body));

export const createSubmission=(fields:AirFields)=>write<AirSubmission>('/submissions',json('POST',fields));
export const updateSubmission=(id:string,fields:AirFields)=>write<AirSubmission>(`/submissions/${id}`,json('PATCH',fields));
export const submitSubmission=(id:string)=>write<AirSubmission>(`/submissions/${id}/submit`,json('POST'));
export const withdrawSubmission=(id:string)=>write<AirSubmission>(`/submissions/${id}/withdraw`,json('POST'));
export const deleteSubmission=(id:string)=>write<void>(`/submissions/${id}`,json('DELETE'));
export const removeAttachment=(submission:string,attachment:string)=>write<AirSubmission>(`/submissions/${submission}/attachments/${attachment}`,json('DELETE'));
/** 上传一个附件；不自动刷新，批量上传完由调用方 loadAir 一次。 */
export const uploadAttachment=(submission:string,role:AirAttachment['role'],file:File)=>
 fetchJson<AirAttachment>(`${BASE}/submissions/${submission}/attachments/${role}?filename=${encodeURIComponent(file.name)}`,{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:file});
/** 同事在核实页补充的材料：选了就传，提交回复时才算数。 */
export type SentFile={id:string;filename:string;image:boolean;size:number;/** 审核完成后已并入这项成果的材料。 */merged:boolean};
export const checkFileUrl=(submission:string,file:string,download=false)=>`${BASE}/checks/${submission}/files/${file}${download?'?download=true':''}`;
/** 收到核实消息的人点开看的提报：只读，附件只有截图。 */
export type AskedDetail=Pick<AirState,'kinds'|'reuse_scopes'>&{submission:PreviewSubmission};
export type PreviewSubmission=Pick<AirSubmission,'id'|'code'|'owner_name'|'owner_department'|'name'|'kinds'|'problem'|'usage'|'effect'|'reuse_scope'|'scope_note'|'status'|'submitted_at'|'updated_at'|'missing'|'attachments'>;
export const checkPictureUrl=(submission:string,attachment:string)=>`${BASE}/checks/${submission}/attachments/${attachment}`;
export const uploadCheckFile=(submission:string,file:File)=>
 fetchJson<SentFile>(`${BASE}/checks/${submission}/files?filename=${encodeURIComponent(file.name)}`,{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:file});
export const setRecommended=(id:string,value:boolean)=>write<unknown>(`/cases/${id}/recommended`,json('PUT',{value}));
export const createPeriod=()=>write<AirPeriod>('/periods',json('POST'));
export const updatePeriod=(id:string,changes:Record<string,unknown>)=>write<AirPeriod>(`/periods/${id}`,json('PATCH',changes));
export const startReview=(id:string)=>write<AirPeriod>(`/periods/${id}/review`,json('POST'));
export const publishPeriod=(id:string)=>write<AirPeriod>(`/periods/${id}/publish`,json('POST'));
export const setShare=(id:string,share:{at:string|null;place:string;order:string[]})=>write<AirPeriod>(`/periods/${id}/share`,json('PUT',share));
export const exportUrl=(id:string,kind:'export.xlsx'|'attachments.zip')=>`${BASE}/periods/${id}/${kind}`;

export const isOpen=(period:AirPeriod|null)=>period?.stage==='collecting';
/** 新一期开始了，上一期还没收尾：没公布，或者共享会还没开。 */
export function unfinished(periods:AirPeriod[],current:AirPeriod|null):AirPeriod|null{
 if(!current)return null;
 const last=periods.filter(p=>p.id<current.id).sort((a,b)=>b.id.localeCompare(a.id))[0];
 return last&&(last.stage!=='published'||!last.share.done)?last:null;
}
const timeParts=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
/** 东八区的「12-20 23:59」写法。 */
export function shortTime(value:string|null,withTime=true){
 if(!value)return '';
 const parts=timeParts.formatToParts(new Date(value));
 const get=(type:string)=>parts.find(part=>part.type===type)?.value??'';
 return `${get('month')}-${get('day')}`+(withTime?` ${get('hour')}:${get('minute')}`:'');
}
/** 距截止还有几天（向上取整，最小 0）。 */
export const daysLeft=(period:AirPeriod|null)=>period?Math.max(0,Math.ceil((new Date(period.closes_at).getTime()-Date.now())/86400000)):0;
