import { Check, ChevronRight, Link2, RefreshCw, Users } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { formatDateTime } from "../formatDateTime";
import type { DirectoryMember, DirectoryStatus, ManagedUser } from "../types";
import { EmptyState } from "./WorkbenchLayout";
import { DiscardChangesDialog } from "./Interaction";
import { SearchField } from "./SearchField";
import { UserAvatar } from "./UserAvatar";
import "./DirectoryControls.css";

const MAX_CHOICES = 30;

/** 当天的只写时间，更早的写完整日期。 */
const syncedAt = (value: string) => { const text = formatDateTime(value), today = formatDateTime(new Date()).slice(0, 10); return text.startsWith(today) ? "今天" + text.slice(10) : text; };

type SyncResult = { status: DirectoryStatus } | { names: string[] };

/** 通讯录来源与同步状态；请求由业务层通过 sync 提供。 */
export function DirectoryBar({ status, disabled, sync, onBusy, onSynced, onNotice }: { status: DirectoryStatus; disabled: boolean; sync: (confirm: boolean) => Promise<SyncResult>; onBusy: (value: boolean) => void; onSynced: (status: DirectoryStatus) => Promise<void> | void; onNotice: (message: string) => void }) {
  const [syncing, setSyncing] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => { if (!done) return; const timer = window.setTimeout(() => setDone(false), 2400); return () => window.clearTimeout(timer); }, [done]);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<string[] | null>(null);
  const busy = useRef(false);
  const run = async (confirm: boolean) => {
    if (busy.current) return;
    busy.current = true; setDone(false); setSyncing(true); onBusy(true); setError("");
    try {
      const result = await sync(confirm);
      if ("names" in result) { setPending(result.names); return; }
      setPending(null);
      await onSynced(result.status);
      const run = result.status.last_run;
      setDone(true);
      if (run && (run.disabled_count || run.restored_count)) onNotice(`通讯录已同步，停用 ${run.disabled_count} 个账号，恢复 ${run.restored_count} 个`);
    } catch (failure) {
      setPending(null);
      setError(failure instanceof Error ? failure.message : "同步失败，请稍后重试");
    } finally { busy.current = false; setSyncing(false); onBusy(false); }
  };
  if (!status.configured) return <div className="directory-bar"><div className="directory-bar__text"><strong>{status.managed ? "企业微信通讯录" : "手工维护"}</strong><p>{status.managed ? "服务器上的企业微信配置已移除，名单停在上一次同步的结果。" : "部门和人员由管理员在这里维护。服务器配置企业微信后，改为从通讯录同步。"}</p></div></div>;
  const run_ = status.last_run;
  const failed = error || (run_?.status === "failed" ? run_.error : "");
  return <div className="admin-section-heading directory-heading">
    <div>
      <h2>用户管理</h2>
      <p>{status.last_success_at
        ? <>企业微信通讯录 · {status.member_count} 人 · {status.department_count} 个部门</>
        : "人员和部门来自企业微信通讯录，还没有同步过。"}</p>
      {failed && <p className="directory-bar__error" role="alert">最近一次同步未成功：{failed}{status.last_success_at ? "。名单保留为上一次的结果。" : ""}</p>}
      {!error && run_?.status === "needs_confirmation" && !pending && <p className="directory-bar__error" role="status">自动同步发现有较多成员离开通讯录，尚未执行，请点「立即同步」确认。</p>}
    </div>
    <div className="directory-bar__action">{status.last_success_at && <span className="directory-bar__when">{syncedAt(status.last_success_at)} 已同步</span>}
    <button className="secondary-button directory-bar__sync" type="button" data-state={syncing ? "syncing" : done ? "done" : "idle"} disabled={disabled || syncing} onClick={() => run(false)}>{done && !syncing ? <Check size={14} strokeWidth={1.75} /> : <RefreshCw size={14} strokeWidth={1.75} />}<span aria-live="polite">{syncing ? "正在同步…" : done ? "同步完成" : "立即同步"}</span></button></div>
    {pending && <DiscardChangesDialog title={`同步会停用 ${pending.length} 个账号`} cancelLabel="先不同步" confirmLabel="确认同步" disabled={syncing} onCancel={() => { if (!busy.current) setPending(null); }} onDiscard={() => run(true)}
      description={<>这些成员已不在通讯录或应用的可见范围内：{pending.slice(0, 12).join("、")}{pending.length > 12 ? ` 等 ${pending.length} 人` : ""}。停用后不能登录，数据保留；成员回到通讯录后会自动恢复。如果是可见范围配错了，请先在企业微信后台修正。</>} />}
  </div>;
}

