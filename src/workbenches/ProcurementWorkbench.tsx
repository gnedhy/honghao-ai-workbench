import {PrimaryTrendArea} from "../components/PrimaryTrendArea";
import {formatDateTime} from "../formatDateTime.ts";
import {readChartTheme} from "../chartTheme";
import {LedgerPagination} from "../components/LedgerPagination";
import {fetchProcurementOverviewCompact,fetchProcurementSummary} from "./procurementReads";
import {fetchProcurementMaterialCompact} from "./procurementReads";
import {useTrendSelection} from "../components/useTrendSelection";
import {dailyProcurementOverview, isDailyMaterial} from "../materialVisibility";
import { ProcurementMaterials } from "./ProcurementMaterials";
import { useUnsavedChanges } from "../components/Interaction";
import { ProcurementMaterialDrawer } from "./ProcurementMaterialDrawer";
import { ReadOnlyMaterialDrawer, ChartEmpty, ChangePrices, Price, price, formatPriceDate, shortDate, focusWithoutScroll, recordDialogKeys, updateEventLabel} from "./ProcurementMaterialView";
import { ReasonSelect } from "./procurementPriceEditing";
import {EmptyState,  DashboardPanel, WorkbenchLoading } from "../components/WorkbenchLayout";
import { DecimalInput } from "../components/DecimalInput";
import { PriceMovement as Movement } from "../components/PriceMovement";
import { Drawer } from "../components/Drawer";
import { TrendMaterialMenu, PriceDateRangeMenu, WorkbenchOptionMenu } from "../components/WorkbenchMenus";
import { useMoverPaging } from "../components/useMoverPaging";
import { RecordFilters } from "../components/RecordFilters";
import { createPortal } from "react-dom";
import { AlertTriangle, ArrowDown, ArrowRight, ArrowUp, CalendarDays, Check, ChevronRight, Clock3, Download, FileText, FileUp, History, PackageCheck, RefreshCw, TrendingDown, TrendingUp, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CartesianGrid, ComposedChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fetchJson, createProcurementMaterial, cancelProcurementSchedule, confirmProcurementImport, fetchProcurementBatch, previewProcurementImport, publishProcurementUpdate} from "../api";
import type { ProcurementBatchDetail, ProcurementImportPreview, ProcurementOverview, ProcurementPage, ProcurementUpdate} from "../types";
import { type PriceSeries, buildRangeDistribution, buildPublishedPriceMovement, buildVersionMovers, focusedTrendAxis, moverDateRange, sortBatchPrices } from "./procurementAnalytics";
import { defaultProcurementPage } from "./procurementWorkflow";
import { summarizeUpdate } from "./procurementLedger";
import { PRICE_REASONS, resolveReason, type ReasonSelection } from "./procurementReasons";
import styles from "../components/WorkbenchSurface.module.css";
import { previewProcurementExcel, type ExcelPreview } from "../api";
import { ProcurementDistribution, type DepartmentLedger } from "./ProcurementDistribution";
import { ProcurementNews, type NewsData } from "./ProcurementNews";

type PriceSeriesState = {history:PriceSeries[]|null;failed:boolean;denied:boolean;reload:()=>void};
function usePriceSeries(batches:ProcurementOverview["batches"], active:boolean, params:string):PriceSeriesState {
  const [history,setHistory]=useState<PriceSeries[]|null>(null),[failed,setFailed]=useState(false),[retry,setRetry]=useState(0);
  const [denied,setDenied]=useState(false);
  const loaded=useRef("");
  const historyKey=JSON.stringify(batches)+params;
  useEffect(()=>{
    if(!active||loaded.current===historyKey)return;
    const controller=new AbortController();loaded.current="";setHistory(null);setFailed(false);
    fetchJson<{batches:PriceSeries[]}>(`/api/workbenches/procurement/price-series/scoped?${params}`,{signal:controller.signal}).then(value=>{
      if(!controller.signal.aborted){loaded.current=historyKey;setHistory(value.batches);}
    }).catch(error=>{if(!controller.signal.aborted){setFailed(true);if(error?.status===401||error?.status===403){setHistory(null);setDenied(true);loaded.current="";}}});
    return()=>controller.abort();
  },[historyKey,active,retry,params]);
  return {history,failed,denied,reload:()=>{loaded.current="";setDenied(false);setRetry(value=>value+1);}};
}

