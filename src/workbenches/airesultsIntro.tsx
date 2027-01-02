// 获奖介绍：员工看到什么就改什么，想怎么改也能直接跟 AI 说。发布前自动存，发布后点保存才换给同事看。
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {DiscardChangesDialog,useUnloadGuard} from '../components/Interaction';
import {toast} from '../components/Toaster';
import {ArrowRight,Plus,X} from '../icons';
import {airSend,airWrite,useAir,type Case} from './airesultsData';
import {Figure,Scene} from './airesultsCase';
import {cx,errorText,Fold,kindId,kindList,kindName,Picks,useAct} from './airesultsKit';
import {Tell} from './airesultsParts';
import {blankStep,changes,docOf,newId,revert,revised,storyOf,targetOf,tidy,type Doc,type Revision,type Step} from './airesultsStoryDoc';
import {who as whoOf,type Ready,type Send} from './airesultsReviewParts';
import './airesultsMine.css';

const WHOLE=['overview','idea','reuse','pain','change'];
type Round={base:Doc;keys:string[];note:string};
/** 请 AI 按要求改这几处；没点到的由后端原样保留。 */
async function reviseDoc(id:string,doc:Doc,targets:string[],ask:string,signal:AbortSignal):Promise<{next:Doc;round:Round}>{
 const base=tidy(doc),result=await airSend<Revision>('POST',`/stories/${id}/revise`,{story:storyOf(base),targets:targets.map(key=>targetOf(base,key)),ask},signal),next=revised(base,result),keys=changes(base,next);
 return {next,round:{base,keys,note:result.missing||(keys.length?'':'AI 没有改动，换个说法再试')}};
}
const Grow=({value,label,mark,disabled,placeholder,onChange}:{value:string;label:string;mark?:boolean;disabled?:boolean;placeholder?:string;onChange:(text:string)=>void})=><textarea className={cx('aw-grow',mark&&'is-marked')} rows={1} aria-label={label} maxLength={1000} placeholder={placeholder} disabled={disabled} value={value} onChange={e=>onChange(e.target.value)}/>;

