import type {ConversationExecution} from '../api';

export type RunStep=NonNullable<ConversationExecution['progress']>[number];
export interface StepGroup {key:string;type:string|null;items:RunStep[]}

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

/** 连续的同类步骤合成一组；中间有说明文字或别的动作就另起一组。 */
export function groupSteps(steps:RunStep[]):StepGroup[]{
  const groups:StepGroup[]=[];
  for(const step of steps){
    const type=stepType(step);const last=groups.at(-1);
    if(type&&last?.type===type)last.items.push(step);
    // 正在查询换成已查询后序号会变，用调用编号保持同一行
    else groups.push({key:type==='business'&&step.id?step.id.replace(/^query-/,''):String(step.seq),type,items:[step]});
  }
  return groups;
}

/** 一组做完后的概括：说法不一致时用统称。 */
export function groupSummary({type,items}:StepGroup){
  const failed=items.filter(stepFailed).length;
  const texts=new Set(items.filter(item=>!stepFailed(item)).map(item=>item.text));
  const text=!texts.size?items.at(-1)!.text:type==='business'?'已查询业务数据':texts.size>1&&type==='web'?'已查阅网页':[...texts].at(-1)!;
  // 全部没成时文字已说明，不再单列次数
  return {text,total:items.length,failed:texts.size?failed:0};
}
