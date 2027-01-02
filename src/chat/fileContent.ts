import {workspaceRead,responseJson} from '../api';
import {previewUrl,formatOf} from './fileFacts';
import type {FileVersion} from './fileVersions';

/**
 * 预览内容直接画在页面里，字体、表头、深色都和别处一致。
 * 服务器给的是一张只有文字、表格和页面图片的网页；这里只留下这些标签，其他一概去掉。
 */
const KEEP=new Set(['P','PRE','H2','DIV','TABLE','TBODY','THEAD','TR','TD','TH','FIGURE','IMG']);
function clean(node:Element){
  for(const child of [...node.children]){
    if(!KEEP.has(child.tagName)){child.remove();continue;}
    for(const {name,value} of [...child.attributes])
      if(!(name==='colspan'||name==='alt'||name==='class'||name==='src'&&child.tagName==='IMG'&&/^data:image\/(jpeg|png);base64,/.test(value)))child.removeAttribute(name);
    clean(child);
  }
}
function pick(html:string){
  const main=new DOMParser().parseFromString(html,'text/html').querySelector('main');
  if(!main)return null;
  clean(main);
  const sheets=main.querySelectorAll(':scope > h2');
  // 只有一张表时不用再写表名
  if(sheets.length===1&&main.querySelector('.sheet'))sheets[0].remove();
  const part=document.createDocumentFragment();part.append(...main.childNodes);return part;
}
/** Markdown 的原文要再排一次版 */
async function laid(part:DocumentFragment|null,file:FileVersion){
  return part&&formatOf(file)==='md'?(await import('./markdownPart')).markdownPart(part.textContent??''):part;
}
const DRAWN=new Set(['docx','xlsx','csv','txt','md','pptx','pdf']);
const PAGED=new Set(['pptx','pdf']);
export const isDrawn=(file:FileVersion)=>DRAWN.has(formatOf(file));

/** onPart：幻灯片和 PDF 一页页转好，先看到第一页 */
export async function readContent(file:FileVersion,owner:string,signal:AbortSignal,onPart?:(part:DocumentFragment)=>void){
  const paged=PAGED.has(formatOf(file)),response=await fetch(previewUrl(file,owner)+(formatOf(file)==='pdf'?'&reader=pages':''),workspaceRead(signal,owner));
  if(!response.ok){
    if(!response.headers.get('content-type')?.includes('json'))throw Error((await response.text()).slice(0,80)||'打不开');
    await responseJson(response);
  }
  if(!onPart||!paged||!response.body)return laid(pick(await response.text()),file);
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();let text='',shown=false;
  for(;;){
    const {done,value}=await reader.read();if(done)break;text+=value;
    const end=text.indexOf('</figure>');
    if(!shown&&end>0){shown=true;const first=pick(text.slice(0,end+9)+'</main>');if(first)onPart(first);}
  }
  return pick(text);
}

/** 不用转换就能读到开头的 */
export const hasFace=(file:FileVersion)=>isDrawn(file)&&!PAGED.has(formatOf(file));
/** 封面上的缩略内容：读到开头几十行、或者第一页，就停 */
const faces=new Map<string,Promise<DocumentFragment|null>>();
let running=0,turning:Promise<unknown>=Promise.resolve();const waiting:(()=>void)[]=[];
/** 幻灯片和 PDF 的第一页。服务器一次只转得了两份，这里一份一份来，给点开看的人留着位置 */
const firstPage=(file:FileVersion,owner:string)=>{const job=turning.then(()=>new Promise<DocumentFragment|null>(done=>{const stop=new AbortController();void readContent(file,owner,stop.signal,first=>{done(first);stop.abort();}).then(all=>{[...all?.childNodes??[]].slice(1).forEach(node=>node.remove());done(all);},()=>done(null));}));turning=job;return job;};
export function readFace(file:FileVersion,owner:string){
  const key=owner+'/'+file.id,known=faces.get(key);if(known)return known;
  const job=PAGED.has(formatOf(file))?firstPage(file,owner):(async()=>{
    if(running>=4)await new Promise<void>(next=>waiting.push(next));
    running++;
    try{
      const stop=new AbortController(),response=await fetch(previewUrl(file,owner),workspaceRead(stop.signal,owner));
      if(!response.ok||!response.body)return null;
      const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();let text='';
      while(text.length<24_000){const {done,value}=await reader.read();if(done)break;text+=value;}
      stop.abort();
      const part=await laid(pick(text),file);if(!part)return null;
      // 缩略图整张可以点，里面不再放链接
      for(const link of part.querySelectorAll('a'))link.replaceWith(...link.childNodes);
      for(const table of part.querySelectorAll('table'))[...table.rows].slice(9).forEach(row=>row.remove());
      [...part.childNodes].slice(14).forEach(node=>node.remove());
      return part;
    }catch{return null;}
    finally{running--;waiting.shift()?.();}
  })();
  faces.set(key,job);
  void job.then(part=>{if(!part)faces.delete(key);});
  return job;
}
