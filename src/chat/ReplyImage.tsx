import {useEffect,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {domToBlob} from 'modern-screenshot';
import {FileText,Image} from '../icons';
import {Blank} from '../components/Blank';
import {DialogPane,PaneClose} from '../components/DialogPane';
import {useSheetMode} from '../components/sheet';
import {BrandMark} from '../components/BrandMark';
import {InPicture} from './replyFiles';
import './ReplyImage.css';

const pause=(time:number)=>new Promise(resolve=>window.setTimeout(resolve,time));
/** 图表组件按需加载、画线分几步完成：内容连续几次不再变化才算排好 */
async function settled(card:HTMLElement,live:()=>boolean){
  await document.fonts.ready;
  const end=performance.now()+15000;
  for(let last='',same=0;live()&&performance.now()<end&&same<4;){
    await pause(100);
    const now=card.innerHTML,loading=card.querySelector('[role=status].message-body__visual-state')||[...card.querySelectorAll('img')].some(image=>!image.complete);
    same=!loading&&now===last?same+1:0;last=now;
  }
}
/** 表格和图表比卡片宽时会横向滚动，图片里滚不了，按超出的部分加宽 */
const scrollers=(card:HTMLElement)=>[...card.querySelectorAll<HTMLElement>('*')].filter(node=>/auto|scroll/.test(getComputedStyle(node).overflowX));
const overflow=(card:HTMLElement)=>Math.max(0,...scrollers(card).map(node=>node.scrollWidth-node.clientWidth));
/** 转图时每个框按页面上的宽度写死，而图片里的字可能宽出一点点，刚好放下的一行就会折行、压到下面。只有一行的直接不许折行，多行的标出来，转图时放宽一点。 */
function keepLines(card:HTMLElement){
  const blocks=new Set<HTMLElement>(),walker=document.createTreeWalker(card,NodeFilter.SHOW_TEXT);
  while(walker.nextNode()){
    let box=walker.currentNode.parentElement;
    if(!walker.currentNode.nodeValue?.trim()||box?.closest('svg'))continue;
    while(box&&box!==card&&getComputedStyle(box).display==='inline')box=box.parentElement;
    if(box&&box!==card)blocks.add(box);
  }
  // 先量完再改，免得改一处就重新排一次
  const range=document.createRange(),single=[...blocks].filter(box=>{
    range.selectNodeContents(box);
    const rects=[...range.getClientRects()].filter(rect=>rect.width),first=Math.min(...rects.map(rect=>rect.bottom));
    return rects.every(rect=>rect.top<first)&&/^(normal|pre-line)$/.test(getComputedStyle(box).whiteSpace);
  });
  for(const box of blocks)if(!single.includes(box))box.dataset.lines='';
  for(const box of single)box.style.whiteSpace='nowrap';
}
/** 均分的表格每格写死宽度后加起来会超出，交还给表格自己分 */
const loosen=(node:Node)=>{if(node instanceof HTMLElement&&node.dataset.even!==undefined)for(const name of ['width','min-width','max-width','inline-size'])node.style.removeProperty(name);else if(node instanceof HTMLElement&&node.dataset.lines!==undefined&&node.style.width.endsWith('px')){node.style.width=`${parseFloat(node.style.width)+3}px`;node.style.maxWidth='none';node.style.marginRight=`${(parseFloat(node.style.marginRight)||0)-3}px`;}};

/** 图片多半发到浅色的聊天窗口或文档里，界面是深色时也用浅色画：深色改过哪些颜色，就在卡片上换回浅色的值 */
function lighten(card:HTMLElement){
  const light=new Map<string,string>(),dark=new Set<string>();
  for(const sheet of document.styleSheets){
    let rules:CSSRuleList;
    try{rules=sheet.cssRules;}catch{continue;/* 浏览器扩展的样式读不到 */}
    for(const rule of rules){
      if(!(rule instanceof CSSStyleRule)||!/^:root(\.dark)?$/.test(rule.selectorText))continue;
      for(const name of rule.style)if(name.startsWith('--')){if(rule.selectorText===':root')light.set(name,rule.style.getPropertyValue(name));else dark.add(name);}
    }
  }
  for(const name of dark)if(light.has(name))card.style.setProperty(name,light.get(name)!);
}

async function draw(card:HTMLElement,live:()=>boolean){
  lighten(card);
  // 屏幕外的图片不会自己开始加载
  card.querySelectorAll('img').forEach(image=>{image.loading='eager';});
  await settled(card,live);
  const extra=overflow(card);
  if(extra>1){card.style.width=`${Math.min(1600,card.offsetWidth+extra)}px`;await settled(card,live);}
  if(!live())return null;
  // 已经放得下了，图片里不留滚动条；热力图的格子会宽出一点点，别切掉；给读屏软件听的字画不出来，还会让一行的字被当成两行
  for(const node of scrollers(card))node.style.overflow=node.matches('.vz-heat__scroll')?'visible':'hidden';
  card.querySelectorAll<HTMLElement>('.vz-heat :is(th, td):not(:first-child)').forEach(cell=>{cell.dataset.even='';});
  card.querySelectorAll('.sr-only').forEach(node=>node.remove());
  keepLines(card);
  const width=card.offsetWidth,height=card.offsetHeight;
  // 手机浏览器的画布有面积和边长上限，很长的回复降低清晰度，保证能完整生成
  const scale=Math.min(2,Math.sqrt(16e6/(width*height)),16000/height);
  const blob=await domToBlob(card,{scale,width,height,timeout:8000,onCloneEachNode:loosen,backgroundColor:getComputedStyle(card).backgroundColor,style:{position:'static',left:'0'}});
  if(!blob?.size)throw new Error('image');
  // 企业微信长按保存认图片内容本身，不认页面里的临时地址
  const src=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result as string);reader.onerror=()=>reject(reader.error);reader.readAsDataURL(blob);});
  return {blob,src};
}

