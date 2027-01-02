// AI成果共享各页共用的小部件：封面、档位、折叠、菜单、确认、看附件。样式在 airesults.css。
import {useRef,useState,type ReactNode} from 'react';
import {formatOf,type Openable} from '../chat/openable';
import {fileGlyph,LibraryIcon} from '../components/FileIcons';
import {DiscardChangesDialog} from '../components/Interaction';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import {toast} from '../components/Toaster';
import {ChevronDown} from '../icons';
import {attachmentUrl,getAir,KIND_ORDER,type AirAttachment,type Case} from './airesultsData';
import './airesults.css';

export const cx=(...names:(string|false|null|undefined)[])=>names.filter(Boolean).join(' ');
export const TIERS=['一档','二档','三档'];
export const peopleOf=(owner:string)=>owner.split('、').map(name=>name.trim()).filter(Boolean);
export const headcount=(rows:Pick<Case,'owner'>[])=>new Set(rows.flatMap(row=>peopleOf(row.owner))).size;
export const casesOf=(period?:string)=>getAir().cases.filter(c=>!period||c.period===period);
/** 类型的写法有 id 和名称两种，颜色按 id 定。 */
export const kindId=(kind:string)=>{const kinds=getAir().state.kinds;return KIND_ORDER.includes(kind)?kind:Object.keys(kinds).find(id=>kinds[id]===kind)??KIND_ORDER[0];};
export const kindName=(kind:string)=>getAir().state.kinds[kind]??kind;
/** 窄地方只写前半截：「自动化 / 工作流」写「自动化」。 */
export const kindShort=(kind:string)=>kindName(kindId(kind)).split(/[/／]/)[0].trim();
export const kindList=()=>KIND_ORDER.filter(id=>getAir().state.kinds[id]);
/** 封面文案里的断行和重点记号不直接显示。 */
export const oneLine=(text:string)=>text.replace(/\|/g,'，').replace(/\//g,'').replace(/[[\]]/g,'');
export const kindsText=(kinds:string[])=>kinds.map(kindName).join('、');

/** 一项成果的数字和说明；没整理过数字时用「现在」那句。 */
export const figureOf=(c:Case):{fig:string;note:string}=>{
 const cover=c.playbook?.cover;
 if(cover?.fig)return {fig:[cover.fig,cover.unit].filter(Boolean).join(' '),note:cover.note??''};
 return {fig:oneLine(cover?.change||c.after||c.why||c.name),note:cover?.note??''};
};
export const Tag=({tier,rec}:{tier:number|null;rec?:boolean})=>tier?<span className={`aw-g g${tier-1}`}>{TIERS[tier-1]}</span>:rec?<span className="aw-g">推荐</span>:null;
export const State=({tone,children}:{tone:'idle'|'doing'|'wait'|'review'|'done';children:ReactNode})=><span className="aw-dot" data-tone={tone}><i/>{children}</span>;
export const Sec=({title,extra,children,className}:{title?:ReactNode;extra?:ReactNode;children:ReactNode;className?:string})=><section className={className}>{title&&<h4>{title}{extra}</h4>}{children}</section>;

export function Fold({title,children,start=false}:{title:ReactNode;children:ReactNode;start?:boolean}){
 const [open,setOpen]=useState(start);
 return <><button type="button" className="aw-fold" aria-expanded={open} onClick={()=>setOpen(on=>!on)}>{title}<ChevronDown size={16}/></button><div className={cx('aw-more',open&&'on')} inert={!open}><div>{children}</div></div></>;
}
/** 写成一小句字的菜单：点开换一个。 */
export const PickMenu=({label,text,value,options,onSelect,className='',disabled}:{label:string;text:ReactNode;value:string;options:{value:string;label:string;disabled?:boolean;note?:ReactNode;apart?:boolean}[];onSelect:(value:string)=>void;className?:string;disabled?:boolean})=>
 <WorkbenchOptionMenu className={cx('aw-menu',className)} label={label} value={value} options={options} onSelect={onSelect} disabled={disabled} display={<>{text}<ChevronDown size={16}/></>}/>;
export function Picks<Id extends string>({options,on,onPick,label,className,disabled}:{options:{id:Id;label:ReactNode;disabled?:boolean}[];on:readonly Id[]|Id|null;onPick:(id:Id)=>void;label:string;className?:string;disabled?:boolean}){
 const has=(id:Id)=>Array.isArray(on)?on.includes(id):on===id;
 return <div className={cx('aw-picks',className)} role="group" aria-label={label}>{options.map(row=><button key={row.id} type="button" aria-pressed={has(row.id)} disabled={disabled||row.disabled} onClick={()=>onPick(row.id)}>{row.label}</button>)}</div>;
}
export const Bar=({value,full}:{value:number;full:number})=><i><s style={{width:`${full?Math.min(100,value/full*100):0}%`}}/></i>;

/* 五个方面 */
export const DIMS:{name:string;full:number}[]=[{name:'实际成效',full:35},{name:'可复用性',full:25},{name:'跨部门协同',full:15},{name:'推广价值',full:15},{name:'流程影响',full:10}];
export const Dims=({rows}:{rows:{name:string;score:number;full:number}[]})=><div className="aw-dm">{rows.map(row=><div key={row.name}><span>{row.name}</span><Bar value={row.score} full={row.full}/><b className="aw-num">{row.score}<small> / {row.full}</small></b></div>)}</div>;

/* 做之前问一句 */
type Ask={title:string;text?:ReactNode;ok:string;no?:string;run:()=>unknown};
export function useSure():[ReactNode,(ask:Ask)=>void]{
 const [ask,setAsk]=useState<Ask|null>(null);
 return [ask&&<DiscardChangesDialog key="sure" title={ask.title} description={ask.text} cancelLabel={ask.no??'返回'} confirmLabel={ask.ok} intent={/删除|放弃/.test(ask.ok)?'danger':'primary'}
  onCancel={()=>setAsk(null)} onDiscard={()=>{setAsk(null);void ask.run();}}/>,setAsk];
}
export const errorText=(error:unknown,fallback='没有成功，再试一次')=>error instanceof Error&&error.message?error.message:fallback;
export const fail=(what:string,error:unknown)=>{toast(`${what}：${errorText(error)}`,{tone:'error'});};
/** 一次只做一件事；没做成时提示原因。 */
export function useAct(){
 const [busy,setBusy]=useState(''),going=useRef(false);
 const act=async(key:string,what:string,run:()=>Promise<unknown>)=>{if(going.current)return false;going.current=true;setBusy(key);try{await run();return true;}catch(error){fail(what,error);return false;}finally{going.current=false;setBusy('');}};
 return {busy,act};
}

/* 附件：打开的窗在 chat/openable */
export {useFiles,type Openable} from '../chat/openable';
export const fileOf=(a:Pick<AirAttachment,'id'|'filename'|'size'|'image'>,src=attachmentUrl(a.id)):Openable=>({id:a.id,name:a.filename,size:a.size,image:a.image,src,view:src===attachmentUrl(a.id)?`${src}/preview`:undefined,download:src+(src.includes('?')?'&':'?')+'download=true'});
export const FileLines=({files,onOpen}:{files:Openable[];onOpen:(file:Openable,all:Openable[])=>void})=>files.length?<ul className="aw-files">{files.map(file=><li key={file.id}><button type="button" onClick={()=>onOpen(file,files)}><LibraryIcon name={fileGlyph(formatOf(file.name))} size={24}/>{file.name}</button></li>)}</ul>:null;
export const glyphOf=(name:string)=>fileGlyph(formatOf(name));

export {cnDay,cnParts,cnTime,mmdd} from './airesultsDates';
/** 「12 月第 6 项」：编号不像日期 */
export const codeText=(code:string|null|undefined)=>{const m=(code??'').match(/(\d{1,2})-(\d+)$/);return m?`${Number(m[1])} 月第 ${Number(m[2])} 项`:code??'';};
