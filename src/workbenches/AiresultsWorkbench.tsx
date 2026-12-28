// AI成果共享工作台入口：读取数据，按宿主给的视图和页面显示。业务说明见 docs/business/AI成果共享.md。
import {lazy, Suspense, useEffect, useMemo, useState} from "react";
import {createPortal} from "react-dom";
import {FileUp} from "lucide-react";
import {PageState, WorkbenchLoading} from "../components/WorkbenchLayout";
import type {AiresultsPage, CurrentUser} from "../types";
import {getAir, isOpen, loadAir, stageOf, useAir, type Case} from "./airesultsData";

// 每页单独加载：从提报链接进来的人只下载申报表那一页。
// 已下载的页面模块记在这里：页面代码和数据都到齐后直接渲染，不经过 Suspense 挂起。
// 挂起后再显示内容，React 会把提交节流到占位出现 300ms 之后，首屏因此白等。
const loaded: {cases?: typeof import("./airesultsCases"); manage?: typeof import("./airesultsManage"); overview?: typeof import("./airesultsOverview"); review?: typeof import("./airesultsReview"); submit?: typeof import("./airesultsSubmit")} = {};
const casesChunk = () => import("./airesultsCases").then(module => (loaded.cases = module));
const manageChunk = () => import("./airesultsManage").then(module => (loaded.manage = module));
const overviewChunk = () => import("./airesultsOverview").then(module => (loaded.overview = module));
const reviewChunk = () => import("./airesultsReview").then(module => (loaded.review = module));
const submitChunk = () => import("./airesultsSubmit").then(module => (loaded.submit = module));
const chunks = {cases: casesChunk, manage: manageChunk, overview: overviewChunk, review: reviewChunk, submit: submitChunk};
const CaseLibrary = lazy(() => casesChunk().then(module => ({default: module.CaseLibrary})));
const CaseDetail = lazy(() => casesChunk().then(module => ({default: module.CaseDetail})));
const ManagePage = lazy(() => manageChunk().then(module => ({default: module.ManagePage})));
const ReviewPage = lazy(() => reviewChunk().then(module => ({default: module.ReviewPage})));
const AwardReveal = lazy(() => import("./airesultsReveal").then(module => ({default: module.AwardReveal})));
const storyEditor = () => import("./airesultsStory").then(module => module.CaseStoryEditor);
const Overview = lazy(() => overviewChunk().then(module => ({default: module.Overview})));
const WorkbenchHome = lazy(() => overviewChunk().then(module => ({default: module.WorkbenchHome})));
const SubmitPage = lazy(() => submitChunk().then(module => ({default: module.SubmitPage})));
// 入口一加载就同时拉数据和首页／概览的代码，不再等数据回来才串行下载页面代码
let fresh = true; // 入口刚读过的数据，第一次显示时直接用
void loadAir();
const go = new URLSearchParams(window.location.search).get("go");
void (go === "ai-results-submit" ? submitChunk() : go === "ai-results-cases" ? casesChunk() : go === "ai-results-review" ? reviewChunk() : overviewChunk());
import "./airesults.css";
import "./workbenchNav.css";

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

/** 每人每期自动揭晓一次，记在这台设备上；存不了就当作看过，免得每次进来都弹。 */
const seenKey = (user: string, period: string) => `airesults:awards-seen:${user}:${period}`;
const seen = (key: string) => { try { return Boolean(localStorage.getItem(key)); } catch { return true; } };
const markSeen = (key: string) => { try { localStorage.setItem(key, "1"); } catch { /* 存不了时 seen 也返回看过 */ } };

