import {Fragment,useCallback,useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {fileGlyph,LibraryIcon} from '../components/FileIcons';
import {ProjectMark} from '../components/ProjectMark';
import type {Project} from '../types';
import {readFace,isDrawn} from './fileContent';
import {amountOf,dayText,fileName,formatOf,kindOf,momentText,plainName,previewUrl} from './fileFacts';
import type {FileVersion} from './fileVersions';
import {Marked} from './Marked';

export type Family={latest:FileVersion;versions:FileVersion[]};
/** 一件工作里做出来的几个文件，最新的在前 */
export type Made=Family[];
type Shared={owner:string;fresh:string[];/** 归到哪个项目，没归就是空的 */where:(file:FileVersion)=>string;menu:(families:Family[])=>ReactNode;onOpen:(family:Family)=>void};
export const familyKey=(family:Family)=>family.latest.family??family.latest.id;

/** 封面：看得到开头几行、表格的头几排、幻灯片第一页；滚到跟前才读，读不了就放图标 */
export function Face({file,owner}:{file:FileVersion;owner:string}){
  const box=useRef<HTMLSpanElement>(null),[near,setNear]=useState(false),[drawn,setDrawn]=useState(false),format=formatOf(file),image=fileGlyph(format)==='image'&&file.size_bytes<5e6;
  useEffect(()=>{
    const node=box.current;if(!node||!(image||isDrawn(file)))return;
    const watch=new IntersectionObserver(([entry])=>{if(entry.isIntersecting){watch.disconnect();setNear(true);}},{rootMargin:'200px'});
    watch.observe(node);return()=>watch.disconnect();
  },[file,image]);
  const [part,setPart]=useState<DocumentFragment|null>(null),[broken,setBroken]=useState(false);
  useEffect(()=>{
    if(!near||image)return;let live=true;
    void readFace(file,owner).then(found=>{if(live&&found?.childNodes.length){setPart(found);setDrawn(true);}});
    return()=>{live=false;};
  },[near,image,file,owner]);
  const fill=useCallback((node:HTMLSpanElement|null)=>{if(node&&part)node.replaceChildren(part.cloneNode(true));},[part]);
  return <span ref={box} className="file-face" data-format={fileGlyph(format)} data-ready={drawn||undefined}>
    {image&&!broken?near&&<img src={previewUrl(file,owner)} alt="" decoding="async" onLoad={()=>setDrawn(true)} onError={()=>setBroken(true)}/>
      :part?<span ref={fill} className={`file-face__page is-${format}`}/>:null}
    {!drawn&&<LibraryIcon name={fileGlyph(format)} size={44}/>}{/* ds-allow: 封面上的大图标，照定稿 */}
  </span>;
}

/** 按项目看：排成一行，放不下就左右滑 */
export function LibraryChips({label,value,items,onChange}:{label:string;value:string|null;items:{id:string|null;label:string;count:number;icon?:ReactNode;/** 前面隔一道线 */apart?:boolean}[];onChange:(id:string|null)=>void}){
  const row=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    const box=row.current,on=box?.querySelector<HTMLElement>('[aria-pressed=true]');if(!box||!on||box.scrollWidth<=box.clientWidth)return;
    const left=on.offsetLeft-box.offsetLeft;if(left<box.scrollLeft+16||left+on.offsetWidth>box.scrollLeft+box.clientWidth-16)box.scrollLeft=left-20;
  },[value]);
  return <div ref={row} className="library-chips" role="group" aria-label={label}>{items.map(item=><Fragment key={item.id??'all'}>{item.apart&&<i aria-hidden="true"/>}<button type="button" aria-pressed={value===item.id} onClick={()=>onChange(item.id)}>{item.icon}{item.label}<em>{item.count}</em></button></Fragment>)}</div>;
}
export const projectChip=(project:Project)=><ProjectMark icon={project.icon} color={project.color} size={18}/>;

