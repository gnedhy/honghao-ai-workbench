// 案例介绍编辑共用的几块：底部 AI 输入框、图标选择、获奖封面和分享卡的弹窗。
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {ArrowUp,Square,PenLine,Shapes,Undo2,X} from 'lucide-react';
import {Light} from './airesultsStoryFloat';
import {airSend,type Case} from './airesultsData';
import {AwardCover,ShareDeck,SharePoster,oneLine} from './airesultsOverview';
import {ICON_GROUPS} from './airesultsPlaybook';
import {changes,revert,revised,storyOf,targetOf,tidy,type Doc,type Revision,type TextKey} from './airesultsStoryDoc';
import { openModal } from "../components/backStep";

export const errText=(error:unknown)=>error instanceof Error?error.message:'没有改成，请重试';
export const LABEL:Record<string,string>={overview:'成果概览整张',idea:'实现思路整张',reuse:'怎么借鉴整张',before:'原来',after:'现在',note:'成效说明',summary:'一句话说明',pattern:'哪类工作可以套用',watch:'借鉴时要注意',pain:'「原来」这句',change:'「现在」这句',icon:'图标'};
/** 用现在写的内容拼一份成果，封面和分享卡照它显示。 */
export const caseOf=(c:Case,doc:Doc,kinds:Record<string,string>):Case=>({...c,before:doc.before,after:doc.after,mainKind:kinds[doc.kind]??doc.kind,playbook:storyOf(doc).playbook});
/** AI 改过一次之后：改之前那份、变了的地方和 AI 的说明。 */
export type Round={base:Doc;keys:string[];note:string};
/** 请 AI 按要求改选中的部分；没选中的由后端原样保留。 */
export async function reviseDoc(id:string,doc:Doc,targets:string[],ask:string,signal?:AbortSignal):Promise<{next:Doc;round:Round}>{
 const base=tidy(doc),result=await airSend<Revision>('POST',`/stories/${id}/revise`,{story:storyOf(base),targets:[...new Set(targets.map(key=>{const [kind,a,b]=key.split(':'),step=(id:string)=>base.steps.some(x=>x.id===Number(id)),here=base.scenes.some(x=>x.id===Number(a));
  // 刚加、还没写内容的一处不会提交，改为调整它所在的整张卡片
  return kind==='step'&&!step(a)?'idea':kind==='scene'&&!here||kind==='cell'&&!(here&&step(b))?'reuse':targetOf(base,key);}))],ask},signal);
 const next=revised(base,result),keys=changes(base,next);
 return {next,round:{base,keys,note:result.missing||(keys.length?'':'AI 没有改动，换个说法再试')}};
}