function IntroPane({id,name,who,start,locked,onChange,foot,onClose}:{id:string;name:string;who:string;start:Doc;locked:boolean;onChange:(doc:Doc)=>void;foot:(doc:Doc,working:boolean,close:()=>void)=>ReactNode;/** 返回 false 是先不关 */onClose:()=>void}){
 const [doc,setDoc]=useState(start),[work,setWork]=useState(false),[round,setRound]=useState<Round|null>(null),[note,setNote]=useState(''),[big,setBig]=useState(false),[scene,setScene]=useState(start.scenes[0]?.id??0),told=useRef(start),added=useRef(0),tell=useRef(onChange);tell.current=onChange;useAir();
 useEffect(()=>{if(told.current===doc)return;told.current=doc;tell.current(doc);},[doc]);
 const off=locked||work,mark=(key:string)=>!!round?.keys.includes(key),count=round?.keys.length??0;
 const put=(change:Partial<Doc>,...keys:string[])=>{setDoc(was=>({...was,...change}));setRound(was=>was&&{...was,keys:was.keys.filter(key=>!keys.includes(key))});};
 const step=(at:number,change:Partial<Step>)=>put({steps:doc.steps.map(x=>x.id===at?{...x,...change}:x)},`step:${at}`);
 const stopper=useRef<AbortController|null>(null);useEffect(()=>()=>stopper.current?.abort(),[]);
 const ask=async(say:string)=>{if(off)return false;const stop=new AbortController();stopper.current=stop;setWork(true);setNote('');
  try{const {next,round}=await reviseDoc(id,doc,WHOLE,say,stop.signal);if(stop.signal.aborted)return false;setDoc(next);setRound(round.keys.length?round:null);setNote(round.note);return true;}catch(error){if(!stop.signal.aborted)setNote(errorText(error));return false;}finally{setWork(false);}};
 const undo=()=>{const last=round!;setDoc(was=>last.keys.reduce((x,key)=>revert(x,last.base,key),was));setRound(null);setNote('');};
 const line=(label:string,input:ReactNode)=><div className="aw-l"><span>{label}</span>{input}</div>,grow=(key:'before'|'after'|'summary'|'pattern'|'watch',label:string,placeholder?:string)=><Grow label={label} value={doc[key]} mark={mark(key)} disabled={off} placeholder={placeholder} onChange={value=>put({[key]:value},key)}/>,area=(key:'summary'|'pattern'|'watch',label:string,placeholder?:string)=>line(label,grow(key,label,placeholder));
 const place=doc.scenes.find(x=>x.id===scene)??doc.scenes[0],fig=[doc.fig,doc.unit].filter(Boolean).join(' '),plain=(value:string)=>value.replace(/\|/g,'，').replace(/[/[\]]/g,'');
 const editScene=(at:number,change:Partial<Doc['scenes'][number]>,...keys:string[])=>put({scenes:doc.scenes.map(x=>x.id===at?{...x,...change}:x)},...keys);
 return <DialogPane label={`${name}，获奖介绍`} className="aw-d aw-mid rv-d rv-intro" busy={work} onClose={onClose} header={close=><><b title={name}>{name}</b><em>获奖介绍，同事会看到</em><span className="pane__gap"/><PaneClose onClick={close}/></>}>{close=><><div className="pane__body aw-body" tabIndex={-1}><div>
  <Scene kind={kindId(doc.kind)} className="is-hero"><small>{[kindName(doc.kind),who].filter(Boolean).join('，')}</small>{big?<input className="aw-in" autoFocus aria-label="一句话说省了多少" placeholder="比如 60 → 10 分钟" maxLength={60} value={fig} onChange={e=>put({fig:e.target.value,unit:''})} onBlur={()=>setBig(false)} onKeyDown={e=>{if(e.key==='Enter')setBig(false);}}/>:<button type="button" className="rv-big" disabled={off} title={off?undefined:'点一下就能改'} aria-label="改省了多少" onClick={()=>setBig(true)}>{fig?<Figure text={fig} note={doc.note}/>:<strong className="aw-fig is-text">{plain(doc.change||doc.after)||'还没写省了多少'}</strong>}</button>}</Scene>
  <div className="aw-turn"><div><small>原来</small>{grow('before','原来')}</div><ArrowRight size={18}/><div><small>现在</small>{grow('after','现在')}</div></div>
  <h4>怎么做</h4><ol className="rv-moves">{doc.steps.map(x=><li key={x.id} data-human={x.human||undefined} className={cx(mark(`step:${x.id}`)&&'is-marked')}><input autoFocus={x.id===added.current} aria-label="这一步做什么" placeholder="这一步做什么" maxLength={40} disabled={off} value={x.title||x.step} onChange={e=>step(x.id,{title:e.target.value})}/>{!locked&&<button type="button" className="is-x" aria-label={`删掉「${x.title||x.step||'这一步'}」`} disabled={off} onClick={()=>put({steps:doc.steps.filter(y=>y.id!==x.id)})}><X size={14}/></button>}<button type="button" disabled={off} title={off?undefined:'点一下换成'+(x.human?'AI 做':'人来做')} onClick={()=>step(x.id,{human:!x.human,icon:''})}>{x.human?'人来做':'AI 做'}</button></li>)}</ol>{!locked&&<button type="button" className="rv-add" disabled={off} onClick={()=>{const next=blankStep();added.current=next.id;put({steps:[...doc.steps,next]});}}><Plus size={16}/>加一步</button>}
  <Fold title="更多内容"><div>{line('属于哪一类',<Picks label="属于哪一类" on={doc.kind} disabled={off} options={kindList().map(value=>({id:value,label:kindName(value)}))} onPick={kind=>put({kind})}/>)}
   {line('封面上数字后面的小字',<input className={cx('aw-in',mark('note')&&'is-marked')} aria-label="封面上数字后面的小字" maxLength={200} disabled={off} value={doc.note} onChange={e=>put({note:e.target.value},'note')}/>)}
   {line('封面上的「原来」',<input className={cx('aw-in',mark('pain')&&'is-marked')} aria-label="封面上的原来" placeholder="不写就用上面的原来" maxLength={200} disabled={off} value={doc.pain} onChange={e=>put({pain:e.target.value},'pain')}/>)}{line('封面上的「现在」',<input className={cx('aw-in',mark('change')&&'is-marked')} aria-label="封面上的现在" placeholder="不写就用上面的现在" maxLength={200} disabled={off} value={doc.change} onChange={e=>put({change:e.target.value},'change')}/>)}
   {area('summary','怎么做到的','一句话说明')}{area('pattern','哪类工作能照着做')}{area('watch','要注意什么')}
   {doc.steps.length>0&&<><h4>每一步的说明</h4>{doc.steps.map(x=><div key={x.id} className="rv-three"><b>{x.title||x.step||'还没写'}</b>{([['step','叫什么，两三个字'],['tag','一句说明'],['value','用的是什么']] as const).map(([key,label])=><input key={key} className="aw-in" aria-label={`${x.title||x.step}，${label}`} placeholder={label} maxLength={40} disabled={off} value={x[key]} onChange={e=>step(x.id,{[key]:e.target.value})}/>)}</div>)}</>}
   <h4>换到别的工作怎么用</h4><div className="aw-picks" role="group" aria-label="换到哪个工作">{doc.scenes.map(x=><button key={x.id} type="button" aria-pressed={x.id===place?.id} className={cx(mark(`scene:${x.id}`)&&'is-marked')} onClick={()=>setScene(x.id)}>{x.name||'还没起名'}</button>)}{!locked&&<button type="button" disabled={off} onClick={()=>{const at=newId();put({scenes:[...doc.scenes,{id:at,name:'',cells:{}}]});setScene(at);}}>加一个</button>}</div>
    {place&&<>{line('哪个工作',<input className="aw-in" aria-label="哪个工作" maxLength={40} disabled={off} value={place.name} onChange={e=>editScene(place.id,{name:e.target.value},`scene:${place.id}`)}/>)}{doc.steps.map(x=><div key={x.id}>{line(x.title||x.step||'还没写',<input className={cx('aw-in',mark(`cell:${place.id}:${x.id}`)&&'is-marked')} aria-label={`${x.title||x.step}换成什么`} placeholder="不变" maxLength={60} disabled={off} value={place.cells[x.id]??''} onChange={e=>editScene(place.id,{cells:{...place.cells,[x.id]:e.target.value}},`cell:${place.id}:${x.id}`)}/>)}</div>)}
     {!locked&&<button type="button" className="rv-add" disabled={off} onClick={()=>put({scenes:doc.scenes.filter(x=>x.id!==place.id)})}><X size={16}/>去掉这个工作</button>}</>}</div></Fold>
  {!locked&&<div className="rv-talk">{(count>0||note)&&!work?<div className="rv-said" role="status">{count>0?<>改好了，标黄的是动过的{note&&`。${note}`}<button type="button" onClick={undo}>撤销 AI 改的</button></>:note}</div>:<div className="aw-picks">{['写短一点','让没用过的人也看得懂'].map(say=><button key={say} type="button" disabled={work} onClick={()=>void ask(say)}>{say}</button>)}</div>}
   <Tell placeholder="哪里要改，直接说" busy={work} onSay={ask} onStop={()=>stopper.current?.abort()}/></div>}</div></div>
  <footer className="aw-end">{foot(doc,work,close)}</footer></>}</DialogPane>;
}

