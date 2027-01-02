import {EmptyState} from "./WorkbenchLayout";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {List,Check,ChevronLeft,ChevronRight} from "../icons";
import styles from "./WorkbenchSurface.module.css";
import { useSheetMode } from "./sheet";
import { useBackStep } from "./backStep";
import {placeMenu,rowsIn} from "./place";
import {lessMotion} from "../motion";

function closeMenu(element: HTMLDetailsElement | null, focus = false) {
  if (!element) return;
  element.open = false;
  if (focus) element.querySelector("summary")?.focus({preventScroll:true});
}

type MenuOption = { value: string; label: string; disabled?: boolean; title?: string; description?:string; icon?:ReactNode; children?: MenuOption[];
  /** 手机上进到下一层时，最上面那行「返回」写什么 */back?:string;
  /** 行尾的状态 */note?:ReactNode; /** 和上面隔一条线 */apart?:boolean; /** 上面的分组小字 */head?:string; /** 点了整个换成下一屏，不写箭头和返回；只能点，指上去不展开 */swap?:boolean };

export function moveMenuFocus(event: KeyboardEvent<HTMLElement>, selector: string) {
  const key = event.key;
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(key)) return;
  if (event.target instanceof HTMLElement && event.target.closest("input,textarea,[contenteditable=true]")) return;
  const scope=(event.target as Element).closest('[popover]')??event.currentTarget;
  const items = Array.from(scope.querySelectorAll<HTMLElement>(selector))
    .filter(item => !item.matches(":disabled,[aria-disabled=true]") && item.getClientRects().length);
  if (!items.length) return;
  event.preventDefault();
  event.stopPropagation();
  const index = items.indexOf(document.activeElement as HTMLElement);
  let next = 0;
  if (key === "End") next = items.length - 1;
  if (key === "ArrowDown") next = (index + 1) % items.length;
  if (key === "ArrowUp") next = index <= 0 ? items.length - 1 : index - 1;
  items[next].focus({preventScroll:scope===event.currentTarget});
}

