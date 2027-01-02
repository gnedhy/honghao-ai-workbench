import {createContext,useContext,useEffect,useRef,type ButtonHTMLAttributes,type KeyboardEvent,type ReactNode} from 'react';
import {ChevronDown,ChevronRight,LoaderCircle,type LucideIcon} from '../icons';
import {Switch} from '../components/Switch';
import './settings.css';

/** 一行：左边名称和说明，右边开关、按钮或数字。 */
export function Row({title,note,lead,children,className='',tone}:{title:ReactNode;note?:ReactNode;lead?:ReactNode;children?:ReactNode;className?:string;tone?:'bad'}) {
  return <div className={`st-row ${className}`} data-tone={tone}>{lead}<span className="st-row__text"><b>{title}</b>{note&&<small>{note}</small>}</span>{children}</div>;
}
/** 点进下一页的一行。 */
export function GoRow({title,note,value,lead,onClick,disabled,label,plain}:{/** 不画箭头 */plain?:boolean;title:ReactNode;note?:ReactNode;value?:ReactNode;lead?:ReactNode;onClick:()=>void;disabled?:boolean;label?:string}) {
  return <button type="button" className="st-row" aria-label={label} disabled={disabled} onClick={onClick}>{lead}<span className="st-row__text"><b>{title}</b>{note&&<small>{note}</small>}</span>{value!==undefined&&value!==''&&<em>{value}</em>}{!plain&&<ChevronRight className="st-go" size={16} aria-hidden="true"/>}</button>;
}
/** 点开在原地看的一行。 */
export function Fold({title,note,value,open,onToggle,children,label,menu,small,level=0}:{title:ReactNode;note?:ReactNode;value?:ReactNode;open:boolean;onToggle:()=>void;children?:ReactNode;label?:string;menu?:ReactNode;small?:boolean;level?:number}) {
  return <div className="st-fold" data-small={small||undefined} data-level={level||undefined} style={level?{'--level':level} as React.CSSProperties:undefined}><div className="st-fold__head"><button type="button" className="st-row" aria-label={label} aria-expanded={open} onClick={onToggle}><span className="st-row__text"><b>{title}</b>{note&&<small>{note}</small>}</span>{value!==undefined&&<em>{value}</em>}<ChevronDown className="st-turn" size={16} aria-hidden="true"/></button>{menu}</div>
    <div className="st-fold__box" data-open={open||undefined} inert={!open}><div>{children}</div></div></div>;
}
export const Card=({children,className='',...rest}:{children:ReactNode;className?:string;'aria-label'?:string;role?:string})=><div className={`st-card ${className}`} {...rest}>{children}</div>;
export const Title=({children,action,id}:{children:ReactNode;action?:ReactNode;id?:string})=><h3 className="st-title" id={id}><span>{children}</span>{action}</h3>;
export const Note=({children,...rest}:{children:ReactNode;role?:string;id?:string})=><p className="st-note" {...rest}>{children}</p>;
export const Lead=({children}:{children:ReactNode})=><p className="st-lead">{children}</p>;
export function Btn({tone,className='',children,...rest}:ButtonHTMLAttributes<HTMLButtonElement>&{tone?:'main'}) {
  return <button type="button" {...rest} className={`st-btn ${tone==='main'?'is-main':''} ${className}`}>{children}</button>;
}
export const Toggle=({label,on,onChange,disabled,busy,title}:{label:string;on:boolean;onChange:()=>void;disabled?:boolean;busy?:boolean;title?:string})=>
  <Switch className="st-toggle" aria-label={label} aria-checked={on} disabled={disabled} busy={busy} title={title} onClick={onChange}><i/></Switch>;
