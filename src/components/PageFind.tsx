import {tabToField} from './tabKey';
import {useEffect,useRef,useSyncExternalStore,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {Plus,Search} from '../icons';
import {findSlot} from './pageFindSlot';
import './pageFind.css';

/** 一页只有一个搜索，都在底部：左边是放大镜；这一页能添东西时换成「+」。 */
export function PageFind({placeholder,value,onChange,onAdd,addLabel,add,above}:{placeholder:string;value:string;onChange:(value:string)=>void;onAdd?:()=>void;addLabel?:string;/** 「+」要先选一样时，直接给一个菜单 */add?:ReactNode;above?:ReactNode}) {
  const slot=useSyncExternalStore(findSlot.watch,findSlot.get),field=useRef<HTMLInputElement>(null);
  useEffect(()=>{
    const key=(event:KeyboardEvent)=>{
      if(!tabToField(event)||!field.current)return;
      event.preventDefault();field.current.focus();
    };
    document.addEventListener('keydown',key);return()=>document.removeEventListener('keydown',key);
  },[]);
  if(!slot)return null;
  return createPortal(<>{above}<div className="page-find" data-filled={value?'':undefined}>
    {/* 手机上搜索框一失去光标，整条就往上让出底部导航：按下时先留住光标，按钮不会从手底下跑掉 */}
    {add??(onAdd?<button type="button" className="page-find__lead" aria-label={addLabel} title={addLabel} onMouseDown={event=>event.preventDefault()} onClick={onAdd}><Plus size={22}/></button>
      :<button type="button" className="page-find__lead" tabIndex={-1} aria-hidden="true" onClick={()=>field.current?.focus()}><Search size={22}/></button>)}
    <input ref={field} type="search" enterKeyHint="search" maxLength={200} aria-label={placeholder} value={value} onChange={event=>onChange(event.target.value)}
      onKeyDown={event=>{
        if(event.nativeEvent.isComposing)return;
        if(event.key==='Escape'){event.stopPropagation();if(value)onChange('');else event.currentTarget.blur();}
        else if(event.key==='Enter'){if(findSlot.said?.(value))onChange('');else if(value.trim()&&findSlot.none)findSlot.none();else event.currentTarget.blur();}
      }}/>
    <span key={placeholder} className="page-find__hint" aria-hidden="true">{placeholder}</span>
    <kbd aria-hidden="true">Tab</kbd>
  </div></>,slot);
}
