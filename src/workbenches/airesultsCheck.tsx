// 「开始核实」弹窗：按要核实的事分开问提报人和同事，问题 AI 先写好，用企业微信发出去。业务说明见 docs/business/AI成果共享.md。
import {useEffect,useRef,useState} from 'react';
import {CircleAlert,Plus,RefreshCw,Send as SendIcon} from 'lucide-react';
import {FormFooter} from '../components/WorkbenchLayout';
import {toast} from '../components/Toaster';
import {airSend,shortTime,useAir} from './airesultsData';
import {Layer,Notice,RecipientPicker,TestDialog,useLeave,useLoad,type Recipients,type SendResult} from './airesultsSend';
import {errText,type Desk,type Ready} from './airesultsReviewParts';

type To='owner'|'peer';
type Same={name:string;options:{kind:'dept'|'member';id:string;meta:string}[]}[];
type Asked={to:To;text:string;userids:string[];department_ids:string[];/** 重名的，要评审人自己选。 */same:Same;/** 材料里写的是谁，通讯录里对不上。 */who:string};
type Info=Recipients&{/** 要核实的事列过没有。 */listed:boolean;/** 提报人的成员号，找不到时为空。 */owner:string|null;title:string;lead:string;/** 之前发过。 */again:boolean;blocks:Asked[];/** 已经问出去的。 */past:string[]};
/** 一块问题；off 是人移光以后收起来的，问题留着。past 是这一块出过的几版。 */
type Block=Asked&{id:number;off?:boolean;past:string[]};
/** 改到一半关掉，再打开还在；发出去以后清空。 */
export type CheckDraft={blocks?:Block[]};
const LIMIT=400,NAMES:Record<To,string>={owner:'问提报人',peer:'问同事'};
const people=(block:Block)=>block.userids.length+block.department_ids.length;

function AskBlock({block,data,busy,writing,none,onChange,onWrite}:{block:Block;data:Info;busy:boolean;writing:boolean;/** AI 说没有别的可问。 */none:boolean;onChange:(change:Partial<Block>)=>void;onWrite:()=>void}){
 const box=useRef<HTMLTextAreaElement>(null),{to,text}=block,owner=to==='owner';
 useEffect(()=>{const el=box.current;if(!el)return;el.style.height='auto';el.style.height=el.scrollHeight+2+'px';},[text,writing]);
 const same=block.same.filter(one=>!one.options.some(option=>(option.kind==='dept'?block.department_ids:block.userids).includes(option.id)));
 return <section className="rv-to" aria-label={NAMES[to]}><header><strong>{NAMES[to]}</strong><button type="button" className="rv-undo" disabled={writing||busy} onClick={onWrite}><RefreshCw size={14} strokeWidth={1.75} aria-hidden="true"/>{text?'重新生成':'生成'}</button></header>
  {same.map(one=><div key={one.name} className="rv-check__same"><span><CircleAlert size={14} strokeWidth={1.75} aria-hidden="true"/>通讯录里有 <span className="num">{one.options.length}</span> 个「{one.name}」，选要问的那位</span>
    <div>{one.options.map(option=>{const field=option.kind==='dept'?'department_ids':'userids';return <button key={option.id} type="button" className="secondary-button air-small" disabled={busy} title={option.meta} onClick={()=>onChange({[field]:[...block[field],option.id]})}>{option.meta||'未分部门'}</button>;})}</div></div>)}
  {block.who&&!people(block)&&<p className="air-field__hint">{owner?`通讯录里没有找到提报人「${block.who}」，搜姓名选一位。`:`材料里写的是「${block.who}」，通讯录里对不上，选一位要问的同事。`}</p>}
  <RecipientPicker data={data} fold people={owner} only={owner&&Boolean(data.owner)} value={{everyone:false,department_ids:block.department_ids,userids:block.userids}} onChange={({department_ids,userids})=>{if(!busy)onChange({department_ids,userids});}}/>
  <div className="air-field"><div className="rv-check__box" data-busy={writing||undefined}><textarea ref={box} rows={1} maxLength={LIMIT} aria-label={NAMES[to]+'的话'} value={writing?'':text} disabled={writing||busy} placeholder={writing?'':'写下想问的话'} onChange={e=>onChange({text:e.target.value})}/>
    {writing&&<span className="rv-check__wait" role="status"><span className="workbench-ai-orb is-busy" aria-hidden="true"/>AI 正在写…</span>}</div>
   {none&&<p className="air-field__hint" role="status">{text?'能问的都问过了，可以用现在这句，或者自己改。':'没有别的要问了，想问什么可以自己写。'}</p>}
   {!owner&&<p className="air-field__hint">同事先选“在用、用过、没用过”，再回答这句。</p>}</div></section>;
}

