// 成果评审：审核、定名单、送审三步走完，每一步只看当前要办的事。截止以后 AI 自动先看一遍，都审完自动排好名单。业务说明见 docs/business/AI成果共享.md。
// 每个小项的名称和分值、各档的分数线由接口下发，不写在前端代码里。
import {Fragment,useCallback,useEffect,useRef,useState,type ReactNode} from 'react';
import {useSheetMode} from '../components/sheet';
import {WorkbenchLoading} from '../components/WorkbenchLayout';
import {NotRead} from '../components/Blank';
import {NewsBadge} from '../components/NewsBadge';
import {Panel} from '../components/Pop';
import {toast} from '../components/Toaster';
import {Check,ChevronRight} from '../icons';
import {loadNews,markSeen,useAsked,useNews,useShown,useStay,type NewsReply} from '../workbenchNews';
import {airGet,airSend,loadAir,publishPeriod,shortTime,useAir,type Case} from './airesultsData';
import {BeginPanel} from './airesultsBegin';
import {cnDay,cx,errorText,fail,kindId,PickMenu,Picks,Tag,useAct,useSure} from './airesultsKit';
import {OnePane} from './airesultsOne';
import {Award,Says,Sent} from './airesultsAwards';
import {AwardIntro} from './airesultsIntro';
import {Hero,Meter} from './airesultsParts';
import {allDone,byAward,byMine,byScore,firstLine,isReady,isWin,names,scoreOf,viewOf,who,type Desk,type Ready,type Row,type Rule,type Send} from './airesultsReviewParts';

/** 评审数据：改动先在本地生效再保存，返回后以服务器为准；初审进行中每 4 秒刷新一次。 */
function useDesk(periodId:string){
 const [desk,setDesk]=useState<Desk|null>(null),[error,setError]=useState(''),last=useRef(0),saving=useRef(0);
 const load=useCallback(async()=>{const mine=++last.current;
  try{const data=await airGet<Desk>(`/periods/${periodId}/reviews`);if(mine===last.current){setDesk(data);setError('');}void loadNews();}
  catch(e){if(mine===last.current)setError(errorText(e));}},[periodId]);
 useEffect(()=>{void load();},[load]);
 const busy=desk?.items.some(row=>row.review?.ai_status==='queued'||row.review?.ai_status==='running'||row.review?.check_state==='queued'||row.review?.check_state==='running')||desk?.award_status==='queued'||desk?.award_status==='running';
 // 问出去还没回复的，隔一会儿看一次；正在保存时不刷新，免得盖掉刚改的
 const waiting=desk?.items.some(row=>row.review?.checks.some(check=>check.recipients.some(to=>to.ok&&!to.replied)))&&!desk.period.locked_at,every=busy?4000:waiting?20000:0;
 useEffect(()=>{if(!every)return;const timer=window.setInterval(()=>{if(!saving.current&&!document.hidden)void load();},every);return()=>window.clearInterval(timer);},[every,load]);
 // 提醒里来了更新的一条，页面上的内容也跟着换新
 const news=useNews(),newest=news?.period===periodId?[...news.replies,...news.finals].reduce((at,row)=>row.at>at?row.at:at,''):'',known=useRef(newest);
 useEffect(()=>{if(newest>known.current){known.current=newest;if(!saving.current)void load();}},[newest,load]);
 const send:Send=async(method,path,body,local)=>{const mine=++last.current;saving.current++;
  if(local)setDesk(d=>d&&{...d,items:d.items.map(local)});
  try{const data=await airSend<Desk>(method,path,body);if(mine===last.current)setDesk(data);return true;}
  catch(e){fail('没有保存',e);void load();return false;}finally{saving.current--;}};
 /** 小窗自己保存、带回整份数据的，直接换上。 */
 const accept=useCallback((data:Desk)=>{last.current++;setDesk(data);},[]);
 return {desk,error,load,send,accept};
}

const leftOf=(row:Ready)=>!row.review.replies.length&&row.review.checks.some(check=>check.recipients.some(to=>to.ok&&!to.replied));
const artOf=(row:Row)=>kindId(row.review?.story?.main_kind||row.kinds[0]||'');
const undone=(desk:Desk)=>desk.reviewers.filter(p=>p.done<desk.items.length);

