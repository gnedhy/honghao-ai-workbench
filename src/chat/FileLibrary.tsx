import {takeLibraryFolder} from './libraryFolder';
import {useContext,useEffect,useEffectEvent,useMemo,useRef,useState,type ComponentProps} from 'react';
import {fetchJson,workspaceRead} from '../api';
import {Blank} from '../components/Blank';
import {DropHere} from '../components/DropHere';
import {LibraryTabs} from '../components/LibraryTabs';
import {useLibraryNav} from '../components/libraryNav';
import {MoreMenu} from '../components/MoreMenu';
import {NavIcon} from '../components/NavIcon';
import {PageFind} from '../components/PageFind';
import {AskFound} from '../components/pageFindSlot';
import {ProjectMark} from '../components/ProjectMark';
import {toast} from '../components/Toaster';
import {TopBar,type ScreenChromeProps} from '../components/TopBar';
import {useSheetMode} from '../components/sheet';
import {ArrowUp,Ban,Check,Columns3,Download,Folder,List,MessageCircle,Pencil,Plus,Search,X,Zap} from '../icons';
import {ModuleAccess} from '../moduleAccess';
import type {Project} from '../types';
import {RenameChat,teamHead} from './chatMenu';
import {fileName,isSkill,plainName} from './fileFacts';
import FilePreview,{useFileActions} from './FilePreview';
import {familyKey,FileRow,FileTile,LibraryChips,MadeCard,MadeHero,projectChip,type Family} from './LibraryCards';
import type {LibraryUpload} from './libraryUpload';
import {readDropped,UploadCard} from './UploadCard';
import {editFiles,fileError,listFileVersions,type FileVersion} from './fileVersions';
import './fileLibrary.css';

type Option=ComponentProps<typeof MoreMenu>['options'][number];
type Kind=FileVersion['kind'];
type Lost=(error:unknown)=>unknown;
type Shown='tiles'|'list';
type Editing={family:Family;anchor:()=>Element|null};

/** 一次读完这一类的全部文件：文件夹里有几个、搜索、历史版本都从这里算。 */
function useFamilies(owner:string,kind:Kind,revision:unknown,onAccessLost:Lost){
  const [all,setAll]=useState<Record<Kind,Family[]|null>>({original:null,artifact:null}),[failure,setFailure]=useState(''),[turn,setTurn]=useState(0);
  const lost=useRef(onAccessLost);useEffect(()=>{lost.current=onAccessLost;});
  useEffect(()=>{const again=()=>setTurn(n=>n+1);window.addEventListener('focus',again);return()=>window.removeEventListener('focus',again);},[]);
  useEffect(()=>{
    const stop=new AbortController();setFailure('');
    void (async()=>{
      const rows:FileVersion[]=[];let before='';
      for(;;){
        const page=await listFileVersions(new URLSearchParams({kind,limit:'500',...(before?{before}:{})}),owner,stop.signal);
        rows.push(...page);if(page.length<500)break;before=page.at(-1)!.id;
      }
      const families=new Map<string,Family>();
      for(const file of rows){const key=file.family??file.id,known=families.get(key);if(known)known.versions.push(file);else families.set(key,{latest:file,versions:[file]});}
      for(const family of families.values()){family.versions.sort((a,b)=>b.version-a.version);family.latest=family.versions[0];}
      setAll(previous=>({...previous,[kind]:[...families.values()]}));
    })().catch(error=>{if(!stop.signal.aborted&&!lost.current(error))setFailure(fileError(error));});
    return()=>stop.abort();
  },[owner,kind,revision,turn]);
  /** 改好以后先把眼前的换掉，再去重读 */
  const apply=(ids:string[],change:(file:FileVersion)=>FileVersion|null)=>{
    setAll(previous=>({...previous,[kind]:previous[kind]?.flatMap(family=>{
      if(!ids.includes(family.latest.id))return [family];
      const versions=family.versions.flatMap(file=>change(file)??[]);return versions.length?[{latest:versions[0],versions}]:[];
    })??null}));setTurn(n=>n+1);
  };
  return {families:all[kind],failure,retry:()=>setTurn(n=>n+1),apply};
}

