// AI成果共享工作台入口：读取数据，按宿主给的视图和页面显示。业务说明见 docs/business/AI成果共享.md。
import {lazy, Suspense, useEffect, useState} from "react";
import {createPortal} from "react-dom";
import {FileUp} from "lucide-react";
import {PageState, WorkbenchLoading} from "../components/WorkbenchLayout";
import type {AiresultsPage, CurrentUser} from "../types";
import {isOpen, loadAir, stageOf, useAir, type Case} from "./airesultsData";

// 每页单独加载：从提报链接进来的人只下载申报表那一页。
const casesChunk = () => import("./airesultsCases");
const manageChunk = () => import("./airesultsManage");
const overviewChunk = () => import("./airesultsOverview");
const submitChunk = () => import("./airesultsSubmit");
const CaseLibrary = lazy(() => casesChunk().then(module => ({default: module.CaseLibrary})));
const CaseDetail = lazy(() => casesChunk().then(module => ({default: module.CaseDetail})));
const ManagePage = lazy(() => manageChunk().then(module => ({default: module.ManagePage})));
const Overview = lazy(() => overviewChunk().then(module => ({default: module.Overview})));
const WorkbenchHome = lazy(() => overviewChunk().then(module => ({default: module.WorkbenchHome})));
const SubmitPage = lazy(() => submitChunk().then(module => ({default: module.SubmitPage})));
// 入口一加载就同时拉数据和首页／概览的代码，不再等数据回来才串行下载页面代码
void loadAir();
if (new URLSearchParams(window.location.search).get("go") === "ai-results-submit") void submitChunk(); else void overviewChunk();
import "./airesults.css";

type Props = {
  accessLevel: number;
  currentUser: CurrentUser;
  view: "preview" | "full";
  page: AiresultsPage;
  onPageChange: (page: AiresultsPage) => void;
  onEnter: () => void;
  /** 从提报链接或二维码进入：直接落在空白申报表。 */
  landing?: boolean;
};

export function AiresultsWorkbench({accessLevel, view, page, onPageChange, onEnter, landing}: Props) {
  const air = useAir();
  const [detail, setDetail] = useState<Case | null>(null);
  const [landed, setLanded] = useState(false);
  // 从概览「全部获奖」「全部分享」进入案例库时带上的期次和筛选
  const [casePeriod, setCasePeriod] = useState<string | null>(null);
  const [caseTier, setCaseTier] = useState("全部");
  useEffect(() => { void loadAir(); }, []);
  // 首页显示后趁空闲预先下载其余页面的代码，点进去时不用再等
  useEffect(() => {
    if (!air.ready) return;
    const timer = window.setTimeout(() => { void casesChunk(); if (accessLevel >= 3) void manageChunk(); else void submitChunk(); }, 1200);
    return () => window.clearTimeout(timer);
  }, [air.ready, accessLevel]);
  // 顶栏返回：申报表打开时等同表单的「取消」，回到「我的提报」列表；否则交给宿主回工作台首页
  useEffect(() => {
    const back = (event: Event) => {
      const cancel = document.querySelector<HTMLButtonElement>("[data-air-back]");
      if (!cancel) return;
      event.preventDefault();
      cancel.click();
    };
    window.addEventListener("workbench-back", back);
    return () => window.removeEventListener("workbench-back", back);
  }, []);
  // 案例库页在征集期间把「提报成果」放进宿主顶栏的操作区
  const [actions, setActions] = useState<Element | null>(null);
  useEffect(() => { setActions(view === "full" ? document.querySelector(".screen-header__actions") : null); }, [view, page]);
  const role = accessLevel >= 3 ? "评审人" : "员工";
  const reviewer = accessLevel >= 3;
  const current = air.state.period;
  const stage = stageOf(current);
  const libraryPeriod = casePeriod ?? air.casePeriods[0]?.id ?? "";
  const go = (next: AiresultsPage) => { setCaseTier("全部"); onPageChange(next); if (view === "preview") onEnter(); };
  const openCases = (tier: string, period?: string) => { setCaseTier(tier); if (period) setCasePeriod(period); onPageChange("cases"); if (view === "preview") onEnter(); };
  // 详情里的成果跟着数据刷新（如点了推荐）
  const opened = detail ? air.cases.find(item => item.id === detail.id) ?? detail : null;

  if (!air.ready) return air.error ? <PageState error onRetry={() => void loadAir()}>AI成果共享读取失败：{air.error}</PageState> : <WorkbenchLoading title="正在加载AI成果共享" />;
  const shown: AiresultsPage = page === "manage" && !reviewer ? "overview" : page;
  return <div className={`air-root${view === "preview" ? " air-root--home" : ""}`}>
    <div className="air-scroll"><Suspense fallback={<WorkbenchLoading title="正在加载" local />}>
      {view === "preview" ? <WorkbenchHome role={role} stage={stage} onGo={go} />
        : shown === "overview" ? <Overview role={role} stage={stage} onGo={go} onOpen={setDetail} onAwards={period => openCases("获奖", period)} onShares={period => openCases("分享", period)} />
        : shown === "cases" ? <CaseLibrary role={role} initialTier={caseTier} period={libraryPeriod} onPeriod={setCasePeriod} onOpen={setDetail} onSubmit={() => go("submit")} openId={opened?.id} />
        : shown === "submit" ? <SubmitPage landing={Boolean(landing) && !landed} onLanded={() => setLanded(true)} onOpenCase={setDetail} onCases={() => openCases("全部")} />
        : <ManagePage />}
    </Suspense></div>
    {actions && shown === "cases" && isOpen(current) && createPortal(<button type="button" className="primary-button" onClick={() => go("submit")}><FileUp size={16} strokeWidth={1.75} />提报成果</button>, actions)}
    {opened && <Suspense fallback={null}><CaseDetail c={opened} role={role} onClose={() => setDetail(null)} /></Suspense>}
  </div>;
}
