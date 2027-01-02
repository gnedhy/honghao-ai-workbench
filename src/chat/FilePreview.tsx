import {useContext,useEffect,useLayoutEffect,useRef,useState,type ComponentProps,type ReactNode} from 'react';
import {fetchJson,shareToTeamProject,workspaceRead} from '../api';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {fileGlyph,LibraryIcon} from '../components/FileIcons';
import {MoreMenu,PillMenu} from '../components/MoreMenu';
import {useSheetMode} from '../components/sheet';
import {toast} from '../components/Toaster';
import {ArrowUpRight,FileText,FolderPlain,Lock,Maximize,Minus,Plus,Zap} from '../icons';
import {ModuleAccess} from '../moduleAccess';
import {TeamShare} from './teamShare';
import {isDrawn,readContent} from './fileContent';
import {downloadFile,fileName,formatOf,isSkill,momentText,skillName,previewUrl,saveAsSkill,sizeText} from './fileFacts';
import {fileError,listFileVersions,type FileVersion} from './fileVersions';
import {Blank} from '../components/Blank';
import './filePreview.css';

type Change={previous_version:number;added:number;removed:number;lines:{op:'same'|'added'|'removed'|'gap';text:string}[]};
type Lost=(error:unknown)=>unknown;
const COMPARED=new Set(['docx','pptx','pdf','md','txt','html']);

export function useFileActions(owner:string,onAccessLost:Lost){
  const [busy,setBusy]=useState<string|null>(null),[done,setDone]=useState<string[]>([]),[saved,setSaved]=useState<string[]>([]);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[owner]);
  const download=async(file:FileVersion)=>{
    if(request.current)return;
    const current=new AbortController();request.current=current;setBusy(file.id);
    try{await downloadFile(file,owner,current.signal);if(!current.signal.aborted)setDone(ids=>[...ids,file.id]);}
    catch(error){if(!current.signal.aborted&&!onAccessLost(error))toast(fileError(error),{tone:'error',action:{label:'再试',onClick:()=>void download(file)}});}
    finally{request.current=null;if(!current.signal.aborted)setBusy(null);}
  };
  const save=async(file:FileVersion)=>{
    if(saved.includes(file.id))return;
    try{await saveAsSkill(file,owner);setSaved(ids=>[...ids,file.id]);toast(`已存成技能「${skillName(file.path)}」，在「插件」里能找到`);}
    catch(error){if(!onAccessLost(error))toast(fileError(error),{tone:'error'});}
  };
  return {busy,done,saved,download,save};
}


function Drawn({part,className}:{part:DocumentFragment;className:string}){
  const box=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{box.current?.replaceChildren(part.cloneNode(true));},[part]);
  return <div ref={box} className={className}/>;
}

function Content({file,owner,zoom,onNative,onAccessLost,onDownload}:{file:FileVersion;owner:string;zoom:number;/** 改用浏览器自己的阅读器，它自带缩放 */onNative:()=>void;onAccessLost:Lost;onDownload:()=>void}){
  const format=formatOf(file),image=fileGlyph(format)==='image',[native,setNative]=useState(false),drawn=isDrawn(file)&&!native,skill=format==='skill';
  const [part,setPart]=useState<DocumentFragment|null>(null),[state,setState]=useState<'loading'|'ready'|'failed'>(skill?'failed':'loading'),[attempt,setAttempt]=useState(0);
  const lost=useRef(onAccessLost),told=useRef(onNative);useEffect(()=>{lost.current=onAccessLost;told.current=onNative;});
  useEffect(()=>{
    if(!drawn)return;
    const stop=new AbortController();setState('loading');setPart(null);
    readContent(file,owner,stop.signal,first=>{if(!stop.signal.aborted){setPart(first);setState('ready');}})
      .then(all=>{if(!stop.signal.aborted){setPart(all);setState(all?.childNodes.length?'ready':'failed');}},error=>{if(stop.signal.aborted||lost.current(error))return;
        // 页数太多或转不了图片的 PDF，用浏览器自己的阅读器
        if(format==='pdf'){setNative(true);told.current();}else setState('failed');});
    return()=>stop.abort();
  },[file,owner,drawn,format,attempt]);
  // 有的浏览器打开 PDF、网页时不通知页面已经好了，过一会儿就不再挡着
  useEffect(()=>{if(drawn||image||state!=='loading')return;const timer=setTimeout(()=>setState('ready'),6000);return()=>clearTimeout(timer);},[drawn,image,state]);
  if(skill)return <Blank icon={<Zap size={24}/>} title="这是一个技能">存成技能以后，在「插件」里能看说明、直接用</Blank>;
  if(state==='failed')return <Blank icon={<Lock size={24}/>} title="这个文件打不开预览" action={<span className="blank__row"><button type="button" onClick={()=>{setState('loading');setAttempt(n=>n+1);}}>再试</button><button type="button" onClick={onDownload}>下载</button></span>}>可能设了密码，或者还没转好。下载下来再打开试试</Blank>;
  const url=previewUrl(file,owner)+(native?'#navpanes=0&view=FitH':'#embedded');
  return <>
    {state==='loading'&&<p className="file-face__wait" role="status"><i className="pane-spin" aria-hidden="true"/>{format==='pptx'||format==='pdf'&&!native?'正在转成页面，第一次会慢一点':'正在打开'}</p>}
    {drawn?part&&<div className="file-page" style={{zoom}}><Drawn part={part} className={`file-text is-${format}`}/></div>
      :image?<div className="file-page" style={{zoom}}><img key={attempt} src={url} alt={fileName(file.path)} hidden={state!=='ready'} onLoad={()=>setState('ready')} onError={()=>setState('failed')}/></div>
      :<iframe key={attempt} src={url} title={fileName(file.path)} onLoad={()=>setState('ready')}/>}
  </>;
}

