// 提报表单：先说一句，AI 填好；左边是写好的内容，点哪里改哪里，右边只问还缺的。
import {useCallback,useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {LibraryIcon} from '../components/FileIcons';
import {useUnloadGuard} from '../components/Interaction';
import {MoreMenu} from '../components/MoreMenu';
import {Panel,PanelButtons} from '../components/Pop';
import {useSheetMode} from '../components/sheet';
import {sizeText} from '../chat/fileFacts';
import {ArrowRight,ArrowUp,Check,Image as Picture,Plus,X} from '../icons';
import {Art} from './airesultsArt';
import {Figure} from './airesultsCase';
import {airGet,createSubmission,loadAir,periodLabel,removeAttachment,submitSubmission,updateSubmission,uploadAttachment,type AirAttachment,type AirFields,type AirPeriod,type AirState,type AirSubmission} from './airesultsData';
import {codeText,cx,errorText,fileOf,Fold,glyphOf,kindList,kindShort,Picks,useFiles} from './airesultsKit';
import {joinUsage,scopePick,splitUsage} from './airesultsItem';
import './airesultsMine.css';

/* 表单里的一个附件：att 是已经传好的，file 是还没传的 */
type FormFile={key:string;name:string;size:number;image:boolean;att?:AirAttachment;file?:File;url?:string};
type Role='file'|'proof';
type Person={id:string;name:string};
/** 表单里的一样。ask 是打开时还缺的几样，放在右边问，填上了也不挪走。 */
export type Part='name'|'problem'|'usage'|'saved'|'kinds'|'effect'|'scope'|'file'|'proof';
export type Form={key:number;id?:string;code?:string|null;sent:boolean;lead:boolean;name:string;kinds:string[];problem:string;usage:string;saved:string;effect:string[];scope:string;note:string;partners:Person[];file:FormFile[];proof:FormFile[];gone:AirAttachment[];
 /** 由一句话填出来的 */said?:boolean;/** 自己填：全部摊开 */self?:boolean;ask:Part[];/** 先定位到哪一样 */to?:Part;/** 打开时的样子 */was:string};
let serial=0;
export const snap=(f:Form)=>JSON.stringify([f.name,f.kinds,f.problem,f.usage,f.saved,f.effect,f.scope,f.note,f.partners.map(x=>x.id),f.file.map(x=>x.key),f.proof.map(x=>x.key)]);
type Fields=Omit<Form,'was'|'ask'|'key'>;
const fresh=(f:Fields):Form=>{const form:Form={...f,key:++serial,ask:[],was:''};form.ask=lackingParts(form);return form;},seal=(f:Form):Form=>({...f,was:snap(f)});
const EMPTY:Fields={sent:false,lead:true,name:'',kinds:[],problem:'',usage:'',saved:'',effect:[],scope:'',note:'',partners:[],file:[],proof:[],gone:[]};
export const blankForm=()=>seal(fresh({...EMPTY,self:true}));
export const formOf=(m:AirSubmission,to?:Part):Form=>{const {now,saved}=splitUsage(m.usage),files=(role:Role)=>m.attachments.filter(a=>a.role===role).map(a=>({key:a.id,name:a.filename,size:a.size,image:a.image,att:a}));
 return seal(fresh({id:m.id,code:m.code,sent:m.status==='submitted',lead:m.lead!==false,name:m.name,kinds:m.kinds,problem:m.problem,usage:now,saved,effect:m.effect.split('、').filter(Boolean),scope:m.reuse_scope,note:m.scope_note,partners:m.partners,file:files('file'),proof:files('proof'),gone:[],to}));};
export const TOTAL=9;
const proofName=(scope:string)=>scope==='self'?'能证明的材料':'同事在用的截图';
export const partName=(part:Part,scope:string)=>({name:'叫什么',problem:'原来怎么做',usage:'现在怎么做',saved:'省了多少',kinds:'类型',effect:'好处',scope:'谁在用',file:'成果文件',proof:proofName(scope)} as Record<Part,string>)[part];
const lackingParts=(f:Form):Part[]=>([[!f.name.trim(),'name'],[!f.problem.trim(),'problem'],[!f.usage.trim(),'usage'],[!f.saved.trim()&&!f.sent,'saved'],[!f.kinds.length,'kinds'],[!f.effect.length,'effect'],[!f.scope,'scope'],[!f.file.length,'file'],[!f.proof.length,'proof']] as [boolean,Part][]).filter(row=>row[0]).map(row=>row[1]);
export const lacking=lackingParts;
export const blankish=(f:Form)=>!(f.name.trim()||f.problem.trim()||f.usage.trim()||f.saved.trim()||f.file.length||f.proof.length);

/** 从一句话里认出名称、原来、现在和省了多少；认不出的留空。 */
export function parseSaid(text:string,state:Pick<AirState,'effects'|'reuse_scopes'>):Form{
 const DIGITS='一二三四五六七八九',Q='(?:\\d+(?:\\.\\d+)?|半|[一二两三四五六七八九十]+)\\s*个?(?:半小时|分钟|小时|天|周|个月|份|次)';
 const digit=(c:string)=>DIGITS.indexOf(c.replace('两','二'))+1,number=(s:string)=>s==='十'?'10':s.startsWith('十')?String(10+digit(s[1])):s.includes('十')?String(digit(s[0])*10+(s[2]?digit(s[2]):0)):String(digit(s));
 const tidy=(s:string)=>s.replace(/[一二两三四五六七八九十]+/,number).replace(/(\d)个半小时/,'$1 个半小时').replace(/(\d)个?(?=分钟|小时|天|周|份|次)/,'$1 ').replace(/\s+/,' '),list=(s='')=>(s.match(new RegExp(Q,'g'))??[]).map(tidy);
 // 「一天要 50 分钟」里的「一天」说的是多久做一回，不是花了多久
 const often=/^1 ?(?:天|周|个月|份|次)$/,clock=(s:string)=>/[份次]$/.test(s)?s.slice(-1):'时间',spent=(list:string[])=>{const real=list.filter(x=>!often.test(x));return real.length?real:list;};
 const all=(s:string)=>{const many=list(s).length>1;return s.replace(new RegExp(Q,'g'),x=>many&&/^一/.test(x)&&often.test(tidy(x))?x:tidy(x)).replace(/([\u4e00-\u9fa5])(?=\d)/g,'$1 ').trim();};
 const change=text.match(new RegExp(`从(${Q})(?:变成|变为|降到|减到|缩到|到|变)(${Q})`)),before=text.match(/(?:原来|以前|之前)([^，。；]+)/)?.[1],after=text.match(/现在([^，。；]+)/)?.[1];
 const [old,now]=change?[change[1],change[2]].map(tidy):(()=>{const b=spent(list(before)),a=spent(list(after)),rest=spent(list(text)),y=a[0]??(rest.length>1?rest.at(-1):undefined);if(!y)return [b[0]??rest[0],undefined];const pool=(b.length?b:rest.filter(x=>x!==y)),x=pool.find(n=>clock(n)===clock(y))??pool[0];return x?[x,y]:[y,undefined];})();
 const name=(text.split(/[，。；]/)[0]??'').replace(/从.+$/,'').replace(/^我?(?:们)?/,'').replace(/^(和|跟|同|与).{1,8}?(一起|一块)/,'').replace(/^用 ?AI ?/,'用 AI ').trim().slice(0,40);
 const kind=/助手|智能体/.test(text)?'agent':/资料库|知识库|话术|题库/.test(text)?'knowledge':/系统|小程序/.test(text)?'app':/自动|每天|定时/.test(text)?'automation':'skill',scopes=Object.keys(state.reuse_scopes);
 const scope=/公司/.test(text)?scopes.at(-1):/别的中心|其他中心/.test(text)?scopes[3]:/别的部门|其他部门/.test(text)?scopes[2]:/小组|部门|个人|同事/.test(text)?scopes[1]:'';
 return {...fresh({...EMPTY,name,kinds:[kind],problem:before?all(before):change?`每次要 ${tidy(change[1])}`:'',usage:after?all(after):change?`只要 ${tidy(change[2])}`:'',saved:old&&now?`${old} → ${now}`:old??'',effect:state.effects.slice(0,1),scope:scope??'',said:true}),was:''};
}

/** 依次存文字、删拿掉的附件、传新的；做完一步记一步，断了可以接着来。返回最新的一份。 */
export async function saveForm(f:Form,submit:boolean,step:(text:string)=>void):Promise<AirSubmission>{
 const fields:AirFields={name:f.name.trim(),kinds:f.kinds,problem:f.problem.trim(),usage:joinUsage(f.usage,f.saved),effect:f.effect.join('、'),reuse_scope:f.scope,scope_note:f.note.trim(),...(f.lead&&{partners:f.partners.map(x=>x.id)})};
 let latest=f.id?await updateSubmission(f.id,fields):await createSubmission(fields);const id=f.id=latest.id;f.code=latest.code;
 const drop=async(a:AirAttachment)=>{latest=await removeAttachment(id,a.id);f.gone=f.gone.filter(x=>x.id!==a.id);},held:AirAttachment[]=[];
 // 已提交的每类至少留一个：全部换掉时先留一个旧的，新的传完再删
 for(const role of ['file','proof'] as const){const gone=f.gone.filter(a=>a.role===role),hold=f.sent&&gone.length>0&&!f[role].some(x=>x.att);if(hold)held.push(gone[0]);for(const a of hold?gone.slice(1):gone)await drop(a);}
 const pending=(['file','proof'] as const).flatMap(role=>f[role].filter(x=>x.file).map(item=>({role,item})));
 for(const [i,{role,item}] of pending.entries()){step(`正在上传 ${i+1} / ${pending.length}`);const att=await uploadAttachment(id,role,item.file!);f[role]=f[role].map(x=>x===item?{...x,key:att.id,att,file:undefined}:x);}
 for(const a of held)await drop(a);
 if(pending.length)await loadAir();
 if(submit&&!f.sent){step('正在提交');latest=await submitSubmission(id);}
 return latest;
}

const KIND_NOTES:Record<string,string>={skill:'在 AI 助手里说一句话或给文件，按固定步骤做出结果',automation:'到点、有新数据或点一下就自动跑完',app:'有自己的界面，打开就能用',knowledge:'整理好的一类资料，提问或搜索找答案',agent:'设定好角色的 AI 助手，可以反复追问'};
const filesIn=(picked:File[],have:number,limits:AirState['limits']):{ok:FormFile[];note:string}=>{
 const notes:string[]=[],ok:FormFile[]=[],mb=Math.floor(limits.file_bytes/1000000);let room=limits.files_per_role-have;
 for(const file of picked){const dot=file.name.lastIndexOf('.'),ext=dot<0?'':file.name.slice(dot).toLowerCase();
  if(!limits.extensions.includes(ext))notes.push(`「${file.name}」这种类型放不了，可以放 ${limits.extensions.map(x=>x.slice(1)).join('、')}`);else if(!file.size)notes.push(`「${file.name}」是空的`);else if(file.size>limits.file_bytes)notes.push(`「${file.name}」超过 ${mb} MB`);else if(room<=0)notes.push(`最多 ${limits.files_per_role} 个，「${file.name}」没有放进来`);
  else{room--;const image=file.type.startsWith('image/');ok.push({key:`new-${++serial}`,name:file.name,size:file.size,image,file,url:image?URL.createObjectURL(file):undefined});}}
 return {ok,note:notes.join('；')};
};
function Files({title,hint,picture,list,limits,onAdd,onRemove,onView,disabled}:{title:string;hint:string;picture?:boolean;list:FormFile[];limits:AirState['limits'];onAdd:(files:FormFile[])=>void;onRemove:(file:FormFile)=>void;onView:(file:FormFile)=>void;disabled:boolean}){
 const input=useRef<HTMLInputElement>(null),[note,setNote]=useState(''),[over,setOver]=useState(false);
 const add=(picked:File[])=>{const {ok,note:why}=filesIn(picked,list.length,limits);setNote(why);if(ok.length)onAdd(ok);};
 return <div className="aw-fl" data-over={over||undefined} onDragOver={e=>{e.preventDefault();setOver(true);}} onDragLeave={()=>setOver(false)} onDrop={e=>{e.preventDefault();setOver(false);if(!disabled)add([...e.dataTransfer.files]);}}>
  {list.map(file=><div key={file.key} title={`${file.name}，${sizeText(file.size)}`}><button type="button" disabled={!file.att&&!file.url} onClick={()=>onView(file)}><LibraryIcon name={glyphOf(file.name)} size={20}/><span>{file.name}</span></button><button type="button" disabled={disabled} aria-label={`拿掉${file.name}`} onClick={()=>{setNote('');onRemove(file);}}><X size={16}/></button></div>)}
  {list.length?<button type="button" className="aw-fl__more" disabled={disabled} onClick={()=>input.current?.click()}><Plus size={16}/>再加一个</button>
   :<button type="button" className="aw-drop" disabled={disabled} onClick={()=>input.current?.click()}>{picture?<Picture size={22}/>:<Plus size={18}/>}{hint}</button>}
  {note?<p role="alert">{note}</p>:picture&&!list.length&&<p>客户、价格、账号密码先遮住</p>}
  <input ref={input} type="file" hidden multiple accept={limits.extensions.join(',')} aria-label={title} onChange={e=>{add([...(e.target.files??[])]);e.target.value='';}}/></div>;
}

/** 选一起做的人：先列同部门的，也能搜。 */
function Partners({value,onChange,onClose}:{value:Person[];onChange:(people:Person[])=>void;onClose:()=>void}){
 const [find,setFind]=useState(''),[found,setFound]=useState<(Person&{department:string})[]|null>(null);
 useEffect(()=>{const gone=new AbortController(),timer=setTimeout(()=>{airGet<(Person&{department:string})[]>(`/colleagues?q=${encodeURIComponent(find.trim())}`,gone.signal).then(setFound,()=>{if(!gone.signal.aborted)setFound([]);});},find?220:0);return()=>{clearTimeout(timer);gone.abort();};},[find]);
 const rows=found&&[...value.filter(x=>!find.trim()&&!found.some(y=>y.id===x.id)).map(x=>({...x,department:''})),...found],on=(id:string)=>value.some(x=>x.id===id);
 return <Panel title="和谁一起做的" width={340} className="aw-pop" onClose={onClose}><input className="aw-in" placeholder="搜姓名或部门" aria-label="搜同事" value={find} onChange={e=>setFind(e.target.value)}/>
  <div className="aw-picks" role="group" aria-label="同事">{rows?.map(row=><button key={row.id} type="button" title={row.department} aria-pressed={on(row.id)} disabled={!on(row.id)&&value.length>=10} onClick={()=>onChange(on(row.id)?value.filter(x=>x.id!==row.id):[...value,{id:row.id,name:row.name}])}>{row.name}{rows.filter(x=>x.name===row.name).length>1&&row.department&&`，${row.department}`}</button>)}
   {rows&&!rows.length&&<span className="aw-n0">{find.trim()?'没有找到':'搜一下同事的名字'}</span>}</div>
  <PanelButtons><button type="button" className="is-main" onClick={onClose}>好了</button></PanelButtons></Panel>;
}

const Grow=({label,hint,value,max,onChange,className,auto}:{label:string;hint:string;value:string;max:number;onChange:(text:string)=>void;className?:string;auto?:boolean})=><textarea rows={1} className={cx('aw-grow',className)} aria-label={label} placeholder={hint} maxLength={max} autoFocus={auto} value={value} onChange={e=>onChange(e.target.value)}/>;
/** 两个名称说的像不像同一件事：去掉标点和「用 AI」以后，一个包含另一个，或者大半相同。 */
export function alike(a:string,b:string):boolean{
 const [x,y]=[a,b].map(s=>s.toLowerCase().replace(/用\s*ai/g,'').replace(/[^\p{L}\p{N}]/gu,''));if(Math.min(x.length,y.length)<3)return false;
 if(x.includes(y)||y.includes(x))return true;
 const pairs=(s:string)=>new Set(Array.from({length:s.length-1},(_,i)=>s.slice(i,i+2))),p=pairs(x),q=pairs(y);
 return [...p].filter(z=>q.has(z)).length*2/(p.size+q.size)>=.6;
}
export function FormPane({waiting=[],form,onForm,state,period,autoFailed,onHold,onClose,onDone,onDelete}:{/** 上一期还在评审的，名称像就提醒一句 */waiting?:{name:string;label:string}[];form:Form;onForm:(form:Form)=>void;state:AirState;period:AirPeriod;/** 自动存的草稿没存上 */autoFailed:boolean;/** 等自动存的那一下做完，拿到草稿的编号 */onHold:(form:Form)=>Promise<Form>;
 /** 关掉时把没存的交回去 */onClose:(form:Form|null)=>void;onDone:(m:AirSubmission,sent:boolean)=>void;onDelete?:()=>void}){
 const [busy,setBusy]=useState(''),[error,setError]=useState(''),[view,open]=useFiles(),[editing,setEditing]=useState<Part|''>(''),[choosing,setChoosing]=useState(false),settled=useRef(false),box=useRef<HTMLDivElement>(null),phone=useSheetMode();
 const missing=lacking(form),set=(next:Partial<Form>)=>{setError('');onForm({...form,...next});},off=!!busy;
 useUnloadGuard(snap(form)!==form.was);
 const to=form.to;
 // 从卡片上点「还差哪一样」进来，直接落到那一样
 useLayoutEffect(()=>{if(!to)return;const timer=setTimeout(()=>{const at=box.current?.querySelector<HTMLElement>(`[data-part=${to}]`);if(!at)return;at.scrollIntoView({block:'center'});at.dataset.flash='';setTimeout(()=>{delete at.dataset.flash;},1400);if(!phone)at.querySelector<HTMLElement>('input:not([hidden]),textarea')?.focus({preventScroll:true});},240);return()=>clearTimeout(timer);},[to,phone]);
 const twin=form.sent?undefined:waiting.find(x=>alike(x.name,form.name)),warn=twin&&<p className="aw-ai aw-twin" role="status">「{twin.name}」{twin.label}报过，还在评审。有新进展可以接着报。</p>;
 const flip=<T,>(list:T[],value:T)=>list.includes(value)?list.filter(x=>x!==value):[...list,value];
 const save=async(close:()=>void)=>{if(busy)return;setBusy('正在保存');setError('');const next={...await onHold(form)};
  try{const was=form.sent,m=await saveForm(next,true,setBusy);settled.current=true;setBusy('');close();onDone(m,was);}catch(e){onForm({...next});setError(errorText(e));setBusy('');void loadAir();}};
 const files=(role:Role)=><Files title={partName(role,form.scope)} hint={role==='file'?'加做出来的文件':form.scope==='self'?'放一份能证明的材料':'放一张截图'} picture={role==='proof'} list={form[role]} limits={state.limits} disabled={off} onAdd={added=>set({[role]:[...form[role],...added]})} onRemove={file=>set({[role]:form[role].filter(x=>x!==file),gone:file.att?[...form.gone,file.att]:form.gone})}
  onView={file=>{const of=(x:FormFile)=>x.att?fileOf(x.att):{id:x.key,name:x.name,size:x.size,image:true,src:x.url!};open(of(file),form[role].filter(x=>x.att||x.url).map(of));}}/>;
 const field=(part:Part,auto=false):ReactNode=>{switch(part){
  case 'name':return <input className="aw-in" aria-label="叫什么" maxLength={40} placeholder="一句话说清是什么" autoFocus={auto} value={form.name} onChange={e=>set({name:e.target.value})}/>;
  case 'problem':return <Grow className="is-box" label="原来怎么做" hint="花多少时间、常出什么错" max={5000} auto={auto} value={form.problem} onChange={problem=>set({problem})}/>;
  case 'usage':return <Grow className="is-box" label="现在怎么做" hint="AI 做哪几步，人做哪几步" max={4900} auto={auto} value={form.usage} onChange={usage=>set({usage})}/>;
  case 'saved':return <input className="aw-in" aria-label="省了多少" maxLength={40} placeholder="比如 60 分钟 → 10 分钟" autoFocus={auto} value={form.saved} onChange={e=>set({saved:e.target.value})} onKeyDown={e=>{if(auto&&e.key==='Enter'&&!e.nativeEvent.isComposing)setEditing('');}} onBlur={()=>{if(auto&&form.saved.trim())setEditing('');}}/>;
  case 'kinds':return <><Picks label="类型" disabled={off} on={form.kinds} onPick={id=>set({kinds:flip(form.kinds,id)})} options={kindList().map(id=>({id,label:<span title={KIND_NOTES[id]}>{kindShort(id)}</span>}))}/><Fold title="五种类型怎么选"><dl className="aw-kinds">{kindList().map(id=><div key={id}><dt>{kindShort(id)}</dt><dd>{KIND_NOTES[id]}</dd></div>)}</dl></Fold></>;
  case 'effect':return <Picks label="好处" disabled={off} on={form.effect} onPick={id=>set({effect:flip(form.effect,id)})} options={state.effects.map(id=>({id,label:id}))}/>;
  case 'scope':return <><Picks label="谁在用" disabled={off} on={form.scope} onPick={scope=>set({scope})} options={Object.entries(state.reuse_scopes).map(([id,label])=>({id,label:scopePick(id,label)}))}/>{form.scope&&form.scope!=='self'&&<input className="aw-in" aria-label="谁在用、用在什么事上" maxLength={200} placeholder="谁在用、用在什么事上、用了多久" value={form.note} onChange={e=>set({note:e.target.value})}/>}</>;
  default:return files(part);}};
 const title=(part:Part)=>part==='kinds'||part==='effect'?`${partName(part,form.scope)}，可以多选`:partName(part,form.scope);
 const ask=(part:Part)=><div key={part} className="aw-askq" data-part={part}><h4>{title(part)}</h4>{field(part)}</div>;
 const names=form.partners.map(x=>x.name).join('、'),add=(text:string)=><button type="button" className="aw-plus" disabled={off} onClick={()=>setChoosing(true)}><Plus size={16}/>{text}</button>;
 const team=form.lead?<>{form.partners.length>0&&<div className="aw-picks">{form.partners.map(x=><button key={x.id} type="button" disabled={off} aria-label={`去掉${x.name}`} onClick={()=>set({partners:form.partners.filter(y=>y.id!==x.id)})}>{x.name}<X size={14}/></button>)}</div>}{add(form.partners.length||!form.self?'加同事':'加同事，没有就不选')}
   {form.partners.length>0&&<p>提交后会告诉{names}，也能看和改。获奖了奖金平分，PBC 加给提报人。</p>}</>:<p>{names}，由提报人来改</p>;
 const asked=(part:Part)=>form.ask.includes(part);
 const line=(part:Part,text:ReactNode)=>!asked(part)&&<div data-part={part}><small>{part==='proof'?'证明材料':partName(part,form.scope)}</small><div>{editing===part?field(part):<button type="button" className="aw-edit" disabled={off} onClick={()=>setEditing(part)}>{text}</button>}</div></div>;
 const fileNames=(role:Role)=>form[role].length?form[role].map(x=>x.name).join('、'):'加一个';
 return <><DialogPane label={form.sent?'修改提报':'提报成果'} className={cx('aw-d aw-mid aw-fm',form.self&&'is-self')} busy={off} onClose={()=>onClose(settled.current?null:form)} header={close=><><b>{form.sent?'修改提报':'提报成果'}</b><em>{periodLabel(period.id)}</em><span className="pane__gap"/>{onDelete&&<MoreMenu label="更多操作" options={[{value:'delete',label:'删除草稿',icon:<X size={20}/>}]} onSelect={()=>{settled.current=true;close();onDelete();}}/>}<PaneClose onClick={close}/></>}>
  {close=><><div ref={box} className="pane__body aw-body" tabIndex={-1}>
   {form.self?<><div className="aw-form">
     <div data-part="name"><span>叫什么</span>{field('name')}</div>{warn}<div className="aw-duo"><div data-part="problem"><span>原来怎么做</span>{field('problem')}</div><div data-part="usage"><span>现在怎么做</span>{field('usage')}</div></div>
     {(['saved','kinds','effect'] as const).map(part=><div key={part} data-part={part}><span>{title(part)}</span>{field(part)}</div>)}</div>
     <div className="aw-side">{(['scope','file','proof'] as const).map(ask)}<div className="aw-askq"><h4>一起做的</h4>{team}</div></div></>
   :<><div className={cx('aw-side',!missing.length&&'is-ok')}><h3>{missing.length?`还差 ${missing.length} 样`:<><Check size={20}/>都填好了</>}</h3>{form.ask.length?form.ask.map(ask):<p>点{phone?'下面':'左边'}的字就能改。</p>}</div>
    <div className="aw-sheet">{warn}
     {!asked('name')&&<input className="aw-title0" aria-label="叫什么" maxLength={40} value={form.name} onChange={e=>set({name:e.target.value})}/>}
     {!(asked('problem')&&asked('usage'))&&<div className="aw-turn"><div><small>原来</small>{asked('problem')?<p>{form.problem.trim()||'还没写'}</p>:<Grow label="原来怎么做" hint="花多少时间、常出什么错" max={5000} value={form.problem} onChange={problem=>set({problem})}/>}</div><ArrowRight size={18}/><div><small>现在</small>{asked('usage')?<p>{form.usage.trim()||'还没写'}</p>:<Grow label="现在怎么做" hint="AI 做哪几步，人做哪几步" max={4900} value={form.usage} onChange={usage=>set({usage})}/>}</div></div>}
     {!asked('saved')&&<div className="aw-gain">{editing==='saved'||!form.saved.trim()?field('saved',editing==='saved'):<button type="button" className="aw-edit" disabled={off} aria-label="改省了多少" onClick={()=>setEditing('saved')}><Figure text={form.saved}/></button>}</div>}
     <div className="aw-rows">{line('kinds',form.kinds.map(kindShort).join('、')||'选一个')}{line('effect',form.effect.join('、')||'选一个')}{line('scope',[form.scope&&scopePick(form.scope,state.reuse_scopes[form.scope]),form.note].filter(Boolean).join('，')||'选一个')}{line('file',fileNames('file'))}{line('proof',fileNames('proof'))}
      {(form.lead||names)&&<div><small>一起做的</small><div>{team}</div></div>}</div></div></>}
  </div><footer className="aw-end"><small role="status" data-bad={!!error||undefined}>{error||busy||(form.sent||!missing.length?'截止前都能改':autoFailed?'草稿还没存上，关掉时再存一次':'随时自动存成草稿')}</small><button type="button" className={cx('aw-b',!missing.length&&'is-main')} disabled={off||missing.length>0} onClick={()=>void save(close)}>{form.sent?'保存修改':'提交'}</button></footer></>}</DialogPane>{view}{choosing&&<Partners value={form.partners} onChange={partners=>set({partners})} onClose={()=>setChoosing(false)}/>}</>;
}

/** 第一步：说一句就行，也能自己填。 */
export function NewPane({period,limits,onSay,onSelf,onClose}:{period:AirPeriod;limits:AirState['limits'];onSay:(text:string,files:FormFile[])=>void;onSelf:(text:string,files:FormFile[])=>void;onClose:()=>void}){
 const [text,setText]=useState(''),[files,setFiles]=useState<FormFile[]>([]),[note,setNote]=useState(''),input=useRef<HTMLInputElement>(null),area=useRef<HTMLTextAreaElement>(null),phone=useSheetMode();
 useEffect(()=>{if(!phone)area.current?.focus();},[phone]);
 const then=(close:()=>void,next:(text:string,files:FormFile[])=>void)=>{close();setTimeout(()=>next(text.trim(),files),190);};
 return <DialogPane label="提报成果" className="aw-d aw-mid aw-new" onClose={onClose} header={close=><><b>提报成果</b><em>{periodLabel(period.id)}</em><span className="pane__gap"/><PaneClose onClick={close}/></>}>
  {close=><><div className="pane__body aw-body" tabIndex={-1}><h2>你用 AI 解决了什么？</h2>
   <div className="aw-say0"><textarea ref={area} rows={3} maxLength={2000} aria-label="你用 AI 解决了什么" placeholder="比如：我用 AI 核对样品清单，原来要 60 分钟，现在只要 10 分钟" value={text} onChange={e=>setText(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();if(text.trim())then(close,onSay);}}}/>
    {files.length>0&&<div className="aw-up">{files.map(file=><span key={file.key} className="aw-file"><LibraryIcon name={glyphOf(file.name)} size={20}/><b>{file.name}</b><button type="button" aria-label={`拿掉${file.name}`} onClick={()=>setFiles(list=>list.filter(x=>x!==file))}><X size={14}/></button></span>)}</div>}
    <div><button type="button" aria-label="加做出来的文件" title="加做出来的文件" onClick={()=>input.current?.click()}><Plus size={20}/></button><button type="button" className="is-go" aria-label="让 AI 填好" title="让 AI 填好" disabled={!text.trim()} onClick={()=>then(close,onSay)}><ArrowUp size={18}/></button></div></div>
   {note&&<p className="aw-note" role="alert">{note}</p>}
   <input ref={input} type="file" hidden multiple accept={limits.extensions.join(',')} aria-label="做出来的文件" onChange={e=>{const got=filesIn([...(e.target.files??[])],files.length,limits);setNote(got.note);setFiles(list=>[...list,...got.ok]);e.target.value='';}}/></div>
   <footer className="aw-end"><small>AI 帮你填好，你再看一遍</small><button type="button" className="aw-b" onClick={()=>then(close,onSelf)}>自己填</button></footer></>}</DialogPane>;
}

export function DonePane({m,until,onAgain,onClose}:{m:AirSubmission;until:string;onAgain:()=>void;onClose:()=>void}){
 const again=useRef(false),leave=useCallback(()=>{onClose();if(again.current)onAgain();},[onAgain,onClose]);
 return <DialogPane label="交上了" className="aw-d aw-mid aw-sent" onClose={leave} header={()=>null}>{close=><><div className="pane__body" tabIndex={-1}><div className="aw-scene"><Art kind={m.kinds[0]??''}/></div><h2>交上了</h2><p>{m.name}，{codeText(m.code)}</p><small>{until}前都能改，评完会通知你</small></div>
  <footer className="aw-end"><button type="button" className="aw-b" onClick={()=>{again.current=true;close();}}>再提报一项</button><button type="button" className="aw-b is-main" autoFocus onClick={close}>好了</button></footer></>}</DialogPane>;
}
