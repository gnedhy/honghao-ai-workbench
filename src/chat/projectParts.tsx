// 项目页的几块：时间条、你可能想聊、几行的列表、给 AI 的说明。自己的项目和团队项目共用。
import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {useUnsavedChanges} from '../components/Interaction';
import {toast} from '../components/Toaster';
import {Pencil} from '../icons';
import {dayText} from './fileFacts';
import './projectPage.css';

/** 标题下面先列三行，其余点「看全部」。tools：标题右边的图标按钮 */
export function List<T>({title,note,rows,none,tools,children}:{title:string;note?:string;rows:T[]|null;none:ReactNode;tools?:ReactNode;children:(row:T)=>ReactNode}) {
  const [all,setAll]=useState(false);
  return <section><h2>{title}{!!rows?.length&&<span>{rows.length}</span>}{note&&<small>{note}</small>}{tools&&<div className="project-page__tools">{tools}</div>}</h2>
    {rows?.length?<div className="project-page__list">{(all?rows:rows.slice(0,3)).map(children)}</div>:<p>{rows?none:'正在读取…'}</p>}
    {!!rows&&rows.length>3&&<button type="button" className="project-page__all" aria-expanded={all} onClick={()=>setAll(!all)}>{all?'收起':`看全部 ${rows.length} 个`}</button>}</section>;
}
export const Tool=({label,icon,onClick}:{label:string;icon:ReactNode;onClick:()=>void})=><button type="button" className="project-page__tool" aria-label={label} data-tooltip={label} onClick={onClick}>{icon}</button>;

/** 半年以内不写年份，年初看上个月的也短 */
export const nearDay=(value:string)=>{const day=dayText(value);return day.length>5&&Date.now()-Date.parse(value)<180*864e5?day.slice(5):day;};

export type Topic={text:string;go:()=>void};
export const Topics=({topics}:{topics:Topic[]})=><section><h2>你可能想聊</h2><div className="project-page__topics">{topics.slice(0,3).map(topic=><button key={topic.text} type="button" data-quote={topic.text.startsWith('「')||undefined} onClick={topic.go}>{topic.text}</button>)}</div></section>;

/** 时间条上的一处：at 是百分之几；lines 是悬停时写的名字和说明 */
export type Mark={id:string;at:number;face:ReactNode;name:string;about:string;late?:boolean;go?:()=>void};
/** 挤在一起的合成一处：露出第一个，后面写还有几个。位置按实际宽度算，不压住旁边的，也不伸出两头 */
const FACE=28,MORE=44;
function gather(marks:Mark[],width:number) {
  const groups:{at:number;marks:Mark[]}[]=[],half=(count:number)=>(count>1?MORE:FACE)/2;
  const place=(all:Mark[])=>{const at=all.reduce((sum,mark)=>sum+mark.at,0)/all.length*width/100;return Math.max(half(all.length)-4,Math.min(width-half(all.length)+4,at));};
  for(const mark of [...marks].sort((a,b)=>a.at-b.at)){
    let next={at:place([mark]),marks:[mark]};
    for(let last=groups.at(-1);last&&next.at-last.at<half(last.marks.length)+half(next.marks.length)+2;last=groups.at(-1)){groups.pop();const all=[...last.marks,...next.marks];next={at:place(all),marks:all};}
    groups.push(next);
  }
  return groups;
}
export function Marks({marks}:{marks:Mark[]}) {
  const box=useRef<HTMLDivElement>(null),[width,setWidth]=useState(0),[open,setOpen]=useState<string|null>(null),touch=useRef(false);
  useLayoutEffect(()=>{const read=()=>setWidth(box.current!.clientWidth);read();const watch=new ResizeObserver(read);watch.observe(box.current!);return()=>watch.disconnect();},[]);
  useEffect(()=>{if(!open)return;const off=(event:Event)=>{if(!box.current?.contains(event.target as Node))setOpen(null);};document.addEventListener('pointerdown',off,true);return()=>document.removeEventListener('pointerdown',off,true);},[open]);
  return <div ref={box} className="project-marks" onKeyDown={event=>{if(event.key==='Escape'&&open){event.stopPropagation();setOpen(null);}}}>{(width?gather(marks,width):[]).map(({at,marks:here})=>{
    const first=here.find(mark=>mark.late)??here[0],rest=here.length-1,shown=open===first.id;
    return <div key={first.id} className="project-marks__spot" data-open={shown||undefined} style={{left:at}} onPointerEnter={event=>{touch.current=event.pointerType!=='mouse';if(!touch.current)setOpen(first.id);}} onPointerLeave={()=>{if(!touch.current)setOpen(null);}}>
      <button type="button" aria-expanded={shown} aria-label={here.map(mark=>`${mark.name}，${mark.about}`).join('；')} onFocus={event=>{if(!touch.current&&event.currentTarget.matches(':focus-visible'))setOpen(first.id);}} onBlur={()=>{if(!touch.current)setOpen(null);}}
        onClick={()=>{if(!touch.current&&!rest&&first.go)first.go();else setOpen(shown&&touch.current?null:first.id);}}>{first.face}{rest>0&&<i>+{rest}</i>}</button>
      {shown&&<div className="project-marks__tip" style={{transform:`translateX(-${at/width*100}%)`}}>{here.slice(0,6).map(mark=>{const words=<><b>{mark.name}</b><small data-late={mark.late||undefined}>{mark.about}</small></>;return mark.go?<button key={mark.id} type="button" tabIndex={-1} onClick={mark.go}>{words}</button>:<span key={mark.id}>{words}</span>;})}{here.length>6&&<small>还有 {here.length-6} 个</small>}</div>}
    </div>;})}</div>;
}

