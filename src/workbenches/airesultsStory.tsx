// 案例介绍编辑：就在同事看到的成果详情页上改。点一处选中，手动改、换图标或删除；底部输入框用一句话让 AI 改，选了几处就只改那几处。
// 发布前的改动自动存草稿，获奖的几项要逐一确认；发布以后在案例库同一个页面改，点「保存」才生效。
import {useEffect,useLayoutEffect,useRef,useState,type ComponentProps,type FocusEvent,type KeyboardEvent,type MouseEvent,type ReactNode} from 'react';
import {ArrowRight,Check,ChevronRight,Lightbulb,PenLine,Plus,Presentation,Shapes,Trash2,TriangleAlert,Trophy,Undo2,UserRound,UsersRound} from 'lucide-react';
import {Drawer} from '../components/Drawer';
import {DiscardChangesDialog,useUnloadGuard} from '../components/Interaction';
import {Switch} from '../components/Switch';
import {toast} from '../components/Toaster';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import ImagePreview from '../chat/ImagePreview';
import './airesultsReview.css';
import {airWrite,KIND_ORDER,toCase,useAir,type Case} from './airesultsData';
import {CardTag,mainForm} from './airesultsCommon';
import {CaseDetail,SubmissionNotes} from './airesultsCases';
import {stepIcon} from './airesultsPlaybook';
import {blankStep,cardOf,docOf,newId,revert,storyOf,type Doc,type Step,type TextKey} from './airesultsStoryDoc';
import {CoverDialog,Dock,IconPicker,LABEL,caseOf,errText,reviseDoc,type Quick,type Round} from './airesultsStoryCover';
import {Follow,Glow,useWide} from './airesultsStoryFloat';
import type {Ready,Send} from './airesultsReviewParts';

const WHOLE=['overview','idea','reuse'];
const Back=({onClick}:{onClick:()=>void})=><button type="button" className="rv-undo" onClick={e=>{e.stopPropagation();onClick();}} onDoubleClick={e=>e.stopPropagation()}><Undo2 size={14} strokeWidth={1.75} aria-hidden="true"/>还原</button>;
type EditorProps={c:Case;start:Doc;label:string;/** 两个按钮下面的状态；空串表示没有这一张。 */covers:{award:string;share:string;done:boolean};action:(busy:boolean,doc:Doc)=>ReactNode;onChange:(doc:Doc)=>void;/** 放弃这次修改并退出。 */onCancel:()=>void;/** 原来的按钮已经能不改就退出时，没改过就不放「取消」。 */quiet?:boolean;/** 从详情原位换过来时，侧栏怎么开关。 */swap?:Pick<ComponentProps<typeof Drawer>,'still'|'closeLabel'|'restoreFocus'>;onClose:()=>void;beforeClose:()=>boolean|Promise<boolean>};

