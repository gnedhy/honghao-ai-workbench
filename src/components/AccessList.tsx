import { CircleCheck, Plus } from "lucide-react";
import { WORK_ROLE_LABELS, type AccessLevel, type AccessScope, type ModuleId, type ModuleVisibility, type WorkbenchId } from "../types";
import { mcpScopes } from "../moduleAccess";

// 「我的账号」的功能权限列表；用户管理的「确认权限」弹窗复用它，并给每格加上改动标记。
// AI成果共享的级别是业务角色：2 能进去查看和提报，3 评审，4 管理。
export const KNOWLEDGE_LEVELS: Record<number, string> = { 2: "查看", 3: "编辑", 4: "管理" };
export const AIRESULTS_ROLES: Record<number, string> = { 2: "提报", 3: "评审", 4: "管理" };

export type AccessItem = { id: string; name: string; on: boolean; role?: string };
/** note：角色没变、改的是别的（如团队工作管哪些人），代替「原来 → 现在」。 */
export type AccessMark = { kind: "added" | "removed" | "changed"; from?: string; to?: string; note?: string };

type Levels = Partial<Record<AccessScope, AccessLevel>>;

/** 列出在运行的功能，逐项写本人是否开通；workbenches 列出要显示的工作台和本人能不能进；connectors 时在「连接器」后面再列出各个服务（确认弹窗用）。 */
export function accessItems(access: ModuleVisibility, running: (id: ModuleId) => boolean, levels: Levels, isAdmin: boolean, workbenches: Partial<Record<WorkbenchId, boolean>>, connectors = false): AccessItem[] {
  const level = (scope: "knowledge" | "airesults") => isAdmin ? 4 : levels[scope] ?? 0;
  const rows: [ModuleId, string, boolean, string?][] = [["chat", "聊天", access.chat], ["tasks", "工作与任务", access.tasks], ["library", "资料库 · 文件", access.library], ["knowledge", "资料库 · 知识", access.knowledge, KNOWLEDGE_LEVELS[level("knowledge")]], ["plugins", "插件", access.plugins], ["skills", "技能", access.skills], ["mcp", "连接器", access.mcp]];
  // 团队工作的层级对系统管理员同样有效，按所选的写。
  const benches: AccessItem[] = running("workbench") ? ([["airesults", "AI成果共享", AIRESULTS_ROLES[level("airesults")]], ["workmanagement", "团队工作", WORK_ROLE_LABELS[levels.workmanagement ?? 2]]] as [WorkbenchId, string, string][])
    .filter(([id]) => workbenches[id] !== undefined).map(([id, name, role]) => ({ id, name, on: !!workbenches[id], role: workbenches[id] ? role : undefined })) : [];
  return [...rows.filter(([id]) => running(id)).flatMap(([id, name, on, role]) => {
    const item: AccessItem = { id, name, on, role: on ? role : undefined };
    if (id !== "mcp" || !connectors) return [item];
    return [item, ...mcpScopes.map(scope => ({ id: scope, name: scope.toUpperCase(), on: access.mcp && (levels[scope] ?? 0) >= 2 }))];
  }), ...benches];
}

/** 前后两份列表逐项比较：新开通、取消、角色变化；没变的不标。 */
export function accessMarks(before: AccessItem[], after: AccessItem[]): Record<string, AccessMark> {
  const old = new Map(before.map(item => [item.id, item]));
  const marks: Record<string, AccessMark> = {};
  for (const item of after) {
    const was = old.get(item.id);
    const wasOn = Boolean(was?.on);
    if (!wasOn && item.on) marks[item.id] = { kind: "added" };
    else if (wasOn && !item.on) marks[item.id] = { kind: "removed" };
    else if (wasOn && item.on && was?.role && item.role && was.role !== item.role) marks[item.id] = { kind: "changed", from: was.role, to: item.role };
  }
  return marks;
}

export function AccessList({ items, marks, className }: { items: AccessItem[]; marks?: Record<string, AccessMark>; className?: string }) {
  return <ul className={"personal-access-list" + (className ? " " + className : "")}>{items.map(({ id, name, on, role }) => {
    const mark = marks?.[id];
    return <li key={id} data-on={on} data-mark={mark?.kind}>
      <span className="personal-access-name">{mark?.kind === "removed" ? <s>{name}</s> : name}</span>
      {mark?.kind === "changed" ? <span className="personal-access-role">{mark.note ?? `${mark.from} → ${mark.to}`}</span> : on && role && <span className="personal-access-role">{role}</span>}
      <span className="personal-access-state">{mark?.kind === "added" ? <span className="access-mark access-mark--added"><Plus size={14} strokeWidth={1.75} aria-hidden="true" />新增</span>
        : mark?.kind === "removed" ? <span className="access-mark access-mark--removed">取消</span>
        : on ? <CircleCheck size={16} strokeWidth={1.75} role="img" aria-label="已开通" /> : "未开通"}</span>
    </li>;
  })}</ul>;
}