export function ProcurementWorkbench({ userId, accessLevel, view, page, onPageChange, onEnter }: { userId:string; accessLevel: number; view: "preview" | "full"; page: ProcurementPage; onPageChange: (page: ProcurementPage) => void; onEnter: () => void }) {
  const [data, setData] = useState<ProcurementOverview | null>(null);
  const dailyData=useMemo(()=>data?dailyProcurementOverview(data):null,[data]);
  const reads = useRef(0);
  const acceptOverview = useCallback((overview: ProcurementOverview) => { reads.current++; setData(overview); }, []);
  const newsCache = useRef<NewsData | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [importOpen, setImportOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const publishTrigger = useRef<HTMLElement | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [notice, setNotice] = useState("");
  const [locateCode, setLocateCode] = useState("");
  const [distributionMaterial, setDistributionMaterial] = useState<string | null>(null);
  const [distributionRevision, setDistributionRevision] = useState(0);
  const distributionTrigger = useRef<HTMLElement | null>(null);
  const closeDistributionMaterial = () => { setDistributionMaterial(null); requestAnimationFrame(() => distributionTrigger.current?.focus({ preventScroll: true })); };
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [editFromDashboard, setEditFromDashboard] = useState(false);
  const previousView = useRef(view);
  useEffect(() => { if (previousView.current === "full" && view === "preview") { setImportOpen(false); setPublishOpen(false); setCatalogOpen(false); setDistributionMaterial(null); setEditFromDashboard(false); } previousView.current = view; }, [view]);

  const load = useCallback((signal?: AbortSignal) => {
    const sequence = ++reads.current;
    setState(current => current === "ready" ? "ready" : "loading");
    return fetchProcurementSummary(signal)
      .then((overview) => { if (!signal?.aborted && sequence === reads.current) { setData(overview); setState("ready"); } })
      .catch((error: unknown) => {
        if (!signal?.aborted && sequence === reads.current && !(error instanceof DOMException && error.name === "AbortError")) {
          if(error && typeof error === "object" && "status" in error && (error.status===401||error.status===403)){setData(null);setState("error");}
          else setState(current => current === "ready" ? "ready" : "error");
          setNotice("采购数据刷新失败，请重试。");
        }
      });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);
  useEffect(() => { if (page !== "materials") setLocateCode(""); }, [page]);

  if (state === "loading") return <WorkbenchLoading title="正在读取采购数据" />;
  if (state === "error" || !data || !dailyData) return <ModuleState title="采购工作台暂时不可用" retry={() => void load()} />;

  const renderLedger = (ledgerData: ProcurementOverview, department?: DepartmentLedger) => <ProcurementMaterials onRequestEdit={async()=>{setEditFromDashboard(false);try{const full=await fetchProcurementOverviewCompact();setData(full);setEditFromDashboard(true);}catch{setNotice("编辑台账读取失败，请重试。");}}} startInEdit={editFromDashboard} onEditStarted={() => setEditFromDashboard(false)} locateCode={locateCode} data={ledgerData} accessLevel={accessLevel} onRefresh={() => load()} onSaved={acceptOverview} onCreate={() => {void fetchProcurementOverviewCompact().then(full=>{setData(full);setCatalogOpen(true);}).catch(()=>setNotice("原料目录读取失败，请重试。"));}} onImport={() => setImportOpen(true)} onPublish={() => {publishTrigger.current = document.activeElement as HTMLElement;void fetchProcurementOverviewCompact().then(full=>{setData(full);setPublishOpen(true);}).catch(()=>setNotice("本轮价格读取失败，请重试。"));}} onPageChange={onPageChange} focusPending={page === "updates"} department={department} onOpenDepartmentMaterial={id => { distributionTrigger.current = document.activeElement as HTMLElement; setDistributionMaterial(id); }} />;

  if (view === "preview") return <ProcurementPreview userId={userId} data={dailyData} onEnter={() => { onPageChange(defaultProcurementPage(data.current_update)); onEnter(); }} />;

  return (
    <article className={`workbench-detail ${styles.root} ${styles.full}${page === "materials" || page === "updates" || page === "distribution" ? ` ${styles.ledgerPage}` : ""}`}>
      <header className={styles.header}>
        <div>
          <span className={styles.eyebrow}>采购部 · 已启用</span>
          <h1>原料价格管理</h1>
          <p>归集采购价格，确认异常波动后启用可追溯的原料成本基线。</p>
        </div>
      </header>
      {catalogOpen && <CreateMaterialDialog data={data} onClose={() => setCatalogOpen(false)} onCreated={(code, hasPrice) => { setCatalogOpen(false); setLocateCode(code); setNotice(hasPrice ? "原料已新增，价格已保存为待发布价；启用后生效。" : "原料已新增，尚未定价。"); void load(); }} />}

      {notice && <div className={styles.notice}><Check size={14} />{notice}<button type="button" aria-label="关闭提示" onClick={() => setNotice("")}><X size={14} /></button></div>}

      {page === "dashboard" && <Dashboard userId={userId} data={dailyData} newsCache={newsCache} onOpenUpdate={() => { setEditFromDashboard(true); onPageChange("materials"); }} />}
      {(page === "materials" || page === "updates") && renderLedger(data)}
      {page === "distribution" && <ProcurementDistribution revision={distributionRevision} renderLedger={renderLedger} />}
      {page === "distribution" && distributionMaterial && <ProcurementMaterialDrawer batches={data.batches} materialId={distributionMaterial} canEdit={accessLevel >= 3} canManage={Boolean(data.capabilities?.can_manage_catalog)} currentPriceDate={data.current_update?.price_date} onClose={closeDistributionMaterial} onChanged={() => { closeDistributionMaterial(); setDistributionRevision(value => value + 1); void load(); }} />}
      {(page === "history" || page === "batches") && <Batches data={data} accessLevel={accessLevel} onRefresh={() => void load()} onNotice={setNotice} onOpenUpdate={() => onPageChange("updates")} />}
      {importOpen && <ImportPanel current={data.current_update} onClose={() => setImportOpen(false)} onImported={(overview) => { acceptOverview(overview); setImportOpen(false); onPageChange("materials"); setNotice("价格数据已加入本轮更新，请在台账内处理并启用。"); }} />}
      {publishOpen && data.current_update && <PublishConfirm update={data.current_update} publishing={publishing} onClose={() => {setPublishOpen(false); requestAnimationFrame(() => publishTrigger.current?.focus({preventScroll:true}));}} onConfirm={async (mode, activateAt) => {
        setPublishing(true);
        const published = await publish(data.current_update!, data.batches[0]?.id ?? null, mode, activateAt, acceptOverview, setNotice);
        setPublishing(false);
        setPublishOpen(false);
        if (!published) await load();
      }} />}
    </article>
  );
}

export function PriceDistributionRing({data,comparable}:{data:{name:string;value:number;color:string}[];comparable:number}) {
  const [active,setActive]=useState<string|null>(null);
  const total=data.reduce((sum,item)=>sum+item.value,0),gap=data.length>1?2:0;
  const selected=data.find(item=>item.name===active);
  let offset=0;
  return <div className={styles.pieChart}>
    <svg width="100%" height="100%" viewBox="0 0 190 190" role="group" aria-label="价格变动分布图">
      <g transform="translate(95 95) scale(1 -1)">{total>0&&data.map(item=>{
        const length=(360-gap*data.length)*item.value/total,start=offset;
        offset+=length+gap;
        return <circle key={item.name} r={60} fill="none" stroke={item.color} strokeWidth={24} pathLength={360} strokeDasharray={`${length} 360`} strokeDashoffset={-start} tabIndex={0} role="img" aria-label={`${item.name}：${item.value}`} onMouseEnter={()=>setActive(item.name)} onMouseLeave={()=>setActive(null)} onFocus={()=>setActive(item.name)} onBlur={()=>setActive(null)}><title>{item.name}：{item.value}</title></circle>;
      })}</g>
    </svg><strong>{comparable}</strong><span>项可比较</span>
    {selected&&<div className={`${styles.chartTooltip} ${styles.ringTooltip}`} role="tooltip">{selected.name}：{selected.value}</div>}
  </div>;
}

function ModuleState({ title, retry }: { title: string; retry?: () => void }) {
  return <article className="workbench-detail workspace-detail-empty"><RefreshCw size={20} /><strong>{title}</strong>{retry && <button className="secondary-button" type="button" onClick={retry}>重新加载</button>}</article>;
}

function ProcurementMetrics({ data, movement }: { data: ProcurementOverview; movement: ReturnType<typeof buildPublishedPriceMovement> }) {
  const latestBatch = data.batches[0];
  const metrics = [
    ["跟踪原料", data.metrics.material_count, "当前台账"],
    ["行情价格变动", movement.comparable ? `${movement.counts.rising} 涨 / ${movement.counts.falling} 降` : "暂无对比", movement.comparable ? "较上一版本" : "暂无可比较价格"],
    ["待处理异常", data.metrics.open_issue_count, data.metrics.open_issue_count ? "需要进入工作台处理" : "当前无异常"],
    ["行情价格版本", latestBatch ? `v${latestBatch.version}` : "—", latestBatch ? (latestBatch.price_date ?? "—") : "尚未形成价格基线"],
  ] as const;
  return <div className={`${styles.metrics} workbench-metrics`}>{metrics.map(([label, value, note]) => <div key={label}><small>{label}</small><strong>{value}</strong><span>{note}</span></div>)}</div>;
}

function ProcurementPreview({ userId, data, onEnter }: { userId:string; data: ProcurementOverview; onEnter: () => void }) {
  const movement = buildPublishedPriceMovement(data.materials, data.batches[0]?.comparison);

  return <article className={`workbench-detail ${styles.root} ${styles.summaryPage}`}>
    <header className={styles.header}>
      <div><span className={styles.eyebrow}>采购部 · 已启用</span><h1>原料价格管理</h1><p>快速查看采购价格、异常和最新成本基线，需要处理业务时再进入完整工作台。</p></div>
      <button className="primary-button" type="button" onClick={onEnter}>进入工作台<ArrowRight size={16} /></button>
    </header>
    <ProcurementMetrics data={data} movement={movement} />
    <PriceTrendPanel userId={userId} data={data} className={styles.previewTrend} />
    <PriceMovers batches={data.batches} compact />
  </article>;
}

function PriceTrendPanel({ userId, data, className = "" }: { userId:string; data: ProcurementOverview; className?: string }) {
  const chart = readChartTheme();
  const { period, range, setPeriod } = usePriceDateRange(data.batches, "3m");
  const [options,setOptions]=useState<ProcurementOverview|null>(null);
  const [search,setSearch]=useState("");
  const [optionError,setOptionError]=useState("");
  const [retryOptions,setRetryOptions]=useState(0);
  const latestBatchId=data.batches[0]?.id;
  useEffect(()=>{
    const controller=new AbortController();setOptionError("");
    let remembered="";try{remembered=sessionStorage.getItem(`trend-selection:${userId}:procurement`)??"";}catch{/* Session memory is optional. */}
    const filters=encodeURIComponent(JSON.stringify({search,start:range.start,end:range.end,remembered}));
    fetchJson<ProcurementOverview>(`/api/workbenches/procurement/overview?read_mode=options&page_size=50&filters=${filters}`,{signal:controller.signal}).then(value=>{if(!controller.signal.aborted)setOptions(value);}).catch(()=>{if(!controller.signal.aborted){setOptions(null);setOptionError("原料选项读取失败");}});
    return()=>controller.abort();
  },[search,range.start,range.end,latestBatchId,userId,retryOptions]);
  const candidates=options?.materials??[];
  const [selectedId,selectId]=useTrendSelection(userId,"procurement",candidates,new Set(options?.read_page?.preferred?[options.read_page.preferred]:[]),options!==null);
  const selectedMaterial=candidates.find(item=>item.id===selectedId)?.code??"";
  const setSelectedMaterial=(code:string)=>{const row=candidates.find(item=>item.code===code);if(row)selectId(row.id);};
  const {history,failed,denied}=usePriceSeries(data.batches,Boolean(selectedId)&&options!==null,`material_id=${encodeURIComponent(selectedId??"")}&start=${range.start}&end=${range.end}`);
  const waiting=history===null&&!failed;
  const trend=[...(history??[])].reverse().map(batch=>({recordedAt:batch.price_date||batch.published_at,value:batch.items[0]?.latest_price==null?null:Number(batch.items[0].latest_price)}));
  const axis=focusedTrendAxis([{values:trend.flatMap(item=>item.value===null?[]:[item.value])}]);
  if(denied)return <ModuleState title="采购工作台暂时不可用"/>;

  return <DashboardPanel className={`${styles.dashboardPanel} ${styles.trendPanel}${className ? ` ${className}` : ""}`}>
    <div className={styles.panelHeading}><div><span>历史价格记录</span><h2>原料价格走势</h2></div><div className={styles.chartActions}><PriceDateRangeMenu label="走势日期范围" period={period} range={range} onChange={setPeriod} /><TrendMaterialMenu materials={candidates} selected={selectedMaterial} onSelect={setSelectedMaterial} onSearch={setSearch} loading={!options&&!optionError} error={optionError} onRetry={()=>setRetryOptions(value=>value+1)} /></div></div>
    {options!==null&&!candidates.length ? <ChartEmpty title="当前没有可查看的原料" detail="新增原料或调整可见范围后可再查看。" /> : failed||optionError ? <ChartEmpty error title="价格历史暂时不可用" detail="稍后重新进入该页面。" /> : waiting || history === null ? <WorkbenchLoading local title="正在读取采购价格趋势" /> : trend.length < 2 ? <ChartEmpty title="暂无可比较周期" detail="至少需要两期单值价格才会生成趋势线。" /> : <div className={styles.lineChart} aria-label={`${selectedMaterial}价格趋势`}><ResponsiveContainer width="100%" height="100%"><ComposedChart data={trend} accessibilityLayer margin={{ top: 8, right: 12,bottom:4,left:0 }}><CartesianGrid stroke={chart.grid} vertical={false} /><XAxis dataKey="recordedAt" tickFormatter={shortDate} tick={chart.tick} axisLine={false} tickLine={false} /><YAxis domain={axis.domain} ticks={axis.ticks} interval="preserveStartEnd" minTickGap={6} tickFormatter={value => Number(value).toFixed(2)} tick={chart.tick} axisLine={false} tickLine={false} width={52} /><Tooltip labelFormatter={(value) => formatPriceDate(String(value))} formatter={(value) => [price(String(value)), "行情价格"]} /><PrimaryTrendArea type="monotone" dataKey="value" stroke={chart.primary} strokeWidth={2} dot={{ r: 3, fill: chart.point, strokeWidth: 2 }} activeDot={{ r: 4 }} /></ComposedChart></ResponsiveContainer></div>}
  </DashboardPanel>;
}


function Dashboard({ userId, data, newsCache, onOpenUpdate }: { userId:string; data: ProcurementOverview; newsCache: React.RefObject<NewsData | null>; onOpenUpdate: () => void }) {
  const movement = buildPublishedPriceMovement(data.materials, data.batches[0]?.comparison);
  const editable = Boolean(data.capabilities?.can_edit) && (!data.current_update || ["draft", "returned"].includes(data.current_update.status));
  return <>
    <section className={styles.taskCard}>
      <div><span>价格更新提醒</span><h2>及时更新采购价格</h2><p>收到最新报价后，请及时更新价格台账。</p></div>
      <button className="primary-button" type="button" onClick={onOpenUpdate}>{editable ? "更新价格" : "查看台账"}<ArrowRight size={16} /></button>
    </section>
    <ProcurementMetrics data={data} movement={movement} />
    <div className={styles.dashboardGrid}>
      <PriceTrendPanel userId={userId} data={data} />
      <PriceDistributionPanel data={data} />
      <PriceMovers batches={data.batches} />
      <ProcurementNews cache={newsCache} />
    </div>
  </>;
}



function PriceDistributionPanel({ data }: { data: ProcurementOverview }) {
  const chart = readChartTheme();
  const { period, range, setPeriod } = usePriceDateRange(data.batches);
  const [movement,setMovement]=useState<(Omit<NonNullable<ReturnType<typeof buildRangeDistribution>>,"ranked">&{surge:number})|null>(null);
  const [loading,setLoading]=useState(true),[failed,setFailed]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();setLoading(true);setFailed(false);
    fetchJson<typeof movement>(`/api/workbenches/procurement/dashboard-summary?kind=distribution&start=${range.start}&end=${range.end}`,{signal:controller.signal}).then(value=>{if(!controller.signal.aborted){setMovement(value);setLoading(false);}}).catch(()=>{if(!controller.signal.aborted){setFailed(true);setLoading(false);}});
    return()=>controller.abort();
  },[range.start,range.end,data.batches]);
  const surgeCount=movement?.surge??0;
  const pieData = [
    { name: "大幅上涨", value: surgeCount, color: chart.rise },
    { name: "上涨", value: (movement?.counts.rising ?? 0) - surgeCount, color: `color-mix(in srgb, ${chart.rise} 65%, transparent)` },
    { name: "下降", value: movement?.counts.falling ?? 0, color: chart.fall },
    { name: "持平", value: movement?.counts.stable ?? 0, color: "#587694" }, // ds-allow: 保留采购分布图的分类色。
    { name: "无期初价", value: movement?.counts.first ?? 0, color: "#8b99a6" }, // ds-allow: 保留采购分布图的分类色。
    { name: "缺价", value: movement?.counts.unavailable ?? 0, color: "#d7dbde" }, // ds-allow: 保留采购分布图的分类色。
    { name: "不可比较", value: movement?.counts.incomparable ?? 0, color: "#a8a1ab" }, // ds-allow: 保留采购分布图的分类色。
  ].filter(item => item.value > 0);
  return <DashboardPanel className={styles.dashboardPanel}>
        <div className={styles.panelHeading}><div><span>原料数量占比</span><h2>价格变动分布</h2></div><PriceDateRangeMenu label="分布日期范围" period={period} range={range} onChange={setPeriod} /></div>
        {failed ? <ChartEmpty error title="价格分布读取失败" detail="请重新加载页面。" /> : loading ? <WorkbenchLoading local title="正在读取采购价格分布" /> : !movement ? <ChartEmpty title="暂无价格版本统计" detail="所选截止日期之前没有价格版本。" /> : <><PriceDistributionRing data={pieData} comparable={movement.comparable}/><div className={styles.chartLegend}>{pieData.map((item) => <span key={item.name} className={item.name === "持平" ? styles.stableText : undefined}><i style={{ background: item.color }} />{item.name}<strong>{item.value}</strong></span>)}</div></>}
      </DashboardPanel>;
}

