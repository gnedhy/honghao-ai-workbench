// 「成果评审」的评审记录：每位评审人一份，和 AI 初审放在一起对比，选定一份作为 AI小组评审稿。评审页和案例详情共用。业务说明见 docs/business/AI成果共享.md。
import {useEffect,useRef,useState,type CSSProperties,type ReactNode,type RefObject} from 'react';
import {ArrowDown,ArrowLeft,ArrowUp,Check,ChevronLeft,ChevronRight,ClipboardList,FileText,PenLine,Users} from 'lucide-react';
import {SegmentedControl} from '../components/SegmentedControl';
import {EmptyState,FormFooter} from '../components/WorkbenchLayout';
import {DiscardChangesDialog} from '../components/Interaction';
import {toast} from '../components/Toaster';
import {airGet,shortTime,useAir,TIER_NAMES} from './airesultsData';
import {tierClass} from './airesultsCommon';
import {Materials,ReviewItem} from './airesultsReviewItem';
import {BottomBar,type Ready,type Rec,type Review} from './airesultsReviewParts';
import './airesultsReview.css';
import {useBackStep} from '../components/backStep';

const SAID={todo:'没有核实',used:'确实在用',unused:'没有人用'};
/** 一列：AI 初审或一位评审人。没审完或还不能看的没有内容。 */
/** pick 是选定时交给接口的编号。 */
type Column={key:string;pick:string;name:string;ai?:boolean;rec:Rec|null;state:string};
const seen=(rec:Rec)=>rec.scores!==undefined&&rec.scores!==null;
const finished=(review:Review)=>review.records.length>0&&review.records.every(rec=>rec.reviewed_at);
const aiSum=(review:Review)=>Object.values(review.ai?.scores??{}).reduce((sum,given)=>sum+given.value,0);
/** 几位评审人核实的说法不一样。 */
export const splitOf=(review:Review)=>new Set(review.records.filter(rec=>rec.reviewed_at&&rec.verify&&rec.verify!=='todo').map(rec=>rec.verify)).size>1;
/** 保存选定的一份，空是取消选定；不能选的时候不传。 */
export type Pick=(id:string,key:string)=>Promise<boolean>;

/** picked 是页面上还没保存的选择，不给就用已保存的。 */
export function Compare({review,picked,onPick}:{review:Review;picked?:string;onPick?:(key:string)=>void}){
 const ai=review.ai;if(!ai)return null;
 const columns:Column[]=[{key:'ai',pick:'ai',name:'AI 初审',ai:true,rec:null,state:''},...review.records.map((rec,n):Column=>({key:rec.id??'gone'+n,pick:rec.key,name:rec.name,rec:rec.reviewed_at&&seen(rec)?rec:null,state:!rec.reviewed_at?'还没审完':seen(rec)?'':'你审完这一项后可以看'}))];
 const done=columns.filter(column=>column.rec),axes=[...new Set(review.items.map(item=>item.axis))],full=review.items.reduce((sum,item)=>sum+Math.max(...item.options),0);
 const chosen=picked??review.final?.key??'',pick=columns.find(column=>chosen&&column.pick===chosen),can=Boolean(onPick)&&finished(review);
 const line=(title:ReactNode,apart:string,cell:(column:Column)=>ReactNode,key?:string)=><div key={key} className="rv-cmp__line"><h4>{title}{apart&&<span className="air-status air-status--warn">{apart}</span>}</h4>
  <div className="rv-cmp__cells">{columns.map(column=><div key={column.key} className={'rv-cmp__cell'+(column.ai?' is-ai':'')+(chosen&&column.pick===chosen?' is-picked':'')}><small className="rv-cmp__who">{column.name}</small><div>{column.ai||column.rec?cell(column):<span className="air-muted">{column.state}</span>}</div></div>)}</div></div>;
 const spread=(values:number[])=>values.length>1?Math.round((Math.max(...values)-Math.min(...values))*10)/10:0;
 const apart=spread(done.map(column=>column.rec!.total!));
 return <div className="rv-cmp" style={{'--rv-cols':columns.length} as CSSProperties}>
  <section className="air-pcard rv-cmp__top"><h3><span className="rv-cmp__sum">{can&&!chosen?'选一份作为 AI小组评审稿':'总分'}{apart>0&&<span className="air-status air-status--warn">相差 {apart} 分</span>}</span>
    <span className="air-pcard__tags air-muted">{pick?<>评审稿：{pick.name} <b className="num">{pick.ai?aiSum(review):pick.rec?.total}</b> / <span className="num">{full}</span></>:<>满分 <span className="num">{full}</span></>}</span></h3>
   {line('','',column=><div className="rv-cmp__sumcell"><div><strong className="rv-cmp__total num">{column.ai?aiSum(review):column.rec!.total}</strong>
    {column.ai?<span className={tierClass(TIER_NAMES[ai.tier])}>{ai.tier?`建议${TIER_NAMES[ai.tier]}`:'暂不建议定档'}</span>:<span className="air-muted"><span className="rv-cmp__at">审完于 </span><span className="num">{shortTime(column.rec!.reviewed_at)}</span></span>}</div>
    {can?<button type="button" className="rv-tick" aria-pressed={column.pick===chosen} title={column.pick===chosen?'再点一次不选':'选用这份'} aria-label={`选用「${column.name}」这份`} onClick={()=>onPick!(column.pick===chosen?'':column.pick)}><Check size={18} strokeWidth={2} aria-hidden="true"/></button>
     :column.pick===chosen&&<span className="air-status air-status--ok">AI小组评审稿</span>}</div>)}</section>
  {axes.map(axis=><section key={axis} className="air-pcard"><h3>{axis}</h3>{review.items.filter(item=>item.axis===axis).map(item=>{const gap=spread(done.map(column=>column.rec!.scores![item.key]));
   return line(<>{item.name}<small className="num">满分 {Math.max(...item.options)}</small></>,gap?`相差 ${gap} 分`:'',column=>{const given=ai.scores[item.key],own=column.rec?.edits?.why?.[item.key],text=column.ai?given.why:own&&own.why!==given.why?own.why:'';
    return <><strong className="num">{column.ai?given.value:column.rec!.scores![item.key]} 分</strong>{text?<p>{text}</p>:<p className="air-muted">{column.ai?'没有写依据':'依据和 AI 一样'}</p>}</>;},item.key);})}</section>)}
  <section className="air-pcard"><h3>判断和核实</h3>
   {line('关键证据','',column=>{const own=column.rec?.edits?.reason;return column.ai?<p>{ai.reason||'没有写'}</p>:own&&own!==ai.reason?<p>{own}</p>:<p className="air-muted">和 AI 一样</p>;})}
   {line('有没有人用',splitOf(review)?'说法不一致':'',column=>column.ai?<p>{ai.tier?'材料里有人用':'材料里看不出来'}</p>:<><strong>{SAID[column.rec!.verify!]}</strong>{column.rec!.verify_note&&<p>{column.rec!.verify_note}</p>}</>)}</section>
 </div>;
}

