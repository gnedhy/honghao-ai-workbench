// 去问清楚：AI 先写好问题，选人，发到对方的企业微信。问同事和问提报人分开写，可以一次一起发。
import {useEffect,useRef,useState} from 'react';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {Panel,PanelButtons} from '../components/Pop';
import {toast} from '../components/Toaster';
import {Plus,X} from '../icons';
import {airSend,useAir} from './airesultsData';
import {cx,errorText,useAct} from './airesultsKit';
import {NOBODY,PeoplePicks,TryMenu,useLoad,type Recipients,type Scope,type SendResult} from './airesultsPeople';
import type {Desk,Ready} from './airesultsReviewParts';

type To='owner'|'peer';
type Asked={to:To;text:string;userids:string[];department_ids:string[];/** 重名的，要评审人自己选。 */same:{name:string;options:{kind:'dept'|'member';id:string;meta:string}[]}[];/** 材料里写的是谁，通讯录里对不上。 */who:string};
type Block=Asked&{past:string[]};
type Info=Recipients&{/** 要核实的事列过没有。 */listed:boolean;/** 提报人的成员号，找不到时为空。 */owner:string|null;title:string;lead:string;again:boolean;blocks:Asked[];/** 已经问出去的。 */past:string[]};
/** 改到一半关掉，再打开还在；发出去以后清空。on 是这次问不问这一边。 */
export type AskDraft={on?:Record<To,boolean>;asked?:Record<To,Block>};
const EMPTY=(to:To):Block=>({to,text:'',userids:[],department_ids:[],same:[],who:'',past:[]});

/** 一边的问题：AI 写好，点文字就能改，也能换个问法。 */
function Question({block,path,past,disabled,onChange,hint}:{block:Block;path:string;past:string[];disabled:boolean;onChange:(change:Partial<Block>)=>void;hint:string}){
 const [writing,setWriting]=useState(false),[note,setNote]=useState(''),stop=useRef<AbortController|null>(null),tried=useRef(false);useEffect(()=>()=>stop.current?.abort(),[]);
 const write=async()=>{stop.current?.abort();const ctl=new AbortController();stop.current=ctl;tried.current=true;setWriting(true);setNote('');const used=[...new Set([...block.past,block.text.trim()])].filter(Boolean);
  try{const made=await airSend<{text:string;none:boolean}>('POST',`${path}/draft`,{to:block.to,past:[...past,...used]},ctl.signal);if(ctl.signal.aborted)return;
   if(made.none)setNote(block.text?'能问的都问过了，可以用现在这句，或者自己改。':'没有别的要问了，想问什么可以自己写。');else onChange({text:made.text,past:[...used,made.text]});}
  catch(error){if(!ctl.signal.aborted)setNote(errorText(error));}finally{if(!ctl.signal.aborted)setWriting(false);}};
 const begin=useRef(write);begin.current=write;const empty=!block.text;
 useEffect(()=>{if(empty&&!tried.current)void begin.current();},[empty]);
 return <><textarea className="rv-box" aria-label={block.to==='owner'?'问提报人什么':'问同事什么'} maxLength={400} placeholder={writing?'AI 正在写':'写下想问的话'} value={writing?'':block.text} disabled={writing||disabled} onChange={e=>onChange({text:e.target.value})}/>
  <div className="rv-to"><small role="status" style={{flex:1}}>{note||hint}</small><button type="button" className="rv-add" disabled={writing||disabled} onClick={()=>void write()}>{writing?'正在写':'换个问法'}</button></div></>;
}

