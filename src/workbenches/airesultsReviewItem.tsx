// 「成果评审」单项审核：打开先是只看，左边材料、右边分数和依据；点「修改」才能改，输入框在右边（窄屏在底部）。业务说明见 docs/business/AI成果共享.md。
import {useEffect,useLayoutEffect,useRef,useState,type CSSProperties,type KeyboardEvent as Keys,type MouseEvent as Mouse} from 'react';
import {ArrowLeft,ArrowRight,Check,ChevronLeft,ChevronRight,FileText,Image as ImageIcon,PenLine,TriangleAlert,Undo2,UserRoundSearch,Users} from 'lucide-react';
import {SegmentedControl} from '../components/SegmentedControl';
import {DiscardChangesDialog} from '../components/Interaction';
import {FormFooter} from '../components/WorkbenchLayout';
import {Switch} from '../components/Switch';
import ImagePreview from '../chat/ImagePreview';
import {airSend,attachmentUrl,useAir,TIER_NAMES} from './airesultsData';
import {tierClass} from './airesultsCommon';
import {Follow,Glow} from './airesultsStoryFloat';
import {Dock,errText,type Quick} from './airesultsStoryCover';
import type {Ready,Review,ScoreItem,Send,Verify,Why} from './airesultsReviewParts';

type Edit={scores?:Record<string,number>;why?:Record<string,Why>;reason?:string;verify?:Verify;verify_note?:string;risk_ok?:boolean};
const REVIEWER='评审补充';
/** 还没核实不是一个选项：两个都不选就是。 */
const VERIFY:[Verify,string,string][]=[['used','确实在用','可以正常定档'],['unused','没有人用','获奖要管理员破例']];
const topOf=(item:ScoreItem)=>Math.max(...item.options);
const sum=(numbers:number[])=>numbers.reduce((a,b)=>a+b,0);

/** 现在的样子：改过的用改过的，没改的用 AI 原来写的。 */
const stateOf=(review:Ready['review'])=>({scores:review.scores,why:{...review.ai.scores,...review.edits.why} as Record<string,Why>,reason:review.edits.reason||review.ai.reason,verify:review.verify,verify_note:review.verify_note});
type State=ReturnType<typeof stateOf>;
const differs=(a:State,b:State,key:string)=>key==='reason'?a.reason!==b.reason:key==='verify'?a.verify!==b.verify||a.verify_note!==b.verify_note
 :a.scores[key]!==b.scores[key]||a.why[key].why!==b.why[key].why||a.why[key].source!==b.why[key].source;
/** 把这几处改回 base 的样子。 */
const backTo=(base:State,keys:string[]):Edit=>{const items=keys.filter(key=>key in base.scores);
 return {...(items.length?{scores:Object.fromEntries(items.map(key=>[key,base.scores[key]])),why:Object.fromEntries(items.map(key=>[key,{why:base.why[key].why,source:base.why[key].source}]))}:{}),
  ...(keys.includes('reason')?{reason:base.reason}:{}),...(keys.includes('verify')?{verify:base.verify,verify_note:base.verify_note}:{})};};
const merged=(review:Review,edit:Edit):Review=>{const next={...review,...edit,scores:{...review.scores,...edit.scores},edits:{why:{...review.edits.why,...edit.why},reason:edit.reason??review.edits.reason}};
 return {...next,total:sum(Object.values(next.scores)),used:next.verify==='used'||(next.verify==='todo'&&Boolean(next.ai?.tier))};};

