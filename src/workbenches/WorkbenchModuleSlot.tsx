import { WorkbenchLoading } from "../components/WorkbenchLayout";
import { onDemand } from "../components/onDemand";
import { entryWorkbench } from "../entry";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { Blank } from "../components/Blank";
import {Search} from "../icons";
import type { CurrentUser, WorkbenchId, WorkbenchPageChange, WorkbenchPages } from "../types";

const AiresultsWorkbench = onDemand(() => import("./AiresultsWorkbench").then(module => module.AiresultsWorkbench), <div className="air-root"><div className="air-scroll"><div className="aw"><WorkbenchLoading title="正在加载AI成果共享" /></div></div></div>);
const WorkManagementWorkbench = onDemand(() => import("./WorkManagementWorkbench").then(module => module.WorkManagementWorkbench), <div className="wm"><WorkbenchLoading title="正在加载团队工作" /></div>);
// 从通知卡片或链接进来时，先把要去的工作台下载好
if (entryWorkbench === "airesults") void AiresultsWorkbench.preload(); else if (entryWorkbench === "workmanagement") void WorkManagementWorkbench.preload();

type Props = {
  workbenchId: WorkbenchId;
  title: string;
  currentUser: CurrentUser;
  workbenchPages: WorkbenchPages;
  onWorkbenchPageChange: WorkbenchPageChange;
  airesultsLanding?: boolean;
  /** 顶栏右侧的主按钮位置，由打开的工作台放入自己的按钮。 */
  actionSlot?: HTMLElement | null;
};

export function WorkbenchModuleSlot(props: Props) {
  const accessLevel = props.currentUser.is_system_admin ? 4 : (props.currentUser.scope_levels as Partial<Record<string, number>>)[props.workbenchId] ?? 0;
  return (
    <ModuleBoundary key={`${props.currentUser.id}:${props.workbenchId}`} title={props.title}>
      {props.workbenchId === "airesults" ? <AiresultsWorkbench accessLevel={accessLevel} currentUser={props.currentUser} page={props.workbenchPages.airesults} onPageChange={page => props.onWorkbenchPageChange("airesults", page)} landing={props.airesultsLanding} actionSlot={props.actionSlot}/>
        : props.workbenchId === "workmanagement" ? <WorkManagementWorkbench page={props.workbenchPages.workmanagement} onPageChange={page => props.onWorkbenchPageChange("workmanagement", page)} actionSlot={props.actionSlot} currentName={props.currentUser.display_name} currentUser={props.currentUser} /> : null}
    </ModuleBoundary>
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
    return <div role="alert"><Blank icon={<Search size={24}/>} title={`${this.props.title}没有打开`} action={<button type="button" onClick={() => window.location.reload()}>重新打开</button>}>刷新页面再试一次</Blank></div>;
  }
}
