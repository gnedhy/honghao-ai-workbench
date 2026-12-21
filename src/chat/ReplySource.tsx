import {Suspense,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {ArrowUpRight,ChevronFirst,ChevronLeft,ChevronRight,MessageCircle,X} from 'lucide-react';
import {useReplyContext} from './useHandoff';
import {Drawer} from '../components/Drawer';
import {SegmentedControl} from '../components/SegmentedControl';
import {messageText} from './messagePresentation';
import MessageBody from './LazyMessageBody';

type Entry={id:string;text:string};
type Turn={n:number;user?:Entry;assistant?:Entry};
type Page={total:number;turns:Turn[]};
type Source={url:string;owner:string;lost:(error:unknown)=>boolean};
const tabs=['消息摘要','对话原文'] as const;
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
function Read({url,owner,lost,children}:Source&{children:(page:Page)=>ReactNode}){
  const {data:page,error,retry}=useReplyContext<Page>(url,owner,lost);
  if(error)return <button type="button" onClick={retry}>读取失败，重试</button>;
  return page?children(page):<small role="status">正在读取…</small>;
}

function excerpt(text:string){
  const value=text.trim();
  if(value.length<=600&&value.split('\n').length<=12)return value;
  return value.replace(/^( *`{3,}| *~{3,})[^\n]*\n[\s\S]*?(?:^\1[^\n]*$|(?![\s\S]))/gm,'\n\n').split(/\n\s*\n/)
    .map(part=>part.trim()).find(part=>part&&part.length<=600&&!/^\s*(?:#{1,6}\s|\|)|^\s*:?[-]{3,}\s*\|/m.test(part));
}

type Jump=(row:Turn)=>void;
function Answer({row,jump}:{row:Turn;jump:Jump}){
  const text=row.assistant?.text,body=text&&excerpt(text);
  return <>{text&&<blockquote>{body&&body!==text.trim()&&<small>原文摘录</small>}
    {body?<Suspense fallback={body}><MessageBody pending content={body}/></Suspense>:'完整回复请在原文中查看。'}</blockquote>}
    <button type="button" className="reply-card__jump" onClick={()=>jump(row)}>查看原文<ArrowUpRight size={14} aria-hidden="true"/></button></>;
}

function EarlierTurn({row,source,jump}:{row:Turn;source:Source;jump:Jump}){
  const [opened,setOpened]=useState(false);
  return <details className="fold reply-card" onToggle={event=>{if(event.currentTarget.open)setOpened(true);}}>
    <summary><ChevronRight size={16} aria-hidden="true"/><span>{questionTitle(row)}</span><small>{row.assistant?.text.split('\n').map(line=>line.trim()).find(line=>line&&!/^[#|>`~]/.test(line))?.replace(/\*\*|__/g,'')}</small></summary>
    {opened&&<Read {...source} url={source.url+'?excerpt=true&turn='+row.n}>{page=><Answer row={page.turns[0]} jump={jump}/>}</Read>}
  </details>;
}

function HistoryPager({start,end,total,group=false,change}:{start:number;end:number;total:number;group?:boolean;change:(end:number)=>void}){
  const unit=group?'组':'轮';
  function button(label:string,Icon:typeof ChevronLeft,to:number,disabled:boolean){
    return <button type="button" className="icon-button" data-tooltip={label} aria-label={label} disabled={disabled}
      onClick={()=>change(to)}><Icon size={16} aria-hidden="true"/></button>;
  }
  return <nav className="audit-pagination" aria-label={group?'之前的对话分页':'对话原文分页'}>
    {group&&button('跳到最早一组',ChevronFirst,(total-1)%5+1,start===1)}
    {button('上一'+unit,ChevronLeft,start-1,start===1)}
    <small aria-live="polite">{group?`${start}–${end} 轮`:`${end} / ${total}`}</small>
    {button('下一'+unit,ChevronRight,Math.min(total,end+(group?5:1)),end===total)}
  </nav>;
}