/** 账号与企业微信成员的绑定：已有的本地账号由管理员绑定，避免成员进入时另建新账号。 */
export function WecomBinding({ user, status, disabled, bind, onBusy, onChanged }: { user: ManagedUser; status: DirectoryStatus; disabled: boolean; bind: (userid: string | null) => Promise<ManagedUser>; onBusy: (value: boolean) => void; onChanged: (user: ManagedUser, message: string) => Promise<void> | void }) {
  const [choosing, setChoosing] = useState(false);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const busy = useRef(false);
  const free = useMemo(() => status.members.filter(item => !item.account_id), [status.members]);
  const suggested = (status.suggestions[user.id] ?? []).map(id => free.find(item => item.userid === id)).filter((item): item is DirectoryMember => Boolean(item));
  const matches = useMemo(() => { const text = query.trim().toLowerCase(); return free.filter(item => !text || item.name.toLowerCase().includes(text) || item.department.toLowerCase().includes(text) || item.userid.toLowerCase().includes(text)); }, [free, query]);
  const apply = async (userid: string) => {
    if (busy.current) return;
    busy.current = true; onBusy(true); setError("");
    try {
      const updated = await bind(userid);
      setChoosing(false); setQuery("");
      await onChanged(updated, "已绑定企业微信成员");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "操作失败，请重试"); }
    finally { busy.current = false; onBusy(false); }
  };
  const row = (item: DirectoryMember) => <li key={item.userid}><span><strong>{item.name}</strong><small>{item.department || "未分配部门"} · <span className="directory-num">{item.userid}</span></small></span><button className="secondary-button" type="button" disabled={disabled} onClick={() => apply(item.userid)}>绑定</button></li>;
  if (user.wecom_userid) return null;
  return <section className="directory-binding" aria-labelledby="account-wecom-title">
    <h4 className="settings-section-label" id="account-wecom-title">企业微信</h4>
    <div className="directory-binding__card directory-binding__card--stack">
      <div><p>未绑定企业微信成员</p><small>{user.is_system_admin ? "管理员账号可以继续用账号名和密码登录；绑定后也能从企业微信直接进入。" : "绑定后，这名成员从企业微信进入时登录到本账号；不绑定的话，其进入时会另建一个新账号。"}</small></div>
      {suggested.length > 0 && !choosing && <><p className="directory-binding__hint">通讯录里的同名成员</p><ul className="directory-choices">{suggested.map(row)}</ul></>}
      {choosing ? <><SearchField label="搜索姓名、部门或成员账号" value={query} onValue={setQuery} autoFocus disabled={disabled} />
        <ul className="directory-choices">{matches.slice(0, MAX_CHOICES).map(row)}</ul>
        {!matches.length && <p className="directory-binding__hint">{free.length ? "没有匹配的成员" : status.last_success_at ? "通讯录成员都已绑定账号" : "请先同步通讯录"}</p>}
        {matches.length > MAX_CHOICES && <p className="directory-binding__hint">还有 {matches.length - MAX_CHOICES} 人，输入姓名缩小范围</p>}
        <div><button className="secondary-button" type="button" disabled={disabled} onClick={() => { setChoosing(false); setQuery(""); }}>收起</button></div></>
        : <div><button className="secondary-button" type="button" disabled={disabled} onClick={() => setChoosing(true)}>{suggested.length ? "选择其他成员" : "选择成员"}</button></div>}
    </div>
    {error && <p className="login-error" role="alert">{error}</p>}
  </section>;
}

