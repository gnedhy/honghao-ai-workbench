type KnowledgeCopy = readonly [typeof import('./knowledgeSidebar.json') | null, boolean, () => void];
import {PageState,WorkbenchLoading} from './WorkbenchLayout';
import {
  CheckCircle2,
  Download,
  FileText,
  FolderClosed,
  History,
  PanelRightClose,
  Rocket,
  ShieldCheck,
  Tags,
} from "lucide-react";
import { useRef, useState } from "react";
import {useFadingScrollbars} from './Interaction';
import {ConversationStatus} from '../chat/ConversationStatus';
import { taskStatusLabel, taskTitle } from "../taskPresentation";
import type { KnowledgeItem, Section, TaskItem } from "../types";

type ContextSidebarProps = {
  statusConversation?: string|null;
  statusOwner?: string;
  statusRevision?: string;
  section: Section;
  conversationTitle: string;
  conversationMode: "聊天" | "工作";
  conversationView: "new" | "existing";
  projectTitle: string | null;
  taskProjectTitle: string | null;
  open: boolean;
  closing: boolean;
  onClose: () => void;
  taskContentRef: React.Ref<HTMLDivElement>;
  knowledgeItem: KnowledgeItem;
  knowledgeCopy?: KnowledgeCopy;
  task: TaskItem | null;
  conversationTask: TaskItem | null;
};

type Feedback = { section: Section; message: string } | null;

export function ContextSidebar({
  statusConversation, statusOwner, statusRevision,
  section,
  conversationTitle,
  conversationMode,
  conversationView,
  projectTitle,
  taskProjectTitle,
  open,
  closing,
  onClose,
  taskContentRef,
  knowledgeItem,
  knowledgeCopy,
  task,
  conversationTask,
}: ContextSidebarProps) {
  const [feedback, setFeedback] = useState<Feedback>(null);
  const scrolling=useRef<HTMLElement>(null);useFadingScrollbars(scrolling);

  const panelTitle = section === "chat" ? "会话状态" : section === "knowledge" ? "文档工具" : "任务详情";
  const panelSubtitle = section === "chat" ? conversationTitle : section === "knowledge" ? knowledgeItem.title : task ? taskTitle(task) : "未选择任务";
  const showFeedback = (message: string) => setFeedback({ section, message });

  return (
    <>
      {open && <button className={closing ? "context-backdrop is-closing" : "context-backdrop"} type="button" aria-label="关闭右侧工具栏" onClick={onClose} />}
      <aside ref={scrolling} className={`context-sidebar${section==='tasks' ? " task-context" : ""}${open ? " is-open" : ""}${closing ? " is-closing" : ""}`} aria-label={panelTitle} aria-hidden={!open} inert={!open||closing}>
        <header className="context-sidebar__header">
          <div><span>{panelTitle}</span><strong title={section==='tasks'&&task?task.title??task.objective:panelSubtitle}>{panelSubtitle}</strong></div>
          <button className="icon-button" type="button" onClick={onClose} aria-label="收起右侧工具栏"><PanelRightClose size={18} /></button>
        </header>

        <div className="context-sidebar__body fading-scrollbar">
          {section === "chat" && <>
            <ToolSection title="当前会话">
              {(conversationMode === "工作" || projectTitle) && <PropertyRow icon={FolderClosed} label="会话项目" value={projectTitle??"未关联项目"}/>}
              <PropertyRow icon={FileText} label="提交模式" value={conversationMode}/>
              {open && !closing && statusConversation && <ConversationStatus key={statusOwner+':'+statusConversation} conversation={statusConversation} revision={statusRevision}/>}
            </ToolSection>
            {conversationMode === "工作" && conversationTask&&<ToolSection title="当前任务">
              <PropertyRow icon={FileText} label="目标" value={conversationTask.objective}/>
              <PropertyRow icon={CheckCircle2} label="状态" value={taskStatusLabel(conversationTask.status)}/>
              <PropertyRow icon={FolderClosed} label="任务归属" value={taskProjectTitle??"未关联项目"}/>
              <PropertyRow icon={History} label="最近运行" value={conversationTask.latest_run?"已有运行记录":"尚未运行"}/>
            </ToolSection>}
          </>}

          {section === "knowledge" && knowledgeCopy && (
            <KnowledgeStatusTools state={knowledgeCopy} item={knowledgeItem} onFeedback={showFeedback} />
          )}

          {section === "tasks" && (task
            ? <div ref={taskContentRef}/>
            : <div className="tool-safety-note"><History size={16} /><p>选择一个任务后，这里会显示它的来源与项目快照。</p></div>
          )}

          {feedback?.section === section && <p className="tool-feedback"><CheckCircle2 size={15} />{feedback.message}</p>}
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

function PropertyRow({ icon: Icon, label, value }: { icon: typeof FileText; label: string; value: string }) {
  return <div className="tool-property"><Icon size={16}/><span><small>{label}</small><strong>{value}</strong></span></div>;
}