/* ---------- 材料 ---------- */
/** hit 是点了出处要停在那里，peek 是悬停时临时看一眼。 */
export function Materials({row,hit,peek,onZoom}:{row:Ready;hit:string;peek:string;onZoom:(src:string)=>void}){
 const {state}=useAir();const known=new Map(row.review.ai.materials.map(m=>[m.attachment_id,m]));
 const files=row.attachments.filter(a=>a.role!=='deck').map(a=>({...a,label:known.get(a.id)?.label??a.filename,opened:known.get(a.id)?.opened??false}));
 const shots=files.filter(a=>a.image),others=files.filter(a=>!a.image),place=(label:string)=>shots.findIndex(a=>a.label===label);
 const [at,setAt]=useState(0);
 const find=useRef(place);find.current=place;
 useEffect(()=>{const found=find.current(hit);if(found>=0)setAt(found);},[hit]);
 const lit=peek||hit,seen=place(peek)>=0?place(peek):at,shot=shots[seen],card=(on:boolean)=>'air-pcard'+(on?' is-hit':'');
 return <div className="rv-mat">
  {shot&&<section className={card(place(lit)>=0)}><h3>佐证截图<span className="air-pcard__tags air-muted"><span className="num">{seen+1} / {shots.length}</span></span></h3>
   <button type="button" className="rv-shot" onClick={()=>onZoom(attachmentUrl(shot.id))} aria-label="放大截图"><img src={attachmentUrl(shot.id)} alt={shot.label}/></button>
   {shots.length>1&&<div className="rv-thumbs">{shots.map((a,n)=><button key={a.id} type="button" aria-pressed={n===seen} onClick={()=>setAt(n)} aria-label={a.label}><img src={attachmentUrl(a.id)} alt=""/></button>)}</div>}</section>}
  <section className={card(lit==='提报说明')}><h3>提报说明</h3><dl className="rv-dl"><dt>工作问题</dt><dd>{row.problem||'未填写'}</dd><dt>怎么用</dt><dd>{row.usage||'未填写'}</dd><dt>申报效果</dt><dd>{row.effect||'未填写'}</dd><dt>申报范围</dt><dd>{state.reuse_scopes[row.reuse_scope]??'未填写'}</dd></dl></section>
  {others.length>0&&<section className={card(others.some(a=>a.label===lit))}><h3>文件</h3><ul className="rv-files">{others.map(a=><li key={a.id}><FileText size={16} strokeWidth={1.75} aria-hidden="true"/><a href={attachmentUrl(a.id,true)} download={a.filename}>{a.filename}</a>{!a.opened&&<span className="air-status">AI 没有打开</span>}</li>)}</ul></section>}
 </div>;
}

/** 依据的出处：悬停时左边对应的材料亮起，点一下就停在那里。评审人自己说的没有材料可看。 */
function Source({name,shot,onPeek,onOpen}:{name:string;shot:boolean;onPeek:(name:string)=>void;onOpen:()=>void}){
 if(name===REVIEWER)return <span className="rv-src is-plain">{name}</span>;
 const I=shot?ImageIcon:FileText;
 return <button type="button" className="rv-src" title={name} onPointerEnter={e=>{if(e.pointerType==='mouse')onPeek(name);}} onPointerLeave={()=>onPeek('')} onFocus={()=>onPeek(name)} onBlur={()=>onPeek('')}
  onClick={e=>{e.stopPropagation();onOpen();}} onDoubleClick={e=>e.stopPropagation()}><I size={14} strokeWidth={1.75} aria-hidden="true"/><span>{name}</span></button>;
}

/* ---------- 打分 ---------- */
/** 只看和修改时一样粗，修改时才出现滑块。左右拖动，只停在评分规则给的分值上；规则把每一分都列出来时就是逐分停，刻度只标几处。 */
function Slide({item,value,ai,on,view,disabled,onPick,onChange}:{item:ScoreItem;value:number;ai:number;on:boolean;view:boolean;disabled:boolean;onPick:()=>void;onChange:(value:number)=>void}){
 const list=item.options,top=topOf(item),fine=list.length>7&&list.every((n,k)=>n===list[0]+k);
 const near=(n:number)=>list.reduce((a,b)=>Math.abs(b-n)<Math.abs(a-n)?b:a),pos=(n:number)=>({'--p':n/top}) as CSSProperties;
 const marks=fine?[...new Set([list[0],ai===value?near(top/2):ai,top])]:list;
 const key=(e:Keys)=>{const now=list.indexOf(value),next={ArrowLeft:now-1,ArrowDown:now-1,ArrowRight:now+1,ArrowUp:now+1,Home:0,End:list.length-1}[e.key];
  if(next===undefined)return;e.preventDefault();if(list[next]!==undefined&&next!==now)onChange(list[next]);};
 return <div className={'rv-slide'+(on?' is-on':'')+(view?' is-view':'')} style={{'--rv-at':value/top} as CSSProperties} onClick={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}>
  <div className="rv-slide__track"><span className="rv-slide__rail"><i/></span>{list.map(n=><i key={n} className={'rv-slide__stop'+(n<value?' is-in':'')+(fine?' is-fine':'')} style={pos(n)}/>)}<i className="rv-slide__knob"/>
   {!view&&<input type="range" min={0} max={top} step="any" value={value} disabled={disabled} aria-label={item.name+'的分数'} aria-valuetext={`${value} 分，满分 ${top}`} onPointerDown={onPick} onFocus={onPick} onKeyDown={key} onChange={e=>{const n=near(Number(e.target.value));if(n!==value)onChange(n);}}/>}</div>
  <div className="rv-slide__marks" aria-hidden="true">{marks.map(n=><span key={n} className={n===value?'is-now':''} style={pos(n)}>{n}{n===ai&&ai!==value&&<em>AI</em>}</span>)}</div></div>;
}

