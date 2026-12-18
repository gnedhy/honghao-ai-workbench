import { CircleHelp } from "lucide-react";
import { useId, useRef } from "react";

/** 带级别的功能：每个角色能做哪些事，按后端实际校验整理。min 是能做这件事的最低级别（2/3/4），5 表示三个角色都不能。 */
export type RoleMatrix = { title: string; roles: [string, string, string]; rows: [string, number][]; note?: string };

export const ROLE_MATRICES: Record<"knowledge" | "airesults", RoleMatrix> = {
  knowledge: {
    title: "资料库 · 知识",
    roles: ["查看", "编辑", "管理"],
    rows: [["看查看级资料", 2], ["看编辑级资料", 3], ["看管理级资料", 4], ["上传资料", 3], ["确认安全、合成新版本", 5]],
    note: "资料默认按上传人的级别可见。确认安全、合成新版本只有系统管理员能做。",
  },
  airesults: {
    title: "AI成果共享",
    roles: ["提报", "评审", "管理"],
    rows: [["看已发布的获奖案例", 2], ["提报、修改、撤回自己的成果", 2], ["看全部提报、得分和评语", 3], ["导出 Excel、打包附件", 3], ["催报提醒、看部门覆盖", 3], ["开始评审、标记推荐", 3], ["发布评审结果", 4], ["管理期次、安排共享会", 4]],
    note: "提报、修改和撤回只在征集期内开放。",
  },
};

/** 设置里权限名称旁的问号：鼠标悬停或点按时浮出红绿灯表，点别处或按 Esc 收起。浮层在顶层，不受弹窗滚动区裁切。 */
export function AccessRoleHelp({ matrix, current }: { matrix: RoleMatrix; current?: string }) {
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const show = () => {
    const anchor = button.current, pop = panel.current;
    if (!anchor || !pop) return;
    if (!pop.matches(":popover-open")) pop.showPopover();
    const rect = anchor.getBoundingClientRect(), width = pop.offsetWidth, height = pop.offsetHeight;
    const left = Math.min(Math.max(8, rect.right - width), window.innerWidth - width - 8);
    const below = rect.bottom + 6, top = below + height > window.innerHeight - 8 ? Math.max(8, rect.top - height - 6) : below;
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  };
  const hide = () => { if (panel.current?.matches(":popover-open")) panel.current.hidePopover(); };
  const level = current ? matrix.roles.indexOf(current) + 2 : 0;
  return <>
    <button ref={button} type="button" className="access-policy-help access-role-help__trigger" aria-label={`${matrix.title}：各角色能做什么`} aria-describedby={id}
      onPointerEnter={event => { if (event.pointerType === "mouse") show(); }} onPointerLeave={event => { if (event.pointerType === "mouse") hide(); }}
      onFocus={show} onBlur={hide} onClick={show}>
      <CircleHelp size={14} strokeWidth={1.75} aria-hidden="true" />
    </button>
    <div ref={panel} id={id} popover="auto" role="tooltip" className="access-role-help">
      <header className="access-role-help__head">
        <div><p className="access-role-help__title">{matrix.title} · 权限说明</p>{current && <p className="access-role-help__sub">当前权限：{current}</p>}</div>
        <p className="access-role-help__legend"><span><span className="access-role-help__light" data-ok="true" />可以</span><span><span className="access-role-help__light" data-ok="false" />不可以</span></p>
      </header>
      <table>
        <thead><tr><th scope="col">能做的事</th>{matrix.roles.map((role, index) => <th key={role} scope="col" data-current={index + 2 === level || undefined}>{role}</th>)}</tr></thead>
        <tbody>{matrix.rows.map(([label, min]) => <tr key={label}><th scope="row">{label}</th>{matrix.roles.map((role, index) => {
          const ok = index + 2 >= min;
          return <td key={role} data-current={index + 2 === level || undefined}><span className="access-role-help__light" data-ok={ok} role="img" aria-label={ok ? "可以" : "不可以"} /></td>;
        })}</tr>)}</tbody>
      </table>
      {matrix.note && <p className="access-role-help__note">{matrix.note}</p>}
    </div>
  </>;
}
