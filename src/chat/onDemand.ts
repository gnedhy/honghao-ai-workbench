import {createElement,lazy,type ComponentType} from 'react';
import {retry} from './retry';

const load=()=>import('./onDemandParts');
type Parts=Awaited<ReturnType<typeof load>>;
// 一直下载不到时提示刷新，不让整个页面变空白
const Missing=()=>createElement('p',{className:'conversation-state',role:'alert'},'这一块没有打开，刷新页面再看');
const part=<K extends keyof Parts>(name:K)=>lazy<Parts[K]>(()=>retry(load).then(parts=>({default:parts[name]}),()=>({default:Missing as ComponentType as unknown as Parts[K]})));

export const ChatFacts=part('ChatFacts');
export const ExecutionQuestion=part('ExecutionQuestion');
export const HandOff=part('HandOff');
export const MemoryUpdates=part('MemoryUpdates');
export const MessageEdit=part('MessageEdit');
export const SelectionBar=part('SelectionBar');
export const WorkCard=part('WorkCard');
export const WecomCard=part('WecomCard');
// 页面空闲后先下载好，真正出现时不用等
export const preloadParts=()=>{void load().catch(()=>{});};
