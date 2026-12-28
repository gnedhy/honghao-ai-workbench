import { WorkbenchLoading } from "../components/WorkbenchLayout";
import { onDemand } from "../components/onDemand";
import { entryWorkbench } from "../entry";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { ShieldCheck } from "lucide-react";
import type { CurrentUser, WorkbenchId, WorkbenchPageChange, WorkbenchPages } from "../types";

const AiresultsWorkbench = onDemand(() => import("./AiresultsWorkbench").then(module => module.AiresultsWorkbench), <WorkbenchLoading title="正在加载AI成果共享" />);
const WorkManagementWorkbench = onDemand(() => import("./WorkManagementWorkbench").then(module => module.WorkManagementWorkbench), <WorkbenchLoading title="正在加载团队工作" />);
// 从通知卡片或链接进来时，先把要去的工作台下载好
if (entryWorkbench === "airesults") void AiresultsWorkbench.preload(); else if (entryWorkbench === "workmanagement") void WorkManagementWorkbench.preload();

type Props = {
  workbenchId: WorkbenchId;
  title: string;
  currentUser: CurrentUser;
  view: "preview" | "full";
  workbenchPages: WorkbenchPages;
  onWorkbenchPageChange: WorkbenchPageChange;
  airesultsLanding?: boolean;
  /** 顶栏右侧的主按钮位置，由打开的工作台放入自己的按钮。 */
  actionSlot?: HTMLElement | null;
  onEnter: () => void;
};

export function WorkbenchModuleSlot(props: Props) {
  const accessLevel = props.currentUser.is_system_admin ? 4 : (props.currentUser.scope_levels as Partial<Record<string, number>>)[props.workbenchId] ?? 0;
  return (
    <ModuleBoundary key={`${props.currentUser.id}:${props.workbenchId}`} title={props.title}>
      {props.workbenchId === "airesults" ? <AiresultsWorkbench accessLevel={accessLevel} currentUser={props.currentUser} page={props.workbenchPages.airesults} onPageChange={page => props.onWorkbenchPageChange("airesults", page)} view={props.view} onEnter={props.onEnter} landing={props.airesultsLanding}/>
        : props.workbenchId === "workmanagement" ? <WorkManagementWorkbench embedded view={props.view} page={props.workbenchPages.workmanagement} onPageChange={page => props.onWorkbenchPageChange("workmanagement", page)} onEnter={props.onEnter} actionSlot={props.actionSlot} currentName={props.currentUser.display_name} currentUser={props.currentUser} />
        : <Pending title={props.title} />}
    </ModuleBoundary>
  );
}

function Pending({ title }: { title: string }) {
  return (
    <article className="workbench-detail workspace-detail-empty">
      <ShieldCheck size={20} />
      <strong>{title}已进入受保护接入状态</strong>
      <p>真实模块尚未注册，当前不会展示示例数据或执行正式写入。</p>
    </article>
  );
}

class ModuleBoundary extends Component<{ title: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Workbench module failed", error, info);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <article className="workbench-detail workspace-detail-empty" role="alert"><ShieldCheck size={20}/><strong>{this.props.title}加载失败</strong><p>请重新加载页面后重试。</p><button className="secondary-button" onClick={() => window.location.reload()}>重新加载页面</button></article>;
  }
}
