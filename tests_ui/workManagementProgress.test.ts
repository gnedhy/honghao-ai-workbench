import assert from "node:assert/strict";
import test from "node:test";
import {beijingDay, dueGroup, isTaskOverdue, latestDueLabel, matchesDueFilter, projectSummary, teamProgress, timeBar, trendTicks, type ProgressTask, type Project} from "../src/workbenches/workManagementProgress.ts";

const now = new Date("2026-12-25T07:00:00Z");
const project = (id: string, end: string, ended = false): Project => ({id, name: id, owner: "", start: "2026-12-01", end, ended, revision: 1});
let count = 0;
const task = (over: Partial<ProgressTask>): ProgressTask => ({id: String(++count), title: "任务" + count, stage: "待执行", due: "", priority: "重要不紧急", ...over});
const done = (due: string, at?: string, over: Partial<ProgressTask> = {}) => task({stage: "已完成", due, completedAt: at, ...over});

test("scope counts running projects and recent loose work, never ended projects or old loose work", () => {
  const {trend} = teamProgress([
    done("2026-12-01", "2026-12-02T02:00:00Z", {projectId: "a"}), task({projectId: "a"}), task({projectId: "ended", due: "2026-12-20"}),
    task({due: "2026-12-25"}), done("2026-12-14", "2026-12-14T02:00:00Z"), done("2026-12-01", "2026-12-02T02:00:00Z"), done("2026-12-01"),
  ], [project("a", "2026-12-31"), project("ended", "2026-12-20", true)], now);
  assert.deepEqual([trend.done, trend.total, trend.expected, trend.behind], [2, 4, 3, 1]);
});

test("the curve runs from last Monday to next Friday and old finished work sits at the start", () => {
  const {trend} = teamProgress([
    done("2026-12-10", undefined, {projectId: "a"}), done("2026-12-22", "2026-12-22T16:30:00Z", {projectId: "a"}), task({projectId: "a", due: "2026-12-24"}), task({projectId: "a", due: "2026-12-28"}),
  ], [project("a", "2026-12-31")], now);
  assert.equal(trend.days[0].date, "2026-12-14"); assert.equal(trend.days.at(-1)!.date, "2027-01-01"); assert.equal(trend.days[trend.todayIndex].date, "2026-12-25");
  assert.equal(trend.undated, 1); assert.equal(trend.days[0].actual, 1);
  // 北京时间 12/23 凌晨完成的，算在 23 日。
  assert.deepEqual(trend.days.filter(day => day.finished).map(day => [day.date, day.actual]), [["2026-12-23", 2]]);
  assert.equal(trend.days[trend.todayIndex + 1].actual, null); assert.equal(trend.days.at(-1)!.plan, 4);
  assert.equal(trend.behind, trend.days[trend.todayIndex].plan - trend.days[trend.todayIndex].actual!);
});

test("being ahead of plan is never negative", () => {
  const {trend} = teamProgress([done("2026-12-31", "2026-12-24T02:00:00Z"), done("", "2026-12-24T02:00:00Z")], [], now);
  assert.deepEqual([trend.expected, trend.done, trend.behind], [0, 2, 0]);
});

test("each task shows once in today's list, reviews only for those who can review, leavers' tasks first", () => {
  const list = [
    task({id: "today", due: "2026-12-25"}), task({id: "urgent", due: "2026-12-25", priority: "紧急不重要"}), task({id: "late1", due: "2026-12-24"}),
    task({id: "late3", due: "2026-12-22", stage: "待跟进"}), task({id: "review", due: "2026-12-20", stage: "待验收", canReview: true}), task({id: "others-review", due: "2026-12-20", stage: "待验收"}), task({id: "left", stage: "处理中", needsOwner: true}), task({id: "later", due: "2026-12-26"}), done("2026-12-20"),
  ];
  assert.deepEqual(teamProgress(list, [], now).todo.map(item => [item.task.id, item.kind, item.late]),
    [["left", "assign", 0], ["late3", "overdue", 3], ["late1", "overdue", 1], ["urgent", "today", 0], ["today", "today", 0], ["review", "review", 0]]);
});

test("ring parts add up and next week lists weekends only when used", () => {
  const list = [done("2026-12-20", undefined, {projectId: "a"}), task({projectId: "a", due: "2026-12-25"}), task({projectId: "a"}), task({projectId: "a", due: "2026-12-28", stage: "待验收"}), task({due: "2027-01-02"})];
  const result = teamProgress(list, [project("b", "2026-12-26"), project("a", "2026-12-31"), project("x", "2026-12-01", true)], now);
  assert.deepEqual(result.rings.map(ring => [ring.project.id, ring.done, ring.late, ring.later, ring.total, ring.daysLeft]), [["a", 1, 1, 2, 4, 6], ["b", 0, 0, 0, 0, 1]]);
  assert.deepEqual([result.nextWeek.monday, result.nextWeek.count], ["2026-12-28", 2]);
  assert.deepEqual(result.nextWeek.days.map(day => day.tasks.length), [1, 0, 0, 0, 0, 1]);
  assert.equal(beijingDay("2026-12-25T16:00:00Z"), "2026-12-26");
});

