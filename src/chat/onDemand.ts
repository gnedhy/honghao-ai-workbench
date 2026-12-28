import {createElement,lazy,type ComponentType} from 'react';
import {retry} from './retry';

const load=()=>import('./onDemandParts');
type Parts=Awaited<ReturnType<typeof load>>;
// 一直下载不到时提示刷新，不让整个页面变空白
const Missing=()=>createElement('p',{className:'conversation-state',role:'alert'},'这部分内容没有加载出来，请刷新页面。');
const part=<K extends keyof Parts>(name:K)=>lazy<Parts[K]>(()=>retry(load).then(parts=>({default:parts[name]}),()=>({default:Missing as ComponentType as unknown as Parts[K]})));

export const ExecutionQuestion=part('ExecutionQuestion');
export const MemoryUpdates=part('MemoryUpdates');
export const MessageEdit=part('MessageEdit');
export const PastChats=part('PastChats');
export const PlanConfirm=part('PlanConfirm');
export const SelectionBar=part('SelectionBar');
// 页面空闲后先下载好，真正出现时不用等
export const preloadParts=()=>{void load().catch(()=>{});};
