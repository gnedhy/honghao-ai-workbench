// 企业微信通知共用的部分：选收件人、卡片预览、测试发送，和叠在抽屉上面的一层弹窗。期次设置和成果评审的锁定弹窗都用它。
import {useCallback,useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {lessMotion} from '../motion';
import {Check,CircleAlert,Plus,Search,Send,X} from 'lucide-react';
import {EmptyState,FormFooter} from '../components/WorkbenchLayout';
import {airGet,airWrite,type AirPeriod} from './airesultsData';
import { openModal } from "../components/backStep";

const errText=(error:unknown)=>error instanceof Error?error.message:'操作没有完成，请重试';
export function Notice({children}:{children:ReactNode}){
 return <div className="air-minepeek__miss" role="alert"><CircleAlert size={16} strokeWidth={1.75} aria-hidden="true"/><span>{children}</span></div>;
}
/** 读一个只读接口；path 或 dep 变了重新读，重读期间保留上一次的结果。 */
export function useLoad<T>(path:string|null,dep?:unknown){
 const [state,setState]=useState<{path:string|null;data:T|null;error:string}>({path:null,data:null,error:''});
 useEffect(()=>{if(!path)return;const ctl=new AbortController();
  airGet<T>(path,ctl.signal).then(data=>setState({path,data,error:''}),e=>{if(!ctl.signal.aborted)setState(s=>({path,data:s.path===path?s.data:null,error:errText(e)}));});
  return()=>ctl.abort();},[path,dep]);
 const fresh=state.path===path;
 return {data:fresh?state.data:null,error:fresh?state.error:'',loading:!fresh,set:(data:T)=>setState({path,data,error:''})};
}

/** 时刻 → 东八区的 `2026-12-20T23:59`。 */
export const toLocal=(instant:string|number)=>new Date(new Date(instant).getTime()+8*3600000).toISOString().slice(0,16);
export const nowLocal=()=>toLocal(Date.now());

/** 和服务端一样把 {期次} {截止时间} {剩余天数} 换成实际值，用于预览。 */
function renderNotice(template:string,period:AirPeriod,closes:string){
 const day=(local:string)=>Date.parse(local.slice(0,10)+'T00:00:00Z');
 const days=Math.max(0,Math.round((day(closes)-day(nowLocal()))/86400000));
 return template.replaceAll('{期次}',`${+period.id.slice(5)} 月期`).replaceAll('{截止时间}',`${+closes.slice(5,7)} 月 ${+closes.slice(8,10)} 日 ${closes.slice(11,16)}`).replaceAll('{剩余天数}',String(days));
}
export function NoticePreview({period,title,text,closes=toLocal(period.closes_at)}:{period:AirPeriod;title:string;text:string;closes?:string}){
 return <div className="air-notice__preview" aria-label="卡片预览"><span className="air-pclosed__tag">预览</span><strong>{renderNotice(title,period,closes)}</strong><p>{renderNotice(text,period,closes)}</p></div>;
}

/* ---------- 收件人：通讯录里的部门和成员，用于发送范围、测试和立即发送 ---------- */
export type Recipients={can_send:boolean;me:string|null;departments:{id:string;name:string;path:string;members:number}[];members:{userid:string;name:string;department:string}[]};
export type Scope={everyone:boolean;department_ids:string[];userids:string[]};
export type SendResult={everyone?:boolean;departments:number;members:number;undelivered:string[]};
type Pick={key:string;kind:'dept'|'member';id:string;name:string;meta:string;size:number};
export const SCOPE_MODES=['all','pick'] as const;
export const scopeText=(scope:Scope)=>scope.everyone?'发给全员':`发给 ${[scope.department_ids.length&&`${scope.department_ids.length} 个部门`,scope.userids.length&&`${scope.userids.length} 人`].filter(Boolean).join('、')||'指定的人'}`;
export const sentText=(r:SendResult,verb='已发给')=>r.everyone?`${verb}全员`:`${verb} ${[r.members&&`${r.members} 人`,r.departments&&`${r.departments} 个部门`].filter(Boolean).join('、')}`;
/** 搜姓名或部门，点选加入；已选的显示成标签。value 只存部门 id 和成员号。 */
export function RecipientPicker({data,value,onChange,autoFocus=false,people=false,fold=false,only=false}:{/** 选了人以后收起搜索框，点「加人」再出来。 */fold?:boolean;/** 只看已选的，不能再加。 */only?:boolean;data:Recipients|null;/** 只能选人，不能选部门。 */people?:boolean;value:Scope;onChange:(v:Scope)=>void;autoFocus?:boolean}){
 const [query,setQuery]=useState('');const [adding,setAdding]=useState(false);
 const options=useMemo<Pick[]>(()=>data?[
  ...data.departments.map(d=>({key:'d:'+d.id,kind:'dept' as const,id:d.id,name:d.name,meta:d.path,size:d.members})),
  ...data.members.map(m=>({key:'m:'+m.userid,kind:'member' as const,id:m.userid,name:m.name,meta:m.department,size:1}))]:[],[data]);
 const byKey=useMemo(()=>new Map(options.map(o=>[o.key,o])),[options]);
 const picked=[...value.department_ids.map(id=>'d:'+id),...value.userids.map(id=>'m:'+id)].map(key=>byKey.get(key)??{key,kind:key[0]==='d'?'dept' as const:'member' as const,id:key.slice(2),name:key.slice(2),meta:'',size:0});
 const has=(o:Pick)=>picked.some(p=>p.key===o.key);
 const toggle=(o:Pick)=>{const field=o.kind==='dept'?'department_ids':'userids';const list=value[field];onChange({...value,[field]:list.includes(o.id)?list.filter(x=>x!==o.id):[...list,o.id]});};
 const q=query.trim().toLowerCase();
 const found=q?options.filter(o=>o.name.toLowerCase().includes(q)||o.meta.toLowerCase().includes(q)).slice(0,40):[];
 const shut=only||fold&&!adding&&picked.length>0;
 return <div className="air-invite__pick">
  {!shut&&<label className="air-search"><Search size={16} strokeWidth={1.75} aria-hidden="true"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder={people?'搜索姓名，添加其他人':'搜索姓名或部门'} aria-label="搜索收件人" autoFocus={autoFocus||adding}/></label>}
  {picked.length>0&&<div className="air-invite__chips">{picked.map(p=><span key={p.key} className="air-chip">{p.name}{p.kind==='dept'?<small>{p.size} 人</small>:fold&&p.meta&&<small>{p.meta.split(/\s*\/\s*/).at(-1)}</small>}<button type="button" aria-label={`移除${p.name}`} onClick={()=>toggle(p)}><X size={14} strokeWidth={1.75}/></button></span>)}{fold&&shut&&!only&&<button type="button" className="rv-undo" onClick={()=>setAdding(true)}><Plus size={14} strokeWidth={1.75} aria-hidden="true"/>加人</button>}</div>}
  {q&&!shut?<ul className="air-invite__list" aria-label="搜索结果">{found.length?found.map(o=><li key={o.key}><button type="button" aria-pressed={has(o)} className={has(o)?'is-on':''} onClick={()=>toggle(o)}>
    <span className="air-invite__main"><strong>{o.name}</strong><small>{o.kind==='dept'?<>部门 · <span className="num">{o.size}</span> 人{o.meta!==o.name&&` · ${o.meta}`}</>:o.meta||'未分部门'}</small></span>
    {has(o)&&<Check size={16} strokeWidth={1.75} aria-hidden="true"/>}</button></li>):<li><EmptyState icon={Search} title={people?'没有找到这个人':'没有找到对应的人或部门'} inline/></li>}</ul>
   :!picked.length&&<p className="air-field__hint">{people?'还没有选人，搜姓名添加。':'搜姓名选人，或搜部门名发给整个部门（含下级部门）。'}</p>}
 </div>;
}
/** 收起或关闭前先播完退场动效（减少动态效果时直接关）；leaving 期间界面不再响应点击。 */
const LEAVE_MS=120;
export function useLeave(done:()=>void):[boolean,()=>void]{
 const [leaving,setLeaving]=useState(false);
 const timer=useRef<number|undefined>(undefined);
 useEffect(()=>()=>window.clearTimeout(timer.current),[]);
 const leave=useCallback(()=>{
  if(lessMotion()){done();return;}
  setLeaving(true);timer.current=window.setTimeout(()=>{setLeaving(false);done();},LEAVE_MS);
 },[done]);
 return [leaving,leave];
}
/** 在期次设置抽屉之上再开一层：用原生对话框进顶层，Esc 只关这一层。 */
export function Layer({label,onClose,leaving=false,children}:{label:string;onClose:()=>void;leaving?:boolean;children:ReactNode}){
 const box=useRef<HTMLDialogElement>(null);
 useEffect(()=>{const el=box.current;if(el)openModal(el);return()=>el?.close();},[]);
 return <dialog ref={box} className="air-layer" data-leaving={leaving||undefined} aria-label={label} onCancel={e=>{e.preventDefault();e.stopPropagation();onClose();}} onKeyDown={e=>{if(e.key==='Escape')e.stopPropagation();}}>
  <div className="air-modal-backdrop" onClick={onClose}><div className="air-modal air-invite" onClick={e=>e.stopPropagation()}>
   <header><h2>{label}</h2><button type="button" className="icon-button" aria-label="关闭" onClick={onClose}><X size={18} strokeWidth={1.75}/></button></header>
   {children}
  </div></div></dialog>;
}
/** 测试：先选试发给谁（默认自己），再按正在改的内容发一张标「【测试】」的卡片。 */
export function TestDialog({period,kind='',name,title,text,more=[],closes=toLocal(period.closes_at),send:deliver,onClose}:{period:AirPeriod;kind?:string;/** 不是期次通知的，自己给发送的方法。 */send?:(to:Scope)=>Promise<SendResult>;/** 弹窗标题里的通知名。 */name:string;title:string;text:string;/** 一起试发的其他几条。 */more?:string[];closes?:string;onClose:()=>void}){
 const [leaving,close]=useLeave(onClose);
 const targets=useLoad<Recipients>(`/periods/${period.id}/recipients`);
 const data=targets.data;
 const [picked,setPicked]=useState<Scope|null>(null);
 const value=picked??{everyone:false,department_ids:[],userids:data?.me?[data.me]:[]};
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [result,setResult]=useState<SendResult|null>(null);
 const count=value.department_ids.length+value.userids.length;
 const ready=!!data?.can_send&&!busy&&count>0;
 const send=async()=>{
  if(!ready)return;
  setBusy(true);setError('');setResult(null);
  try{setResult(await (deliver?deliver(value):airWrite<SendResult>('POST',`/periods/${period.id}/notices/test`,{kind,title,text,department_ids:value.department_ids,userids:value.userids})));}
  catch(e){setError(errText(e));}
  finally{setBusy(false);}
 };
 return <Layer label={`测试「${name}」`} onClose={close} leaving={leaving}>
  {targets.error&&<Notice>{targets.error}</Notice>}
  {data&&!data.can_send&&<Notice>企业微信还没有配置，暂时不能测试。</Notice>}
  {error&&<Notice>{error}</Notice>}
  {[text,...more].map((one,n)=><NoticePreview key={n} period={period} title={'【测试】'+title} text={one} closes={closes}/>)}
  <div className="air-field"><span className="air-field__label">试发给</span>
   <RecipientPicker data={data} value={value} onChange={v=>{setPicked(v);setResult(null);}}/></div>
  <FormFooter status={<span key={busy?'busy':result?'done':'idle'} className={'air-muted air-fade'+(result?.undelivered.length?' air-invite__warn':'')} role="status">{busy?'正在发送…':result?sentText(result,'已试发给')+(result.undelivered.length?`，其中没送达：${result.undelivered.join('、')}`:''):'只发给选中的人，不算正式发送'}</span>}>
   <button type="button" className="secondary-button" onClick={close}>{result?'完成':'取消'}</button>
   <button type="button" className="primary-button" disabled={!ready} onClick={()=>void send()}><Send size={16} strokeWidth={1.75}/>发送测试</button>
  </FormFooter>
 </Layer>;
}