export function FileTile({family,owner,fresh,where,menu,onOpen}:Shared&{family:Family}){
  const file=family.latest;
  return <article className="library-tile" data-family={familyKey(family)} data-fresh={fresh.includes(file.id)||undefined}>
    <button type="button" aria-label={`打开${fileName(file.path)}`} title={file.path} onClick={()=>onOpen(family)}><Face file={file} owner={owner}/>
      <span className="library-name"><LibraryIcon name={fileGlyph(formatOf(file))} size={24}/><span><b>{plainName(file.path)}</b><small>{dayText(file.created_at)} · {where(file)||amount(file)}</small></span></span></button>
    {menu([family])}</article>;
}
const amount=(file:FileVersion)=>amountOf(file)+(file.version>1?` · 第 ${file.version} 版`:'');

export function FileRow({family,fresh,where,menu,onOpen,find='',action}:Shared&{family:Family;find?:string;/** 指上去才出来的按钮 */action:ReactNode}){
  const file=family.latest,day=dayText(file.created_at),project=where(file);
  return <article className="library-row" data-family={familyKey(family)} data-fresh={fresh.includes(file.id)||undefined}>
    <button type="button" aria-label={`打开${fileName(file.path)}`} title={file.path} onClick={()=>onOpen(family)}><LibraryIcon name={fileGlyph(formatOf(file))} size={24}/>
      <span><b><Marked text={plainName(file.path)} find={find}/></b><small>{[day,project,amount(file)].filter(Boolean).join(' · ')}</small></span>
      <em className="is-amount">{amount(file)}</em><em className="is-where">{project}</em><em className="is-day">{day}</em></button>
    {action}{menu([family])}</article>;
}

const titleOf=(made:Made)=>made.length>1&&made[0].latest.work?.title||plainName(made[0].latest.path);
export const madeAsk=(made:Made)=>made[0].latest.work?.ask.replace(/\s+/g,' ').trim()??'';
/** 最新做好的一件，放大：里面有什么、当时怎么说的、接着做什么 */
export function MadeHero({made,actions,...rest}:Shared&{made:Made;actions:ReactNode}){
  const file=made[0].latest,{owner,fresh,where,menu,onOpen}=rest,two=made.length>1;
  // 两个以上时，幻灯片放在后面露出标题，另一个压在前面
  const slides=made.find(row=>formatOf(row.latest)==='pptx'),shown=two?[slides??made[1],...made.filter(row=>row!==(slides??made[1]))].slice(0,2):made;
  return <article className="made-hero" data-family={familyKey(made[0])} data-fresh={fresh.includes(file.id)||undefined}>
    <button type="button" className="made-hero__face" data-two={two||undefined} aria-label={`打开${fileName(file.path)}`} onClick={()=>onOpen(made[0])}>{shown.map(row=><Face key={row.latest.id} file={row.latest} owner={owner}/>)}</button>
    <div className="made-hero__text"><h2>{titleOf(made)}</h2>{madeAsk(made)&&<p className="made-ask">{madeAsk(made)}</p>}
      <div className="made-hero__files">{made.map(row=><button key={row.latest.id} type="button" aria-label={`打开${fileName(row.latest.path)}`} title={fileName(row.latest.path)} onClick={()=>onOpen(row)}><LibraryIcon name={fileGlyph(formatOf(row.latest))} size={20}/>{kindOf(row.latest)}<small>{row.latest.version>1?`第 ${row.latest.version} 版`:amountOf(row.latest)}</small></button>)}</div>
      <div className="made-hero__do">{actions}<em>{[where(file),momentText(file.created_at)].filter(Boolean).join(' · ')}</em></div></div>
    {menu(made)}</article>;
}

export function MadeCard({made,owner,fresh,where,menu,onOpen}:Shared&{made:Made}){
  const file=made[0].latest,ask=madeAsk(made);
  return <article className="library-tile made-card" data-family={familyKey(made[0])} data-fresh={fresh.includes(file.id)||undefined}>
    <button type="button" aria-label={`打开${fileName(file.path)}`} title={file.path} onClick={()=>onOpen(made[0])}><Face file={file} owner={owner}/>
      <span className="made-card__text"><b><LibraryIcon name={fileGlyph(formatOf(file))} size={20}/><i>{titleOf(made)}</i></b>{ask&&<span className="made-ask">{ask}</span>}
        <small>{[dayText(file.created_at),where(file),made.length>1&&`${made.length} 个文件`].filter(Boolean).join(' · ')}</small></span></button>
    {menu(made)}</article>;
}
