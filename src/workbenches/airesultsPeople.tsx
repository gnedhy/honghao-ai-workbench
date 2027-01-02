// AI成果共享里几处共用的：读接口、找人、写时间、试发消息。
import {useCallback,useEffect,useMemo,useState,type ReactNode} from 'react';
import {Panel,PanelButtons} from '../components/Pop';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {toast} from '../components/Toaster';
import {CalendarDays,ChevronDown,ChevronLeft,ChevronRight} from '../icons';
import {airGet,airWrite,type AirPeriod} from './airesultsData';
import {errorText,fail} from './airesultsKit';

/** 读一个只读接口；path 或 dep 变了重新读，重读期间保留上一次的结果。 */
export function useLoad<T>(path:string|null,dep?:unknown){
 const [state,setState]=useState<{path:string|null;data:T|null;error:string}>({path:null,data:null,error:''}),[again,setAgain]=useState(0);
 useEffect(()=>{if(!path)return;const ctl=new AbortController();
  airGet<T>(path,ctl.signal).then(data=>setState({path,data,error:''}),error=>{if(!ctl.signal.aborted)setState(s=>({path,data:s.path===path?s.data:null,error:errorText(error)}));});
  return()=>ctl.abort();},[path,dep,again]);
 const fresh=state.path===path;
 return {data:fresh?state.data:null,error:fresh?state.error:'',set:useCallback((data:T)=>setState({path,data,error:''}),[path]),reload:useCallback(()=>setAgain(n=>n+1),[])};
}
/** 时刻 → 东八区的 `2026-12-20T23:59`；反过来带上时区。 */
export const toLocal=(at:string|number)=>new Date(new Date(at).getTime()+8*3600000).toISOString().slice(0,16);
export const nowLocal=()=>toLocal(Date.now());
export const toInstant=(local:string)=>`${local}:00+08:00`;
/** 期次默认的写法 `12-20 23:59` */
export const shortLocal=(local:string)=>`${local.slice(5,10)} ${local.slice(11,16)}`;
export const sayLocal=(local:string)=>`${+local.slice(5,7)} 月 ${+local.slice(8,10)} 日 ${local.slice(11,16)}`;
const weekOf=(local:string)=>'周'+'日一二三四五六'[new Date(local.slice(0,10)+'T00:00:00Z').getUTCDay()];

