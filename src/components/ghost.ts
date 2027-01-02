import {useLayoutEffect,type RefObject} from 'react';
import {lessMotion} from '../motion';

/** 关掉时先淡出再消失：React 拿走以后把原来的画面放回去，播完关闭动画再删。 */
export function useGhost(ref:RefObject<HTMLElement|null>,transform='none',duration=130){
  useLayoutEffect(()=>{
    const node=ref.current;
    return()=>{
      const parent=node?.parentElement;if(!node||!parent||lessMotion())return;
      const scrolled=[...node.querySelectorAll('*')].filter(item=>item.scrollTop).map(item=>[item,item.scrollTop] as const);
      queueMicrotask(()=>{
        if(node.isConnected||!parent.isConnected)return;
        node.inert=true;node.setAttribute('aria-hidden','true');node.style.animation=node.style.transition='none';node.style.pointerEvents='none';
        parent.append(node);scrolled.forEach(([item,top])=>{item.scrollTop=top;});
        node.animate({opacity:0,transform},{duration,fill:'forwards'}).finished.finally(()=>node.remove());
      });
    };
  },[ref,transform,duration]);
}