function Changes({owner,file,onAccessLost}:{owner:string;file:FileVersion;onAccessLost:Lost}){
  const [state,setState]=useState<Change|'loading'|'none'|'failed'>('loading'),[attempt,setAttempt]=useState(0);
  const lost=useRef(onAccessLost);useEffect(()=>{lost.current=onAccessLost;});
  useEffect(()=>{
    const stop=new AbortController();setState('loading');
    fetchJson<Change>(`/api/ai-files/${file.id}/changes`,workspaceRead(stop.signal,owner)).then(setState)
      .catch(error=>{if(stop.signal.aborted||lost.current(error))return;setState((error as {status?:number}).status===404?'none':'failed');});
    return()=>stop.abort();
  },[file.id,owner,attempt]);
  if(state==='loading')return <p className="file-face__wait" role="status"><i className="pane-spin" aria-hidden="true"/>正在比较两个版本</p>;
  if(state==='none')return <Blank icon={<Lock size={24}/>} title="这两版比不出文字差别">里面可能只有图片，或者上一版已经不在了</Blank>;
  if(state==='failed')return <Blank icon={<Lock size={24}/>} title="没有比出来" action={<button type="button" onClick={()=>setAttempt(n=>n+1)}>再试</button>}>网络可能断了一下</Blank>;
  return <div className="file-diff">
    <p>和第 {state.previous_version} 版比，{state.added||state.removed?<>{state.added>0&&<i data-op="added">加了 {state.added} 行</i>}{state.added>0&&state.removed>0&&'，'}{state.removed>0&&<i data-op="removed">删了 {state.removed} 行</i>}</>:'文字没有变'}</p>
    <ol>{state.lines.map((line,index)=><li key={index} data-op={line.op}>{line.op==='gap'?'中间没有变':<><s aria-label={line.op==='added'?'加的':line.op==='removed'?'删的':undefined}>{line.op==='added'?'+':line.op==='removed'?'−':''}</s><span>{line.text}</span></>}</li>)}</ol>
  </div>;
}

