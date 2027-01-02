// 可视化回复：正文里的 ```visual 主题 代码块，内容是 OpenUI Lang。这里只切分文字，解析和绘制在按需加载的 ReplyVisual 里。
export const themes=['ocean','forest','coral','violet'] as const;
export type Theme=typeof themes[number];
export type Segment={kind:'text';text:string}|{kind:'visual';theme:Theme;source:string};

const fence=/^```visual(?:[ \t]+([a-z]*))?[^\n]*(?:\n([\s\S]*?)(?:^```[ \t]*$\n?|(?![\s\S]))|(?![\s\S]))/gim;

// Harness 会收走完整的记忆引用；模型漏写外层标签时会原样留在正文里，边生成边去掉，已有的回复也一样
const citation=/^[ \t]*<(oai-mem-citation|citation_entries|rollout_ids)>[\s\S]*?(?:<\/\1>[ \t]*|(?![\s\S]))|^[ \t]*<\/(?:oai-mem-citation|citation_entries|rollout_ids)>[ \t]*$/gm;
const unfinished=/^[ \t]*<\/?([a-z][a-z_-]*)$(?![\s\S])/m;
// 模型偶尔在末尾多写的工具收尾标记，只有收尾、没有开头；边写边显示时也不露出来
const strayClosing=/\s*<\/(?:｜｜DSML｜｜[^>\n]*(?:>|$)|｜[^>\n]*$)/g;
const withoutCitation=(content:string)=>content.replace(strayClosing,'').replace(citation,'').replace(unfinished,(tag,name:string)=>['oai-mem-citation','citation_entries','rollout_ids'].some(mark=>mark.startsWith(name))?'':tag);