export function AiresultsWorkbench({accessLevel, currentUser, view, page, onPageChange, onEnter, landing}: Props) {
  const air = useAir();
  // 当前页面的代码和数据同时下载；代码到齐前保持加载状态，到齐后直接渲染
  const need: keyof typeof chunks = view === "preview" ? "overview" : (page === "manage" || page === "review") && accessLevel < 3 ? "overview" : page;
  const [, setArrived] = useState(0);
  // 下载失败时不再等，交回懒加载，由它按原来的方式报错和重试
  const [chunkFailed, setChunkFailed] = useState(false);
  useEffect(() => { if (!loaded[need]) chunks[need]().then(() => setArrived(n => n + 1), () => setChunkFailed(true)); }, [need]);
  const [detail, setDetail] = useState<Case | null>(null);
  const [landed, setLanded] = useState(false);
  // 从概览「全部获奖」「全部分享」进入案例库时带上的期次和筛选
  const [casePeriod, setCasePeriod] = useState<string | null>(null);
  const [caseTier, setCaseTier] = useState("全部");
  useEffect(() => { if (!fresh || getAir().error) void loadAir(); fresh = false; }, []);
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
  // 本期公布后，第一次打开概览先看获奖名单
  const [revealing, setRevealing] = useState(false);
  const awards = useMemo(() => current?.stage === "published" ? air.cases.filter(item => item.period === current.id && item.tier).sort((a, b) => a.awardOrder - b.awardOrder) : [], [air.cases, current]);
  const mine = useMemo(() => new Set([...air.mine.current, ...air.mine.past.flatMap(group => group.items)].map(item => item.id)), [air.mine]);
  const shown: AiresultsPage = (page === "manage" || page === "review") && !reviewer ? "overview" : page;
  const showing = view === "full" && shown === "overview" && awards.length > 0;
  useEffect(() => {
    if (!showing || !current) return;
    const key = seenKey(currentUser.id, current.id);
    if (!seen(key)) { markSeen(key); setRevealing(true); }
  }, [showing, current, currentUser.id]);
  const go = (next: AiresultsPage) => { setCaseTier("全部"); onPageChange(next); if (view === "preview") onEnter(); };
  const openCases = (tier: string, period?: string) => { setCaseTier(tier); if (period) setCasePeriod(period); onPageChange("cases"); if (view === "preview") onEnter(); };
  // 详情里的成果跟着数据刷新（如点了推荐）
  const opened = detail ? air.cases.find(item => item.id === detail.id) ?? detail : null;

  if (!air.ready || (!loaded[need] && !chunkFailed)) return air.error ? <PageState error onRetry={() => void loadAir()}>AI成果共享读取失败：{air.error}</PageState> : <WorkbenchLoading title="正在加载AI成果共享" />;
  // 已下载的页面直接用模块里的组件；切到还没下载完的页面时才走懒加载
  const Page = {
    Home: loaded.overview?.WorkbenchHome ?? WorkbenchHome, Overview: loaded.overview?.Overview ?? Overview,
    Cases: loaded.cases?.CaseLibrary ?? CaseLibrary, Detail: loaded.cases?.CaseDetail ?? CaseDetail,
    Submit: loaded.submit?.SubmitPage ?? SubmitPage, Manage: loaded.manage?.ManagePage ?? ManagePage, Review: loaded.review?.ReviewPage ?? ReviewPage,
  };
  return <div className={`air-root${view === "preview" ? " air-root--home" : ""}`}>
    <div className="air-scroll"><Suspense fallback={<WorkbenchLoading title="正在加载" local />}>
      {view === "preview" ? <Page.Home role={role} stage={stage} onGo={go} />
        : shown === "overview" ? <Page.Overview role={role} stage={stage} covered={revealing} onReveal={() => setRevealing(true)} onGo={go} onOpen={setDetail} onAwards={period => openCases("获奖", period)} onShares={period => openCases("分享", period)} />
        : shown === "cases" ? <Page.Cases role={role} initialTier={caseTier} period={libraryPeriod} onPeriod={setCasePeriod} onOpen={setDetail} onSubmit={() => go("submit")} openId={opened?.id} />
        : shown === "submit" ? <Page.Submit landing={Boolean(landing) && !landed} onLanded={() => setLanded(true)} onOpenCase={setDetail} onCases={() => openCases("全部")} />
        : shown === "review" ? <Page.Review />
        : <Page.Manage onOpenCase={setDetail} />}
    </Suspense></div>
    {actions && shown === "cases" && isOpen(current) && createPortal(<button type="button" className="primary-button" onClick={() => go("submit")}><FileUp size={16} strokeWidth={1.75} />提报成果</button>, actions)}
    {revealing && showing && current && <Suspense fallback={null}><AwardReveal period={current} items={awards} mine={mine} onClose={() => setRevealing(false)} /></Suspense>}
    {opened && <Suspense fallback={null}><Page.Detail c={opened} role={role} onClose={() => setDetail(null)} loadEditor={storyEditor} /></Suspense>}
  </div>;
}
