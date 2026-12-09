import {EmptyState,WorkbenchLoading} from "./WorkbenchLayout";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {List,  CalendarDays, Check, ChevronRight, Search, Trash2 } from "lucide-react";
import styles from "./WorkbenchSurface.module.css";
import { compareCodes } from "../codeOrder";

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
        {error?<p role="alert">{error}{onRetry&&<button type="button" onClick={onRetry}>重试</button>}</p>:!matches.length&&(loading?<WorkbenchLoading compact title="正在读取…"/>:<EmptyState compact icon={Search} title="没有匹配的记录"/>)}
      </div>
      {footer}
    </div>
  </details>;
}

export function PriceDateRangeMenu({ period, range, onChange, allSelected = false, onAll, label = "排行日期范围" }: {
  label?: string;
  allSelected?: boolean;
  onAll?: () => void;
  period: "14d" | "1m" | "3m" | { start: string; end: string };
  range: { start: string; end: string };
  onChange: (value: "14d" | "1m" | "3m" | { start: string; end: string }) => void;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const [custom, setCustom] = useState(false);
  const [start, setStart] = useState(range.start);
  const [end, setEnd] = useState(range.end);
  const labels = { "14d": "最近14天", "1m": "近一个月", "3m": "近三个月" };
  const close = useMenuDismiss(menu);
  const apply = (value: typeof period) => { onChange(value); close(true); };
  return <details ref={menu} className={`${styles.columnMenu} ${styles.filterMenu} ${styles.moverDateMenu}`} onToggle={event => { if (event.currentTarget.open) {
    setCustom(!allSelected && typeof period !== "string"); setStart(range.start); setEnd(range.end);
    const panel = event.currentTarget.querySelector<HTMLDivElement>(":scope > div");
    if (panel) {
      panel.style.transform = "";
      const bounds = panel.getBoundingClientRect();
      const left = Math.max(8, Math.min(bounds.left, window.innerWidth - bounds.width - 8));
      panel.style.transform = `translateX(${left - bounds.left}px)`;
    }
  } }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) close(); }} onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(true); } }}>
    <summary aria-label={label} title={`${range.start} — ${range.end}`}><CalendarDays size={14} /><span>{allSelected ? "全部日期" : typeof period === "string" ? labels[period] : "自定义日期"}</span><ChevronRight size={14} className={styles.moverDateChevron} /></summary>
    <div><div className={styles.filterGroup}>
      {onAll && <button type="button" aria-pressed={allSelected} onClick={()=>{onAll();close(true);}}>全部日期{allSelected && <Check size={14}/>}</button>}
      {(["14d", "1m", "3m"] as const).map(value => <button type="button" key={value} aria-pressed={!allSelected && period === value} onClick={event => { event.preventDefault(); apply(value); }}>{labels[value]}{!allSelected && period === value && <Check size={14} />}</button>)}
      <button type="button" aria-expanded={custom} onClick={() => setCustom(true)}>自定义范围{!allSelected && typeof period !== "string" && <Check size={14} />}</button>
    </div>
    {custom && <form className={styles.moverDateForm} onSubmit={event => { event.preventDefault(); if (start && end && start < end) apply({ start, end }); }}>
      <label>开始日期<input type="date" required value={start} max={end || undefined} onInput={event => setStart(event.currentTarget.value)} onChange={event => setStart(event.target.value)} /></label>
      <label>结束日期<input type="date" required value={end} min={start || undefined} onInput={event => setEnd(event.currentTarget.value)} onChange={event => setEnd(event.target.value)} /></label>
      {start && end && start >= end && <small role="alert">结束日期须晚于开始日期</small>}
      <button className="primary-button" type="submit" disabled={!start || !end || start >= end}>应用</button>
    </form>}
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

