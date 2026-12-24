import { WorkbenchLoading } from "../components/WorkbenchLayout";
import { Component, lazy, Suspense, type ErrorInfo, type ReactNode } from "react";
import { ShieldCheck } from "lucide-react";
import type { CurrentUser, AiresultsPage, WorkbenchId } from "../types";

const AiresultsWorkbench = lazy(() => import("./AiresultsWorkbench").then(module => ({ default: module.AiresultsWorkbench })));
const WorkManagementWorkbench = lazy(() => import("./WorkManagementWorkbench").then(module => ({ default: module.WorkManagementWorkbench })));

type Props = {
  workbenchId: WorkbenchId;
  title: string;
  currentUser: CurrentUser;
  view: "preview" | "full";
  airesultsPage: AiresultsPage;
  onAiresultsPageChange: (page: AiresultsPage) => void;
  airesultsLanding?: boolean;
  onEnter: () => void;
};

export function WorkbenchModuleSlot(props: Props) {
  const accessLevel = props.currentUser.is_system_admin ? 4 : (props.currentUser.scope_levels as Partial<Record<string, number>>)[props.workbenchId] ?? 0;
  return (
    <ModuleBoundary key={`${props.currentUser.id}:${props.workbenchId}`} title={props.title}>
      {props.workbenchId === "airesults" ? <Suspense fallback={<WorkbenchLoading title="正在加载AI成果共享" />}><AiresultsWorkbench accessLevel={accessLevel} currentUser={props.currentUser} page={props.airesultsPage} onPageChange={props.onAiresultsPageChange} view={props.view} onEnter={props.onEnter} landing={props.airesultsLanding}/></Suspense>
        : props.workbenchId === "workmanagement" ? <Suspense fallback={<WorkbenchLoading title="正在加载工作管理" />}><WorkManagementWorkbench embedded currentName={props.currentUser.display_name} currentUser={props.currentUser} /></Suspense>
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
