import {memo,useMemo,useRef,useState,type ReactNode} from 'react';
import {Check,CheckCircle2,Copy,ListPlus} from 'lucide-react';
import Markdown from 'react-markdown';
import {markdownPlugins} from './markdownPlugins';

import type {Rating} from './answerFeedbackApi';
import AnswerFeedback from './AnswerFeedback';
import AnswerEvidence from './AnswerEvidence';
import type {WorkbenchId} from '../types';

import ImagePreview from './ImagePreview';

function ReplyImage({src,alt,onPreview}:{src?:string;alt?:string;onPreview:()=>void}) {
  const [failed,setFailed]=useState(false);
  let allowed=false;
  try {const url=new URL(src||'');allowed=url.protocol==='https:'&&['upload.wikimedia.org','thumb.wikimedia.org','inaturalist-open-data.s3.amazonaws.com','openaccess-cdn.clevelandart.org'].includes(url.hostname)&&!url.username&&!url.password&&!url.port;} catch { /* Invalid model URL stays text. */ }
  if(!allowed||failed)return <span>{alt||'图片'}{failed?'（加载失败，请查看来源）':''}</span>;
  return <><button type="button" aria-label={`放大预览：${alt||'图片'}`} onClick={onPreview} className="reply-image"><img src={src} alt={alt||'搜索结果图片'} loading="lazy" referrerPolicy="no-referrer" onError={()=>setFailed(true)}/></button></>;
}

export default memo(function MessageBody({content,pending=false,children,messageId,rating,evidence,onAccessLost,onOpenSource,onNewWork,review}:{content:string;pending?:boolean;children?:ReactNode;messageId?:string;rating?:Rating|null;evidence?:boolean;onAccessLost?:()=>void;onOpenSource?:(scope:WorkbenchId)=>void;onNewWork?:()=>void;review?:{done:boolean;busy:boolean;onAccept:()=>void}}) {
  const [preview,setPreview]=useState<{src:string;alt:string}|null>(null);
  const components=useMemo<NonNullable<import('react-markdown').Options['components']>>(()=>({
      table:({children})=><div className="message-body__table" role="region" aria-label="回复表格" tabIndex={0}><table>{children}</table></div>,
      td:({children,node:_,...cell})=><td {...cell} className={typeof children==='string'&&/^[+-]?\d[\d\s.,:/％%年月日时分秒-]*$/.test(children.trim())?'message-body__number':undefined}>{children}</td>,
      a:({children,href})=>href?<a href={href} target={href.startsWith('#')?undefined:'_blank'} rel="noreferrer noopener">{children}</a>:<span>{children}</span>,
      img:({src,alt})=><ReplyImage key={src} src={src} alt={alt} onPreview={()=>setPreview({src:src!,alt:alt||'搜索结果图片'})}/>
    }),[]);
  const body=useRef<HTMLDivElement>(null);const [feedback,setFeedback]=useState('');
  const copy=async()=>{
    try {
      if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(content);setFeedback('已复制');window.setTimeout(()=>setFeedback(current=>current==='已复制'?'':current),1500);}
      else if(body.current){const range=document.createRange();range.selectNodeContents(body.current);const selection=window.getSelection();selection?.removeAllRanges();selection?.addRange(range);setFeedback('已选中文本，可使用系统复制操作。');}
    }catch{setFeedback('复制未完成，可选中文本复制。');}
  };
  return <div className="message-body">
    <div className="message-body__text" ref={body}><Markdown remarkPlugins={markdownPlugins} components={components}>{content}</Markdown></div>
    {preview&&<ImagePreview {...preview} onClose={()=>setPreview(null)}/>}
    {children}
    {!pending&&<div className="message-body__actions">
      {evidence&&messageId&&<AnswerEvidence messageId={messageId} onAccessLost={onAccessLost} onOpenSource={onOpenSource}/>}
      <button className="icon-button message-body__copy" type="button" aria-label="复制回复" data-tooltip={feedback||'复制回复'} onClick={()=>void copy()}>{feedback==='已复制'?<Check size={14}/>:<Copy size={14}/>}</button><span className="sr-only" role="status">{feedback}</span>{messageId&&<AnswerFeedback key={messageId} messageId={messageId} initial={rating}/>}
      {onNewWork&&<span className="reply-next"><span className="reply-action-divider" aria-hidden="true"/><button type="button" className="icon-button reply-new-work" aria-label="用这段对话新建工作" data-tooltip="用这段对话新建工作" onClick={onNewWork}><ListPlus size={16} aria-hidden="true"/>新建工作</button></span>}
      {review&&<span className="reply-next"><span className="reply-action-divider" aria-hidden="true"/>{review.done?<span className="icon-button reply-new-work reply-accepted" role="status"><CheckCircle2 size={16} aria-hidden="true"/>已验收</span>:<button type="button" className="icon-button reply-new-work" aria-label="验收此结果" data-tooltip="确认这次结果符合要求，任务标记为已完成" disabled={review.busy} onClick={review.onAccept}><CheckCircle2 size={16} aria-hidden="true"/>{review.busy?'正在验收…':<span>验收<span className="reply-next__more">此结果</span></span>}</button>}</span>}</div>}
  </div>;
});
