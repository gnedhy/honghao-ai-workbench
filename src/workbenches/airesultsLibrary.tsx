// AI成果共享的案例库：卡片或列表、筛选、搜索，点开看一个案例。
import {lazy,Suspense,useEffect,useMemo,useRef,useState,type ComponentType} from 'react';
import {createPortal} from 'react-dom';
import {Blank} from '../components/Blank';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {MoreMenu,PillMenu} from '../components/MoreMenu';
import {PageFind} from '../components/PageFind';
import {Panel} from '../components/Pop';
import {useSheetMode} from '../components/sheet';
import {toast} from '../components/Toaster';
import {LibraryIcon} from '../components/FileIcons';
import {ArrowRight,ChevronRight,Filter,FolderPlain,Info,LayoutGrid,List,Pencil,Search,X,Zap} from '../icons';
import {UserAvatar} from '../components/UserAvatar';
import {Art} from './airesultsArt';
import {CaseCard,Figure,figureText,nowOf,Scene,Who} from './airesultsCase';
import {setRecommended,shortTime,useAir,type Case} from './airesultsData';
import {codeText,cx,Dims,fail,fileOf,FileLines,Fold,kindId,kindList,kindShort,kindsText,oneLine,peopleOf,Picks,Sec,Tag,TIERS,useFiles,type Openable} from './airesultsKit';
import {toPlaybook} from './airesultsPlaybook';
import {ScorePane} from './airesultsScore';
import {sizeText} from '../chat/fileFacts';

const Records=lazy(()=>import('./airesultsCompare').then(module=>({default:module.CaseRecords})));

/** 页面右上角的几个图标；手机上放在内容最上面，左边写有几项。 */
export function Tools({slot,count,children}:{slot?:HTMLElement|null;count?:string;children:React.ReactNode}){
 const phone=useSheetMode();
 if(phone)return <div className="aw-sum aw-ph"><p>{count}</p>{children}</div>;
 return slot?createPortal(<span className="aw-tools">{children}</span>,slot):null;
}
/** 把话交给底部的对话去问。 */
export const ask=(text:string)=>{window.dispatchEvent(new CustomEvent('ask-here',{detail:text}));};

export type LibraryView={list:boolean;kind:string;result:''|'win'|'rec';ppt:boolean;month:string;order:0|1|2};
export const START:LibraryView={list:false,kind:'',result:'',ppt:false,month:'',order:0};
const BATCH=48;
/** 类型的先后：按大家用得多的排。 */
const TYPES=['skill','automation','app','agent','knowledge'];
const mainOf=(c:Case)=>kindId(c.mainKind);
const monthText=(period:string)=>`${Number(period.slice(5))} 月`;

/** 一种类型一张卡：左边是这类的图，中间是最值得看的一项，右边再列三项；鼠标移到哪项，中间就换成哪项。 */
function TypeCard({kind,rows,onOpen,onKind}:{kind:string;rows:Case[];onOpen:(c:Case)=>void;onKind:()=>void}){
 const [at,setAt]=useState(0),timer=useRef(0),shown=rows.slice(0,4);
 const turn=(next:number,wait:number)=>{clearTimeout(timer.current);timer.current=window.setTimeout(()=>setAt(next),wait);};
 useEffect(()=>()=>clearTimeout(timer.current),[]);
 const mouse=(event:{pointerType:string})=>event.pointerType==='mouse'&&window.matchMedia('(min-width: 768px)').matches;
 return <section className="aw-box aw-type" onPointerLeave={event=>{if(mouse(event))turn(0,140);}}>
  <button type="button" className="aw-scene" aria-label={`看全部${kindShort(kind)}`} onClick={onKind}><Art kind={kind}/><b>{kindShort(kind)}</b><small className="aw-num">{rows.length} 项</small></button>
  <div className="aw-leads">{shown.map((c,i)=><button key={c.id} type="button" className={cx('aw-lead',i===Math.min(at,shown.length-1)&&'on')} tabIndex={i?-1:undefined} aria-hidden={i>0||undefined} onClick={()=>onOpen(c)}><b><span>{c.name}</span><Tag tier={c.tier} rec={c.rec}/></b><p>{nowOf(c)}</p><Figure text={figureText(c)} note={c.playbook?.cover?.note}/><Who c={c}/></button>)}</div>
  <div className="aw-also">{shown.slice(1).map((c,i)=><button key={c.id} type="button" className={at===i+1?'on':undefined} onPointerEnter={event=>{if(mouse(event))turn(i+1,60);}} onFocus={event=>{if(event.target.matches(':focus-visible'))turn(i+1,0);}} onBlur={()=>turn(0,140)} onClick={()=>onOpen(c)}><span>{c.name}</span><small>{[c.owner,c.dept].filter(Boolean).join(' · ')}</small><Tag tier={c.tier} rec={c.rec}/></button>)}
   <button type="button" className="aw-all" onClick={onKind}>全部 {rows.length} 项<ChevronRight size={16}/></button></div>
 </section>;
}