/** 一排胶囊里选一个：选中的是黑底。 */
export function Chips<Id extends string>({label,value,items,onChange,disabled}:{label:string;value:Id;items:readonly {id:Id;label:ReactNode}[];onChange:(id:Id)=>void;disabled?:boolean}) {
  const move=(event:KeyboardEvent<HTMLElement>)=>{
    const step=['ArrowRight','ArrowDown'].includes(event.key)?1:['ArrowLeft','ArrowUp'].includes(event.key)?-1:0;if(!step)return;
    event.preventDefault();
    const at=(items.findIndex(item=>item.id===value)+step+items.length)%items.length;
    onChange(items[at].id);event.currentTarget.querySelectorAll('button')[at]?.focus();
  };
  return <div className="st-chips" role="radiogroup" aria-label={label} onKeyDown={move}>{items.map(item=><button key={item.id} type="button" role="radio" aria-checked={item.id===value} tabIndex={item.id===value?0:-1} disabled={disabled} onClick={()=>{if(item.id!==value)onChange(item.id);}}>{item.label}</button>)}</div>;
}
/** 可以选几个的胶囊。 */
export const Picks=({label,items,onToggle}:{label:string;items:readonly {id:string;label:ReactNode;on:boolean;disabled?:boolean;title?:string}[];onToggle:(id:string)=>void})=>
  <div className="st-chips" role="group" aria-label={label}>{items.map(item=><button key={item.id} type="button" aria-pressed={item.on} aria-disabled={item.disabled||undefined} title={item.title} onClick={()=>{if(!item.disabled)onToggle(item.id);}}>{item.label}</button>)}</div>;
/** 贴在底部的保存条。 */
export function SaveBar({show,text,bad,children}:{show:boolean;text:ReactNode;bad?:boolean;children:ReactNode}) {
  return show?<footer className="st-save"><span role={bad?'alert':'status'} data-bad={bad||undefined}>{text}</span>{children}</footer>:null;
}
export function Nothing({icon:Icon,title,note,children}:{icon:LucideIcon;title:string;note?:string;children?:ReactNode}) {
  return <div className="st-empty" role="status"><Icon size={24} aria-hidden="true"/><b>{title}</b>{note&&<small>{note}</small>}{children}</div>;
}
export const Reading=({children}:{children:ReactNode})=><div className="st-reading" role="status"><LoaderCircle size={20} aria-hidden="true"/><span>{children}</span></div>;
/** 读不到、没做成：写清楚，给一个能点的按钮。 */
export const Trouble=({children,action,onAction}:{children:ReactNode;action?:string;onAction?:()=>void})=><div className="st-trouble" role="alert"><span>{children}</span>{onAction&&<Btn onClick={onAction}>{action??'再试一次'}</Btn>}</div>;
export const Tag=({children,title}:{children:ReactNode;title?:string})=><em className="st-tag" title={title}>{children}</em>;
/** 状态只用一个小圆点表示。 */
export const State=({tone,children}:{tone:'doing'|'wait'|'done'|'bad'|'idle';children:ReactNode})=><span className="st-state" data-tone={tone}><i/>{children}</span>;

/* 窗口里换页和离开前的询问，由设置窗口提供 */
export type Sub={id:string;title:string;arg?:string};
/** keep：返回上一级时改动还在，不用问。 */
export type Guard={dirty:boolean;busy:boolean;discard:()=>void;text?:string;keep?:boolean;/** 能直接保存的页，离开时多给一个「保存」 */save?:()=>Promise<boolean>};
export type Stack={top:Sub|undefined;push:(sub:Sub)=>void;pop:(force?:boolean)=>void;replace:(sub:Sub)=>void;rename:(title:string)=>void;leave:(action:()=>void)=>void;setGuard:(guard:Guard|null)=>void;setBusy:(busy:boolean)=>void;busy:boolean};
export const StackContext=createContext<Stack|null>(null);
export const useStack=()=>useContext(StackContext)!;
/** 这一页有没保存的改动，离开前要问一句。 */
export function useGuard(guard:Guard) {
  const {setGuard}=useStack(),latest=useRef(guard);
  latest.current=guard;
  useEffect(()=>{setGuard({get dirty(){return latest.current.dirty;},get busy(){return latest.current.busy;},get text(){return latest.current.text;},get keep(){return latest.current.keep;},get save(){return latest.current.save;},discard:()=>latest.current.discard()});return()=>setGuard(null);},[setGuard]);
}
