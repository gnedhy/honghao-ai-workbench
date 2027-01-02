import type {ConversationExecution} from '../api';

export type RunStep=NonNullable<ConversationExecution['progress']>[number];
/** notes 是程序在查询前后写的说明（查什么、查到多少），跟着这组查询走，不单独成行。 */
export interface StepGroup {key:string;type:string|null;items:RunStep[];notes:RunStep[]}
const isNote=(step:RunStep)=>step.kind==='message'&&!!step.id?.startsWith('note-');

// 同一类动作的成功与失败说法；api/database.py 统计步数时用同样的分类
const TOOL_TYPES:Record<string,string>={
  已查询业务数据:'business',业务查询未完成:'business',
  已搜索网页:'web',已读取网页:'web',网页工具未完成:'web',
  已搜索图片:'image',
  已执行命令:'command',命令执行失败:'command',
  已修改文件:'file',文件修改未完成:'file',
};
const FAILED=new Set(['业务查询未完成','网页工具未完成','命令执行失败','文件修改未完成']);
export const stepFailed=(step:RunStep)=>FAILED.has(step.text);

function stepType(step:RunStep){
  if(step.kind==='message')return null;
  if(step.id?.startsWith('query-'))return 'business';
  if(step.kind==='status')return step.id?'status:'+step.id:null;
  return TOOL_TYPES[step.text]??null;
}

/** 一段话分几次写完的接起来；正在查换成已查时留在原位。 */
export function joinSteps(steps:RunStep[]):RunStep[]{
  const progress:RunStep[]=[];
  for(const entry of steps){
    const last=entry.kind==='message'?progress.find(row=>row.kind==='message'&&row.id===entry.id):undefined;
    const looked=entry.id?.startsWith('memory-')?progress.findIndex(row=>row.id===entry.id):-1;
    const query=entry.kind==='tool'&&entry.id?progress.findIndex(row=>row.id==='query-'+entry.id):-1;
    if(last)last.text=entry.replace?entry.text:last.text+entry.text;
    else if(looked>=0)progress[looked]={...entry,seq:progress[looked].seq}; // 正在查阅记忆 → 已查阅记忆
    else if(query>=0)progress[query]={...entry}; // 正在查询 → 已查询，留在原位
    else progress.push({...entry});
  }
  return progress;
}

/** 连续的同类步骤合成一组；中间有 AI 自己写的说明或别的动作就另起一组。 */
export function groupSteps(steps:RunStep[]):StepGroup[]{
  const groups:StepGroup[]=[];let waiting:RunStep[]=[];
  for(const step of steps){
    const last=groups.at(-1);
    // 第一次查询前的说明先留着，等查询出现再放进那一组
    if(isNote(step)){if(last?.type==='business')last.notes.push(step);else waiting.push(step);continue;}
    const type=stepType(step);
    if(type&&last?.type===type)last.items.push(step);
    // 正在查询换成已查询后序号会变，用调用编号保持同一行
    else groups.push({key:type==='business'&&step.id?step.id.replace(/^query-/,''):String(step.seq),type,items:[step],notes:type==='business'?waiting:[]});
    waiting=[];
  }
  return groups;
}

/** 某一次查询查到了多少；没有统计时返回空。 */
export const foundNote=(group:StepGroup,step:RunStep)=>{
  const id=step.id?.replace(/^query-/,'');
  return id?group.notes.find(note=>note.id==='note-'+id+'-found'||note.id==='note-'+id+'-none')?.text.replace(/。$/,''):undefined;
};

/** 一组做完后的概括：说法不一致时用统称。 */
export function groupSummary({type,items}:StepGroup){
  const failed=items.filter(stepFailed).length;
  const texts=new Set(items.filter(item=>!stepFailed(item)).map(item=>item.text));
  const text=!texts.size?items.at(-1)!.text:type==='business'?'已查询业务数据':texts.size>1&&type==='web'?'已查阅网页':[...texts].at(-1)!;
  // 全部没成时文字已说明，不再单列次数
  return {text,total:items.length,failed:texts.size?failed:0};
}
