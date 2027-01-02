import {lazy,memo,Suspense,useCallback,useContext,useEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {Check,GitBranch,Image as ImageIcon,FileText,Maximize,MoreHorizontal,RotateCw} from '../icons';
import Markdown from 'react-markdown';
import {markdownPlugins} from './markdownPlugins';

import './thread.css';
import {WorkbenchOptionMenu} from '../components/WorkbenchMenus';
import type {Rating} from './answerFeedbackApi';
import {CopyButton} from './CopyButton';
import AnswerFeedback from './AnswerFeedback';
import AnswerEvidence from './AnswerEvidence';
import type {PastChat,WorkbenchId} from '../types';

import ImagePreview,{type PreviewImage} from './ImagePreview';
import {allowedImage,apart,hasBoard,hasPicture,onlyFollowUps,segments,toCopy} from './visualBlocks';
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
const VisualFailed=()=><p className="message-body__visual-state" data-failed="true">图没有画出来，重新打开页面再看</p>;
const ReplyVisual=lazy(()=>loadVisual().catch(()=>({default:VisualFailed as unknown as Awaited<ReturnType<typeof loadVisual>>['default']})));

// 用到才下载；下载不到时收起，按钮可以再点
const ReplyPicture=lazy(()=>retry(()=>import('./ReplyImage')).catch(()=>({default:PictureFailed as unknown as typeof import('./ReplyImage')['default']})));
const ChartsFull=lazy(()=>retry(()=>import('./ReplyImage')).then(module=>({default:module.ChartsFull})).catch(()=>({default:PictureFailed as unknown as typeof import('./ReplyImage')['ChartsFull']})));
function PictureFailed({onClose}:{onClose:()=>void}){useEffect(()=>{toast('没有打开，刷新页面再试一次',{tone:'error'});onClose();},[onClose]);return null;}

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
  if(!allowed||failed)return <span>{alt||'图片'}{failed?'（没打开，到来源里看）':''}</span>;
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

/** 整列都是数字的列靠右。记下是第几列，样式里按列对齐。 */
type Cell={type:string;value?:string;children?:Cell[]};
const NUMBER=/^[+\-−]?[\d,.]+\s?(?:%|％|万|亿|元|万元|件|个|次|天|小时|吨|kg)?$/;
const numbered=(node?:unknown)=>{
  const parts=(at?:Cell)=>at?.children?.filter(child=>child.type==='element')??[],words=(at:Cell):string=>at.value??at.children?.map(words).join('')??'';
  const rows=parts(parts(node as Cell)[1]).map(row=>parts(row).map(cell=>words(cell).trim()));
  return rows.length?rows[0].flatMap((_,index)=>rows.some(row=>NUMBER.test(row[index]??''))&&rows.every(row=>NUMBER.test(row[index]??'')||/^[….—-]+$/.test(row[index]??''))?[index+1]:[]).join(' ')||undefined:undefined;
};
/** 手机上三四列、字都很短的表格一行就放得下，照原样带表头，不拆成两行 */
const fits=(node?:unknown)=>{
  const words=(at:Cell):string=>at.value??at.children?.map(words).join('')??'',parts=(at?:Cell)=>at?.children?.filter(child=>child.type==='element')??[];
  const rows=parts(node as Cell).flatMap(parts).map(row=>parts(row).map(cell=>[...words(cell).trim()].reduce((sum,letter)=>sum+(letter<'\u2000'?.6:1),0)));
  return (rows[0]?.length??0)>2&&rows[0].reduce((sum,_,at)=>sum+Math.max(...rows.map(row=>row[at]??0)),0)<=15;
};
const columns=(node?:{children?:unknown[]}):number=>{let row:unknown=node;for(const _ of [0,1])row=(row as {children?:{type:string}[]}|undefined)?.children?.find(child=>child.type==='element');return (row as {children?:{type:string}[]}|undefined)?.children?.filter(child=>child.type==='element').length??9;};
type Leaf={type:string;tagName?:string;value?:string;properties?:Record<string,unknown>;children?:Leaf[]};
/** 正在写的时候，把文字按标点切成小段；新出来的那一段自己淡入，已经在的不动。 */
const freshText=()=>(tree:Leaf)=>{
  const walk=(node:Leaf)=>{
    if(node.tagName==='code'||node.tagName==='pre')return;
    node.children=node.children?.flatMap<Leaf>(child=>{
      if(child.type!=='text'||!child.value?.trim()||node.type==='root'){walk(child);return child;}
      return child.value.split(/(?<=[，。；：、！？,;!?\n])/).map(value=>({type:'element',tagName:'span',properties:{className:['fresh']},children:[{type:'text',value}]}));
    });
  };
  walk(tree);
};
const FRESH=[freshText],SETTLED:typeof FRESH=[];

export default memo(function MessageBody({content,plan,pending=false,still=false,children,messageId,rating,evidence,chats,openable,onOpenChat,onAccessLost,onOpenSource,onMakeDoc,onFollowUp,answer,review,onRegenerate,onBranch,actionBusy=false,question,sentAt}:{/** 对应的提问和回复时间，给了才能把图表回复生成图片 */question?:string;sentAt?:string;chats?:PastChat[]|null;openable?:(id:string)=>boolean;onOpenChat?:(id:string)=>void;plan?:PlanView;onRegenerate?:()=>void;onBranch?:()=>void;actionBusy?:boolean;onFollowUp?:(value:string)=>void;/** 之后用户说的那句话，填过的表单据此收成一行 */answer?:string;content:string;pending?:boolean;/** 早就写好的，不要一段段浮出来 */still?:boolean;children?:ReactNode;messageId?:string;rating?:Rating|null;evidence?:boolean;onAccessLost?:()=>void;onOpenSource?:(scope:WorkbenchId)=>void;onMakeDoc?:()=>void;review?:{done:boolean;busy:boolean;onAccept:()=>void}}) {
  const [preview,setPreview]=useState<(PreviewImage&{images:PreviewImage[]})|null>(null);
  const components=useMemo<NonNullable<import('react-markdown').Options['components']>>(()=>({
      table:({children,node})=><div className="message-body__table" data-narrow={columns(node)<=4&&!fits(node)||undefined} data-number={numbered(node)} role="region" aria-label="回复表格" tabIndex={0}><table>{children}</table></div>,
      td:({children,node:_,...cell})=><td {...cell} className={typeof children==='string'&&NUMBER.test(children.trim())?'message-body__number':undefined}>{children}</td>,
      a:({children,href})=><ReplyLink href={href}>{children}</ReplyLink>,
      img:({src,alt})=><ReplyImage key={src} src={src} alt={alt} onPreview={images=>setPreview({src:src!,alt:alt||'搜索结果图片',images})}/>
    }),[]);
  const [files,setFiles]=useState<ReplyFiles|null>(null);
  const [picture,setPicture]=useState(false),[full,setFull]=useState(false);const closePicture=useCallback(()=>setPicture(false),[]);
  const root=useRef<HTMLDivElement>(null);
  const besides=plan?besidesPlan(content,plan.text):null;
  const shown=besides??content;
  const parts=useMemo(()=>apart(segments(shown)),[shown]);
  const from=useMemo(()=>({id:messageId,pending,answer}),[messageId,pending,answer]);
  const markdown=(text:string)=><Markdown remarkPlugins={markdownPlugins} components={components}>{text}</Markdown>;
  // 开始生成时就先取组件库，等图表内容到达时不用再等下载
  useEffect(()=>{if(pending)void loadVisual().catch(()=>{});},[pending]);
  // 只有追问的那一段放到按钮下面，其余照原来的顺序
  const show=(followUp:typeof onFollowUp|null,last=false)=>parts.map((part,index)=>(part.kind==='visual'&&onlyFollowUps(part.source))!==last?null:part.kind==='text'?<Markdown key={index} remarkPlugins={markdownPlugins} rehypePlugins={pending&&!still?FRESH:SETTLED} components={components}>{part.text}</Markdown>
      :onlyFollowUps(part.source)&&(pending||!followUp)?null:<Suspense key={index} fallback={onlyFollowUps(part.source)?null:<p className="message-body__visual-state" role="status">正在画图</p>}><ReplyVisual theme={part.theme} source={part.source} live={pending} onFollowUp={pending?undefined:followUp??undefined}/></Suspense>);
  const text=(followUp:typeof onFollowUp|null=onFollowUp)=><ReplyMessage value={from}><div className="message-body__text">{show(followUp)}</div></ReplyMessage>;
  const more:[string,string,ReactNode,()=>void][]=[];
  if(onBranch)more.push(['branch','从这里新开聊天',<GitBranch key='icon' size={20}/>,onBranch]);
  if(onMakeDoc)more.push(['doc','照这个做成文档',<FileText key='icon' size={20}/>,onMakeDoc]);
  if(question!==undefined&&hasPicture(parts))more.push(['picture','生成图片',<ImageIcon key='icon' size={20}/>,()=>setPicture(true)]);
  if(hasPicture(parts))more.push(['full','全屏看图表',<Maximize key='icon' size={20}/>,()=>hasBoard(parts)?root.current?.querySelector('.vz-board')?.dispatchEvent(new Event('board-full')):setFull(true)]);
  return <div className="message-body" ref={root}>
    <ReplyFilesContext value={files}>{text()}{plan&&besides!==null&&<PlanCard plan={plan} render={markdown}/>}</ReplyFilesContext>
    {preview&&<ImagePreview {...preview} onClose={()=>setPreview(null)}/>}
    {picture&&<Suspense fallback={null}><ReplyPicture question={question??''} date={sentAt??''} onClose={closePicture}><div className="message-body">{text(null)}</div></ReplyPicture></Suspense>}
    {full&&<Suspense fallback={null}><ChartsFull onSave={question!==undefined?()=>{setFull(false);setPicture(true);}:undefined} onClose={()=>setFull(false)}>{parts.map((part,index)=>part.kind==='visual'&&!onlyFollowUps(part.source)&&<ReplyVisual key={index} theme={part.theme} source={part.source}/>)}</ChartsFull></Suspense>}
    <ReplyFilesSetter value={setFiles}>{children}</ReplyFilesSetter>
    {!pending&&<div className="message-body__actions">
      <CopyButton label="复制回复" text={()=>toCopy(content,toMarkdown&&(source=>toMarkdown!(source,messageId)))}/>
      {messageId&&<AnswerFeedback key={messageId} messageId={messageId} initial={rating}/>}
      {onRegenerate&&<button className="message-body__copy" type="button" aria-label="重新回答" data-tooltip="重新回答" disabled={actionBusy} onClick={onRegenerate}><RotateCw size={18}/></button>}
      {more.length>0&&<WorkbenchOptionMenu className="answer-more" label="更多" value="" disabled={actionBusy} display={<MoreHorizontal size={18}/>} options={more.map(([value,label,icon])=>({value,label,icon}))} onSelect={value=>more.find(row=>row[0]===value)?.[3]()}/>}
      {(evidence&&messageId||Boolean(chats?.length))&&<AnswerEvidence chats={chats??undefined} openable={openable} onOpenChat={onOpenChat} messageId={evidence?messageId:undefined} onAccessLost={onAccessLost} onOpenSource={onOpenSource}/>}
      {review&&(review.done?<span className="answer-accept" role="status"><Check size={16} aria-hidden="true"/>你通过了</span>:<button type="button" className="answer-accept" aria-label="通过这次成果" disabled={review.busy} onClick={review.onAccept}>{review.busy?'正在通过…':'通过'}</button>)}</div>}
    {!pending&&onFollowUp&&<ReplyMessage value={from}>{show(onFollowUp,true)}</ReplyMessage>}
  </div>;
});