/* 顶上一行：哪一期、走到哪一步、谁在评审 */
const STEPS=['审核','定名单','送审'];
function Top({menu,text,steps,right}:{menu:ReactNode;text:string;steps?:{at:number;count:string;done:boolean[];locks:string[];badge:number;onPick:(k:number)=>void};right?:ReactNode}){
 return <header className="aw-top0 rv-top">{menu}<span>{text}</span>{steps&&<div className="rv-steps" role="tablist" aria-label="评审进度">{STEPS.map((name,k)=>{const on=steps.at===k,shut=steps.locks[k];
   return <Fragment key={name}>{k>0&&<ChevronRight size={14}/>}<button type="button" role="tab" aria-selected={on} aria-disabled={!!shut||undefined} data-shut={shut||undefined} data-done={steps.done[k]||undefined} title={shut||undefined} onClick={()=>shut?toast(shut,{tone:'info'}):steps.onPick(k)}>{!on&&steps.done[k]&&<Check size={14}/>}{name}{k===0&&on&&<em className="aw-num">{steps.count}</em>}{k===2&&steps.badge>0&&<NewsBadge count={steps.badge} label={`${steps.badge} 位审核人新确定`}/>}</button></Fragment>;})}</div>}{right}</header>;
}

/* 第一步：审核 */
export type Filter='todo'|'done'|'all';
const GROUPS=[['建议获奖','证据够，看一遍就行'],['补材料可能获奖','多半缺同事在用的证据'],['建议不入选','看看有没有看漏']] as const;
const SHOW=6;
/** 每位评审人审到哪了；还没审完的能提醒。 */
function Pace({desk,onDesk}:{desk:Desk;onDesk:(desk:Desk)=>void}){
 const {busy,act}=useAct(),all=desk.items.length,wait=undone(desk).filter(p=>p.id!==desk.me),last=wait.map(p=>p.reminded_at??'').sort().at(-1)??'',recent=!!last&&Date.now()-Date.parse(last)<3600000;
 const remind=()=>act('remind','没有发出去',async()=>{const {desk:next,undelivered}=await airSend<{desk:Desk;undelivered:string[]}>('POST',`/periods/${desk.period.id}/reviewers/remind`,{});onDesk(next);toast(undelivered.length?`${undelivered.join('、')}没有收到`:`提醒了${names(wait.map(p=>p.name))}`,undelivered.length?{tone:'error'}:{});});
 return <div className="aw-side"><h3>审核进度</h3><div>{desk.reviewers.map(p=><div key={p.id} className="rv-pace"><p>{p.name}<small className="aw-num">{p.done===all?'审完了':`${p.done} / ${all}`}</small></p><Meter value={p.done} full={all}/></div>)}</div>
  {wait.length>0&&<div className="aw-foot0"><small>{last?`${shortTime(last)} 提醒过`:'都审完，就能定名单'}</small><button type="button" className="aw-b" disabled={!!busy||recent} onClick={()=>void remind()}>{wait.length>2?'提醒他们':`提醒${names(wait.map(p=>p.name))}`}</button></div>}</div>;
}
function Manual({desk,ready,mine,admin,busy,fresh,filter,onFilter,onOpen,onPeople,onRetry,onDesk,onNext}:{desk:Desk;ready:Ready[];mine:boolean;admin:boolean;busy:boolean;fresh:Map<string,NewsReply>;filter:Filter;onFilter:(filter:Filter)=>void;onOpen:(id:string)=>void;onPeople:()=>void;onRetry:(id?:string)=>void;onDesk:(desk:Desk)=>void;onNext:()=>void}){
 const [find,setFind]=useState(''),[wide,setWide]=useState<number[]>([]),[tab,setTab]=useState<number|null>(null),all=desk.items.length,isDone=(row:Ready)=>mine?!!row.review.reviewed_at:allDone(row);
 const stay=useStay([...fresh.values()],row=>row.id),news=new Map(stay.map(row=>[row.id,row]));useShown('replies',ready.some(row=>news.has(row.id)));
 const replied=(row:Ready)=>news.has(row.id)||!isDone(row)&&row.review.replies.length>0,order=(a:Ready,b:Ready)=>Number(replied(b))-Number(replied(a))||byMine(a,b);
 const left=ready.filter(row=>!isDone(row)),next=[...left].filter(row=>!leftOf(row)).sort(byMine)[0]??[...left].sort(byMine)[0],failed=desk.items.filter(row=>!isReady(row)&&(!row.review||row.review.ai_status==='failed')),behind=all-ready.length-failed.length,wait=undone(desk),others=wait.filter(p=>p.id!==desk.me),n=all-ready.filter(isDone).length;
 const q=find.trim(),rows=ready.filter(row=>q?(row.name+who(row)).includes(q):!mine||filter==='all'||isDone(row)===(filter==='done')).sort(order),groups=GROUPS.map((_,k)=>rows.filter(row=>viewOf(row,desk.lines).kind===k)),now=tab!==null&&groups[tab].length?tab:Math.max(0,groups.findIndex(list=>list.length));
 const tag=(row:Ready)=>{const reply=news.get(row.id);return replied(row)?<i className="rv-tag">{reply?.who??row.review.replies.at(-1)?.name}回复了</i>:!isDone(row)&&leftOf(row)?<i className="rv-tag is-quiet">等回复</i>:row.review.ai.duplicate?<i className="rv-tag is-quiet">可能重复</i>:isDone(row)&&filter==='all'&&mine?<i className="rv-tag is-quiet">审完了</i>:null;};
 const pace=desk.reviewers.length>0&&<Pace desk={desk} onDesk={onDesk}/>,go=(row:Ready|undefined,text:string)=>row&&<button type="button" className="aw-b is-main" onClick={()=>onOpen(row.id)}>{text}</button>;
 const hero=ready.length<all?<Hero art="agent" side={failed.length?<div className="aw-side"><h3>{failed.length} 项没看成{failed.length>1&&<em><button type="button" disabled={busy} onClick={()=>onRetry()}>都重试</button></em>}</h3><div>{failed.slice(0,3).map(row=><div key={row.id} className="aw-who0"><span><b>{row.name}</b><small title={row.review?.ai_error}>{row.review?.ai_error||'还没开始'}</small></span><button type="button" className="aw-tell0" disabled={busy} onClick={()=>onRetry(row.id)}>重试</button></div>)}</div>{failed.length>3?<p className="aw-note">还有 {failed.length-3} 项，可以都重试。</p>:behind>0&&<p className="aw-note">其余 {behind} 项在排队。</p>}</div>:pace||undefined}>
   <small>{behind?'AI 正在看':ready.length?'AI 看完了':'AI 没看成'}</small><strong className="aw-num">{ready.length}<small>/ {all} 项</small></strong><div className="aw-bar0"><i style={{width:`${ready.length/all*100}%`}}/></div><p className="is-why">{behind?'截止后自动开始的。看完的现在就能审。':ready.length?'其他的都看完了，可以接着审。':'重试一下，看成了才能审。'}</p>{mine&&go(next,'先审看完的')}</Hero>
  :!desk.reviewers.length?<Hero art="agent"><small>AI 看完了 {all} 项</small><h2>还没选谁来评审</h2><p className="is-why">选好以后，会通知他们来审</p>{admin&&<button type="button" className="aw-b is-main" aria-haspopup="dialog" onClick={onPeople}>选评审人</button>}</Hero>
  :mine&&next?<Hero art={artOf(next)} side={pace}><small>下一项</small><h2>{next.name}</h2><p>{who(next)}</p><strong className="aw-num">{next.review.total}<small>分，AI {viewOf(next,desk.lines).text}</small></strong><p className="is-why">{firstLine(next.review.edits.reason||next.review.ai.reason)}</p>{go(next,'接着审')}</Hero>
  :wait.length?<Hero art="agent" side={pace}>{mine?<><small>我审了</small><strong className="aw-num">{all}<small>项</small></strong><h2>你审完了，还等{names(others.map(p=>p.name))}</h2><p className="is-why">都审完，AI 会排好名单，再通知{admin?'你':'成果管理员'}来定</p>{filter!=='done'&&<button type="button" className="aw-b" onClick={()=>onFilter('done')}>再看看我审的</button>}</>:<><small>都审完的</small><strong className="aw-num">{all-n}<small>/ {all} 项</small></strong><h2>还等{names(wait.map(p=>p.name))}</h2><p className="is-why">都审完，AI 会排好名单，再通知{admin?'你':'成果管理员'}来定</p></>}</Hero>
  :<Hero art="agent" side={pace}><small>{all} 项都审完了</small>{desk.award_status==='queued'||desk.award_status==='running'?<><h2>AI 正在排名单</h2><p className="is-why">排好了会通知{admin?'你':'成果管理员'}来定，不用在这里等</p></>:<><h2>{desk.period.locked_at?'名单已经锁定':desk.award_status==='failed'?'名单没有排好':'AI 排好了名单'}</h2><p className="is-why">{desk.period.locked_at?'分数和名单都不能再改':desk.award_status==='failed'?desk.award_error||'可以再排一次，也可以自己定':'按分数和名额排的，'+(admin?'你看一遍再定':'由成果管理员来定')}</p><button type="button" className={cx('aw-b',admin&&!desk.period.locked_at&&'is-main')} onClick={onNext}>{admin&&!desk.period.locked_at?'去定名单':'看名单'}</button></>}</Hero>;
 return <>{hero}
  {ready.length>0&&(mine||all>12)&&<div className="rv-filter">{mine&&<Picks label="看哪些" on={q?'all':filter} options={[{id:'todo',label:`等我审 ${n}`},{id:'done',label:`审完了 ${all-n}`},{id:'all',label:`全部 ${all}`}]} onPick={value=>{setFind('');onFilter(value);}}/>}{all>12&&<input className="aw-in" type="search" placeholder="搜成果或提报人" aria-label="搜成果或提报人" value={find} onChange={e=>setFind(e.target.value)}/>}</div>}
  {ready.length>0&&<><div className="rv-tabs" role="group" aria-label="看哪一组">{GROUPS.map(([name],k)=><button key={name} type="button" aria-pressed={now===k} onClick={()=>setTab(k)}>{name} {groups[k].length}</button>)}</div>
   <div className="rv-cols">{GROUPS.map(([name,note],k)=>{const list=groups[k],open=wide.includes(k)||!!q;return <section key={name} className={cx('aw-box rv-col',now===k&&'on')}><h4>{name}<em className="aw-num">{list.length}</em></h4><p>{note}</p>
     {(open?list:list.slice(0,SHOW)).map(row=><button key={row.id} type="button" className={cx('rv-item',mine&&row===next&&!q&&'on')} onClick={()=>onOpen(row.id)}><span><b>{row.name}</b><small>{who(row)}</small>{tag(row)}</span><u>{row.review.total}</u></button>)}
     {!list.length&&<p className="rv-none">{q?'没有找到':'没有了'}</p>}{list.length>SHOW&&!q&&<button type="button" className="aw-more0" aria-expanded={open} onClick={()=>setWide(was=>open?was.filter(x=>x!==k):[...was,k])}>{open?'收起':`全部 ${list.length} 项`}<ChevronRight size={16}/></button>}</section>;})}</div></>}</>;
}

