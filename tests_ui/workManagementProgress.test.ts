import assert from "node:assert/strict";
import test from "node:test";
import {beijingDay, briefOf, isTaskOverdue, stuckOf, teamTrend, unitsOf, type ProgressTask, type Project} from "../src/workbenches/workManagementProgress.ts";

const project = (id: string, end: string, ended = false): Project => ({id, name: id, owner: "", start: "2026-12-01", end, ended, revision: 1});
let count = 0;
const task = (over: Partial<ProgressTask>): ProgressTask => ({id: String(++count), title: "任务" + count, stage: "待执行", due: "", priority: "重要不紧急", ...over});
const done = (due: string, at?: string, over: Partial<ProgressTask> = {}) => task({stage: "已完成", due, completedAt: at, ...over});

test("scope counts running projects and recent loose work, never ended projects or old loose work", () => {
  const trend = teamTrend([
    done("2026-12-01", "2026-12-02T02:00:00Z", {projectId: "a"}), task({projectId: "a"}), task({projectId: "ended", due: "2026-12-20"}),
    task({due: "2026-12-25"}), done("2026-12-14", "2026-12-14T02:00:00Z"), done("2026-12-01", "2026-12-02T02:00:00Z"), done("2026-12-01"),
  ], [project("a", "2026-12-31"), project("ended", "2026-12-20", true)], "2026-12-25");
  assert.deepEqual([trend.done, trend.total, trend.expected, trend.behind], [2, 4, 3, 1]);
});

test("the curve runs from last Monday to next Friday and old finished work sits at the start", () => {
  const trend = teamTrend([
    done("2026-12-10", undefined, {projectId: "a"}), done("2026-12-22", "2026-12-22T16:30:00Z", {projectId: "a"}), task({projectId: "a", due: "2026-12-24"}), task({projectId: "a", due: "2026-12-28"}),
  ], [project("a", "2026-12-31")], "2026-12-25");
  assert.equal(trend.days[0].date, "2026-12-14"); assert.equal(trend.days.at(-1)!.date, "2027-01-01"); assert.equal(trend.days[trend.todayIndex].date, "2026-12-25");
  assert.equal(trend.undated, 1); assert.equal(trend.days[0].actual, 1);
  // 北京时间 12/23 凌晨完成的，算在 23 日。
  assert.deepEqual(trend.days.filter(day => day.finished).map(day => [day.date, day.actual]), [["2026-12-23", 2]]);
  assert.equal(trend.days[trend.todayIndex + 1].actual, null); assert.equal(trend.days.at(-1)!.plan, 4);
  assert.equal(trend.behind, trend.days[trend.todayIndex].plan - trend.days[trend.todayIndex].actual!);
});

test("being ahead of plan is never negative", () => {
  const trend = teamTrend([done("2026-12-31", "2026-12-24T02:00:00Z"), done("", "2026-12-24T02:00:00Z")], [], "2026-12-25");
  assert.deepEqual([trend.expected, trend.done, trend.behind], [0, 2, 0]);
});

test("UTC browser moments near midnight use the Beijing business day for the overdue check", () => {
  // 浏览器在 UTC 时区：此刻 UTC 日期是 12-26，北京时间已经是 12-27 00:30。
  const moment = new Date("2026-12-26T16:30:00.000Z");
  assert.equal(moment.getUTCFullYear() + "-" + String(moment.getUTCMonth() + 1).padStart(2, "0") + "-" + String(moment.getUTCDate()).padStart(2, "0"), "2026-12-26");
  assert.equal(beijingDay(moment), "2026-12-27");
  assert.equal(isTaskOverdue(task({due: "2026-12-27"}), moment), false);
  assert.equal(isTaskOverdue(task({due: "2026-12-26"}), moment), true);
  assert.equal(isTaskOverdue(done("2026-12-26"), moment), false);
});

test("UTC offset timezones still agree on the same Beijing business day across month boundary", () => {
  // UTC 2026-12-31 16:30 = 北京 2027-01-01 00:30。
  const moment = new Date("2026-12-31T16:30:00.000Z");
  assert.equal(beijingDay(moment), "2027-01-01");
  assert.equal(isTaskOverdue(task({due: "2026-12-31"}), moment), true);
  assert.equal(isTaskOverdue(task({due: "2027-01-01"}), moment), false);
});

test("the overview keeps late, due and review work apart and names what a project is stuck on", () => {
  const own = (over: Partial<ProgressTask> & {department?: string}) => ({...task(over), department: over.department ?? "一组"}), day = "2026-12-25";
  const rows = [
    own({title: "超期", due: "2026-12-23", projectId: "a"}), own({title: "今天", due: day}), own({title: "后天", due: "2026-12-27", projectId: "b"}),
    own({title: "待审", stage: "待验收", due: "2026-12-24", canReview: true, projectId: "b"}), own({title: "没日期", department: "二组"}),
    own({title: "做完", stage: "已完成", due: "2026-12-20", completedAt: "2026-12-20T02:00:00Z", projectId: "a"}), own({title: "已结束项目", due: "2026-12-01", projectId: "old"}),
  ];
  const brief = briefOf(rows, [project("a", "2026-12-31"), {...project("b", "2027-01-10"), start: "2026-12-28"}, project("c", "2027-01-20"), project("old", "2026-12-10", true)], day);
  assert.deepEqual([brief.done, brief.behind], [1, 3]);
  assert.deepEqual([brief.late, brief.dueToday, brief.dueWeek, brief.toReview, brief.undated].map(list => list.map(row => row.title)), [["超期"], ["今天"], ["后天"], ["待审"], ["没日期"]]);
  assert.deepEqual(brief.projects.map(item => [item.project.id, item.behind, stuckOf(item.tasks, day)?.kind]), [["a", 1, "late"], ["b", 1, "review"], ["c", 0, undefined]]);
  assert.equal(brief.projects[1].at, 0); assert.ok(brief.projects[0].at > 78 && brief.projects[0].at < 80);
  assert.deepEqual(unitsOf(brief.scope, day).map(item => [item.name, item.behind, item.total, item.late]), [["一组", 3, 5, 1], ["二组", 0, 1, 0]]);
});
