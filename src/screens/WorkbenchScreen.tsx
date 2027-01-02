import { useEffect, useState } from "react";
import { Blank } from "../components/Blank";
import { NotRead } from "../components/Blank";
import { onDemand } from "../components/onDemand";
import { NewsDot } from "../components/NewsBadge";
import { newsText, type PageNews } from "../components/newsText";
import { PageTabs, TodoTitle, type TodoSwitch } from "../components/PageTabs";
import { TopBar, type ScreenChromeProps } from "../components/TopBar";
import {ChevronLeft,LayoutGrid,Search} from "../icons";
import type { AppFindSource } from "./AppGrid";
import type { CurrentUser, WorkbenchId, WorkbenchPageChange, WorkbenchPages, WorkbenchStatus } from "../types";
import { visibleWorkbenchPages, workbenches, workbenchLabels } from "../workbenchRegistry";
import { WorkbenchModuleSlot } from "../workbenches/WorkbenchModuleSlot";
import { leaveApp } from "./appFlight";
import "./appHome.css";

const AppGrid = onDemand(() => import("./AppGrid").then(module => module.default, () => AppsMissing as unknown as typeof import("./AppGrid")["default"]));
function AppsMissing() { return <NotRead title="应用没有打开" onRetry={() => window.location.reload()}/>; }

type WorkbenchScreenProps = ScreenChromeProps & {
  currentUser: CurrentUser;
  statuses: WorkbenchStatus[];
  dataState: "loading" | "ready" | "error";
  selectedId: WorkbenchId;
  onSelectedIdChange: (id: WorkbenchId) => void;
  openedWorkbenchId: WorkbenchId | null;
  onOpenedWorkbenchIdChange: (id: WorkbenchId | null) => void;
  workbenchPages: WorkbenchPages;
  onWorkbenchPageChange: WorkbenchPageChange;
  airesultsLanding?: boolean;
  onEnterWorkbench: (id: WorkbenchId | null) => void;
  /** 栏目上的新消息数。 */
  pageNews: PageNews;
  todoSwitch?: TodoSwitch;
  /** 应用页底部的搜索还能搜会话和资料 */
  find: AppFindSource;
};

/** 应用页：没打开时是一格格的应用卡片，打开后是那个应用自己的页面。 */
export function WorkbenchScreen({ currentUser, statuses, dataState, selectedId, onSelectedIdChange, openedWorkbenchId, onOpenedWorkbenchIdChange, workbenchPages, onWorkbenchPageChange, airesultsLanding, onEnterWorkbench, pageNews, todoSwitch, find, ...chrome }: WorkbenchScreenProps) {
  const [actionSlot, setActionSlot] = useState<HTMLSpanElement | null>(null);
  const [editing, setEditing] = useState(false);
  const modes = new Map(statuses.map(status => [status.id, status.mode]));
  const visible = dataState === "ready" ? workbenches.filter(item => ["prototype", "active"].includes(modes.get(item.id) ?? "off")) : [];
  const selected = visible.find(item => item.id === selectedId) ?? visible[0] ?? null;
  useEffect(() => { if (selected && selected.id !== selectedId) onSelectedIdChange(selected.id); }, [onSelectedIdChange, selected, selectedId]);

  const opened = selected && openedWorkbenchId === selected.id && modes.get(selected.id) === "active" ? selected : null;
  const edit = editing && !opened;
  // 团队工作在「待办」里，不在这里再放一张
  const apps = visible.filter(item => item.id !== "workmanagement").map(item => ({ item, mode: modes.get(item.id)! }));
  const back = () => {
    leaveApp(opened!.id);
    // 工作台内还有下一级（如申报表）时由它先处理返回
    if (window.dispatchEvent(new Event("workbench-back", { cancelable: true }))) onOpenedWorkbenchIdChange(null);
  };
  return (
    <main className="app-main">
      <TopBar {...chrome} title={opened ? workbenchLabels[opened.id] : "应用"}
        leading={opened && opened.id !== "workmanagement" && <button className="icon-button page-home page-home--app" type="button" aria-label="返回应用" data-tooltip="返回应用" onClick={back}><ChevronLeft size={22} /></button>}
        titleSwitch={opened?.id === "workmanagement" && todoSwitch ? <TodoTitle {...todoSwitch}/> : undefined}
        tabs={opened && <PageTabs label={workbenchLabels[opened.id]} value={workbenchPages[opened.id] as string} onChange={page => onWorkbenchPageChange(opened.id, page as never)}
          items={visibleWorkbenchPages(opened.id, currentUser).map(page => ({ id: page.id, label: page.label, badge: <NewsDot count={pageNews[opened.id]?.[page.id]}/>, hint: newsText(pageNews[opened.id]?.[page.id]) }))}/>}
        action={opened ? <span ref={setActionSlot} className="workbench-actions" /> : edit ? <button type="button" className="app-home__done" onClick={() => setEditing(false)}>完成</button> : undefined} />
      {opened ? <section className="workspace-layout workspace-layout--workbench is-module-open">
        <WorkbenchModuleSlot workbenchId={opened.id} title={opened.title} currentUser={currentUser} workbenchPages={workbenchPages} onWorkbenchPageChange={onWorkbenchPageChange} airesultsLanding={airesultsLanding} actionSlot={actionSlot} />
      </section>
        : dataState === "loading" ? <div className="app-home__note" role="status" aria-label="正在读取应用"><i className="app-home__wait" /></div>
        : dataState === "error" ? <div className="app-home__note" role="alert"><Blank icon={<Search size={24} />} title="应用没有读出来" action={<button type="button" onClick={() => window.location.reload()}>再试</button>}>网络可能断了一下</Blank></div>
        : !apps.length ? <div className="app-home__note"><Blank whole icon={<LayoutGrid size={24} />} title="还没有能用的应用">需要用的话，请找管理员开通</Blank></div>
        : <AppGrid user={currentUser} find={find} apps={apps} edit={edit} onEdit={setEditing} onOpen={onEnterWorkbench} onGo={to => {
          // 申报表和揭晓由那一页打开后自己接着做
          if (to === "new" || to === "reveal") sessionStorage.setItem(`airesults:${to}`, "1");
          onWorkbenchPageChange("airesults", to === "new" ? "submit" : to === "reveal" ? "overview" : to);
          onEnterWorkbench("airesults");
        }} />}
    </main>
  );
}