/* 评审人：开始后也能加、能移出 */
function People({desk,send,onClose}:{desk:Desk;send:Send;onClose:()=>void}){
 const [sure,ask]=useSure(),{busy,act}=useAct(),can=desk.candidates.length>0&&!desk.period.locked_at&&desk.period.stage!=='published',all=desk.items.length;
 const list:{id:string;name:string}[]=can?[...desk.candidates,...desk.reviewers.filter(p=>!desk.candidates.some(x=>x.id===p.id))]:desk.reviewers,ids=desk.reviewers.map(x=>x.id);
 const put=(next:string[],name:string,adding:boolean)=>act('people','没有改成',async()=>{if(await send('PUT',`/periods/${desk.period.id}/reviewers`,{reviewers:next}))toast(adding?`加了${name}，每一项都要审一遍`:`移出了${name}`);});
 return <><Panel title={`${desk.period.label}的评审人`} width={340} className="aw-pop" busy={!!busy} onClose={onClose}><p className="aw-note">每个人都把 {all} 项各审一遍，审完前看不到别人的分。</p>
  {list.map(p=>{const row=desk.reviewers.find(x=>x.id===p.id);
   return <div key={p.id} className="aw-r"><span>{p.name}{p.id===desk.me&&'（我）'}<small>{!row?'':row.done===all?'审完了':row.done?`还有 ${all-row.done} 项`:'还没开始'}</small></span>{can&&<button type="button" disabled={!!busy||!!row&&ids.length<2} onClick={()=>{const run=()=>void put(row?ids.filter(id=>id!==p.id):[...ids,p.id],p.name,!row);
     if(row?.done)ask({title:`移出${p.name}？`,text:'已经审过的内容会留着，不再用来定名单。加回来还能接着用。',ok:'移出',run});else run();}}>{row?'移出':'加进来'}</button>}</div>;})}</Panel>{sure}</>;
}

