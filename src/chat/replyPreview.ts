import {onlyFollowUps,segments} from './visualBlocks.ts';

const LIMIT=120;
const opener=/^(?:好的|好呀|好|当然可以|当然|没问题|可以|收到|明白了?|你好|您好)[，,。！!～~、]\s*/;
const process=/^(?:我(?:来|先|会|已|这就|帮|查|看|按|根据|整理)|让我|下面|以下|接下来|根据|按你|按您)/;
const plain=(line:string)=>line.replace(/^(?:(?:#{1,6}|>|[-*+]|\d+[.)、])\s+)+/,'').replaceAll('**','').replace(/`([^`]*)`/g,'$1').trim();

/** 开场白和「我查了…」这类交代过程的短句；带数字的可能就是结论，保留。 */
const filler=(sentence:string)=>process.test(sentence)&&sentence.length<=30&&!/\d/.test(sentence);

/** 给定位条卡片取回复里第一句有内容的话，连成一段：跳过开场白、标题、引导句、代码、表格和图片。显示几行由样式决定。 */
export function replyPreview(content:string):string{
  const parts=segments(content);
  const text=parts.filter(part=>part.kind==='text').map(part=>part.text).join('\n')
    .replace(/^[ \t]*(```|~~~)[\s\S]*?(?:^[ \t]*\1[ \t]*$|(?![\s\S]))/gm,'').replace(/!\[[^\]]*\]\([^)]*\)/g,'').replace(/\[([^\]]+)\]\([^)]*\)/g,'$1');
  const rows=text.split('\n').map(line=>line.trim()).filter(line=>line&&!/^\|/.test(line)&&!/^([-*_])(?:\s*\1){2,}$/.test(line));
  const useful=rows.filter(row=>!/^#{1,6}\s/.test(row)&&!/^\*\*[^*]+\*\*[：:]?$/.test(row)).map(plain).filter(row=>row&&!(/[：:]$/.test(row)&&!/\d/.test(row)));
  while(useful.length){
    const sentences=useful[0].replace(opener,'').split(/(?<=[。！？!?])/);
    while(sentences.length&&filler(sentences[0].trim()))sentences.shift();
    useful[0]=sentences.join('').trim();
    if(useful[0])break;
    useful.shift();
  }
  // 整条回复只有开场白或标题时，照原文显示，不留空
  const lines=useful.length?useful:rows.map(plain).filter(Boolean);
  let out='';
  for(const line of lines){
    if(out.length>=LIMIT)break;
    out+=(out&&!/[。！？；，、：.!?;,:]$/.test(out)?'；':'')+line;
  }
  if(!out&&parts.some(part=>part.kind==='visual'&&!onlyFollowUps(part.source)))return '以图表回复';
  return out.slice(0,LIMIT);
}
