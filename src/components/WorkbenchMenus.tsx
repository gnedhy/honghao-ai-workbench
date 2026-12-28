import {EmptyState,WorkbenchLoading} from "./WorkbenchLayout";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {List,  Check, ChevronRight, Search, Trash2 } from "lucide-react";
import styles from "./WorkbenchSurface.module.css";
import { compareCodes } from "../codeOrder";
import { useSheetDrag, useSheetMode } from "./sheet";
import { useBackStep } from "./backStep";

function closeMenu(element: HTMLDetailsElement | null, focus = false) {
  if (!element) return;
  element.open = false;
  if (focus) element.querySelector("summary")?.focus({preventScroll:true});
}

function useMenuDismiss(menu: { current: HTMLDetailsElement | null }) {
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      const element = menu.current;
      if (!element?.contains(event.target as Node)) closeMenu(element);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [menu]);
  return (focus = false) => closeMenu(menu.current, focus);
}

function scrollBounds(menu: HTMLElement) {
  let boundary = menu.parentElement;
  while (boundary && boundary !== document.body && !/(auto|scroll|hidden|clip)/.test(getComputedStyle(boundary).overflowY)) boundary = boundary.parentElement;
  return boundary?.getBoundingClientRect();
}

export function positionWorkbenchDisplayMenu(menu: HTMLDetailsElement, fitHeight = true) {
  if (!menu.open) return;
  const popup = menu.querySelector<HTMLElement>(":scope > div");
  const summary = menu.querySelector("summary");
  if (!popup || !summary) return;
  menu.dataset.openUp = "false";
  popup.style.maxHeight = "";
  const bounds = scrollBounds(menu);
  const top = Math.max(12, (bounds?.top ?? 0) + 8);
  const bottom = Math.min(window.innerHeight - 12, (bounds?.bottom ?? window.innerHeight) - 8);
  const anchor = summary.getBoundingClientRect();
  const below = bottom - popup.getBoundingClientRect().top, above = anchor.top - top - 4;
  const openUp = (fitHeight ? popup.scrollHeight : popup.offsetHeight) > below && above > below;
  menu.dataset.openUp = String(openUp);
  if (!fitHeight) return;
  popup.style.maxHeight = `${Math.max(0, openUp ? above : below)}px`;
  popup.style.overflowY = "auto";
  popup.scrollTop = 0;
  const fields = popup.querySelector<HTMLElement>(`.${styles.columnGrid}`);
  if (fields) fields.scrollTop = 0;
}

export function TrendMaterialMenu({ materials, selected, onSelect, label = "趋势原料", placeholder = "搜索原料编号",onSearch,loading=false,error="",onRetry,footer }: { materials: { id: string; code: string }[]; selected: string; onSelect: (code: string) => void; label?: string; placeholder?: string;onSearch?:(query:string)=>void;loading?:boolean;error?:string;onRetry?:()=>void;footer?:ReactNode }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const matches = materials.filter(item => onSearch||item.code.toLowerCase().includes(query.trim().toLowerCase())).sort((a,b) => compareCodes(a.code,b.code));
  const close = useMenuDismiss(menu);
  return <details ref={menu} className={`${styles.columnMenu} ${styles.personMenu} ${styles.trendMaterialMenu}`} onToggle={event => { if (event.currentTarget.open) { setQuery("");onSearch?.(""); search.current?.focus(); } }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) close(); }} onKeyDown={event => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(true); }
    if (menu.current?.open && ["ArrowDown", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      const options = Array.from(menu.current.querySelectorAll<HTMLButtonElement>("button[data-material-option]"));
      const index = options.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === "ArrowDown" ? Math.min(index + 1, options.length - 1) : index < 0 ? options.length - 1 : index - 1;
      if (next < 0) search.current?.focus(); else options[next]?.focus();
    }
  }}>
    <summary aria-label={`选择${label}`}><span>{selected || "选择原料"}</span><ChevronRight size={14} /></summary>
    <div>
      <label className={styles.trendMaterialSearch}><Search size={14} /><input ref={search} aria-label={`搜索${label}`} placeholder={placeholder} value={query} onChange={event => {setQuery(event.target.value);onSearch?.(event.target.value);}} /></label>
      <div className={`${styles.filterGroup} ${styles.trendMaterialOptions}`}>
        {matches.map(item => <button key={item.id} data-material-option type="button" aria-pressed={selected === item.code} onClick={event => { event.preventDefault(); onSelect(item.code); close(true); }}>{item.code}{selected === item.code && <Check size={14} />}</button>)}
        {error?<p role="alert">{error}{onRetry&&<button type="button" onClick={onRetry}>重试</button>}</p>:!matches.length&&(loading?<WorkbenchLoading compact title="正在读取…"/>:<EmptyState inline icon={Search} title="没有匹配的记录"/>)}
      </div>
      {footer}
    </div>
  </details>;
}

