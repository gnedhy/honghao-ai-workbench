/** 做好的事上点「延伸任务」：底部输入框接过去，还缺什么就先出卡片问，不缺就直接交给 AI */
export type WorkFrom={title:string;chat:string|null;project:string|null;/** 上次写了什么 */material:string;files:string[]};
export const CONTINUE_WORK='continue-work';
export const continueWork=(text:string,from:WorkFrom)=>window.dispatchEvent(new CustomEvent(CONTINUE_WORK,{detail:{text,from}}));
/** 这次和上次有什么不一样；一样就不用再问 */
export function difference(text:string,{title,material}:WorkFrom) {
  const lack=text.match(/报价|价格|预算|合同|名单|照片|客户资料|销量|业绩/)?.[0];
  if(lack&&!(title+material).includes(lack))return `还缺「${lack}」的资料`;
  if(/PPT|海报|图片版|视频|改成|换成|给客户|给领导|对外/i.test(text))return '样子或对象变了';
  return /所有|全部|每个|每份|全年|各部门/.test(text)||/[，；](?:再|另外|还要)/.test(text)?'这次多了不少':'';
}
/** 交给 AI 的话里带上上次的结果 */
export const withLast=(text:string,from:WorkFrom)=>`${text}\n\n接着「${from.title}」做。上次的结果：\n${from.material.slice(0,6000)}`;