/** 核实记录：一直是输入框，点一下就能写，离开时保存。 */
function Note({value,disabled,onPick,onSave}:{value:string;disabled:boolean;onPick:()=>void;onSave:(text:string)=>void}){
 const [text,setText]=useState(value),drop=useRef(false);useEffect(()=>setText(value),[value]);
 return <label className="rv-memo"><span>核实记录（选填）</span><textarea className="rv-field" rows={1} maxLength={1000} placeholder="问了谁、对方怎么说" value={text} disabled={disabled} onFocus={onPick} onChange={e=>setText(e.target.value)}
  onBlur={()=>{if(drop.current)setText(value);else if(text.trim()!==value)onSave(text.trim());drop.current=false;}}
  onKeyDown={e=>{if(e.nativeEvent.isComposing)return;if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();e.currentTarget.blur();}else if(e.key==='Escape'){e.stopPropagation();drop.current=true;e.currentTarget.blur();}}}/></label>;
}

/** 右边放得下输入框时，内容一开始就给它让出位置，进出修改都不移动；放不下就放到底部。 */
export function useSide(on:boolean){
 const page=useRef<HTMLDivElement>(null);const [side,setSide]=useState(false);
 useLayoutEffect(()=>{const box=page.current?.closest('.air-root');if(!box)return;const run=()=>setSide(box.clientWidth>=1280),watch=new ResizeObserver(run);run();watch.observe(box);return()=>watch.disconnect();},[]);
 return {page,wide:side,side:side&&on};
}

