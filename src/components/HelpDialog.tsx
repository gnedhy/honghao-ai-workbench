import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Boxes, FlaskConical, Compass, MessageCircle, UserRound, X, Search, MousePointer2, History, FilePenLine, ShieldCheck, BadgeDollarSign, Calculator, ArrowRight, ArrowLeft, ChevronRight, PanelsTopLeft, type LucideIcon } from "lucide-react";
import styles from "./HelpDialog.module.css";
import { SettingsGroup, useFadingScrollbars, useExitTransition } from "./Interaction";

function HelpFlow({caption,steps,icons}:{caption:string;steps:{title:string;detail:string}[];icons:LucideIcon[]}) {
  return <figure className={styles.figure}><figcaption>{caption} · 操作示意</figcaption><ol className={styles.flow}>{steps.map(({title,detail},index)=>{const Icon=icons[index];return <li key={title}><Icon size={24} aria-hidden="true"/><strong>{title}</strong><span>{detail}</span>{index<steps.length-1&&<ArrowRight className={styles.arrow} size={18} aria-hidden="true"/>}</li>})}</ol></figure>;
}

export const helpContentUrl = new URL('./helpContent.json', import.meta.url).href;
function HelpItems({items}:{items:string[][]}) {return items.map(([title,body])=><li key={title}><strong>{title}</strong><p>{body}</p></li>);}
function HelpFigure({figure,calculator=false}:{figure:{caption:string;columns:string[][];linked?:string[];note:string};calculator?:boolean}) {
  return <figure className={styles.figure}><figcaption>{figure.caption}</figcaption><div className={styles.costs}>{figure.columns.map(([title,detail])=><div key={title}>{calculator&&<Calculator size={22} aria-hidden="true"/>}<strong>{title}</strong><span>{detail}</span></div>)}</div>{figure.linked&&<div className={styles.linked}><MousePointer2 size={18} aria-hidden="true"/><span>{figure.linked[0]}</span><ArrowRight size={16} aria-hidden="true"/><span>{figure.linked[1]}</span></div>}<p>{figure.note}</p></figure>;
}
const helpIcons={procurement:Boxes,research:FlaskConical,sales:BadgeDollarSign};
type HelpPage = "home" | "procurement" | "research" | "sales";

