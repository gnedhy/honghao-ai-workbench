import {lazy,memo,Suspense,useCallback,useContext,useEffect,useMemo,useState,type ReactNode} from 'react';
import {CheckCircle2,GitBranch,Image as ImageIcon,ListPlus,Maximize,RotateCw} from 'lucide-react';
import Markdown from 'react-markdown';
import {markdownPlugins} from './markdownPlugins';

import type {Rating} from './answerFeedbackApi';
import {CopyButton} from './CopyButton';
import AnswerFeedback from './AnswerFeedback';
import AnswerEvidence from './AnswerEvidence';
import type {WorkbenchId} from '../types';

import ImagePreview,{type PreviewImage} from './ImagePreview';
import {allowedImage,hasBoard,hasPicture,onlyFollowUps,segments,toCopy} from './visualBlocks';
import {toast} from '../components/Toaster';
import {retry} from './retry';
import {PlanCard,type PlanView} from './PlanCard';
import {besidesPlan} from './plans';
import {outputPath,ReplyMessage,ReplyFilesContext,ReplyFilesSetter,type ReplyFiles} from './replyFiles';

// 组件库较大，第一次出现可视化回复时才加载
let toMarkdown:((source:string,message?:string)=>string)|null=null;
// 开发模式下 OpenUI 会自动从公网加载调试工具，还会拦截 Esc；先占住它的开关
if(import.meta.env.DEV)(globalThis as Record<symbol,unknown>)[Symbol.for('openui.devtools.autoMount')]=true;
export const loadVisual=()=>retry(()=>import('./ReplyVisual')).then(module=>{toMarkdown=module.toMarkdown;return module;});
const VisualFailed=()=><p className="message-body__visual-state" data-failed="true">图表没有加载成功，请检查网络后重新打开页面。</p>;
const ReplyVisual=lazy(()=>loadVisual().catch(()=>({default:VisualFailed as unknown as Awaited<ReturnType<typeof loadVisual>>['default']})));

// 用到才下载；下载不到时收起，按钮可以再点
const ReplyPicture=lazy(()=>retry(()=>import('./ReplyImage')).catch(()=>({default:PictureFailed as unknown as typeof import('./ReplyImage')['default']})));
function PictureFailed({onClose}:{onClose:()=>void}){useEffect(()=>{toast('图片功能没有加载成功，请刷新页面后重试。',{tone:'error'});onClose();},[onClose]);return null;}

/** 同一个会话里现在能看到的回复图片，按出现顺序；同一张只算一次。不在会话里的只看这条回复。 */
function near(button:HTMLElement):PreviewImage[]{
  const scope=button.closest('.work-thread__messages,.archive-messages')??button.closest('.message-body')!;
  const found=new Map<string,string>();
  for(const image of scope.querySelectorAll<HTMLImageElement>('.reply-image img')){const src=image.getAttribute('src')!;if(!found.has(src)&&image.getClientRects().length)found.set(src,image.alt);}
  return [...found].map(([src,alt])=>({src,alt}));
}

function ReplyImage({src,alt,onPreview}:{src?:string;alt?:string;onPreview:(images:PreviewImage[])=>void}) {
  const [failed,setFailed]=useState(false);
  const allowed=allowedImage(src||'');
  if(!allowed||failed)return <span>{alt||'图片'}{failed?'（加载失败，请查看来源）':''}</span>;
  return <><button type="button" aria-label={`放大预览：${alt||'图片'}`} onClick={event=>onPreview(near(event.currentTarget))} className="reply-image"><img src={src} alt={alt||'搜索结果图片'} loading="lazy" referrerPolicy="no-referrer" onError={()=>setFailed(true)}/></button></>;
}

// 智能体常把成果写成服务器上的 outputs/ 路径，浏览器打不开：有对应文件就直接下载，没有就只显示文字
function ReplyLink({href,children}:{href?:string;children?:ReactNode}) {
  const files=useContext(ReplyFilesContext);
  const path=href?outputPath(href):null;
  if(path!==null&&files?.paths.includes(path))return <button type="button" className="reply-file-link" onClick={()=>files.download(path)}>{children}</button>;
  if(!href||path!==null)return <span>{children}</span>;
  return <a href={href} target={href.startsWith('#')?undefined:'_blank'} rel="noreferrer noopener">{children}</a>;
}