/** 认手写的时间：12 月 31 日 18 点、12-31 18:30、明天 9 点、下周三下午 3 点。没写几点的算当天最后一刻。 */
export function readWhen(text:string,near=nowLocal()):string|null{
 const today=nowLocal().slice(0,10),pad=(n:number)=>String(n).padStart(2,'0'),plus=(n:number)=>new Date(Date.parse(today+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);let day='';
 const full=text.match(/(\d{4})\s*[-年/.]\s*(\d{1,2})\s*[-月/.]\s*(\d{1,2})/),md=text.match(/(\d{1,2})\s*[-月/.]\s*(\d{1,2})/),word=text.match(/今天|明天|后天/),week=text.match(/(下?)(?:周|星期)([一二三四五六日天])/),only=text.match(/(\d{1,2})\s*[日号]/);
 if(full)day=`${full[1]}-${pad(+full[2])}-${pad(+full[3])}`;
 else if(md){const y=+near.slice(0,4),tail=`${pad(+md[1])}-${pad(+md[2])}`,gap=(at:string)=>Math.abs(Date.parse(at+'T00:00:00Z')-Date.parse(near.slice(0,10)+'T00:00:00Z'))||0;day=[y-1,y,y+1].map(n=>`${n}-${tail}`).sort((a,b)=>gap(a)-gap(b))[0];}
 else if(word)day=plus(['今天','明天','后天'].indexOf(word[0]));
 else if(week){const now=(new Date(today+'T00:00:00Z').getUTCDay()+6)%7,to='一二三四五六日'.indexOf(week[2].replace('天','日'));day=plus(to-now+(week[1]||to<now?7:0));}
 else if(only)day=`${near.slice(0,7)}-${pad(+only[1])}`;
 if(!day||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day)return null;
 const clock=text.match(/(\d{1,2})\s*[:：]\s*(\d{2})/),oclock=text.match(/(\d{1,2})\s*点\s*(半|(\d{1,2})\s*分?)?/);let h=23,m=59;
 if(clock){h=+clock[1];m=+clock[2];}else if(oclock){h=+oclock[1];m=oclock[2]==='半'?30:+(oclock[3]??0);}
 if((clock||oclock)&&h<12&&/下午|晚上/.test(text))h+=12;
 return h<24&&m<60?`${day}T${pad(h)}:${pad(m)}`:null;
}
/** 一个月的日历，点一天就选好；过去的日子不能选。 */
function DayMenu({value,onPick}:{value:string;onPick:(day:string)=>void}){
 const [month,setMonth]=useState(value.slice(0,7)),today=nowLocal().slice(0,10),[y,m]=month.split('-').map(Number),count=new Date(Date.UTC(y,m,0)).getUTCDate(),lead=(new Date(Date.UTC(y,m-1,1)).getUTCDay()+6)%7;
 const turn=(step:number)=>setMonth(new Date(Date.UTC(y,m-1+step,1)).toISOString().slice(0,7));
 return <WorkbenchOptionMenu label="挑日期" value="" options={[]} onSelect={()=>{}} onOpen={()=>setMonth(value.slice(0,7))} keepOpenOnContentChange className="aw-day" display={<><CalendarDays size={16}/>挑日期</>}>
  <div className="aw-cal"><div><b>{y}年{m}月</b><button type="button" aria-label="上个月" disabled={month<=today.slice(0,7)} onClick={()=>turn(-1)}><ChevronLeft size={20}/></button><button type="button" aria-label="下个月" onClick={()=>turn(1)}><ChevronRight size={20}/></button></div>
   <div aria-hidden="true">{[...'一二三四五六日'].map(name=><span key={name}>{name}</span>)}</div>
   <div onClick={event=>{if((event.target as Element).closest('[data-day]')){const menu=event.currentTarget.closest('details');if(menu)menu.open=false;}}}>{Array.from({length:lead},(_,i)=><i key={i}/>)}{Array.from({length:count},(_,i)=>{const day=`${month}-${String(i+1).padStart(2,'0')}`;return <button key={day} type="button" data-day={day} disabled={day<today} aria-label={`${m} 月 ${i+1} 日`} aria-current={day===today?'date':undefined} aria-pressed={day===value} data-off={(lead+i)%7>4||undefined} onClick={()=>onPick(day)}>{i+1}</button>;})}</div></div>
 </WorkbenchOptionMenu>;
}
export function WhenPanel({title,value,onPick,onClose}:{title:string;value:string;onPick:(local:string)=>void;onClose:()=>void}){
 const [text,setText]=useState(sayLocal(value)),[at,setAt]=useState<string|null>(value),put=(local:string)=>{setAt(local);setText(sayLocal(local));},done=()=>{if(at){onPick(at);onClose();}};
 return <Panel title={title} width={356} className="aw-pop aw-dt" onClose={onClose}>
  <input className="aw-in" aria-label={title} value={text} placeholder="比如 12 月 31 日 18 点" onChange={e=>{setText(e.target.value);setAt(readWhen(e.target.value,value));}} onKeyDown={e=>{if(e.key==='Enter')done();}}/>
  <p className="aw-note" role="status">{at?`${text===sayLocal(at)?'':sayLocal(at)+'，'}${at.slice(0,4)===nowLocal().slice(0,4)?'':at.slice(0,4)+' 年，'}${weekOf(at)}`:'没看懂，写成「12 月 31 日 18 点」这样'}</p>
  <div className="aw-picks"><DayMenu value={(at??value).slice(0,10)} onPick={day=>put(`${day}T${(at??value).slice(11)}`)}/>{['09:00','18:00','23:59'].map(time=><button key={time} type="button" onClick={()=>put(`${(at??value).slice(0,10)}T${time}`)}>{time}</button>)}</div>
  <PanelButtons><button type="button" onClick={onClose}>取消</button><button type="button" className="is-main" disabled={!at} onClick={done}>好了</button></PanelButtons></Panel>;
}

export type Recipients={can_send:boolean;me:string|null;departments:{id:string;name:string;path:string;members:number}[];members:{userid:string;name:string;department:string}[]};
export type Scope={everyone:boolean;department_ids:string[];userids:string[]};
export type SendResult={everyone?:boolean;departments:number;members:number;undelivered:string[]};
export const NOBODY:Scope={everyone:false,department_ids:[],userids:[]};
export const countOf=(scope:Scope)=>scope.department_ids.length+scope.userids.length;
export const nameOf=(data:Pick<Recipients,'departments'|'members'>|null,scope:Scope)=>scope.everyone?'全员':[...scope.department_ids.map(id=>data?.departments.find(d=>d.id===id)?.name??'一个部门'),...scope.userids.map(id=>data?.members.find(m=>m.userid===id)?.name??'一个人')].join('、');
export const sentText=(r:SendResult)=>r.undelivered.length?`发出去了，${r.undelivered.join('、')}没有收到`:'发出去了';

/** 找人：先列常用的和已选的，也能搜。 */
export function PeoplePicks({data,value,onChange,common=[],people=false,all=false,tail,disabled}:{data:Pick<Recipients,'departments'|'members'>|null;value:Scope;onChange:(scope:Scope)=>void;/** 先列出来的人或部门 */common?:string[];/** 只选人 */people?:boolean;/** 能选全员 */all?:boolean;/** 名字后面补一句 */tail?:(userid:string)=>string;disabled?:boolean}){
 const [find,setFind]=useState(''),q=find.trim().toLowerCase();
 const rows=useMemo(()=>[...(people?[]:data?.departments.map(d=>({id:d.id,dept:true,name:d.name,meta:`${d.path}，${d.members} 人`,key:d.name+d.path}))??[]),...(data?.members.map(m=>({id:m.userid,dept:false,name:m.name,meta:m.department,key:m.name+m.department}))??[])],[data,people]);
 const on=(row:{id:string;dept:boolean})=>!value.everyone&&(row.dept?value.department_ids:value.userids).includes(row.id);
 const twice=useMemo(()=>{const seen=new Set<string>(),again=new Set<string>();rows.forEach(r=>{if(seen.has(r.name))again.add(r.name);seen.add(r.name);});return again;},[rows]);
 const listed=q?rows.filter(r=>r.key.toLowerCase().includes(q)).slice(0,24):[...rows.filter(r=>common.includes(r.id)),...rows.filter(r=>on(r)&&!common.includes(r.id))];
 const flip=(row:{id:string;dept:boolean})=>{const key=row.dept?'department_ids' as const:'userids' as const,base=value.everyone?NOBODY:value,next={...base,everyone:false,[key]:base[key].includes(row.id)?base[key].filter(x=>x!==row.id):[...base[key],row.id]};onChange(all&&!countOf(next)?{...NOBODY,everyone:true}:next);};
 return <>{!disabled&&<input className="aw-in" placeholder={people?'搜同事':'搜同事或部门'} aria-label={people?'搜同事':'搜同事或部门'} value={find} onChange={e=>setFind(e.target.value)}/>}
  <div className="aw-picks" role="group" aria-label="发给">{all&&!q&&<button type="button" disabled={disabled} aria-pressed={value.everyone} onClick={()=>onChange({...NOBODY,everyone:true})}>全员</button>}
   {listed.map(row=><button key={(row.dept?'d':'m')+row.id} type="button" title={row.meta} disabled={disabled} aria-pressed={on(row)} onClick={()=>flip(row)}><span className="aw-one">{row.name}{twice.has(row.name)&&`，${row.meta.split(/\s*\/\s*/).at(-1)}`}</span>{!row.dept&&tail?.(row.id)}</button>)}
   {q&&!listed.length&&<span className="aw-n0">没有叫这个名字的</span>}</div></>;
}
/** 先试发：点一下发给自己，也能挑别人。 */
export function TryMenu({period,kind='',title,texts,display='先试发',send}:{period:AirPeriod;kind?:string;title:string;texts:string[];display?:ReactNode;/** 不是期次通知的，自己给发送的方法 */send?:(to:Scope)=>Promise<SendResult>}){
 const [open,setOpen]=useState(false),[pick,setPick]=useState(false),[to,setTo]=useState<Scope>(NOBODY),[busy,setBusy]=useState(false),targets=useLoad<Recipients>(open?`/periods/${period.id}/recipients`:null),me=targets.data?.me;
 const deliver=async(scope:Scope,who:string)=>{setBusy(true);try{const r=await(send?send(scope):airWrite<SendResult>('POST',`/periods/${period.id}/notices/test`,{kind,title,text:texts[0],department_ids:scope.department_ids,userids:scope.userids}));toast(r.undelivered.length?`试发了，${r.undelivered.join('、')}没有收到`:who==='我自己'?'发到你的企业微信了，标题带「测试」':`试发给${who}了，标题带「测试」`);setPick(false);}catch(error){fail('没有发出去',error);}finally{setBusy(false);}};
 const can=!!targets.data?.can_send;
 return <><WorkbenchOptionMenu className="aw-try" label="先试发" value="" display={<>{display}<ChevronDown size={14}/></>} onOpen={()=>setOpen(true)} onSelect={value=>value==='me'?void deliver({...NOBODY,userids:[me!]},'我自己'):setPick(true)}
   options={[{value:'me',label:'发给我自己',disabled:!can||!me||busy},{value:'pick',label:'挑几个人试',disabled:!can}]} footer={targets.data&&!can?<p className="aw-foot">还没有接企业微信，发不了</p>:undefined}/>
  {pick&&<Panel title="试发给谁" width={360} className="aw-pop" busy={busy} onClose={()=>setPick(false)}><p className="aw-note">标题带「测试」，不算正式发送。</p><PeoplePicks data={targets.data} value={to} onChange={setTo}/>
   <PanelButtons><button type="button" disabled={busy} onClick={()=>setPick(false)}>取消</button><button type="button" className="is-main" disabled={busy||!countOf(to)} onClick={()=>void deliver(to,nameOf(targets.data,to))}>试发</button></PanelButtons></Panel>}</>;
}
