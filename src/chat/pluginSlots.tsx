import {createContext,useContext,type ReactNode} from 'react';
import {createPortal} from 'react-dom';

/** 插件页顶栏的两个插槽：标题旁的数量、右侧的操作按钮。技能和 MCP 页签各自往里放内容。 */
export const PluginSlots=createContext<{count:HTMLElement|null;action:HTMLElement|null}|null>(null);
export function usePluginSlots(){return useContext(PluginSlots);}
export function PluginCount({children}:{children:ReactNode}){
  const slots=usePluginSlots();
  return slots?.count?createPortal(<span className="header-count">{children}</span>,slots.count):null;
}
export function PluginActions({children}:{children:ReactNode}){
  const slots=usePluginSlots();
  return slots?.action?createPortal(children,slots.action):null;
}