export default memo(function MessageBody({content,plan,pending=false,children,messageId,rating,evidence,onAccessLost,onOpenSource,onNewWork,onFollowUp,review,onRegenerate,onBranch,actionBusy=false,question,sentAt}:{/** 对应的提问和回复时间，给了才能把图表回复生成图片 */question?:string;sentAt?:string;plan?:PlanView;onRegenerate?:()=>void;onBranch?:()=>void;actionBusy?:boolean;onFollowUp?:(value:string)=>void;content:string;pending?:boolean;children?:ReactNode;messageId?:string;rating?:Rating|null;evidence?:boolean;onAccessLost?:()=>void;onOpenSource?:(scope:WorkbenchId)=>void;onNewWork?:()=>void;review?:{done:boolean;busy:boolean;onAccept:()=>void}}) {
  const [preview,setPreview]=useState<(PreviewImage&{images:PreviewImage[]})|null>(null);
  const components=useMemo<NonNullable<import('react-markdown').Options['components']>>(()=>({
      table:({children})=><div className="message-body__table" role="region" aria-label="回复表格" tabIndex={0}><table>{children}</table></div>,
      td:({children,node:_,...cell})=><td {...cell} className={typeof children==='string'&&/^[+-]?\d[\d\s.,:/％%-]*$/.test(children.trim())?'message-body__number':undefined}>{children}</td>,
      a:({children,href})=><ReplyLink href={href}>{children}</ReplyLink>,
      img:({src,alt})=><ReplyImage key={src} src={src} alt={alt} onPreview={images=>setPreview({src:src!,alt:alt||'搜索结果图片',images})}/>
    }),[]);
  const [files,setFiles]=useState<ReplyFiles|null>(null);
  const [picture,setPicture]=useState(false);const closePicture=useCallback(()=>setPicture(false),[]);
  const besides=plan?besidesPlan(content,plan.text):null;
  const shown=besides??content;
  const parts=useMemo(()=>segments(shown),[shown]);
  const from=useMemo(()=>({id:messageId,pending}),[messageId,pending]);
  const markdown=(text:string)=><Markdown remarkPlugins={markdownPlugins} components={components}>{text}</Markdown>;
  // 开始生成时就先取组件库，等图表内容到达时不用再等下载
  useEffect(()=>{if(pending)void loadVisual().catch(()=>{});},[pending]);
  const text=(followUp:typeof onFollowUp|null=onFollowUp)=><ReplyMessage value={from}><div className="message-body__text">{parts.map((part,index)=>part.kind==='text'?<Markdown key={index} remarkPlugins={markdownPlugins} components={components}>{part.text}</Markdown>
      :onlyFollowUps(part.source)&&(pending||!followUp)?null:<Suspense key={index} fallback={onlyFollowUps(part.source)?null:<p className="message-body__visual-state" role="status">图表正在加载…</p>}><ReplyVisual theme={part.theme} source={part.source} live={pending} onFollowUp={pending?undefined:followUp??undefined}/></Suspense>)}</div></ReplyMessage>;
  return <div className="message-body">
    <ReplyFilesContext value={files}>{text()}{plan&&besides!==null&&<PlanCard plan={plan} render={markdown}/>}</ReplyFilesContext>
    {preview&&<ImagePreview {...preview} onClose={()=>setPreview(null)}/>}
    {picture&&<Suspense fallback={null}><ReplyPicture question={question??''} date={sentAt??''} onClose={closePicture}><div className="message-body">{text(null)}</div></ReplyPicture></Suspense>}
    <ReplyFilesSetter value={setFiles}>{children}</ReplyFilesSetter>
    {!pending&&<div className="message-body__actions">
      {evidence&&messageId&&<AnswerEvidence messageId={messageId} onAccessLost={onAccessLost} onOpenSource={onOpenSource}/>}
      <CopyButton label="复制回复" text={()=>toCopy(content,toMarkdown&&(source=>toMarkdown!(source,messageId)))}/>
      {hasBoard(parts)?<button className="icon-button message-body__copy" type="button" aria-label="全屏查看" data-tooltip="全屏查看" onClick={event=>event.currentTarget.closest('.message-body')?.querySelector('.vz-board')?.dispatchEvent(new Event('board-full'))}><Maximize size={14}/></button>:question!==undefined&&hasPicture(parts)&&<button className="icon-button message-body__copy reply-image-action" type="button" aria-label="生成图片" data-tooltip="生成图片" onClick={()=>setPicture(true)}><ImageIcon size={14}/></button>}
      {messageId&&<AnswerFeedback key={messageId} messageId={messageId} initial={rating}/>}
      {onRegenerate&&<button className="icon-button message-body__copy" type="button" aria-label="重新生成" data-tooltip="重新生成这条回复" disabled={actionBusy} onClick={onRegenerate}><RotateCw size={14}/></button>}
      {onBranch&&<button className="icon-button message-body__copy" type="button" aria-label="从这里新开会话" data-tooltip="从这里新开会话" disabled={actionBusy} onClick={onBranch}><GitBranch size={14}/></button>}
      {onNewWork&&<span className="reply-next"><span className="reply-action-divider" aria-hidden="true"/><button type="button" className="icon-button reply-new-work" aria-label="用这段对话新建工作" data-tooltip="用这段对话新建工作" onClick={onNewWork}><ListPlus size={16} aria-hidden="true"/>新建工作</button></span>}
      {review&&<span className="reply-next"><span className="reply-action-divider" aria-hidden="true"/>{review.done?<span className="icon-button reply-new-work reply-accepted" role="status"><CheckCircle2 size={16} aria-hidden="true"/>已验收</span>:<button type="button" className="icon-button reply-new-work" aria-label="验收此结果" data-tooltip="确认这次结果符合要求，任务标记为已完成" disabled={review.busy} onClick={review.onAccept}><CheckCircle2 size={16} aria-hidden="true"/>{review.busy?'正在验收…':<span>验收<span className="reply-next__more">此结果</span></span>}</button>}</span>}</div>}
  </div>;
});