/** 发布前，在成果评审里：改了就存，看过的打勾。 */
export function AwardIntro({row,winners,locked,send,onClose,onNext,onScore}:{row:Ready;winners:Ready[];locked:boolean;send:Send;onClose:()=>void;onNext:()=>void;/** 看这一项的评分 */onScore:()=>void}){
 const {review}=row,won=winners.some(x=>x.id===row.id),[start]=useState(()=>docOf(review.story,row.kinds[0]??'skill')),[sealed]=useState(!!review.story_confirmed_at);
 const latest=useRef(start),dirty=useRef(false),timer=useRef(0),queue=useRef<Promise<boolean>>(Promise.resolve(true)),[state,setState]=useState<''|'wait'|'failed'>(''),{busy,act}=useAct();
 // 一次只存一份，后一份等前一份存完，免得旧内容盖掉新的
 const put=(confirmed:boolean)=>{window.clearTimeout(timer.current);return queue.current=queue.current.then(async()=>{dirty.current=false;const ok=await send('PUT',`/reviews/${row.id}/story`,{...storyOf(latest.current),confirmed:confirmed||sealed&&latest.current===start});if(!ok)dirty.current=true;setState(dirty.current?ok?'wait':'failed':'');return ok;});};
 const leave=useRef(()=>{});leave.current=()=>{if(dirty.current)void put(false);};useEffect(()=>()=>leave.current(),[]);
 useUnloadGuard(state!=='');
 const seen=winners.filter(x=>x.review.story_confirmed_at).length,ok=!!review.story_confirmed_at&&!state,last=winners.filter(x=>!x.review.story_confirmed_at&&x.id!==row.id).length===0;
 return <IntroPane id={row.id} name={row.name} who={whoOf(row)} start={start} locked={locked} onClose={onClose}
  onChange={doc=>{latest.current=doc;dirty.current=true;setState('wait');window.clearTimeout(timer.current);timer.current=window.setTimeout(()=>void put(false),800);}}
  foot={(doc,working,close)=><><small role="status">{state==='wait'?'正在保存':state==='failed'?'没有保存，改一下再试':locked?'名单锁定了，要改先解锁':won?`看过 ${seen} / ${winners.length} 项`:'这一项没获奖，介绍留着备用'}</small><button type="button" className="aw-b" onClick={onScore}>看评分</button>{locked||!won||ok&&last?<button type="button" className="aw-b is-main" onClick={close}>好了</button>:<button type="button" className="aw-b is-main" disabled={working||!!busy||!doc.before.trim()||!doc.after.trim()} onClick={()=>void act('ok','没有保存',async()=>{if(ok||await put(true))onNext();})}>{last?'没问题':'没问题，看下一项'}</button>}</>}/>;
}

