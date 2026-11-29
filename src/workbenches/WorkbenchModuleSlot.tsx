import { WorkbenchLoading } from "../components/WorkbenchLayout";
import { Component, lazy, Suspense, type ErrorInfo, type ReactNode } from "react";
import { ShieldCheck } from "lucide-react";
import type { CurrentUser, ResearchPage, SalesPage, ProcurementPage, WorkbenchId } from "../types";

const MeetingsWorkbench = lazy(() => import("./MeetingsWorkbench"));

const SalesWorkbench = lazy(() => import("./SalesWorkbench").then(module => ({ default: module.SalesWorkbench })));

const ProcurementWorkbench = lazy(() => import("./ProcurementWorkbench").then((module) => ({ default: module.ProcurementWorkbench })));

const ResearchWorkbench = lazy(() => import("./ResearchWorkbench").then(module => ({ default: module.ResearchWorkbench })));

type Props = {
  workbenchId: WorkbenchId;
  title: string;
  currentUser: CurrentUser;
  view: "preview" | "full";
  meetingsPage: import("../types").MeetingsPage;
  onMeetingsPageChange: (page: import("../types").MeetingsPage) => void;
  salesPage: SalesPage;
  onSalesPageChange: (page: SalesPage) => void;
  researchPage: ResearchPage;
  onResearchPageChange: (page: ResearchPage) => void;
  procurementPage: ProcurementPage;
  onProcurementPageChange: (page: ProcurementPage) => void;
  onEnter: () => void;
};

export function WorkbenchModuleSlot(props: Props) {
  const accessLevel = props.currentUser.is_system_admin ? 4 : props.currentUser.scope_levels[props.workbenchId] ?? 0;
  return (
    <ModuleBoundary key={`${props.currentUser.id}:${props.workbenchId}`} title={props.title}>
      {props.workbenchId === "meetings"
        ? <Suspense fallback={<WorkbenchLoading title="正在读取会议记录" />}><MeetingsWorkbench user={props.currentUser} page={props.meetingsPage} changePage={props.onMeetingsPageChange} preview={props.view==="preview"} onEnter={props.onEnter}/></Suspense>
        : props.workbenchId === "procurement"
        ? <Suspense fallback={<WorkbenchLoading title={`正在加载${props.title}`} />}><ProcurementWorkbench userId={props.currentUser.id} accessLevel={accessLevel} view={props.view} page={props.procurementPage} onPageChange={props.onProcurementPageChange} onEnter={props.onEnter} /></Suspense>
        : props.workbenchId === "research" ? <Suspense fallback={<WorkbenchLoading title={`正在加载${props.title}`} />}><ResearchWorkbench accessLevel={accessLevel} userId={props.currentUser.id} view={props.view} page={props.researchPage} onPageChange={props.onResearchPageChange} onEnter={props.onEnter} /></Suspense> : props.workbenchId === "sales" ? <Suspense fallback={<WorkbenchLoading title="正在加载销售工作台" />}><SalesWorkbench accessLevel={accessLevel} currentUser={props.currentUser} page={props.salesPage} onPageChange={props.onSalesPageChange} view={props.view} onEnter={props.onEnter}/></Suspense> : <Pending title={props.title} />}
    </ModuleBoundary>
  );
}

function Pending({ title }: { title: string }) {
  return (
    <article className="workbench-detail workspace-detail-empty">
      <ShieldCheck size={24} />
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
    return <article className="workbench-detail workspace-detail-empty" role="alert"><ShieldCheck size={24}/><strong>{this.props.title}加载失败</strong><p>请重新加载页面后重试。</p><button className="secondary-button" onClick={() => window.location.reload()}>重新加载页面</button></article>;
  }
}
