import {fetchModules, fetchWorkbenches} from "./api";
import type {AiresultsPage, WorkbenchId} from "./types";

// 提报链接和二维码（?go=ai-results-submit）进入时直接落在 AI成果共享 的申报表；
// 案例库链接（?go=ai-results-cases，企业微信应用菜单用）直接落在案例库；结果发布的通知落在概览（先看获奖名单），终审确定的通知落在成果评审。
export const airesultsQuery = new URLSearchParams(window.location.search);
export const airesultsGo = airesultsQuery.get("go");
export const airesultsLanding = airesultsGo === "ai-results-submit";
const airesultsPages: Partial<Record<string, AiresultsPage>> = { "ai-results-submit": "submit", "ai-results-cases": "cases", "ai-results-awards": "overview", "ai-results-review": "review" };
export const airesultsTarget = airesultsPages[airesultsGo ?? ""];
// 团队工作的通知卡片（?go=team-work&task=…）：落在工作安排，任务由工作台自己打开。
export const workEntry = airesultsGo === "team-work";
// 更新通知的卡片（?go=updates&day=…）：打开更新日志，停在那一天的更新。
export const updateDay = airesultsGo === "updates" ? airesultsQuery.get("day") ?? "" : null;
export const entryWorkbench: WorkbenchId | null = airesultsTarget ? "airesults" : workEntry ? "workmanagement" : null;

/**
 * 从通知卡片或链接直接进工作台时，模块和工作台列表跟登录信息同时读，不再等登录信息回来。
 * 能不能看仍由服务端判断，主界面也照旧等权限到齐才显示；每样只用一次，没读到就按原来的方式再读。
 */
const reads = {modules: fetchModules, workbenches: fetchWorkbenches};
type Reads = typeof reads;
type Early = {[K in keyof Reads]?: ReturnType<Reads[K]>};
let early: Early = {};

export function readEntryEarly() {
  early = {modules: fetchModules(), workbenches: fetchWorkbenches()};
  for (const read of Object.values(early)) read.catch(() => {/* 用到时再读 */});
}

export function readOnce<K extends keyof Reads>(key: K, signal: AbortSignal) {
  type Result = Awaited<ReturnType<Reads[K]>>;
  const again = () => reads[key](signal) as Promise<Result>;
  const ready = early[key] as Promise<Result> | undefined;
  delete early[key];
  return ready ? ready.catch(again) : again();
}
