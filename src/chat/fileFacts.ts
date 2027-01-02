import {fetchJson,responseJson,workspaceHeaders,workspaceRead} from '../api';
import type {FileVersion} from './fileVersions';

export const fileName=(path:string)=>path.split('/').pop()!;
export const sizeText=(bytes:number)=>bytes<1000?`${bytes} B`:bytes<1000**2?`${Math.ceil(bytes/1000)} KB`:`${Number((bytes/1000**2).toFixed(1))} MB`;
/** 卡片上写的名字，不带后缀 */
export const plainName=(path:string)=>fileName(path)==='SKILL.md'?skillName(path):fileName(path).replace(/\.skill\.zip$|\.[^.]+$/i,'')||fileName(path);
/** 这个文件有多少内容：几页、几段、多大的图；说不出来就写占多大地方 */
export function amountOf(file:FileVersion){
  const {slides,pages,paragraphs,sheets,width,height}=file.validation;
  return formatOf(file)==='zip'&&file.validation.files?`${file.validation.files} 个文件`:slides||pages?`${slides||pages} 页`:paragraphs?`${paragraphs} 段`:sheets&&sheets.length>1?`${sheets.length} 张表`:width&&height?`${width} × ${height}`:sizeText(file.size_bytes);
}
const KINDS:Record<string,string>={docx:'Word',xlsx:'Excel',csv:'Excel',pptx:'PPT',pdf:'PDF',txt:'文字',md:'文字',html:'网页',zip:'压缩包',skill:'技能'};
export const kindOf=(file:FileVersion)=>KINDS[formatOf(file)]??'图片';
/** 今天、昨天、12-26；跨年带上年份 */
export function dayText(value:string){
  const at=new Date(value),now=new Date(),gap=Math.round((new Date(now).setHours(0,0,0,0)-new Date(at).setHours(0,0,0,0))/864e5);
  if(gap===0)return '今天';
  if(gap===1)return '昨天';
  const two=(n:number)=>String(n).padStart(2,'0'),day=`${two(at.getMonth()+1)}-${two(at.getDate())}`;
  return at.getFullYear()===now.getFullYear()?day:`${at.getFullYear()}-${day}`;
}
export const momentText=(value:string)=>`${dayText(value)} ${new Date(value).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})}`;
export const previewUrl=(file:FileVersion,owner:string)=>`/api/ai-files/${encodeURIComponent(file.id)}/preview?actor=${encodeURIComponent(owner)}`;
export const formatOf=(file:FileVersion)=>file.validation.format||(file.path.match(/\.([^./]+)$/)?.[1]??'').toLowerCase();
/** 存成技能后叫什么，和后台取名一致：SKILL.md 用上一层文件夹的名字 */
export const skillName=(path:string)=>fileName(path)==='SKILL.md'?path.split('/').at(-2)??'新技能':fileName(path).replace(/\.skill(\.zip)?$/,'');
export const isSkill=(file:FileVersion)=>file.kind==='artifact'&&(formatOf(file)==='skill'||fileName(file.path)==='SKILL.md');
export const saveAsSkill=(file:FileVersion,owner:string)=>fetchJson('/api/skills/from-file/'+file.id,{method:'POST',headers:workspaceHeaders(owner)});

// 企业微信内置浏览器不一定认页面里生成的 blob 地址：改为打开服务器的下载地址，由客户端打开或保存
export const inWecom=()=>/wxwork/i.test(navigator.userAgent);
export async function downloadFile(file:FileVersion,owner:string,signal:AbortSignal){
  const response=await fetch('/api/ai-files/'+encodeURIComponent(file.id)+'/download',workspaceRead(signal,owner));
  if(!response.ok){await responseJson(response);return;}
  if(inWecom()){
    // 前面只确认了文件可以下载，内容交给下载地址
    await response.body?.cancel();
    window.location.assign(`/api/ai-files/${encodeURIComponent(file.id)}/download?actor=${encodeURIComponent(owner)}`);
    return;
  }
  const blob=await response.blob();if(signal.aborted)return;
  const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=fileName(file.path);link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