/* 往期：评审记录都留着 */
function Past({desk,menu,back,onOpen}:{desk:Desk;menu:ReactNode;back?:{label:string;run:()=>void};onOpen:(row:Ready)=>void}){
 const rows=desk.items.filter(isReady).sort((a,b)=>Number(isWin(b.review.outcome))-Number(isWin(a.review.outcome))||(isWin(a.review.outcome)?byAward(a,b):byScore(a,b))),win=rows.filter(row=>isWin(row.review.outcome)).length,sured=desk.final_to.filter(p=>p.at);
 return <div className="aw rv"><Top menu={menu} text={desk.period.published_at?`${cnDay(desk.period.published_at)}公布了`:'公布了'} right={back&&<button type="button" className="aw-b" style={{marginLeft:'auto'}} onClick={back.run}>{back.label}</button>}/>
  <Says desk={desk} rows={rows}/>
  <section className="rv-part"><h3>{desk.items.length} 项提报，获奖 {win} 项<em>{sured.length>0&&`${sured.map(p=>`${p.name} ${shortTime(p.at)} `).join('、')}确定了名单。`}分数和评语只有评审人能看</em></h3>
   <div className="aw-box rv-lines">{rows.map(row=><div key={row.id} className="rv-line"><span className="rv-who"><button type="button" onClick={()=>onOpen(row)}><b>{row.name}</b></button><small>{[who(row),firstLine(row.review.final?.reason||row.review.ai.reason)].filter(Boolean).join('，')}</small></span><em className="aw-num">{scoreOf(row)} 分</em>{isWin(row.review.outcome)?<Tag tier={+row.review.outcome}/>:<span className="aw-g">{desk.outcomes[row.review.outcome]||'没获奖'}</span>}</div>)}</div></section></div>;
}

