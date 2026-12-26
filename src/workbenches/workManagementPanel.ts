import {useEffect,useRef,useState} from 'react';

/** 页面右上角的小设置面板（定时、通知）：点外面或按 Esc 收起。 */
export function useHeaderPanel() {
 const [open,setOpen]=useState(false),box=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(!open)return;const down=(event:PointerEvent)=>{if(!box.current?.contains(event.target as Node))setOpen(false);};
  // 保存时开关会暂时停用、丢掉焦点，所以 Esc 在整页上听；下拉开着时先让下拉自己关。
  const key=(event:KeyboardEvent)=>{if(event.key==='Escape'&&!event.defaultPrevented&&!box.current?.querySelector('details[open]')){setOpen(false);box.current?.querySelector('button')?.focus();}};
  document.addEventListener('pointerdown',down);document.addEventListener('keydown',key);return()=>{document.removeEventListener('pointerdown',down);document.removeEventListener('keydown',key);};},[open]);
 return {open,setOpen,box};
}
