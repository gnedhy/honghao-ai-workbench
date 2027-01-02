import {createContext,useContext,useId,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {Pop} from '../components/Pop';
import {LoaderCircle,type LucideIcon} from '../icons';
import './frame.css';

/** 标题栏上留给各页的两个位置：标题后面的小字，和右边的按钮。 */
export const HeadContext=createContext<{extra:HTMLElement|null;tools:HTMLElement|null}>({extra:null,tools:null});
export const Tools=({children}:{children:ReactNode})=>{const {tools}=useContext(HeadContext);return tools&&createPortal(children,tools);};
export const Extra=({children}:{children:ReactNode})=>{const {extra}=useContext(HeadContext);return extra&&createPortal(children,extra);};

/** 正中的小窗口，手机从底部升上来。 */
export function Dialog({title,note,width=400,busy,lead,children,acts,onClose,className=''}:{title:ReactNode;note?:ReactNode;width?:number;busy?:boolean;/** 标题左边的头像 */lead?:ReactNode;children?:ReactNode;acts?:ReactNode;onClose:()=>void;className?:string}) {
  const id=useId();
  return <Pop middle sheet labelledBy={id} width={width} busy={busy} onClose={onClose} className={`sx-dialog ${className}`}>
    {lead?<header>{lead}<div><h3 id={id}>{title}</h3>{note&&<p>{note}</p>}</div></header>:<><h3 id={id}>{title}</h3>{note&&<p>{note}</p>}</>}
    {children}{acts&&<footer>{acts}</footer>}
  </Pop>;
}
/** 做之前问一句。 */
export const Sure=({title,note,yes,no='取消',busy,disabled,onYes,onClose,children}:{title:ReactNode;note?:ReactNode;yes:string;no?:string;busy?:boolean;disabled?:boolean;onYes:()=>void;onClose:()=>void;children?:ReactNode})=>
  <Dialog title={title} note={note} busy={busy} onClose={onClose} acts={<><button type="button" className="sx-btn" autoFocus disabled={busy} onClick={onClose}>{no}</button><button type="button" className="sx-btn is-main" disabled={busy||disabled} onClick={onYes}>{yes}</button></>}>{children}</Dialog>;

/** 一排里选一个，选中的是一块白。 */
export function Seg<Id extends string>({label,value,items,onChange,disabled,className=''}:{label:string;value:Id;items:readonly {id:Id;label:ReactNode}[];onChange:(id:Id)=>void;disabled?:boolean;className?:string}) {
  return <div className={`sx-seg ${className}`} role="radiogroup" aria-label={label} onKeyDown={event=>{
    const step=['ArrowRight','ArrowDown'].includes(event.key)?1:['ArrowLeft','ArrowUp'].includes(event.key)?-1:0;if(!step)return;
    event.preventDefault();const at=(items.findIndex(item=>item.id===value)+step+items.length)%items.length;
    onChange(items[at].id);event.currentTarget.querySelectorAll('button')[at]?.focus();
  }}>{items.map(item=><button key={item.id} type="button" role="radio" aria-checked={item.id===value} tabIndex={item.id===value?0:-1} disabled={disabled} onClick={()=>{if(item.id!==value)onChange(item.id);}}>{item.label}</button>)}</div>;
}
/** 整页正在读取、读不到、还没有内容。 */
export const Wait=({children='正在读取'}:{children?:ReactNode})=><div className="sx-none" role="status"><LoaderCircle size={20} className="sx-spin" aria-hidden="true"/><p>{children}</p></div>;
export const Fail=({title,note='请检查网络后重试',action='重新加载',onAction}:{title:ReactNode;note?:ReactNode;action?:string;onAction?:()=>void})=><div className="sx-none" role="alert"><h3>{title}</h3>{note&&<p>{note}</p>}{onAction&&<button type="button" className="sx-btn" onClick={onAction}>{action}</button>}</div>;
export const None=({icon:Icon,title,note,children}:{icon?:LucideIcon;title:string;note?:string;children?:ReactNode})=><div className="sx-none" role="status">{Icon&&<i><Icon size={24} aria-hidden="true"/></i>}<h3>{title}</h3>{note&&<p>{note}</p>}{children}</div>;
/** 已有内容上面的一条提醒。 */
export const Warn=({children,action='重试',onAction}:{children:ReactNode;action?:string;onAction?:()=>void})=><div className="sx-warn" role="alert"><span>{children}</span>{onAction&&<button type="button" className="sx-btn" onClick={onAction}>{action}</button>}</div>;
/** 名称旁边的问号，停上去看说明。 */
export const Hint=({text}:{text:string})=><button type="button" className="sx-hint" data-tooltip={text} data-tooltip-tap="" aria-label={text}>?</button>;
