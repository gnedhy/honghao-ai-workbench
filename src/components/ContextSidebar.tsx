type KnowledgeCopy = readonly [typeof import('./knowledgeSidebar.json') | null, boolean, () => void];
import {PageState,WorkbenchLoading} from './WorkbenchLayout';
import {
  CheckCircle2,
  Download,
  FileText,
  FolderClosed,
  History,
  ArrowLeft,
  Menu,
  PanelRightClose,
  Rocket,
  ShieldCheck,
  Tags,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {useFadingScrollbars} from './Interaction';
import {useSheetMode} from './sheet';
import { taskTitle } from "../taskPresentation";
import type { KnowledgeItem, Section, TaskItem } from "../types";

type ContextSidebarProps = {
  section: Section;
  conversationTitle: string;
  onOpenNavigation?: () => void;
  open: boolean;
  closing: boolean;
  onClose: () => void;
  workContentRef: React.Ref<HTMLDivElement>;
  taskContentRef: React.Ref<HTMLDivElement>;
  knowledgeItem: KnowledgeItem;
  knowledgeCopy?: KnowledgeCopy;
  task: TaskItem | null;
  focusRequest?: number;
};

type Feedback = { section: Section; message: string } | null;

export function ContextSidebar({
  section,
  conversationTitle,
  onOpenNavigation,
  open,
  closing,
  onClose,
  workContentRef, taskContentRef,
  knowledgeItem,
  knowledgeCopy,
  task,
  focusRequest=0,
}: ContextSidebarProps) {
  const [feedback, setFeedback] = useState<Feedback>(null);
  const scrolling=useRef<HTMLElement>(null);useFadingScrollbars(scrolling);
  const closer=useRef<HTMLButtonElement>(null);
  // 手机上任务详情是全屏页：关闭按钮换成左上角返回。
  const back=useSheetMode()&&section==='tasks';
  // 从顶栏按钮打开时把焦点移进面板（focusRequest 递增）；收起后焦点若留在面板里或丢失，就还给顶栏按钮。
  useEffect(()=>{
    if(!focusRequest)return;
    const frame=requestAnimationFrame(()=>closer.current?.focus());
    return()=>cancelAnimationFrame(frame);
  },[focusRequest]);
  useEffect(()=>{
    if(open||closing)return;
    const active=document.activeElement;
    if(!active||active===document.body||scrolling.current?.contains(active))document.querySelector<HTMLElement>('.app-main .context-toggle')?.focus();
  },[open,closing]);

  const panelTitle = section === "chat" ? "会话详情" : section === "knowledge" ? "文档工具" : "任务详情";
  const panelSubtitle = section === "chat" ? conversationTitle : section === "knowledge" ? knowledgeItem.title : task ? taskTitle(task) : "未选择任务";
  const showFeedback = (message: string) => setFeedback({ section, message });

  return (
    <>
      {open && <button className={closing ? "context-backdrop is-closing" : "context-backdrop"} type="button" aria-label="关闭右侧工具栏" onClick={onClose} />}
      <aside ref={scrolling} className={`context-sidebar${section==='tasks' ? " task-context" : ""}${open ? " is-open" : ""}${closing ? " is-closing" : ""}`} aria-label={panelTitle} aria-hidden={!open} inert={!open||closing}>
        <header className="context-sidebar__header">
          {back&&<button ref={closer} className="icon-button" type="button" onClick={onClose} aria-label="返回任务列表"><ArrowLeft size={18}/></button>}
          {section==='chat'&&onOpenNavigation&&<button type="button" className="mobile-nav-trigger icon-button" aria-label="打开会话导航" onClick={onOpenNavigation}><Menu size={16} strokeWidth={1.75}/></button>}
          {section==='chat'
            ? <div><strong>{panelTitle}</strong><span>{panelSubtitle}</span></div>
            : <div><span>{panelTitle}</span><strong title={section==='tasks'&&task?task.title??task.objective:panelSubtitle}>{panelSubtitle}</strong></div>}
          {!back&&<button ref={closer} className="icon-button" type="button" onClick={onClose} aria-label="收起右侧工具栏"><PanelRightClose size={18} /></button>}
        </header>

        <div className="context-sidebar__body fading-scrollbar">
          {section === "chat" && <div ref={workContentRef}/>}
          {section === "knowledge" && knowledgeCopy && (
            <KnowledgeStatusTools state={knowledgeCopy} item={knowledgeItem} onFeedback={showFeedback} />
          )}

          {section === "tasks" && (task
            ? <div ref={taskContentRef}/>
            : <div className="tool-safety-note"><History size={16} /><p>选择一个任务后，这里会显示它的来源与项目快照。</p></div>
          )}

          {feedback?.section === section && <p className="tool-feedback"><CheckCircle2 size={16} />{feedback.message}</p>}
        </div>
      </aside>
    </>
  );
}

function KnowledgeStatusTools({ item, onFeedback, state }: { state: KnowledgeCopy; item: KnowledgeItem; onFeedback: (message: string) => void }) {
  const published = item.scope === "公共知识";
  const [copy, error, retry] = state;
  if (!copy) return error ? <PageState error onRetry={retry}>读取失败，请重试。</PageState> : <WorkbenchLoading local/>;
  const {actions, note} = copy[published ? "公共知识" : "个人知识"];
  const icons = {Download, FileText, History, Rocket};
  return <>
    <ToolSection title={published ? "公共知识操作" : "个人知识操作"}>
      {actions.map(({icon,title,subtitle,feedback}) => {
        const Icon = icons[icon as keyof typeof icons];
        return <button className="tool-action" type="button" key={title} onClick={() => onFeedback(feedback)}>
          <Icon size={16}/><span><strong>{title}</strong><small>{subtitle}</small></span>
        </button>;
      })}
    </ToolSection>
    <ToolSection title={published ? "发布属性" : "文档属性"}>
      <PropertyRow icon={FileText} label="空间" value={published ? "公共知识库" : "个人知识库"}/>
      {item.project && <PropertyRow icon={FolderClosed} label="关联项目" value={item.project}/>}
      <PropertyRow icon={CheckCircle2} label="状态" value={published ? "已发布 · 只读" : "本人可编辑"}/>
      <PropertyRow icon={History} label="最后更新" value={item.updated}/>
      {published ? <PropertyRow icon={ShieldCheck} label="来源" value="已审查 · 可追溯"/> : <PropertyRow icon={Tags} label="标签" value={item.tags.join("、")}/>}
    </ToolSection>
    <div className="tool-safety-note"><ShieldCheck size={16}/><p>{note}</p></div>
  </>;
}

function ToolSection({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="tool-section"><h2>{title}</h2><div>{children}</div></section>;
}

export function PropertyRow({ icon: Icon, label, value, multiline, children, className }: { icon: typeof FileText; label: string; value?: string; multiline?: boolean; children?: React.ReactNode; className?: string }) {
  return <div className={className ? `tool-property ${className}` : "tool-property"}><Icon size={16}/><div><small>{label}</small>{value !== undefined && <strong className={multiline ? "tool-property__multiline" : undefined}>{value}</strong>}{children}</div></div>;
}
