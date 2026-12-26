// 同事从企业微信点开的核实页：谁在问、问什么；同事选用没用过、答一句，提报人本人只答一句，都可以附材料。提交就走，评完之前还能改。业务说明见 docs/business/AI成果共享.md。
import {lazy,Suspense,useCallback,useEffect,useRef,useState,useSyncExternalStore,type DragEvent} from 'react';
import {Check,ChevronRight,CircleHelp,FileText,FileUp,Paperclip,PenLine,X} from 'lucide-react';
import ImagePreview from '../chat/ImagePreview';
import {BrandMark} from '../components/BrandMark';
import {toast} from '../components/Toaster';
import {EmptyState,WorkbenchLoading} from '../components/WorkbenchLayout';
import {airGet,airSend,checkFileUrl,checkPictureUrl,shortTime,uploadCheckFile,type AirMine,type AirState,type AirSubmission,type AskedDetail,type SentFile} from './airesultsData';
import {errText} from './airesultsReviewParts';
import './airesults.css';
import './airesultsFinal.css';
import './airesultsReply.css';

/** 和「我的提报」、评审人看提报同一个侧栏，点开时才加载。 */
const MinePreview=lazy(()=>import('./airesultsSubmit').then(module=>({default:module.MinePreview})));

type Answer='using'|'used'|'never';
type Page={name:string;owner_name:string;/** 提报人写的「解决了什么工作问题」，帮收到的人想起是哪件事。 */about:string;/** 我就是提报人。 */own:boolean;/** 测试消息，填了不记。 */test:boolean;/** own 只有一个问题和回答框；peer 先选用没用过。 */form:'own'|'peer';ask:string;/** 问同事时，回答框上面那句。 */detail:string;sent_name:string;sent_at:string;/** 问的是哪几位同事在用，回答要写名字。 */who:boolean;
 answers:Record<Answer,string>;closed:boolean;limits:{file_bytes:number;extensions:string[]};mine:{answer:Answer|'';note:string;replied_at:string;files:SentFile[]}|null};
/** 页面上的一份材料：id 是传好以后才有的，url 是刚选的图片在本机的预览。 */
type Item={key:string;id?:string;name:string;size:number;image:boolean;merged:boolean;url?:string};
const ORDER:Answer[]=['using','used','never'];
const sizeOf=(bytes:number)=>bytes>=1048576?`${(bytes/1048576).toFixed(1)} MB`:`${Math.max(1,Math.round(bytes/1024))} KB`;
const saved=(file:SentFile):Item=>({key:file.id,id:file.id,name:file.filename,size:file.size,image:file.image,merged:file.merged});
let seq=0;
/** 用鼠标的电脑：可以拖文件进来，说明和材料也一开始就摆出来；两栏还是一栏由样式按窗口宽度定。 */
const MOUSE='(hover: hover) and (pointer: fine)';
const onMouse=(run:()=>void)=>{const query=matchMedia(MOUSE);query.addEventListener('change',run);return()=>query.removeEventListener('change',run);};
const useMouse=()=>useSyncExternalStore(onMouse,()=>matchMedia(MOUSE).matches);

/** 材料列表：图片点开看大图；onRemove 给了才能删，已经并入成果的不能删。 */
function Files({list,srcOf,onZoom,onRemove}:{list:Item[];srcOf:(item:Item)=>string|undefined;onZoom:(src:string)=>void;onRemove?:(item:Item)=>void}){
 return <ul className="air-files rp-files">{list.map(item=>{const src=srcOf(item);return <li key={item.key} className={item.image&&src?'has-thumb':undefined}>
  {item.image&&src?<button type="button" className="air-files__thumb" aria-label={`预览 ${item.name}`} onClick={()=>onZoom(src)}><img src={src} alt=""/></button>:<FileText size={16} strokeWidth={1.75} aria-hidden="true"/>}
  <span><strong>{item.name}</strong><small>{item.id?item.merged?'已放进成果材料':<span className="num">{sizeOf(item.size)}</span>:'正在上传…'}</small></span>
  {onRemove&&item.id&&!item.merged&&<button type="button" className="icon-button" aria-label={`移除 ${item.name}`} onClick={()=>onRemove(item)}><X size={16} strokeWidth={1.75} aria-hidden="true"/></button>}</li>;})}</ul>;
}