/* ---------- 让 AI 改的输入框 ---------- */
/** 常用说法：按钮上的字、发给 AI 的话；两者一样时只写一个。 */
export type Quick=string|[string,string];
export function Dock({chips,onRemove,busy,note,count,onUndo,onSend,plain,iconOnly,wide,acts,gone,onStop,title,quick,words}:{chips:{key:string;label:string}[];onRemove:(key:string)=>void;busy:boolean;note:string;count:number;onUndo:()=>void;onSend:(ask:string)=>Promise<boolean>;onStop:()=>void;/** 在弹窗里：不悬浮，改动不标黄。 */plain?:boolean;/** 这次只会换图标。 */iconOnly?:boolean;/** 浮在左侧。 */wide?:boolean;acts?:ReactNode;/** 刚删掉的一处。 */gone?:{title:string;back:()=>void}|null;/** 写在最上面，小球跟着它。 */title?:string;/** 按页面现有内容给的常用说法。 */quick?:Quick[];/** 换一套说法：没选时的说明和提示、选中一处时的提示。 */words?:{rest:string;idle:string;one:string}}){
 const [text,setText]=useState('');const list=useRef<HTMLDivElement>(null),total=chips.length;
 useEffect(()=>{list.current?.scrollTo({top:list.current.scrollHeight});},[total]);
 // 用过一次就一直显示常用说法：失焦时收起会让下面的按钮挪位，点击落空
 const [live,setLive]=useState(Boolean(plain||wide));
 const send=async(ask:string)=>{if(ask.trim()&&!busy&&await onSend(ask.trim()))setText('');};
 const says:Quick[]=quick??(iconOnly?['换个更贴切的图标']:['换个说法','更短一点']),told=!(wide&&chips.length);
 const orb=<span className={'workbench-ai-orb'+(busy?' is-busy':'')} aria-hidden="true"/>;
 return <div className={'rv-dock'+(plain?' is-plain':'')} onFocus={()=>setLive(true)}>
  {title&&<h3 className="rv-dock__title">{orb}{title}</h3>}
  {gone&&!busy&&<div className="rv-dock__result" role="status"><span><b>已删除「{gone.title}」</b></span><button type="button" className="secondary-button air-small" onClick={gone.back}><Undo2 size={14} strokeWidth={1.75} aria-hidden="true"/>撤回</button></div>}
  {(count>0||note)&&<div className="rv-dock__result" role="status"><span>{count>0&&<b>AI 改了 <span className="num">{count}</span> 处{plain?'':'，已标黄'}</b>}{note&&<small>{note}</small>}</span>{count>0&&<button type="button" className="secondary-button air-small" disabled={busy} onClick={onUndo}><Undo2 size={14} strokeWidth={1.75} aria-hidden="true"/>撤销这次</button>}</div>}
  {chips.length>0&&<div className="rv-chips" ref={list}>{chips.map(({key,label})=><span key={key} className="rv-chip"><span>{label}</span><button type="button" aria-label={'不选'+label} disabled={busy} onClick={()=>onRemove(key)}><X size={14} strokeWidth={1.75} aria-hidden="true"/></button></span>)}</div>}
  <div className="rv-dock__line">{!title&&orb}
   <textarea rows={1} maxLength={4000} aria-label="让 AI 怎么改" value={text} readOnly={busy} placeholder={busy?'正在改…':words&&!count?chips.length?words.one:words.idle:wide&&!chips.length&&!count?'点右边选地方，或直接说':count>0?'还想怎么改？接着说':chips.length?(chips.length>1?'这几处要怎么改':'这一处要怎么改'):plain?'直接说要怎么改':'点选要改的地方，或直接跟 AI 说'} onChange={e=>setText(e.target.value)}
    onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send(text);}}}/>
   {busy?<button key="stop" type="button" className="round-action primary-button composer__submit" aria-label="停止修改" title="停止修改" onClick={onStop}><Square size={16} strokeWidth={1.75} fill="currentColor" aria-hidden="true"/></button>
    :<button key="send" type="button" className="round-action primary-button composer__submit" aria-label="开始修改" disabled={!text.trim()} onClick={()=>void send(text)}><ArrowUp size={18} strokeWidth={2} aria-hidden="true"/></button>}</div>
  {(chips.length>0||live)&&(told||says.length>0)&&<div className="rv-dock__quick">{/* 浮在左侧时，选中了什么上面的标签已经写着，不再重复 */}{told&&<span className="air-muted">{chips.length?<>只改选中的 <span className="num">{chips.length}</span> 处</>:words?.rest??(plain?'不选就是调整整张':'不选就是调整整页')}</span>}
   {says.map(x=>{const [label,ask]=typeof x==='string'?[x,x]:x;return <button key={label} type="button" disabled={busy} onClick={()=>void send(ask)}>{label}</button>;})}</div>}
  {!busy&&acts}
 </div>;
}

/* ---------- 图标 ---------- */
export function IconPicker({value,auto,onPick,onDone}:{value:string;auto:string;onPick:(icon:string)=>void;onDone:()=>void}){
 return <div className="rv-panel rv-icons"><header><strong>换图标</strong><button type="button" className="secondary-button air-small" onClick={onDone}>完成</button></header>
  <button type="button" className="rv-icons__auto" aria-pressed={!value} onClick={()=>onPick('')}>{auto}</button>
  {ICON_GROUPS.map(([group,icons])=><section key={group}><h4>{group}</h4><div>{icons.map(([name,label,I])=><button key={name} type="button" aria-pressed={value===name} onClick={()=>onPick(name)}><I size={18} strokeWidth={1.75} aria-hidden="true"/><small>{label}</small></button>)}</div></section>)}</div>;
}

