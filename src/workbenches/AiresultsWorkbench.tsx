// AI成果共享工作台入口：读取数据，按宿主给的视图和页面显示。业务说明见 docs/business/AI成果共享.md。
import {lazy, Suspense, useEffect, useMemo, useState} from "react";
import {NotRead} from "../components/Blank";
import {WorkbenchLoading} from "../components/WorkbenchLayout";
import type {AiresultsPage, CurrentUser} from "../types";
import {airGet, getAir, isOpen, loadAir, useAir, type AirSubmission, type Case} from "./airesultsData";
import {fail} from "./airesultsKit";
import type {CaseEditor, LibraryView} from "./airesultsLibrary";
import type {Said} from "./airesultsMine";
import {setAwardTalk} from "./airesultsTalk";

// 每页单独加载：从提报链接进来的人只下载申报表那一页。
// 已下载的页面模块记在这里：页面代码和数据都到齐后直接渲染，不经过 Suspense 挂起。
// 挂起后再显示内容，React 会把提交节流到占位出现 300ms 之后，首屏因此白等。
const loaded: {cases?: typeof import("./airesultsLibrary"); manage?: typeof import("./airesultsAdmin"); overview?: typeof import("./airesultsHome"); review?: typeof import("./airesultsDesk"); submit?: typeof import("./airesultsMine")} = {};
const casesChunk = () => import("./airesultsLibrary").then(module => (loaded.cases = module));
const manageChunk = () => import("./airesultsAdmin").then(module => (loaded.manage = module));
const overviewChunk = () => import("./airesultsHome").then(module => (loaded.overview = module));
const reviewChunk = () => import("./airesultsDesk").then(module => (loaded.review = module));
const submitChunk = () => import("./airesultsMine").then(module => (loaded.submit = module));
const chunks = {cases: casesChunk, manage: manageChunk, overview: overviewChunk, review: reviewChunk, submit: submitChunk};
const CaseLibrary = lazy(() => casesChunk().then(module => ({default: module.Library})));
const CaseDetail = lazy(() => casesChunk().then(module => ({default: module.CasePane})));
const ManagePage = lazy(() => manageChunk().then(module => ({default: module.AdminPage})));
const ReviewPage = lazy(() => reviewChunk().then(module => ({default: module.ReviewPage})));
const Show = lazy(() => import("./airesultsShow").then(module => ({default: module.Show})));
const storyEditor = () => import("./airesultsIntro").then((module): CaseEditor => module.CaseIntro);
const Overview = lazy(() => overviewChunk().then(module => ({default: module.Home})));
const ItemPane = lazy(() => import("./airesultsItem").then(module => ({default: module.ItemPane})));
const SubmitPage = lazy(() => submitChunk().then(module => ({default: module.SubmitPage})));
// 入口一加载就同时拉数据和首页／概览的代码，不再等数据回来才串行下载页面代码
let fresh = true; // 入口刚读过的数据，第一次显示时直接用
void loadAir();
const go = new URLSearchParams(window.location.search).get("go");
void (go === "ai-results-submit" ? submitChunk() : go === "ai-results-cases" ? casesChunk() : go === "ai-results-review" ? reviewChunk() : overviewChunk());
import "./workbenchNav.css";

type Props = {
  accessLevel: number;
  currentUser: CurrentUser;
  page: AiresultsPage;
  onPageChange: (page: AiresultsPage) => void;
  /** 从提报链接或二维码进入：直接落在空白申报表。 */
  landing?: boolean;
  /** 页面右上角放图标的地方。 */
  actionSlot?: HTMLElement | null;
};

/** 每人每期自动揭晓一次，记在这台设备上；存不了就当作看过，免得每次进来都弹。 */
const seenKey = (user: string, period: string) => `airesults:awards-seen:${user}:${period}`;
const seen = (key: string) => { try { return Boolean(localStorage.getItem(key)); } catch { return true; } };
const markSeen = (key: string) => { try { localStorage.setItem(key, "1"); } catch { /* 存不了时 seen 也返回看过 */ } };