function PriceMovers({ batches, compact = false }: { batches: ProcurementOverview["batches"]; compact?: boolean }) {
  const [selectedMaterial, setSelectedMaterial] = useState<string | null>(null);
  const materialTrigger = useRef<HTMLButtonElement | null>(null);
  const { period, range, setPeriod } = usePriceDateRange(batches);
  type Movers={up:ReturnType<typeof buildVersionMovers>;down:ReturnType<typeof buildVersionMovers>;up_total:number;down_total:number};
  const [history,setHistory]=useState<Movers|null>(null),[failed,setFailed]=useState(false),[retry,setRetry]=useState(0);
  const reload=()=>setRetry(value=>value+1);
  useEffect(()=>{
    const controller=new AbortController();setHistory(null);setFailed(false);
    fetchJson<Movers>(`/api/workbenches/procurement/dashboard-summary?kind=movers&start=${range.start}&end=${range.end}`,{signal:controller.signal}).then(value=>{if(!controller.signal.aborted)setHistory(value);}).catch(()=>{if(!controller.signal.aborted)setFailed(true);});
    return()=>controller.abort();
  },[range.start,range.end,batches,retry]);
  const [ranking, setRanking] = useState<"up" | "down">("up");
  const rows=history;
  const matchingRows=history?.[ranking]??[];
  const matchingTotal=history?.[ranking==="up"?"up_total":"down_total"]??0;
  const rankedRows = matchingRows.slice(0, compact ? 10 : 30);
  const pageSize = 10;
  const pages = Math.ceil(rankedRows.length / pageSize);
  const { page, previousPage, instant, reduced, rotating, controls, interaction, setPage, setPreviousPage, setInstant } = useMoverPaging(pages, `${ranking}-${range.start}-${range.end}`, !!selectedMaterial);

  useEffect(()=>{setPage(0);setPreviousPage(null);setInstant(true);},[history,setPage,setPreviousPage,setInstant]);


  return <DashboardPanel className={`${styles.dashboardPanel} ${styles.moversPanel}${compact ? ` ${styles.compactMovers}` : ""}`} aria-label="价格变动排行" aria-roledescription={compact ? undefined : "轮播"} {...interaction}>
    <div className={styles.panelHeading}><div><span>区间涨跌幅</span><h2>价格变动排行</h2></div><div className={styles.moverActions}><PriceDateRangeMenu period={period} range={range} onChange={value => { setPeriod(value); setPage(0); setPreviousPage(null); setInstant(true); }} /><div className={styles.moverSwitch} role="group" aria-label="排行方向">{(["up", "down"] as const).map(value => <button key={value} type="button" aria-pressed={ranking === value} onClick={() => { setRanking(value); setPage(0); setPreviousPage(null); setInstant(true); }}>{value === "up" ? "涨幅" : "降幅"}</button>)}</div></div></div>
    {failed && history !== null && <p role="status">排行刷新失败，暂显示上次结果。<button type="button" onClick={reload}>重试</button></p>}
    {failed && history === null ? <div className={styles.chartEmpty}><strong>价格排行读取失败</strong><button type="button" className="secondary-button" onClick={reload}>重新加载</button></div> : rows === null ? <WorkbenchLoading local title="正在读取采购价格排行" /> : !rankedRows.length ? <ChartEmpty title={ranking === "up" ? "暂无涨价原料" : "暂无降价原料"} detail="该范围内暂无符合条件的原料；缺少期初价格不参与排行。" /> : <>
      <div key={`${ranking}-${range.start}-${range.end}`} className={styles.moverPages} data-instant={instant || reduced} aria-live={rotating ? "off" : "polite"}>
        {Array.from({ length: pages }, (_, index) => <div key={index} data-active={page === index} data-retiring={previousPage === index} aria-hidden={page !== index} inert={page !== index} className={styles.moverList} role="group" aria-roledescription={compact ? undefined : "排行页"} aria-label={compact ? "排行结果" : `第 ${index + 1} 页，共 ${pages} 页`}>
          {rankedRows.slice(index * pageSize, (index + 1) * pageSize).map((row, rowIndex) => { const Icon = row.changePercent > 0 ? TrendingUp : TrendingDown; return <div key={`${row.batchId}-${row.materialId}`} style={{ transitionDelay: `${Math.floor(rowIndex / 2) * 30}ms` }}><Icon size={16} /><span><span className={styles.moverLine}><strong><button type="button" className={styles.materialLink} onClick={event => { materialTrigger.current = event.currentTarget; setSelectedMaterial(row.materialId); }}><strong title={row.item.code}>{row.item.code}</strong></button></strong><span className={styles.moverPrices} title={`比较日期：${formatPriceDate(row.previousDate)} → ${formatPriceDate(row.date)}`}><span>{price(row.previous)}</span><ArrowRight size={14} /><b>{price(row.item.latest_price)}</b><Movement value={row.changePercent} /></span></span><small className={styles.moverVersions}><span>v{row.version}</span>{" · "}<span>{formatPriceDate(row.date)}</span></small></span></div>; })}
        </div>)}
      </div>
      <footer className={styles.moverCaption}><span>本期{ranking === "up" ? "上涨" : "下降"} {matchingTotal} 项{compact && matchingTotal > rankedRows.length && ` · 显示前 ${rankedRows.length} 项`}</span>{controls}</footer>
    </>}
    {selectedMaterial && createPortal(<ReadOnlyMaterialDrawer batches={batches} materialId={selectedMaterial} loadMaterial={fetchProcurementMaterialCompact} onClose={() => { setSelectedMaterial(null); requestAnimationFrame(() => materialTrigger.current?.focus({preventScroll:true})); }}/>, document.body)}
  </DashboardPanel>;
}