/* ---------- 获奖封面、分享卡 ---------- */
const SPOTS:Record<string,string>={pain:'.air-cover__line--pain',change:'.air-cover__line--change,.air-poster__hook',icon:'.air-cover__mark,.air-poster__mark,.air-talk__icon,.air-talk__mark'};
const NAME:Record<string,string>={pain:'原来',change:'现在',icon:'图标'};
const spotOf=(target:EventTarget|null,parts:string[])=>parts.find(key=>target instanceof Element&&target.closest(SPOTS[key]));
/** 按概览页上的真实样子显示，点上面的字或图标来改；点「完成」才带回编辑页。 */
export function CoverDialog({kind,done,c,doc:start,kinds,onClose,onDone}:{kind:'award'|'share';/** 共享会开过了，分享卡换成讲稿卡。 */done:boolean;c:Case;doc:Doc;kinds:Record<string,string>;onClose:()=>void;onDone:(doc:Doc)=>void}){
 const parts=kind==='award'?['pain','change','icon']:done?['icon']:['change','icon'];
 const [doc,setDoc]=useState(start);const [on,setOn]=useState<string[]>([]);const [editing,setEditing]=useState('');const [busy,setBusy]=useState(false);
 const [last,setLast]=useState<Round|null>(null);const [error,setError]=useState('');
 const box=useRef<HTMLDialogElement>(null),input=useRef<HTMLInputElement>(null);
 useEffect(()=>{const before=document.activeElement as HTMLElement|null,element=box.current;if(element)openModal(element);return()=>{element?.close();before?.focus({preventScroll:true});};},[]);
 useEffect(()=>{if(editing&&editing!=='icon')input.current?.focus();},[editing]);
 const toggle=(key:string)=>{if(busy)return;setEditing('');setOn(v=>v.includes(key)?v.filter(x=>x!==key):[...v,key]);};
 const set=(key:string,value:string)=>{setDoc(d=>({...d,[key]:value}));setLast(v=>v&&{...v,keys:v.keys.filter(x=>x!==key)});};
 const stopper=useRef<AbortController|null>(null);useEffect(()=>()=>stopper.current?.abort(),[]);
 const send=async(ask:string)=>{const stop=new AbortController();stopper.current=stop;setBusy(true);setError('');setEditing('');
  try{const {next,round}=await reviseDoc(c.id,doc,on.length?on:parts,ask,stop.signal);setDoc(next);setOn([]);setLast(round);return true;}
  catch(e){if(!stop.signal.aborted)setError(errText(e));return false;}finally{setBusy(false);}};
 const shown=caseOf(c,doc,kinds),current=on[on.length-1];
 return <dialog ref={box} className="rv-cover" aria-label={kind==='award'?'获奖封面':'分享卡'} onCancel={e=>{e.preventDefault();e.stopPropagation();if(busy)stopper.current?.abort();else onClose();}}>
  <header><div><h2>{kind==='award'?'获奖封面':'分享卡'}</h2><small>{kind==='award'?'显示在概览页的获奖名单':'显示在概览页的案例分享'}</small></div><button type="button" className="icon-button" aria-label="关闭" disabled={busy} onClick={onClose}><X size={16} strokeWidth={1.75} aria-hidden="true"/></button></header>
  <div className="rv-stage" data-on={on.join(' ')} data-busy={busy||undefined} onClick={e=>{const key=spotOf(e.target,parts);if(key)toggle(key);}} onDoubleClick={e=>{const key=spotOf(e.target,parts);if(key&&!busy){setOn([key]);setEditing(key);}}}>
   {kind==='award'?<div className="air-honor__pic air-honor__pic--cover rv-stage__cover"><AwardCover c={shown}/>{busy&&<Light whole/>}</div>
    :<div className="rv-stage__share"><div className={done?'is-talk':'is-poster'}>{done?<ShareDeck c={shown} no={c.shareOrder??1} delay={0} lit={false} onOpen={()=>{}}/>:<SharePoster c={shown} no={c.shareOrder??1} delay={0} onOpen={()=>{}}/>}{busy&&<Light whole/>}</div></div>}</div>
  <p className="rv-cover__hint">点{parts.map((key,n)=><span key={key}>{n>0&&(n===parts.length-1?'或':'、')}<button type="button" aria-pressed={on.includes(key)} disabled={busy} onClick={()=>toggle(key)}>{NAME[key]}</button></span>)}来改。{kind==='award'?'底色按档位自动配。':c.tier?'和获奖封面共用，改了两边一起变。':'其他内容自动带出。'}</p>
  {current&&!editing&&!busy&&<div className="rv-cover__act"><button type="button" className="secondary-button air-small" onClick={()=>setEditing(current)}>{current==='icon'?<><Shapes size={14} strokeWidth={1.75} aria-hidden="true"/>换图标</>:<><PenLine size={14} strokeWidth={1.75} aria-hidden="true"/>手动改{LABEL[current]}</>}</button></div>}
  {editing==='icon'?<IconPicker value={doc.icon} auto="用默认图标" onPick={icon=>set('icon',icon)} onDone={()=>setEditing('')}/>
   :editing&&<div className="rv-panel rv-panel--line"><label><span>{LABEL[editing]}</span><input ref={input} className="rv-field" maxLength={200} value={oneLine(doc[editing as TextKey])} onChange={e=>set(editing,e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)setEditing('');}}/></label><button type="button" className="secondary-button air-small" onClick={()=>setEditing('')}>完成</button></div>}
  <Dock plain iconOnly={(on.length?on:parts).every(key=>key==='icon')} chips={on.map(key=>({key,label:LABEL[key]}))} onRemove={toggle} busy={busy} count={last?.keys.length??0} note={error||(last?.note??'')} onUndo={()=>{if(last)setDoc(d=>last.keys.reduce((x,key)=>revert(x,last.base,key),d));setLast(null);}} onSend={send} onStop={()=>stopper.current?.abort()}/>
  <footer><button type="button" className="secondary-button" disabled={busy} onClick={onClose}>取消</button><button type="button" className="primary-button" disabled={busy} onClick={()=>onDone(doc)}>完成</button></footer>
 </dialog>;
}