type Option=ComponentProps<typeof MoreMenu>['options'][number];
/** 文件和成果都用这一个预览框；onUse、onContinue 和 extra 只在资料库里有。 */
export default function FilePreview({file:opened,versions:known,owner,compare=false,plain=false,actions,onUse,onContinue,extra,onAccessLost,onClose}:{
  file:FileVersion;versions?:FileVersion[];owner:string;compare?:boolean;/** AI工作里看成果：顶上只有名字、下载和关闭 */plain?:boolean;actions:ReturnType<typeof useFileActions>;
  onUse?:(file:FileVersion)=>void;/** 回到做它的那段聊天 */onContinue?:(file:FileVersion)=>void;/** 改名、换项目、删除这些，和卡片上的菜单同一套 */extra?:{options:Option[];last:Option[];pick:(value:string)=>void;/** 改名的小面板：弹窗开着时外面的点不到，要放在里面 */panel?:ReactNode};onAccessLost:Lost;onClose:()=>void;
}){
  const {skills}=useContext(ModuleAccess),place=useContext(TeamShare),sheet=useSheetMode();
  const [chosen,setFile]=useState(opened),[view,setView]=useState<'content'|'changes'>(compare?'changes':'content'),[full,setFull]=useState(false),[step,setStep]=useState(0);
  const [found,setFound]=useState<FileVersion[]>(known??[opened]),[native,setNative]=useState('');
  const lost=useRef(onAccessLost);useEffect(()=>{lost.current=onAccessLost;});
  useEffect(()=>{
    if(known||opened.version<2)return;
    const stop=new AbortController();
    listFileVersions(new URLSearchParams({history_of:opened.id,kind:opened.kind}),owner,stop.signal).then(rows=>{if(rows.length)setFound(rows);}).catch(error=>{if(!stop.signal.aborted)lost.current(error);});
    return()=>stop.abort();
  },[known,opened,owner]);
  // 改了名字以后，标题跟着换
  const rows=known??found,file=rows.find(row=>row.id===chosen.id)??chosen;
  const versions=[...rows].sort((a,b)=>b.version-a.version),format=formatOf(file),name=fileName(file.path);
  const zooms=!sheet&&view==='content'&&native!==file.id&&(['pptx','pdf'].includes(format)||fileGlyph(format)==='image'),zoom=1+step*.25,got=actions.done.includes(file.id),loading=actions.busy===file.id;
  const comparable=file.version>1&&COMPARED.has(format);
  const get=<button type="button" className="pane-act" disabled={!!actions.busy} aria-label={got?'已下载，再下一次':'下载'} onClick={()=>void actions.download(file)}>{loading?<i className="pane-spin" aria-hidden="true"/>:got?'已下载':'下载'}</button>;
  const ask=onContinue?<button type="button" className="pane-act is-dark" onClick={()=>onContinue(file)}>接着改</button>:onUse&&<button type="button" className="pane-act is-dark" onClick={()=>onUse(file)}>用它提问</button>;
  const more=[
    ...(onContinue&&onUse?[{value:'use',label:'用它提问',icon:<Plus size={20}/>}]:[]),
    ...(skills&&isSkill(file)?[{value:'skill',label:actions.saved.includes(file.id)?'已存成技能':'存成技能',icon:<Zap size={20}/>,disabled:actions.saved.includes(file.id)}]:[]),
    ...(place&&!plain&&format!=='skill'?[{value:'share',label:'放到项目资料里',icon:<FolderPlain size={20}/>}]:[]),
    ...(extra?.options??[]),
    ...(!plain&&!sheet&&format!=='skill'?[{value:'window',label:'在新窗口打开',icon:<ArrowUpRight size={20}/>}]:[]),
    ...(extra?.last??[]),
  ];
  const page=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{page.current?.scrollTo(0,0);},[file,view]);
  return <DialogPane label={name} className={plain?'file-pane is-plain':'file-pane'} full={full} onClose={onClose} footer={sheet&&!plain&&<>{get}{ask}</>}
    header={close=><>
      {plain?<FileText size={20}/>:<LibraryIcon name={fileGlyph(format)} size={24}/>}<b title={file.path}>{name}</b>
      {versions.length>1?<PillMenu className="file-versions" label="历史版本" text={`第 ${file.version} 版`} value={file.id} header={<h4>历史版本</h4>}
        options={versions.map(row=>({value:row.id,label:`第 ${row.version} 版`,icon:<></>,description:momentText(row.created_at)+(row.version===1?' · 第一次上传':'')}))}
        onSelect={id=>{const next=versions.find(row=>row.id===id);if(next){setFile(next);setView('content');}}}/>:(plain||!sheet)&&<em>{sizeText(file.size_bytes)}</em>}
      <span className="pane__gap"/>
      {plain?get:!sheet&&<>{get}{ask}<button type="button" className="pane-tool" aria-label={full?'退出全屏':'全屏'} title={full?'退出全屏':'全屏'} aria-pressed={full} onClick={()=>setFull(on=>!on)}><Maximize size={20}/></button></>}
      {more.length>0&&<MoreMenu label="更多操作" options={more} onSelect={value=>{
        if(value==='use')onUse?.(file);
        else if(value==='skill')void actions.save(file);
        else if(value==='share')void shareToTeamProject(place!.id,file.id).then(()=>toast(`已放到「${place!.title}」，项目里的人都能看`),(error:Error)=>toast(error.message,{tone:'error'}));
        else if(value!=='window')extra?.pick(value);
        else window.open(previewUrl(file,owner),'_blank','noopener,noreferrer');
      }}/>}
      <PaneClose onClick={close}/>
    </>}>
    {comparable&&<div className="file-pane__views"><div className="pill-switch" role="group" aria-label="看什么">{(['content','changes'] as const).map(id=><button key={id} type="button" aria-pressed={view===id} onClick={()=>setView(id)}>{id==='content'?'内容':'和上一版比'}</button>)}</div></div>}
    <div ref={page} className="pane__body" data-format={view==='changes'?'diff':fileGlyph(format)} tabIndex={0} key={file.id+view}>
      {view==='changes'?<Changes owner={owner} file={file} onAccessLost={onAccessLost}/>:<Content onNative={()=>setNative(file.id)} file={file} owner={owner} zoom={zoom} onAccessLost={onAccessLost} onDownload={()=>void actions.download(file)}/>}
    </div>
    {zooms&&<div className="file-pane__zoom"><button type="button" aria-label="缩小" disabled={step<=-2} onClick={()=>setStep(n=>n-1)}><Minus size={16}/></button><button type="button" aria-label="适合宽度" onClick={()=>setStep(0)}>{Math.round(zoom*100)}%</button><button type="button" aria-label="放大" disabled={step>=4} onClick={()=>setStep(n=>n+1)}><Plus size={16}/></button></div>}
    {extra?.panel}
  </DialogPane>;
}
