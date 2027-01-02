// 单项审核：左边提报的内容和材料，右边分数、理由和要看的几处，想怎么改也能直接跟 AI 说。业务说明见 docs/business/AI成果共享.md。
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {fileGlyph,LibraryIcon} from '../components/FileIcons';
import {toast} from '../components/Toaster';
import {ArrowRight,ChevronRight} from '../icons';
import {airSend,attachmentUrl,checkFileUrl,shortTime,useAir} from './airesultsData';
import {Figure} from './airesultsCase';
import {CompareTable} from './airesultsCompare';
import {scopeText,splitUsage} from './airesultsItem';
import {codeText,cx,errorText,Fold,kindsText,Picks,useAct,useFiles,type Openable} from './airesultsKit';
import {AskPane,type AskDraft} from './airesultsAsk';
import {Tell,Words} from './airesultsParts';
import {docOf} from './airesultsStoryDoc';
import {added,aiTotal,firstLine,viewOf,who,type Desk,type Gap,type Ready,type Review,type ScoreItem,type Send,type Verify,type Why} from './airesultsReviewParts';
import './airesultsMine.css';

type Edit={scores?:Record<string,number>;why?:Record<string,Why>;reason?:string;verify?:Verify;verify_note?:string};
type State={scores:Record<string,number>;why:Record<string,Why>;reason:string;verify:Verify;verify_note:string};
const ANSWERS={using:'在用',used:'用过，现在不用了',never:'没用过','':'已回答'},SAID={proven:'证实了',refuted:'不成立',claimed:'只有提报人这么说',unclear:'还不清楚'} as const,OWN='评审补充';
const topOf=(item:ScoreItem)=>Math.max(...item.options),sum=(list:number[])=>list.reduce((a,b)=>a+b,0);
/** AI 按同事回复先选好的结果；评审人自己选过或审完了就不用它。 */
const hintOf=(review:Ready['review'])=>review.verify==='todo'&&!review.reviewed_at&&review.check_result&&review.check_result.verify!=='todo'?review.check_result:null;
/** 现在的样子：改过的用改过的，没改的用 AI 原来写的。 */
const stateOf=(review:Ready['review']):State=>({scores:review.scores,why:{...review.ai.scores,...review.edits.why},reason:review.edits.reason||review.ai.reason,verify:hintOf(review)?.verify??review.verify,verify_note:review.verify_note||(hintOf(review)?.note??'')});
const differs=(a:State,b:State,key:string)=>key==='reason'?a.reason!==b.reason:key==='verify'?a.verify!==b.verify||a.verify_note!==b.verify_note:a.scores[key]!==b.scores[key]||a.why[key].why!==b.why[key].why||a.why[key].source!==b.why[key].source;
/** 把这几处改回 base 的样子。 */
const backTo=(base:State,keys:string[]):Edit=>{const items=keys.filter(key=>key in base.scores);
 return {...(items.length?{scores:Object.fromEntries(items.map(key=>[key,base.scores[key]])),why:Object.fromEntries(items.map(key=>[key,{why:base.why[key].why,source:base.why[key].source}]))}:{}),...(keys.includes('reason')?{reason:base.reason}:{}),...(keys.includes('verify')?{verify:base.verify,verify_note:base.verify_note}:{})};};
const merged=(review:Review,edit:Edit):Review=>{const next={...review,...edit,scores:{...review.scores,...edit.scores},edits:{why:{...review.edits.why,...edit.why},reason:edit.reason??review.edits.reason}};
 return {...next,total:sum(Object.values(next.scores)),used:next.verify==='used'||(next.verify==='todo'&&Boolean(next.ai?.tier))};};

type Props={row:Ready;/** 上一项、下一项按这个顺序 */rows:Ready[];desk:Desk;/** 我是这一期的评审人；不是的只看记录 */mine:boolean;/** 已锁定或已公布，只看 */shut:boolean;send:Send;onDesk:(desk:Desk)=>void;onOpen:(id:string|null)=>void;onIntro:()=>void};
export function OnePane(props:Props){
 const {row,rows,desk,mine,onOpen}=props,[tab,setTab]=useState<'score'|'files'>('score'),[files,open]=useFiles(),pos=rows.findIndex(x=>x.id===row.id),left=mine?desk.items.length-desk.items.filter(x=>x.review?.reviewed_at).length:0;
 return <><DialogPane label={row.name} className="aw-d aw-mid rv-d rv-one" onClose={()=>onOpen(null)} header={close=><><b>第 {pos+1} 项</b><em>{mine&&!props.shut?left?`还有 ${left} 项没审`:'都审完了':`一共 ${rows.length} 项`}</em><span className="pane__gap"/><PaneClose onClick={close}/></>}>
  <One key={row.id} {...props} tab={tab} setTab={setTab} onFile={open}/></DialogPane>{files}</>;
}

