import {ArrowLeft,ArrowUpRight,MessageCircle,Minus,PanelsTopLeft} from 'lucide-react';
import type {RefObject} from 'react';
import {SegmentedControl} from '../components/SegmentedControl';
import './WorkbenchChat.css';

export type WorkbenchChatContext={label:string;presentation:'closed'|'floating'|'full';close:()=>void;expand:()=>void;restore:()=>void};
export default function WorkbenchChatLauncher({onOpen,buttonRef}:{onOpen:()=>void;buttonRef:RefObject<HTMLButtonElement|null>}){
 return <button ref={buttonRef} type="button" className="workbench-chat-launcher" onClick={onOpen} aria-label="问 AI"><span className="workbench-ai-orb" aria-hidden="true"/>问 AI</button>;
}
export function WorkbenchChatHeader({context,mode,onModeChange,locked,workEnabled}:{context:WorkbenchChatContext;mode:'聊天'|'工作';onModeChange:(mode:'聊天'|'工作')=>void;locked:boolean;workEnabled:boolean}){
 return <><header className="workbench-chat-header"><strong><MessageCircle size={17}/>问 AI</strong><div><button className="icon-button" type="button" aria-label="打开完整会话" onClick={context.expand}><ArrowUpRight size={17}/></button><button className="icon-button" type="button" aria-label="收起问答" onClick={context.close}><Minus size={17}/></button></div></header><div className="workbench-chat-context"><span title={context.label}><PanelsTopLeft size={14}/>{context.label}</span><SegmentedControl value={mode} options={workEnabled?['聊天','工作']:['聊天']} disabled={locked} onChange={onModeChange} label="会话模式"/></div></>;
}
export function WorkbenchChatReturn({onClick}:{onClick:()=>void}){return <button className="icon-button" type="button" aria-label="返回工作台浮窗" onClick={onClick}><ArrowLeft size={18}/></button>;}
export function WorkbenchChatWelcome({label,disabled,onSelect}:{label:string;disabled:boolean;onSelect:(question:string)=>void}){
 const subject=label.includes('原料')||label.includes('采购')?'原料价格':label.includes('成本')||label.includes('研发')?'产品成本':'产品报价';
 return <><p className="workbench-chat-hint">围绕当前页面提问，也可以继续追问。</p><div className="workbench-chat-suggestions">{[`查看当前${subject}`,`哪些${subject}信息还不完整？`,`整理${subject}摘要`].map(text=><button key={text} type="button" disabled={disabled} onClick={()=>onSelect(text)}>{text}<ArrowUpRight size={14}/></button>)}</div></>;
}
