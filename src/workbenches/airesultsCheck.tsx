// 「开始核实」弹窗：AI 把要核实的事改写成问同事的话，自动选好提到的人和部门，用企业微信发出去。业务说明见 docs/business/AI成果共享.md。
import {useEffect,useRef,useState} from 'react';
import {CircleAlert,RefreshCw,Send as SendIcon} from 'lucide-react';
import {FormFooter} from '../components/WorkbenchLayout';
import {toast} from '../components/Toaster';
import {airSend,shortTime,useAir} from './airesultsData';
import {Layer,Notice,RecipientPicker,TestDialog,sentText,useLeave,useLoad,type Recipients,type Scope,type SendResult} from './airesultsSend';
import {errText,type Desk,type Ready} from './airesultsReviewParts';

/** 问同事和只问提报人本人是两种话：本人说在用不算，请本人告诉我们是谁在用；原话里已经点名了，就问其他还没弄清的事。 */
type Mode='peer'|'own';
type Info=Recipients&{text:string;own_text:string;/** 提报人的成员号。 */owner:string|null;/** 之前发过。 */again:boolean;title:string;lead:string;/** 问同事时固定的第一句，不能改。 */ask:string;/** 和同事一起选时，提报人单独收到的那一句。 */own_ask:string;pick:{userids:string[];department_ids:string[];/** 重名的，要评审人自己选。 */same:{name:string;options:{kind:'dept'|'member';id:string;meta:string}[]}[];/** 没提到通讯录里的人，先选了提报人。 */fallback:boolean}};
/** 改到一半关掉，再打开还在；发出去以后清空。 */
export type CheckDraft={peer?:string;own?:string;scope?:Scope;/** 已经出过的几版，重新生成时不再重复。 */past?:Partial<Record<Mode,string[]>>};
const LIMIT=400;