/** 把选定的那一份铺到外层，用打分页的样子只读地看。 */
const asPicked=(row:Ready):Ready=>{const {review}=row,{key,total,used,verify}=review.final!,rec=review.records.find(x=>x.key===key);
 const scores=rec?.scores??Object.fromEntries(Object.entries(review.ai.scores).map(([item,given])=>[item,given.value]));
 return {...row,review:{...review,scores,edits:rec?.edits??{},verify,verify_note:rec?.verify_note??'',total,used,reviewed_at:rec?.reviewed_at??review.reviewed_at}};};
const nothing=async()=>false;

/** 一项的评审记录：对比和材料切换着看；在这里选定评审稿，内容回到各人自己那份里改。 */
export function RecordPage({row,rows,onOpen,onPick,onMine,onStory}:{row:Ready;rows:Ready[];onOpen:(id:string|null)=>void;onPick?:Pick;/** 打开自己那份，不是评审人就没有。 */onMine?:()=>void;onStory?:()=>void}){
 const {state:air}=useAir();const [tab,setTab]=useState<'对比'|'材料'>('对比');const page=useRef<HTMLDivElement>(null);
 // 选了先放在页面上，点「保存」才算；没保存就离开时先问一句
 const [draft,setDraft]=useState<string|null>(null);const [busy,setBusy]=useState(false);const [ask,setAsk]=useState<{go:()=>void}|null>(null);
 const saved=row.review.final?.key??'',dirty=draft!==null&&draft!==saved,leave=(go:()=>void)=>{if(dirty)setAsk({go});else go();};
 const save=async()=>{setBusy(true);const ok=await onPick!(row.id,draft??'');setBusy(false);if(ok){setDraft(null);toast(draft?'评审稿已保存':'已取消选定');}};
 const pos=rows.findIndex(x=>x.id===row.id);
 const [detail,setDetail]=useState(false);
 useBackStep(!detail,()=>leave(()=>onOpen(null)));
 useEffect(()=>{setDraft(null);page.current?.closest('.air-root')?.scrollTo(0,0);},[row.id]);
 if(detail&&row.review.final)return <ReviewItem key={'fixed'+row.id} row={asPicked(row)} rows={rows} me="" locked send={nothing} onOpen={onOpen} onStory={()=>{}} fixed={{name:row.review.final.name,back:()=>setDetail(false)}}/>;
 return <div className="air-page rv-item" ref={page}>
  <header className="rv-item__head"><div><button type="button" className="rv-back" data-air-back onClick={()=>leave(()=>onOpen(null))}><ArrowLeft size={14} strokeWidth={1.75} aria-hidden="true"/>返回列表</button><h1>{row.name}</h1>
   <p className="air-muted">{[row.owner_department,row.owner_name,row.kinds.map(kind=>air.kinds[kind]??kind).join('、')].filter(Boolean).join(' · ')} · <span className="num">{row.code}</span></p></div>
   <SegmentedControl value={tab} options={['对比','材料'] as const} onChange={setTab} label="查看内容"/></header>
  {tab==='对比'?<><Compare review={row.review} picked={draft??undefined} onPick={onPick&&!busy?setDraft:undefined}/>
   {onStory&&<button type="button" className="air-pptlink" onClick={()=>leave(onStory)}><FileText size={16} strokeWidth={1.75} aria-hidden="true"/><span><strong>案例介绍</strong><small>{row.review.story_confirmed_at?'已确认':'同事在案例库看到的内容'}</small></span><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/></button>}</>
   :<div className="rv-mat is-flat"><Materials row={row} hit="" peek=""/></div>}
  <BottomBar><FormFooter className="rv-foot" status={<span className="rv-pager"><button type="button" className="icon-button" aria-label="上一项" title="上一项" disabled={busy||pos<=0} onClick={()=>leave(()=>onOpen(rows[pos-1].id))}><ChevronLeft size={18} strokeWidth={1.75} aria-hidden="true"/></button><span className="num">{pos+1} / {rows.length}</span>
    <button type="button" className="icon-button" aria-label="下一项" title="下一项" disabled={busy||pos===rows.length-1} onClick={()=>leave(()=>onOpen(rows[pos+1].id))}><ChevronRight size={18} strokeWidth={1.75} aria-hidden="true"/></button></span>}>
   {dirty?<><button key="cancel" type="button" className="secondary-button" disabled={busy} onClick={()=>setDraft(null)}>取消</button><button key="save" type="button" className="primary-button" disabled={busy} onClick={()=>void save()}><Check size={16} strokeWidth={1.75} aria-hidden="true"/>{busy?'正在保存…':'保存'}</button></>
    :saved?<><button key="list" type="button" className="secondary-button" onClick={()=>onOpen(null)}>返回列表</button><button key="detail" type="button" className="secondary-button" onClick={()=>setDetail(true)}><ClipboardList size={16} strokeWidth={1.75} aria-hidden="true"/>评分详情</button></>
    :onMine&&<button type="button" className="secondary-button" onClick={onMine}><PenLine size={16} strokeWidth={1.75} aria-hidden="true"/>{row.review.reviewed_at?'打开我的评审':'去审核'}</button>}</FormFooter></BottomBar>
  {ask&&<DiscardChangesDialog title="这次选择还没保存" description="离开后保持原来的选定，不会改动。" cancelLabel="继续选" confirmLabel="不保存" onCancel={()=>setAsk(null)} onDiscard={()=>{const {go}=ask;setAsk(null);setDraft(null);go();}}/>}
 </div>;
}