export function AiresultsWorkbench({accessLevel, currentUser, page, onPageChange, landing, actionSlot}: Props) {
  const air = useAir();
  // 当前页面的代码和数据同时下载；代码到齐前保持加载状态，到齐后直接渲染
  const need: keyof typeof chunks = (page === "manage" || page === "review") && accessLevel < 3 ? "overview" : page;
  const [, setArrived] = useState(0);
  // 下载失败时不再等，交回懒加载，由它按原来的方式报错和重试
  const [chunkFailed, setChunkFailed] = useState(false);
  useEffect(() => { if (!loaded[need]) chunks[need]().then(() => setArrived(n => n + 1), () => setChunkFailed(true)); }, [need]);
  const [detail, setDetail] = useState<Case | null>(null);
  // 还没公布的提报，评审人从概览点开看
  const [item, setItem] = useState<AirSubmission | null>(null);
  const [landed, setLanded] = useState(false);
  // 案例库的筛选留在这里：看完一项回来还是原来的样子
  const [view, setView] = useState<LibraryView>({list: false, kind: "", result: "", ppt: false, month: "", order: 0});
  useEffect(() => { if (!fresh || getAir().error) void loadAir(); fresh = false; }, []);
  // 首页显示后趁空闲预先下载其余页面的代码，点进去时不用再等
  useEffect(() => {
    if (!air.ready) return;
    const timer = window.setTimeout(() => { void casesChunk(); if (accessLevel >= 3) void manageChunk(); else void submitChunk(); }, 1200);
    return () => window.clearTimeout(timer);
  }, [air.ready, accessLevel]);
  const reviewer = accessLevel >= 3;
  const current = air.state.period;
  // 本期公布后，第一次打开概览先看获奖名单
  const [revealing, setRevealing] = useState(false);
  // 还没公布这一期时，可以重看最近公布的那一期
  const praised = current?.stage === "published" ? current : [...air.periods, ...air.casePeriods].find(item => item.id === air.overview.library.latest_period) ?? null;
  const awards = useMemo(() => air.cases.filter(item => item.period === praised?.id && item.tier).sort((a, b) => a.awardOrder - b.awardOrder), [air.cases, praised?.id]);
  const mine = useMemo(() => new Set([...air.mine.current, ...air.mine.past.flatMap(group => group.items)].map(item => item.id)), [air.mine]);
  const shown: AiresultsPage = (page === "manage" || page === "review") && !reviewer ? "overview" : page;
  const showing = shown === "overview" && awards.length > 0;
  // 从应用卡片上点「看名单」进来
  useEffect(() => {
    if (!showing || !sessionStorage.getItem("airesults:reveal")) return;
    sessionStorage.removeItem("airesults:reveal");setRevealing(true);
  }, [showing]);
  useEffect(() => {
    // 上一期常常在新一期开始以后才公布，公布后两周内也算新的
    if (!showing || !praised || praised.id !== current?.id && Date.now() - Date.parse(praised.published_at ?? "") > 14 * 86400000) return;
    const key = seenKey(currentUser.id, praised.id);
    if (!seen(key)) { markSeen(key); setRevealing(true); }
  }, [showing, praised, current?.id, currentUser.id]);
  // 征集中在底部说一句自己做成了什么，直接打开填好的申报表
  const [said, setSaid] = useState<Said | null>(null);
  const collecting = isOpen(current);
  useEffect(() => {
    setAwardTalk({hint: shown === "review" ? "问评审的事" : collecting ? "说说你用 AI 解决了什么" : "问成果，或找能借鉴的做法", fill: collecting && shown !== "review" ? text => setSaid({text}) : null});
    return () => setAwardTalk(null);
  }, [shown, collecting]);
  const go = (next: AiresultsPage) => onPageChange(next);
  const openCases = (result: LibraryView["result"], more: Partial<LibraryView> = {}) => { setView(now => ({...now, kind: "", ppt: false, month: "", result, ...more})); onPageChange("cases"); };
  const openItem = async (id: string, period: string) => {
    const own = getAir().mine.current.find(row => row.id === id) ?? getAir().mine.past.flatMap(group => group.items).find(row => row.id === id);
    if (own) { setItem(own); return; }
    try { setItem((await airGet<{items: AirSubmission[]}>(`/periods/${period}/submissions`)).items.find(row => row.id === id) ?? null); }
    catch (error) { fail("没有打开", error); }
  };
  // 详情里的成果跟着数据刷新（如点了推荐）
  const opened = detail ? air.cases.find(item => item.id === detail.id) ?? detail : null;

  if (!air.ready || (!loaded[need] && !chunkFailed)) return air.error ? <div className="air-root"><div className="air-scroll"><div className="aw"><div className="aw-box aw-none"><NotRead onRetry={() => void loadAir()}/></div></div></div></div> : <div className="air-root"><div className="air-scroll"><div className="aw"><WorkbenchLoading title="正在加载AI成果共享" /></div></div></div>;
  // 已下载的页面直接用模块里的组件；切到还没下载完的页面时才走懒加载
  const Page = {
    Overview: loaded.overview?.Home ?? Overview,
    Cases: loaded.cases?.Library ?? CaseLibrary, Detail: loaded.cases?.CasePane ?? CaseDetail,
    Submit: loaded.submit?.SubmitPage ?? SubmitPage, Manage: loaded.manage?.AdminPage ?? ManagePage, Review: loaded.review?.ReviewPage ?? ReviewPage,
  };
  return <div className="air-root">
    <div className="air-scroll"><Suspense fallback={<div className="aw"><WorkbenchLoading title="正在加载" /></div>}>
      {shown === "overview" ? <Page.Overview reviewer={reviewer} onReveal={() => setRevealing(true)} onGo={go} onOpen={setDetail} onItem={(id, period) => { const found = air.cases.find(row => row.id === id); if (found) setDetail(found); else void openItem(id, period); }} onAwards={period => openCases("win", {month: period ?? ""})} onShares={() => openCases("", {ppt: true})} />
        : shown === "cases" ? <Page.Cases reviewer={reviewer} slot={actionSlot} view={view} onView={setView} onOpen={setDetail} />
        : shown === "submit" ? <Page.Submit said={said} landing={Boolean(landing) && !landed} onLanded={() => setLanded(true)} onOpenCase={setDetail} onCases={() => openCases("")} onReveal={awards.length ? () => setRevealing(true) : undefined} />
        : shown === "review" ? <Page.Review onOpenCase={setDetail} onManage={() => onPageChange("manage")} onPublished={() => { void loadAir().then(() => onPageChange("overview")); }} />
        : <Page.Manage onOpenCase={setDetail} onReview={() => onPageChange("review")} />}
    </Suspense></div>
    {said && shown !== "submit" && <Suspense fallback={null}><Page.Submit bare said={said} onOpenCase={setDetail} onCases={() => openCases("")} /></Suspense>}
    {revealing && awards.length > 0 && praised && <Suspense fallback={null}><Show period={praised} items={awards} mine={mine} onOpen={c => { setRevealing(false); setDetail(c); }} onClose={() => setRevealing(false)} /></Suspense>}
    {item && <Suspense fallback={null}><ItemPane m={item} state={air.state} onClose={() => setItem(null)} /></Suspense>}
    {opened && <Suspense fallback={null}><Page.Detail c={opened} reviewer={reviewer} onClose={() => setDetail(null)} loadEditor={storyEditor} /></Suspense>}
  </div>;
}
