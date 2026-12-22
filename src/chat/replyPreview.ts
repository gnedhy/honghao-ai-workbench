import {segments} from './visualBlocks.ts';

export type PreviewLine={bullet:boolean;lines:number;parts:{text:string;strong:boolean}[]};
const MAX_LINES=4,LINE_CHARS=24;
const width=(text:string)=>[...text].reduce((sum,char)=>sum+(char.charCodeAt(0)>255?1:.55),0);

/** 取回复开头的几行给定位条预览：保留列表和加粗，跳过代码、表格和图片；短回复全显示，长回复最多 4 行。 */
export function replyPreview(content:string):PreviewLine[]{
  const parts=segments(content);
  const text=parts.filter(part=>part.kind==='text').map(part=>part.text).join('\n')
    .replace(/^[ \t]*(```|~~~)[\s\S]*?(?:^[ \t]*\1[ \t]*$|(?![\s\S]))/gm,'').replace(/!\[[^\]]*\]\([^)]*\)/g,'').replace(/\[([^\]]+)\]\([^)]*\)/g,'$1');
  const rows=text.split('\n').map(line=>line.trim()).filter(line=>line&&!/^\|/.test(line)&&!/^([-*_])(?:\s*\1){2,}$/.test(line));
  const out:PreviewLine[]=[];let left=MAX_LINES;
  for(const row of rows){
    if(!left)break;
    const bullet=/^(?:[-*+]|\d+[.)、])\s+/.test(row);
    const line=row.replace(/^(?:#{1,6}|>|[-*+])\s+/,'').replace(/`([^`]*)`/g,'$1');
    const lines=Math.min(left,Math.max(1,Math.ceil(width(line.replaceAll('**',''))/LINE_CHARS)));
    out.push({bullet,lines,parts:line.split(/(\*\*[^*]+\*\*)/).filter(Boolean).map(part=>/^\*\*[^*]+\*\*$/.test(part)?{text:part.slice(2,-2),strong:true}:{text:part,strong:false})});
    left-=lines;
  }
  if(!out.length&&parts.some(part=>part.kind==='visual'))return [{bullet:false,lines:1,parts:[{text:'以图表回复',strong:false}]}];
  return out;
}
