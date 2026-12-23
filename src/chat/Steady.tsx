import {memo,type ReactNode} from 'react';

/** deps 都没变就沿用上次画好的内容。长会话里打字或生成新回复时，前面的消息不用跟着重算。 */
export const Steady=memo(function Steady({render}:{deps:readonly unknown[];render:()=>ReactNode}){return render();},
  (before,after)=>before.deps.length===after.deps.length&&before.deps.every((value,index)=>Object.is(value,after.deps[index])));