export function ReviewItem({row,rows,me,locked:shut,send,onOpen,onStory,onRecord,fixed}:{/** 只看选定的那一份评审稿：写明是谁的，返回比稿。 */fixed?:{name:string;back:()=>void};row:Ready;rows:Ready[];me:string;locked:boolean;send:Send;onOpen:(id:string|null)=>void;onStory:()=>void;/** 看几位评审人的对比；只有自己一位时没有。 */onRecord?:()=>void}){
 const locked=shut||Boolean(fixed);const {state:air}=useAir();const [editing,setEditing]=useState(false);const view=locked||!editing;const {page,wide,side}=useSide(!view);const root=useRef<HTMLDivElement>(null);
 const review=row.review,ai=review.ai,now=stateOf(review),items=review.items,axes=[...new Set(items.map(item=>item.axis))];
 const [tab,setTab]=useState<'评分'|'材料'>('评分');const [hit,setHit]=useState('');const [peek,setPeek]=useState('');const [zoom,setZoom]=useState('');
 const [on,setOn]=useState('');const [typing,setTyping]=useState<{key:string;text:string}|null>(null);
 const [busy,setBusy]=useState(false);const [work,setWork]=useState<string[]>([]);const [round,setRound]=useState<{base:State;keys:string[]}|null>(null);const [note,setNote]=useState('');
 const pos=rows.findIndex(x=>x.id===row.id),reviewed=Boolean(review.reviewed_at),still=locked||busy;
 useEffect(()=>{page.current?.closest('.air-root')?.scrollTo(0,0);},[page]);
 useEffect(()=>{if(!hit)return;const timer=setTimeout(()=>setHit(''),2400);return()=>clearTimeout(timer);},[hit]);

 /* 保存：先在本地生效；请 AI 改之前等前面的都存好 */
 const saving=useRef<Promise<unknown>>(Promise.resolve());
 const edit=(changes:Edit)=>{const done=send('PATCH',`/reviews/${row.id}`,changes,other=>other.id===row.id&&other.review?{...other,review:merged(other.review,changes)}:other);saving.current=Promise.all([saving.current,done]);return done;};
 // 拖动时只改页面，停下来再保存
 const [drag,setDrag]=useState<{key:string;value:number}|null>(null);const held=useRef<{key:string;value:number}|null>(null),timer=useRef(0);
 const settle=useRef(()=>{});settle.current=()=>{window.clearTimeout(timer.current);const last=held.current;held.current=null;if(!last)return;setDrag(null);if(last.value!==now.scores[last.key])void edit({scores:{[last.key]:last.value}});};
 const slide=(key:string,value:number)=>{if(held.current&&held.current.key!==key)settle.current();held.current={key,value};setDrag(held.current);window.clearTimeout(timer.current);timer.current=window.setTimeout(()=>settle.current(),350);};
 useEffect(()=>()=>settle.current(),[]);
 const scoreOf=(key:string)=>drag?.key===key?drag.value:now.scores[key];

 const nameOf=(key:string)=>key==='verify'?'要核实的事':key==='reason'?'关键证据':items.find(item=>item.key===key)?.name??'';
 const marked=(key:string)=>!busy&&Boolean(round?.keys.includes(key)&&differs(round.base,now,key)),count=round?round.keys.filter(marked).length:0;
 const known=(source:string)=>source!==''&&source!==REVIEWER;
 const open=(source:string)=>{setPeek('');setTab('材料');setHit(source);requestAnimationFrame(()=>page.current?.querySelector('.rv-mat .is-hit')?.scrollIntoView({block:'nearest'}));};
 const pick=(key:string)=>{if(view||still||on===key)return;setOn(key);const source=now.why[key]?.source??'';if(known(source))setHit(source);};
 useEffect(()=>{if(on)root.current?.querySelector(`[data-part="${on}"]`)?.scrollIntoView({block:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});},[on,side]);

 // 点「修改」时的样子，「取消」就回到这里
 const [before,setBefore]=useState<State|null>(null);const [asking,setAsking]=useState<''|'cancel'|'restore'>('');
 const shown=drag?{...now,scores:{...now.scores,[drag.key]:drag.value}}:now;
 const touched=before?['reason','verify',...items.map(item=>item.key)].filter(key=>differs(before,shown,key)):[];
 // AI 初审的分数、依据和关键证据；核实结果是人问来的，不跟着恢复
 const first:State={...now,scores:Object.fromEntries(items.map(item=>[item.key,ai.scores[item.key].value])),why:ai.scores,reason:ai.reason};
 const changed=['reason',...items.map(item=>item.key)].filter(key=>differs(first,shown,key));
 const restore=()=>{setAsking('');void edit(backTo(first,changed));setOn('');setRound(null);setNote('');};
 const enter=()=>{setBefore(now);setEditing(true);};
 const leave=()=>{settle.current();finish();setOn('');setRound(null);setNote('');setBefore(null);setEditing(false);};
 const cancel=()=>{settle.current();finish();if(touched.length)setAsking('cancel');else leave();};
 const drop=()=>{setAsking('');if(before&&touched.length)void edit(backTo(before,touched));setOn('');setRound(null);setNote('');setBefore(null);setEditing(false);};

 /* 手动改字 */
 const write=(key:string)=>{if(view||still)return;pick(key);setTyping({key,text:key==='reason'?now.reason:now.why[key].why});};
 const finish=(keep=true)=>{if(!typing)return;const {key}=typing,text=typing.text.trim();setTyping(null);if(!keep)return;
  if(!text)return; // 依据和判断不能空着，清空等于没改
  else if(key==='reason'){if(text!==now.reason)void edit({reason:text});}
  else if(text!==now.why[key].why)void edit({why:{[key]:{why:text,source:now.why[key].source}}});};

 /* 让 AI 改 */
 const stopper=useRef<AbortController|null>(null);useEffect(()=>()=>stopper.current?.abort(),[]);
 const ask=async(text:string)=>{const stop=new AbortController();stopper.current=stop;settle.current();finish();setBusy(true);setNote('');setWork(on?[on]:['reason','verify',...items.map(item=>item.key)]);
  try{await saving.current;
   const {missing,...changes}=await airSend<Edit&{missing:string}>('POST',`/reviews/${row.id}/revise`,{targets:on?[on]:[],ask:text},stop.signal);
   if(stop.signal.aborted)return false;
   const base=latest.current,keys=[...new Set([...Object.keys(changes.scores??{}),...Object.keys(changes.why??{}),...(changes.reason?['reason']:[]),...(changes.verify||changes.verify_note?['verify']:[])])];
   if(keys.length&&!await edit(changes))return false;
   setRound(keys.length?{base,keys}:null);setNote(missing||(keys.length?'':'AI 看过了，没有要改的'));
   requestAnimationFrame(()=>{const all=[...root.current?.querySelectorAll('.is-new')??[]];if(all.length&&!all.some(x=>{const r=x.getBoundingClientRect();return r.top>80&&r.bottom<innerHeight-(side?80:300);}))all[0].scrollIntoView({block:'center',behavior:'smooth'});});
   return true;}
  catch(e){if(!stop.signal.aborted)setNote(errText(e));return false;}finally{setBusy(false);}};
 const latest=useRef(now);latest.current=now;

 // Esc：先停下 AI，再放弃手动改，再取消选中，最后退出修改
 const escape=useRef<()=>boolean>(()=>false);escape.current=()=>{if(busy)stopper.current?.abort();else if(typing)finish(false);else if(on)setOn('');else if(!view)leave();else return false;return true;};
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if(e.key!=='Escape'||e.isComposing||e.target!==document.body&&!page.current?.contains(e.target as Node)||document.querySelector('dialog:modal'))return;if(escape.current()){e.preventDefault();e.stopPropagation();}};
  document.addEventListener('keydown',key);return()=>document.removeEventListener('keydown',key);},[page]);

 const type=(e:Mouse)=>{if(side&&!busy&&e.detail===1&&matchMedia('(hover: hover)').matches)page.current?.querySelector<HTMLElement>('.rv-dock textarea')?.focus({preventScroll:true});};
 const part=(key:string,cls:string)=>({'data-part':key,className:[cls,view?'':'rv-part',on===key?'is-on':'',marked(key)?'is-new':'',busy&&work.includes(key)?'is-working':''].filter(Boolean).join(' '),
  ...(view?{}:{onClick:(e:Mouse)=>{if(typing?.key===key||(e.target as Element).closest('button,textarea'))return;pick(key);type(e);},onDoubleClick:(e:Mouse)=>{if(key!=='verify'&&typing?.key!==key&&!(e.target as Element).closest('button,textarea'))write(key);}})});
 const text=(key:string,value:string,empty='')=>typing?.key===key?<><textarea className="rv-field" autoFocus rows={2} maxLength={1000} aria-label={nameOf(key)} value={typing.text} onChange={e=>setTyping({key,text:e.target.value})} onFocus={e=>e.target.setSelectionRange(typing.text.length,typing.text.length)} onBlur={()=>finish()}
   onKeyDown={(e:Keys)=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();finish();}}}/><small className="rv-hint">点别处就会保存<span>，按 Esc 放弃</span></small></>
  :<span role={view?undefined:'button'} tabIndex={view?undefined:0} onKeyDown={e=>{if(!view&&e.target===e.currentTarget&&(e.key==='Enter'||e.key===' ')){e.preventDefault();pick(key);}}}>{value||<span className="rv-empty">{empty}</span>}</span>;
 /** 只看时也占着位置，进出修改不会让内容移动。 */
 const pen=(key:string)=>!locked&&typing?.key!==key&&<button type="button" className="rv-undo rv-pen" data-off={view||undefined} disabled={still||view} aria-label={'改字：'+nameOf(key)} onClick={()=>write(key)}><PenLine size={14} strokeWidth={1.75} aria-hidden="true"/>改字</button>;
 const undo=(key:string)=>marked(key)&&<button type="button" className="rv-undo" onClick={()=>void edit(backTo(round!.base,[key]))}><Undo2 size={14} strokeWidth={1.75} aria-hidden="true"/>还原</button>;

 /** 常用说法只从这一项现有的分数、材料和核实结果里来。 */
 const quick=():Quick[]=>{
  const item=items.find(x=>x.key===on),opened=ai.materials.filter(m=>m.opened).map(m=>m.label);
  const gap=(x:ScoreItem):Quick=>[on?`${now.scores[x.key]} 分，写清差在哪`:`「${x.name}」写清差在哪`,`「${x.name}」现在 ${now.scores[x.key]} 分，满分 ${topOf(x)} 分。把没给满的原因写进依据，分数没有问题就不改。`];
  if(item){const source=now.why[item.key].source;return [now.scores[item.key]<topOf(item)?gap(item):'写清为什么给满分',...(known(source)?[`重看${source}`]:[])];}
  if(on==='verify')return now.verify==='todo'?['问过同事，都在用','问过同事，没有人用']:[];
  if(on==='reason')return [...(changed.some(key=>key!=='reason')?['按现在的分数重写']:[]),now.reason.length>50?'写短一点':'写明从哪份材料看出来'];
  const short=[...items].sort((a,b)=>now.scores[a.key]/topOf(a)-now.scores[b.key]/topOf(b))[0];
  return [now.verify==='unused'||now.verify==='used'&&!ai.tier?`按「${now.verify==='used'?'确实在用':'没有人用'}」重看分数`:short&&now.scores[short.key]<topOf(short)?gap(short):'写清为什么给满分',
   ...(opened.length?[[opened.length>1?`重看 ${opened.length} 份材料`:`重看${opened[0]}`,`把${opened.join('、')}重看一遍，和材料对不上的分数、依据改过来。`] as Quick]:[])];};
 const dock=!view&&<Dock wide={side} title={side?'AI 修改':undefined} words={{rest:side?`不选就重看全部 ${items.length} 个分数和关键证据`:'不选就重看全部',idle:side?'点左边选一项，或直接说':'点一项来改，或直接跟 AI 说',one:'哪里不对，或补充情况'}} quick={quick()}
  chips={on?[{key:on,label:nameOf(on)}]:[]} onRemove={()=>setOn('')} busy={busy} note={note} count={count} onUndo={()=>{void edit(backTo(round!.base,round!.keys));setRound(null);setNote('');}} onSend={ask} onStop={()=>stopper.current?.abort()}/>;

 const next=async()=>{settle.current();finish();
  if(!await send('PATCH',`/reviews/${row.id}`,{done:true}))return;
  onOpen([...rows.slice(pos+1),...rows.slice(0,pos)].find(x=>!x.review.reviewed_at)?.id??null);};
 const others=review.records.filter(rec=>rec.id!==me),ready=others.filter(rec=>rec.reviewed_at).map(rec=>rec.name).join('、');
 const left=rows.filter(x=>!x.review.reviewed_at).length;
 const total=sum(items.map(item=>scoreOf(item.key))),given=sum(items.map(item=>ai.scores[item.key].value));
 const proof=now.verify==='used'?['air-status--ok','已核实有人用']:now.verify==='unused'?['','没有人用']:review.used?['air-status--ok','材料里有人用']:['air-status--warn','待核实'];
 return <div className={'air-page rv-item'+(wide?' is-wide':'')+(side?' has-side':'')} ref={page} onClick={e=>{if(on&&!busy&&!(e.target as Element).closest('[data-part],.rv-mat,.rv-dock,button,a'))setOn('');}}>
  <header className="rv-item__head"><div><button type="button" className="rv-back" data-air-back onClick={()=>fixed?fixed.back():onOpen(null)}><ArrowLeft size={14} strokeWidth={1.75} aria-hidden="true"/>{fixed?'返回比稿':'返回列表'}</button><h1>{row.name}</h1>
    <p className="air-muted">{[row.owner_department,row.owner_name,row.kinds.map(kind=>air.kinds[kind]??kind).join('、')].filter(Boolean).join(' · ')} · <span className="num">{row.code}</span></p></div></header>
  <div className="rv-tabs"><SegmentedControl value={tab} options={['评分','材料'] as const} onChange={setTab} label="查看内容"/></div>
  <div className="rv-split" data-tab={tab==='评分'?'score':'mat'}><Materials row={row} hit={hit} peek={peek} onZoom={setZoom}/>
   <div className="rv-score" ref={root} data-busy={busy?'some':undefined}>
    <section className="air-pcard rv-sum"><div className="rv-sum__row"><div className="rv-sum__num"><strong className="num">{total}</strong><small> / <span className="num">{sum(items.map(topOf))}</span> 分</small></div>
      <div className="rv-sum__axes">{axes.map(axis=><span key={axis} className="rv-sig">{axis} <b className="num">{sum(items.filter(item=>item.axis===axis).map(item=>scoreOf(item.key)))}</b></span>)}{total!==given&&<span>AI 初审给 <b className="num">{given}</b></span>}</div>
      <span className={tierClass(TIER_NAMES[ai.tier])}>{ai.tier?`AI 建议${TIER_NAMES[ai.tier]}`:'AI 暂不建议定档'}</span></div>
     <div {...part('reason','rv-say')}><p className="rv-text">{text('reason',now.reason,'AI 没有写关键证据，可以补上')}{pen('reason')}</p>{undo('reason')}</div>
     {ai.signals.length>0&&<div className="rv-sigs">{ai.signals.map(x=><span key={x} className="rv-sig">{x}</span>)}</div>}</section>
    {ai.risk&&<section className="air-pcard rv-risk"><h3><TriangleAlert size={16} strokeWidth={1.75} aria-hidden="true"/>获奖前要先处理</h3><p className="rv-text">{ai.risk}</p>
     <div className="rv-risk__act"><span>已确认没有问题</span><Switch disabled={locked} aria-checked={review.risk_ok} onClick={()=>void edit({risk_ok:!review.risk_ok})} aria-label="已确认没有问题"/></div></section>}
    {ai.duplicate&&<section className="air-pcard"><h3>疑似重复提报</h3><p className="rv-text">和 <span className="num">{ai.duplicate}</span> 的内容基本相同，两项都看过再决定选哪一项。</p></section>}
    <section className="air-pcard"><h3>要核实的事<span className="air-pcard__tags"><span className={'air-status '+proof[0]}>{proof[1]}</span></span></h3>
     <div {...part('verify','rv-say')}><p className="rv-ask"><UserRoundSearch size={18} strokeWidth={1.75} aria-hidden="true"/><span>{ai.verify||'找一位作者以外的同事，核实有没有用它办过事。'}</span></p>
      <div className="rv-picks" role="group" aria-label="核实结果">{VERIFY.map(([value,name,then])=><button key={value} type="button" aria-pressed={now.verify===value} disabled={still} title={now.verify===value?'再点一次取消':undefined} onClick={()=>{void edit({verify:now.verify===value?'todo':value});pick('verify');}}><i aria-hidden="true"/><span><strong>{name}</strong><small>{then}</small></span></button>)}</div>
      {locked?now.verify_note&&<p className="rv-why">核实记录：{now.verify_note}</p>:<Note value={now.verify_note} disabled={still} onPick={()=>pick('verify')} onSave={note=>void edit({verify_note:note})}/>}
      {undo('verify')}</div></section>
    {axes.map(axis=>{const list=items.filter(item=>item.axis===axis);return <section key={axis} className="air-pcard rv-axis"><h3>{axis}<span className="air-pcard__tags"><span className="num"><b>{sum(list.map(item=>scoreOf(item.key)))}</b> / {sum(list.map(topOf))}</span></span></h3>
     {list.map(item=>{const {key}=item,value=scoreOf(key),first=ai.scores[key].value,was=marked(key)?round!.base.scores[key]:value,{why,source}=now.why[key];return <div key={key} {...part(key,'rv-line')}>
      <div className="rv-line__head"><strong>{item.name}</strong>{was!==value&&<span className="rv-line__was num">{was}<ArrowRight size={14} strokeWidth={1.75} aria-hidden="true"/></span>}<b className="num">{value}</b><small>分</small></div>
      <Slide item={item} value={value} ai={first} on={on===key} view={view} disabled={still} onPick={()=>pick(key)} onChange={n=>slide(key,n)}/>
      <p className="rv-why">{text(key,why,'没有写依据')}{typing?.key!==key&&source&&<Source name={source} shot={source.startsWith('截图 ')} onPeek={setPeek} onOpen={()=>open(source)}/>}{pen(key)}</p>
      {undo(key)||(value!==first&&!view&&!still&&<button type="button" className="rv-undo" onClick={()=>{settle.current();void edit({scores:{[key]:first}});}}><Undo2 size={14} strokeWidth={1.75} aria-hidden="true"/>改回 AI 的 {first} 分</button>)}</div>;})}</section>;})}
    {!fixed&&<button type="button" className="air-pptlink" onClick={onStory}><FileText size={16} strokeWidth={1.75} aria-hidden="true"/><span><strong>案例介绍</strong><small>{!review.story?'AI 没有写出来，需要自己填写':locked?'点开查看':review.story_confirmed_at?'已确认，点开看和改':'AI 已写好，点开看和改'}</small></span><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/></button>}
    {onRecord&&<button type="button" className="air-pptlink" onClick={onRecord}><Users size={16} strokeWidth={1.75} aria-hidden="true"/><span><strong>评审记录</strong><small>{!ready?`${others.map(rec=>rec.name).join('、')}还没审完`:reviewed?review.final?.key&&review.final.key===review.records.find(rec=>rec.id===me)?.key?'你这份已选为评审稿，再改内容要重新选定':`和${ready}的评审对比`:`${ready}已审完，你审完后可以对比`}</small></span><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/></button>}
    <Glow root={root} keys={work} active={busy}/>
   </div>
   {side&&<Follow root={root} anchor={on} lane>{dock}</Follow>}</div>
  <div className="rv-bottom">{!side&&tab==='评分'&&dock}
   <FormFooter className="rv-foot" status={<><span className="rv-pager"><button type="button" className="icon-button" aria-label="上一项" title="上一项" disabled={busy||pos<=0} onClick={()=>onOpen(rows[pos-1].id)}><ChevronLeft size={18} strokeWidth={1.75} aria-hidden="true"/></button><span className="num">{pos+1} / {rows.length}</span>
     <button type="button" className="icon-button" aria-label="下一项" title="下一项" disabled={busy||pos===rows.length-1} onClick={()=>onOpen(rows[pos+1].id)}><ChevronRight size={18} strokeWidth={1.75} aria-hidden="true"/></button></span><span className={'air-muted'+(reviewed||locked?'':' rv-foot__left')}>{fixed?`评审稿：${fixed.name}，只能查看`:locked?'结果已锁定，不能修改':!view?touched.length?<>改了 <span className="num">{touched.length}</span> 处，已保存</>:'改动自动保存':reviewed?<span className="air-status air-status--ok">已审核</span>:left>1?<>还有 <span className="num">{left}</span> 项没审核</>:'只剩这一项没审核'}</span></>}>
    {!view?<><button key="restore" type="button" className="secondary-button" disabled={busy||!changed.length} title={changed.length?'分数、依据和关键证据回到 AI 初审':'和 AI 初审一样'} onClick={()=>{settle.current();finish();setAsking('restore');}}>恢复</button><button key="cancel" type="button" className="secondary-button" disabled={busy} onClick={cancel}>取消</button><button key="done" type="button" className="primary-button" disabled={busy} onClick={leave}><Check size={16} strokeWidth={1.75} aria-hidden="true"/>改好了</button></>:<>
    {fixed&&<button key="back" type="button" className="secondary-button" onClick={fixed.back}>返回比稿</button>}
    {!locked&&<button key="edit" type="button" className="secondary-button" onClick={enter}><PenLine size={16} strokeWidth={1.75} aria-hidden="true"/>修改</button>}
    {!locked&&!reviewed&&<button key="next" type="button" className="primary-button" onClick={()=>void next()}><Check size={16} strokeWidth={1.75} aria-hidden="true"/>审核完成</button>}</>}</FormFooter></div>
  {asking==='restore'&&<DiscardChangesDialog title="恢复成 AI 初审的内容？" description={`和初审不同的 ${changed.length} 处会改回去，包括分数、依据和关键证据。核实结果和核实记录不变。`} cancelLabel="继续修改" confirmLabel="恢复" onCancel={()=>setAsking('')} onDiscard={restore}/>}
  {asking==='cancel'&&<DiscardChangesDialog title="放弃这次修改？" description={`这次改的 ${touched.length} 处会回到点「修改」之前的样子。`} cancelLabel="继续修改" confirmLabel="放弃修改" onCancel={()=>setAsking('')} onDiscard={drop}/>}
  {zoom&&<ImagePreview src={zoom} alt="截图" onClose={()=>setZoom('')}/>}
 </div>;
}