export function WorkbenchOptionMenu({ label, value, options, onSelect, onDelete, onClose, disabled = false, display, header, className = "", side, anchorSelector, matchAnchorWidth=false }: {
  label: string;
  value: string;
  options: MenuOption[];
  onSelect: (value: string) => void;
  onDelete?: (value: string) => void;
  display?: ReactNode;
  header?: ReactNode;
  disabled?: boolean;
  className?: string;
  side?: 'right';
  anchorSelector?:string;
  matchAnchorWidth?:boolean;
  onClose?:()=>void;
}) {
  const [branch,setBranch]=useState<string|null>(null);
  const trigger=useRef<HTMLButtonElement|null>(null);
  const flyout=useRef(false);
  const parent=branch?options.find(option=>option.value===branch):undefined;
  const inline=parent&&!flyout.current;
  const menu = useRef<HTMLDetailsElement>(null);
  const expand=(option:MenuOption,button:HTMLButtonElement)=>{
    trigger.current=button;
    const box=button.parentElement!.getBoundingClientRect();
    flyout.current=matchMedia('(hover:hover)').matches&&Math.max(box.left,innerWidth-box.right)>=box.width;
    setBranch(option.value);
  };
  useEffect(() => { if (disabled && menu.current) menu.current.open = false; }, [disabled]);
  const close = () => closeMenu(menu.current, true);
  const place=()=>{
    const element=menu.current;
    if(!side||!element?.open)return;
    const panel=element.querySelector<HTMLDivElement>(':scope > div')!;
    const anchor=(anchorSelector?element.closest(anchorSelector):element.querySelector('summary'))?.getBoundingClientRect();
    if(!anchor)return;
    if(matchAnchorWidth)panel.style.width=`${Math.min(anchor.width,innerWidth-16)}px`;
    const bounds=panel.getBoundingClientRect(),gap=anchorSelector?8:4;
    panel.style.left=`${Math.max(8,Math.min(anchor.left+(anchorSelector?0:6),innerWidth-bounds.width-8))}px`;
    panel.style.top=`${Math.max(8,anchor.bottom+bounds.height+gap+8<=innerHeight?anchor.bottom+gap:anchor.top-bounds.height-gap)}px`;
  };
  useLayoutEffect(place,[inline,side,matchAnchorWidth,anchorSelector]);
  useEffect(()=>{
    if(!side)return;
    const dismiss=(event:Event)=>{const element=menu.current;if(element?.querySelector(':scope > :popover-open')&&(event.target===window||!element.contains(event.target as Node)))element.open=false;};
    document.addEventListener('scroll',dismiss,true);window.addEventListener('resize',dismiss);
    return()=>{document.removeEventListener('scroll',dismiss,true);window.removeEventListener('resize',dismiss);};
  },[side]);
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
      if(!event.currentTarget.open){setBranch(null);onClose?.();}
      if(side){
        const panel=event.currentTarget.querySelector<HTMLDivElement>(':scope > div');
        if(!event.currentTarget.open){panel?.hidePopover();return;}
        panel?.showPopover();place();
        return;
      }
      positionWorkbenchDisplayMenu(event.currentTarget,false);
    }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
    onKeyDown={event => {
      if(parent&&(event.key==="ArrowLeft"||event.key==="Escape")){
        event.preventDefault();event.stopPropagation();
        trigger.current?.focus();
        setBranch(null);return;
      }
      if (event.key === "Escape" && menu.current?.open) { event.preventDefault(); event.stopPropagation(); close(); }
      if (menu.current?.open) moveMenuFocus(event,"button[data-option]");
    }}>
    <summary aria-label={label} aria-disabled={disabled} tabIndex={disabled ? -1 : 0} onClick={event => { if (disabled) event.preventDefault(); }}><span>{display ?? options.find(option => option.value === value)?.label ?? "请选择"}</span><ChevronRight size={14} /></summary>
    <div popover={side?'auto':undefined} onToggle={side?event=>{event.stopPropagation();if(!event.currentTarget.matches(':popover-open')&&menu.current)menu.current.open=false;}:undefined}>{header}{options.length ? (inline?[parent,...parent.children!]:options).map(option => {
      const choose = <button type="button" key={option.value} data-option disabled={disabled || option.disabled} title={option.title}
        aria-pressed={option.children?undefined:value===option.value} aria-expanded={option.children?option===parent:undefined}
        onPointerEnter={event=>{if(event.pointerType==='mouse'&&!inline){if(option.children&&!option.disabled)expand(option,event.currentTarget);else if(parent)setBranch(null);}}}
        onKeyDown={option.children?event=>{if(event.key==='ArrowRight'){event.preventDefault();expand(option,event.currentTarget);requestAnimationFrame(()=>menu.current?.querySelector<HTMLButtonElement>('[popover="manual"] button,button[aria-expanded="true"] + button')?.focus());}}:undefined}
        onClick={event => { if(option.children){if(inline)setBranch(null);else expand(option,event.currentTarget);return;}onSelect(option.value);close(); }}>
        {option.icon?<span className="workbench-option-label">{option.icon}<span>{option.label}{option.description&&<small className="workbench-option-description">{option.description}</small>}</span></span>:inline&&option===parent?'返回':option.label}{option.children?<ChevronRight size={14} style={inline?{transform:'rotate(180deg)'}:undefined}/>:value===option.value&&<Check size={14}/>}</button>;
      return onDelete ? <div className={styles.optionRow} key={option.value}>{choose}
        <button type="button" className={styles.optionDelete} disabled={disabled} aria-label={`删除“${option.label}”`}
          onClick={() => { close(); onDelete(option.value); }}><Trash2 size={14} /></button></div>
        : choose;
    })
      : <EmptyState compact icon={List} title="暂无可选项"/>}</div>
    {parent&&!inline&&<div popover="manual" ref={panel=>{
      if(!panel||!trigger.current)return;
      panel.showPopover();
      const row=trigger.current.getBoundingClientRect(),box=trigger.current.parentElement!.getBoundingClientRect();
      panel.style.left=`${box.right+panel.offsetWidth<=innerWidth-8?box.right-1:Math.max(8,box.left-panel.offsetWidth+1)}px`;
      panel.style.top=`${Math.min(row.top-5,innerHeight-panel.offsetHeight-8)}px`;
    }}>{parent.children?.map(item=>optionButton(item,true))}</div>}
  </details>;
}