export function segments(raw:string):Segment[] {
  const content=withoutCitation(raw);
  const out:Segment[]=[];let at=0;
  for(const match of content.matchAll(fence)){
    // 写在别的代码块里的 visual 是示例，按原文显示
    if(((content.slice(0,match.index).match(/^(?:```|~~~)/gm)??[]).length-2*out.filter(part=>part.kind==='visual').length)%2)continue;
    const before=content.slice(at,match.index);
    if(before.trim())out.push({kind:'text',text:before});
    const theme=match[1]?.toLowerCase() as Theme;
    out.push({kind:'visual',theme:themes.includes(theme)?theme:'ocean',source:(match[2]??'').trim()});
    at=match.index+match[0].length;
  }
  // 追问按钮总在最后；模型偶尔在后面接着写出自己的英文思考，不露出来
  const last=out[out.length-1],rest=last?.kind==='visual'&&/\bFollowUpBlock\s*\(/.test(last.source)&&/^\s*[A-Za-z]/.test(content.slice(at))?'':content.slice(at);
  if(rest.trim()||!out.length)out.push({kind:'text',text:rest});
  return out;
}

// 文字回复末尾只有追问按钮的块。边生成边判断：出现别的组件或直接写了文字就不算
export function onlyFollowUps(source:string){
  const names=[...source.replace(/"(?:\\.|[^"\\])*(?:"|$)/g,'').matchAll(/\b([A-Za-z]+)\s*\(/g)].map(match=>match[1]);
  return names.length?names.every(name=>/^(card|followupblock|followupitem)$/i.test(name)):!source.includes('"');
}

// 模型有时写好了图表，却忘了放进 root，画出来只剩标题。写完以后按它写的先后补进去，排在前一样的后面
export function placed(source:string){
  const lines=source.split('\n'),root=lines.findIndex(line=>/^\s*root\s*=\s*Card\(\[.*\]/.test(line));if(root<0)return source;
  const bare=source.replace(/"(?:\\.|[^"\\])*"/g,'""'),names=[...bare.matchAll(/^[ \t]*(\w+)[ \t]*=[ \t]*[A-Za-z]+\(/gm)].map(match=>match[1]).filter(name=>name!=='root');
  const list=lines[root].replace(/^.*?\(\[/,'').replace(/\].*$/,'').split(',').map(name=>name.trim()).filter(Boolean),before=list.length;
  names.forEach((name,index)=>{
    if((bare.match(new RegExp(`\\b${name}\\b`,'g'))??[]).length>1)return;
    const ahead=names.slice(0,index).reverse().find(other=>list.includes(other));
    list.splice(ahead?list.indexOf(ahead)+1:0,0,name);
  });
  if(list.length===before)return source;
  lines[root]=lines[root].replace(/\(\[.*?\]/,()=>`([${list.join(', ')}]`);return lines.join('\n');
}

// 追问按钮常和图表写在同一块里。拆成单独一块，统一排在回答的操作按钮下面
export function apart(parts:Segment[]):Segment[]{
  let asked=false;  // 模型偶尔写两块追问，只留第一块
  return parts.flatMap<Segment>(part=>{
    if(part.kind==='text'||onlyFollowUps(part.source))return [part];
    const lines=part.source.split('\n'),block=lines.map(line=>line.match(/^\s*(\w+)\s*=\s*FollowUpBlock\s*\(/)?.[1]).find(Boolean),root=lines.findIndex(line=>/^\s*root\s*=/.test(line));
    if(!block||root<0)return [part];
    const without=lines[root].replace(new RegExp(`,\\s*${block}\\b|\\b${block}\\s*,\\s*`),'');
    if(without===lines[root])return [part];
    const asks=lines.filter(line=>/^\s*\w+\s*=\s*FollowUp(?:Block|Item)\s*\(/.test(line));
    return [{...part,source:lines.map((line,index)=>index===root?without:line).filter(line=>!asks.includes(line)).join('\n')},{...part,source:[`root = Card([${block}])`,...asks].join('\n')}];
  }).filter(part=>part.kind==='text'||!onlyFollowUps(part.source)||!asked&&(asked=true));
}

// 有图表、表格这类内容才值得转成图片；要用户填的表单和只有追问按钮的不算
export const hasPicture=(parts:Segment[])=>parts.some(part=>part.kind==='visual'&&!onlyFollowUps(part.source)&&!/\bForm\s*\(/i.test(part.source.replace(/"(?:\\.|[^"\\])*"/g,'')));

// 复制成普通文字。图表转成表格；组件还没加载时只取说明文字
export const toCopy=(content:string,convert:((source:string)=>string)|null)=>segments(content).map(part=>part.kind==='text'?part.text.trim():onlyFollowUps(part.source)?'':convert?.(part.source)??'').filter(Boolean).join('\n\n');

type FormState=Record<string,unknown>;
const readable=(value:unknown):string=>{
  if(value===null||value===undefined||value==='')return '';
  if(value instanceof Date)return `${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}`;
  if(Array.isArray(value))return value.map(readable).filter(Boolean).join('、');
  if(typeof value==='boolean')return value?'是':'否';
  if(typeof value==='object'){
    const entries=Object.entries(value);
    if('values' in value&&Array.isArray(value.values))return '\n  - '+value.values.map(item=>readable(item)||'空').join(' | ');
    if('from' in value)return [readable(value.from),'to' in value?readable(value.to):''].filter(Boolean).join(' 至 ');
    if(entries.every(([,item])=>typeof item==='boolean'))return entries.filter(([,item])=>item).map(([name])=>name).join('、');
    return entries.map(([name,item])=>`${name} ${readable(item)}`).join('，');
  }
  return String(value);
};
// 点按钮或提交表单 → 作为用户消息发出的文字
export function actionMessage(label:string,form?:string,state?:FormState):string {
  const fields=form?state?.[form]:undefined;
  if(!fields||typeof fields!=='object')return label.trim();
  const rows=Object.entries(fields).map(([name,field])=>[name,readable(field!==null&&typeof field==='object'&&'value' in field?field.value:field)]).filter(([,value])=>value);
  return [label.trim(),...rows.map(([name,value])=>`- ${name}：${value}`)].join('\n').trim();
}

/** 有看板的回复给「全屏」，不给「生成图片」 */
export const hasBoard=(parts:Segment[])=>parts.some(part=>part.kind==='visual'&&/\b(?:Sales)?Board\(/i.test(part.source.replace(/"(?:\\.|[^"\\])*"/g,'""')));
const imageHosts=['upload.wikimedia.org','thumb.wikimedia.org','inaturalist-open-data.s3.amazonaws.com','openaccess-cdn.clevelandart.org'];
// 回复里的图片只从这些站点加载，其他地址不请求，避免把对话内容带到外部
export function allowedImage(src:string):boolean {
  try{const url=new URL(src);return url.protocol==='https:'&&imageHosts.includes(url.hostname)&&!url.username&&!url.password&&!url.port;}catch{return false;}
}
export function safeLink(href:unknown):string|null {
  try{const url=new URL(String(href));return ['https:','http:'].includes(url.protocol)&&!url.username&&!url.password?url.href:null;}catch{return null;}
}
// 组件参数进入画面前统一清理；没有变化时返回原对象，避免多余重绘
export function cleanProps<T>(value:T,key=''):T {
  if(typeof value==='string'){
    if(/^(?:src|bgImageSrc)$/.test(key))return (allowedImage(value)?value:undefined) as T;
    return (key==='codeString'?value:value.replace(/!\[/g,'[')) as T;
  }
  if(Array.isArray(value)){const next=value.map(item=>cleanProps(item,key));return (next.some((item,index)=>item!==value[index])?next:value) as T;}
  if(value&&typeof value==='object'&&(Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null)&&!('$$typeof' in value)){
    const entries=Object.entries(value).map(([name,item])=>[name,cleanProps(item,name)] as const);
    return (entries.some(([name,item])=>item!==(value as Record<string,unknown>)[name])?{...value,...Object.fromEntries(entries)}:value) as T;
  }
  return value;
}