function Editor({c,start,label,covers,action,onChange,onCancel,quiet,swap,onClose,beforeClose}:EditorProps){
 const {state}=useAir();
 const [doc,setDoc]=useState(start);const [on,setOn]=useState<string[]>([]);const [editing,setEditing]=useState('');const [sceneId,setSceneId]=useState(start.scenes[0]?.id??0);
 const [last,setLast]=useState<Round|null>(null);const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [working,setWorking]=useState<string[]>([]);const wide=useWide(),held=useRef('');
 // 刚删掉的一处，可以在输入框里撤回
 const [gone,setGone]=useState<{title:string;back:()=>void}|null>(null);
 const [cover,setCover]=useState<'award'|'share'|null>(null);const [zoom,setZoom]=useState('');const [spot,setSpot]=useState<{top:number;left:number}|null>(null);
 const root=useRef<HTMLDivElement>(null),before=useRef(start),told=useRef(start),notify=useRef(onChange);notify.current=onChange;
 useEffect(()=>{if(told.current!==doc){told.current=doc;notify.current(doc);}},[doc]);
 // 「恢复」回到打开时的内容，「取消」放弃这次修改并退出
 const [asking,setAsking]=useState<''|'cancel'|'restore'>('');const touched=doc!==start&&JSON.stringify(doc)!==JSON.stringify(start);
 const restore=()=>{setAsking('');setDoc(start);setOn([]);setEditing('');setLast(null);setGone(null);setError('');};
 const scene=doc.scenes.find(x=>x.id===sceneId)??doc.scenes[0];
 const marked=(key:string)=>last?.keys.includes(key)??false;
 const oldStep=(id:number)=>last?.base.steps.find(x=>x.id===id),oldScene=(id:number)=>last?.base.scenes.find(x=>x.id===id);
 // 手动改过的地方不再算 AI 的改动
 const settle=(match:(key:string)=>boolean)=>setLast(v=>v&&{...v,keys:v.keys.filter(key=>!match(key))});
 const set=(key:TextKey,value:string)=>{setDoc(d=>({...d,[key]:value}));settle(x=>x===key);};
 const setStep=(id:number,patch:Partial<Step>)=>{setDoc(d=>({...d,steps:d.steps.map(x=>x.id===id?{...x,...patch}:x)}));settle(x=>x===`step:${id}`);};
 const setCell=(sid:number,id:number,value:string)=>{setDoc(d=>({...d,scenes:d.scenes.map(x=>x.id===sid?{...x,cells:{...x.cells,[id]:value}}:x)}));settle(x=>x===`cell:${sid}:${id}`);};
 const rename=(id:number,name:string)=>{setDoc(d=>({...d,scenes:d.scenes.map(x=>x.id===id?{...x,name}:x)}));settle(x=>x===`scene:${id}`);};
 const undo=(key:string)=>{if(!last)return;setDoc(d=>revert(d,last.base,key));settle(x=>x===key);};
 const undoAll=()=>{if(last)setDoc(d=>last.keys.reduce((x,key)=>revert(x,last.base,key),d));setLast(null);};
 const exists=(key:string)=>{const [kind,a,b]=key.split(':'),step=(id:string)=>doc.steps.some(x=>x.id===Number(id)),inScenes=doc.scenes.some(x=>x.id===Number(a));
  return kind==='step'?step(a):kind==='scene'?inScenes:kind==='cell'?inScenes&&step(b):true;};
 const picked=on.filter(exists);
 // AI 改完后仍选着刚才那几处，接着说还是改它们；这时点别处就换过去，不累加
 const carry=useRef(false);
 // 选了整张卡片就不再单选里面的一处，反过来也一样
 const toggle=(key:string)=>{if(busy)return;const fresh=carry.current&&!picked.includes(key);carry.current=false;setOn(all=>{const v=fresh?[]:all;return v.includes(key)?v.filter(x=>x!==key):[...v.filter(x=>WHOLE.includes(key)?cardOf(x)!==key:x!==cardOf(key)),key];});};
 const edit=(key:string)=>{if(busy)return;before.current=doc;setOn([]);setEditing(key);};
 const addStep=()=>{const step=blankStep();setDoc(d=>({...d,steps:[...d.steps,step]}));edit(`step:${step.id}`);};
 const addScene=()=>{const id=newId();setDoc(d=>({...d,scenes:[...d.scenes,{id,name:'',cells:{}}]}));setSceneId(id);edit(`scene:${id}`);};
 const remove=(key:string)=>{const [kind,a]=key.split(':'),id=Number(a);
  const pool=kind==='step'?doc.steps:doc.scenes,at=pool.findIndex(x=>x.id===id),back=pool[at],title=nameOf(key);
  const put=<T,>(all:T[],x:T)=>[...all.slice(0,at),x,...all.slice(at)];
  setDoc(d=>kind==='step'?{...d,steps:d.steps.filter(x=>x.id!==id)}:{...d,scenes:d.scenes.filter(x=>x.id!==id)});
  setGone({title,back:()=>{setGone(null);setDoc(d=>kind==='step'?{...d,steps:put(d.steps,back as Step)}:{...d,scenes:put(d.scenes,back as Doc['scenes'][number])});}});
  settle(x=>x===key||(kind==='step'?x.startsWith('cell:')&&x.endsWith(`:${id}`):x.startsWith(`cell:${id}:`)));setOn([]);};
 const nameOf=(key:string)=>{const [kind,a,b]=key.split(':'),id=Number(a),at=doc.steps.findIndex(x=>x.id===id),name=doc.scenes.find(x=>x.id===id)?.name||'未命名';
  return kind==='step'?`第 ${at+1} 步 · ${doc.steps[at]?.title||doc.steps[at]?.step||'还没写'}`:kind==='scene'?`${name}整列`:kind==='cell'?`${name} · ${doc.steps.find(x=>x.id===Number(b))?.step??''}`:LABEL[key];};
 // AI 改哪里：选中的几处；没选但正在手动改一处时，就是那一处
 const writingKey=editing.replace('image:','step:'),aim=picked.length?picked:writingKey&&exists(writingKey)?[writingKey]:[];
 const show=(at?:Element|null)=>{const body=at?.closest('[class*=drawerBody]');if(!at||!body)return;const a=at.getBoundingClientRect(),b=body.getBoundingClientRect(),floor=wide?b.bottom:root.current?.querySelector('.rv-dock')?.getBoundingClientRect().top??b.bottom,seen=Math.min(a.bottom,floor)-Math.max(a.top,b.top);
  if(seen<Math.min(a.height,b.height)*.6)at.scrollIntoView({block:a.height>b.height*.7?'start':'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});};
 const stopper=useRef<AbortController|null>(null);useEffect(()=>()=>stopper.current?.abort(),[]);
 const send=async(ask:string)=>{const stop=new AbortController();stopper.current=stop;setWorking(aim);if(aim.length)show(root.current?.querySelector(`[data-part="${aim.at(-1)}"],[data-card="${aim.at(-1)}"]`));setBusy(true);setError('');setEditing('');setGone(null);
  try{const {next,round}=await reviseDoc(c.id,doc,aim.length?aim:WHOLE,ask,stop.signal);setDoc(next);setOn(aim);carry.current=aim.length>0;setLast(round);
   // 改动都在别的场景里时，切过去让人看到
   const touched=round.keys.filter(key=>/^(cell|scene):/.test(key)).map(key=>Number(key.split(':')[1]));
   if(touched.length&&!touched.includes(scene?.id??0))setSceneId(touched[0]);
   requestAnimationFrame(()=>{const all=[...root.current?.querySelectorAll('.is-new')??[]];if(!all.some(x=>{const r=x.getBoundingClientRect();return r.top>80&&r.bottom<innerHeight-(wide?0:160);}))show(all[0]);});
   return true;}
  catch(e){if(!stop.signal.aborted)setError(errText(e));return false;}finally{setBusy(false);}};
 // 操作条跟着最后选中的一处走
 const current=editing||busy||picked.length!==1?'':[...picked].reverse().find(key=>!WHOLE.includes(key)&&(!key.startsWith('cell:')||key.startsWith(`cell:${scene?.id}:`)))??'';
 useLayoutEffect(()=>{const box=root.current,at=current?box?.querySelector<HTMLElement>(`[data-part="${current}"]`):null;if(!box||!at){setSpot(null);return;}
  const place=()=>{const a=at.getBoundingClientRect(),b=box.getBoundingClientRect();setSpot({top:a.top-b.top,left:Math.min(Math.max(a.left-b.left+a.width/2,112),b.width-112)});};
  place();const watch=new ResizeObserver(place);watch.observe(box);return()=>watch.disconnect();},[current,doc]);

 useEffect(()=>{root.current?.querySelector('.rv-panel')?.scrollIntoView({block:'nearest'});},[editing]);
 // 双击靠近底部的一处时，第一下选中会让输入框变高、挡住鼠标：第二下仍算在刚才那一处上
 const pressed=useRef('');
 const catchDouble=(e:MouseEvent)=>{const target=e.target as Element;
  if(e.detail===2&&pressed.current&&target.closest('.rv-dock')){e.stopPropagation();e.preventDefault();edit(pressed.current);pressed.current='';}
  else if(e.detail===1)pressed.current=target.closest<HTMLElement>('[data-part]')?.dataset.part??'';};

 // 输入框跟着谁：正在选或正在改的一处；AI 改的时候和刚改完时留在原处
 const near=[...picked].reverse().find(key=>!key.startsWith('cell:')||key.startsWith(`cell:${scene?.id}:`))??writingKey;
 if(near)held.current=near;else if(!busy&&!last)held.current='';
 const whole=busy&&!working.length;
 // 用鼠标选中后光标直接进输入框，接着打字就行
 const type=(e:MouseEvent)=>{if(wide&&!busy&&e.detail===1&&matchMedia('(hover: hover)').matches)root.current?.querySelector<HTMLElement>('.rv-dock textarea')?.focus({preventScroll:true});};
 const part=(key:string,cls='')=>({'data-part':key,className:[cls,'rv-part',picked.includes(key)&&'is-on',marked(key)&&'is-new',busy&&working.includes(key)&&'is-working'].filter(Boolean).join(' '),
  onClick:(e:MouseEvent)=>{if(editing!==key&&!(e.target as Element).closest('input,textarea')){toggle(key);type(e);}},onDoubleClick:()=>{if(editing!==key)edit(key);}});
 const press=(key:string)=>editing===key?{}:{role:'button',tabIndex:0,'aria-pressed':picked.includes(key),onKeyDown:(e:KeyboardEvent)=>{if(e.target===e.currentTarget&&(e.key==='Enter'||e.key===' ')){e.preventDefault();toggle(key);}}};
 // 编辑框：点到别处就收起；Esc 放弃这次手动改
 const field={onBlur:(e:FocusEvent)=>{if(e.currentTarget.contains(e.relatedTarget))return;if(e.relatedTarget?.closest('.rv-dock'))setOn(aim);setEditing('');},
  onKeyDown:(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();setDoc(before.current);setEditing('');}else if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing&&(e.target as Element).matches('input,textarea')){e.preventDefault();setEditing('');}}};
 const text=(key:TextKey,empty:string)=>editing===key?<textarea className="rv-field" autoFocus rows={2} maxLength={1000} aria-label={LABEL[key]} value={doc[key]} onChange={e=>set(key,e.target.value)} {...field}/>
  :marked(key)&&last?<span className="rv-diff">{last.base[key]&&<s>{last.base[key]}</s>}<span>{doc[key]}</span><Back onClick={()=>undo(key)}/></span>:doc[key]||<span className="rv-empty">{empty}</span>;
 const head=(key:string,title:string)=><button type="button" className="rv-cardpick" aria-pressed={picked.includes(key)} title="选整张卡片" onClick={e=>{toggle(key);type(e);}}>{title}</button>;
 const was=(now:string,old:string|undefined,mark:boolean)=>mark&&old&&old!==now?<><s>{old}</s> {now}</>:now;
 const F=mainForm(caseOf(c,doc,state.kinds)),at=(kind:string)=>editing.startsWith(kind)?doc.steps.find(x=>x.id===Number(editing.slice(kind.length))):undefined,writing=at('step:'),picking=at('image:');
 // Esc 和点旁边的空白：先取消选中，写了一半的要求不会丢；都没有才关闭
 const hold=useRef<(kind:'esc'|'out')=>boolean>(()=>false);
 hold.current=kind=>{const box=root.current?.querySelector<HTMLTextAreaElement>('.rv-dock textarea'),draft=Boolean(box?.value.trim());
  if(busy){if(kind==='esc')stopper.current?.abort();return true;}
  if(kind==='esc'){if(picked.length){setOn([]);return true;}if(draft&&document.activeElement===box){box?.blur();return true;}return false;}
  if(editing){setEditing('');return true;}if(draft)return true;if(picked.length){setOn([]);return true;}return false;};
 useEffect(()=>{const drawer=root.current?.closest('dialog');if(!drawer)return;
  const key=(e:globalThis.KeyboardEvent)=>{if(e.key!=='Escape'||e.isComposing||e.target!==document.body&&!drawer.contains(e.target as Node)||[...document.querySelectorAll('dialog:modal')].some(x=>x!==drawer&&!x.contains(drawer))||(e.target as Element).closest('.rv-field,.rv-panel,.rv-kind[open]'))return;if(hold.current('esc')){e.preventDefault();e.stopPropagation();}};
  const press=(e:globalThis.MouseEvent)=>{const a=drawer.getBoundingClientRect(),b=drawer.querySelector('.rv-follow')?.getBoundingClientRect();
   if(e.target!==drawer||e.clientX>=a.left&&e.clientY>=a.top)return;
   const close=b&&e.clientX>b.left-24&&e.clientY>b.top-24&&e.clientY<b.bottom+24;
   if(close||hold.current('out')){e.preventDefault();e.stopPropagation();}};
  // 刚点过的按钮消失后焦点落在 body 上，所以听整页
  document.addEventListener('keydown',key);drawer.addEventListener('mousedown',press,true);
  return()=>{document.removeEventListener('keydown',key);drawer.removeEventListener('mousedown',press,true);};},[]);
 /** 常用说法只从这份介绍现有的内容里来。 */
 const quick=():Quick[]=>{
  const swap=(name:string):Quick=>[`「${name}」换个部门`,`「怎么借鉴」里的「${name}」换成另一个部门的工作，对照的每一步一起改。`];
  if(!aim.length){const blank=(['before','after','summary','pattern','watch'] as const).find(key=>!doc[key].trim());
   return [blank?`补上「${LABEL[blank]}」`:'「原来」「现在」写具体',...(scene?.name?[swap(scene.name)]:[])];}
  if(aim.length>1)return ['写得更具体','写短一点'];
  const [kind,a,b]=aim[0].split(':'),step=doc.steps.find(x=>x.id===Number(kind==='cell'?b:a)),place=doc.scenes.find(x=>x.id===Number(a));
  if(kind==='step')return step?.title?[`「${step.title}」换个说法`,...(step.human?[]:['换个更贴切的图标'])]:['按提报说明补上'];
  if(kind==='scene')return place?.name?[swap(place.name)]:['补一个能借鉴的工作'];
  if(kind==='cell')return place?.cells[Number(b)]?['写得更具体']:['写写这一步怎么换'];
  if(kind==='reuse')return [...(scene?.name?[swap(scene.name)]:[]),'再加一个部门的例子'];
  if(kind==='idea')return ['写得更具体',...(doc.steps.length>4?[`${doc.steps.length} 步并成 ${doc.steps.length-1} 步`]:[])];
  if(kind==='overview')return ['「原来」「现在」写具体','写短一点'];
  const text=doc[kind as TextKey]??'';return text.trim()?['写得更具体',...(text.length>20?['写短一点']:[])]:['按提报说明补上'];};
 const dock=<Dock wide={wide} title={wide?'AI 修改':undefined} quick={quick()} acts={wide&&!busy&&editing&&aim.length?<div className="rv-acts"><button type="button" onMouseDown={e=>e.preventDefault()} onClick={()=>setEditing('')}><Check size={14} strokeWidth={1.75} aria-hidden="true"/>改好了</button></div>:wide&&current?<div className="rv-acts" role="toolbar" aria-label={nameOf(current)}><button type="button" onClick={()=>edit(current)}><PenLine size={14} strokeWidth={1.75} aria-hidden="true"/>手动改</button>
     {current.startsWith('step:')&&<button type="button" onClick={()=>edit(current.replace('step:','image:'))}><Shapes size={14} strokeWidth={1.75} aria-hidden="true"/>换图标</button>}
     {/^(step|scene):/.test(current)&&<button type="button" onClick={()=>remove(current)}><Trash2 size={14} strokeWidth={1.75} aria-hidden="true"/>删除</button>}</div>:undefined} chips={aim.map(key=>({key,label:nameOf(key)}))} onRemove={key=>picked.length?toggle(key):setEditing('')} busy={busy} count={last?.keys.length??0} note={error||(last?.note??'')} onUndo={undoAll} gone={gone} onSend={send} onStop={()=>stopper.current?.abort()}/>;
 return <><Drawer title={c.name} label={label} className={'air-drawer rv-edit'+(swap?' air-swap':'')} {...swap} onClose={onClose} beforeClose={async()=>{stopper.current?.abort();return beforeClose();}} titleAction={<span className="rv-edit__act"><button type="button" className="secondary-button air-small" disabled={busy||!touched} title={touched?'回到打开时的内容':'还没有改动'} onClick={()=>setAsking('restore')}>恢复</button>{(touched||!quiet)&&<button type="button" className="secondary-button air-small" disabled={busy} onClick={()=>touched?setAsking('cancel'):onCancel()}>取消</button>}{action(busy,doc)}</span>}>
  <div className="air-detail air-detail--cards" ref={root} data-busy={busy?(whole?'all':'some'):undefined} onClickCapture={catchDouble}>
   {(covers.award||covers.share)&&<div className="rv-covers">
    {covers.award&&<button type="button" className="air-pptlink" aria-haspopup="dialog" disabled={busy} onClick={()=>setCover('award')}><Trophy size={16} strokeWidth={1.75} aria-hidden="true"/><span><strong>获奖封面</strong><small>{covers.award}</small></span><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/></button>}
    {covers.share&&<button type="button" className="air-pptlink" aria-haspopup="dialog" disabled={busy} onClick={()=>setCover('share')}><Presentation size={16} strokeWidth={1.75} aria-hidden="true"/><span><strong>分享卡</strong><small>{covers.share}</small></span><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/></button>}</div>}
   <section className="air-pcard" data-card="overview" data-working={busy&&working.includes('overview')||undefined} data-picked={picked.includes('overview')||undefined}><h3>{head('overview','成果概览')}<span className="air-pcard__tags"><CardTag c={c}/></span></h3>
    <dl className="air-facts3">
     <div><dt><F.icon size={14} strokeWidth={1.75} aria-hidden="true"/>成果类型</dt><dd><WorkbenchOptionMenu className="rv-kind" side="right" label="成果类型" value={doc.kind} display={F.key} options={KIND_ORDER.map(value=>({value,label:state.kinds[value]??value}))} onSelect={kind=>setDoc(d=>({...d,kind}))}/></dd></div>
     <div><dt><UserRound size={14} strokeWidth={1.75} aria-hidden="true"/>提报人</dt><dd>{c.owner}<small>{c.dept}</small></dd></div>
     <div><dt><UsersRound size={14} strokeWidth={1.75} aria-hidden="true"/>使用范围</dt><dd>{c.declared||'—'}</dd></div>
    </dl>
    <div className="air-detail-story"><dl className="air-before-after">
     <div {...part('before')}><dt>原来</dt><dd {...press('before')}>{text('before','还没写原来怎么做')}</dd></div>
     <div {...part('after')}><dt>现在</dt><dd {...press('after')}>{text('after','还没写现在怎么做')}</dd></div>
     <div {...part('note','air-detail__figrow')}><dt>成效</dt>{editing==='note'?<dd className="rv-figs" {...field}><input className="rv-field" autoFocus aria-label="成效数字" placeholder="数字" maxLength={60} value={doc.fig} onChange={e=>set('fig',e.target.value)}/><input className="rv-field" aria-label="成效单位" placeholder="单位" maxLength={60} value={doc.unit} onChange={e=>set('unit',e.target.value)}/><input className="rv-field" aria-label="成效说明" placeholder="说明" maxLength={200} value={doc.note} onChange={e=>set('note',e.target.value)}/></dd>
      :<dd {...press('note')}>{doc.fig?<><span className="air-detail__fig"><b className="num">{doc.fig}</b>{doc.unit?' '+doc.unit:''}</span><small>{text('note','')}</small></>:<span className="rv-empty">没有数字，同事看不到这一行</span>}</dd>}</div>
    </dl></div>
   </section>
   <section className="air-pcard" data-card="idea" data-working={busy&&working.includes('idea')||undefined} data-picked={picked.includes('idea')||undefined}><h3>{head('idea','实现思路')}</h3>
    <div {...part('summary','air-pcard__text')} {...press('summary')}>{text('summary','补一句话说明')}</div>
    {doc.steps.length>0&&<div className="air-pipe rv-pipe" role="group" aria-label="处理流程">{doc.steps.map(x=>{const key=`step:${x.id}`,I=stepIcon(x.step,x.human,x.icon),old=oldStep(x.id),mark=marked(key);
     return <div key={x.id} {...part(key,x.human?'is-human':'')} {...press(key)}><span className="air-pipe__icon"><I size={18} strokeWidth={1.75} aria-hidden="true"/></span>
      <strong>{was(x.title||x.step||'还没写',old?.title,mark)}</strong><small>{was(x.tag,old?.tag,mark)}</small>{mark&&<span className="rv-pipe__mark">{!old&&<em>新加</em>}<Back onClick={()=>undo(key)}/></span>}</div>;})}</div>}
    {last?.base.steps.filter(x=>marked(`gone:${x.id}`)).map(x=><p key={x.id} className="rv-gone is-new"><span>去掉了 <s>{x.title||x.step}</s></span><Back onClick={()=>undo(`gone:${x.id}`)}/></p>)}
    {marked('order')&&<p className="rv-gone is-new"><span>调整了步骤顺序</span><Back onClick={()=>undo('order')}/></p>}
    {writing&&<div className="rv-panel rv-step" {...field}><header><strong>{nameOf(`step:${writing.id}`)}</strong><button type="button" className="secondary-button air-small" onClick={()=>setEditing('')}>完成</button></header>
     <label><span>关键动作</span><input autoFocus className="rv-field" maxLength={40} value={writing.title} onChange={e=>setStep(writing.id,{title:e.target.value})}/></label><label><span>简短说明</span><input className="rv-field" maxLength={40} value={writing.tag} onChange={e=>setStep(writing.id,{tag:e.target.value})}/></label>
     <label><span>环节名</span><input className="rv-field" placeholder="两三个字，如 取数" maxLength={20} value={writing.step} onChange={e=>setStep(writing.id,{step:e.target.value})}/></label><label><span>本成果用什么</span><input className="rv-field" maxLength={40} value={writing.value} onChange={e=>setStep(writing.id,{value:e.target.value})}/></label>
     <span className="rv-step__human">这一步由人来做<Switch aria-checked={writing.human} aria-label="这一步由人来做" onClick={()=>setStep(writing.id,{human:!writing.human,icon:''})}/></span></div>}
    {picking&&<IconPicker value={picking.icon} auto="按内容自动配" onPick={icon=>setStep(picking.id,{icon})} onDone={()=>setEditing('')}/>}
    <button type="button" className="rv-more" disabled={busy} onClick={addStep}><Plus size={14} strokeWidth={1.75} aria-hidden="true"/>加一步</button>
   </section>
   <section className="air-pcard air-reuse" data-card="reuse" data-working={busy&&working.includes('reuse')||undefined} data-picked={picked.includes('reuse')||undefined}><h3><Lightbulb size={16} strokeWidth={1.75} aria-hidden="true"/>{head('reuse','怎么借鉴')}</h3>
    <div {...part('pattern','air-pcard__text')} {...press('pattern')}>{text('pattern','写一句哪类工作可以套用')}</div>
    <div className="air-migrate">
     <div className="air-migrate__scenes" role="group" aria-label="迁移到">{doc.scenes.map(x=>{const key=`scene:${x.id}`,here=x.id===scene?.id;
       return editing===key?<input key={x.id} className="rv-field rv-scenename" autoFocus aria-label="工作名称" placeholder="工作名称" maxLength={40} value={x.name} onChange={e=>rename(x.id,e.target.value)} {...field}/>
        :<button type="button" key={x.id} data-part={key} aria-pressed={here} className={picked.includes(key)?'is-on':''} title={here?'再点一下选中整列':undefined} onClick={()=>here?toggle(key):setSceneId(x.id)} onDoubleClick={()=>edit(key)}>{x.name||'未命名'}{last?.keys.some(k=>k===key||k.startsWith(`cell:${x.id}:`))&&<i role="img" aria-label="有改动"/>}</button>;})}
      <button type="button" className="rv-addscene" aria-label="加一个工作" title="加一个工作" disabled={busy} onClick={addScene}><Plus size={14} strokeWidth={1.75} aria-hidden="true"/></button></div>
     {scene&&marked(`scene:${scene.id}`)&&<p className="rv-gone is-new"><span>{oldScene(scene.id)?<>原来叫 <s>{oldScene(scene.id)?.name}</s></>:'这个工作是新加的'}</span><Back onClick={()=>undo(`scene:${scene.id}`)}/></p>}
     {last?.base.scenes.filter(x=>marked(`lost:${x.id}`)).map(x=><p key={x.id} className="rv-gone is-new"><span>去掉了 <s>{x.name}</s></span><Back onClick={()=>undo(`lost:${x.id}`)}/></p>)}
     {scene&&doc.steps.length>0&&<table className="air-migrate__table"><thead><tr><th scope="col"><span className="sr-only">环节</span></th><th scope="col">本成果</th><th scope="col">迁移到「{scene.name||'未命名'}」</th></tr></thead>
      <tbody>{doc.steps.map(x=>{const key=`cell:${scene.id}:${x.id}`,to=scene.cells[x.id]??'',I=stepIcon(x.step,x.human,x.icon),old=oldScene(scene.id)?.cells[x.id]??'',mark=marked(key);
       return <tr key={x.id} {...part(key,to?'':'is-same')}><th scope="row"><button type="button" aria-pressed={picked.includes(key)} onClick={e=>{e.stopPropagation();toggle(key);type(e);}}><I size={14} strokeWidth={1.75} aria-hidden="true"/>{x.step||x.title||'还没写'}</button></th>
        {editing===key?<td colSpan={2} {...field}><span className="rv-cells"><input className="rv-field" aria-label="本成果" placeholder="本成果" maxLength={40} value={x.value} onChange={e=>setStep(x.id,{value:e.target.value})}/><input className="rv-field" autoFocus aria-label={'迁移到'+scene.name} placeholder="不变" maxLength={60} value={to} onChange={e=>setCell(scene.id,x.id,e.target.value)}/></span></td>
        :<><td>{was(x.value||x.title,oldStep(x.id)?.value,marked(`step:${x.id}`))}</td><td><span className="air-migrate__val">{mark&&old&&<s>{old}</s>}{to?<span><ArrowRight size={14} strokeWidth={1.75} aria-hidden="true"/>{to}</span>:<span className="air-migrate__same">不变</span>}{mark&&<Back onClick={()=>undo(key)}/>}</span></td></>}</tr>;})}</tbody></table>}
    </div>
    <div className="air-reuse__foot"><div {...part('watch','air-reuse__watch')} {...press('watch')}><TriangleAlert size={14} strokeWidth={1.75} aria-hidden="true"/><div>{text('watch','补一句借鉴时要注意什么')}</div></div></div>
   </section>
   <SubmissionNotes c={c} onZoom={setZoom}/>
   <Glow root={root} keys={working} active={busy}/>
   {!wide&&current&&spot&&<div className="rv-bar" role="toolbar" aria-label={nameOf(current)} style={spot}><button type="button" onClick={()=>edit(current)}><PenLine size={14} strokeWidth={1.75} aria-hidden="true"/>手动改</button>
    {current.startsWith('step:')&&<button type="button" onClick={()=>edit(current.replace('step:','image:'))}><Shapes size={14} strokeWidth={1.75} aria-hidden="true"/>换图标</button>}
    {/^(step|scene):/.test(current)&&<button type="button" onClick={()=>remove(current)}><Trash2 size={14} strokeWidth={1.75} aria-hidden="true"/>删除</button>}</div>}
   {wide?<Follow root={root} anchor={writing||picking?'panel':held.current}>{dock}</Follow>:dock}
  </div></Drawer>
  {asking==='restore'&&<DiscardChangesDialog title="恢复成打开时的内容？" description="这次改的文字、步骤和图标都会改回去，仍留在修改里。" cancelLabel="继续修改" confirmLabel="恢复" onCancel={()=>setAsking('')} onDiscard={restore}/>}
  {asking==='cancel'&&<DiscardChangesDialog title="放弃这次修改？" description="会回到打开时的内容，并退出修改。" cancelLabel="继续修改" confirmLabel="放弃修改" onCancel={()=>setAsking('')} onDiscard={()=>{setAsking('');onCancel();}}/>}
  {cover&&<CoverDialog kind={cover} done={covers.done} c={c} doc={doc} kinds={state.kinds} onClose={()=>setCover(null)} onDone={next=>{setCover(null);if(next.pain!==doc.pain||next.change!==doc.change||next.icon!==doc.icon)setDoc(d=>({...d,pain:next.pain,change:next.change,icon:next.icon}));}}/>}
  {zoom&&<ImagePreview src={zoom} alt="截图" images={c.pics.map(p=>({src:p.src,alt:p.label}))} onClose={()=>setZoom('')}/>}</>;
}

/* ---------- 发布前：成果评审里 ---------- */
export function StoryEditor({row,at,locked,send,onClose,onConfirmed}:{row:Ready;/** 获奖成果里的第几项、一共几项；没获奖时为空。 */at:[number,number]|null;locked:boolean;send:Send;onClose:()=>void;onConfirmed:()=>void}){
 const {state}=useAir();const review=row.review,won=at!==null;
 const [start]=useState(()=>docOf(review.story,row.kinds[0]??'skill'));
 const [sealed]=useState(Boolean(review.story_confirmed_at)); // 打开时已确认的，改回原样仍算已确认
 const latest=useRef(start),dirty=useRef(false),timer=useRef(0),queue=useRef<Promise<boolean>>(Promise.resolve(true));
 const [saving,setSaving]=useState<'none'|'wait'|'done'|'failed'>('none');const [busy,setBusy]=useState(false);
 // 一次只存一份，后一份等前一份存完，免得旧内容盖掉新的
 const put=(confirmed:boolean)=>{window.clearTimeout(timer.current);return queue.current=queue.current.then(async()=>{dirty.current=false;const ok=await send('PUT',`/reviews/${row.id}/story`,{...storyOf(latest.current),confirmed:confirmed||sealed&&latest.current===start});if(!ok)dirty.current=true;setSaving(dirty.current?(ok?'wait':'failed'):'done');return ok;});};
 useEffect(()=>()=>window.clearTimeout(timer.current),[]);
 useUnloadGuard(saving==='wait'||saving==='failed');
 const c=toCase({id:row.id,code:row.code??'',period_id:row.period_id,name:row.name,owner_name:row.owner_name,department:row.owner_department,department_path:row.owner_department_path,reuse_scope:row.reuse_scope,sub_kinds:[],
  tier:won?Number(review.outcome):null,recommended:false,share_order:null,effect_text:'',decks:[],rank:null,problem:row.problem,usage:row.usage,main_kind:start.kind,before_text:start.before,after_text:start.after,playbook:storyOf(start).playbook,
  pictures:row.attachments.filter(a=>a.image&&a.role!=='deck').map(a=>({id:a.id,label:a.filename.replace(/\.[^.]+$/,'')}))},0,state);
 if(locked)return <CaseDetail c={c} role="员工" onClose={onClose}/>;
 const confirmed=Boolean(review.story_confirmed_at)&&saving!=='wait'&&saving!=='failed';
 const status=saving==='wait'?'正在保存':saving==='failed'?'没有保存':confirmed?'已确认':saving==='done'?'已存草稿':review.story?'AI 已写好':'还没有写';
 return <Editor c={c} start={start} covers={{award:won?(confirmed?'已确认':'点开看和改'):'',share:'',done:false}} label={['案例介绍',at&&`获奖成果 ${at[0]} / ${at[1]}`,status].filter(Boolean).join(' · ')}
  onChange={doc=>{latest.current=doc;dirty.current=true;setSaving('wait');window.clearTimeout(timer.current);timer.current=window.setTimeout(()=>void put(false),800);}}
  quiet={confirmed} onCancel={async()=>{if(latest.current!==start){latest.current=start;dirty.current=true;setSaving('wait');if(!await put(false))return;}onClose();}}
  beforeClose={async()=>{if(dirty.current)await put(false);else await queue.current;return !dirty.current;}} onClose={onClose}
  action={(working,doc)=>won&&(confirmed?<button type="button" className="secondary-button air-small" disabled={working} onClick={onConfirmed}>{at[1]>1?'看下一项':'关闭'}</button>
   :<button type="button" className="primary-button air-small" disabled={working||busy||!doc.before.trim()||!doc.after.trim()} onClick={async()=>{setBusy(true);const ok=await put(true);setBusy(false);if(ok){toast('案例介绍已确认');onConfirmed();}}}><Check size={14} strokeWidth={2} aria-hidden="true"/>{at[0]<at[1]?'确认，看下一项':'确认'}</button>)}/>;
}

/* ---------- 发布后：案例库里 ---------- */
export function CaseStoryEditor({c,onClose,restoreFocus}:{c:Case;onClose:()=>void;restoreFocus:()=>HTMLElement|null}){
 const {state,casePeriods}=useAir();
 const [start]=useState(()=>docOf({main_kind:Object.keys(state.kinds).find(key=>state.kinds[key]===c.mainKind),before_text:c.before,after_text:c.after,playbook:c.playbook},'skill'));
 const [saved]=useState(()=>JSON.stringify(storyOf(start)));
 const [changed,setChanged]=useState(false);const [busy,setBusy]=useState(false);const [leaving,setLeaving]=useState(false);
 useUnloadGuard(changed);
 const done=casePeriods.find(p=>p.id===c.period)?.share.done??false;
 const save=async(doc:Doc)=>{setBusy(true);
  try{await airWrite('PUT',`/cases/${c.id}/story`,storyOf(doc));toast('已保存，同事看到的已更新');onClose();}
  catch(e){toast(errText(e),{tone:'error'});setBusy(false);}};
 return <><Editor c={c} start={start} swap={{still:'both',closeLabel:'退出修改',restoreFocus}} covers={{award:c.tier?'点开看和改':'',share:c.shareOrder===null?'':!c.decks.length?'等 PPT 上传后显示':done?'共享会后':'共享会前',done}}
   label={'修改案例介绍 · '+(changed?'有修改没保存':'已发布')} onChange={doc=>setChanged(JSON.stringify(storyOf(doc))!==saved)} onClose={onClose} onCancel={onClose} beforeClose={()=>{if(busy)return false;if(!changed)return true;setLeaving(true);return false;}}
   action={(working,doc)=><button type="button" className="primary-button air-small" disabled={working||busy||!changed||!doc.before.trim()||!doc.after.trim()} onClick={()=>void save(doc)}><Check size={14} strokeWidth={2} aria-hidden="true"/>{busy?'正在保存':'保存'}</button>}/>
  {leaving&&<DiscardChangesDialog onCancel={()=>setLeaving(false)} onDiscard={()=>{setLeaving(false);onClose();}}/>}</>;
}
