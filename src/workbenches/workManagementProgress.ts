// 团队工作的统计口径：概览和周报共用，改口径只改这里。日期一律按北京时间的日历日（YYYY-MM-DD）。
import type {ProjectColor, ProjectIcon} from "../types";
export type ProgressTask = {id: string; title: string; stage: string; due: string; priority: string; projectId?: string; completedAt?: string; followUp?: string; canReview?: boolean; needsOwner?: boolean};
export type Project = {id: string; name: string; ownerUserId?: string; owner: string; ownerAvatarId?: number | null; start: string; end: string; ended: boolean; revision: number; canEdit?: boolean; icon?: ProjectIcon; color?: ProjectColor};
export type TrendDay = {date: string; index: number; plan: number; actual: number | null; finished: number; weekend: boolean};
const beijing = new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit"});
export const beijingDay = (moment: Date | string) => beijing.format(typeof moment === "string" ? new Date(moment) : moment);
export const addDays = (date: string, count: number) => new Date(Date.parse(date) + count * 86400000).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
/** 周一为 0，周日为 6。 */
export const weekdayOf = (date: string) => (new Date(date).getUTCDay() + 6) % 7;
export const mondayOf = (date: string) => addDays(date, -weekdayOf(date));
/** 「重要且紧急」和「紧急不重要」算紧急；「高」是旧数据的写法。 */
export const isUrgent = (task: {priority: string}) => ["重要且紧急", "紧急不重要", "高"].includes(task.priority);

export const isTaskOverdue = (task: {stage: string; due?: string}, now: Date = new Date()) =>
  Boolean(task.due) && task.stage !== '已完成' && task.due! < beijingDay(now);
const isDone = (task: ProgressTask) => task.stage === "已完成";

/**
 * 团队进展。范围：没结束的项目里的全部任务，加上没归项目、并且还没完成或在曲线日期内完成的任务。
 * 曲线从上周一到下周五；没有完成时间的旧任务计入完成总数，按起点计算。
 */
export function teamTrend(tasks: ProgressTask[], projects: Project[], today: string) {
  const from = addDays(mondayOf(today), -7);
  const active = new Set(projects.filter(project => !project.ended).map(project => project.id));
  const known = new Set(projects.map(project => project.id));
  const doneOn = (task: ProgressTask) => task.completedAt ? beijingDay(task.completedAt) : "";
  const scope = tasks.filter(task => task.projectId && known.has(task.projectId) ? active.has(task.projectId) : !isDone(task) || doneOn(task) >= from);
  const finished = scope.filter(isDone);
  const days: TrendDay[] = Array.from({length: 19}, (_, index) => {
    const date = addDays(from, index);
    return {
      date, index, weekend: weekdayOf(date) > 4,
      plan: scope.filter(task => task.due && task.due <= date).length,
      actual: date > today ? null : finished.filter(task => doneOn(task) <= date).length,
      finished: finished.filter(task => doneOn(task) === date).length,
    };
  });
  const expected = scope.filter(task => task.due && task.due <= today).length;
  return {
    days, todayIndex: daysBetween(from, today), done: finished.length, total: scope.length, expected,
    behind: Math.max(0, expected - finished.length), undated: finished.filter(task => !task.completedAt).length,
    hasDue: scope.some(task => task.due),
  };
}
export type TeamTrend = ReturnType<typeof teamTrend>;

