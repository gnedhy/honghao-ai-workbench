import {createElement,lazy} from 'react';
import {loadingText} from './messagePresentation';
import {retry} from './retry';

const load=()=>import('./MessageBody');
// 一直下载不到时先显示文字，不让整个页面变空白
export default lazy(()=>retry(load).catch(()=>({default:(({content}:{content:string})=>createElement('p',null,loadingText(content))) as unknown as Awaited<ReturnType<typeof load>>['default']})));

// 进入聊天、页面空闲后先把图表组件下载好，第一次看到图表时不用等
export const preloadReply=()=>{void load().then(module=>module.loadVisual()).catch(()=>{});};