export function AskPane({row,draft,onDraft,onDesk,onClose}:{row:Ready;draft:AskDraft;onDraft:(draft:AskDraft)=>void;onDesk:(desk:Desk)=>void;onClose:()=>void}){
 const {periods}=useAir(),period=periods.find(p=>p.id===row.period_id),path=`/reviews/${row.id}/check`,info=useLoad<Info>(path),data=info.data?.listed?info.data:null,{busy,act}=useAct();
 const [note,setNote]=useState(''),[adding,setAdding]=useState<To|null>(null),latest=useRef(draft);latest.current=draft;
 const save=(next:AskDraft)=>{latest.current=next;onDraft(next);},put=(to:To,change:Partial<Block>)=>save({...latest.current,asked:{...latest.current.asked!,[to]:{...latest.current.asked![to],...change}}}),turn=(to:To,on:boolean)=>save({...latest.current,on:{...latest.current.on!,[to]:on}});
 // 早先初审的没有列过要核实的事，先列好再打开
 const listing=useRef(false),missing=!!info.data&&!info.data.listed;
 useEffect(()=>{if(!missing||listing.current)return;listing.current=true;airSend<Desk>('POST',`${path}/gaps`,{}).then(desk=>{onDesk(desk);info.reload();},error=>setNote(errorText(error)));},[missing,path,onDesk,info]);
 useEffect(()=>{if(!data||latest.current.asked)return;const find=(at:To):Block=>({...EMPTY(at),...data.blocks.find(x=>x.to===at),...(at==='owner'&&data.owner?{userids:[data.owner]}:{}),past:[]}),peer=data.blocks.some(x=>x.to==='peer'),owner=data.blocks.some(x=>x.to==='owner');
  const next={on:{peer:peer||!owner,owner:owner&&!peer},asked:{owner:find('owner'),peer:find('peer')}};latest.current=next;onDraft(next);},[data,onDraft]);
 const {on,asked}=draft,peer=asked?.peer,owner=asked?.owner,first=row.owner_name.split('、')[0];
 const choose=(to:To,scope:Scope)=>{if(to==='owner')return put('owner',{userids:scope.userids.slice(-1)});
  // 选到提报人本人：单独问，不和同事混在一条里
  if(data?.owner&&scope.userids.includes(data.owner)){turn('owner',true);scope={...scope,userids:scope.userids.filter(id=>id!==data.owner)};}
  put('peer',{userids:scope.userids,department_ids:scope.department_ids});};
 const chosen=([...(on?.peer&&peer?[peer]:[]),...(on?.owner&&owner?[owner]:[])]),people=chosen.reduce((n,x)=>n+x.userids.length,0),units=chosen.reduce((n,x)=>n+x.department_ids.length,0),lacks=chosen.some(x=>!x.userids.length&&!x.department_ids.length),blank=chosen.some(x=>!x.text.trim());
 const messages=(scope?:Scope)=>chosen.map(x=>({text:x.text.trim(),own:x.to==='owner',department_ids:(scope??x).department_ids,userids:(scope??x).userids}));
 const send=(close:()=>void)=>act('send','没有发出去',async()=>{const before=row.review.checks.length,desk=await airSend<Desk>('POST',path,{messages:messages()}),lost=desk.items.find(x=>x.id===row.id)?.review?.checks.slice(before).flatMap(check=>check.recipients).filter(x=>!x.ok).map(x=>x.name)??[];
  onDraft({});onDesk(desk);toast(lost.length?`发出去了，${lost.join('、')}没有收到`:'发出去了，回复了会提醒你',lost.length?{tone:'info',duration:6000}:{});close();});
 const member=(id:string)=>data?.members.find(m=>m.userid===id)?.name??'一个人',depart=(id:string)=>data?.departments.find(d=>d.id===id),crowd=peer?.department_ids.reduce((n,id)=>n+(depart(id)?.members??0),0)??0;
 const chips=(to:To,block:Block)=><>{block.department_ids.map(id=><button key={id} type="button" className="rv-chip" aria-label={`不问${depart(id)?.name??'这个部门'}`} disabled={!!busy} onClick={()=>put(to,{department_ids:block.department_ids.filter(x=>x!==id)})}>{depart(id)?.name??'一个部门'}<X size={14}/></button>)}{block.userids.map(id=><button key={id} type="button" className="rv-chip" aria-label={`不问${member(id)}`} disabled={!!busy} onClick={()=>put(to,{userids:block.userids.filter(x=>x!==id)})}>{member(id)}<X size={14}/></button>)}<button type="button" className="rv-add" aria-haspopup="dialog" disabled={!!busy} onClick={()=>setAdding(to)}><Plus size={16}/>加人</button></>;
 const same=(to:To,block:Block)=>block.same.filter(x=>!x.options.some(o=>(o.kind==='dept'?block.department_ids:block.userids).includes(o.id))).map(x=><div key={x.name}><small>通讯录里有 {x.options.length} 个「{x.name}」，选要问的那位</small><div className="aw-picks" style={{marginTop:8}}>{x.options.map(o=><button key={o.id} type="button" onClick={()=>put(to,o.kind==='dept'?{department_ids:[...block.department_ids,o.id]}:{userids:[...block.userids,o.id]})}>{o.meta||'没有分部门'}</button>)}</div></div>);
 return <><DialogPane label="问清楚" className="aw-d aw-mid rv-d rv-ask0" busy={!!busy} onClose={onClose} header={close=><><b>问清楚</b><em title={row.name}>{row.name}</em><span className="pane__gap"/><PaneClose onClick={close}/></>}>{close=><>
  <div className="pane__body aw-body" tabIndex={-1}><div>{info.error&&<p className="aw-note" role="alert">{info.error}</p>}{data&&!data.can_send&&<p className="aw-note" role="alert">还没有接企业微信，发不了。</p>}
   {(!data||!peer||!owner||!on)&&!info.error&&<p className="aw-note" role="status">{note||(missing?'AI 正在列要问的事':'正在打开')}</p>}
   {data&&peer&&owner&&on&&<>
    <div className={cx('rv-block',!on.peer&&'is-off')}><div className="rv-to">{on.peer?<>问{chips('peer',peer)}{on.owner&&<button type="button" className="rv-add" style={{marginLeft:'auto'}} onClick={()=>turn('peer',false)}>不问同事</button>}</>:<button type="button" className="rv-add" onClick={()=>turn('peer',true)}><Plus size={16}/>也问问同事</button>}</div>
     {on.peer&&<>{same('peer',peer)}{peer.who&&!peer.userids.length&&!peer.department_ids.length&&<small>材料里写的是「{peer.who}」，通讯录里对不上，点「加人」搜一下。</small>}<Question block={peer} path={path} past={data.past} disabled={!!busy} onChange={change=>put('peer',change)} hint={peer.department_ids.length?`${peer.department_ids.map(id=>depart(id)?.name).join('、')}的每个人都会收到，一共 ${crowd} 个人`:'AI 写的，点文字可以改'}/></>}</div>
    <div className={cx('rv-block',!on.owner&&'is-off')}><div className="rv-to">{on.owner?<>问提报人{data.owner?<span className="rv-chip">{first}</span>:chips('owner',owner)}{on.peer&&<button type="button" className="rv-add" style={{marginLeft:'auto'}} onClick={()=>turn('owner',false)}>不问提报人</button>}</>:<button type="button" className="rv-add" onClick={()=>turn('owner',true)}><Plus size={16}/>也问问提报人{first}</button>}</div>
     {on.owner&&<>{same('owner',owner)}{!data.owner&&!owner.userids.length&&<small>通讯录里没有找到「{owner.who||first}」，点「加人」选一位。</small>}<Question block={owner} path={path} past={data.past} disabled={!!busy} onChange={change=>put('owner',change)} hint="AI 写的，点文字可以改"/></>}</div></>}</div></div>
  <footer className="aw-end"><small>发到企业微信，回复了会提醒你</small>{data&&period&&!blank&&<TryMenu period={period} title={data.title} texts={messages().map(x=>`${data.lead}\n${x.text}`)} display="先发给自己看看" send={scope=>airSend<SendResult>('POST',`${path}/test`,{messages:messages(scope)})}/>}<button type="button" className="aw-b is-main" disabled={!data?.can_send||!!busy||lacks||blank||!chosen.length} onClick={()=>void send(close)}>{busy?'正在发':lacks||!chosen.length?'先选问谁':`发给 ${[people&&`${people} 个人`,units&&`${units} 个部门`].filter(Boolean).join('、')}`}</button></footer></>}</DialogPane>
  {adding&&data&&asked&&<Panel title="问谁" width={340} className="aw-pop" onClose={()=>setAdding(null)}><PeoplePicks people={adding==='owner'} data={data} common={adding==='peer'?data.blocks.filter(x=>x.to==='peer').flatMap(x=>[...x.userids,...x.department_ids]):[]} value={{...NOBODY,userids:asked[adding].userids,department_ids:asked[adding].department_ids}} onChange={scope=>choose(adding,scope)}/><PanelButtons><button type="button" className="is-main" onClick={()=>setAdding(null)}>好了</button></PanelButtons></Panel>}</>;
}
