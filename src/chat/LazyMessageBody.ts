import {createElement} from 'react';
import {onDemand} from '../components/onDemand';
import {loadingText} from './messagePresentation';
import {retry} from './retry';
import {replyPreloadBlocked,whenUiIdle} from './preloadIdle';

const load=()=>import('./MessageBody');
const plain=({content}:{content:string})=>createElement('p',null,loadingText(content));
// 没下载好或一直下载不到时先显示文字，不让整个页面变空白
export default onDemand(()=>retry(load).then(module=>module.default,()=>plain as unknown as Awaited<ReturnType<typeof load>>['default']),plain);

const preloadIdleDeps={
  isBlocked:()=>replyPreloadBlocked(),
  requestIdle:(cb:()=>void)=>{
    if(typeof window.requestIdleCallback==='function'&&typeof window.cancelIdleCallback==='function'){
      const id=window.requestIdleCallback(()=>cb(),{timeout:2000});
      return ()=>window.cancelIdleCallback(id);
    }
    const id=setTimeout(cb,50);
    return ()=>clearTimeout(id);
  },
  setTimer:(cb:()=>void,ms:number)=>{
    const id=setTimeout(cb,ms);
    return ()=>clearTimeout(id);
  },
};

// 进入聊天、页面空闲后先把图表组件下载好；动画、弹窗或浮层活跃时延后，且正文模块与图表模块分两次等空闲再求值
export const preloadReply=():(()=>void)=>{
  let cancelled=false;
  let cancelVisualWait:(()=>void)|null=null;
  const cancelLoadWait=whenUiIdle(()=>{
    void load().then(module=>{
      if(cancelled)return;
      cancelVisualWait=whenUiIdle(()=>{void module.loadVisual().catch(()=>{});},preloadIdleDeps);
    }).catch(()=>{});
  },preloadIdleDeps);
  return ()=>{cancelled=true;cancelLoadWait();cancelVisualWait?.();};
};