export function WorkbenchOptionMenu({ label, value, options, onSelect, onOpen, disabled = false, display, header, footer, children, className = "", anchorSelector, align, matchAnchorWidth=false, keepOpenOnContentChange=false, lazy=false }: {
  label: string;
  value: string;
  options: MenuOption[];
  onSelect: (value: string) => void;
  display?: ReactNode;
  header?: ReactNode;
  /** 放在几行选项下面，进到下一层时收起 */
  footer?: ReactNode;
  children?: ReactNode;
  disabled?: boolean;
  className?: string;
  anchorSelector?:string;
  align?:'l'|'r';
  matchAnchorWidth?:boolean;
  /** 多选筛选实时改变内容时，忽略焦点暂时丢失与布局引起的滚动，仍由点击外部或 Escape 关闭。 */
  keepOpenOnContentChange?:boolean;
  onOpen?:()=>void;
  /** 一列里有很多个这种菜单时用：点开那一刻才生成里面的选项，平时页面轻很多 */
  lazy?:boolean;
}) {
  const [drawn,setDrawn]=useState(!lazy);
  const [branch,setBranch]=useState<string|null>(null);
  const trigger=useRef<HTMLButtonElement|null>(null);
  const flyout=useRef(false),beside=useRef<HTMLDivElement|null>(null);
  const parent=branch?options.find(option=>option.value===branch):undefined;
  const inline=parent&&!flyout.current;
  const swapped=useRef(false);swapped.current=Boolean(inline&&parent.swap);
  const menu = useRef<HTMLDetailsElement>(null);
  // 手机和电脑一样，从按钮旁边长出来；下一层在电脑上开在旁边，手机上在原处换一屏。
  const phone=useSheetMode();
  const [opened,setOpened]=useState(false);
  useBackStep(opened&&phone,()=>closeMenu(menu.current));
  const expand=(option:MenuOption,button:HTMLButtonElement)=>{
    trigger.current=button;
    const box=button.parentElement!.getBoundingClientRect();
    flyout.current=!option.swap&&!phone&&matchMedia('(hover:hover)').matches&&Math.max(box.left,innerWidth-box.right)>=box.width;
    setBranch(option.value);
  };
  useEffect(() => { if (disabled && menu.current) menu.current.open = false; }, [disabled]);
  const close = () => closeMenu(menu.current, true);
  const place=useCallback(()=>{
    const element=menu.current;
    if(!element?.open)return;
    const panel=element.querySelector<HTMLDivElement>(':scope > div')!,anchor=swapped.current?element.closest('[data-row]')??element.querySelector('summary'):anchorSelector?element.closest(anchorSelector):element.querySelector('summary');
    if(!anchor)return;
    if(matchAnchorWidth)panel.style.width=`${Math.min(anchor.getBoundingClientRect().width,innerWidth-24)}px`;
    placeMenu(panel,anchor,undefined,align);
  },[matchAnchorWidth,anchorSelector,align]);
  useLayoutEffect(place,[inline,place]);
  useLayoutEffect(()=>{if(keepOpenOnContentChange)place();},[children,keepOpenOnContentChange,place]);
  useEffect(()=>{
    // 只在用户滚动页面或可滚动区域时收起；展开动效里 overflow:hidden 的折叠盒也会发 scroll 事件，那时只跟着重新定位，不收起。
    const dismiss=(event:Event)=>{
      const element=menu.current,target=event.target;
      if(!element?.querySelector(':scope > :popover-open')||(target instanceof Node&&element.contains(target)))return;
      const scrollable=!(target instanceof Element)||/(auto|scroll)/.test(getComputedStyle(target).overflowY+getComputedStyle(target).overflowX);
      if(scrollable&&!keepOpenOnContentChange)element.open=false;else place();
    };
    document.addEventListener('scroll',dismiss,true);window.addEventListener('resize',dismiss);
    return()=>{document.removeEventListener('scroll',dismiss,true);window.removeEventListener('resize',dismiss);};
  },[place,keepOpenOnContentChange]);
  // 斜着往旁边那层走会路过下面几行：朝着它走就先等一下，不半路收掉
  const aim=useRef({x:0,y:0,timer:0,row:''});
  useEffect(()=>()=>clearTimeout(aim.current.timer),[]);
  // 旁边那层收起时淡掉；换到另一项的下一层就直接换
  const fold=()=>{
    const panel=beside.current,host=menu.current;beside.current=null;
    if(panel?.isConnected&&host?.open&&flyout.current&&!lessMotion()){
      const copy=panel.cloneNode(true) as HTMLElement;copy.inert=true;copy.style.animation='none';copy.style.pointerEvents='none';
      host.append(copy);copy.showPopover();copy.animate({opacity:0},{duration:90,fill:'forwards'}).finished.finally(()=>copy.remove());
    }
    setBranch(null);
  };
  const aimAt=(option:MenuOption,event:ReactPointerEvent<HTMLButtonElement>)=>{
    const was=aim.current,{clientX:x,clientY:y,currentTarget:button}=event,ox=was.x,oy=was.y;
    was.x=x;was.y=y;clearTimeout(was.timer);
    const opens=Boolean(option.children&&!option.disabled&&!option.swap);
    if(opens?branch===option.value:!parent)return;
    let toward=false;
    const side=parent&&menu.current?.querySelector('[popover="manual"]')?.getBoundingClientRect();
    if(side){
      const left=side.left<button.getBoundingClientRect().left,edge=left?side.right:side.left;
      if(left?x<ox:x>ox){const hit=oy+(y-oy)*(edge-ox)/(x-ox);toward=hit>side.top-30&&hit<side.bottom+30;}
    }
    was.timer=window.setTimeout(()=>{if(button.isConnected&&button.matches(':hover')){if(opens)expand(option,button);else fold();}},toward?320:side?20:70);
  };
  const optionButton=(option:MenuOption,child=false)=>{
    const back=!!inline&&option===parent;
    return <button type="button" key={option.value} data-option={option.value} data-apart={option.apart||undefined} data-back={back||undefined} disabled={disabled||option.disabled} title={option.title}
      aria-pressed={option.children?undefined:value===option.value} aria-expanded={option.children?option===parent:undefined}
      onPointerDown={child?event=>event.stopPropagation():undefined}
      onPointerMove={event=>{if(!child&&!inline&&event.pointerType==='mouse')aimAt(option,event);}}
      onKeyDown={option.children?event=>{if(event.key==='ArrowRight'){event.preventDefault();expand(option,event.currentTarget);requestAnimationFrame(()=>menu.current?.querySelector<HTMLButtonElement>(flyout.current?'[popover="manual"] button:not(:disabled)':'button[aria-expanded="true"] ~ button:not(:disabled)')?.focus());}}:undefined}
      onClick={event=>{if(option.children){if(back)setBranch(null);else expand(option,event.currentTarget);return;}onSelect(option.value);close();}}>
      {back?<span className="workbench-option-label"><ChevronLeft size={18}/><span>{option.back??option.label}</span></span>:option.icon?<span className="workbench-option-label">{option.icon}<span>{option.description?<span>{option.label}</span>:option.label}{option.description&&<small className="workbench-option-description">{option.description}</small>}</span></span>:option.label}
      {option.note}{back?null:option.children?!option.swap&&<ChevronRight size={22}/>:value===option.value&&!parent?.swap&&<Check size={18}/>}
    </button>;
  };
  return <details ref={menu} className={`${styles.columnMenu} ${styles.personMenu} ${className}`}
    onToggle={event => {
      // 旁边那层打开时也会报一次 toggle，不算这层重新打开
      if(event.target!==event.currentTarget)return;
      if(!event.currentTarget.open)setBranch(null);
      setOpened(event.currentTarget.open);
      const panel=event.currentTarget.querySelector<HTMLDivElement>(':scope > div');
      if(!event.currentTarget.open){if(panel?.matches(':popover-open'))panel.hidePopover();return;}
      panel?.showPopover();place();
      if(panel)rowsIn(panel,lessMotion());
    }}
    onBlur={event => {
      if(keepOpenOnContentChange&&event.relatedTarget===null)return;
      if(!event.currentTarget.contains(event.relatedTarget))event.currentTarget.open=false;
    }}
    onKeyDown={event => {
      if(parent&&(event.key==="ArrowLeft"||event.key==="Escape")){
        event.preventDefault();event.stopPropagation();
        trigger.current?.focus();
        fold();return;
      }
      if (event.key === "Escape" && menu.current?.open) { event.preventDefault(); event.stopPropagation(); close(); }
      if (menu.current?.open) moveMenuFocus(event,"button[data-option]");
    }}>
    <summary aria-label={label} aria-disabled={disabled} tabIndex={disabled ? -1 : 0} onClick={event => {
      if (disabled) event.preventDefault();
      else if (!menu.current?.open) { setDrawn(true); onOpen?.(); }
    }}><span>{display ?? options.find(option => option.value === value)?.label ?? "请选择"}</span><ChevronRight size={14} /></summary>
    <div popover="auto" data-inline={inline||undefined} data-swap={inline&&parent.swap||undefined} onToggle={event=>{event.stopPropagation();if(!event.currentTarget.matches(':popover-open')&&menu.current)menu.current.open=false;}}>{drawn&&<>{header}{children ?? (options.length ? (inline?[...(parent.swap?[]:[parent]),...parent.children!]:options).map(option => {
      const choose=option.head?<Fragment key={option.value}><p className={styles.optionHead}>{option.head}</p>{optionButton(option)}</Fragment>:optionButton(option);
      return choose;
    })
      : <EmptyState inline icon={List} title="没有可选的"/>)}{!inline&&footer}</>}</div>
    {parent&&!inline&&<div popover="manual" ref={panel=>{
      if(!panel||!trigger.current)return;
      beside.current=panel;panel.showPopover();
      const box=trigger.current.parentElement!.getBoundingClientRect(),row=trigger.current.getBoundingClientRect(),right=box.right+6+panel.offsetWidth<=innerWidth-12;
      panel.style.left=`${right?box.right+6:box.left-6-panel.offsetWidth}px`;panel.style.transformOrigin=`${right?0:100}% 24px`;
      panel.style.top=`${Math.max(12,Math.min(row.top-8,innerHeight-panel.offsetHeight-12))}px`;
    }} onPointerEnter={()=>clearTimeout(aim.current.timer)}>{parent.children?.map(item=>optionButton(item,true))}</div>}
  </details>;
}
