// 团队工作的统计口径：概览页和工作台首页面板共用，改口径只改这里。日期一律按北京时间的日历日（YYYY-MM-DD）。
export type ProgressTask = {id: string; title: string; stage: string; due: string; priority: string; projectId?: string; completedAt?: string; followUp?: string; canReview?: boolean; needsOwner?: boolean};
export type Project = {id: string; name: string; ownerUserId?: string; owner: string; ownerAvatarId?: number | null; start: string; end: string; ended: boolean; revision: number; canEdit?: boolean};
export type TrendDay = {date: string; index: number; plan: number; actual: number | null; finished: number; weekend: boolean};
export type TodoKind = "assign" | "overdue" | "today" | "review";
export type TodoItem<T> = {task: T; kind: TodoKind; late: number; urgent: boolean};
export type ProjectRing<T> = {project: Project; done: number; late: number; later: number; total: number; daysLeft: number; tasks: T[]};
export type DueDay<T> = {date: string; tasks: T[]};

const beijing = new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit"});
export const beijingDay = (moment: Date | string) => beijing.format(typeof moment === "string" ? new Date(moment) : moment);
export const addDays = (date: string, count: number) => new Date(Date.parse(date) + count * 86400000).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
/** 周一为 0，周日为 6。 */
export const weekdayOf = (date: string) => (new Date(date).getUTCDay() + 6) % 7;
export const mondayOf = (date: string) => addDays(date, -weekdayOf(date));
export const shortDate = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`;
/** 「重要且紧急」和「紧急不重要」算紧急；「高」是旧数据的写法。 */
export const isUrgent = (task: {priority: string}) => ["重要且紧急", "紧急不重要", "高"].includes(task.priority);

/** 截止时间筛选分组：今天、本周等边界统一按北京时间业务日。 */
export function dueGroup(due: string, now: Date = new Date()): string {
  if (!due) return '无日期';
  const today = beijingDay(now);
  if (due < today) return '逾期';
  if (due === today) return '今天到期';
  if (due === addDays(today, 1)) return '明天到期';
  if (due <= addDays(today, 7)) return '未来 7 天';
  return due <= addDays(today, 30) ? '未来 30 天' : '更晚';
}
export function matchesDueFilter(due: string, choices: string[], now: Date = new Date()): boolean {
  if (!choices.length || choices.includes(dueGroup(due, now))) return true;
  if (!due || !choices.includes('本周到期')) return false;
  const monday = mondayOf(beijingDay(now));
  return monday <= due && due <= addDays(monday, 6);
}
export const isTaskOverdue = (task: {stage: string; due?: string}, now: Date = new Date()) =>
  Boolean(task.due) && task.stage !== '已完成' && task.due! < beijingDay(now);
/** 卡片最近完成节点的日期标签：今天、昨天按北京时间业务日判断。 */
export function latestDueLabel(due: string, now: Date = new Date()): string {
  const today = beijingDay(now);
  return due === today ? '今天' : due === addDays(today, -1) ? '昨天' : shortDate(due);
}
const isDone = (task: ProgressTask) => task.stage === "已完成";

const TODO_ORDER: TodoKind[] = ["assign", "overdue", "today", "review"];
/** 今天要处理：负责人离职要重新指派、逾期、今天到期、等你验收，同一件只出现一次。 */
export function todoItems<T extends ProgressTask>(tasks: T[], today: string): TodoItem<T>[] {
  return tasks.flatMap((task): TodoItem<T>[] => {
    if (isDone(task)) return [];
    const urgent = isUrgent(task);
    if (task.needsOwner) return [{task, kind: "assign", late: 0, urgent}];
    if (task.stage === "待验收") return task.canReview ? [{task, kind: "review", late: 0, urgent}] : [];
    if (!task.due || task.due > today) return [];
    return [{task, kind: task.due < today ? "overdue" : "today", late: daysBetween(task.due, today), urgent}];
  }).sort((a, b) => TODO_ORDER.indexOf(a.kind) - TODO_ORDER.indexOf(b.kind)
    || (a.kind === "today" ? Number(b.urgent) - Number(a.urgent) : (a.task.due || "9999").localeCompare(b.task.due || "9999"))
    || a.task.title.localeCompare(b.task.title, "zh-CN"));
}

/** 下周到期：没完成的任务，待验收也算。周六、周日有任务才列出来。 */
export function nextWeekDue<T extends ProgressTask>(tasks: T[], today: string): {monday: string; count: number; days: DueDay<T>[]} {
  const monday = addDays(mondayOf(today), 7);
  const days = Array.from({length: 7}, (_, index) => {
    const date = addDays(monday, index);
    return {date, tasks: tasks.filter(task => task.due === date && !isDone(task))};
  }).filter((day, index) => index < 5 || day.tasks.length > 0);
  return {monday, count: days.reduce((sum, day) => sum + day.tasks.length, 0), days};
}

/** 每个进行中项目的完成情况。差得最多的在前，其次是结束最早的。 */
export function projectRings<T extends ProgressTask>(tasks: T[], projects: Project[], today: string): ProjectRing<T>[] {
  return projects.filter(project => !project.ended).map(project => {
    const own = tasks.filter(task => task.projectId === project.id);
    const done = own.filter(isDone).length;
    const late = own.filter(task => !isDone(task) && task.due && task.due <= today).length;
    return {project, done, late, later: own.length - done - late, total: own.length, daysLeft: daysBetween(today, project.end), tasks: own};
  }).sort((a, b) => b.late - a.late || a.project.end.localeCompare(b.project.end) || a.project.name.localeCompare(b.project.name, "zh-CN"));
}

/** 项目进度的一行。下一步：没完成里截止最早的，同一天紧急的在前，再按开始日期；没定日期的排最后。 */
export function projectSummary<T extends ProgressTask & {start?: string}>(project: Project, tasks: T[], today: string) {
  const own = tasks.filter(task => task.projectId === project.id);
  const [next, ...others] = own.filter(task => !isDone(task)).sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999")
    || Number(isUrgent(b)) - Number(isUrgent(a)) || (a.start || "9999").localeCompare(b.start || "9999") || a.title.localeCompare(b.title, "zh-CN"));
  const finished = own.filter(isDone).sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? ""));
  return {project, total: own.length, done: finished.length, late: own.filter(task => !isDone(task) && task.due && task.due <= today).length, next: next as T | undefined, others, finished};
}
/** 时间条在显示范围里的位置（百分比），包含截止当天；完全在范围外时返回 null。 */
export function timeBar(from: string, weeks: number, start: string, end: string) {
  const days = weeks * 7, first = daysBetween(from, start), last = daysBetween(from, end) + 1;
  if (last <= 0 || first >= days || last <= first) return null;
  const left = Math.max(0, first), right = Math.min(days, last);
  return {left: left / days * 100, width: (right - left) / days * 100, cutStart: first < 0, cutEnd: last > days};
}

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

export function teamProgress<T extends ProgressTask>(tasks: T[], projects: Project[], now = new Date()) {
  const today = beijingDay(now);
  return {today, trend: teamTrend(tasks, projects, today), todo: todoItems(tasks, today), rings: projectRings(tasks, projects, today), nextWeek: nextWeekDue(tasks, today)};
}
export type TeamProgress<T extends ProgressTask> = ReturnType<typeof teamProgress<T>>;
/** 进展曲线左侧刻度：最大刻度取到 5 的倍数（16 到 20，21 到 25）；件数多时中间的刻度隔得更开。 */
export function trendTicks(top:number) {
 const ceiling=Math.max(5,Math.ceil(top/5)*5),step=ceiling<=5?1:[5,10,20,50,100,200,500].find(size=>ceiling/size<=8)??Math.ceil(ceiling/40)*5;
 const ticks=Array.from({length:Math.ceil(ceiling/step)},(_,index)=>index*step).filter(value=>ceiling-value>step*.6);
 return [...ticks,ceiling];
}
