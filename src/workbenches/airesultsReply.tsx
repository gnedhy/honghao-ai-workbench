// 同事从企业微信点开的核实页：谁在问、问什么；同事选用没用过，提报人本人写一句，都可以附材料。提交就走，评完之前还能改。业务说明见 docs/business/AI成果共享.md。
import {useCallback,useEffect,useRef,useState,type DragEvent} from 'react';
import ImagePreview from '../chat/ImagePreview';
import {sizeText} from '../chat/fileFacts';
import {LibraryIcon} from '../components/FileIcons';
import {toast} from '../components/Toaster';
import {WorkbenchLoading} from '../components/WorkbenchLayout';
import {Check,ChevronRight,Paperclip,X} from '../icons';
import {Art} from './airesultsArt';
import {airGet,airSend,checkFileUrl,checkPictureUrl,shortTime,uploadCheckFile,type AirMine,type AirState,type AskedDetail,type SentFile} from './airesultsData';
import {ItemPane,splitUsage} from './airesultsItem';
import {cx,errorText,glyphOf} from './airesultsKit';
import {EndPage} from './airesultsParts';
import './airesultsPage.css';

type Answer='using'|'used'|'never';
type Page={name:string;owner_name:string;department:string;kinds:string[];/** 提报人写的原来和现在，帮收到的人想起是哪件事。 */before:string;after:string;/** 我就是提报人。 */own:boolean;/** 测试消息，填了不记。 */test:boolean;/** own 只有一个问题和回答框；peer 先选用没用过。 */form:'own'|'peer';ask:string;/** 问同事时，回答框上面那句。 */detail:string;sent_name:string;sent_at:string;/** 问的是哪几位同事在用，回答要写名字。 */who:boolean;
 answers:Record<Answer,string>;closed:boolean;limits:{file_bytes:number;extensions:string[]};mine:{answer:Answer|'';note:string;replied_at:string;files:SentFile[]}|null};
/** 页面上的一份材料：id 是传好以后才有的，url 是刚选的图片在本机的预览。 */
type Item={key:string;id?:string;name:string;size:number;image:boolean;merged:boolean;url?:string};
type Shown=Parameters<typeof ItemPane>[0];
const ORDER:Answer[]=['using','used','never'],saved=(file:SentFile):Item=>({key:file.id,id:file.id,name:file.filename,size:file.size,image:file.image,merged:file.merged});
let seq=0;