export function createHelpDialog(content: typeof import("./helpContent.json")) {
const helpPages=content.pages;
return function HelpDialog({ onClose }: { onClose: () => void }) {
  const { closing, close } = useExitTransition(onClose);
  const dialog = useRef<HTMLDialogElement>(null);
  const [page, setPage] = useState<HelpPage>("home");
  const scroll = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const transition = useRef<Animation | null>(null);
  const navigating = useRef(false);
  const direction = useRef(1);
  const heading = useRef<HTMLHeadingElement>(null);
  const positions = useRef<Partial<Record<HelpPage, number>>>({});
  const returnTarget = useRef<HelpPage | null>(null);
  const navigate = async (next: HelpPage, back = false) => {
    if (navigating.current || !body.current) return;
    navigating.current = true;
    direction.current = back ? -1 : 1;
    positions.current[page] = scroll.current?.scrollTop ?? 0;
    returnTarget.current = back ? page : null;
    transition.current?.cancel();
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    transition.current = body.current.animate([
      { opacity: 1, transform: "translateX(0)" },
      { opacity: 0, transform: `translateX(${reduced ? 0 : -8 * direction.current}px)` },
    ], { duration: reduced ? 60 : 100, easing: "ease-in", fill: "forwards" });
    try { await transition.current.finished; } catch { navigating.current = false; return; }
    setPage(next);
  };
  useLayoutEffect(() => {
    if (!scroll.current) return;
    scroll.current.scrollTop = positions.current[page] ?? 0;
    if (returnTarget.current) {
      scroll.current.querySelector<HTMLButtonElement>(`[data-help-page="${returnTarget.current}"]`)?.focus({ preventScroll: true });
    } else if (page !== "home") heading.current?.focus({ preventScroll: true });
    if (navigating.current && body.current) {
      transition.current?.cancel();
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      transition.current = body.current.animate([
        { opacity: 0, transform: `translateX(${reduced ? 0 : 16 * direction.current}px)` },
        { opacity: 1, transform: "translateX(0)" },
      ], { duration: reduced ? 80 : 220, easing: "cubic-bezier(.2,.8,.2,1)" });
      navigating.current = false;
    }
  }, [page]);
  useEffect(() => () => transition.current?.cancel(), []);
  const previousFocus = useRef(document.activeElement as HTMLElement | null);
  useFadingScrollbars(dialog);
  useEffect(() => {
    const trigger = previousFocus.current;
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); if (trigger?.isConnected) trigger.focus({ preventScroll: true }); };
  }, []);
  return <dialog inert={closing} ref={dialog} className={`settings-dialog personal-profile help-dialog ${styles.dialog}`} data-closing={closing || undefined} aria-labelledby="help-title" onCancel={event => { event.preventDefault(); event.stopPropagation(); close(); }} onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }} onMouseDown={event => {
    if (event.target !== event.currentTarget) return;
      event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
  }}>
    <header><h1 id="help-title">使用说明</h1><button type="button" className="icon-button" aria-label="关闭使用说明" autoFocus onClick={close}><X size={18} /></button></header>
    <div ref={body} className="personal-profile__body">
      {page === "home" ? <p className="help-intro">按主题查找操作指引。实际入口和操作以你的账号权限为准。</p> : <nav className={styles.navigation} aria-label="说明位置"><button type="button" className="secondary-button" onClick={() => navigate("home", true)}><ArrowLeft size={16} aria-hidden="true"/>返回</button><span>工作台 / {helpPages[page].title}</span></nav>}
      <div ref={scroll} className="personal-profile__scroll help-content" role="region" aria-label="使用说明内容" tabIndex={0}>
        <div hidden={page !== "home"} className={styles.page}>
          <SettingsGroup id="help-start" icon={<Compass size={16}/>} title="开始使用" description={helpPages.start.description} summary="">
          <HelpFlow {...content.flows.start} icons={[Compass,Search,MousePointer2]}/>
          <ol><HelpItems items={content.items.start}/></ol>
          </SettingsGroup>
          <SettingsGroup id="help-workbenches" icon={<PanelsTopLeft size={16}/>} title="工作台" description={helpPages.workbenches.description} summary="">
            <div className={styles.directory}>{(["procurement", "research", "sales"] as const).map(key => {
              const { title, description } = helpPages[key]; const Icon=helpIcons[key];
              return <button type="button" className={styles.entry} data-help-page={key} key={key} onClick={() => navigate(key)}><Icon size={20} aria-hidden="true"/><span><strong>{title}</strong><span>{description}</span></span><ChevronRight size={16} aria-hidden="true"/></button>;
            })}</div>
          </SettingsGroup>
          <SettingsGroup id="help-account" icon={<UserRound size={16}/>} title="我的账号" description={helpPages.account.description} summary="">
          <ul>{content.notes.account.map(note=><li key={note}>{note}</li>)}</ul>
          </SettingsGroup>
          <SettingsGroup id="help-feedback" icon={<MessageCircle size={16}/>} title="意见反馈" description={helpPages.feedback.description} summary="">
          <ul>{content.notes.feedback.map(note=><li key={note}>{note}</li>)}</ul>
          </SettingsGroup>
        </div>
        {page !== "home" && <div key={page} className={styles.page}>
        <h2 ref={heading} tabIndex={-1} className={styles.pageTitle}>{helpPages[page].title}</h2>
        {page === "sales" && <a className={styles.jump} href="#help-calculator">查看测算工具说明<ArrowRight size={15} aria-hidden="true"/></a>}
        <article id={`help-${page}-content`}>
          {page==='research'?<HelpFigure figure={content.figures.research}/>:<HelpFlow {...content.flows[page]} icons={page==='procurement'?[FilePenLine,History,ShieldCheck]:[Search,FilePenLine,ShieldCheck]}/>}
          <ul><HelpItems items={content.items[page]}/></ul>
        </article>
        {page === "sales" && <section id="help-calculator" className={styles.calculator}><h3>测算工具</h3>
          <HelpFigure figure={content.figures.calculator} calculator/>
          <ul><HelpItems items={content.items.calculator}/></ul>
        </section>}
        </div>}
      </div>
    </div>
  </dialog>;
}
}