function usePriceDateRange(batches: ProcurementOverview["batches"], defaultPeriod: "14d" | "1m" | "3m" = "14d") {
  const [period, setPeriod] = useState<"14d" | "1m" | "3m" | { start: string; end: string }>(defaultPeriod);
  const end = batches.map(batch => (batch.price_date || batch.published_at).slice(0, 10)).sort().at(-1) ?? today();
  const range = typeof period === "string" ? moverDateRange(end, period) : period;
  return { period, range, setPeriod };
}


function CreateMaterialDialog({ data, onClose, onCreated }: { data: ProcurementOverview; onClose: () => void; onCreated: (code: string, hasPrice: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const working = useRef(false);
  const keepEditing = useRef<HTMLButtonElement>(null);
  const [basis, setBasis] = useState(data);
  const [code, setCode] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(data.current_update?.price_date ?? today());
  const [reason, setReason] = useState<ReasonSelection>({ selected: "", custom: "" });
  const [departments, setDepartments] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [refreshed, setRefreshed] = useState(false);
  const [discard, setDiscard] = useState(false);
  const hasPrice = amount.trim() !== "";
  const dirty = Boolean(code || amount || departments.length || reason.selected);
  const unknownDepartments = departments.some(id => !basis.departments?.some(group => group.id === id));
  const canSave = Boolean(code.trim()) && !unknownDepartments && (!hasPrice || Boolean(basis.capabilities?.can_edit && /^\d+(\.\d+)?$/.test(amount.trim()) && date && resolveReason(reason)));
  useEffect(() => {
    const trigger = document.activeElement as HTMLElement | null;
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); trigger?.focus({ preventScroll: true }); };
  }, []);
  useEffect(() => { if (discard) keepEditing.current?.focus(); }, [discard]);
  useEffect(() => {
    const protect = (event: Event) => { if (dirty || working.current) event.preventDefault(); };
    window.addEventListener("beforeunload", protect);
    window.addEventListener("procurement-before-leave", protect);
    return () => { window.removeEventListener("beforeunload", protect); window.removeEventListener("procurement-before-leave", protect); };
  }, [dirty]);
  const close = () => { if (!working.current) { if (dirty) setDiscard(true); else onClose(); } };
  const refresh = async () => {
    if (working.current) return;
    working.current = true; setBusy(true); setRefreshed(false);
    try { setBasis(await fetchProcurementOverviewCompact()); setError(""); setRefreshed(true); }
    catch (failure) { setError((failure as Error).message); }
    finally { working.current = false; setBusy(false); }
  };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (working.current || !canSave) return;
    working.current = true; setBusy(true); setError("");
    try {
      await createProcurementMaterial({ code: code.trim(), name: code.trim(), department_ids: departments, price: hasPrice ? amount.trim() : null, effective_date: hasPrice ? date : null, reason: hasPrice ? resolveReason(reason) : "", update_id: basis.current_update?.id ?? null, updated_at: basis.current_update?.updated_at ?? null, baseline_id: basis.batches[0]?.id ?? null });
      onCreated(code.trim(), hasPrice);
    } catch (failure) { setError((failure as Error).message); }
    finally { working.current = false; setBusy(false); }
  };
  return <dialog ref={dialog} className={`settings-dialog ${styles.materialCreate}`} aria-labelledby="material-create-title" onCancel={event => { event.preventDefault(); if (discard) { setDiscard(false); dialog.current?.querySelector<HTMLButtonElement>("header button")?.focus(); } else close(); }} onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }} onMouseDown={event => {
    if (event.target !== event.currentTarget) return;
      event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
  }}>
    <header><h2 id="material-create-title">新增原料</h2><button className="icon-button" type="button" aria-label="关闭新增原料" disabled={busy} onClick={close}><X size={18} /></button></header>
    {discard && <section className={styles.materialDiscard} role="alertdialog" aria-labelledby="material-discard-title"><h3 id="material-discard-title">放弃本次填写？</h3><p>原料和价格尚未保存，关闭后需要重新填写。</p><div><button ref={keepEditing} className="secondary-button" onClick={() => { setDiscard(false); dialog.current?.querySelector<HTMLInputElement>("input")?.focus(); }}>继续填写</button><button className="primary-button" onClick={onClose}>放弃并关闭</button></div></section>}
    <form onSubmit={submit} hidden={discard} inert={discard} aria-busy={busy}>
      <div className={styles.materialCreateBody}>
        <div className={styles.materialIdentity}>
        <label className={styles.materialCreateField}>原料编号<input autoFocus required maxLength={64} disabled={busy} value={code} onChange={event => setCode(event.target.value)} placeholder="输入唯一编号（必填）" /></label>
        </div>
        <label className={styles.materialCreateField}>原料价格<span className={styles.materialPriceField}><DecimalInput inputMode="decimal" pattern="[0-9]+([.][0-9]+)?" disabled={busy} value={amount} onChange={event => setAmount(event.target.value)} placeholder="选填，留空为未定价" /><small>元/kg</small></span><span className={styles.materialCreateHint}>保存为待发布价</span></label>
        {hasPrice && <div className={styles.materialPriceMeta}>
          <label className={styles.materialCreateField}>价格日期<input type="date" required disabled={busy} value={date} onChange={event => setDate(event.target.value)} /></label>
          <div><span>录入说明</span><ReasonSelect label="新增原料录入说明" options={PRICE_REASONS} placeholder="请选择录入说明" value={reason} disabled={busy} onChange={setReason} /></div>
          <p className={styles.materialCreateHint}>{basis.current_update ? `本轮价格日期：${basis.current_update.price_date}。价格需加入同一轮更新。` : "保存后会建立本轮更新，不会直接启用价格。"}</p>
        </div>}
        <fieldset className={styles.materialDepartments} disabled={busy}><legend>数据分流 <small>可多选</small></legend><div>{basis.departments?.map(group => <label key={group.id}><input type="checkbox" checked={departments.includes(group.id)} onChange={event => setDepartments(values => event.target.checked ? [...values, group.id] : values.filter(id => id !== group.id))} />{group.name}</label>)}</div><p className={styles.materialCreateHint}>{basis.departments?.length ? "未选择时仅加入总台账，之后也可调整。" : "暂无分流部门，本次仅加入总台账。"}</p></fieldset>
        {unknownDepartments && <p role="alert" className={styles.error}>部分部门已不存在。<button type="button" disabled={busy} onClick={() => setDepartments(values => values.filter(id => basis.departments?.some(group => group.id === id)))}>移除失效选择</button></p>}
        {refreshed && <p role="status" className={styles.materialCreateHint}>已刷新本轮概况和部门，填写内容已保留，请核对后保存。</p>}
        {error && <div role="alert" className={styles.materialCreateError}><p>{error}</p><button className="secondary-button" type="button" disabled={busy} onClick={() => void refresh()}>刷新概况，保留输入</button></div>}
      </div>
      <footer><button className="secondary-button" type="button" disabled={busy} onClick={close}>取消</button><button className="primary-button" type="submit" disabled={busy || !canSave}>{busy ? "正在处理…" : "新增原料"}</button></footer>
    </form>
  </dialog>;
}