type Around={onOpenCase:(c:Case)=>void;onManage:()=>void;/** 公布以后去概览看揭晓 */onPublished:()=>void};
export function ReviewPage(around:Around){
 const {periods,level}=useAir(),queue=periods.filter(p=>p.stage==='closed'||p.stage==='reviewing').sort((a,b)=>a.id.localeCompare(b.id)),period=queue[0],later=queue.slice(1);
 const [past,setPast]=useState<string[]|null>(null),[pick,setPick]=useState(''),asked=useAsked(),[heard,setHeard]=useState(asked);
 // 在看往期时点了侧栏的角标：回到当期
 if(asked!==heard){setHeard(asked);setPick('');}
 const published=periods.filter(p=>p.stage==='published').map(p=>p.id).join();
 useEffect(()=>{setPast(null);void airGet<string[]>('/reviews').then(setPast,()=>setPast([]));},[published]);
 const collecting=periods.find(p=>p.stage==='collecting'),old=(past??[]).filter(id=>id!==period?.id),ids=[...(period?[period.id]:[]),...old],now=ids.includes(pick)?pick:period?.id??(collecting?'':old[0]);
 if(now)return <PeriodDesk key={now} periodId={now} level={level} periods={[...later.map(p=>({value:p.id,label:`${p.label}，${period.label}公布后再审`,disabled:true})),...ids.map(id=>({value:id,label:periods.find(p=>p.id===id)?.label??id}))]} current={period?.id} later={later.map(p=>p.label).join('、')} onPeriod={setPick} {...around}/>;
 if(!past)return <div className="aw"><WorkbenchLoading title="正在加载成果评审"/></div>;
 return <div className="aw rv"><Top menu={old.length>0?<PickMenu className="aw-qi" label="哪一期" value="" text={collecting?.label??'哪一期'} options={old.map(id=>({value:id,label:periods.find(p=>p.id===id)?.label??id}))} onSelect={setPick}/>:<b>{collecting?.label}</b>} text={collecting?`${cnDay(collecting.closes_at)}截止`:''}/>
  <Hero art="agent"><h2>{collecting?`${cnDay(collecting.closes_at)}截止后开始评审`:'现在没有要评审的'}</h2><p className="is-why">{collecting?'AI 自动先看一遍，看完一项，评审人就能审一项。谁来评审，在「提报管理」里先选好。':'期次截止后到这里评审'}</p><button type="button" className="aw-b" onClick={around.onManage}>看提报情况</button></Hero></div>;
}