/** title 是页面大标题，用到这一页的功能可以传自己的。 */
export default function ReplyEntry({id,title='信息收集'}:{id:string;title?:string}){
 const [page,setPage]=useState<Page|null>(null);const [stop,setStop]=useState('');const path=`/checks/${encodeURIComponent(id)}`;
 const [answer,setAnswer]=useState<Answer|null>(null);const [note,setNote]=useState('');const [files,setFiles]=useState<Item[]>([]);const [editing,setEditing]=useState(false);const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [zoom,setZoom]=useState('');const [over,setOver]=useState(false);const mouse=useMouse(),depth=useRef(0);
 const [mineOpen,setMineOpen]=useState<{m:AirSubmission;state:AirState;published:boolean}|null>(null);const [detail,setDetail]=useState<AskedDetail|null>(null);const opening=useRef(false);
 const input=useRef<HTMLInputElement>(null);const urls=useRef<string[]>([]);
 useEffect(()=>()=>urls.current.forEach(url=>URL.revokeObjectURL(url)),[]);
 const fill=useCallback((mine:Page['mine'])=>{setAnswer(mine?.answer||null);setNote(mine?.note??'');setFiles((mine?.files??[]).map(saved));},[]);
 const load=useCallback(()=>airGet<Page>(path).then(next=>{setPage(next);setStop('');fill(next.mine);},(e:unknown)=>{setPage(null);setStop(errText(e));}),[path,fill]);
 useEffect(()=>{void load();},[load]);
 if(stop)return <main className="fin fin--stop"><EmptyState icon={CircleHelp} title={stop}><button type="button" className="secondary-button" onClick={()=>void load()}>刷新</button></EmptyState></main>;
 if(!page)return <main className="fin fin--stop"><WorkbenchLoading title="正在打开"/></main>;
 const {mine,limits}=page,filling=!page.closed&&(!mine||editing),sending=files.some(file=>!file.id),peer=page.form==='peer',ready=peer?!!answer:!!note.trim();
 const srcOf=(item:Item)=>item.url??(item.id&&!page.test?checkFileUrl(id,item.id):undefined);
 // 选了就传，一个没传上不影响其他的
 const add=async(picked:File[],notes:string[]=[])=>{
  const ok:{file:File;item:Item}[]=[];
  for(const file of picked){const dot=file.name.lastIndexOf('.'),ext=dot<0?'':file.name.slice(dot).toLowerCase();
   if(!limits.extensions.includes(ext))notes.push(`「${file.name}」的类型不支持，可以传图片、Office 文件、PDF 或压缩包`);
   else if(!file.size)notes.push(`「${file.name}」是空文件`);
   else if(file.size>limits.file_bytes)notes.push(`「${file.name}」超过 ${Math.floor(limits.file_bytes/1000000)} MB`);
   else{const image=file.type.startsWith('image/'),url=image?URL.createObjectURL(file):undefined;if(url)urls.current.push(url);ok.push({file,item:{key:`new-${++seq}`,name:file.name,size:file.size,image,merged:false,url}});}}
  setError(notes.join('；'));setFiles(now=>[...now,...ok.map(x=>x.item)]);
  for(const {file,item} of ok)try{const done=await uploadCheckFile(id,file);setFiles(now=>now.map(x=>x.key===item.key?{...x,id:done.id,name:done.filename}:x));}
   catch(e){setFiles(now=>now.filter(x=>x.key!==item.key));setError(now=>[now,`「${file.name}」没有传上：${errText(e)}`].filter(Boolean).join('；'));}
 };
 // 整页都能接：没拖准上传框也算，免得浏览器直接打开文件，把写了一半的回复冲掉
 const holds=(e:DragEvent)=>e.dataTransfer.types.includes('Files'),takes=filling&&!busy;
 const drag={onDragEnter:(e:DragEvent)=>{if(!holds(e))return;e.preventDefault();depth.current++;setOver(takes);},
  onDragOver:(e:DragEvent)=>{if(!holds(e))return;e.preventDefault();e.dataTransfer.dropEffect=takes?'copy':'none';},
  onDragLeave:(e:DragEvent)=>{if(!holds(e))return;depth.current=Math.max(0,depth.current-1);if(!depth.current)setOver(false);},
  onDrop:(e:DragEvent)=>{if(!holds(e))return;e.preventDefault();depth.current=0;setOver(false);if(!takes)return;
   const folders=[...e.dataTransfer.items].map(item=>item.webkitGetAsEntry()).filter(entry=>entry?.isDirectory).map(entry=>entry!.name);
   void add([...e.dataTransfer.files].filter(file=>!folders.includes(file.name)),folders.map(name=>`「${name}」是文件夹，请拖里面的文件，或打成压缩包`));}};
 const submit=async()=>{if(!ready||busy||sending)return;setBusy(true);setError('');
  try{const next=await airSend<Page>('POST',path,{answer:peer?answer:null,note:note.trim(),files:files.map(file=>file.id)});setPage(next);if(!next.test)fill(next.mine);setEditing(false);}catch(e){setError(errText(e));}finally{setBusy(false);}};
 /** 先取一遍最新的：这中间材料可能已经并入成果，或者这一期已经评完。测试的没有记录可取。 */
 const change=async()=>{if(!page.test)await load();setEditing(true);};
 const about=[page.own?'你提报的':page.owner_name&&`${page.owner_name}提报`,page.about].filter(Boolean).join(' · ');
 // 收到消息的人都能点开看提报内容。提报人从「我的提报」取，权限和那边一样；其他人只读，附件只有截图
 const openThing=async()=>{if(opening.current)return;opening.current=true;
  try{if(!page.own){setDetail(await airGet<AskedDetail>(`${path}/submission`));return;}
   const [state,mine]=await Promise.all([airGet<AirState>('/state'),airGet<AirMine>('/submissions/mine')]);
   const groups=[...(mine.period?[{period:mine.period,items:mine.current}]:[]),...mine.past],group=groups.find(x=>x.items.some(m=>m.id===id));
   if(!group)throw new Error('没有找到这项提报');
   setMineOpen({m:group.items.find(m=>m.id===id)!,state,published:group.period.stage==='published'});}
  catch(e){toast(errText(e),{tone:'error'});}finally{opening.current=false;}};
 // 填写时它是一张小卡片（电脑上在右上角），说明只露一行，点开看全文
 const thing=<button type="button" className="rp-thing" aria-haspopup="dialog" aria-label={page.own?`查看你提报的「${page.name}」`:`查看「${page.name}」的提报内容`} onClick={()=>void openThing()}><span><strong>{page.name}</strong>{about&&<span className="rp-about">{about}</span>}</span><ChevronRight size={16} strokeWidth={1.75} aria-hidden="true"/></button>;
 return <main className={`fin rp${filling?' is-filling':''}`} {...drag}><div className="rp-sheet"><div className="rp-body">
  {filling?<>
   <div className="rp-lead"><header className="rp-from"><BrandMark/><div><strong>{title}</strong><small>{page.sent_name&&`${page.sent_name}发来 · `}AI成果共享{page.sent_at&&<> · <span className="num">{shortTime(page.sent_at)}</span></>}</small></div>{page.test&&<span className="air-status air-status--warn">测试</span>}</header>
   <p className={`rp-ask${page.ask.length>120?' is-long':''}`}>{page.ask}</p>{thing}</div>
   <div className="rp-form">{peer&&<div className="rp-picks" role="radiogroup" aria-label={page.ask}>{ORDER.map(key=><button key={key} type="button" role="radio" aria-checked={answer===key} disabled={busy} onClick={()=>setAnswer(key)}><i aria-hidden="true"/><span>{page.answers[key]}</span></button>)}</div>}
   {(answer||mouse||!peer)&&<div className="rp-more">
    <label className="rp-note"><span>{!peer?'你的回答':answer==='never'?'知道谁在用的话，写上名字':page.detail}<small>{peer?'选填':page.who?'写上名字和部门；还没有的话，直接说没有就行':'按实际情况写几句就行'}</small></span><textarea className="fin-note" rows={peer?3:4} maxLength={1000} disabled={busy} value={note} onChange={e=>setNote(e.target.value)}/></label>
    <div className="rp-note"><span>补充材料<small>选填 · {page.own?'提报时没交过的截图、台账、单据':'截图、台账、单据都可以'}</small></span>
     {files.length>0&&<Files list={files} srcOf={srcOf} onZoom={setZoom} onRemove={busy?undefined:item=>setFiles(now=>now.filter(x=>x.key!==item.key))}/>}
     {mouse?<button type="button" className={`air-drop rp-drop${over?' is-over':''}${files.length?' is-slim':''}`} disabled={busy} onClick={()=>input.current?.click()}><i aria-hidden="true"><FileUp size={18} strokeWidth={1.75}/></i><span>{over?'松开就上传':files.length?'继续拖进来，或点这里选择':'把文件拖到这里，或点这里选择'}</span><small>图片、Office 文件、PDF、压缩包，单个不超过 <span className="num">{Math.floor(limits.file_bytes/1000000)}</span> MB</small></button>
      :<button type="button" className="secondary-button rp-add" disabled={busy} onClick={()=>input.current?.click()}><Paperclip size={16} strokeWidth={1.75} aria-hidden="true"/>{files.length?'继续添加':'添加图片或文件'}</button>}
     <input ref={input} type="file" hidden multiple tabIndex={-1} aria-hidden="true" accept={limits.extensions.join(',')} onChange={e=>{const picked=[...(e.target.files??[])];e.target.value='';void add(picked);}}/>
     {files.length>0&&!page.test&&<small>审核后会放进这项成果的材料；结果公布后，同事能看到其中的图片。</small>}</div></div>}</div>
  </>:mine?<>
   <div className="rp-done"><span className="rp-done__icon is-ok"><Check size={20} strokeWidth={1.75} aria-hidden="true"/></span><h1>{page.test?'测试完成，没有记录':'收到了，谢谢'}</h1><p>{page.closed?'这一期已经评完，不能再改了':page.test?'正式发出后，同事提交完看到的也是这一页':'可以关掉这一页了，评完之前还能回来改'}</p></div>
   {thing}<section className="rp-mine"><div><strong>{mine.answer?page.answers[mine.answer]:'你的回答'}</strong>{!page.closed&&<button type="button" className="secondary-button air-small" onClick={()=>void change()}><PenLine size={14} strokeWidth={1.75} aria-hidden="true"/>修改</button>}</div>
    {mine.note&&<p>{mine.note}</p>}{files.length>0&&<Files list={files} srcOf={srcOf} onZoom={setZoom}/>}</section>
  </>:<><div className="rp-done"><span className="rp-done__icon"><CircleHelp size={20} strokeWidth={1.75} aria-hidden="true"/></span><h1>这一期已经评完</h1><p>不用再回复了，谢谢</p></div>{thing}</>}
 </div>
 {filling&&<footer className="rp-foot"><div>{error&&<p className="rp-error" role="alert">{error}</p>}
  <div className="rp-act">{mine&&<button type="button" className="secondary-button" disabled={busy} onClick={()=>{fill(mine);setEditing(false);setError('');}}>取消</button>}<button type="button" className="primary-button" disabled={!ready||busy||sending} onClick={()=>void submit()}>{busy?'正在提交…':sending?'正在上传…':'提交'}</button></div>
  <small>{page.test?'这是测试消息，提交后不会记录':!ready&&(note.trim()||files.length)?peer?'上面选一项，就可以提交了':'写一句回答，就可以提交了':'只有参与评审的人能看到你的回复'}</small></div></footer>}</div>
 {zoom&&<ImagePreview src={zoom} alt="补充材料" images={files.flatMap(item=>{const src=item.image&&srcOf(item);return src?[{src,alt:item.name}]:[];})} onClose={()=>setZoom('')}/>}
 {mineOpen&&<Suspense fallback={null}><MinePreview {...mineOpen} readOnly onClose={()=>setMineOpen(null)} onEdit={()=>{}} onWithdraw={async()=>{}} onDelete={async()=>{}}/></Suspense>}
 {detail&&<Suspense fallback={null}><MinePreview reviewer m={detail.submission} state={detail} pictureUrl={key=>checkPictureUrl(id,key)} onClose={()=>setDetail(null)}/></Suspense>}</main>;
}