function PriceHistory({ published }: { published: ProcurementOverview["batches"] }) {
  const [recordFilter, setRecordFilter] = useState("all");
  const [selected, setSelected] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [page,setPage]=useState(1),[read,setRead]=useState<{items:ProcurementOverview["batches"];total:number;scope_total:number;version:string}|null>(null),[error,setError]=useState(""),[retry,setRetry]=useState(0);
  const version=page>1?read?.version:undefined;
  useEffect(()=>{
    const controller=new AbortController();setError("");
    const params=new URLSearchParams({page:String(page),status:recordFilter,...(version?{version}:{})});
    fetchJson<NonNullable<typeof read>>(`/api/workbenches/procurement/batches/page?${params}`,{signal:controller.signal}).then(value=>{if(!controller.signal.aborted)setRead(value);}).catch(error=>{
      if(controller.signal.aborted)return;
      if(error?.status===409){setRead(null);setPage(1);}else{setError(error instanceof Error?error.message:"历史读取失败");if([401,403].includes(error?.status))setRead(null);}
    });return()=>controller.abort();
  },[page,recordFilter,version,published,retry]);
  const rows=read?.items??[];
  const total=read?.scope_total??0;
  const close = () => { setSelected(null); window.requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true })); };
  return <>
    <RecordFilters label="价格版本分类" value={recordFilter} onChange={value=>{setRecordFilter(value);setPage(1);setRead(null);}} options={[{value:"all",label:"全部版本",count:total},{value:"active",label:"当前生效",count:total?1:0},{value:"history",label:"历史版本",count:Math.max(total-1,0)}]}/>
    {error&&<p role="alert">{error}<button type="button" onClick={()=>setRetry(value=>value+1)}>重试</button></p>}
    {!read&&!error&&<WorkbenchLoading local title="正在读取价格版本"/>}
    {read&&!rows.length && <Empty title="该分类暂无价格版本" detail="启用价格后，版本及其修改记录将在这里显示。" />}
    <ol className={styles.historyTimeline}>{rows.map(row => <li key={row.id}>
      <i aria-hidden="true" />
      <button type="button" aria-label={`v${row.version} · 价格日期 ${row.price_date || "未记录"}`} onClick={event => { trigger.current = event.currentTarget; setSelected(row.id); }}>
        <span className={styles.historyDate}><strong>{row.price_date ? formatPriceDate(row.price_date) : "日期未记录"}</strong>{row.status === "active" && <em>当前生效</em>}</span>
        <span className={styles.historySource}><strong>v{row.version}{row.revision_note ? " · 库存资料已修订" : ""}</strong><small>{row.comparison?.added_material_ids?.length ? `补充 ${row.comparison.added_material_ids.length} 项原料价格` : `覆盖 ${row.item_count} 项`} · {row.status === "active" ? "当前生效" : "历史版本"} · {row.provenance ? "历史迁入 · 原表未记录启用时间" : `启用 ${formatDateTime(row.activated_at ?? row.published_at)} · ${row.published_by_name ?? "未记录启用人"}`}</small>{row.provenance && <small>本期已报 {row.provenance.reported_count} · 本期未报 {row.item_count-row.provenance.reported_count}（此前有价则沿用）</small>}</span>
        <VersionSummary comparison={row.comparison} />
        <ChevronRight size={18} aria-hidden="true" />
      </button>
    </li>)}</ol>
    {(read?.total??0)>10&&<LedgerPagination total={read!.total} page={page} pageSize={10} onPageChange={setPage}/>}
    {selected && <PublishedBatchDrawer batchId={selected} onClose={close} />}
  </>;
}

function VersionSummary({ comparison, hideZeroFirst = false }: { comparison: ProcurementOverview["batches"][number]["comparison"]; hideZeroFirst?: boolean }) {
  if (!comparison) return <span className={styles.historyBatchStats}>版本统计暂不可用</span>;
  if (comparison.added_material_ids?.length) return <span className={styles.historyBatchStats}><small>补充原料价格</small><span>{comparison.added_material_ids.length} 项首次定价</span><span className={styles.historyStable}>{comparison.unchanged} 项保留原价与比较</span></span>;
  return <span className={styles.historyBatchStats}><small>{comparison.previous_version === null ? "首次建立基线" : `较 v${comparison.previous_version}`}</small><span className={styles.historyUp}>↑ {comparison.up} 上涨</span><span className={styles.historyDown}>↓ {comparison.down} 下降</span><span className={styles.historyStable}>— {comparison.unchanged} 未变</span>{(!hideZeroFirst || comparison.first > 0) && <span>{comparison.first} 首次定价</span>}{comparison.missing > 0 && <span>{comparison.missing} 未定价</span>}{Boolean(comparison.incomparable) && <span>{comparison.incomparable} 不可比较</span>}</span>;
}

function PriceRecordDrawer({ title, label, loading, failed, onClose, children, fixedBody = false }: { fixedBody?: boolean; title: string; label: string; loading: boolean; failed: boolean; onClose: () => void; children: React.ReactNode }) {
  return <Drawer title={title} label={label} onClose={onClose} className={styles.batchDrawer} bodyClassName={fixedBody ? styles.versionBody : ""}>
    {failed ? <div className={styles.drawerLoading} role="alert">详情读取失败，请关闭后重试。</div> : loading ? <WorkbenchLoading local title="正在读取采购价格明细" /> : children}
  </Drawer>;
}

function Batches({ data, onRefresh, onNotice, onOpenUpdate }: { data: ProcurementOverview; accessLevel: number; onRefresh: () => void; onNotice: (message: string) => void; onOpenUpdate: () => void }) {
  const [cancelReason, setCancelReason] = useState("");
  const [busy, setBusy] = useState(false);
  const scheduled = data.scheduled_update;
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const scheduleTrigger = useRef<HTMLButtonElement | null>(null);
  const [scheduleClosing, setScheduleClosing] = useState(false);
  const scheduleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (scheduleTimer.current) clearTimeout(scheduleTimer.current); }, []);
  const closeSchedule = () => {
    if (scheduleTimer.current) return;
    setScheduleClosing(true);
    scheduleTimer.current = setTimeout(() => { setScheduleOpen(false); setScheduleClosing(false); scheduleTimer.current = null; scheduleTrigger.current?.focus(); }, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 140);
  };
  const cancel = async (copyToDraft: boolean) => {
    if (!scheduled) return;
    setBusy(true);
    try { await cancelProcurementSchedule(scheduled.id, cancelReason, copyToDraft); onNotice(copyToDraft ? "排期已撤销，并复制为新的本轮草稿。" : "排期已撤销，行情价格未受影响。"); closeSchedule(); onRefresh(); }
    catch (reason) { onNotice(reason instanceof Error ? reason.message : "撤销排期失败"); }
    finally { setBusy(false); }
  };
  return <section className={`${styles.section} ${styles.subpageSection}`}><div className={`${styles.sectionHeading} ${styles.ledgerHeading}`}><div><h2>价格历史</h2><p className={styles.sectionDescription}>查看价格版本，以及各版本的价格变化与修改过程。</p></div></div>
    {data.current_update?.status === "revalidation_required" && <div className={styles.ledgerSchedule}><AlertTriangle size={16} /><span>{formatPriceDate(data.current_update.price_date)} 排期需要重新确认，暂不自动启用。</span><button type="button" onClick={onOpenUpdate}>前往台账重新确认</button></div>}
    {scheduled && <div className={styles.ledgerSchedule}><Clock3 size={16} /><span>待启用 · 价格日期 {formatPriceDate(scheduled.price_date)} · 将于 {formatDateTime(scheduled.activate_at)} 启用</span><button ref={scheduleTrigger} type="button" onClick={() => setScheduleOpen(true)}>查看排期</button></div>}
    <PriceHistory published={data.batches} />
    {scheduleOpen && scheduled && <div className={`${styles.drawerLayer} ${scheduleClosing ? styles.closing : ""}`} onKeyDown={recordDialogKeys} onMouseDown={event => { if (event.target === event.currentTarget) closeSchedule(); }}><aside className={styles.drawer} role="dialog" aria-modal="true" aria-label="待启用排期"><header className={styles.drawerHeader}><h2>待启用排期</h2><button ref={focusWithoutScroll} className="icon-button" type="button" aria-label="关闭详情" onClick={closeSchedule}><X size={18} /></button></header><div className={styles.drawerBody}><p>启用前，行情价格保持不变。</p>
    {scheduled && <div className={styles.scheduledCard}><Clock3 size={18} /><span><strong>待启用：{formatPriceDate(scheduled.price_date)}</strong><small>{formatDateTime(scheduled.activate_at)} · {scheduled.summary.coverage_count} 项原料</small></span><em>定时启用</em>{data.capabilities?.can_activate && <label><input value={cancelReason} maxLength={200} onChange={(event) => setCancelReason(event.target.value)} placeholder="撤销原因（4–200字）" /><button className="secondary-button" type="button" disabled={busy || cancelReason.trim().length < 4} onClick={() => void cancel(false)}>撤销排期</button><button className="secondary-button" type="button" disabled={busy || cancelReason.trim().length < 4} onClick={() => void cancel(true)}>撤销并复制草稿</button></label>}</div>}
    </div></aside></div>}
  </section>;
}