export function CheckDialog({row,draft,onDraft,onDesk,onSent,onClose}:{row:Ready;draft:CheckDraft;onDraft:(draft:CheckDraft)=>void;/** 补列了要核实的事，换上新的评审数据。 */onDesk:(desk:Desk)=>void;onSent:(desk:Desk)=>void;onClose:()=>void}){
 const {periods}=useAir(),period=periods.find(p=>p.id===row.period_id);
 const [turn,setTurn]=useState(0);const [leaving,close]=useLeave(onClose);const path=`/reviews/${row.id}/check`,info=useLoad<Info>(path,turn),data=info.data?.listed?info.data:null;
 const [writing,setWriting]=useState<number[]>([]);const [none,setNone]=useState<number[]>([]);const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [testing,setTesting]=useState(false);
 const latest=useRef(draft);latest.current=draft;const blocks=draft.blocks??[],shown=blocks.filter(block=>!block.off);
 const put=(next:Block[])=>{latest.current={blocks:next};onDraft(latest.current);};
 const change=(id:number,to:Partial<Block>)=>put((latest.current.blocks??[]).map(block=>block.id===id?{...block,...to}:block));
 // 移掉最后一个人就收起这一块；只剩这一块时留着，好重新选人
 const edit=(id:number,to:Partial<Block>)=>{const was=blocks.find(block=>block.id===id)!,next={...was,...to};change(id,people(was)>0&&!people(next)&&shown.length>1?{...to,off:true}:to);};
 const stops=useRef(new Map<number,AbortController>()),tried=useRef(new Set<number>());useEffect(()=>{const all=stops.current;return()=>all.forEach(stop=>stop.abort());},[]);
 const write=async(block:Block)=>{stops.current.get(block.id)?.abort();const ctl=new AbortController();stops.current.set(block.id,ctl);tried.current.add(block.id);setWriting(list=>[...list,block.id]);setNone(list=>list.filter(id=>id!==block.id));setError('');
  const past=[...new Set([...block.past,block.text.trim()])].filter(Boolean);
  try{const made=await airSend<{text:string;none:boolean}>('POST',path+'/draft',{to:block.to,past:[...(data?.past??[]),...past]},ctl.signal);if(ctl.signal.aborted)return;
   if(made.none)setNone(list=>[...list,block.id]);else change(block.id,{text:made.text,past:[...past,made.text]});}
  catch(e){if(!ctl.signal.aborted)setError(errText(e));}finally{if(!ctl.signal.aborted)setWriting(list=>list.filter(id=>id!==block.id));}};
 // 早先初审的没有列过要核实的事，先列好再打开
 const listing=useRef(false),missing=Boolean(info.data&&!info.data.listed);
 const list=async()=>{setError('');try{onDesk(await airSend<Desk>('POST',path+'/gaps',{}));setTurn(n=>n+1);}catch(e){setError(errText(e));}};
 const start=useRef(()=>{});start.current=()=>{if(missing&&!listing.current){listing.current=true;void list();}
  if(data&&!latest.current.blocks)put(data.blocks.map((block,id)=>({...block,id,past:[]})));};
 useEffect(()=>start.current(),[data,missing]);
 // 还没有写好问题的，打开时让 AI 写
 const empty=data?shown.find(block=>!block.text&&!tried.current.has(block.id)):undefined;const fill=useRef(()=>{});fill.current=()=>{if(empty)void write(empty);};
 useEffect(()=>fill.current(),[empty?.id]);
 const add=(to:To)=>{const back=blocks.find(block=>block.off&&block.to===to),userids=to==='owner'&&data?.owner?[data.owner]:[];
  if(back)change(back.id,{off:false,userids});
  else put([...blocks,{id:Math.max(-1,...blocks.map(block=>block.id))+1,to,text:'',userids,department_ids:[],same:[],who:to==='owner'&&!data?.owner?row.owner_name??'':'',past:[]}]);};
 const ready=shown.filter(block=>people(block)&&block.text.trim()),heads=ready.reduce((sum,block)=>sum+block.userids.length,0),units=ready.reduce((sum,block)=>sum+block.department_ids.length,0);
 const able=Boolean(data?.can_send&&ready.length&&!busy&&!shown.some(block=>people(block)&&(!block.text.trim()||writing.includes(block.id))));
 const messages=(to?:{department_ids:string[];userids:string[]})=>(to?shown.filter(block=>block.text.trim()):ready).map(block=>({text:block.text.trim(),own:block.to==='owner',department_ids:(to??block).department_ids,userids:(to??block).userids}));
 const send=async()=>{setBusy(true);setError('');const before=row.review.checks.length;
  try{const desk=await airSend<Desk>('POST',path,{messages:messages()}),to=desk.items.find(x=>x.id===row.id)?.review?.checks.slice(before).flatMap(check=>check.recipients)??[],lost=to.filter(x=>!x.ok).map(x=>x.name);
   onDraft({});onSent(desk);toast(lost.length?`已发出，${lost.join('、')}没有送达`:'已发给'+to.map(x=>x.name).join('、'),lost.length?{tone:'info',duration:6000}:{});close();}
  catch(e){setError(errText(e));}finally{setBusy(false);}};
 // 提报人只在「问提报人」里；已经在别的一块里的人不能再选
 const pickable=(block:Block):Info=>{if(!data)return data!;if(block.to==='owner')return data;const taken=new Set([data.owner,...shown.filter(x=>x!==block).flatMap(x=>[...x.userids,...x.department_ids])]);
  return {...data,members:data.members.filter(x=>!taken.has(x.userid)),departments:data.departments.filter(x=>!taken.has(x.id))};};
 const texts=shown.filter(block=>block.text.trim()).map(block=>`${data?.lead}\n${block.text.trim()}`);
 return <Layer label="开始核实" onClose={()=>{if(!busy)close();}} leaving={leaving}>
  {info.error&&<Notice>{info.error}</Notice>}{error&&<Notice>{error}</Notice>}
  {data&&!data.can_send&&<Notice>企业微信还没有配置，暂时不能发送。</Notice>}
  {!data&&!info.error&&(error?<button type="button" className="secondary-button" onClick={()=>void list()}>重试</button>:<p className="rv-reading" role="status"><span className="workbench-ai-orb is-busy" aria-hidden="true"/>{missing?'AI 正在对照评分规则，列出要核实的事…':'正在打开…'}</p>)}
  {data&&shown.map(block=><AskBlock key={block.id} block={block} data={pickable(block)} busy={busy} writing={writing.includes(block.id)} none={none.includes(block.id)} onChange={to=>edit(block.id,to)} onWrite={()=>void write(block)}/>)}
  {data&&(['peer','owner'] as const).filter(to=>!shown.some(block=>block.to===to)).map(to=><button key={to} type="button" className="rv-add" disabled={busy} onClick={()=>add(to)}><Plus size={16} strokeWidth={1.75} aria-hidden="true"/><strong>{to==='peer'?'再问同事':'再问提报人'}</strong><small>{to==='peer'?'选好人，AI 会写好问题':'AI 会写好问题'}</small></button>)}
  {row.review.checks.length>0&&<div className="air-field"><span className="air-field__label">发送记录</span><ul className="rv-sent">{row.review.checks.map((check,n)=>{const lost=check.recipients.filter(x=>!x.ok).map(x=>x.name).join('、');return <li key={n} title={check.text}><span className="num">{shortTime(check.sent_at)}</span><span>{check.sent_name}发给{check.recipients.filter(x=>x.ok).map(x=>x.name).join('、')}{lost&&<em>，{lost}没有送达</em>}</span></li>;})}</ul></div>}
  <FormFooter className="rv-check__foot" status={<button type="button" className="secondary-button" disabled={!data?.can_send||!texts.length||writing.length>0||busy||!period} onClick={()=>setTesting(true)}><SendIcon size={16} strokeWidth={1.75} aria-hidden="true"/>测试</button>}>
   <button type="button" className="secondary-button" disabled={busy} onClick={close}>取消</button>
   <button type="button" className="primary-button" disabled={!able} onClick={()=>void send()}>{busy?'正在发送…':heads+units?`发给 ${[heads&&`${heads} 人`,units&&`${units} 个部门`].filter(Boolean).join('、')}`:'发送'}</button></FormFooter>
  {testing&&data&&period&&<TestDialog period={period} name="核实消息" title={data.title} text={texts[0]} more={texts.slice(1)} send={to=>airSend<SendResult>('POST',path+'/test',{messages:messages(to)})} onClose={()=>setTesting(false)}/>}
 </Layer>;
}