type MenuOption = { value: string; label: string; disabled?: boolean; title?: string; description?:string; icon?:ReactNode; children?: MenuOption[] };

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

export function WorkbenchOptionMenu({ label, value, options, onSelect, onDelete, onOpen, disabled = false, display, header, children, className = "", side, anchorSelector, matchAnchorWidth=false, keepOpenOnContentChange=false }: {
  label: string;
  value: string;
  options: MenuOption[];
  onSelect: (value: string) => void;
  onDelete?: (value: string) => void;
  display?: ReactNode;
  header?: ReactNode;
  children?: ReactNode;
  disabled?: boolean;
  className?: string;
  side?: 'right';
  anchorSelector?:string;
  matchAnchorWidth?:boolean;
  /** 多选筛选实时改变内容时，忽略焦点暂时丢失与布局引起的滚动，仍由点击外部或 Escape 关闭。 */
  keepOpenOnContentChange?:boolean;
  onOpen?:()=>void;
}) {
  const [branch,setBranch]=useState<string|null>(null);
  const trigger=useRef<HTMLButtonElement|null>(null);
  const flyout=useRef(false);
  const parent=branch?options.find(option=>option.value===branch):undefined;
  const inline=parent&&!flyout.current;
  const menu = useRef<HTMLDetailsElement>(null);
  // 手机宽度下菜单是底部面板：进顶层、带遮罩，子菜单在面板内展开。
  const sheet=useSheetMode();
  const layer=Boolean(side)||sheet;
  const popup=()=>menu.current?.querySelector<HTMLDivElement>(':scope > div')??null;
  const drag=useSheetDrag(popup,()=>{if(menu.current)menu.current.open=false;});
  const [opened,setOpened]=useState(false);
  useBackStep(opened&&sheet,()=>closeMenu(menu.current));
  const expand=(option:MenuOption,button:HTMLButtonElement)=>{
    trigger.current=button;
    const box=button.parentElement!.getBoundingClientRect();
    flyout.current=!sheet&&matchMedia('(hover:hover)').matches&&Math.max(box.left,innerWidth-box.right)>=box.width;
    setBranch(option.value);
  };
  useEffect(() => { if (disabled && menu.current) menu.current.open = false; }, [disabled]);
  const close = () => closeMenu(menu.current, true);
  const place=useCallback(()=>{
    const element=menu.current;
    if(!side||sheet||!element?.open)return;
    const panel=element.querySelector<HTMLDivElement>(':scope > div')!;
    const anchor=(anchorSelector?element.closest(anchorSelector):element.querySelector('summary'))?.getBoundingClientRect();
    if(!anchor)return;
    if(matchAnchorWidth)panel.style.width=`${Math.min(anchor.width,innerWidth-16)}px`;
    // 用布局尺寸定位：入场动效的缩放会让 getBoundingClientRect 偏小，底部空间不够时误判为向下展开
    const bounds={width:panel.offsetWidth,height:panel.offsetHeight},gap=anchorSelector?8:4;
    panel.style.left=`${Math.max(8,Math.min(anchor.left+(anchorSelector?0:6),innerWidth-bounds.width-8))}px`;
    panel.style.top=`${Math.max(8,anchor.bottom+bounds.height+gap+8<=innerHeight?anchor.bottom+gap:anchor.top-bounds.height-gap)}px`;
  },[side,sheet,matchAnchorWidth,anchorSelector]);
  useLayoutEffect(place,[inline,place]);
  useLayoutEffect(()=>{if(keepOpenOnContentChange)place();},[children,keepOpenOnContentChange,place]);
  useEffect(()=>{
    if(!side||sheet)return;
    // 只在用户滚动页面或可滚动区域时收起；展开动效里 overflow:hidden 的折叠盒也会发 scroll 事件，那时只跟着重新定位，不收起。
    const dismiss=(event:Event)=>{
      const element=menu.current,target=event.target;
      if(!element?.querySelector(':scope > :popover-open')||(target instanceof Node&&element.contains(target)))return;
      const scrollable=!(target instanceof Element)||/(auto|scroll)/.test(getComputedStyle(target).overflowY+getComputedStyle(target).overflowX);
      if(scrollable&&!keepOpenOnContentChange)element.open=false;else place();
    };
    document.addEventListener('scroll',dismiss,true);window.addEventListener('resize',dismiss);
    return()=>{document.removeEventListener('scroll',dismiss,true);window.removeEventListener('resize',dismiss);};
  },[side,sheet,place,keepOpenOnContentChange]);
  const optionButton=(option:MenuOption,child=false)=>{
    const back=!!inline&&option===parent;
    return <button type="button" key={option.value} data-option={option.value} disabled={disabled||option.disabled} title={option.title}
      aria-pressed={option.children?undefined:value===option.value} aria-expanded={option.children?option===parent:undefined}
      onPointerDown={child?event=>event.stopPropagation():undefined}
      onPointerEnter={event=>{if(!child&&!inline&&event.pointerType==='mouse'){if(option.children&&!option.disabled)expand(option,event.currentTarget);else if(parent)setBranch(null);}}}
      onKeyDown={option.children?event=>{if(event.key==='ArrowRight'){event.preventDefault();expand(option,event.currentTarget);requestAnimationFrame(()=>menu.current?.querySelector<HTMLButtonElement>(flyout.current?'[popover="manual"] button:not(:disabled)':'button[aria-expanded="true"] ~ button:not(:disabled)')?.focus());}}:undefined}
      onClick={event=>{if(option.children){if(back)setBranch(null);else expand(option,event.currentTarget);return;}onSelect(option.value);close();}}>
      {back?'返回':option.icon?<span className="workbench-option-label">{option.icon}<span>{option.label}{option.description&&<small className="workbench-option-description">{option.description}</small>}</span></span>:option.label}
      {option.children?<ChevronRight size={14} style={back?{transform:'rotate(180deg)'}:undefined}/>:value===option.value&&<Check size={14}/>}
    </button>;
  };
  return <details ref={menu} className={`${styles.columnMenu} ${styles.personMenu} ${className}`}
    onToggle={event => {
      if(!event.currentTarget.open)setBranch(null);
      setOpened(event.currentTarget.open);
      if(layer){
        const panel=event.currentTarget.querySelector<HTMLDivElement>(':scope > div');
        if(!event.currentTarget.open){if(panel?.matches(':popover-open'))panel.hidePopover();return;}
        if(sheet&&panel){panel.style.cssText='';panel.scrollTop=0;}
        panel?.showPopover();place();
        return;
      }
      positionWorkbenchDisplayMenu(event.currentTarget,false);
    }}
    onBlur={event => {
      if(keepOpenOnContentChange&&layer&&event.relatedTarget===null)return;
      if(!event.currentTarget.contains(event.relatedTarget))event.currentTarget.open=false;
    }}
    onKeyDown={event => {
      if(parent&&(event.key==="ArrowLeft"||event.key==="Escape")){
        event.preventDefault();event.stopPropagation();
        trigger.current?.focus();
        setBranch(null);return;
      }
      if (event.key === "Escape" && menu.current?.open) { event.preventDefault(); event.stopPropagation(); close(); }
      if (menu.current?.open) moveMenuFocus(event,"button[data-option]");
    }}>
    <summary aria-label={label} aria-disabled={disabled} tabIndex={disabled ? -1 : 0} onClick={event => {
      if (disabled) event.preventDefault();
      else if (!menu.current?.open) onOpen?.();
    }}><span>{display ?? options.find(option => option.value === value)?.label ?? "请选择"}</span><ChevronRight size={14} /></summary>
    <div popover={layer?'auto':undefined} data-sheet={sheet||undefined} data-inline={inline||undefined} onToggle={layer?event=>{event.stopPropagation();if(!event.currentTarget.matches(':popover-open')&&menu.current)menu.current.open=false;}:undefined}>{sheet&&<div className={styles.sheetGrip} {...drag}><span aria-hidden="true"/><strong>{label}</strong></div>}{header}{children ?? (options.length ? (inline?[parent,...parent.children!]:options).map(option => {
      const choose=optionButton(option);
      return onDelete ? <div className={styles.optionRow} key={option.value}>{choose}
        <button type="button" className={styles.optionDelete} disabled={disabled} aria-label={`删除“${option.label}”`}
          onClick={() => { close(); onDelete(option.value); }}><Trash2 size={14} /></button></div>
        : choose;
    })
      : <EmptyState inline icon={List} title="暂无可选项"/>)}</div>
    {parent&&!inline&&<div popover="manual" ref={panel=>{
      if(!panel||!trigger.current)return;
      panel.showPopover();
      const row=trigger.current.getBoundingClientRect(),box=trigger.current.parentElement!.getBoundingClientRect();
      panel.style.left=`${box.right+panel.offsetWidth<=innerWidth-8?box.right-1:Math.max(8,box.left-panel.offsetWidth+1)}px`;
      panel.style.top=`${Math.min(row.top-5,innerHeight-panel.offsetHeight-8)}px`;
    }}>{parent.children?.map(item=>optionButton(item,true))}</div>}
  </details>;
}