function PublishedBatchDrawer({ batchId, onClose }: { batchId: string; onClose: () => void }) {
  const [sort, setSort] = useState("change");
  const [direction, setDirection] = useState<"ascending" | "descending">("descending");
  useEffect(() => { setSort("change"); setDirection("descending"); }, [batchId]);
  const header = (column: string, label: string) => <th key={column} aria-sort={sort === column ? direction : undefined}><button type="button" className={styles.sortHeading} onClick={() => { setSort(column); setDirection(sort === column ? direction === "ascending" ? "descending" : "ascending" : column === "code" ? "ascending" : "descending"); }}>{label}{sort === column && (direction === "ascending" ? <ArrowUp size={14} /> : <ArrowDown size={14} />)}</button></th>;
  const [detail, setDetail] = useState<ProcurementBatchDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [tab, setTab] = useState<"prices" | "changes">("prices");
  useEffect(() => {
    const controller = new AbortController();
    setDetail(null); setFailed(false);
    fetchProcurementBatch(batchId, controller.signal).then(setDetail).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [batchId]);
  const additions = detail?.comparison?.added_material_ids;
  const priceItems = detail ? sortBatchPrices(detail, sort, direction).filter(item => !additions?.length || additions.includes(item.material_id)) : [];
  return <PriceRecordDrawer fixedBody title={detail ? `价格基线 v${detail.version}` : "价格基线详情"} label="价格基线详情" loading={!detail} failed={failed} onClose={onClose}>
    {detail && <>
      <div className={styles.versionOverview}><VersionSummary comparison={detail.comparison} hideZeroFirst /></div>
      <div className={styles.detailMetrics}><div><span>价格日期</span><strong>{detail.price_date ? formatPriceDate(detail.price_date) : "—"}</strong></div><div><span>启用时间</span><strong>{detail.provenance ? "原表未记录" : formatDateTime(detail.activated_at ?? detail.published_at)}</strong></div><div><span>{additions?.length ? "本次补充" : "原料数量"}</span><strong>{additions?.length || detail.item_count}</strong></div><div><span>版本状态</span><strong>{detail.status === "active" ? "当前生效" : "历史版本"}</strong></div></div>
      <p className={styles.batchMeta}>{detail.provenance ? `历史迁入 · ${detail.provenance.filename} · 迁入操作人 ${detail.provenance.imported_by} · 迁入时间 ${formatDateTime(detail.provenance.imported_at)}；原表未记录历史启用人及逐次修改。` : `${detail.source_name ?? "未记录来源"} · 启用人 ${detail.published_by_name ?? "未记录"}${detail.activation_mode === "scheduled" ? " · 系统定时启用" : ""}`}</p>
      {detail.revision_note && <p className={styles.batchMeta}>{detail.revision_note}</p>}
      {detail.provenance && <p className={styles.batchMeta}>本期已报 {detail.provenance.reported_count} 项 · 本期未报 {detail.item_count-detail.provenance.reported_count} 项（此前有价则沿用，不代表价格未变）</p>}
      <div className={styles.versionTabs} role="tablist" aria-label="版本内容">
        {(["prices", "changes"] as const).map(value => <button key={value} id={`version-tab-${value}`} type="button" role="tab" aria-selected={tab === value} aria-controls={`version-panel-${value}`} tabIndex={tab === value ? 0 : -1} onClick={() => setTab(value)} onKeyDown={event => { if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) { event.preventDefault(); const next = event.key === "Home" ? "prices" : event.key === "End" ? "changes" : tab === "prices" ? "changes" : "prices"; setTab(next); document.getElementById(`version-tab-${next}`)?.focus({ preventScroll: true }); } }}>{value === "prices" ? "价格" : "修改记录"}<span>{value === "prices" ? priceItems.length : detail.changes?.length ?? 0}</span></button>)}
      </div>
      <div className={styles.versionPane} id="version-panel-prices" role="tabpanel" aria-labelledby="version-tab-prices" tabIndex={0} hidden={tab !== "prices"}>
      <div className={styles.changePrices}><table className={styles.table}><thead><tr>{header("code", "原料编号 / 来源")}{header("previous", "上版价格")}{header("current", "本版价格")}{header("change", "涨跌变化")}</tr></thead><tbody>{priceItems.map(item => { const comparison = detail.comparison?.items[item.material_id]; const source=detail.snapshot_sources?.[item.material_id]; return <tr key={item.material_id}><td><strong>{item.code} · {item.unit}</strong><span>{source?.price_date ?? "未定价"}{source?.sheet ? ` · ${source.sheet}!${source.cell ?? "—"}` : ""}</span></td><td>{<Price value={comparison?.previous_raw ?? comparison?.previous}/>}</td><td><strong>{<Price value={source?.raw_price ?? item.latest_price}/>}</strong>{source && source.price_kind!=="number" && source.price_kind!=="missing" && <small>原文异常，不参与精确涨跌</small>}</td><td><Movement value={comparison?.change == null ? null : comparison.change * 100} /></td></tr>; })}</tbody></table></div>
      </div>
      <div className={styles.versionPane} id="version-panel-changes" role="tabpanel" aria-labelledby="version-tab-changes" tabIndex={0} hidden={tab !== "changes"}>
        {!detail.changes?.length ? <EmptyState compact icon={History} title="暂无关联修改记录"/> : <ol className={styles.changeTimeline}>{detail.changes.map(change => <li key={change.id}><div><strong>{updateEventLabel(change.event)}</strong><time>{formatDateTime(change.created_at)}</time></div><p>{change.actor}</p>{change.reason && <p>{change.reason}</p>}<ChangePrices items={change.items ?? []} /></li>)}</ol>}
      </div>
    </>}
  </PriceRecordDrawer>;
}

