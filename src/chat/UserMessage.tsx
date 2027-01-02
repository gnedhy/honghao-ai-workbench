import {Suspense,useEffect,useState,type ReactNode} from 'react';
import {GitBranch,Pencil} from '../icons';
import {MessageEdit} from './onDemand';
import './thread.css';
import {CopyButton} from './CopyButton';
import {splitQuote,withQuote} from './quoted';

const MINUTE=60_000;
/** 发出不久用相对说法，隔天以后写具体日期。 */
export function sentTime(value:string,now=Date.now()){
  const sent=new Date(value),ago=now-sent.getTime();
  if(!Number.isFinite(ago))return '';
  if(ago<MINUTE)return '刚刚';
  if(ago<60*MINUTE)return `${Math.floor(ago/MINUTE)}分钟前`;
  const today=new Date(now),clock=`${String(sent.getHours()).padStart(2,'0')}:${String(sent.getMinutes()).padStart(2,'0')}`;
  if(sent.toDateString()===today.toDateString())return clock;
  return `${sent.getFullYear()===today.getFullYear()?'':`${sent.getFullYear()}年`}${sent.getMonth()+1}月${sent.getDate()}日 ${clock}`;
}

/** 用户说的话；带引用的，引用单独放在上面。 */
export function Said({children}:{children:string}){
  const {quote,text}=splitQuote(children);
  return <>{quote&&<blockquote className="said-quote">{quote}</blockquote>}<div className="chat-turn chat-turn--user"><p>{text}</p></div></>;
}

/** 用户消息：气泡，以及悬停（手机上点一下）才出现的时间、新开会话、修改和复制。 */
export function UserMessage({text:said,sentAt,busy,onFork,onEdit:save,children}:{text:string;sentAt:string;busy?:boolean;onFork?:()=>void;onEdit?:(text:string)=>Promise<void>;children?:ReactNode}){
  const {quote,text,quoted,rest}=splitQuote(said);
  const onEdit=save&&((value:string)=>save((quoted?withQuote(quote,value):value)+rest));// 修改时只改自己的话，引用保留
  const [now,setNow]=useState(Date.now);
  // 记下改的是哪一版：发送成功后内容换了，编辑框自然收起；失败时内容没变，改到一半的文字还在
  const [edit,setEdit]=useState<{of:string;value:string}|null>(null);
  const draft=edit&&edit.of===text?edit.value:null;
  const setDraft=(value:string|null)=>setEdit(value===null?null:{of:text,value});
  const recent=now-Date.parse(sentAt)<60*MINUTE;
  useEffect(()=>{if(!recent)return;const timer=window.setInterval(()=>setNow(Date.now()),MINUTE/2);return()=>window.clearInterval(timer);},[recent]);
  const editing=draft!==null&&Boolean(onEdit||busy);
  const bubble=<div className="user-message" tabIndex={-1}><Said>{said}</Said>
    {children&&<div className="user-attachments">{children}</div>}
    <div className="user-message-meta"><time dateTime={sentAt} title={new Date(sentAt).toLocaleString('zh-CN')}>{sentTime(sentAt,now)}</time>
      <CopyButton label="复制消息" text={()=>text}/>
      {onEdit&&<button className="message-body__copy" type="button" aria-label="改一改，重新问" data-tooltip="改一改，重新问" disabled={busy} onClick={()=>setDraft(text)}><Pencil size={18}/></button>}
      {onFork&&<button className="message-body__copy" type="button" aria-label="从这里新开聊天" data-tooltip="从这里新开聊天" disabled={busy} onClick={onFork}><GitBranch size={18}/></button>}</div>
  </div>;
  return editing?<Suspense fallback={bubble}><MessageEdit text={text} draft={draft} busy={Boolean(busy)} onDraft={setDraft} onSend={onEdit}/></Suspense>:bubble;
}