function PeriodDesk({periodId,level,periods,current,later,onPeriod,onOpenCase,onManage,onPublished}:Around&{periodId:string;level:number;periods:{value:string;label:string;disabled?:boolean}[];current?:string;/** 已经截止、排在后面的期次 */later:string;onPeriod:(id:string)=>void}){
 const {desk,error,load,send,accept}=useDesk(periodId),air=useAir(),[picked,setPicked]=useState<number|null>(null),[open,setOpen]=useState<string|null>(null),[intro,setIntro]=useState<string|null>(null),[people,setPeople]=useState(false),[begin,setBegin]=useState(false),[filter,setFilter]=useState<Filter|null>(null),[sure,ask]=useSure(),{busy,act}=useAct();
 const phone=useSheetMode(),first=useRef<number|null>(null),asked=useAsked(),[heard,setHeard]=useState(asked),news=useNews(),mineNews=news?.period===periodId?news:null,reading=mineNews?.replies.find(reply=>reply.id===open)?.at;
 // 打开一项就算看过它的回复；停在那一项时又有人回，也算看过
 useEffect(()=>{if(open&&reading)void markSeen('reply',{[open]:reading});},[open,reading]);
 useShown('finals',Boolean(desk&&mineNews?.finals.length&&!open));
 if(!desk)return error?<div className="aw"><div className="aw-box aw-none"><NotRead onRetry={()=>void load()}/></div></div>:<div className="aw"><WorkbenchLoading title="正在加载成果评审"/></div>;
 const menu=<PickMenu className="aw-qi" label="哪一期" value={periodId} text={desk.period.label} options={periods} onSelect={onPeriod}/>,ready=desk.items.filter(isReady),total=desk.items.length,mine=desk.reviewers.some(p=>p.id===desk.me),locked=!!desk.period.locked_at,admin=level>=4,over=desk.period.stage==='published';
 // 一期一期来：排在后面的已经截止了，说一声什么时候能审；手机上只写在期次菜单里
 const next=!phone&&later?`，公布后才能审 ${later}`:'',row=ready.find(x=>x.id===open),writing=ready.find(x=>x.id===intro),mineDone=ready.filter(x=>mine?x.review.reviewed_at:allDone(x)).length,shown=filter??(mine&&mineDone<total?'todo':'all');
 const kind=(x:Ready)=>viewOf(x,desk.lines).kind,pane=row&&<OnePane row={row} rows={ready.filter(x=>!mine||shown!=='todo'||!x.review.reviewed_at||x.id===open).sort((a,b)=>kind(a)-kind(b)||byMine(a,b))} desk={desk} mine={mine} shut={locked||over} send={send} onDesk={accept} onOpen={setOpen} onIntro={()=>setIntro(row.id)}/>;
 const introPane=writing&&<AwardIntro key={writing.id} row={writing} winners={ready.filter(x=>isWin(x.review.outcome)).sort(byAward)} locked={locked} send={send} onClose={()=>setIntro(null)} onNext={()=>nextIntro(writing.id)} onScore={()=>{setIntro(null);setOpen(writing.id);}}/>;
 if(over)return <><Past desk={desk} menu={menu} back={current?{label:`回到 ${periods.find(p=>p.value===current)?.label}`,run:()=>onPeriod(current)}:undefined} onOpen={x=>{const found=air.cases.find(c=>c.id===x.id);if(found)onOpenCase(found);else setOpen(x.id);}}/>{pane}{introPane}</>;
 if(!desk.items.some(x=>x.review))return <><div className="aw rv"><Top menu={menu} text={'截止了'+next}/><Hero art="agent"><small>{total?`${total} 项提报`:'这一期'}</small><h2>{total?desk.reviewers.length?'还没有开始评审':'还没选谁来评审':'没有人提报'}</h2><p className="is-why">{total?'选好以后，AI 先看一遍，看完一项就能审一项':'没有要评审的内容'}</p>{total>0&&admin?<button type="button" className="aw-b is-main" aria-haspopup="dialog" onClick={()=>setBegin(true)}>选评审人，开始评审</button>:<button type="button" className="aw-b" onClick={onManage}>看提报情况</button>}</Hero></div>{begin&&<BeginPanel period={desk.period} onClose={()=>setBegin(false)} onDone={()=>{setBegin(false);void load();void loadAir();}}/>}</>;
 const start=(id?:string)=>act('start','没有开始',()=>send('POST',`/periods/${periodId}/reviews`,{submission_id:id??null,reviewers:null}));
 const won=ready.filter(x=>isWin(x.review.outcome)).sort(byAward),sured=locked&&!desk.period.final_waiting,every=desk.reviewers.length>0&&desk.items.every(allDone);
 // 一步做完才进下一步；没轮到的点了说明还差什么
 const late=undone(desk).sort((a,b)=>Number(b.id===desk.me)-Number(a.id===desk.me))[0],wait=every||locked?'':ready.length<total?'AI 还在看，看完再定名单':!desk.reviewers.length?'先选谁来评审':late?.id===desk.me?`你还有 ${total-late.done} 项没审完`:late?`${late.name}还没审完`:'还没有都审完';
 const locks=['',wait,locked?'':wait||'名单还没锁定'],stage=locked?2:every&&admin?1:0;
 // 打开时落在正在做的那一步，之后不自动跳；有没看过的回复先落在审核，有新确定先落在送审
 const inbox=mineNews?.replies.length?0:mineNews?.finals.length&&!locks[2]?2:null,landing=inbox??stage;
 if(first.current===null&&news)first.current=landing;
 if(asked!==heard){setHeard(asked);if(inbox!==null){setPicked(inbox);setOpen(null);}}
 const want=picked??first.current??landing,at=locks[want]?stage:want;
 const lock=async(value:boolean,to?:string[],rule?:Rule)=>{let next:Desk;
  try{next=await airSend<Desk>('PUT',`/periods/${periodId}/lock`,{locked:value,send_to:to??null,rule:rule??'any'});}catch(e){void load();return errorText(e);}
  await load();setPicked(value?2:1);const got=names(next.final_to.filter(x=>x.ok).map(x=>x.name)),lost=names(next.final_to.filter(x=>!x.ok).map(x=>x.name));
  toast(!value?'解锁了，改好后重新送审':lost?`锁定了，${lost}没有收到`:got?`锁定了，名单已经发给${got}`:'锁定了',lost?{tone:'info',duration:6000}:{});void loadAir();return '';};
 const publish=()=>ask({title:`公布 ${desk.period.label}的结果？`,text:`获奖名单和案例会对全员公开${desk.period.notify.publish?'，并发企业微信通知':''}。公布后不能撤回。`,ok:'公布',run:()=>act('publish','没有公布',async()=>{await publishPeriod(periodId);onPublished();})});
 /** 接着看还没看过的获奖介绍；都看过就关掉。 */
 function nextIntro(from?:string){const i=won.findIndex(x=>x.id===from),to=[...won.slice(i+1),...won.slice(0,Math.max(0,i))].find(x=>!x.review.story_confirmed_at);setIntro(to?.id??null);if(!to)toast('获奖介绍都看过了，可以锁定');}
 const body=at===0?<Manual desk={desk} ready={ready} mine={mine} admin={admin} busy={!!busy} fresh={new Map(mineNews?.replies.map(reply=>[reply.id,reply]))} filter={shown} onFilter={setFilter} onOpen={setOpen} onPeople={()=>setPeople(true)} onRetry={id=>void start(id)} onDesk={accept} onNext={()=>setPicked(1)}/>
  :at===1?<Award desk={desk} ready={ready} admin={admin} send={send} onDesk={accept} onLock={lock} onOpen={setOpen} onIntro={id=>id?setIntro(id):nextIntro()}/>
  :<Sent desk={desk} ready={ready} admin={admin} busy={!!busy} onDesk={accept} onUnlock={()=>lock(false)} onPublish={publish} onIntro={setIntro}/>;
 const text=(!locked?'评审中':!desk.final_to.length?'名单锁定了':desk.period.final_waiting?'等终审确定':'可以公布了')+next;
 return <><div className="aw rv"><Top menu={menu} text={text} steps={{at,count:`${mineDone} / ${total}`,done:[every,locked,sured],locks,badge:mineNews?.finals.length??0,onPick:setPicked}} right={<button type="button" className="aw-b" aria-haspopup="dialog" onClick={()=>setPeople(true)}>评审人{desk.reviewers.length>0&&` ${desk.reviewers.length}`}</button>}/>
   {at>0&&!admin&&<p className="rv-say">这一步由成果管理员来做，你可以看。</p>}
   {body}</div>
  {pane}{people&&<People desk={desk} send={send} onClose={()=>setPeople(false)}/>}{sure}{introPane}</>;
}