function Rounds({page,source,jump,summary}:{page:Page;source:Source;jump:Jump;summary?:string}){
  const total=page.total-1;
  const [end,setEnd]=useState(total);
  const selected=page.turns[page.turns.length-1];
  const list=(rows:Turn[])=>rows.map(row=><EarlierTurn key={row.n} row={row} source={source} jump={jump}/>);
  return <div className="reply-summary"><article className="reply-card reply-card--selected"><small>所选回复</small><h3>{questionTitle(selected)}</h3><Answer row={selected} jump={jump}/></article>
    {total>0&&<section><header className="reply-nav-row"><small>之前的对话</small>{total>5&&
      <HistoryPager group start={Math.max(1,end-4)} end={end} total={total} change={setEnd}/>}</header>
      {end!==total?<Read key={end} {...source} url={source.url+'?end='+end}>{data=>list(data.turns)}</Read>:list(page.turns.slice(0,-1))}</section>}
    {summary&&<details className="fold reply-card"><summary><ChevronRight size={16} aria-hidden="true"/><span>转工作摘要</span></summary>
      <Suspense fallback={summary}><MessageBody pending content={summary}/></Suspense></details>}
  </div>;
}

function Original({row,target}:{row:Turn;target:string}){
  const anchor=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{anchor.current?.focus({preventScroll:true});anchor.current?.scrollIntoView({block:'start',behavior:'instant'});},[row,target]);
  return (['user','assistant'] as const).map(role=>{
    const entry=row[role];
    return entry&&<div key={entry.id} ref={entry.id===target?anchor:undefined} tabIndex={-1} data-message-id={entry.id} className={'conversation-entry conversation-entry--'+role}>
      <div className={'chat-turn chat-turn--'+role} aria-label={role==='user'?'用户':'助手'}>{role==='user'?<p>{question(row)}</p>:<MessageBody pending content={entry.text}/>}</div>
    </div>;
  });
}

export function ReplySource({title,count,summary,onRemove,...source}:Source&{title:string;count:number;summary?:string;onRemove:()=>void}){
  const [tab,setTab]=useState<typeof tabs[number]|null>(null),[turn,setTurn]=useState(0),[target,setTarget]=useState('');
  return <div className="reply-context"><span className="reply-chip">
      <button type="button" className="reply-chip__open" aria-haspopup="dialog" title="查看消息摘要和对话原文" onClick={()=>{setTurn(0);setTarget('');setTab('消息摘要');}}>
        <MessageCircle size={14} aria-hidden="true"/><span>{title}</span><small>{count} 条消息</small></button>
      <button type="button" className="reply-chip__remove" aria-label="移除来源聊天" data-tooltip="移除来源聊天" onClick={onRemove}><X size={14} strokeWidth={1.75} aria-hidden="true"/></button>
    </span>
    {tab&&<Drawer panel title={title} label="来源聊天" className="reply-history" bodyClassName="reply-history-body" closeLabel="关闭聊天记录" onClose={()=>setTab(null)}>
      <Read {...source}>{page=><><header className="reply-nav-row"><SegmentedControl options={tabs} value={tab} onChange={setTab} label="查看聊天记录" idPrefix="reply-source-"/>
      {tab===tabs[1]&&page.total>1&&<HistoryPager start={turn||page.total} end={turn||page.total} total={page.total} change={n=>{setTarget('');setTurn(n);}}/>}</header>
      <div role="tabpanel" id="reply-source-消息摘要" aria-labelledby="reply-source-消息摘要-tab" hidden={tab!==tabs[0]}>
        <Rounds summary={summary} page={page} source={source} jump={row=>{setTurn(row.n);setTarget((row.assistant??row.user)!.id);setTab(tabs[1]);}}/>
      </div>{tab===tabs[1]&&<div role="tabpanel" id="reply-source-对话原文" aria-labelledby="reply-source-对话原文-tab">
        <Read key={turn} {...source} url={source.url+'?turn='+(turn||page.total)}>{data=>{
          const row=data.turns[0];
          return <Suspense fallback="正在打开原文…"><Original row={row} target={target||(row.user??row.assistant)!.id}/></Suspense>;
        }}</Read></div>}</>}</Read>
    </Drawer>}
  </div>;
}