/** 给 AI 的说明。can 为假时只能看，不给按钮 */
export function Note({text,can,max,about,hint,tools,failed,onRetry,onSave}:{text:string|null;can:boolean;max:number;/** 谁写的 */about?:string;/** 还没写时的一句话 */hint:string;tools?:ReactNode;failed?:boolean;onRetry:()=>void;onSave:(text:string)=>Promise<boolean>}) {
  const [draft,setDraft]=useState<string|null>(null),[busy,setBusy]=useState(false);
  const save=async()=>{if(draft===null||busy)return;setBusy(true);try{if(await onSave(draft.trim())){setDraft(null);toast('存好了，下一句就会照着做');}}finally{setBusy(false);}};
  const changed=draft!==null&&draft.trim()!==(text??'').trim();
  const leave=useUnsavedChanges(changed,busy,'','workbench-before-leave',{title:'说明还没存下来',confirm:'不要了',cancel:'接着写'});
  return <section className="project-page__notes">{leave.confirmation}<h2>给 AI 的说明{about&&<small>{about}</small>}{draft===null&&can&&text!==null&&<div className="project-page__tools">{tools}<Tool label={text?'编辑说明':'写说明'} icon={<Pencil size={18}/>} onClick={()=>setDraft(text)}/></div>}</h2>
    {draft===null?<p data-empty={!text||undefined}>{text||(failed?<>没有读出来 <button type="button" onClick={onRetry}>再试一次</button></>:text===null?'正在读取…':hint)}</p>
      :<><textarea autoFocus onFocus={event=>{event.currentTarget.setSelectionRange(draft.length,draft.length);event.currentTarget.nextElementSibling?.scrollIntoView({block:'nearest'});}} aria-label="给 AI 的说明" maxLength={max} placeholder="比如：报价先写交期；型号写全；对外的都用「贵公司」" value={draft} disabled={busy} onChange={event=>setDraft(event.target.value)}/>
        <footer><button type="button" disabled={busy} onClick={()=>setDraft(null)}>取消</button><button type="button" disabled={busy||!changed} onClick={()=>void save()}>{busy?'正在存':'存下来'}</button></footer></>}</section>;
}