/** 一件工作里做出来的放在一起，最新的一件在前 */
function madeTogether(files:Family[]){
  const groups=new Map<string,Family[]>();
  for(const family of files){const key=family.latest.work?.id??familyKey(family),known=groups.get(key);if(known)known.push(family);else groups.set(key,[family]);}
  return [...groups.values()];
}
const NONE='none';

export default function FileLibrary({owner,projects,upload,onUse,onContinue,onTask,onAsk,onAccessLost,...chrome}:ScreenChromeProps & {
  owner:string;projects:Project[];upload:LibraryUpload;
  onUse:(files:FileVersion[])=>Promise<void>;/** 回到做这份成果的聊天；没开聊天就没有 */onContinue?:(conversation:string)=>void;/** AI工作里的那件 */onTask?:(id:string)=>void;/** 搜不到时直接问 */onAsk?:(text:string)=>void;onAccessLost:Lost;
}){
  const nav=useLibraryNav(),{skills}=useContext(ModuleAccess),phone=useSheetMode();
  const [localKind,setLocalKind]=useState<Kind>('original'),[localQuery,setLocalQuery]=useState('');
  const kind:Kind=nav&&nav.view!=='knowledge'?nav.view:localKind,setKind=(next:Kind)=>nav?nav.go(next):setLocalKind(next);
  const query=nav?nav.query:localQuery,setQuery=nav?nav.setQuery:setLocalQuery,find=query.trim();
  // 按项目看，两个页签一起换；空的是全部，none 是没归项目
  const [only,setOnly]=useState<string|null>(takeLibraryFolder),project=projects.find(row=>row.id===only);
  // 换页签时内容往那一侧轻轻移一下，换项目、换看法时原地淡一下
  const [move,setMove]=useState({key:0,by:0});
  const [showing,setShowing]=useState(kind);
  if(showing!==kind){setShowing(kind);setMove(last=>({key:last.key+1,by:kind==='artifact'?1:-1}));}
  const look=(id:string|null)=>{setOnly(id);setMove(last=>({key:last.key+1,by:2}));};

  const preference=`library-look/${phone?'phone':'desk'}/${owner}`;
  const [view,setView]=useState<Shown>(()=>{try{const kept=localStorage.getItem(preference);if(kept==='list'||kept==='tiles')return kept;}catch{/* 记不住就用默认的 */}return 'tiles';});
  const turn=()=>{const next=view==='tiles'?'list':'tiles';setView(next);setMove(last=>({key:last.key+1,by:2}));try{localStorage.setItem(preference,next);}catch{/* 同上 */}};

  const {families,failure,retry,apply}=useFamilies(owner,kind,upload.revision,onAccessLost);
  const actions=useFileActions(owner,onAccessLost);
  const [reading,setReading]=useState<string|null>(null),[picked,setPicked]=useState(false);
  const askWith=async(file:FileVersion)=>{
    if(picked)return;setPicked(true);
    // 先向服务器核对这一版还能不能用
    try{const files=await fetchJson<FileVersion[]>('/api/ai-files?file_id='+encodeURIComponent(file.id),workspaceRead(undefined,owner));setReading(null);await onUse(files);}
    catch(error){if(!onAccessLost(error))toast(fileError(error),{tone:'error'});}
    finally{setPicked(false);}
  };

  // 传完：跳到那个项目，新的几个闪一下
  const [fresh,setFresh]=useState<string[]>([]),seen=useRef(upload.arrived);
  const land=useEffectEvent((batch:NonNullable<LibraryUpload['arrived']>)=>{
    setOnly(batch.project);setKind('original');setQuery('');
    setFresh(batch.files.map(file=>file.id));
    // 内容一模一样的，服务器不会再存一份
    const before=new Set(families?.flatMap(family=>family.versions.map(file=>file.id))),same=batch.files.filter(file=>before.has(file.id)).length,added=batch.files.length-same;
    toast(!same?`已上传 ${added} 个文件`:added?`已上传 ${added} 个文件，另外 ${same} 个和原来的一样`:'内容和原来的一样，没有重复存');
  });
  useEffect(()=>{if(upload.arrived&&seen.current!==upload.arrived){seen.current=upload.arrived;land(upload.arrived);}},[upload.arrived]);
  useEffect(()=>{if(!fresh.length)return;const timer=setTimeout(()=>setFresh([]),2600);return()=>clearTimeout(timer);},[fresh]);

  const picker=useRef<HTMLInputElement>(null),[over,setOver]=useState(false),depth=useRef(0);
  const take=(files:{file:File;path:string}[],into?:FileVersion)=>{
    if(!files.length)return;
    if(!upload.limits){toast('上传要求还没读完，等一下再试',{tone:'info'});return;}
    const left=upload.add(files);upload.start(project?.id??null);if(into)upload.setTarget(into.project_id);
    if(left)toast(`一次最多 ${upload.limits.batch_files} 个，还有 ${left} 个没放进来`,{tone:'info'});
  };
  const takeDropped=useEffectEvent((files:{file:File;path:string}[])=>take(files));
  const openUpload=()=>upload.start(project?.id??null),toggleUpload=()=>{if(upload.open){if(!upload.running)upload.hide();}else openUpload();};
  // 整页都能接住拖进来的文件
  const running=upload.running;
  useEffect(()=>{
    const files=(event:DragEvent)=>!!event.dataTransfer?.types.includes('Files')&&!running&&!document.querySelector('dialog[open]')&&!(event.target as Element).closest?.('.conversation-screen');
    const inside=(event:DragEvent)=>{if(files(event)){depth.current++;setOver(true);}};
    const away=(event:DragEvent)=>{if(event.dataTransfer?.types.includes('Files')&&--depth.current<=0){depth.current=0;setOver(false);}};
    const hover=(event:DragEvent)=>{if(event.dataTransfer?.types.includes('Files')){event.preventDefault();event.dataTransfer.dropEffect=files(event)?'copy':'none';}};
    const drop=(event:DragEvent)=>{
      if(!event.dataTransfer?.types.includes('Files'))return;
      event.preventDefault();depth.current=0;setOver(false);
      if(files(event))void readDropped(event.dataTransfer.items).then(found=>found.length?takeDropped(found):toast('里面没有能传的文件',{tone:'info'}),()=>toast('没读出来，换「选文件」试试',{tone:'error'}));
    };
    window.addEventListener('dragenter',inside);window.addEventListener('dragleave',away);window.addEventListener('dragover',hover);window.addEventListener('drop',drop);
    return()=>{window.removeEventListener('dragenter',inside);window.removeEventListener('dragleave',away);window.removeEventListener('dragover',hover);window.removeEventListener('drop',drop);};
  },[running]);

  const names=useMemo(()=>new Map(projects.map(row=>[row.id,row.title])),[projects]);
  const where=(file:FileVersion)=>file.project_id&&names.get(file.project_id)||'';
  const all=useMemo(()=>[...families??[]].sort((a,b)=>Number(fresh.includes(b.latest.id))-Number(fresh.includes(a.latest.id))||b.latest.created_at.localeCompare(a.latest.created_at)),[families,fresh]);
  const inside=(file:FileVersion,id:string|null)=>id===null||(id===NONE?!where(file):file.project_id===id);
  const files=all.filter(({latest})=>inside(latest,only)&&(!find||(latest.path+' '+(latest.work?.ask??'')).toLowerCase().includes(find.toLowerCase())));
  const made=kind==='artifact'?madeTogether(files):[],word=kind==='original'?'文件':'成果';
  const count=(id:string|null)=>{const rows=all.filter(({latest})=>inside(latest,id));return kind==='artifact'?madeTogether(rows).length:rows.length;};
  const chips=projects.filter(row=>row.id===only||all.some(({latest})=>latest.project_id===row.id));
  const reads=all.find(family=>family.latest.id===reading||family.versions.some(file=>file.id===reading));

  // —— 改名、换项目、删除：都能撤销 ——
  const failed=(error:unknown)=>{if(!onAccessLost(error))toast(fileError(error),{tone:'error'});};
  const [editing,setEditing]=useState<Editing|null>(null);
  const idsOf=(group:Family[])=>group.map(family=>family.latest.id);
  const rename=async(family:Family,name:string)=>{
    const ids=[family.latest.id],old=plainName(family.latest.path);if(name===old)return true;
    const save=async(to:string)=>{await editFiles(owner,ids,{name:to});apply(ids,file=>({...file,path:file.path.slice(0,-fileName(file.path).length)+to+fileName(file.path).slice(plainName(file.path).length)}));};
    try{await save(name);toast('名字改好了',{action:{label:'撤销',onClick:()=>void save(old).catch(failed)}});return true;}
    catch(error){failed(error);return false;}
  };
  const put=async(group:Family[],to:string|null)=>{
    const from=group.map(family=>family.latest.project_id);if(from.every(id=>id===to))return;
    const save=async(ids:string[],project_id:string|null)=>{await editFiles(owner,ids,{project_id});apply(ids,file=>({...file,project_id}));};
    try{
      await save(idsOf(group),to);
      toast(to?`已放到「${names.get(to)}」`:'拿出项目了',{action:{label:'撤销',onClick:()=>void (async()=>{for(const id of new Set(from))await save(idsOf(group.filter((_,index)=>from[index]===id)),id);})().catch(failed)}});
    }catch(error){failed(error);}
  };
  const remove=async(group:Family[])=>{
    const ids=idsOf(group);
    try{
      await editFiles(owner,ids,{removed:true});apply(ids,()=>null);setReading(null);
      toast(group.length>1?`已删除 ${group.length} 个文件`:`已删除「${plainName(group[0].latest.path)}」`,{action:{label:'撤销',onClick:()=>void editFiles(owner,ids,{removed:false}).then(retry,failed)}});
    }catch(error){failed(error);}
  };
  const goOn=(file:FileVersion)=>file.work&&onContinue?()=>{setReading(null);onContinue(file.work!.conversation_id);}:undefined;
  const getAll=async(group:Family[])=>{for(const family of group)await actions.download(family.latest);};
  const [target,setTarget]=useState<FileVersion|null>(null),once=useRef<HTMLInputElement>(null);
  const next=(file:FileVersion)=>{setReading(null);setTarget(file);requestAnimationFrame(()=>once.current?.click());};

  const change=(group:Family[]):Option[]=>[
    ...(kind==='original'?[{value:'next',label:'传新版本',icon:<ArrowUp size={20}/>}]:[]),
    ...(group.length===1?[{value:'name',label:'改名',icon:<Pencil size={20}/>}]:[]),
    {value:'move',label:'换项目',icon:<NavIcon name="library"/>,swap:true,children:[
      ...projects.filter(row=>!row.removed).map((row,index,all)=>({value:'to:'+row.id,label:row.title,head:teamHead(all,index),icon:<ProjectMark icon={row.icon} color={row.color}/>,note:group[0].latest.project_id===row.id&&<Check size={18}/>})),
      {value:'to:',label:'不归项目',icon:<Ban size={20}/>,apart:projects.length>0,note:!where(group[0].latest)&&<Check size={18}/>}]},
  ];
  const drop:Option[]=[{value:'drop',label:'删除',icon:<X size={20}/>}];
  const act=(group:Family[],value:string,anchor:()=>Element|null)=>{
    const family=group[0],file=family.latest;
    if(value==='go')goOn(file)?.();else if(value==='use')void askWith(file);else if(value==='get')void getAll(group);
    else if(value==='old')setReading(file.id);else if(value==='skill')void actions.save(file);else if(value==='task')onTask?.(file.work!.id);
    else if(value==='next')next(file);else if(value==='name')setEditing({family,anchor});
    else if(value.startsWith('to:'))void put(group,value.slice(3)||null);else if(value==='drop')void remove(group);
  };
  const menu=(group:Family[])=>{
    const {latest:file,versions}=group[0],one=group.length===1,saved=actions.saved.includes(file.id),key=familyKey(group[0]);
    return <MoreMenu className="library-more" anchorSelector=".library-more" label={`${one?fileName(file.path):file.work?.title??'这几个文件'} 的更多操作`}
      options={[
        ...(goOn(file)?[{value:'go',label:'接着改',icon:<MessageCircle size={20}/>}]:[]),
        ...(one?[{value:'use',label:'用它提问',icon:goOn(file)?<Plus size={20}/>:<MessageCircle size={20}/>,disabled:picked}]:[]),
        {value:'get',label:one&&actions.done.includes(file.id)?'再下载一次':'下载',icon:<Download size={20}/>,disabled:!!actions.busy},
        ...(one&&versions.length>1?[{value:'old',label:'历史版本',icon:<List size={20}/>}]:[]),
        ...(onTask&&file.work?[{value:'task',label:'看当时的任务',icon:<NavIcon name="todo"/>}]:[]),
        ...(one&&skills&&isSkill(file)?[{value:'skill',label:saved?'已存成技能':'存成技能',icon:<Zap size={20}/>,disabled:saved}]:[]),
        ...change(group),...drop,
      ]}
      onSelect={value=>act(group,value,()=>body.current?.querySelector(`[data-family="${key}"] .library-more summary`)??document.querySelector('.library-page .screen-header'))}/>;
  };
  const body=useRef<HTMLDivElement>(null);
  const shared={owner,fresh,where,menu,onOpen:(family:Family)=>setReading(family.latest.id)};
  const rows=(some:Family[])=><div className="library-list">{some.map(family=>{const go=goOn(family.latest);return <FileRow key={familyKey(family)} {...shared} family={family} find={find}
    action={<button type="button" className="library-quick" disabled={picked} onClick={go??(()=>void askWith(family.latest))}>{go?'接着改':'用它提问'}</button>}/>;})}</div>;
  const naming=editing&&<RenameChat title={plainName(editing.family.latest.path)} label="文件名字" anchor={editing.anchor} onSave={name=>rename(editing.family,name)} onClose={()=>setEditing(null)}/>;
  const hero=made[0]?.[0].latest;
  const got=made[0]?.every(({latest})=>actions.done.includes(latest.id)),getting=made[0]?.some(({latest})=>actions.busy===latest.id);
  const empty=()=>{
    if(find)return <Blank icon={<Search size={24}/>} title={`没有找到「${find}」`} action={onAsk&&<AskFound find={find} onAsk={onAsk}/>}>{onAsk?'换个词试试，也可以直接问 AI':'换个词试试'}</Blank>;
    if(only!==null)return kind==='original'?<Blank whole icon={<Folder size={24}/>} title="这里还没有文件">点下面的 + 上传，会直接放进来</Blank>:<Blank whole icon={<Folder size={24}/>} title="这里还没有成果">在这个项目里交给 AI 做的，都会放到这里</Blank>;
    return kind==='original'?<Blank whole icon={<Folder size={24}/>} title="还没有文件" action={<button type="button" onClick={openUpload}>上传文件</button>}>{phone?'点下面的 + 上传':'点下面的 + 上传，或者把文件拖进来'}</Blank>:<Blank whole icon={<Folder size={24}/>} title="还没有成果">交给 AI 做的事，做好的文件都在这里</Blank>;
  };

  return <main className="app-main library-page">
    <TopBar {...chrome} title="资料库" tabs={<LibraryTabs/>}
      action={<button type="button" className="icon-button library-view" aria-label={view==='tiles'?'换成列表':'换成封面'} title={view==='tiles'?'换成列表':'换成封面'} onClick={turn}>{view==='tiles'?<List size={20}/>:<Columns3 size={20}/>}</button>}/>
    <div ref={body} className="library-body library-files" onContextMenu={event=>{
      // 电脑上在卡片上点右键，打开的是同一个菜单
      const more=!phone&&(event.target as Element).closest('article')?.querySelector<HTMLElement>('.library-more > summary');
      if(more){event.preventDefault();more.click();}
    }}>
      {upload.pending&&!upload.open&&kind==='original'&&<div className="library-waiting"><span>还有 {upload.rows.length} 个文件没上传</span><button type="button" onClick={upload.clear}>不传了</button><button type="button" className="is-dark" onClick={openUpload}>继续上传</button></div>}
      {families&&(chips.length>0||only===NONE)&&<LibraryChips label="按项目看" value={only} onChange={look} items={[{id:null,label:'全部',count:count(null)},...chips.map(row=>({id:row.id,label:row.title,count:count(row.id),icon:projectChip(row)})),
        ...(only===NONE||all.some(({latest})=>!where(latest))?[{id:NONE,label:'没归项目',count:count(NONE)}]:[])]}/>}
      <div key={move.key} className="library-move" data-by={move.by}>
        {failure&&<div className="library-box"><Blank icon={<Search size={24}/>} title={`${word}没有读出来`} action={<button type="button" onClick={retry}>再试</button>}>{failure}</Blank></div>}
        {!families&&!failure&&<div className="library-wait" role="status" aria-label={`正在读取${word}`}>{view==='tiles'&&kind==='artifact'?<i className="is-hero"/>:view==='tiles'?<div className="library-tiles">{Array.from({length:4},(_,index)=><i key={index}/>)}</div>:<i className="is-list"/>}</div>}
        {families&&(!files.length?!failure&&<div className="library-box">{empty()}</div>
          :find?<section className="library-group"><h3>找到<em>{files.length}</em></h3>{rows(files)}</section>
          :view==='list'?rows(files)
          :kind==='artifact'?<>
            <MadeHero {...shared} made={made[0]} actions={<>{goOn(hero)?<button type="button" className="is-main" onClick={goOn(hero)}>接着改</button>:<button type="button" className="is-main" disabled={picked} onClick={()=>void askWith(hero)}>用它提问</button>}
              <button type="button" disabled={!!actions.busy} aria-label={got?'已下载，再下一次':'下载'} onClick={()=>void getAll(made[0])}>{getting?<i className="pane-spin" aria-hidden="true"/>:got?'已下载':'下载'}</button></>}/>
            {made.length>1&&<div className="made-cards">{made.slice(1).map(group=><MadeCard key={familyKey(group[0])} {...shared} made={group}/>)}</div>}</>
          :<><section className="library-group"><h3>最近放进来的</h3><div className="library-tiles">{files.slice(0,4).map(family=><FileTile key={familyKey(family)} {...shared} family={family}/>)}</div></section>
            {files.length>4&&<section className="library-group"><h3>更早</h3>{rows(files.slice(4))}</section>}</>)}
      </div>
    </div>
    <PageFind placeholder={kind==='original'?only===null?'搜文件，点 + 上传':'搜这个项目的文件':only===null?'搜 AI 做的成果':'搜这个项目的成果'} value={query} onChange={setQuery}
      onAdd={kind==='original'?toggleUpload:undefined} addLabel="上传文件" above={<UploadCard upload={upload} projects={projects} pick={()=>picker.current?.click()}/>}/>
    <input ref={picker} type="file" hidden multiple accept={upload.limits?.extensions.join(',')} onChange={event=>{take(Array.from(event.target.files??[],file=>({file,path:file.webkitRelativePath||file.name})));event.target.value='';}}/>
    <input ref={once} type="file" hidden accept={target?`.${target.path.split('.').pop()}`:undefined} onChange={event=>{
      const file=event.target.files?.[0];event.target.value='';if(!file||!target)return;
      // 换成原来的名字再传，才算同一个文件的新版本
      take([{file,path:target.path}],target);setTarget(null);
    }}/>
    {over&&<DropHere/>}
    {reads&&<FilePreview key={reading} file={reads.latest} versions={reads.versions} owner={owner} actions={actions} onAccessLost={onAccessLost} onClose={()=>setReading(null)}
      onUse={file=>void askWith(file)} onContinue={goOn(reads.latest)} extra={{options:change([reads]),last:drop,pick:value=>act([reads],value,()=>document.querySelector('.file-pane .more-menu summary')),panel:naming}}/>}
    {!reads&&naming}
  </main>;
}