/** 详情顶部：头像、姓名、职位和部门；status 只写需要留意的状态，正常使用时不写。 */
export function PersonHeading({ user, detail, status, children }: { user: { display_name: string }; detail: string; status?: string; children?: ReactNode }) {
  return <div className="admin-detail-heading"><div><h3>{user.display_name}{children}</h3><p>{detail}</p></div>{status && <span className="status-chip" data-active="false">{status}</span>}</div>;
}

/** 姓名后的淡色小标签：这个账号来自企业微信。 */
export function WecomTag({ userid }: { userid: string }) {
  return <span className="ui-meta-tag" title={`企业微信成员 ${userid}`}><Link2 size={14} strokeWidth={1.75} aria-hidden="true" />企业微信</span>;
}

export type PersonRow = { key: string; name: string; avatar_id?: number | null; job?: string | null; group: string; tags?: string[]; meta?: string; search?: string };

const PATH_SEPARATOR = " / ";
type PeopleNode = { path: string; name: string; children: PeopleNode[]; people: PersonRow[]; count: number };

/** 把「中心 / 部门 / 子部门」这样的分组路径拼成树；order 给出分组的先后（通常是通讯录里的部门顺序）。 */
function peopleTree(rows: PersonRow[], order: readonly string[] | undefined): PeopleNode[] {
  const roots: PeopleNode[] = [];
  const index = new Map<string, PeopleNode>();
  const node = (path: string): PeopleNode => {
    const found = index.get(path);
    if (found) return found;
    const cut = path.lastIndexOf(PATH_SEPARATOR);
    const created: PeopleNode = { path, name: cut < 0 ? path : path.slice(cut + PATH_SEPARATOR.length), children: [], people: [], count: 0 };
    index.set(path, created);
    (cut < 0 ? roots : node(path.slice(0, cut)).children).push(created);
    return created;
  };
  for (const row of rows) {
    node(row.group).people.push(row);
    for (let path = row.group; ; path = path.slice(0, path.lastIndexOf(PATH_SEPARATOR))) {
      node(path).count += 1;
      if (!path.includes(PATH_SEPARATOR)) break;
    }
  }
  if (order) {
    const rank = new Map(order.map((path, position) => [path, position]));
    const sort = (nodes: PeopleNode[]) => { nodes.sort((a, b) => (rank.get(a.path) ?? order.length) - (rank.get(b.path) ?? order.length)); nodes.forEach(item => sort(item.children)); };
    sort(roots);
  }
  return roots;
}