/** 发布后，在案例库里：点保存才换给同事看。 */
export function CaseIntro({c,onClose}:{c:Case;onClose:()=>void}){
 const {state}=useAir(),[start]=useState(()=>docOf({main_kind:Object.keys(state.kinds).find(key=>state.kinds[key]===c.mainKind),before_text:c.before,after_text:c.after,playbook:c.playbook},'skill')),[saved]=useState(()=>JSON.stringify(storyOf(start))),[doc,setDoc]=useState(start),[leaving,setLeaving]=useState(false),[turn,setTurn]=useState(0),{busy,act}=useAct();
 const changed=JSON.stringify(storyOf(doc))!==saved;useUnloadGuard(changed);
 return <><IntroPane key={turn} id={c.id} name={c.name} who={[c.owner,c.dept].filter(Boolean).join(' · ')} start={doc} locked={false} onChange={setDoc} onClose={()=>{if(changed){setTurn(n=>n+1);setLeaving(true);}else onClose();}}
   foot={(_,working)=><><small>保存后同事看到的就是新的</small><button type="button" className="aw-b is-main" disabled={working||!!busy||!changed||!doc.before.trim()||!doc.after.trim()} onClick={()=>void act('save','没有保存',async()=>{await airWrite('PUT',`/cases/${c.id}/story`,storyOf(doc));toast('保存了，同事看到的已经更新');onClose();})}>{busy?'正在保存':'保存'}</button></>}/>
  {leaving&&<DiscardChangesDialog title="介绍的修改没有保存" description="关掉就回到同事现在看到的样子。" cancelLabel="接着改" confirmLabel="不保存" onCancel={()=>setLeaving(false)} onDiscard={onClose}/>}</>;
}