export function Library({reviewer,slot,view,onView,onOpen}:{reviewer:boolean;slot?:HTMLElement|null;view:LibraryView;onView:(view:LibraryView)=>void;onOpen:(c:Case)=>void}){
 const air=useAir(),[find,setFind]=useState(''),[panel,setPanel]=useState<'filter'|'score'|null>(null),[limit,setLimit]=useState(BATCH),end=useRef<HTMLDivElement>(null);
 const q=find.trim().toLowerCase(),set=(next:Partial<LibraryView>)=>onView({...view,...next});
 const rows=useMemo(()=>air.cases.filter(c=>(!view.month||c.period===view.month)&&(!view.kind||c.kinds.some(kind=>kindId(kind)===view.kind))&&(!view.result||(view.result==='win'?!!c.tier:c.rec))&&(!view.ppt||c.decks.length>0)
   &&(!q||[c.name,c.owner,c.dept,c.before,c.after,c.why,...c.kinds,c.forms].join('\n').toLowerCase().includes(q)))
  .sort((a,b)=>view.order===1?(b.score??0)-(a.score??0):view.order===2?a.name.localeCompare(b.name,'zh'):b.period.localeCompare(a.period)||Number(b.rec)-Number(a.rec)||(a.tier??9)-(b.tier??9)||a.rank-b.rank),[air.cases,view,q]);
 useEffect(()=>{setLimit(BATCH);},[view,q]);
 const longer=rows.length>limit,kinds=TYPES.filter(id=>kindList().includes(id));
 useEffect(()=>{const node=end.current;if(!node)return;const watch=new IntersectionObserver(([row])=>{if(row.isIntersecting)setLimit(n=>n+BATCH);},{rootMargin:'400px'});watch.observe(node);return()=>watch.disconnect();},[longer]);
 const month=air.casePeriods.find(p=>p.id===view.month);
 const chips:[string,string,Partial<LibraryView>][]=[...(view.result?[['result',view.result==='win'?'获奖':'推荐',{result:''}] as [string,string,Partial<LibraryView>]]:[]),...(month?[['month',monthText(month.id),{month:''}] as [string,string,Partial<LibraryView>]]:[]),...(view.order?[['order',view.order===1?'分数高在前':'按名称',{order:0}] as [string,string,Partial<LibraryView>]]:[])];
 const all=()=>{setFind('');onView({...START,list:view.list});};
 const won=rows.filter(c=>c.tier),tally=view.result==='win'?TIERS.flatMap((name,i)=>{const n=won.filter(c=>c.tier===i+1).length;return n?[`${name} ${n} 项`]:[];}).join('、'):'';
 const shown=rows.slice(0,limit),types=!q&&!view.kind&&!view.ppt&&!view.order&&!view.list;
 const cards=(list:Case[])=><div className="aw-minis">{list.map(c=><CaseCard key={c.id} c={c} onOpen={onOpen}/>)}</div>;
 const tab=(on:boolean,text:string,n:number,pick:()=>void)=><button key={text} type="button" aria-pressed={on} onClick={pick}>{text}<em className="aw-num">{n}</em></button>;
 return <div className="aw aw-lib">
  <Tools slot={slot} count={`${rows.length} 项`}>
   <button type="button" className={cx('aw-tool',chips.length>0&&'on')} data-n={chips.length} aria-label="筛选" title="筛选" aria-haspopup="dialog" onClick={()=>setPanel('filter')}><Filter size={20}/></button>
   <button type="button" className="aw-tool" aria-label={view.list?'换成卡片':'换成列表'} title={view.list?'换成卡片':'换成列表'} onClick={()=>set({list:!view.list})}>{view.list?<LayoutGrid size={20}/>:<List size={20}/>}</button>
   <button type="button" className="aw-tool" aria-label="怎么打分" title="怎么打分" aria-haspopup="dialog" onClick={()=>setPanel('score')}><Info size={20}/></button>
  </Tools>
  {air.cases.length>0&&<div className="aw-tabs" role="group" aria-label="按类型看">{tab(!view.kind&&!view.ppt,'全部',air.cases.length,()=>set({kind:'',ppt:false}))}
   {kinds.map(id=>[id,air.cases.filter(c=>c.kinds.some(kind=>kindId(kind)===id)).length] as const).filter(([,n])=>n>0).map(([id,n])=>tab(view.kind===id,kindShort(id),n,()=>set({kind:view.kind===id?'':id,ppt:false})))}
   <i/>{tab(view.ppt,'有分享 PPT',air.cases.filter(c=>c.decks.length>0).length,()=>set({ppt:!view.ppt,kind:''}))}</div>}
  {(chips.length>0||q)&&<div className="aw-f">{chips.map(([key,text,off])=><button key={key} type="button" aria-label={`去掉${text}`} onClick={()=>set(off)}>{text}<X size={14}/></button>)}{chips.length>0&&<button type="button" className="n" onClick={()=>set({result:'',month:'',order:0})}>清空</button>}<span>{rows.length} 项{tally&&`，${tally}`}</span></div>}
  {!rows.length?<div className="aw-box aw-none">{!air.cases.length?<Blank whole icon={<FolderPlain size={24}/>} title="案例库还没有成果">每期结果公布后会放进来</Blank>
    :<Blank icon={<Search size={24}/>} title={view.result==='rec'&&!q&&chips.length===1?'还没有推荐的成果':'没有符合的案例'} action={<button type="button" onClick={all}>看全部</button>}>{chips.length?'去掉几个条件看看':'换个词试试'}</Blank>}</div>
  :types?TYPES.map(id=>[id,rows.filter(c=>mainOf(c)===id)] as const).filter(([,list])=>list.length>0).map(([id,list])=><TypeCard key={id} kind={id} rows={list} onOpen={onOpen} onKind={()=>set({kind:id})}/>)
  :<>{view.kind&&!q&&<Scene kind={view.kind} className="is-title"><b>{kindShort(view.kind)}</b><small className="aw-num">{rows.length} 项</small></Scene>}
   {view.list?<div className="aw-box aw-lines">{shown.map(c=><button key={c.id} type="button" onClick={()=>onOpen(c)}><span><b>{c.name}</b><small>{[c.owner,c.dept].filter(Boolean).join(' · ')}，{kindShort(c.mainKind)}</small></span>{reviewer&&c.score!=null&&<em className="aw-num">{c.score} 分</em>}<Tag tier={c.tier} rec={c.rec}/><em className="aw-num is-month">{monthText(c.period)}</em></button>)}</div>
   :view.kind&&!q&&!view.order?[...new Set(shown.map(c=>c.period))].map(period=><section key={period}><h3 className="aw-head">{monthText(period)}<em>{rows.filter(c=>c.period===period).length} 项</em></h3>{cards(shown.filter(c=>c.period===period))}</section>)
   :cards(shown)}</>}
  {longer&&!types&&<div ref={end}/>}
  {panel==='score'&&<ScorePane onClose={()=>setPanel(null)}/>}
  {panel==='filter'&&<Panel bare title="筛选" width={340} className="aw-pop" onClose={()=>setPanel(null)}>
   <b>哪一期</b><Picks label="哪一期" on={view.month} onPick={month=>set({month:month===view.month?'':month})} options={[{id:'',label:'全部'},...air.casePeriods.map(p=>({id:p.id,label:p.year===air.casePeriods[0].year?monthText(p.id):`${p.year} 年 ${monthText(p.id)}`}))]}/>
   <b>结果</b><Picks<string> label="结果" on={view.result} onPick={id=>set({result:id===view.result?'':id as 'win'|'rec'})} options={[{id:'win',label:'获奖'},{id:'rec',label:'推荐'}]}/>
   <b>顺序</b><Picks label="顺序" on={String(view.order)} onPick={id=>set({order:Number(id) as 0|1|2})} options={[{id:'0',label:'最新在前'},...(reviewer?[{id:'1',label:'分数高在前'}]:[]),{id:'2',label:'按名称'}]}/></Panel>}
  <PageFind placeholder="搜成果、提报人、做法" value={find} onChange={setFind}/>
 </div>;
}