type BriefTask = ProgressTask & {owner?: string; ownerUserId?: string; department?: string; needsOwner?: boolean; ownerLeft?: boolean};
const byDue = (a: ProgressTask, b: ProgressTask) => (a.due || "9999").localeCompare(b.due || "9999") || a.title.localeCompare(b.title, "zh-CN");
/** 超期：过了截止、还没交上来。已经提交验收的不算。 */
export const isLate = (task: ProgressTask, today: string) => !isDone(task) && task.stage !== "待验收" && Boolean(task.due) && task.due < today;
/** 「差几件」：到今天该做完、还没做完的，含待验收。 */
export const isBehind = (task: ProgressTask, today: string) => !isDone(task) && Boolean(task.due) && task.due <= today;
export type ProjectBrief<T> = {project: Project; tasks: T[]; done: number; behind: number; total: number; /** 今天走到时间条的百分之几 */ at: number};
export type Stuck<T> = {kind: "late" | "review" | "next"; task: T};
/** 卡在哪一件：超期最久的，其次等我验收的，再其次下一件要做的。 */
export function stuckOf<T extends BriefTask>(tasks: T[], today: string): Stuck<T> | undefined {
  const open = tasks.filter(task => !isDone(task)).sort(byDue);
  const late = open.find(task => isLate(task, today)), review = open.find(task => task.stage === "待验收" && task.canReview && task.due && task.due <= today);
  const next = open.find(task => task.stage !== "待验收" && task.due);
  return late ? {kind: "late", task: late} : review ? {kind: "review", task: review} : next && {kind: "next", task: next};
}
/** 概览页的数字。范围：没结束的项目里的全部任务，加上没归项目、还没完成或从上周一起完成的任务。 */
export function briefOf<T extends BriefTask>(tasks: T[], projects: Project[], today: string) {
  const active = new Set(projects.filter(project => !project.ended).map(project => project.id)), known = new Set(projects.map(project => project.id));
  const from = addDays(mondayOf(today), -7), week = addDays(today, 6);
  const scope = tasks.filter(task => task.projectId && known.has(task.projectId) ? active.has(task.projectId) : !isDone(task) || Boolean(task.completedAt) && beijingDay(task.completedAt!) >= from);
  const open = scope.filter(task => !isDone(task)).sort(byDue), doing = open.filter(task => task.stage !== "待验收");
  return {
    scope, open, done: scope.length - open.length, behind: open.filter(task => isBehind(task, today)).length, late: open.filter(task => isLate(task, today)),
    dueToday: doing.filter(task => task.due === today), dueWeek: open.filter(task => task.due > today && task.due <= week), ahead: doing.filter(task => task.due > today), undated: doing.filter(task => !task.due),
    review: open.filter(task => task.stage === "待验收"), toReview: open.filter(task => task.stage === "待验收" && task.canReview), nobody: open.filter(task => task.needsOwner || task.ownerLeft),
    projects: projects.filter(project => !project.ended).map((project): ProjectBrief<T> => {
      const own = tasks.filter(task => task.projectId === project.id), days = daysBetween(project.start, project.end) + 1, passed = daysBetween(project.start, today) + .5;
      return {project, tasks: own, done: own.filter(isDone).length, behind: own.filter(task => isBehind(task, today)).length, total: own.length, at: Math.max(0, Math.min(100, passed / days * 100))};
    }).sort((a, b) => b.behind - a.behind || Number(!a.total) - Number(!b.total) || a.project.end.localeCompare(b.project.end) || a.project.name.localeCompare(b.project.name, "zh-CN")),
  };
}
/** 每个部门一行，差得最多的在前。 */
export function unitsOf<T extends BriefTask>(scope: T[], today: string) {
  const week = addDays(today, 6);
  return [...new Set(scope.map(task => task.department ?? ""))].filter(Boolean).map(name => {
    const own = scope.filter(task => task.department === name), open = own.filter(task => !isDone(task)).sort(byDue), late = open.filter(task => isLate(task, today));
    return {name, total: own.length, done: own.length - open.length, behind: open.filter(task => isBehind(task, today)).length, late: late.length, week: open.filter(task => task.due >= today && task.due <= week).length, oldest: late[0] as T | undefined};
  }).sort((a, b) => b.behind - a.behind || b.total - a.total || a.name.localeCompare(b.name, "zh-CN"));
}
export type UnitBrief<T extends BriefTask> = ReturnType<typeof unitsOf<T>>[number];
