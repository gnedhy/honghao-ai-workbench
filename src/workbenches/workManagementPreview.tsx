import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {CalendarDays, Columns3, Plus, ChevronLeft, ChevronRight, Search, ClipboardList} from 'lucide-react';
import {Drawer} from '../components/Drawer';
import '../styles.css';
import './workManagement.css';

const stages = ['待执行','进行中','待验收','已完成'] as const;
type Stage = typeof stages[number];
type Sub = {title:string; done:boolean; due:string};
type Work = {id:string; title:string; stage:Stage; owner:string; due:string; priority:string; tags:string; note:string; subs:Sub[]};
const key = 'ai-work-management-preview-v1';
function day(d:Date) { return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'); }
function blank(due=''):Work {return {id:crypto.randomUUID(),title:'',stage:'待执行',owner:'',due,priority:'中',tags:'',note:'',subs:[]};}
function load():Work[] {try {const data=JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(data)?data:[];} catch {return [];}}
function App() {
 const [rows,setRows]=useState<Work[]>(load);
 const [view,setView]=useState<'看板'|'日历'>('看板');
 const [month,setMonth]=useState(()=>new Date(new Date().getFullYear(),new Date().getMonth(),1));
 const [query,setQuery]=useState('');
 const [stage,setStage]=useState('全部状态');
 const [edit,setEdit]=useState<Work|null>(null);
 const [error,setError]=useState('');
 const [confirmDelete,setConfirmDelete]=useState(false);
 function persist(next:Work[]) {try {localStorage.setItem(key,JSON.stringify(next));setRows(next);setError('');return true;} catch {setError('本地保存失败，请检查浏览器存储空间。');return false;}}
 function open(w:Work) {setEdit(structuredClone(w));setConfirmDelete(false);setError('');}
 function change<K extends keyof Work>(field:K,value:Work[K]) {setEdit(w=>w?{...w,[field]:value}:w);}
 function save() {if(!edit)return; if(!edit.title.trim()){setError('请填写工作名称。');return;} if(edit.subs.some(s=>!s.title.trim() || (s.due && edit.due && s.due>edit.due))){setError('子任务名称不能为空，截止日期不得晚于主任务。');return;} const item={...edit,title:edit.title.trim()};if(persist([...rows.filter(r=>r.id!==item.id),item]))setEdit(null);}
 const filtered=rows.filter(r=>(stage==='全部状态'||r.stage===stage)&&[r.title,r.owner,r.tags].join(' ').toLowerCase().includes(query.toLowerCase()));
 const first=new Date(month.getFullYear(),month.getMonth(),1);
 const start=new Date(first);start.setDate(1-first.getDay());
 const dates=Array.from({length:42},(_,i)=>{const d=new Date(start);d.setDate(start.getDate()+i);return d;});
 function move(id:string,s:Stage){persist(rows.map(r=>r.id===id?{...r,stage:s}:r));}
 return <main className="wm">
 <header className="wm-head"><div><p>AI小组 · 隔离预览</p><h1>工作管理</h1></div><button className="primary-button" onClick={()=>open(blank())}><Plus size={16} strokeWidth={1.75}/> 新建工作</button></header>
 <p className="wm-notice">预览数据保存在当前浏览器，仅供本机验证。</p>
 <div className="wm-tools"><div className="wm-switch">{(['看板','日历'] as const).map(v=><button key={v} className={view===v?'active':''} onClick={()=>setView(v)}>{v==='看板'?<Columns3 size={16} strokeWidth={1.75}/>:<CalendarDays size={16} strokeWidth={1.75}/>} {v}</button>)}</div>
 <label className="wm-search"><Search size={16} strokeWidth={1.75}/><input placeholder="搜索名称、负责人、标签" value={query} onChange={e=>setQuery(e.target.value)}/></label>
 <select aria-label="状态筛选" value={stage} onChange={e=>setStage(e.target.value)}>{['全部状态',...stages].map(s=><option key={s}>{s}</option>)}</select></div>
 {view==='看板'?<div className="wm-board">{stages.map(s=><section key={s} className="wm-column" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();move(e.dataTransfer.getData('text/plain'),s);}}>
 <header><strong>{s}</strong><span>{filtered.filter(r=>r.stage===s).length}</span><button aria-label={'新建'+s} onClick={()=>open({...blank(),stage:s})}><Plus size={16} strokeWidth={1.75}/></button></header>
 {filtered.filter(r=>r.stage===s).map(r=><button key={r.id} className="wm-card" draggable onDragStart={e=>e.dataTransfer.setData('text/plain',r.id)} onClick={()=>open(r)}><strong>{r.title}</strong><small>{r.owner||'未分配'} · {r.priority}优先级</small><small>{r.due||'无截止日期'} {r.subs.length>0&&' · '+r.subs.filter(s=>s.done).length+'/'+r.subs.length}</small>{r.tags&&<small>{r.tags}</small>}</button>)}
 </section>)}</div>:<><div className="wm-month"><button aria-label="上月" onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()-1,1))}><ChevronLeft size={18} strokeWidth={1.75}/></button><strong>{month.getFullYear()} 年 {month.getMonth()+1} 月</strong><button aria-label="下月" onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()+1,1))}><ChevronRight size={18} strokeWidth={1.75}/></button><button onClick={()=>setMonth(new Date(new Date().getFullYear(),new Date().getMonth(),1))}>今天</button></div>
 <div className="wm-calendar">{['日','一','二','三','四','五','六'].map(d=><strong key={d}>{d}</strong>)}{dates.map(d=><section key={day(d)} className={d.getMonth()!==month.getMonth()?'outside':''}><div><span>{d.getDate()}</span><button aria-label={'在 '+day(d)+' 新建'} onClick={()=>open(blank(day(d)))}><Plus size={14} strokeWidth={1.75}/></button></div>{filtered.filter(r=>r.due===day(d)).map(r=><button key={r.id} className="wm-event" onClick={()=>open(r)}>{r.title}</button>)}</section>)}</div>
 <h2>未安排截止日期</h2>{filtered.filter(r=>!r.due).map(r=><button key={r.id} className="wm-card" onClick={()=>open(r)}>{r.title}</button>)}</>}
 {edit&&<Drawer title="工作详情" onClose={()=>{setEdit(null);setError("");}}><form className="wm-form" onSubmit={e=>{e.preventDefault();save();}}><h2><ClipboardList size={18} strokeWidth={1.75}/> 工作详情</h2>
 <label>工作名称<input autoFocus value={edit.title} onChange={e=>change('title',e.target.value)}/></label>
 <label>状态<select value={edit.stage} onChange={e=>change('stage',e.target.value as Stage)}>{stages.map(s=><option key={s}>{s}</option>)}</select></label>
 <label>负责人<input value={edit.owner} onChange={e=>change('owner',e.target.value)}/></label>
 <label>截止日期<input type="date" value={edit.due} onChange={e=>change('due',e.target.value)}/></label>
 <label>优先级<select value={edit.priority} onChange={e=>change('priority',e.target.value)}>{['高','中','低'].map(p=><option key={p}>{p}</option>)}</select></label>
 <label>标签<input value={edit.tags} onChange={e=>change('tags',e.target.value)}/></label>
 <label>说明<textarea value={edit.note} onChange={e=>change('note',e.target.value)}/></label>
 <strong>子任务</strong>{edit.subs.map((s,i)=><div className="wm-sub" key={i}><input type="checkbox" aria-label="完成子任务" checked={s.done} onChange={e=>change('subs',edit.subs.map((x,j)=>i===j?{...x,done:e.target.checked}:x))}/><input aria-label="子任务名称" value={s.title} onChange={e=>change('subs',edit.subs.map((x,j)=>i===j?{...x,title:e.target.value}:x))}/><input aria-label="子任务截止日期" type="date" max={edit.due||undefined} value={s.due} onChange={e=>change('subs',edit.subs.map((x,j)=>i===j?{...x,due:e.target.value}:x))}/><button type="button" onClick={()=>change('subs',edit.subs.filter((_,j)=>i!==j))}>移除</button></div>)}
 <button type="button" onClick={()=>change('subs',[...edit.subs,{title:'',done:false,due:''}])}>添加子任务</button>
 {error&&<p role="alert">{error}</p>}
 <footer>{rows.some(r=>r.id===edit.id)&&<button type="button" onClick={()=>{if(!confirmDelete){setConfirmDelete(true);return;}if(persist(rows.filter(r=>r.id!==edit.id)))setEdit(null);}}>{confirmDelete?'确认删除':'删除'}</button>}<button type="button" onClick={()=>{setEdit(null);setError('');}}>取消</button><button className="primary-button" type="submit">保存</button></footer>
 </form></Drawer>}
 </main>;
}
createRoot(document.getElementById('root')!).render(<App/>);

