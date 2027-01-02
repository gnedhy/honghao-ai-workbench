/** 每天的更新按 PR 分组：title 概括这次更新，items 是具体改动（[小标题, 说明...]）。
 *  by 是更新人；别人开发、更新人审批发布时，dev 写开发人。
 *  merged_at 不写进仓库，由打包时按 git 记录里 PR 的合并时间补上。 */
export type ChangelogGroup = {pr?:number;by?:string;dev?:string;/** 测试的人，较早的版本没有 */test?:string;title:string;items:string[][];merged_at?:string};
/** version 是当天对应的系统版本，从 1.0.0 开始写。 */
export type ChangelogEntry = {date:string;label:string;version?:string;groups:ChangelogGroup[]};

export function authorIds(entries: ChangelogEntry[]) {
  const ids = entries.flatMap(({groups}) => groups.flatMap(group => [group.by, group.dev, group.test]));
  return [...new Set(ids.filter((id): id is string => !!id))];
}

const clock = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});

/** 合并时间按北京时间显示；不在当天合并的带上月日。 */
export function mergedAt(iso:string,date:string) {
  const part = Object.fromEntries(clock.formatToParts(new Date(iso)).map(p => [p.type,p.value]));
  const time = `${part.hour}:${part.minute}`;
  return `${part.year}-${part.month}-${part.day}`===date ? time : `${part.month}-${part.day} ${time}`;
}

/** 还没合并的排最上面，已合并的按合并时间从新到旧，没有 PR 的老记录保持原顺序。 */
export function ordered(groups:ChangelogGroup[]) {
  const pending = groups.filter(g => g.pr && !g.merged_at);
  const timed = groups.filter(g => g.merged_at).sort((a,b) => Date.parse(b.merged_at!)-Date.parse(a.merged_at!));
  return [...pending,...timed,...groups.filter(g => !g.pr && !g.merged_at)];
}