export default function ReplyEntry({id,title='AI小组'}:{id:string;/** 谁在问；用到这一页的别的功能可以传自己的。 */title?:string}){
 const path=`/checks/${encodeURIComponent(id)}`,[page,setPage]=useState<Page|null>(null),[stop,setStop]=useState(''),[answer,setAnswer]=useState<Answer|null>(null),[note,setNote]=useState(''),[files,setFiles]=useState<Item[]>([]),[editing,setEditing]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[zoom,setZoom]=useState(''),[over,setOver]=useState(false),[shown,setShown]=useState<Pick<Shown,'m'|'state'|'pictureUrl'>|null>(null);
 const depth=useRef(0),opening=useRef(false),input=useRef<HTMLInputElement>(null),urls=useRef<string[]>([]);
 useEffect(()=>()=>urls.current.forEach(url=>URL.revokeObjectURL(url)),[]);
 const fill=useCallback((mine:Page['mine'])=>{setAnswer(mine?.answer||null);setNote(mine?.note??'');setFiles((mine?.files??[]).map(saved));},[]);
 const load=useCallback(()=>airGet<Page>(path).then(next=>{setPage(next);setStop('');fill(next.mine);},(e:unknown)=>{setPage(null);setStop(errorText(e));}),[path,fill]);
 useEffect(()=>{void load();},[load]);
 if(stop)return <div className="aw-page"><main><EndPage title={stop}><button type="button" className="aw-b" onClick={()=>void load()}>再试一次</button></EndPage></main></div>;
 if(!page)return <div className="aw-page"><main><WorkbenchLoading title="正在打开"/></main></div>;
 const {mine,limits}=page,filling=!page.closed&&(!mine||editing),sending=files.some(file=>!file.id),peer=page.form==='peer',ready=peer?!!answer:!!note.trim();
 const srcOf=(item:Item)=>item.url??(item.id&&!page.test?checkFileUrl(id,item.id):undefined);
 // 选了就传，一个没传上不影响其他的
 const add=async(picked:File[],notes:string[]=[])=>{const ok:{file:File;item:Item}[]=[];
  for(const file of picked){const dot=file.name.lastIndexOf('.'),ext=dot<0?'':file.name.slice(dot).toLowerCase();
   if(!limits.extensions.includes(ext))notes.push(`「${file.name}」传不了，可以传图片、Office 文件、PDF 或压缩包`);
   else if(!file.size)notes.push(`「${file.name}」是空文件`);
   else if(file.size>limits.file_bytes)notes.push(`「${file.name}」超过 ${Math.floor(limits.file_bytes/1000000)} MB`);
   else{const image=file.type.startsWith('image/'),url=image?URL.createObjectURL(file):undefined;if(url)urls.current.push(url);ok.push({file,item:{key:`new-${++seq}`,name:file.name,size:file.size,image,merged:false,url}});}}
  setError(notes.join('；'));setFiles(now=>[...now,...ok.map(x=>x.item)]);
  for(const {file,item} of ok)try{const done=await uploadCheckFile(id,file);setFiles(now=>now.map(x=>x.key===item.key?{...x,id:done.id,name:done.filename}:x));}
   catch(e){setFiles(now=>now.filter(x=>x.key!==item.key));setError(now=>[now,`「${file.name}」没有传上：${errorText(e)}`].filter(Boolean).join('；'));}};
 // 整页都能接：没拖准也算，免得浏览器直接打开文件，把写了一半的冲掉
 const holds=(e:DragEvent)=>e.dataTransfer.types.includes('Files'),takes=filling&&!busy;
 const drag={onDragEnter:(e:DragEvent)=>{if(!holds(e))return;e.preventDefault();depth.current++;setOver(takes);},onDragOver:(e:DragEvent)=>{if(!holds(e))return;e.preventDefault();e.dataTransfer.dropEffect=takes?'copy':'none';},onDragLeave:(e:DragEvent)=>{if(!holds(e))return;depth.current=Math.max(0,depth.current-1);if(!depth.current)setOver(false);},
  onDrop:(e:DragEvent)=>{if(!holds(e))return;e.preventDefault();depth.current=0;setOver(false);if(!takes)return;const folders=[...e.dataTransfer.items].map(item=>item.webkitGetAsEntry()).filter(entry=>entry?.isDirectory).map(entry=>entry!.name);
   void add([...e.dataTransfer.files].filter(file=>!folders.includes(file.name)),folders.map(name=>`「${name}」是文件夹，拖里面的文件，或打成压缩包`));}};
 const submit=async()=>{if(!ready||busy||sending)return;setBusy(true);setError('');try{const next=await airSend<Page>('POST',path,{answer:peer?answer:null,note:note.trim(),files:files.map(file=>file.id)});setPage(next);if(!next.test)fill(next.mine);setEditing(false);}catch(e){setError(errorText(e));}finally{setBusy(false);}};
 // 收到消息的人都能点开看提报内容。提报人从「我的提报」取，权限和那边一样；其他人只读，附件只有截图
 const see=async()=>{if(opening.current)return;opening.current=true;
  try{if(!page.own){const detail=await airGet<AskedDetail>(`${path}/submission`);setShown({m:detail.submission,state:detail,pictureUrl:key=>checkPictureUrl(id,key)});return;}
   const [state,own]=await Promise.all([airGet<AirState>('/state'),airGet<AirMine>('/submissions/mine')]),m=[...own.current,...own.past.flatMap(group=>group.items)].find(x=>x.id===id);if(!m)throw new Error('没有找到这项提报');setShown({m,state});}
  catch(e){toast(errorText(e),{tone:'error'});}finally{opening.current=false;}};
 const again=async()=>{/* 先取最新的：这中间材料可能已经并入，或者已经评完 */if(!page.test)await load();setEditing(true);},whose=page.own?'你提报的':[page.owner_name,page.department].filter(Boolean).join(' · '),now=splitUsage(page.after).now;
 const chips=(edit:boolean)=>files.length>0&&<div className="pg-files">{files.map(file=>{const src=srcOf(file);return <span key={file.key}><LibraryIcon name={glyphOf(file.name)} size={18}/>{file.image&&src?<button type="button" onClick={()=>setZoom(src)}>{file.name}</button>:<b>{file.name}</b>}<small>{!file.id?'正在传':file.merged?'已放进成果材料':sizeText(file.size)}</small>{edit&&file.id&&!file.merged&&<button type="button" aria-label={`拿掉${file.name}`} disabled={busy} onClick={()=>setFiles(now=>now.filter(x=>x.key!==file.key))}><X size={14}/></button>}</span>;})}</div>;
 return <div className="aw-page" {...drag}><main>
  {filling?<div className="aw-box pg-ask"><div><small>{[page.sent_name?`${page.sent_name}想问你一件事`:`${title} 想问你一件事`,page.sent_at&&shortTime(page.sent_at)].filter(Boolean).join('，')}</small><h1 className={cx(page.ask.length>60&&'is-long')}>{page.ask}</h1>
    <button type="button" className="pg-see" aria-haspopup="dialog" onClick={()=>void see()}><span><b>{page.name}</b><small>{whose}</small></span><ChevronRight size={16}/></button>
    {peer&&<div className="pg-pick" role="group" aria-label="你用过吗">{ORDER.map(key=><button key={key} type="button" aria-pressed={answer===key} disabled={busy} onClick={()=>setAnswer(key)}><i>{answer===key&&<Check size={14}/>}</i>{page.answers[key]}</button>)}</div>}
    <div className={cx('pg-in',over&&'is-over')}><textarea aria-label={peer?'想补充的':'你的回答'} maxLength={1000} disabled={busy} placeholder={peer?answer==='never'?'知道谁在用的话，写上名字。可以不写':answer==='used'?'为什么不用了？可以不写':`${page.detail.replace(/[。.]$/,'')}。可以不写`:page.who?'写上名字和部门。还没有人用，直接说没有就行':'按实际情况写几句就行'} value={note} onChange={e=>setNote(e.target.value)}/>{chips(true)}<button type="button" disabled={busy} onClick={()=>input.current?.click()}><Paperclip size={16}/>{over?'松开就传':'加截图或文件'}</button></div>
    <input ref={input} type="file" hidden multiple tabIndex={-1} aria-hidden="true" accept={limits.extensions.join(',')} onChange={e=>{const picked=[...(e.target.files??[])];e.target.value='';void add(picked);}}/>
    {error&&<p className="pg-page-note" role="alert" style={{marginTop:10}}>{error}</p>}
    <div className="pg-go"><small>{page.test?'这是测试消息，提交后不会记录':'只有评审人能看到你的回答。截图公布后同事也能看到，客户和价格先遮住'}</small><span>{mine&&<button type="button" className="aw-b" disabled={busy} onClick={()=>{fill(mine);setEditing(false);setError('');}}>取消</button>}<button type="button" className="aw-b is-main" disabled={!ready||busy||sending} onClick={()=>void submit()}>{busy?'正在提交':sending?'正在传文件':ready?'提交':peer?'先选一项':'写一句就能提交'}</button></span></div></div>
   <div className="aw-side"><Art kind={page.kinds[0]??''}/><small>{page.own?'你提报的':page.owner_name&&`${page.owner_name}提报的`}</small><h3>{page.name}</h3><div className="pg-two"><div><small>原来</small><p>{page.before||'没填'}</p></div><div><small>现在</small><p>{now||'没填'}</p></div></div><button type="button" className="aw-b" aria-haspopup="dialog" onClick={()=>void see()}>看提报内容<ChevronRight size={16}/></button></div></div>
  :mine?<EndPage title={page.test?'测试完成，没有记录':'收到了，谢谢'} note={page.closed?'这一期已经评完，不能再改了':page.test?'正式发出后，同事提交完看到的也是这一页':'评完之前，还能回来改'}><div><small>你的回答</small>{[mine.answer&&page.answers[mine.answer],mine.note].filter(Boolean).join('。')}{chips(false)}</div><span className="rv-btns"><button type="button" className="aw-b" aria-haspopup="dialog" onClick={()=>void see()}>看提报内容</button>{!page.closed&&<button type="button" className="aw-b" onClick={()=>void again()}>改一下</button>}</span></EndPage>
  :<EndPage title="这一期评完了" note="谢谢，不用再回答了"/>}</main>
  {zoom&&<ImagePreview src={zoom} alt="补充材料" images={files.flatMap(item=>{const src=item.image&&srcOf(item);return src?[{src,alt:item.name}]:[];})} onClose={()=>setZoom('')}/>}{shown&&<ItemPane {...shown} onClose={()=>setShown(null)}/>}</div>;
}
