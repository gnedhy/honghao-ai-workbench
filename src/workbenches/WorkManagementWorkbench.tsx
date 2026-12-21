import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {CalendarDays, Columns3, Plus, ChevronLeft, ChevronRight, Search, X, ListFilter, UserRound, Tag, Clock, CircleDot} from 'lucide-react';
import {Drawer} from '../components/Drawer';
import './workManagement.css';

const stages = ['待执行','进行中','待验收','已完成'] as const;
type Stage = typeof stages[number];
function stageClass(s:Stage) {return ({'待执行':'wm-neutral','进行中':'wm-warning','待验收':'wm-error','已完成':'wm-success'})[s];}
type Sub = {title:string; done:boolean; due:string};
type Work = {id:string; title:string; stage:Stage; owner:string; start?:string; due:string; priority:string; tags:string; note:string; subs:Sub[]};
type FilterKey='owner'|'tag'|'due'|'stage';
type Filters=Record<FilterKey,string[]>;
const emptyFilters=():Filters=>({owner:[],tag:[],due:[],stage:[]});
const filterDims=[{key:'owner',label:'负责人',icon:UserRound},{key:'tag',label:'项目标签',icon:Tag},{key:'due',label:'截止时间',icon:Clock},{key:'stage',label:'状态',icon:CircleDot}] as const;
const priorities=['重要且紧急','重要不紧急','紧急不重要','不重要不紧急'];
function priorityIndex(p:string){return p==='高'?0:p==='中'?1:p==='低'?3:Math.max(0,priorities.indexOf(p));}
function PriorityMark({priority}:{priority:string}) {
 const index=priorityIndex(priority);
 const [x,y]=([[15,5],[5,5],[15,15],[5,15]] as const)[index];
 return <span className={'wm-priority wm-priority-'+index} title={priorities[index]} aria-label={priorities[index]}>
  <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1v18M1 10h18" fill="none" stroke="currentColor" strokeWidth="1.5"/><circle cx={x} cy={y} r="3" fill="currentColor"/></svg>
 </span>;
}
function DueGroup(due:string){if(!due)return '无日期';const today=day(new Date());if(due<today)return '逾期';if(due===today)return '今天到期';const next=new Date();next.setDate(next.getDate()+1);if(due===day(next))return '明天到期';next.setDate(next.getDate()+6);if(due<=day(next))return '未来 7 天';next.setDate(next.getDate()+23);return due<=day(next)?'未来 30 天':'更晚';}
function FilterMenu({filters,setFilters,options}:{filters:Filters;setFilters:(f:Filters)=>void;options:Record<FilterKey,string[]>}) {
 const [dim,setDim]=useState<FilterKey|null>(null);
 const ref=useRef<HTMLDetailsElement>(null);
 useEffect(()=>{const close=(e:PointerEvent)=>{if(ref.current&&!ref.current.contains(e.target as Node)){ref.current.open=false;setDim(null);}};document.addEventListener('pointerdown',close);return()=>document.removeEventListener('pointerdown',close);},[]);
 const count=Object.values(filters).flat().length;
 function toggle(k:FilterKey,v:string){setFilters({...filters,[k]:filters[k].includes(v)?filters[k].filter(x=>x!==v):[...filters[k],v]});}
 const selected=filterDims.find(d=>d.key===dim);
 return <details ref={ref} className="wm-filter" onToggle={e=>{if(!e.currentTarget.open)setDim(null);}} onKeyDown={e=>{if(e.key==='Escape'&&ref.current){ref.current.open=false;ref.current.querySelector('summary')?.focus();}}}>
 <summary><ListFilter size={16} strokeWidth={1.75}/> 筛选 {count>0&&<span className="wm-filter-count">{count}</span>}</summary>
 <div className="wm-filter-pop">{selected&&dim?<><button type="button" className="wm-filter-back" onClick={()=>setDim(null)}><ChevronLeft size={16} strokeWidth={1.75}/> {selected.label}</button>
 {options[dim].length?options[dim].map(v=><label className="wm-filter-check" key={v}><input type="checkbox" checked={filters[dim].includes(v)} onChange={()=>toggle(dim,v)}/>{v}</label>):<p>暂无可选项</p>}</>:
 filterDims.map(({key,label,icon:Icon})=><button type="button" className="wm-filter-row" key={key} onClick={()=>setDim(key)}><Icon size={16} strokeWidth={1.75}/><span>{label}</span>{filters[key].length>0&&<small>{filters[key].length}</small>}<ChevronRight size={14} strokeWidth={1.75}/></button>)}
 {count>0&&<button type="button" className="wm-filter-clear" onClick={()=>{setFilters(emptyFilters());setDim(null);}}>清除全部筛选</button>}</div></details>;
}
function tagsOf(w:Work) {return [...new Set((w.tags||'').split(/[,，、]/).map(t=>t.trim()).filter(Boolean))];}
function AutoNote({value,onChange}:{value:string;onChange:(v:string)=>void}) {
 const ref=useRef<HTMLTextAreaElement>(null);
 useLayoutEffect(()=>{
  const el=ref.current;if(!el)return;
  const resize=()=>{el.style.height='0px';el.style.height=(el.scrollHeight+2)+'px';};
  resize();
  let width=el.clientWidth;
  let frame=0;
  const observer=new ResizeObserver(()=>{if(el.clientWidth!==width){width=el.clientWidth;cancelAnimationFrame(frame);frame=requestAnimationFrame(resize);}});
  observer.observe(el);
  return()=>{observer.disconnect();cancelAnimationFrame(frame);};
 },[value]);
 return <textarea ref={ref} rows={1} placeholder="背景、交付要求、验收口径…" value={value} onChange={e=>onChange(e.target.value)}/>;
}
const key = 'ai-work-management-preview-v1';
function day(d:Date) { return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'); }
function blank(due=''):Work {return {id:crypto.randomUUID(),title:'',stage:'待执行',owner:'',due,priority:'重要不紧急',tags:'',note:'',subs:[]};}
function sampleWorks():Work[] {
 const items: [string,string,string,string][] = [
  ['影刀材料汇报（IT 场补课）','2026-12-21','高','在场听汇报，记录 IT 场调研结论；会后当天落纪要（会议整理简版 + 影刀目录一场一文件），明确 IT 场有无新增需求/断点，归入 PMC 链路全景。'],
  ['方案设计期输入交付','2026-12-22','高','产出两份材料交影刀：①存量自研工具清单（客服缺货表/生产共享表、船务订仓与退税、信用证预审 skill、研发三部工作台、采购行情推送、朱栩乐来样工作台等），标注现状/归属/可复用性；②数据现状说明（CRM/MES 现有 MCP 只读能力、已知数据断点 9 项）。目的为避免重复建设，预答缺失条件质询。'],
  ['影刀 PMC 方案设计配合','2026-12-25','高','12-21 至 25 全周跟进影刀产出 PMC 业务链路顶层设计方案和首批落地场景；响应数据/流程答疑，初稿出来后从数据可行性角度给评审意见。'],
  ['项目例会 + 周报','2026-12-25','中','周五 14:00 参加项目例会，提交本周周报（调研收尾、输入材料交付、方案设计进展），对齐下周计划。'],
  ['12月AI成果评审配合','2026-12-25','中','本周内随评审会安排推进。评审材料 62 条已就绪，配合评审流程，结果出来后更新台账。'],
  ['培训助手必修课记录反馈跟进','2026-12-25','高','本周内跟进需求表该条（功能优化/加急/未处理）的开发排期，拿到处理人或预计完成时间；同步跟进学习积分系统只读库卡点。'],
  ['AI小组工作台：日常工作管理 + 知识库模块分支开发','2026-12-25','高','12-23 中期自查，12-25 完成。基于已有原型完成两个模块的分支开发，周内达到可演示状态，下周进入联调/验收。'],
  ['CRM 客诉完结自动通知方案初稿','2026-12-24','高','周四前出初稿。包含触发条件（定有效/无效 + 责任部门填写完毕）、通知对象（业务员 + 销售负责人）、频次（月度定时通知即可接受）、实现机制。'],
  ['研发二部来样工作台跟进','2026-12-25','低','本周内确认口径，随沟通窗口推进。找朱栩乐/需求侧确认大客户数据是否扩视图权限，之后决定是否加视图 + token。'],
 ];
 const projects=['影刀 PMC','影刀 PMC','影刀 PMC','影刀 PMC','AI成果项目','培训助手','AI成果项目','CRM 客诉','研发来样'];
 return items.map(([title,due,priority,note],i)=>({id:'sample-work-'+(i+1),title,due,start:i===4?'2026-12-01':i===2?'2026-12-21':due,priority,note,stage:'待执行',owner:'',tags:projects[i],subs:[]}));
}
function load():Work[] {try {const raw=localStorage.getItem(key); if(raw===null)return sampleWorks(); const data=JSON.parse(raw); return Array.isArray(data)?data:[];} catch {return [];}}
export function WorkManagementWorkbench({currentName='自己'}:{currentName?:string}) {
 const [rows,setRows]=useState<Work[]>(load);
 const [view,setView]=useState<'看板'|'日历'>('看板');
 const [month,setMonth]=useState(()=>new Date(new Date().getFullYear(),new Date().getMonth(),1));
 const [query,setQuery]=useState('');
 const [filters,setFilters]=useState<Filters>(emptyFilters);
 const [edit,setEdit]=useState<Work|null>(null);
 const [error,setError]=useState('');
 const [confirmDelete,setConfirmDelete]=useState(false);
 const [dragId,setDragId]=useState<string|null>(null);
 const [dropStage,setDropStage]=useState<Stage|null>(null);
 const [dropDate,setDropDate]=useState<string|null>(null);
 const [newSub,setNewSub]=useState('');
 const [newTag,setNewTag]=useState('');
 const [boardMonth,setBoardMonth]=useState('');
 const [editingOwner,setEditingOwner]=useState(false);
 function persist(next:Work[]) {try {localStorage.setItem(key,JSON.stringify(next));setRows(next);setError('');return true;} catch {setError('本地保存失败，请检查浏览器存储空间。');return false;}}
 function open(w:Work) {setEdit({...structuredClone(w),owner:w.owner||currentName});setConfirmDelete(false);setError('');setNewSub('');setNewTag('');setEditingOwner(false);}
 function change<K extends keyof Work>(field:K,value:Work[K]) {setEdit(w=>w?{...w,[field]:value}:w);}
 function save() {if(!edit)return; if(!edit.title.trim()){setError('请填写工作名称。');return;} if(edit.start&&edit.due&&edit.start>edit.due){setError('开始日期不得晚于截止日期。');return;} if(edit.subs.some(s=>!s.title.trim() || (s.due && edit.due && s.due>edit.due))){setError('子任务名称不能为空，截止日期不得晚于主任务。');return;} const item={...edit,title:edit.title.trim()};if(persist([...rows.filter(r=>r.id!==item.id),item]))setEdit(null);}
 const scopeRows=rows.filter(r=>view!=='看板'||!boardMonth||(!r.due&&!r.start)||((r.start||r.due).slice(0,7)<=boardMonth&&(r.due||r.start||'').slice(0,7)>=boardMonth));
 const options:Record<FilterKey,string[]>={owner:[...new Set(scopeRows.map(r=>r.owner||currentName))].sort(),tag:[...new Set(scopeRows.flatMap(tagsOf))].sort(),due:['逾期','今天到期','明天到期','未来 7 天','未来 30 天','更晚','无日期'],stage:[...stages]};
 const months=[...new Set([day(month).slice(0,7),...rows.flatMap(r=>[r.start?.slice(0,7),r.due?.slice(0,7)].filter((v):v is string=>Boolean(v)))])].sort().reverse();
 const filtered=rows.filter(r=>(view!=='看板'||!boardMonth||(!r.due&&!r.start)||((r.start||r.due).slice(0,7)<=boardMonth&&(r.due||r.start||'').slice(0,7)>=boardMonth))&&(!filters.tag.length||tagsOf(r).some(t=>filters.tag.includes(t)))&&(!filters.stage.length||filters.stage.includes(r.stage))&&(!filters.owner.length||filters.owner.includes(r.owner||currentName))&&(!filters.due.length||filters.due.includes(DueGroup(r.due)))&&[r.title,r.owner,r.tags,r.note].join(' ').toLowerCase().includes(query.toLowerCase())).sort((a,b)=>priorityIndex(a.priority)-priorityIndex(b.priority)||(a.due||'9999').localeCompare(b.due||'9999'));
 const timelines=filters.tag.map(tag=>{const group=rows.filter(r=>tagsOf(r).includes(tag));const starts=group.map(r=>r.start||r.due).filter(Boolean).sort();const ends=group.map(r=>r.due||r.start).filter(Boolean).sort();return {tag,start:starts[0]||'',end:ends.at(-1)||'',count:group.length};}).filter(t=>t.start&&t.end);
 function addTag(){if(!edit||!newTag.trim())return;const next=[...new Set([...tagsOf(edit),newTag.trim()])];change('tags',next.join('、'));setNewTag('');}
 const first=new Date(month.getFullYear(),month.getMonth(),1);
 const start=new Date(first);start.setDate(1-first.getDay());
 const dates=Array.from({length:42},(_,i)=>{const d=new Date(start);d.setDate(start.getDate()+i);return d;});
 function move(id:string,s:Stage){if(rows.some(r=>r.id===id&&r.stage!==s))persist(rows.map(r=>r.id===id?{...r,stage:s}:r));}
 function schedule(date:string) {if(dragId&&rows.some(r=>r.id===dragId&&r.due!==date))persist(rows.map(r=>{
  if(r.id!==dragId)return r;
  const delta=r.due?Date.parse(date)-Date.parse(r.due):0;
  const shift=(value:string)=>value&&delta?new Date(Date.parse(value)+delta).toISOString().slice(0,10):value;
  return {...r,due:date,start:r.start?shift(r.start):undefined,subs:r.subs.map(sub=>({...sub,due:shift(sub.due)}))};
 }));setDragId(null);setDropDate(null);}
 function addSub() {if(edit&&newSub.trim()){change('subs',[...edit.subs,{title:newSub.trim(),done:false,due:''}]);setNewSub('');}}
 function calendarWeek(week:Date[]) {
  const lanes=timelines.filter(t=>t.start<=day(week[6])&&t.end>=day(week[0]));
  return <div className="wm-week" key={day(week[0])} style={{'--wm-lanes':lanes.length} as React.CSSProperties}>
   {week.map((d,i)=><section key={day(d)} style={{gridColumn:i+1}} className={(d.getMonth()!==month.getMonth()?'outside ':'')+(dropDate===day(d)?'is-drop-target':'')} onDragOver={e=>{if(dragId){e.preventDefault();e.dataTransfer.dropEffect='move';setDropDate(day(d));}}} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDropDate(null);}} onDrop={e=>{e.preventDefault();schedule(day(d));}}>
    <div className="wm-day-head"><span className={day(d)===day(new Date())?'wm-today':''}>{d.getDate()}</span><button aria-label={'在 '+day(d)+' 新建'} onClick={()=>open(blank(day(d)))}><Plus size={14} strokeWidth={1.75}/></button></div>
    {filtered.filter(r=>r.due===day(d)).map(r=><article role="button" tabIndex={0} key={r.id} className={'wm-event '+stageClass(r.stage)+(dragId===r.id?' is-dragging':'')} draggable onDragStart={e=>{e.dataTransfer.setData('text/plain',r.id);e.dataTransfer.effectAllowed='move';setDragId(r.id);}} onDragEnd={()=>{setDragId(null);setDropDate(null);}} onClick={()=>open(r)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open(r);}}}><i/><span>{r.title}</span></article>)}
   </section>)}
   {lanes.map((t,lane)=>{const a=week.findIndex(d=>day(d)>=t.start);const z=week.reduce((last,d,i)=>day(d)<=t.end?i:last,-1);return <div key={t.tag} className="wm-project-line" style={{gridColumn:(a+1)+' / '+(z+2),top:'calc(var(--space-8) + '+lane+' * var(--space-6))'}} title={t.tag+' · '+t.start+' 至 '+t.end}>{t.tag}</div>;})}
  </div>;
 }
 return <main className="wm">
 <header className="wm-head"><div><p>AI小组 · 隔离预览</p><h1>工作管理</h1></div><button className="primary-button" onClick={()=>open(blank())}><Plus size={16} strokeWidth={1.75}/> 新建工作</button></header>
 <p className="wm-notice">预览数据保存在当前浏览器，仅供本机验证。</p>
 <div className="wm-tools"><div className="wm-switch">{(['看板','日历'] as const).map(v=><button key={v} className={view===v?'active':''} onClick={()=>setView(v)}>{v==='看板'?<Columns3 size={16} strokeWidth={1.75}/>:<CalendarDays size={16} strokeWidth={1.75}/>} {v}</button>)}</div>
 <label className="wm-search"><Search size={16} strokeWidth={1.75}/><input placeholder="搜索名称、负责人、标签" value={query} onChange={e=>setQuery(e.target.value)}/></label>
 {view==='看板'&&<select aria-label="看板时间范围" value={boardMonth} onChange={e=>setBoardMonth(e.target.value)}><option value="">全部时间</option>{months.map(m=><option key={m} value={m}>{m}</option>)}</select>}
 <FilterMenu filters={filters} setFilters={setFilters} options={options}/></div>
 {Object.values(filters).some(v=>v.length>0)&&<div className="wm-filter-chips">{filterDims.flatMap(d=>filters[d.key].map(v=><button key={d.key+v} type="button" onClick={()=>setFilters({...filters,[d.key]:filters[d.key].filter(x=>x!==v)})}>{d.label} · {v}<X size={14} strokeWidth={1.75}/></button>))}<button type="button" onClick={()=>setFilters(emptyFilters())}>清除全部</button></div>}
 {view==='看板'?<div className="wm-board">{stages.map(s=><section key={s} className={'wm-column'+(dropStage===s?' is-drop-target':'')} onDragOver={e=>{if(dragId){e.preventDefault();e.dataTransfer.dropEffect='move';setDropStage(s);}}} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDropStage(null);}} onDrop={e=>{e.preventDefault();if(dragId)move(dragId,s);setDragId(null);setDropStage(null);}}>
 <header><strong className={'wm-pill '+stageClass(s)}><i/>{s}</strong><span className="wm-count">{filtered.filter(r=>r.stage===s).length} 项</span></header>
 {filtered.filter(r=>r.stage===s).map(r=><article key={r.id} role="button" tabIndex={0} className={'wm-card'+(dragId===r.id?' is-dragging':'')} draggable onDragStart={e=>{e.dataTransfer.setData('text/plain',r.id);e.dataTransfer.effectAllowed='move';setDragId(r.id);}} onDragEnd={()=>{setDragId(null);setDropStage(null);}} onClick={()=>open(r)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open(r);}}}>
 <span className="wm-card-title"><strong>{r.title}</strong><PriorityMark priority={r.priority}/></span>
 <span className="wm-card-foot"><span className="wm-avatar" title={r.owner||currentName}>{(r.owner||currentName)[0]}</span>
 {r.tags.split(/[,，、]/).filter(Boolean).map(t=><span className="wm-tag" key={t}>{t}</span>)}
 <span className={'wm-due '+(r.due&&r.stage!=='已完成'&&r.due<day(new Date())?'is-overdue':'')}><CalendarDays size={14} strokeWidth={1.75}/>{r.due?r.due.slice(5).replace('-','/'):'未设'}</span></span>
 {r.subs.length>0&&<span className="wm-progress"><span><i style={{width:(r.subs.filter(x=>x.done).length/r.subs.length*100)+'%'}}/></span><small>{r.subs.filter(x=>x.done).length}/{r.subs.length}</small></span>}
 </article>)}
 {!filtered.some(r=>r.stage===s)&&<p className="wm-empty">暂无任务</p>}
 <button className="wm-add" onClick={()=>open({...blank(),stage:s})}><Plus size={14} strokeWidth={1.75}/>新建{s}任务</button>
 </section>)}</div>:<><div className="wm-month"><button aria-label="上月" onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()-1,1))}><ChevronLeft size={18} strokeWidth={1.75}/></button><strong>{month.getFullYear()} 年 {month.getMonth()+1} 月</strong><button aria-label="下月" onClick={()=>setMonth(new Date(month.getFullYear(),month.getMonth()+1,1))}><ChevronRight size={18} strokeWidth={1.75}/></button><button onClick={()=>setMonth(new Date(new Date().getFullYear(),new Date().getMonth(),1))}>今天</button></div>
 <div className="wm-calendar"><div className="wm-weekdays">{['日','一','二','三','四','五','六'].map(d=><strong key={d}>{d}</strong>)}</div>
 {Array.from({length:6},(_,i)=>calendarWeek(dates.slice(i*7,i*7+7)))}</div>
 <h2>未安排截止日期</h2>{filtered.filter(r=>!r.due).map(r=><article role="button" tabIndex={0} key={r.id} className="wm-card" draggable onDragStart={e=>{e.dataTransfer.setData('text/plain',r.id);setDragId(r.id);}} onDragEnd={()=>{setDragId(null);setDropDate(null);}} onClick={()=>open(r)} onKeyDown={e=>{if(e.key==='Enter')open(r);}}>{r.title}</article>)}</>}
 {edit&&<Drawer title="工作详情" onClose={()=>{setEdit(null);setError("");}}><form className="wm-form" onSubmit={e=>{e.preventDefault();save();}}>
 <section className="wm-detail-head"><div className="wm-badges"><span className={'wm-pill '+stageClass(edit.stage)}><i/>{edit.stage}</span>{edit.priority==='高'&&edit.stage!=='已完成'&&<span className="wm-pill wm-error"><i/>高优先</span>}</div>
 <input className="wm-title-input" aria-label="工作名称" placeholder="工作名称" value={edit.title} onChange={e=>change('title',e.target.value)}/>
 <div className="wm-badges"><button type="button" className="wm-meta" onClick={()=>setEditingOwner(true)}>{edit.owner||currentName}</button><span className="wm-meta">{edit.due||'未设截止'}</span><span className="wm-meta">优先级 {edit.priority}</span></div>
 {editingOwner&&<label className="wm-field">负责人<input autoFocus value={edit.owner} onChange={e=>change('owner',e.target.value)} onBlur={()=>setEditingOwner(false)}/></label>}</section>
 <label className="wm-field">说明<AutoNote value={edit.note} onChange={v=>change('note',v)}/></label>
 <section className="wm-field"><strong>属性</strong><div className="wm-field-grid">
 <label>状态<select value={edit.stage} onChange={e=>change('stage',e.target.value as Stage)}>{stages.map(s=><option key={s}>{s}</option>)}</select></label>
 <label>开始日期<input type="date" value={edit.start||''} onChange={e=>change('start',e.target.value)}/></label>
 <label>截止日期<input type="date" value={edit.due} onChange={e=>change('due',e.target.value)}/></label>
 <label>优先级<select value={priorities[priorityIndex(edit.priority)]} onChange={e=>change('priority',e.target.value)}>{priorities.map(p=><option key={p}>{p}</option>)}</select></label>
 </div></section>
 <section className="wm-field"><strong>项目标签</strong><div className="wm-badges">{tagsOf(edit).map(t=><span className="wm-tag" key={t}>{t}<button type="button" aria-label={'移除标签 '+t} onClick={()=>change('tags',tagsOf(edit).filter(x=>x!==t).join('、'))}><X size={14} strokeWidth={1.75}/></button></span>)}</div>
 <input aria-label="新增项目标签" placeholder="输入标签，回车新增" value={newTag} onChange={e=>setNewTag(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();addTag();}}}/></section>
 <section className="wm-field"><strong>子任务 {edit.subs.length>0&&<span className="wm-count">{edit.subs.filter(s=>s.done).length}/{edit.subs.length}</span>}</strong>
 {edit.subs.length>0&&<div className="wm-progress"><span><i style={{width:(edit.subs.filter(s=>s.done).length/edit.subs.length*100)+'%'}}/></span></div>}
 {edit.subs.map((s,i)=><div className={'wm-sub'+(s.done?' is-done':'')} key={i}><input type="checkbox" aria-label="完成子任务" checked={s.done} onChange={e=>change('subs',edit.subs.map((x,j)=>i===j?{...x,done:e.target.checked}:x))}/><input className="wm-sub-title" aria-label="子任务名称" value={s.title} onChange={e=>change('subs',edit.subs.map((x,j)=>i===j?{...x,title:e.target.value}:x))}/><input aria-label="子任务截止日期" type="date" max={edit.due||undefined} value={s.due} onChange={e=>change('subs',edit.subs.map((x,j)=>i===j?{...x,due:e.target.value}:x))}/><button type="button" aria-label="移除子任务" onClick={()=>change('subs',edit.subs.filter((_,j)=>i!==j))}><X size={14} strokeWidth={1.75}/></button></div>)}
 <div className="wm-sub-add"><input aria-label="新子任务" placeholder="添加子任务，回车确认" value={newSub} onChange={e=>setNewSub(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();addSub();}}}/><button className="secondary-button" type="button" onClick={addSub}>添加</button></div>
 <small>子任务截止不得晚于主任务截止。</small></section>
 {error&&<p role="alert">{error}</p>}
 <footer>{rows.some(r=>r.id===edit.id)&&<button type="button" onClick={()=>{if(!confirmDelete){setConfirmDelete(true);return;}if(persist(rows.filter(r=>r.id!==edit.id)))setEdit(null);}}>{confirmDelete?'确认删除':'删除'}</button>}<button type="button" onClick={()=>{setEdit(null);setError('');}}>取消</button><button className="primary-button" type="submit">保存</button></footer>
 </form></Drawer>}
 </main>;
}
