// 一项提报的内容，只看：我的提报、提报管理、核实页都用它。
import {type ReactNode} from 'react';
import {ArrowRight} from '../icons';
import {Figure,Scene} from './airesultsCase';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {MoreMenu} from '../components/MoreMenu';
import {shortTime,type AirState,type PreviewSubmission} from './airesultsData';
import {codeText,cx,fileOf,kindId,Tag,useFiles,type Openable} from './airesultsKit';
import './airesultsMine.css';

/** 「省了多少」没有单独的字段，跟在「现在怎么做」后面单独一行存。 */
const MARK='省了多少：';
export const splitUsage=(usage:string)=>{const at=usage.lastIndexOf('\n'+MARK);return at<0?{now:usage,saved:''}:{now:usage.slice(0,at),saved:usage.slice(at+1+MARK.length).trim()};};
export const joinUsage=(now:string,saved:string)=>saved.trim()?`${now.trim()}\n${MARK}${saved.trim()}`:now.trim();

/** 谁在用，用平常的话说；后台新增的按后台的名字 */
export const scopeText=(id:string,label:string)=>({self:'只有我用',department:'部门里同事在用',center:'同一中心的其他部门在用',cross_center:'其他中心也在用',company:'全公司都能用'} as Record<string,string>)[id]??label;
/** 表单里选的时候用的短说法 */
export const scopePick=(id:string,label:string)=>({self:'只有我',department:'部门里同事',center:'中心里别的部门',cross_center:'别的中心',company:'全公司'} as Record<string,string>)[id]??label;
export type ItemMenu={value:string;label:string;icon:ReactNode}[];
export function ItemPane({m,state,tag,note,menu,onMenu,pictureUrl,action,onClose}:{m:PreviewSubmission&{result?:{tier:number|null;recommended:boolean}|null};state:Pick<AirState,'kinds'|'reuse_scopes'>;tag?:ReactNode;note?:ReactNode;menu?:ItemMenu;onMenu?:(value:string,close:()=>void)=>void;
 /** 收到核实消息的人看别人的提报：附件只有截图，从这里取。 */pictureUrl?:(id:string)=>string;action?:(close:()=>void)=>ReactNode;onClose:()=>void}){
 const [files,open]=useFiles(),{now,saved}=splitUsage(m.usage),list:Openable[]=m.attachments.filter(a=>a.role!=='deck').map(a=>fileOf(a,pictureUrl?.(a.id)));
 const kinds=m.kinds.map(kind=>state.kinds[kind]??kind).join('、'),use=m.reuse_scope&&scopeText(m.reuse_scope,state.reuse_scopes[m.reuse_scope]),none=<i>没填</i>,[owner,...partners]=m.owner_name.split('、');
 const facts=[m.status==='submitted'&&m.submitted_at?`${shortTime(m.submitted_at)} 提交`:'草稿只有自己看得到',m.updated_at&&`${shortTime(m.updated_at)} 更新`].filter(Boolean).join('，');
 const row=(name:string,value:ReactNode)=><div><small>{name}</small><div>{value||none}</div></div>;
 return <><DialogPane label={m.name||'还没写名称'} className="aw-d aw-mid aw-entry" onClose={onClose} header={close=><><b title={m.name}>{m.name||'还没写名称'}</b><em>{m.code?codeText(m.code):'草稿'}</em>{tag??(m.result&&<Tag tier={m.result.tier} rec={m.result.recommended}/>)}<span className="pane__gap"/>{menu&&menu.length>0&&<MoreMenu label="更多操作" options={menu} onSelect={value=>onMenu?.(value,close)}/>}<PaneClose onClick={close}/></>}>
  {close=><><div className="pane__body aw-body" tabIndex={-1}>
   {m.status==='draft'&&m.missing.length>0&&<p className="aw-ai">还差 {m.missing.join('、')}。</p>}
   <Scene kind={kindId(m.kinds[0]??'')} className="is-hero"><small>{[kinds,use].filter(Boolean).join('，')}</small>{saved?<Figure text={saved}/>:<strong className="aw-fig is-text">{m.name||'还没写名称'}</strong>}</Scene>
   <div className="aw-turn"><div><small>原来</small><p>{m.problem||none}</p></div><ArrowRight size={18}/><div><small>现在</small><p>{now||none}</p></div></div>
   <div className="aw-rows">{row('提报人',[owner,m.owner_department].filter(Boolean).join('，'))}{partners.length>0&&row('一起做的',partners.join('、'))}{row('好处',m.effect)}{row('谁在用',[use,m.scope_note].filter(Boolean).join('，'))}
    {row(pictureUrl?'截图':'附件',list.length>0&&<div className="aw-attach">{list.map(file=><button key={file.id} type="button" onClick={()=>open(file,list)}>{file.name}</button>)}</div>)}</div>
  </div><footer className={cx('aw-end',!action&&'is-quiet')}><small>{action&&note?note:[facts,note].filter(Boolean).join('，')}</small>{action?.(close)}</footer></>}</DialogPane>{files}</>;
}