function ImportPanel({ current, onClose, onImported }: { current: ProcurementUpdate | null; onClose: () => void; onImported: (data: ProcurementOverview) => void }) {
  type ImportRow = { purchaser?:string; code:string; name:string; unit:string; latest_price:string; inventory_quantity?:string; inventory_price?:string; in_transit_price?:string; previous_latest_price?:string };
  const dialog = useRef<HTMLDialogElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const alive = useRef(false);
  const busyRef = useRef(false);
  useEffect(() => {
    const trigger = document.activeElement as HTMLElement | null;
    const element = dialog.current;
    alive.current = true;
    element?.showModal();
    return () => { alive.current = false; element?.close(); trigger?.focus({ preventScroll: true }); };
  }, []);
  const [source, setSource] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(current?.price_date ?? today());
  const [revision, setRevision] = useState({update_id: current?.id ?? null, updated_at: current?.updated_at ?? null});
  const [excelFile,setExcelFile] = useState<File | null>(null);
  const [excel,setExcel] = useState<ExcelPreview | null>(null);
  const [sheet,setSheet] = useState("");
  const [content, setContent] = useState("");
  const [preview, setPreview] = useState<ProcurementImportPreview | null>(null);
  const [importReason, setImportReason] = useState<ReasonSelection>({ selected: "", custom: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [editing, setEditing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [retry, setRetry] = useState(0);
  const [checkedKey, setCheckedKey] = useState("");
  const [saveError, setSaveError] = useState("");
  const checkKey = JSON.stringify([content, effectiveDate, revision]);


  const initial = useRef({ source, effectiveDate });
  const dirty = !!(content.trim() || excelFile || source !== initial.current.source || effectiveDate !== initial.current.effectiveDate || resolveReason(importReason));
  const unsaved = useUnsavedChanges(dirty, busy || checking, "导入文件和修改尚未保存。", "procurement-before-leave");

  const encodeRows = (items: ImportRow[]) => {
    const fields: Array<keyof ImportRow> = ["code", "name", "unit", "latest_price", "purchaser", ...(items.some(row => row.inventory_quantity !== undefined) ? ["inventory_quantity", "inventory_price"] as const : []), "in_transit_price", "previous_latest_price"];
    const labels = {purchaser:"采购员",code:"编号",name:"名称",unit:"单位",latest_price:"行情价格",inventory_quantity:"库存数量",inventory_price:"库存价格",in_transit_price:"在途价格",previous_latest_price:"上次价格"};
    return [fields.map(key => labels[key]), ...items.map(row => fields.map(key => row[key] ?? ""))].map(row => row.map(value => `"${value.replaceAll('"','""')}"`).join(",")).join("\n");
  };
  const loadSelection = async (file: File, selectedSheet: string, date: string) => {
    const result = await previewProcurementExcel(file, selectedSheet, date);
    if (!alive.current) return;
    setExcel(result);
    const items = result.selection?.rows.map(row => ({purchaser:row.purchaser,code:row.code,name:row.name,unit:row.unit,latest_price:row.raw_price,inventory_quantity:row.raw_inventory_quantity,inventory_price:row.raw_inventory_price})) ?? [];
    setRows(items); setContent(encodeRows(items));
  };
  useEffect(() => {
    if (!content.trim() || !effectiveDate || busy) return;
    const controller = new AbortController();
    setChecking(true);
    const timer = window.setTimeout(() => {
      previewProcurementImport(source,effectiveDate,content,controller.signal).then(result => {
        if (controller.signal.aborted) return;
        setPreview(result); setCheckedKey(checkKey); setError("");
        setRows(previous => previous ?? result.rows.map(row => ({purchaser:row.purchaser,code:row.code,name:row.name,unit:row.unit,latest_price:row.raw_values?.latest_price ?? row.latest_price ?? "",inventory_quantity:row.raw_values?.inventory_quantity,inventory_price:row.raw_values?.inventory_price,in_transit_price:row.raw_values?.in_transit_price,previous_latest_price:row.raw_values?.previous_latest_price})));
      }).catch(failure => { if (!controller.signal.aborted) { setPreview(null);setError(failure.message); } }).finally(() => { if (!controller.signal.aborted) setChecking(false); });
    }, 250);
    return () => { controller.abort(); window.clearTimeout(timer); setChecking(false); };
  }, [content,effectiveDate,source,checkKey,busy,retry]);

  const readFile = async (file?: File) => {
    if (!file || busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setSource(file.name); setPreview(null); setExcel(null); setContent(""); setRows(null);setEditing(false);setError("");
    try {
      if (file.name.toLowerCase().endsWith(".xlsx")) {
        setExcelFile(file);
        const result = await previewProcurementExcel(file);
        if (!alive.current) return;
        setExcel(result); setSheet(result.default_sheet);
        const date = result.sheets.find(s => s.name === result.default_sheet)?.dates.at(-1) ?? today();
        setEffectiveDate(date);
        await loadSelection(file,result.default_sheet,date);
      } else { setExcelFile(null); const text = await file.text(); if (alive.current) setContent(text); }
    } catch (failure) { setError(failure instanceof Error ? failure.message : "读取文件失败"); }
    finally { busyRef.current = false; if (alive.current) setBusy(false); }
  };

  const downloadTemplate = async () => {
    setDownloading(true);setDownloadError("");
    try {
      const response = await fetch("/api/workbenches/procurement/import-template");
      if (!response.ok) throw new Error("模板下载失败，请重试");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href=url;link.download="原料价格导入模板.xlsx";document.body.append(link);link.click();link.remove();URL.revokeObjectURL(url);
    } catch (failure) { if(alive.current)setDownloadError(failure instanceof Error ? failure.message : "模板下载失败，请重试"); }
    finally { if(alive.current)setDownloading(false); }
  };

  const confirmImport = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setSaveError("");
    try {
        if (!preview || checkedKey !== checkKey || checking || !resolveReason(importReason)) return;
        await confirmProcurementImport(source, effectiveDate, content, revision, resolveReason(importReason));
        if (!alive.current) return;
        const overview = await fetchProcurementOverviewCompact();
        if (alive.current) onImported(overview);
    } catch (reason) {
      if (!alive.current) return;
      setSaveError(reason instanceof Error ? reason.message : "导入失败");
      setPreview(null);
    } finally { busyRef.current = false; if (alive.current) setBusy(false); }
  };

  const close = async () => { if (!busyRef.current && await unsaved.request()) onClose(); };
  const importRows = rows ?? [];
  const editCell = (index:number, field: "purchaser" | "latest_price" | "inventory_quantity" | "inventory_price", value:string) => {
    const updated = importRows.map((row,position) => position === index ? {...row,[field]:value} : row);
    setRows(updated);setContent(encodeRows(updated));setPreview(null);setError("");
  };
  const changeSelection = async (name:string, date:string) => {
    if (!excelFile || busyRef.current) return;
    busyRef.current=true;setBusy(true);setSheet(name);setEffectiveDate(date);setPreview(null);setRows(null);setContent("");setEditing(false);setError("");
    try { await loadSelection(excelFile,name,date); } catch(failure) { if(alive.current)setError(failure instanceof Error ? failure.message : "读取文件失败"); }
    finally { busyRef.current=false;if(alive.current)setBusy(false); }
  };
  return <dialog ref={dialog} className={`settings-dialog ${styles.materialCreate} ${styles.importPanel}`} data-has-file={!!source} aria-labelledby="import-title" onCancel={event => { event.preventDefault(); close(); }} onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}>
    <header><h2 id="import-title">导入价格</h2><button className="icon-button" type="button" aria-label="关闭导入" disabled={busy} onClick={close}><X size={18} /></button></header>
    <div className={styles.importBody}>
      <input ref={fileInput} hidden type="file" accept=".xlsx,.csv,.txt" disabled={busy} onChange={event => {void readFile(event.target.files?.[0]);event.target.value="";}} />
      {!source ? <div className={styles.importEmpty}>
        <FileUp size={20} aria-hidden="true" />
        <p>选择报表，自动识别库存数量、库存价格和行情价格。</p>
        <div className={styles.importEmptyActions}><button className="primary-button" type="button" onClick={()=>fileInput.current?.click()}>选择文件</button><button className="secondary-button" type="button" disabled={downloading} onClick={()=>void downloadTemplate()}><Download size={14}/>{downloading ? "正在下载…" : "下载 Excel 模板"}</button></div>
        <small>支持 Excel（.xlsx）、CSV、TXT</small>
        {downloadError && <p className={styles.error} role="alert">{downloadError}</p>}
      </div> : <>
      <p className={styles.importIntro}>核对后保存，行情与库存随本轮启用，联动更新产品成本。</p>
      <div className={styles.importFileRow}><FileText size={16} aria-hidden="true" /><span className={styles.importFileName} title={source}>{source}</span><button className={styles.filePicker} type="button" disabled={busy} onClick={()=>fileInput.current?.click()}><FileUp size={14} />更换文件</button></div>
      <div className={styles.importFields}>
        {excel && <div className={styles.importField}><span>工作表</span><WorkbenchOptionMenu label="工作表" disabled={busy} value={sheet} options={excel.sheets.map(item=>({value:item.name,label:item.name}))} onSelect={name=>void changeSelection(name,excel.sheets.find(item=>item.name===name)?.dates.at(-1) ?? "")} /></div>}
        {excel ? <div className={styles.importField}><span>表内价格日期</span><WorkbenchOptionMenu label="表内价格日期" disabled={busy} value={effectiveDate} options={(excel.sheets.find(item=>item.name===sheet)?.dates ?? []).map(value=>({value,label:value}))} onSelect={date=>void changeSelection(sheet,date)} /></div> : <label>价格日期<div className={styles.dateField}><input type="date" disabled={busy} value={effectiveDate} onChange={event=>{setEffectiveDate(event.target.value);setPreview(null);}} /><CalendarDays size={16} /></div></label>}
      </div>

      {error && <p className={styles.error} role="alert">{error}<button type="button" disabled={busy || checking} onClick={()=>{if(excelFile && !rows){if(excel)void changeSelection(sheet,effectiveDate);else void readFile(excelFile);}else setRetry(value=>value+1);}}>重新识别</button></p>}
      {saveError && <p className={styles.error} role="alert">{saveError}<button type="button" disabled={busy} onClick={async()=>{const fresh=await fetchProcurementOverviewCompact();if(!alive.current)return;setRevision({update_id:fresh.current_update?.id??null,updated_at:fresh.current_update?.updated_at??null});setPreview(null);setSaveError("");}}>读取最新本轮</button></p>}
      {(busy || checking) && !importRows.length && <p className={styles.importNote} role="status">{busy ? "正在处理报表…" : "正在校验数据…"}</p>}
      {!!importRows.length && <>
        <div className={styles.importSummary}><strong>{importRows.length} 项原料{editing && " · 编辑中"}</strong><span role="status">{checking ? "正在校验数据…" : preview && checkedKey===checkKey ? `可导入 ${preview.importable_count} · 异常 ${preview.skipped_count}` : "待校验"}</span></div>
        <div className={styles.importTable} tabIndex={0} role="region" aria-label="报表核对明细"><table className={styles.table}><thead><tr><th>原料编号</th><th>采购员</th><th>库存数量</th><th>库存价格</th><th>行情价格</th><th>行情变化</th><th>检查结果</th></tr></thead><tbody>{importRows.map((row,index)=>{const checked=checkedKey===checkKey ? preview?.rows[index] : undefined;return <tr key={index} data-invalid={checked && !checked.importable && !checked.issues.includes("missing_price")}><td><strong>{row.code}</strong></td><td>{editing ? <input className={styles.importPurchaser} aria-label={`${row.code}采购员`} disabled={busy} maxLength={100} value={row.purchaser ?? ""} onChange={event=>editCell(index,"purchaser",event.target.value)}/> : <span className={`${styles.importValue} ${styles.importPurchaser}`} title={row.purchaser || "未填写，使用导入账号"}>{row.purchaser || "—"}</span>}</td>{(["inventory_quantity","inventory_price","latest_price"] as const).map(field=><td key={field}>{editing && (field === "latest_price" || row.inventory_quantity !== undefined) ? <DecimalInput aria-label={`${row.code}${({inventory_quantity:"库存数量",inventory_price:"库存价格",latest_price:"行情价格"})[field]}`} disabled={busy} value={row[field] ?? ""} onChange={event=>editCell(index,field,event.target.value)} /> : <span className={styles.importValue}>{field === "inventory_quantity" ? row[field] ?? "—" : <Price value={field === "inventory_price" && row[field] === "0" ? null : row[field] || null}/>}</span>}</td>)}<td><Movement value={checked?.change == null ? null : checked.change*100}/></td><td>{checked ? checked.issues.length ? checked.issues.map(importIssueLabel).join("、") : "可导入" : "待校验"}</td></tr>;})}</tbody></table></div>
        <p className={styles.importNote}><span>数量 kg · 单价 元/kg（含税）</span><span>行情空白沿用原价；库存价空白或 0 视为缺价。</span></p>
      </>}
      </>}
      {unsaved.confirmation}
    </div>
    {source && <footer className={styles.importActions}>
      {!!importRows.length && <div className={styles.importReason}><ReasonSelect label="录价说明" options={PRICE_REASONS} placeholder="选择录价说明" value={importReason} disabled={busy} onChange={setImportReason}/></div>}
      <button className="secondary-button" type="button" disabled={busy || !importRows.length} onClick={()=>setEditing(value=>!value)}>{editing ? "完成编辑" : "编辑数据"}</button>
      <button className="primary-button" type="button" disabled={busy || checking || checkedKey!==checkKey || !preview || preview.importable_count === 0 || preview.skipped_count > 0 || !effectiveDate || !resolveReason(importReason)} onClick={()=>void confirmImport()}>确认并导入</button>
    </footer>}
  </dialog>;
}

function PublishConfirm({ update, publishing, onClose, onConfirm }: { update: ProcurementUpdate; publishing: boolean; onClose: () => void; onConfirm: (mode: "immediate" | "scheduled", activateAt?: string) => Promise<void> }) {
  const [mode, setMode] = useState<"immediate" | "scheduled">("immediate");
  const [activateAt, setActivateAt] = useState(futureLocalInput());
  const initialTime = useRef(activateAt);
  const unsaved = useUnsavedChanges(mode !== "immediate" || activateAt !== initialTime.current, publishing, "启用方式和时间尚未确认。", "procurement-before-leave");
  const close = async () => { if (await unsaved.request()) onClose(); };
  const counts = summarizeUpdate(update.input_items);
  const risks = update.issues.filter(issue => issue.kind === "price_spike" && issue.status !== "resolved");
  return <div className={styles.confirmLayer} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !publishing) void close(); }}>
    <section onKeyDown={event => {if(event.key === "Escape" && !publishing)void close();else recordDialogKeys(event);}} className={`${styles.confirmDialog} ${styles.publishDialog}`} role="dialog" aria-modal="true" aria-labelledby="publish-confirm-title">
      <div className={styles.panelHeading}><h2 id="publish-confirm-title">启用价格</h2><button className="icon-button" type="button" aria-label="关闭启用确认" ref={focusWithoutScroll} disabled={publishing} onClick={() => void close()}><X size={18} /></button></div>
      <p>价格日期：{formatPriceDate(update.price_date)} · 来源：{update.source_name}</p>
      <div className={styles.publishOverview}>
        <strong>本次调整 {update.input_items.length} 项</strong>
        <p>上涨 {counts.up} 项 · 下降 {counts.down} 项 · <span className={styles.stableText}>持平 {counts.flat} 项</span></p>
        {counts.incomparable > 0 && <p>{counts.incomparable} 项暂无可比较价格，不计入持平。</p>}
        {counts.missing > 0 && <p className={styles.riskText}>{counts.missing} 项缺价</p>}
        <p>{risks.length ? `高波动 ${risks.length} 项，${risks.every(issue => issue.status === "reviewed") ? "均已确认" : "仍有待确认事项"}` : "无高波动"}</p>
        <details className={`${styles.publishDetails} ui-fold`}><summary>查看调整明细</summary><div className={styles.tableWrap}><table className={styles.table}><thead><tr><th>原料</th><th>行情价格</th><th>待启用价</th><th>价格变化</th></tr></thead><tbody>{update.input_items.map(item => <tr key={item.material_id}><td>{item.code}</td><td>{<Price value={item.published_price}/>}</td><td>{<Price value={item.draft_price}/>}</td><td><span className={styles.updateChange}>{item.comparison_basis === "previous_inquiry" && <small>较上期询价</small>}<Movement value={item.change == null ? null : item.change * 100} /></span></td></tr>)}</tbody></table></div></details>
      </div>
      <p>启用后形成包含 <strong>{update.summary.coverage_count} 项原料</strong> 的完整价格基线，未调整原料沿用行情价格。</p>
      {!!update.inventory_items?.length && <details className={`${styles.publishDetails} ui-fold`}><summary>同步库存 {update.inventory_items.length} 项，并更新产品成本</summary><div className={styles.tableWrap}><table className={styles.table}><thead><tr><th>原料</th><th>库存数量（kg）</th><th>含税库存价格</th></tr></thead><tbody>{update.inventory_items.map(item => <tr key={item.material_id}><td>{item.code}</td><td>{item.inventory_quantity}</td><td><Price value={item.inventory_price === "0" ? null : item.inventory_price}/></td></tr>)}</tbody></table></div></details>}
      <div className={styles.activateModes}><button type="button" disabled={publishing} aria-pressed={mode === "immediate"} onClick={() => setMode("immediate")}><strong>立即启用</strong><span>确认后立刻生效</span></button><button type="button" disabled={publishing} aria-pressed={mode === "scheduled"} onClick={() => setMode("scheduled")}><strong>定时启用</strong><span>在指定时间生效</span></button></div>
      {mode === "scheduled" && <><label className={styles.scheduleField}>启用时间<input type="datetime-local" disabled={publishing} value={activateAt} onChange={(event) => setActivateAt(event.target.value)} /></label><p>启用前如价格基线变化，排期会暂停并提示重新核对。</p></>}
      <div className={styles.panelActions}><button className="secondary-button" type="button" disabled={publishing} onClick={() => void close()}>返回台账</button><button className="primary-button" type="button" disabled={publishing || counts.missing > 0 || risks.some(issue => issue.status !== "reviewed") || (mode === "scheduled" && !activateAt)} onClick={() => void onConfirm(mode, mode === "scheduled" ? activateAt : undefined)}>{publishing ? "正在处理" : mode === "scheduled" ? "确认排期" : "确认启用"}</button></div>
      {unsaved.confirmation}
    </section>
  </div>;
}