export function CheckDialog({row,ask,draft,onDraft,onSent,onClose}:{row:Ready;/** AI 初审写的原话。 */ask:string;draft:CheckDraft;onDraft:(draft:CheckDraft)=>void;onSent:(desk:Desk)=>void;onClose:()=>void}){
 const {periods}=useAir(),period=periods.find(p=>p.id===row.period_id);
 const [leaving,close]=useLeave(onClose);const path=`/reviews/${row.id}/check`,info=useLoad<Info>(path),data=info.data;
 const [writing,setWriting]=useState(false);const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [none,setNone]=useState<Mode|null>(null);const [testing,setTesting]=useState(false);
 const scope:Scope=draft.scope??{everyone:false,department_ids:data?.pick.department_ids??[],userids:data?.pick.userids??[]};
 const mode:Mode=data?.owner&&!scope.department_ids.length&&scope.userids.length===1&&scope.userids[0]===data.owner?'own':'peer',saved=(mode==='own'?data?.own_text:data?.text)??'',text=draft[mode]??saved;
 const stop=useRef<AbortController|null>(null),box=useRef<HTMLTextAreaElement>(null);useEffect(()=>()=>stop.current?.abort(),[]);
 const latest=useRef(draft);latest.current=draft;const put=(change:CheckDraft)=>onDraft({...latest.current,...change});
 const write=async()=>{stop.current?.abort();const ctl=new AbortController();stop.current=ctl;setWriting(true);setError('');setNone(null);
  const past=[...new Set([...(latest.current.past?.[mode]??[]),saved.trim(),text.trim()])].filter(Boolean);
  try{const made=await airSend<{text:string;none:boolean}>('POST',path+'/draft',{past,own:mode==='own'},ctl.signal);if(ctl.signal.aborted)return;
   if(made.none)setNone(mode);else put({[mode]:made.text,past:{...latest.current.past,[mode]:[...past,made.text]}});}
  catch(e){if(!ctl.signal.aborted)setError(errText(e));}finally{if(!ctl.signal.aborted)setWriting(false);}};
 // 第一次打开就让 AI 写好，之后用存下来的；收件人在提报人和同事之间换了，话也跟着换
 const begin=useRef(()=>{});begin.current=()=>{stop.current?.abort();setWriting(false);if(!saved&&draft[mode]===undefined)void write();};
 useEffect(()=>{if(data)begin.current();},[data,mode]);
 useEffect(()=>{const el=box.current;if(!el)return;el.style.height='auto';el.style.height=el.scrollHeight+2+'px';},[text,data]);
 const same=(data?.pick.same??[]).filter(one=>!one.options.some(option=>(option.kind==='dept'?scope.department_ids:scope.userids).includes(option.id)));
 const add=(option:Info['pick']['same'][number]['options'][number])=>{const field=option.kind==='dept'?'department_ids':'userids';put({scope:{...scope,[field]:[...scope[field],option.id]}});};
 const count=scope.department_ids.length+scope.userids.length,heads=scope.department_ids.reduce((sum,id)=>sum+(data?.departments.find(d=>d.id===id)?.members??0),0);
 const ready=Boolean(data?.can_send&&text.trim()&&count&&!writing&&!busy);
 const body={text:text.trim(),department_ids:scope.department_ids,userids:scope.userids};
 const send=async()=>{setBusy(true);setError('');
  try{const desk=await airSend<Desk>('POST',path,body),last=desk.items.find(x=>x.id===row.id)?.review?.checks.at(-1),lost=last?.recipients.filter(x=>!x.ok).map(x=>x.name)??[];
   onDraft({});onSent(desk);toast(lost.length?`已发出，${lost.join('、')}没有送达`:'已发给'+(last?.recipients.map(x=>x.name).join('、')??'同事'),lost.length?{tone:'info',duration:6000}:{});close();}
  catch(e){setError(errText(e));}finally{setBusy(false);}};
 return <Layer label="开始核实" onClose={()=>{if(!busy)close();}} leaving={leaving}>
  {info.error&&<Notice>{info.error}</Notice>}{error&&<Notice>{error}</Notice>}
  {data&&!data.can_send&&<Notice>企业微信还没有配置，暂时不能发送。</Notice>}
  <div className="air-field"><span className="air-field__label rv-final__who"><label htmlFor="rv-check-text">{mode==='own'?'问提报人的话':'要问的话'}</label><button type="button" className="rv-undo" disabled={!data||writing||busy} onClick={()=>void write()}><RefreshCw size={14} strokeWidth={1.75} aria-hidden="true"/>{text?'重新生成':'生成'}</button></span>
   {mode==='peer'&&data&&<p className="rv-check__ask">{data.ask}<small>这句固定会问，同事从三个选项里选；下面写想多了解的</small></p>}
   <div className="rv-check__box" data-busy={writing||!data&&!info.error||undefined}><textarea id="rv-check-text" ref={box} rows={4} maxLength={LIMIT} value={writing?'':text} disabled={!data||writing||busy} placeholder={writing||!data?'':'写下想问同事的话'} onChange={e=>put({[mode]:e.target.value})}/>
    {(writing||!data&&!info.error)&&<span className="rv-check__wait" role="status"><span className="workbench-ai-orb is-busy" aria-hidden="true"/>{writing?'AI 正在写…':'正在打开…'}</span>}</div>
   {none===mode&&<p className="air-field__hint" role="status">{text?'能问的都问过了，没有新的角度。可以用现在这句，或者自己改。':'材料里没有别的要问了。想问什么可以自己写。'}</p>}
   <p className="air-field__hint">原话：{ask}</p></div>
  <div className="air-field"><span className="air-field__label">发给</span>
   {same.map(one=><div key={one.name} className="rv-check__same"><span><CircleAlert size={14} strokeWidth={1.75} aria-hidden="true"/>通讯录里有 <span className="num">{one.options.length}</span> 个「{one.name}」，选要问的那位</span>
     <div>{one.options.map(option=><button key={option.id} type="button" className="secondary-button air-small" disabled={busy} title={option.meta} onClick={()=>add(option)}>{option.meta||'未分部门'}</button>)}</div></div>)}
   <RecipientPicker data={data} value={scope} onChange={value=>{if(!busy)put({scope:value});}}/>
   {data?.owner&&mode==='peer'&&scope.userids.includes(data.owner)&&<p className="air-field__hint">提报人会单独收到一条：「{data.own_ask}」</p>}
   {data?.pick.fallback&&!draft.scope&&<p className="air-field__hint">原话里没有提到通讯录里的同事，先向提报人打听谁在用，再去问那位同事。</p>}
   {data?.again&&!draft.scope&&<p className="air-field__hint">{count?'已经回复的同事没有再选。':'问过的人都回复了，还想问谁就在这里选。'}</p>}
   {(busy||count>0)&&<p className="air-field__hint" role="status">{busy?'正在发送…':<>将{sentText({departments:scope.department_ids.length,members:scope.userids.length,undelivered:[]},'发给')}{heads>0&&`（${heads} 人）`}</>}</p>}</div>
  {row.review.checks.length>0&&<div className="air-field"><span className="air-field__label">发送记录</span><ul className="rv-sent">{row.review.checks.map((check,n)=>{const lost=check.recipients.filter(x=>!x.ok).map(x=>x.name).join('、');return <li key={n} title={check.text}><span className="num">{shortTime(check.sent_at)}</span><span>{check.sent_name}发给{check.recipients.filter(x=>x.ok).map(x=>x.name).join('、')}{lost&&<em>，{lost}没有送达</em>}</span></li>;})}</ul></div>}
  <FormFooter className="rv-check__foot" status={<button type="button" className="secondary-button" disabled={!data?.can_send||!text.trim()||writing||busy||!period} onClick={()=>setTesting(true)}><SendIcon size={16} strokeWidth={1.75} aria-hidden="true"/>测试</button>}>
   <button type="button" className="secondary-button" disabled={busy} onClick={close}>取消</button>
   <button type="button" className="primary-button" disabled={!ready} onClick={()=>void send()}>发送</button></FormFooter>
  {testing&&data&&period&&<TestDialog period={period} name="核实消息" title={data.title} text={`${data.lead}\n${mode==='peer'?data.ask:''}${text.trim()}`} send={to=>airSend<SendResult>('POST',path+'/test',{text:text.trim(),own:mode==='own',department_ids:to.department_ids,userids:to.userids})} onClose={()=>setTesting(false)}/>}
 </Layer>;
}