/* ---------- 评审记录列表 ---------- */
const totals=(row:Ready)=>row.review.records.filter(rec=>rec.reviewed_at&&seen(rec)).map(rec=>rec.total!);
const gapOf=(row:Ready)=>{const list=totals(row);return list.length>1?Math.max(...list)-Math.min(...list):-1;};
const ORDERS=['分数','分差'] as const,FILTERS=['未完成','已完成','全部'] as const;
/** 离开列表时的筛选和排序，返回后接着用。 */
export type RecordView={filter?:typeof FILTERS[number];order:{by:typeof ORDERS[number];up:boolean}};
export function RecordList({rows:all,view,onOpen,onPick}:{rows:Ready[];view:RefObject<RecordView|null>;onOpen:(id:string,order:string[])=>void;onPick?:Pick}){
 const many=all.some(row=>row.review.records.length>1);const [order,setOrder]=useState<RecordView['order']>(()=>view.current?.order??{by:many?'分差':'分数',up:false});
 const [filter,setFilter]=useState<typeof FILTERS[number]>(()=>{const todo=onPick&&all.some(row=>!row.review.final),was=onPick&&view.current?.filter;return was&&(was!=='未完成'||todo)?was:todo?'未完成':'全部';});
 // 还不能选定时没有筛选，不记
 useEffect(()=>{view.current={filter:onPick?filter:view.current?.filter,order};});
 // 刚选完的先留在原处，换筛选或排序时才移走，选错了马上能改
 const [kept,setKept]=useState<string[]>([]);const line=useRef<string[]>([]);
 const score=(row:Ready)=>row.review.final?.total??Math.max(aiSum(row.review),...totals(row)),fits=(row:Ready)=>filter==='全部'||(filter==='已完成')===Boolean(row.review.final)||kept.includes(row.id);
 const rows=all.filter(fits).sort((a,b)=>{if(kept.length)return line.current.indexOf(a.id)-line.current.indexOf(b.id);const [x,y]=order.by==='分差'?[gapOf(a),gapOf(b)]:[score(a),score(b)];
  return (x<0||y<0?y-x:order.up?x-y:y-x)||score(b)-score(a)||(a.code??'').localeCompare(b.code??'');});
 useEffect(()=>{if(!kept.length)line.current=rows.map(row=>row.id);});
 if(!all.length)return <EmptyState icon={ClipboardList} title="还没有评审记录" compact/>;
 return <><div className="air-toolbar rv-rectools">{onPick?<><SegmentedControl value={filter} options={FILTERS} onChange={value=>{setKept([]);setFilter(value);}} label="选定状态"/><span className="air-muted">每项选一份作为评审稿，点名称看逐项对比</span></>:<span className="air-muted">每位评审人一份，点开可以逐项对比</span>}<span className="air-toolbar__spacer"/>{many&&<span className="rv-sort"><span className="air-muted">排序</span><SegmentedControl value={order.by} options={ORDERS} onChange={by=>{setKept([]);setOrder(now=>({by,up:now.by===by&&!now.up}));}} label="排序"
    renderOption={by=>by!==order.by?by:<span className="rv-order" title={(order.up?'从低到高':'从高到低')+'，再点一次反过来'}>{by}{order.up?<ArrowUp size={14} strokeWidth={1.75} aria-label="从低到高"/>:<ArrowDown size={14} strokeWidth={1.75} aria-label="从高到低"/>}</span>}/></span>}</div>
  <div className="rv-list">{rows.map(row=>{const {review}=row,{final,records}=review,gap=gapOf(row),can=onPick&&finished(review),open=()=>onOpen(row.id,rows.map(x=>x.id));
   const options=[{key:'ai',name:'AI',total:aiSum(review)},...records.map(rec=>({key:rec.key,name:rec.name,total:rec.total}))];
   return <div key={row.id} className="rv-row rv-row--rec">
   <span className="rv-row__score"><b className="num">{final?final.total:'—'}</b><small>{final?'评审稿':finished(review)?'未完成':'待审'}</small></span>
   <button type="button" className="rv-row__main rv-row__link" onClick={open}><strong>{row.name}</strong><small>{[row.owner_department,row.owner_name].filter(Boolean).join(' · ')}</small></button>
   <span className="rv-row__tier">{splitOf(review)&&<span className="air-status air-status--warn">核实说法不一致</span>}{gap>0?<span className="air-status">相差 {gap} 分</span>:gap===0?<span className="air-status air-status--ok">分数一致</span>:null}</span>
   <span className="rv-row__sig" role="group" aria-label={`${row.name}的评审结果`}>{can?options.map(option=><button key={option.key} type="button" className="rv-choose" aria-pressed={final?.key===option.key} title={review.picked===option.key?'再点一次取消':`选用${option.name}的评审`} onClick={()=>{setKept(ids=>[...ids,row.id]);void onPick(row.id,review.picked===option.key?'':option.key);}}>{option.name} <b className="num">{option.total}</b></button>)
     :<><span className="rv-sig">AI <b className="num">{aiSum(review)}</b></span>{records.map((rec,n)=><span key={rec.id??n} className={'rv-sig'+(final&&final.key===rec.key?' is-picked':'')}>{rec.name} {!rec.reviewed_at?'未审完':seen(rec)?<b className="num">{rec.total}</b>:'已审完'}</span>)}</>}</span>
   <button type="button" className="icon-button" aria-label={`打开${row.name}`} onClick={open}><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/></button></div>;})}
   {!rows.length&&<EmptyState icon={ClipboardList} title="这一栏没有成果" compact/>}</div></>;
}

/* ---------- 案例详情里的评审记录 ---------- */
export function CaseRecords({id}:{id:string}){
 const [review,setReview]=useState<Review|null>(null);
 useEffect(()=>{let alive=true;void airGet<Review|null>(`/reviews/${id}`).then(data=>{if(alive)setReview(data);},()=>{});return()=>{alive=false;};},[id]);
 if(!review?.records.length)return null;
 return <section className="air-foldsec rv-casecmp"><h4><Users size={14} strokeWidth={1.75} aria-hidden="true"/>评审记录<small className="num">{review.records.length} 份</small></h4><Compare review={review}/></section>;
}
