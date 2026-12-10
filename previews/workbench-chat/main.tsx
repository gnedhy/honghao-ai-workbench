import {lazy,Suspense,useEffect,useRef,useState} from 'react';
import {BrandMark} from "../../src/components/BrandMark";
import {createRoot} from 'react-dom/client';
import {ArrowLeft,ArrowUpRight,BookOpen,Database,Files,FolderKanban,LayoutDashboard,MessageCircle,Minus,PanelsTopLeft,SquarePen,X} from 'lucide-react';
import {TopBar} from '../../src/components/TopBar';
import {Composer} from '../../src/components/Composer';
import {SegmentedControl} from '../../src/components/SegmentedControl';
import {useExitTransition} from '../../src/components/Interaction';
import '../../src/styles.css';
import '../../src/chat/WorkbenchChat.css';
import './preview.css';

const MessageBody=lazy(()=>import('../../src/chat/MessageBody'));

// Design-only fixtures. No requests, model execution, storage writes or business mutations.
const materials=[['A','30.00','9.00','2026-09-08'],['B','—','8.00','—'],['CF007B','5.00','4.00','2026-09-11'],['CF020C','—','—','—'],['CF020D','9.10','8.90','2026-09-11'],['CF026','12.70','11.50','2026-09-11']];
type Message={question:string;answer:string;context:string};
function demoAnswer(question:string){
 if(/CF007B|库存|差/.test(question))return '示例台账中，CF007B 的行情价为 5.00 元/kg，库存价为 4.00 元/kg，相差 1.00 元/kg。价格日期为 2026-09-11。\n\n两个价格分别反映行情口径与库存口径；库存数量未记录，不能据此计算库存金额差异。';
 if(/缺|未定价/.test(question))return '这份示例清单中，B 未记录行情价，CF020C 的行情价和库存价均未记录。缺失不等于价格为零，正式查询时应以授权台账的当前记录为准。';
 return '这是界面演示，本轮没有调用模型或读取实时数据。正式接入后，这个位置将展示基于当前工作台及你有权访问的数据生成的回答。你可以继续输入，体验续聊、收起和打开完整会话。';
}
function Assistant({context,messages,draft,onDraft,onSend,onClose,full,onFull,mode,onModeChange}:{mode:'聊天'|'工作';onModeChange:(mode:'聊天'|'工作')=>void;context:string;messages:Message[];draft:string;onDraft:(v:string)=>void;onSend:(v:string)=>void;onClose:()=>void;full:boolean;onFull:()=>void}){
 const {closing,close}=useExitTransition(onClose);const root=useRef<HTMLElement>(null);const feed=useRef<HTMLDivElement>(null);
 useEffect(()=>{root.current?.querySelector('textarea')?.focus({preventScroll:true});},[full,messages.length===0]);
 useEffect(()=>{if(feed.current)feed.current.scrollTop=feed.current.scrollHeight;},[messages,full]);
 const suggestions=<div className="assistant-suggestions">{['CF007B 的行情价是多少？','行情价和库存价相差多少？','哪些原料还没有行情价？'].map(q=><button type="button" key={q} onClick={()=>onSend(q)}>{q}<ArrowUpRight size={14}/></button>)}</div>;
 if(full){
  const source=<span className="composer__project" title={`${context} · 演示上下文`}><PanelsTopLeft size={14}/>{context}</span>;
  const composer=<div className="conversation-composer"><Composer projects={[]} projectSaving={false} compact={mode==='聊天'} empty={!messages.length} mode={mode} value={draft} onChange={onDraft} onSubmit={()=>onSend(draft)} contextInfo={mode==='工作'?source:undefined}/>{mode==='聊天'&&<div className="conversation-composer__context">{source}</div>}</div>;
  return <section ref={root} className="conversation-screen preview-full-chat" role="region" aria-label="工作台问答" onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();onClose();}}}>
   {!messages.length?<section className="new-conversation-empty new-conversation-empty--chat"><div className="new-conversation-empty__content assistant-welcome"><h1>看数据时，随时问一句</h1><p>围绕当前页面提问，也可以继续追问。</p>{suggestions}</div><div className="new-conversation-empty__input">{composer}</div></section>:<section className="work-thread"><div className="work-thread__messages" ref={feed} tabIndex={0} aria-label="对话内容">{messages.map((m,i)=><div key={i}><div className="conversation-entry conversation-entry--user"><div className="chat-turn chat-turn--user"><p>{m.question}</p></div></div><div className="conversation-entry conversation-entry--assistant"><div className="chat-turn chat-turn--assistant"><Suspense fallback={<p>{m.answer}</p>}><MessageBody content={m.answer}/></Suspense></div></div></div>)}</div>{composer}</section>}
  </section>;
 }
 return <section ref={root} className={`workbench-assistant${closing?' is-closing':''}`} role="region" aria-label="工作台问答" onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();close();}}}>
  <header className="assistant-header"><div><MessageCircle size={18}/><strong>问 AI</strong><span className="demo-tag">交互预览</span></div><div>
   <button type="button" className="icon-button" aria-label="打开完整会话" title="打开完整会话" onClick={onFull}><ArrowUpRight size={18}/></button>
   <button type="button" className="icon-button" aria-label="收起问答" title="收起，保留对话" onClick={close}><Minus size={18}/></button>
  </div></header>
  <div className="assistant-context"><PanelsTopLeft size={14}/><span>{context}</span><div className="assistant-mode" title={messages.length?'本次会话模式已固定':'聊天查询与追问；工作分析与生成成果'}><SegmentedControl value={mode} options={['聊天','工作'] as const} onChange={onModeChange} disabled={Boolean(messages.length)} label="会话模式"/></div></div>
  <div className="assistant-feed" ref={feed} aria-live="polite">
   {!messages.length?<div className="assistant-welcome"><h2>看数据时，随时问一句</h2><p>围绕当前页面提问，也可以继续追问。</p>{suggestions}</div>:messages.map((m,i)=><div className="assistant-turn" key={i}><p className="assistant-question">{m.question}</p><div className="assistant-answer"><small>{m.context} · 演示回答</small><p>{m.answer}</p></div></div>)}
  </div>
  <footer className="assistant-footer"><Composer projects={[]} projectSaving={false} mode={mode} empty={!messages.length} value={draft} onChange={onDraft} onSubmit={()=>onSend(draft)}/><small>演示数据 · 不调用模型、不修改业务数据</small></footer>
 </section>;
}
function Preview(){
 const [page,setPage]=useState('采购看板');const [selected,setSelected]=useState('');const [nav,setNav]=useState(false);
 const [mode,setMode]=useState<'聊天'|'工作'>('聊天');
 const [open,setOpen]=useState(false);const [full,setFull]=useState(false);const [draft,setDraft]=useState('');const [messages,setMessages]=useState<Message[]>([]);
 const launcher=useRef<HTMLButtonElement>(null);const main=useRef<HTMLElement>(null);const scroll=useRef(0);
 const context=`采购工作台 · ${page}${selected?' · '+selected:''}`;
 const openPanel=()=>{setNav(false);setOpen(true);};
 const closePanel=()=>{setFull(false);setOpen(false);requestAnimationFrame(()=>{if(main.current)main.current.scrollTop=scroll.current;launcher.current?.focus({preventScroll:true});});};
 const send=(value:string)=>{const question=value.trim();if(!question)return;setMessages(rows=>[...rows,{question,context,answer:demoAnswer(question)}]);setDraft('');};
 const changePage=(value:string)=>{setPage(value);setSelected('');setNav(false);};
 const changeMode=(value:'聊天'|'工作')=>{if(!messages.length)setMode(value);};
 const toggleFull=()=>{if(!full&&main.current)scroll.current=main.current.scrollTop;setFull(!full);};
 // Keep the mobile panel inside the visible area when the software keyboard opens.
 useEffect(()=>{const viewport=window.visualViewport;if(!viewport)return;const update=()=>{document.documentElement.style.setProperty('--visible-height',`${viewport.height}px`);document.documentElement.style.setProperty('--keyboard-offset',`${Math.max(0,window.innerHeight-viewport.height-viewport.offsetTop)}px`);};update();viewport.addEventListener('resize',update);return()=>viewport.removeEventListener('resize',update);},[]);
 return <div className="app-shell workbench-chat-preview">
  {nav&&<button className="sidebar-backdrop" aria-label="关闭导航" onClick={()=>setNav(false)}/>}
  <aside className={`sidebar${nav?' is-mobile-open':''}`}><div className="sidebar__brand"><div className="brand-button"><BrandMark/><span className="brand-button__label">AI小组</span><span className="environment-badge">预览</span></div><button className="icon-button sidebar__close" aria-label="关闭导航" onClick={()=>setNav(false)}><X size={18}/></button></div>
   <nav className="primary-nav" aria-label="主要导航">{[{name:'新聊天',icon:SquarePen},{name:'技能',icon:BookOpen},{name:'工作台',icon:PanelsTopLeft},{name:'资料空间',icon:Files},{name:'任务面板',icon:FolderKanban}].map(({name,icon:Icon})=><button key={name} type="button" className={`nav-row${name===(full?'新聊天':'工作台')?' is-active':''}`} disabled={!['新聊天','工作台'].includes(name)} title={!['新聊天','工作台'].includes(name)?'本预览仅展示工作台问答':undefined} onClick={()=>{setNav(false);setFull(name==='新聊天');setOpen(name==='新聊天');}}><Icon size={18}/><span>{name}</span></button>)}</nav>
   <div className="sidebar__scroll">{!full?<section className="sidebar-group"><header><h2>采购工作台</h2></header>{[{name:'采购看板',icon:LayoutDashboard},{name:'原料价格',icon:Database}].map(({name,icon:Icon})=><button type="button" key={name} className={`workbench-page-row${page===name?' is-active':''}`} onClick={()=>changePage(name)}><Icon size={16}/>{name}</button>)}</section>:<><section className="sidebar-group"><header><h2>项目</h2></header><p className="sidebar-empty">暂无项目</p></section><section className="sidebar-group"><header><h2>最近</h2></header><button className="conversation-row is-active" onClick={()=>setOpen(true)}>采购工作台问答 · 演示</button></section></> }</div>
   <div className="preview-account"><span className="avatar">H</span><div><strong>工作台问答预览</strong><small>仅演示交互与布局</small></div><a href="/" title="返回当前系统"><ArrowLeft size={18}/></a></div>
  </aside>
  <div className="preview-workspace"><TopBar leading={full?<button type="button" className="icon-button" aria-label="返回工作台浮窗" title="返回工作台，保留对话" onClick={toggleFull}><ArrowLeft size={18}/></button>:undefined} title={full?'采购工作台问答':'采购工作台'} subtitle={full?'完整会话 · 演示':page} tabs={full?<SegmentedControl value={mode} options={['聊天','工作'] as const} onChange={changeMode} disabled={Boolean(messages.length)} label="会话模式"/>:null} moduleMode="active" environment={null} contextOpen={false} contextEnabled={false} onOpenNavigation={()=>setNav(true)} onToggleContext={()=>{}} action={<span className="demo-tag">设计预览</span>}/>
   <main className="preview-business" ref={main} hidden={full}>
    <header className="preview-heading"><h1>原料价格管理</h1><p>归集采购价格，确认异常波动后启用可追溯的原料成本基线。</p></header>
    {page==='采购看板'?<><div className="preview-reminder"><div><strong>及时更新采购价格</strong><p>收到最新报价后，核对价格台账中的原料记录。</p></div><button className="primary-button" onClick={()=>changePage('原料价格')}>查看原料价格 <ArrowUpRight size={16}/></button></div>
     <dl className="preview-metrics"><div><dt>示例原料</dt><dd>6<small>当前预览清单</small></dd></div><div><dt>未记录行情价</dt><dd>2<small>需要进一步核对</small></dd></div><div><dt>价格日期</dt><dd>09.11<small>2026 年示例数据</small></dd></div></dl>
     <section className="preview-trend"><div><h2>原料价格趋势</h2><span>A · 示例记录</span></div><svg viewBox="0 0 880 190" role="img" aria-label="示例原料 A，9月8日至11日价格保持30元每千克"><g className="trend-grid"><path d="M55 25H840M55 85H840M55 145H840"/></g><g className="trend-axis"><text x="10" y="29">32.00</text><text x="10" y="89">30.00</text><text x="10" y="149">28.00</text><text x="55" y="180">09/08</text><text x="805" y="180">09/11</text></g><path d="M55 85H840" className="trend-series" strokeWidth="2"/><circle cx="55" cy="85" r="3" className="trend-series"/><circle cx="840" cy="85" r="3" className="trend-series"/></svg></section>
    </>:null}
    <section className="preview-ledger"><div className="preview-ledger-title"><h2>价格台账</h2><span>6 条示例记录 · 点击原料可体验上下文切换</span></div><div className="preview-table-wrap"><table><thead><tr><th>原料编号</th><th>单位</th><th>行情价格</th><th>库存价格</th><th>价格日期</th></tr></thead><tbody>{materials.map(([code,market,stock,date])=><tr key={code} className={selected===code?'selected-material':''}><td><button onClick={()=>{setSelected(code);setPage('原料价格');}}>{code}</button></td><td>kg</td><td>{market==='—'?market:'¥'+market}</td><td>{stock==='—'?stock:'¥'+stock}</td><td>{date}</td></tr>)}</tbody></table></div></section>
    {selected&&<p className="preview-selection" role="status">已选择 {selected}，问答将显示该原料的上下文。<button onClick={()=>setSelected('')}>清除选择</button></p>}
   </main>
   {!open&&<button ref={launcher} className="workbench-chat-launcher" aria-expanded={false} onClick={openPanel}><span className="workbench-ai-orb" aria-hidden="true"/><span>问 AI</span></button>}
   {open&&<Assistant mode={mode} onModeChange={changeMode} context={context} messages={messages} draft={draft} onDraft={setDraft} onSend={send} onClose={closePanel} full={full} onFull={toggleFull}/>}
  </div>
 </div>;
}
createRoot(document.getElementById('root')!).render(<Preview/>);