test("a project's next step is the earliest open task and the parts add up", () => {
  const own = (over: Partial<ProgressTask>) => task({projectId: "a", ...over});
  const list = [own({id: "none"}), own({id: "normal", due: "2026-12-24"}), own({id: "urgent", due: "2026-12-24", priority: "重要且紧急"}), done("2026-12-20", undefined, {projectId: "a"}), task({due: "2026-12-01"})];
  const first = projectSummary(project("a", "2026-12-31"), list, "2026-12-25");
  assert.deepEqual([first.next!.id, first.others.map(item => item.id), first.done, first.total, first.late], ["urgent", ["normal", "none"], 1, 4, 2]);
  const after = projectSummary(project("a", "2026-12-31"), list.map(item => item.id === "urgent" ? {...item, stage: "已完成"} : item), "2026-12-25");
  assert.deepEqual([after.next!.id, after.done], ["normal", 2]);
  assert.equal(projectSummary(project("b", "2026-12-31"), list, "2026-12-25").next, undefined);
});

test("time bars include the last day and are cut at the edges of the range", () => {
  const day = 100 / 56, near = (bar: ReturnType<typeof timeBar>, left: number, width: number) => assert.ok(bar && Math.abs(bar.left - left * day) < 1e-9 && Math.abs(bar.width - width * day) < 1e-9, JSON.stringify(bar));
  near(timeBar("2026-12-07", 8, "2026-12-07", "2026-12-07"), 0, 1);
  near(timeBar("2026-12-07", 8, "2026-12-27", "2027-01-04"), 20, 9);
  near(timeBar("2026-12-07", 8, "2027-01-31", "2027-01-31"), 55, 1);
  const cut = timeBar("2026-12-07", 8, "2026-12-01", "2027-02-10"); near(cut, 0, 56); assert.deepEqual([cut!.cutStart, cut!.cutEnd], [true, true]);
  assert.equal(timeBar("2026-12-07", 8, "2026-12-01", "2026-12-06"), null); assert.equal(timeBar("2026-12-07", 8, "2027-02-01", "2027-02-02"), null);
});

test("the chart's top tick is the next multiple of five", () => {
  assert.deepEqual([1, 5, 6, 16, 20, 21, 47].map(top => trendTicks(top).at(-1)), [5, 5, 10, 20, 20, 25, 50]);
  assert.deepEqual(trendTicks(16), [0, 5, 10, 15, 20]);
  assert.deepEqual(trendTicks(43), [0, 10, 20, 30, 45]);
  assert.ok(trendTicks(9999).length <= 9);
});

test("UTC browser moments near midnight use the Beijing business day for labels, overdue and due filters", () => {
  // 浏览器在 UTC 时区：此刻 UTC 日期是 12-26，北京时间已经是 12-27 00:30。
  const moment = new Date("2026-12-26T16:30:00.000Z");
  assert.equal(moment.getUTCFullYear() + "-" + String(moment.getUTCMonth() + 1).padStart(2, "0") + "-" + String(moment.getUTCDate()).padStart(2, "0"), "2026-12-26");
  assert.equal(beijingDay(moment), "2026-12-27");
  assert.equal(latestDueLabel("2026-12-27", moment), "今天");
  assert.equal(latestDueLabel("2026-12-26", moment), "昨天");
  assert.equal(latestDueLabel("2026-12-25", moment), "12/25");
  assert.equal(isTaskOverdue(task({due: "2026-12-27"}), moment), false);
  assert.equal(isTaskOverdue(task({due: "2026-12-26"}), moment), true);
  assert.equal(isTaskOverdue(done("2026-12-26"), moment), false);
  assert.equal(dueGroup("2026-12-26", moment), "逾期");
  assert.equal(dueGroup("2026-12-27", moment), "今天到期");
  assert.equal(dueGroup("2026-12-28", moment), "明天到期");
  assert.equal(dueGroup("2027-01-03", moment), "未来 7 天");
  assert.equal(dueGroup("2027-01-04", moment), "未来 30 天");
  assert.equal(dueGroup("2027-01-26", moment), "未来 30 天");
  assert.equal(dueGroup("2027-01-27", moment), "更晚");
  // 北京 2026-12-27 是周日，本周一到周日是 2026-12-21..2026-12-27，下周一是 2026-12-28。
  assert.equal(matchesDueFilter("2026-12-21", ["本周到期"], moment), true);
  assert.equal(matchesDueFilter("2026-12-27", ["本周到期"], moment), true);
  assert.equal(matchesDueFilter("2026-12-28", ["本周到期"], moment), false);
  assert.equal(matchesDueFilter("2026-12-26", ["逾期"], moment), true);
  assert.equal(matchesDueFilter("2026-12-27", ["逾期"], moment), false);
  assert.equal(matchesDueFilter("", ["逾期"], moment), false);
});

test("UTC offset timezones still agree on the same Beijing business day across month boundary", () => {
  // UTC 2026-12-31 16:30 = 北京 2027-01-01 00:30。
  const moment = new Date("2026-12-31T16:30:00.000Z");
  assert.equal(beijingDay(moment), "2027-01-01");
  assert.equal(latestDueLabel("2027-01-01", moment), "今天");
  assert.equal(latestDueLabel("2026-12-31", moment), "昨天");
  assert.equal(isTaskOverdue(task({due: "2026-12-31"}), moment), true);
  assert.equal(isTaskOverdue(task({due: "2027-01-01"}), moment), false);
  assert.equal(dueGroup("2027-01-01", moment), "今天到期");
});