function Empty({ title, detail }: { title: string; detail: string }) {
  return <EmptyState icon={PackageCheck} className={styles.empty} title={title}>{detail}</EmptyState>;
}

async function publish(update: ProcurementUpdate, baseline_id: string | null, mode: "immediate" | "scheduled", activateAt: string | undefined, onUpdated: (data: ProcurementOverview) => void, onNotice: (message: string) => void) {
  try {
    const result = await publishProcurementUpdate(update.id, { mode, activate_at: activateAt, updated_at: update.updated_at, baseline_id });
    onUpdated(await fetchProcurementOverviewCompact());
    onNotice(mode === "scheduled" ? "本轮价格已安排定时启用。" : `价格基线 v${"version" in result ? result.version : "—"} 已发布并启用。`);
    return true;
  } catch (reason) {
    onNotice(reason instanceof Error ? reason.message : "发布失败");
    return false;
  }
}

function formatPercent(value: number) { return `${value > 0 ? "+" : ""}${value.toFixed(1)}%`; }
function today() { const value = new Date(); return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`; }
function futureLocalInput() { const value = new Date(Date.now() + 60 * 60 * 1000); value.setMinutes(Math.ceil(value.getMinutes() / 5) * 5, 0, 0); return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}T${String(value.getHours()).padStart(2, "0")}:${String(value.getMinutes()).padStart(2, "0")}`; }
function importIssueLabel(issue: string) { return ({ missing_price: "行情沿用", duplicate_code: "重复编码", unit_conflict: "单位冲突", price_spike: "价格波动", invalid_price: "数字格式无效", invalid_identity: "编号或单位不完整", invalid_purchaser: "采购员姓名无效", unknown_code: "未知原料编号" } as Record<string, string>)[issue] ?? issue; }