/* 一个案例：先看差别，再看怎么做、我能不能照着用 */
const usageSteps=(text:string)=>text.replace(/([，,])\s*\n/g,'$1').split(/\n|；|;|。(?=.)/).map(row=>row.trim().replace(/^\d+\s*[.、．]\s*/,'').replace(/[。；;，,]$/,'')).filter(row=>row&&!/^使用[:：]?$/.test(row));
export type CaseEditor=ComponentType<{c:Case;onClose:()=>void}>;
export function CasePane({c,reviewer,onClose,loadEditor}:{c:Case;reviewer:boolean;onClose:()=>void;loadEditor?:()=>Promise<CaseEditor>}){
 const air=useAir(),[scene,setScene]=useState(''),[Editor,setEditor]=useState<CaseEditor|null>(null),[files,open]=useFiles();
 useEffect(()=>{setScene('');},[c.id]);
 if(Editor)return <Editor c={c} onClose={()=>setEditor(null)}/>;
 const book=toPlaybook(c.playbook),flow=c.playbook?.cover?.flow??[],to=book?.scenes.find(row=>row.name===scene)??book?.scenes[0],published=air.casePeriods.find(p=>p.id===c.period)?.stage==='published';
 const steps=book?book.nodes.map(node=>({text:node.title,more:[node.tag,node.human&&'人来做'].filter(Boolean).join('，'),human:node.human})):flow.map(text=>({text:oneLine(text),more:'',human:false}));
 const dims=c.rubric.flatMap(row=>{const m=row.match(/^(.*) (\d+(?:\.\d+)?)\/(\d+)$/);return m?[{name:m[1],score:Number(m[2]),full:Number(m[3])}]:[];}),usage=usageSteps(c.usage);
 const papers:Openable[]=[...c.files.map(file=>fileOf(file)),...c.pics.map(pic=>({id:pic.src,name:`${pic.label}.png`,image:true,src:pic.src}))];
 const more=[...(published?[{value:'edit',label:'改介绍',icon:<Pencil size={20}/>}]:[]),{value:'rec',label:c.rec?'取消推荐':'推荐给大家',icon:<Zap size={20}/>}];
 const recommend=async()=>{try{await setRecommended(c.id,!c.rec);toast(c.rec?'不推荐了':'已推荐，案例库里会标出来');}catch(error){fail('推荐没有保存',error);}};
 return <><DialogPane label={c.name} className="aw-d aw-case" onClose={onClose} header={close=><><b title={c.name}>{c.name}</b><Tag tier={c.tier}/>{c.rec&&<Tag tier={null} rec/>}<span className="pane__gap"/>
   {reviewer&&<MoreMenu label="更多操作" options={more} onSelect={value=>{if(value==='rec')void recommend();else void loadEditor?.().then(next=>setEditor(()=>next),error=>fail('没有打开',error));}}/>}<PaneClose onClick={close}/></>}>
  {close=><div className="pane__body aw-body" tabIndex={-1} key={c.id}><div>
   <Scene kind={kindId(c.mainKind)} className="is-hero"><small>{[kindsText(c.kinds),c.declared].filter(Boolean).join('，')}</small><Figure text={figureText(c)} note={c.playbook?.cover?.note}/></Scene>
   <div className="aw-change"><div><small>原来</small><p>{c.before}</p></div><ArrowRight size={18}/><div><small>现在</small><p>{c.after}</p></div>{c.why&&<div className="is-wide"><small>成效</small><p>{c.why}</p></div>}</div>
   <div className="aw-by"><UserAvatar className="aw-face" user={{id:c.id,display_name:peopleOf(c.owner)[0]??c.owner,avatar_id:c.ownerAvatar}}/><span>{[c.owner,c.dept].filter(Boolean).join(' · ')}<small>{monthText(c.period)}期</small></span></div>
   {c.decks.map(deck=><button key={deck.id} type="button" className="aw-deck" onClick={()=>open({id:deck.id,name:deck.filename,size:deck.size,src:deck.src,view:`${deck.src}/preview?reader=pages`,download:`${deck.src}?download=true`})}><LibraryIcon name="pptx" size={24}/><span>分享 PPT<small>{deck.filename}，{sizeText(deck.size)}，点开翻看</small></span><ChevronRight size={16}/></button>)}
   {steps.length>0&&<Sec title="怎么做">{book?.summary&&<p className="aw-lead-in">{book.summary}</p>}<ol className="aw-do">{steps.map((step,i)=><li key={i} className={step.human?'h':undefined}><span>{step.text}{step.more&&<small>{step.more}</small>}</span></li>)}</ol></Sec>}
   {book&&(to||book.pattern||book.watch)&&<Sec title={to?<>换到<PillMenu label="换到哪里" text={to.name} value={to.name} options={book.scenes.map(row=>({value:row.name,label:row.name}))} onSelect={setScene}/>怎么用</>:'怎么借鉴'}>
    {book.pattern&&<p className="aw-lead-in">{book.pattern}</p>}
    {to&&<div className="aw-moves">{book.nodes.map((node,i)=><p key={i} data-same={!to.cells[i]||undefined}><small>{node.cur&&node.cur!==node.title?`${node.step}：${node.cur}`:node.title}</small>{to.cells[i]||'不变'}</p>)}</div>}
    {book.watch&&<p className="aw-note">{book.watch}</p>}</Sec>}
   <div className="aw-folds"><Fold title="提报时写的内容">{c.origin&&<p className="aw-pre">{c.origin.trim()}</p>}{usage.length>1?<ol className="aw-do">{usage.map((row,i)=><li key={i}><span>{row}</span></li>)}</ol>:c.usage&&<p className="aw-pre">{c.usage}</p>}{papers.length?<FileLines files={papers} onOpen={open}/>:<p className="aw-note">没有截图</p>}</Fold></div>
   {reviewer&&<div className="aw-folds"><Fold title="评审信息，只有评审人能看">{dims.length>0&&<Dims rows={dims}/>}<p>{c.score!=null&&`总分 ${c.score}，第 ${c.rank} 名，`}{c.tier?TIERS[c.tier-1]:c.group||'没获奖'}。{c.decision}</p>
     {c.ask&&<p>核实过：{c.ask}</p>}{c.compare&&<p>{c.compare}</p>}{c.edited&&<p>介绍是{c.edited.by||'已停用的账号'} {shortTime(c.edited.at)} 改过的。</p>}<p className="aw-note">{codeText(c.code)}</p>
     <Suspense fallback={null}><Records id={c.id}/></Suspense></Fold></div>}
   <div className="aw-btns aw-acts"><button type="button" onClick={()=>{close();ask(`「${c.name}」是怎么做的？`);}}>问问怎么做的</button><button type="button" className="is-main" onClick={()=>{close();ask(`照「${c.name}」的做法，帮我做一个。先问清我要用在哪里、手上有什么资料，再开始。`);}}>照着做一个</button></div>
  </div></div>}</DialogPane>{files}</>;
}
