import {createElement} from 'react';
import {onDemand} from '../components/onDemand';
import {loadingText} from './messagePresentation';
import {retry} from './retry';

const load=()=>import('./MessageBody');
const plain=({content}:{content:string})=>createElement('p',null,loadingText(content));
// 没下载好或一直下载不到时先显示文字，不让整个页面变空白
/** 技能说明这类有标题的文字：排好了再出来，下载不到才显示原文。 */
export const TidyBody=onDemand(()=>retry(load).then(module=>module.default,()=>plain as unknown as Awaited<ReturnType<typeof load>>['default']),()=>createElement('div',{className:'plugin-reading',role:'status','aria-label':'正在读取说明'},createElement('i'),createElement('i'),createElement('i')));
export default onDemand(()=>retry(load).then(module=>module.default,()=>plain as unknown as Awaited<ReturnType<typeof load>>['default']),plain);

// 进入聊天、页面空闲后先把图表组件下载好，第一次看到图表时不用等
export const preloadReply=()=>{void load().then(module=>module.loadVisual()).catch(()=>{});};