/** 可搜索的人员列表：按分组路径逐级展开（中心、部门、子部门），搜索时改为平铺结果。分组、标签和右侧说明由业务层给出。 */
export function PeopleDirectory({ rows, searchRows, order, selectedKey, disabled, toolbar, emptyTitle, onSelect }: { rows: PersonRow[]; searchRows?: PersonRow[]; order?: readonly string[]; selectedKey: string; disabled: boolean; toolbar?: ReactNode; emptyTitle: string; onSelect: (key: string) => void }) {
  const [query, setQuery] = useState("");
  const text = query.trim().toLowerCase();
  // 各级默认收起，名单长了才不会铺满；当前选中的人所在的各级部门自动展开。
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const selectedGroup = rows.find(row => row.key === selectedKey)?.group;
  useEffect(() => {
    if (!selectedGroup) return;
    const parts = selectedGroup.split(PATH_SEPARATOR);
    const paths = parts.map((_, position) => parts.slice(0, position + 1).join(PATH_SEPARATOR));
    setOpened(current => paths.every(path => current.has(path)) ? current : new Set([...current, ...paths]));
  }, [selectedGroup]);
  const toggle = (path: string) => setOpened(current => { const next = new Set(current); if (!next.delete(path)) next.add(path); return next; });
  const tree = useMemo(() => text ? [] : peopleTree(rows, order), [rows, order, text]);
  // 搜索时在全部名单里找，不受当前筛选限制，结果按完整部门路径平铺。
  const matches = useMemo(() => {
    const result = new Map<string, PersonRow[]>();
    if (text) for (const row of searchRows ?? rows) {
      if (!`${row.name} ${row.job ?? ""} ${row.group} ${row.search ?? ""}`.toLowerCase().includes(text)) continue;
      result.set(row.group, [...(result.get(row.group) ?? []), row]);
    }
    return [...result];
  }, [rows, searchRows, text]);
  const person = (item: PersonRow) => <button key={item.key} type="button" className={`admin-list-row ${selectedKey === item.key ? "is-active" : ""}`} aria-pressed={selectedKey === item.key} disabled={disabled} onClick={() => { setQuery(""); onSelect(item.key); }}>
    <UserAvatar user={{ id: item.key, display_name: item.name, avatar_id: item.avatar_id }} className="admin-user-mark" /><span><strong title={item.name}>{item.name}</strong>{item.job && <small title={item.job}>{item.job}</small>}</span>{item.tags?.map(tag => <i className="ui-meta-tag" key={tag}>{tag}</i>)}{item.meta && <i>{item.meta}</i>}
  </button>;
  const branch = (item: PeopleNode, level: number, only: boolean): ReactNode => {
    const expanded = only || opened.has(item.path);
    const Heading = level === 0 ? "h4" : "h5";
    return <section key={item.path} aria-label={item.path} style={{ "--level": level } as CSSProperties}>
      <Heading className="people-directory__group"><button type="button" aria-expanded={expanded} disabled={only} onClick={() => toggle(item.path)}><ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" /><span title={item.path}>{item.name}</span><small>{item.count}</small></button></Heading>
      {expanded && <div>{item.people.map(person)}{item.children.map(child => branch(child, level + 1, false))}</div>}
    </section>;
  };
  return <div className="admin-list-panel org-directory people-directory">
    <div className="people-directory__tools"><SearchField label="搜索姓名、职位或部门" value={query} onValue={setQuery} disabled={disabled} />{!text && toolbar}</div>
    <div className="org-directory-scroll" tabIndex={0} role="region" aria-label="人员列表">
      {!(text ? matches.length : tree.length) && <EmptyState icon={Users} title={text ? "没有匹配的人" : emptyTitle} />}
      {text ? matches.map(([group, people]) => <section key={group} aria-label={group} data-flat>
        <h4 className="people-directory__group people-directory__group--flat"><span title={group}>{group}</span><small>{people.length}</small></h4>
        {people.map(person)}
      </section>) : tree.map(item => branch(item, 0, tree.length === 1 && !item.children.length))}
    </div>
  </div>;
}

/** 通讯录里还没有账号的成员：说明何时开通，并允许管理员提前开通以便先设权限。 */
export function MemberPreview({ member, department, disabled, open, onBusy, onOpened }: { member: DirectoryMember; department: string; disabled: boolean; open: () => Promise<ManagedUser>; onBusy: (value: boolean) => void; onOpened: (user: ManagedUser) => Promise<void> | void }) {
  const [error, setError] = useState("");
  const busy = useRef(false);
  const run = async () => {
    if (busy.current) return;
    busy.current = true; onBusy(true); setError("");
    try { await onOpened(await open()); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "开通失败，请重试"); }
    finally { busy.current = false; onBusy(false); }
  };
  return <>
    <PersonHeading user={{ display_name: member.name }} detail={[member.job_title, department || "未分配部门"].filter(Boolean).join(" · ")}><WecomTag userid={member.userid} /></PersonHeading>
    <section className="settings-card"><div className="settings-row"><div><strong>还没有开通账号</strong><p>从企业微信进入时会自动开通，也可以提前开通</p>{error && <p className="login-error" role="alert">{error}</p>}</div>
      <button className="secondary-button" type="button" disabled={disabled} onClick={run}>现在开通</button></div></section>
  </>;
}