function One({row,rows,desk,mine,shut,send,onDesk,onOpen,onIntro,tab,setTab,onFile}:Props&{tab:'score'|'files';setTab:(tab:'score'|'files')=>void;onFile:(file:Openable,all?:Openable[])=>void}){
 const {state:air}=useAir(),{review}=row,{ai,items}=review,now=stateOf(review),given=aiTotal(row),{busy,act}=useAct();
 const [redo,setRedo]=useState(false),[expanded,setExpanded]=useState<string[]>([]),[lit,setLit]=useState(''),[asking,setAsking]=useState(false),[draft,setDraft]=useState<AskDraft>({}),[note,setNote]=useState(''),[work,setWork]=useState(false),[round,setRound]=useState<{base:State;keys:string[]}|null>(null);
 const reviewed=!!review.reviewed_at,view=!mine||shut||reviewed&&!redo,still=!!busy||work,pos=rows.findIndex(x=>x.id===row.id),hint=hintOf(review);
 useEffect(()=>{if(!lit)return;const timer=setTimeout(()=>setLit(''),2400);return()=>clearTimeout(timer);},[lit]);

 /* 保存：先在本地生效；请 AI 改之前等前面的都存好 */
 const saving=useRef<Promise<unknown>>(Promise.resolve());
 const edit=(changes:Edit)=>{const done=send('PATCH',`/reviews/${row.id}`,changes,other=>other.id===row.id&&other.review?{...other,review:merged(other.review,changes)}:other);saving.current=Promise.all([saving.current,done]);return done;};
 // 拖动时只改页面，停下来再保存
 const [drag,setDrag]=useState<{key:string;value:number}|null>(null),held=useRef<typeof drag>(null),timer=useRef(0),settle=useRef(()=>{});
 settle.current=()=>{window.clearTimeout(timer.current);const last=held.current;held.current=null;if(!last)return;setDrag(null);if(last.value!==now.scores[last.key])void edit({scores:{[last.key]:last.value}});};
 useEffect(()=>()=>settle.current(),[]);
 const slide=(item:ScoreItem,at:number)=>{const value=item.options.reduce((a,b)=>Math.abs(b-at)<Math.abs(a-at)?b:a);if(held.current&&held.current.key!==item.key)settle.current();if(value===scoreAt(item.key))return;held.current={key:item.key,value};setDrag(held.current);window.clearTimeout(timer.current);timer.current=window.setTimeout(()=>settle.current(),350);};
 const scoreAt=(key:string)=>drag?.key===key?drag.value:now.scores[key],total=sum(items.map(item=>scoreAt(item.key)));

 /* 材料：图片放大着连着看，其余在预览窗里打开 */
 const known=new Map(ai.materials.map(m=>[m.attachment_id,m])),extra=added(row),reading=review.check_state==='queued'||review.check_state==='running';
 const files:(Openable&{label:string;by:string;opened:boolean;about:string})[]=[...row.attachments.filter(a=>a.role!=='deck').map(a=>({id:a.id,name:a.filename,image:a.image,src:attachmentUrl(a.id),view:attachmentUrl(a.id)+'/preview',download:attachmentUrl(a.id,true),label:known.get(a.id)?.label??a.filename,opened:known.get(a.id)?.opened??false,by:'',about:''})),
  ...extra.map(a=>({id:a.id,name:a.filename,image:a.image,src:checkFileUrl(row.id,a.id),download:checkFileUrl(row.id,a.id,true),label:a.label,opened:a.opened||reading,by:a.by,about:a.about}))];
 const goto=(source:string)=>{const file=files.find(f=>f.label===source);if(file)onFile(file,files);else{setTab('files');setLit(source);}};
 const {now:usage,saved}=splitUsage(row.usage),steps=review.story?docOf(review.story,'').steps:[],scope=row.reuse_scope?scopeText(row.reuse_scope,air.reuse_scopes[row.reuse_scope]):'',[,...partners]=row.owner_name.split('、');

 /* 让 AI 改 */
 const stopper=useRef<AbortController|null>(null),latest=useRef(now);latest.current=now;useEffect(()=>()=>stopper.current?.abort(),[]);
 // AI 在改的时候按 Esc 只停下 AI
 useEffect(()=>{if(!work)return;const stop=(e:KeyboardEvent)=>{if(e.key!=='Escape')return;e.preventDefault();e.stopPropagation();stopper.current?.abort();};window.addEventListener('keydown',stop,true);return()=>window.removeEventListener('keydown',stop,true);},[work]);
 const marked=(key:string)=>!!round?.keys.includes(key)&&differs(round.base,now,key),count=round?round.keys.filter(marked).length:0;
 const tell=async(text:string)=>{if(still)return false;const stop=new AbortController();stopper.current=stop;settle.current();setWork(true);setNote('');
  try{await saving.current;
   const {missing,...changes}=await airSend<Edit&{missing:string}>('POST',`/reviews/${row.id}/revise`,{targets:[],ask:text},stop.signal);if(stop.signal.aborted)return false;
   const base=latest.current,keys=[...new Set([...Object.keys(changes.scores??{}),...Object.keys(changes.why??{}),...(changes.reason?['reason']:[]),...(changes.verify||changes.verify_note?['verify']:[])])];
   if(keys.length&&!await edit(changes))return false;
   setRound(keys.length?{base,keys}:null);setExpanded(was=>[...new Set([...was,...Object.keys(changes.why??{})])]);setNote(missing||(keys.length?'':'AI 看过了，没有要改的'));return true;}
  catch(error){if(!stop.signal.aborted)setNote(errorText(error));return false;}finally{setWork(false);}};
 const undo=()=>{void edit(backTo(round!.base,round!.keys));setRound(null);setNote('');};
 // 常用说法只从这一项现有的分数和材料里来
 const low=[...items].sort((a,b)=>now.scores[a.key]/topOf(a)-now.scores[b.key]/topOf(b))[0],quick=[...(low&&now.scores[low.key]<topOf(low)?[[`写清「${low.name}」差在哪`,`「${low.name}」现在 ${now.scores[low.key]} 分，满分 ${topOf(low)} 分。把没给满的原因写进依据，分数没有问题就不改。`]]:[]),['理由写具体点','把为什么给这个分写得再具体一点，写明从哪份材料看出来。'],...(ai.materials.some(m=>m.opened)?[['重看一遍材料','把材料重看一遍，和材料对不上的分数、依据改过来。']]:[])];
 const first:State={...now,scores:Object.fromEntries(items.map(item=>[item.key,ai.scores[item.key].value])),why:ai.scores,reason:ai.reason},changed=['reason',...items.map(item=>item.key)].filter(key=>differs(first,now,key));
 const restore=()=>{settle.current();const base=now,keys=changed;void edit(backTo(first,keys));setRound(null);setNote('');toast('恢复成 AI 初审的分数和理由了',{action:{label:'撤销',onClick:()=>void edit(backTo(base,keys))}});};

 /* 要看的几处：有没有人用单独一张，其余每处一张，影响到的分数就放在那张里 */
 const checks=review.checks,waiting=[...new Set(checks.flatMap(check=>check.recipients.filter(to=>to.ok&&!to.replied).map(to=>to.name)))].join('、'),lost=[...new Set(checks.flatMap(check=>check.recipients.filter(to=>!to.ok).map(to=>to.name)))].join('、'),askable=mine&&!shut;
 const gaps:Gap[]=ai.gaps??(ai.verify?[{what:ai.verify,lacks:'',affects:['tier']}]:[]),using=gaps.find(gap=>gap.affects.includes('tier')),rest=gaps.filter(gap=>gap!==using),unsure=now.verify==='todo'&&review.check_result?.verify==='todo';
 const twin=ai.duplicate?desk.items.find(x=>x.code===ai.duplicate):undefined,others=review.records.filter(rec=>rec.id!==desk.me),taken=new Set<string>();
 const keysOf=(gap?:Gap)=>gap?items.filter(item=>gap.affects.includes(item.key)&&!taken.has(item.key)&&taken.add(item.key)):[],usingItems=keysOf(using),cards=rest.map(gap=>({gap,items:keysOf(gap)})),plain=items.filter(item=>!taken.has(item.key));
 const look=Number(!!ai.duplicate)+Number(!!ai.risk)+rest.length+1,view3=viewOf(row,desk.lines,{...review,total,verify:now.verify});
 const saidOf=(gap:Gap)=>review.replies.length?review.check_result?.gaps?.find(x=>x.what===gap.what):undefined;
 const finish=()=>act('done','没有保存',async()=>{settle.current();
  // AI 先选好的，审核完成时才算评审人自己的结果；存的就是页面上看到的
  if(!await send('PATCH',`/reviews/${row.id}`,hint?{done:true,verify:now.verify,verify_note:now.verify_note}:{done:true}))return;
  const to=reviewed?null:[...rows.slice(pos+1),...rows.slice(0,Math.max(0,pos))].find(x=>!x.review.reviewed_at);
  if(checks.length&&!review.replies.length&&now.verify==='todo')toast(`「${row.name}」问出去的还没有人回复`,{tone:'info',duration:6000,action:{label:'回去看看',onClick:()=>onOpen(row.id)}});
  else if(reviewed||!to)toast(reviewed?'改好了':'你都审完了');
  setRedo(false);if(!reviewed)onOpen(to?.id??null);}),last=!rows.some(x=>x.id!==row.id&&!x.review.reviewed_at);
 const dim=(item:ScoreItem)=>{const {key}=item,value=scoreAt(key),max=topOf(item),on=expanded.includes(key),{why,source}=now.why[key],was=ai.scores[key].value;return <div key={key} className={cx('rv-dim',marked(key)&&'is-marked')} data-changed={value!==was||undefined}><button type="button" aria-expanded={on} title={on?'收起依据':'看依据'} onClick={()=>setExpanded(list=>on?list.filter(x=>x!==key):[...list,key])}>{item.name}</button>
   <i><s style={{width:`${max?value/max*100:0}%`}}/><input type="range" min={0} max={max} step="any" value={value} aria-label={item.name} aria-valuetext={`${value} 分，满分 ${max}`} disabled={view||still} onChange={e=>slide(item,Number(e.target.value))}
    onKeyDown={e=>{const at=item.options.indexOf(value),to={ArrowLeft:at-1,ArrowDown:at-1,ArrowRight:at+1,ArrowUp:at+1,Home:0,End:item.options.length-1}[e.key];if(to===undefined)return;e.preventDefault();if(item.options[to]!==undefined)slide(item,item.options[to]);}}/></i><b className="aw-num" title={`满分 ${max}`}>{value!==was&&<del>{was}</del>}{value}</b>
   {on&&<div>{view?<p className="rv-plain">{why||'没有写依据'}</p>:<Words label={`${item.name}的依据`} value={why} onSave={text=>void edit({why:{[key]:{why:text,source}}})}/>}<small>满分 {max}{source&&(source===OWN?`，${OWN}`:<>，从<button type="button" onClick={()=>goto(source)}>{source}</button>看出来</>)}</small></div>}</div>;};
 const related=(list:ScoreItem[])=>list.length>0&&<small>{list[0].name} {scoreAt(list[0].key)} 分</small>,small=(name:string,text:ReactNode)=><div><small>{name}</small><div>{text}</div></div>;
 const images=files.filter(file=>file.image),papers=files.filter(file=>!file.image);
 return <><div className="pane__body aw-body" tabIndex={-1}><div>
  <Picks className="rv-seg" label="看什么" on={tab} options={[{id:'score',label:'评分'},{id:'files',label:'材料'}]} onPick={setTab}/>
  <div className="rv-duo" data-tab={tab}>
  <div className="rv-mat"><h2>{row.name}</h2><small>{[row.owner_name.split('、')[0]+(row.owner_department?` · ${row.owner_department}`:''),partners.length&&`和${partners.join('、')}一起做的`,kindsText(row.kinds),codeText(row.code)].filter(Boolean).join('，')}</small>
   <div className={cx(lit==='提报说明'&&'is-marked')}><div className="aw-turn"><div><small>原来</small><p>{row.problem||'没填'}</p></div><ArrowRight size={18}/><div><small>现在</small><p>{usage||'没填'}</p></div></div>{saved&&<div className="aw-gain"><Figure text={saved}/></div>}</div>
   {images.length>0&&<div className="rv-pics">{images.map(file=><figure key={file.id} className={cx(lit===file.label&&'is-lit')}><button type="button" aria-label={`放大${file.label}`} onClick={()=>onFile(file,images)}><img src={file.src} alt="" loading="lazy"/></button><figcaption title={file.about||undefined}>{file.label}{file.by&&`，${file.by}补的`}{!file.opened&&'，AI 没有打开'}</figcaption></figure>)}</div>}
   {papers.map(file=><button key={file.id} type="button" className={cx('rv-file',lit===file.label&&'is-marked')} title={file.about||undefined} onClick={()=>onFile(file,files)}><LibraryIcon name={fileGlyph(file.name.split('.').pop()??'')} size={20}/><span>{file.name}</span><small>{file.by?`${file.by}补的`:file.opened?'AI 看过':'AI 没有打开'}</small></button>)}
   {!files.length&&<p className="aw-note">没有附件</p>}
   <Fold title="看全部提报内容"><div className="aw-rows">{row.effect&&small('好处',row.effect)}{(scope||row.scope_note)&&small('谁在用',[scope,row.scope_note].filter(Boolean).join('，'))}{ai.signals.length>0&&small('看得出来的',ai.signals.join('，'))}</div>
    {steps.length>0&&<><h4>怎么做</h4><ol className="rv-moves">{steps.map(step=><li key={step.id} data-human={step.human||undefined}>{step.title||step.step}{step.human&&<small>人来做</small>}</li>)}</ol></>}</Fold>
   {review.story&&<button type="button" className="aw-fold" aria-haspopup="dialog" onClick={onIntro}>看获奖介绍<ChevronRight size={16}/></button>}</div>
  <div className="rv-judge"><div className="rv-score"><strong className="aw-num">{total}</strong><div><b>{view3.text}{total!==given&&<small className="aw-note">，AI 给 {given} 分</small>}</b>{view?<p className="rv-plain">{now.reason||'没有写'}</p>:<Words className={cx(marked('reason')&&'is-marked')} label="为什么给这个分" max={2000} value={now.reason} onSave={reason=>void edit({reason})}/>}</div></div>
   <h3>{view?'重点看过的':`要你看的 ${look} 处`}{!view&&changed.length>0&&<button type="button" disabled={still} onClick={restore}>恢复成 AI 初审</button>}</h3>
   {ai.duplicate&&<div className="rv-card"><h4>可能和别人重复</h4><p>和{twin?`「${twin.name}」`:` ${ai.duplicate} `}做的差不多，两项都看过再决定。</p>{twin&&rows.some(x=>x.id===twin.id)&&<div className="aw-picks"><button type="button" disabled={still} onClick={()=>onOpen(twin.id)}>去看那一项</button></div>}</div>}
   {ai.risk&&<div className="rv-card"><h4>留意一下</h4><p>{ai.risk}</p></div>}
   <div className={cx('rv-card',marked('verify')&&'is-marked')}><h4>{now.verify==='used'?'有同事在用，证实了':now.verify==='unused'?'没有人在用':using?.what||'真的有人在用吗'}{related(usingItems)}</h4>
    {(scope||using?.lacks||ai.signals[0])&&<div className="rv-two"><span><small>提报人填的</small>{[scope,row.scope_note].filter(Boolean).join('，')||'没填'}</span><span><small>材料里看到</small>{using?.lacks||ai.signals[0]||'看不出来'}</span></div>}
    {using&&saidOf(using)&&<p>{saidOf(using)!.note||SAID[saidOf(using)!.state]}</p>}
    {review.replies.map(reply=><div key={reply.name+reply.replied_at} className="rv-reply"><b>{reply.name}</b>{[reply.own?'提报人':reply.department,ANSWERS[reply.answer]].filter(Boolean).join('，')}{reply.note&&`。${reply.note}`}{reply.files.map(file=><button key={file.id} type="button" onClick={()=>onFile({id:file.id,name:file.filename,image:file.image,src:checkFileUrl(row.id,file.id),download:checkFileUrl(row.id,file.id,true)})}>{file.filename}{file.place==='none'&&'，和成果无关，没算进材料'}</button>)}</div>)}
    {waiting&&<small>问了{waiting}，等回复</small>}{lost&&<small>{lost}没有收到</small>}{reading&&<small role="status"><i className="rv-run"/> AI 在看回复</small>}
    {(!view||askable)&&<div className="aw-picks" role="group" aria-label="真的有人在用吗">{!view&&([['used','确实在用'],['unused','没人用']] as const).map(([value,name])=><button key={value} type="button" aria-pressed={now.verify===value} disabled={still} onClick={()=>void edit(hint?hint.verify===value?{verify:value,verify_note:now.verify_note}:{verify:value}:{verify:now.verify===value?'todo':value})}>{name}</button>)}{askable&&<button type="button" className="is-ask" aria-haspopup="dialog" disabled={still} onClick={()=>setAsking(true)}>{checks.length?'再问别人':'去问同事'}</button>}</div>}
    {view?now.verify_note&&<p>{now.verify_note}</p>:(now.verify!=='todo'||now.verify_note||unsure||review.replies.length>0)&&<Words empty label="问到了什么" placeholder="问到了什么，可以不写" value={now.verify_note||(unsure?review.check_result?.note??'':'')} onSave={verify_note=>void edit({verify_note})}/>}
    {now.verify==='unused'&&<small>没有人用的，获奖要写破例原因</small>}
    {usingItems.length>0&&<div className="rv-dims">{usingItems.map(dim)}</div>}
    {checks.length>0&&<Fold title="问过谁"><div className="rv-log">{checks.map((check,n)=><div key={n}><small>{shortTime(check.sent_at)} {check.sent_name}问{check.recipients.map(to=>to.name+(to.ok?'':'（没收到）')).join('、')}</small>{check.text}</div>)}</div></Fold>}</div>
   {cards.map(({gap,items:list})=>{const said=saidOf(gap);return <div key={gap.what} className="rv-card"><h4>{gap.what}{said?<small>{SAID[said.state]}</small>:related(list)}</h4>{(said?.note||gap.lacks)&&<p>{said?.note||gap.lacks}</p>}{list.length>0&&<div className="rv-dims">{list.map(dim)}</div>}</div>;})}
   {plain.length>0&&<><h3>{plain.length<items.length?`其余 ${plain.length} 项`:`${plain.length} 项分数`}<em>{plain.length<items.length?'证据都有':'点名称看依据'}</em></h3><div className="rv-dims">{plain.map(dim)}</div></>}
   {(reviewed||!mine||shut)&&review.records.length>0&&(!mine||others.length>0)&&<Fold title={mine?'和别人的分数对比':'每位评审人的分数'} start={!mine}><CompareTable review={review} ai/></Fold>}
   {!view&&<div className="rv-ask">{(count>0||note)&&!work&&<div className="rv-said" role="status">{count>0?<>改了 {count} 处，标黄的就是{note&&`。${note}`}<button type="button" onClick={undo}>撤销</button></>:note}</div>}<div className="aw-picks">{quick.map(([name,text])=><button key={name} type="button" disabled={still} onClick={()=>void tell(text)}>{name}</button>)}</div><Tell placeholder="分数或理由要改，直接说" busy={work} onSay={tell} onStop={()=>stopper.current?.abort()}/></div>}</div></div></div></div>
  <footer className="aw-end"><small>{view?firstLine(reviewed?`${shortTime(review.reviewed_at)} 审完`:who(row)):'改动自动保存'}</small><button type="button" className="aw-b is-prev" disabled={pos<=0||still} onClick={()=>onOpen(rows[pos-1].id)}>上一项</button><button type="button" className="aw-b" disabled={pos<0||pos>=rows.length-1||still} onClick={()=>onOpen(rows[pos+1].id)}>下一项</button>
   {mine&&!shut&&(!view?<button type="button" className="aw-b is-main" disabled={still} onClick={()=>void finish()}>{reviewed?'改好了':last?'审完了':'审完了，下一项'}</button>:<>{extra.length>0&&<button type="button" className="aw-b is-main" disabled={still} onClick={()=>void act('merge','没有并入',async()=>{if(await send('PATCH',`/reviews/${row.id}`,{done:true}))toast(`${extra.length} 份补充材料已并入`);})}>并入补充材料</button>}<button type="button" className="aw-b" onClick={()=>setRedo(true)}>重新改</button></>)}</footer>
  {asking&&<AskPane row={row} draft={draft} onDraft={setDraft} onDesk={onDesk} onClose={()=>setAsking(false)}/>}</>;
}