/** 把一条图表回复排成图片。线上是 http，浏览器不让网页直接复制图片，所以弹出来由用户长按或右键复制。 */
export default function ReplyImage({question,date,children,onClose,title:heading='图片已生成',beside}:{/** 图片下方的补充内容 */beside?:ReactNode;title?:string;question:string;date:string;children:ReactNode;onClose:()=>void}){
  const card=useRef<HTMLDivElement>(null),sheet=useSheetMode();
  const [image,setImage]=useState<{blob:Blob;src:string}|null>(null);
  const [failed,setFailed]=useState(false),[turn,setTurn]=useState(0);
  const touch=matchMedia('(pointer: coarse)').matches;
  useEffect(()=>{
    let live=true;
    draw(card.current!,()=>live).then(result=>{if(live&&result)setImage(result);}).catch(()=>{if(live)setFailed(true);});
    return()=>{live=false;};
  },[turn]);
  const day=new Date(date),shown=Number.isNaN(day.getTime())?'':`${day.getFullYear()}年${day.getMonth()+1}月${day.getDate()}日`;
  const name=`${question.replace(/[\\/:*?"<>|\s]+/g,' ').trim().slice(0,20)||`搭子回复${shown&&'-'+shown}`}.png`;
  const download=()=>{
    const url=URL.createObjectURL(image!.blob),link=document.createElement('a');
    link.href=url;link.download=name;link.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),60000);
  };
  const get=<button type="button" className="pane-act" onClick={download}>下载</button>;
  return createPortal(<>
    {!image&&!failed&&<div key={turn} ref={card} className="reply-image-card" data-phone={sheet||undefined} inert>
      {question&&<p className="reply-image-card__question">{question}</p>}
      <InPicture value={true}>{children}</InPicture>
      <footer><BrandMark onLight/><span>{[shown,'内容由 AI 生成，请核对'].filter(Boolean).join(' · ')}</span></footer>
    </div>}
    <DialogPane label={heading} className="reply-picture" onClose={onClose} header={close=><>
      <FileText size={20}/><b>{name}</b><em>{image?'图片':failed?'没有做成':'正在排版…'}</em><span className="pane__gap"/>{image&&get}<PaneClose onClick={close}/></>}>
      <div className="pane__body" tabIndex={0} role="region" aria-label="图片预览">
        {image?<><img src={image.src} alt={question?`「${question.slice(0,40)}」的回复图片`:'回复图片'}/><p>{touch?'长按图片，可以复制或转发':'右键图片可以复制'}</p></>
          :failed?<Blank icon={<Image size={24}/>} title="图片没有做成" action={<button type="button" onClick={()=>{setFailed(false);setTurn(value=>value+1);}}>再试</button>}>可能是内容太长，或者有图片没有打开</Blank>
          :<div className="reply-picture__wait" role="status" aria-label="正在排版"/>}
      </div>
      {beside}
    </DialogPane>
  </>,document.body);
}

/** 把这条回答里的图表铺满屏幕看。看板另有自己的投影画面。 */
export function ChartsFull({children,onSave,onClose}:{children:ReactNode;onSave?:()=>void;onClose:()=>void}){
  return createPortal(<DialogPane label="全屏看图表" className="reply-charts" full onClose={onClose} header={close=><><FileText size={20}/><b>图表</b><em>全屏</em><span className="pane__gap"/>{onSave&&<button type="button" className="pane-act" onClick={onSave}>下载</button>}<PaneClose onClick={close}/></>}>
    <div className="pane__body" tabIndex={0}><div className="message-body__text">{children}</div></div>
  </DialogPane>,document.body);
}
