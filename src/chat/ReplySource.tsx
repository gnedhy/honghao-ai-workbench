import {Suspense,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {ChevronDown,Talk,X} from '../icons';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {useReplyContext} from './useHandoff';
import {messageText} from './messagePresentation';
import MessageBody from './LazyMessageBody';
import './replySource.css';

type Entry={id:string;text:string};
type Turn={n:number;user?:Entry;assistant?:Entry};
type Page={total:number;turns:Turn[]};
type Source={url:string;owner:string;lost:(error:unknown)=>boolean};
const question=(row:Turn)=>row.user&&messageText({role:'user',content:row.user.text});
function questionTitle(row:Turn){
  const text=question(row);
  if(!text)return '助手回复';
  // Table cells belong in the original transcript, even when the question follows the table.
  const prose=text.replace(/^.*\|.*\r?\n[ \t|:-]*-{3}[ \t|:-]*(?:\r?\n[^\n]*\|[^\n]*)*/gm,'');
  const line=prose.split(/\r?\n/).map(part=>part.trim()).find(part=>part&&!part.startsWith('|'));
  if(!line)return '表格内容';
  const chars=Array.from(line);
  return chars.length>64?chars.slice(0,64).join('')+'…':line;
}
const firstLine=(row:Turn)=>row.assistant?.text.split('\n').map(line=>line.trim()).find(line=>line&&!/^[#|>`~]/.test(line))?.replace(/\*\*|__/g,'');
function Read({url,owner,lost,children}:Source&{children:(page:Page)=>ReactNode}){
  const {data:page,error,retry}=useReplyContext<Page>(url,owner,lost);
  if(error)return <button type="button" className="reply-talk__more" onClick={retry}>没有读出来，再试一次</button>;
  return page?children(page):<p className="waiting" role="status"><b>正在读取</b></p>;
}
function Line({title,note,start=false,children}:{title:string;note?:string;start?:boolean;children:()=>ReactNode}){
  const [open,setOpen]=useState(start),[seen,setSeen]=useState(start);
  return <section className="reply-talk__turn"><button type="button" aria-expanded={open} onClick={()=>{setOpen(!open);setSeen(true);}}><span><b>{title}</b>{!open&&note&&<small>{note}</small>}</span><ChevronDown size={18} aria-hidden="true"/></button>
    <div className="ui-collapse" data-open={open}><div>{seen&&children()}</div></div></section>;
}
/** 一问一答，点开看完整的原文。 */
const Round=({row,source,start}:{row:Turn;source:Source;start?:boolean})=><Line title={questionTitle(row)} note={firstLine(row)} start={start}>{()=><Read {...source} url={source.url+'?turn='+row.n}>{({turns:[full]})=><>
  {full.user&&<div className="chat-turn chat-turn--user" aria-label="用户"><p>{question(full)}</p></div>}
  {full.assistant&&<div className="chat-turn chat-turn--assistant" aria-label="助手"><Suspense fallback={full.assistant.text}><MessageBody pending still content={full.assistant.text}/></Suspense></div>}</>}</Read>}</Line>;
function Before({end,source}:{end:number;source:Source}){
  const [shown,show]=useState(false);
  return shown?<Read {...source} url={source.url+'?end='+end}>{page=><Rounds rows={page.turns} source={source}/>}</Read>
    :<button type="button" className="reply-talk__more" onClick={()=>show(true)}>看更早的 {end} 轮</button>;
}
const Rounds=({rows,source,last}:{rows:Turn[];source:Source;last?:number})=><>{rows[0]?.n>1&&<Before end={rows[0].n-1} source={source}/>}{rows.map(row=><Round key={row.n} row={row} source={source} start={row.n===last}/>)}</>;
function Talks({page,source,summary}:{page:Page;source:Source;summary?:string}){
  const end=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{end.current?.lastElementChild?.scrollIntoView({block:'start',behavior:'instant'});},[]);
  return <div ref={end}>{summary&&<Line title="AI 会带走的要点">{()=><Suspense fallback={summary}><MessageBody pending still content={summary}/></Suspense>}</Line>}
    <Rounds rows={page.turns} source={source} last={page.turns.at(-1)?.n}/></div>;
}

/** 交给 AI 时带上的聊天：点开能看带了哪些，叉掉就不带。 */
export function ReplySource({title,count,summary,onRemove,...source}:Source&{title:string;count:number;summary?:string;onRemove:()=>void}){
  const [open,setOpen]=useState(false);
  return <div className="hand-off__context"><button type="button" className="hand-off__look" aria-haspopup="dialog" title="看带了哪些聊天" onClick={()=>setOpen(true)}><Talk size={17/* ds-allow: 尺寸照定稿 */} aria-hidden="true"/>{title}</button>
    <button type="button" aria-label="不带前面的聊天" title="不带" onClick={onRemove}><X size={14}/></button>
    {open&&<DialogPane label="带上的聊天" className="reply-talk" onClose={()=>setOpen(false)} header={close=><><b>带上的聊天</b><em>{count} 条消息</em><span className="pane__gap"/><PaneClose onClick={close}/></>}>
      <div className="pane__body" tabIndex={0}><Read {...source}>{page=><Talks page={page} source={source} summary={summary}/>}</Read></div></DialogPane>}
  </div>;
}
