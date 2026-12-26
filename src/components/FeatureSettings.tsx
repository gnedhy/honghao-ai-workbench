import { useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { ArrowUp, Check, FileText, Table2, Trophy } from "lucide-react";
import type { AdminModuleSettings, ModuleId, ModuleMode, WorkbenchId } from "../types";
import { workbenches, workbenchLabels, workbenchSettings } from "../workbenchRegistry";
import { BrandMark } from "./BrandMark";
import { LibraryIcon } from "./FileIcons";
import { DiscardChangesDialog } from "./Interaction";
import { Switch } from "./Switch";
import { UserAvatar } from "./UserAvatar";
import "./SettingsTabs.css";
import "./FeatureSettings.css";

export type SettingId = ModuleId | WorkbenchId;
type Setting = { can_change?: boolean; current_mode: ModuleMode; pending_mode: ModuleMode };

const LABELS: Partial<Record<SettingId, string>> = { chat: "新聊天", tasks: "任务面板", plugins: "插件", skills: "技能", mcp: "连接器", library: "文件和成果", knowledge: "知识", workbench: "工作台总开关", ...workbenchLabels };
const PLUGIN_CHILDREN: SettingId[] = ["skills", "mcp"];
const LIBRARY_ITEMS: SettingId[] = ["library", "knowledge"];
const modeLabel = (mode: ModuleMode) => mode === "active" ? "启用" : mode === "prototype" ? "原型" : "关闭";
const KEPT = "已有内容保留，之后可以重新打开。";
// 和后端 effective_module_mode 一致：聊天关掉时，工作模式不能运行，插件和文件也一起停用。
const CLOSING: Partial<Record<SettingId, string>> = {
  chat: `服务重启后，所有人都用不了聊天和工作。插件（技能、连接器）、资料库的文件和成果会一起停用。${KEPT}`,
  tasks: `服务重启后，所有人都用不了任务面板和工作模式，普通聊天不受影响。${KEPT}`,
  plugins: `服务重启后，所有人都用不了。技能、连接器会一起停用，它们各自的开关保留。${KEPT}`,
  workbench: `服务重启后，所有人都用不了。${workbenchSettings.map(item => item.label).join("、")}会一起停用，各工作台的开关保留。${KEPT}`,
};

/** 功能模块：只有系统管理员能看到。保存后写入待生效设置，服务重启才真正开关。 */
export default function FeatureSettings({ settings, onModeChange, onNotice }: {
  settings: AdminModuleSettings;
  onModeChange: (id: SettingId, mode: ModuleMode, confirmed?: boolean) => Promise<void>;
  onNotice: (message: string) => void;
}) {
  const [tab, setTab] = useState<"modules" | "workbenches">("modules");
  // 正式环境里先选中、还没确认启用的项；两个页签共用一份
  const [selected, setSelected] = useState<SettingId[]>([]);
  const [closing, setClosing] = useState<{ label: string; description: string; ids: SettingId[]; staged: SettingId[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const tabs = useRef<HTMLDivElement>(null);
  const panel = useId();

  const all = [...settings.modules, ...settings.workbenches] as (Setting & { id: SettingId })[];
  const settingOf = (id: SettingId): Setting | undefined => all.find(item => item.id === id);
  const pendingOf = (id: SettingId) => settingOf(id)?.pending_mode ?? "off";
  const isOn = (id: SettingId) => selected.includes(id) || pendingOf(id) !== "off";
  const waiting = all.filter(item => item.current_mode !== item.pending_mode).length;
  const pluginsOff = !selected.includes("plugins") && pendingOf("plugins") === "off";
  const pluginsReady = selected.includes("plugins") || pendingOf("plugins") === "active";

  const save = async (ids: SettingId[], mode: ModuleMode, confirmed = false) => {
    if (busy.current) return;
    busy.current = true; setSaving(true);
    try {
      for (const id of ids) {
        await onModeChange(id, mode, confirmed);
        // 关掉插件时，已选中待启用的子项也一起撤掉
        setSelected(current => current.filter(item => item !== id && !(mode === "off" && id === "plugins" && PLUGIN_CHILDREN.includes(item))));
      }
      onNotice("设置已保存");
    } catch {
      onNotice(confirmed ? "保存中断，请重试剩余项" : "状态保存失败");
    } finally { busy.current = false; setSaving(false); }
  };
  const unstage = (ids: SettingId[]) => setSelected(current => current.filter(id => !ids.includes(id)));
  const close = (label: string, ids: SettingId[], description = `服务重启后，所有人都用不了。${KEPT}`, staged: SettingId[] = []) => {
    // 现在就没开的，只是撤回还没生效的「待启用」，不用确认
    if (ids.every(id => settingOf(id)?.current_mode === "off")) { unstage(staged); if (ids.length) void save(ids, "off"); }
    else setClosing({ label, ids, description, staged });
  };
  const toggle = (id: SettingId) => {
    if (busy.current) return;
    if (selected.includes(id)) setSelected(current => current.filter(item => item !== id && !(id === "plugins" && PLUGIN_CHILDREN.includes(item))));
    else if (pendingOf(id) !== "off") close(LABELS[id]!, [id], CLOSING[id]);
    else {
      if (settings.environment === "production") setSelected(current => [...current, id]);
      else void save([id], "active");
    }
  };
  // 资料库不是模块，总开关一次开关两个子项：全开时关掉两项，否则把关着的都打开
  const libraryItems = LIBRARY_ITEMS.filter(id => settingOf(id)?.can_change);
  const libraryAllOn = libraryItems.length > 0 && libraryItems.every(isOn);
  const toggleLibrary = () => {
    if (busy.current) return;
    if (libraryAllOn) {
      const saved = libraryItems.filter(id => pendingOf(id) !== "off");
      close("资料库", saved, `服务重启后，所有人都用不了。${saved.map(id => LABELS[id]).join("、")}会一起停用。${KEPT}`, libraryItems);
      return;
    }
    const off = libraryItems.filter(id => !isOn(id));
    if (settings.environment === "production") setSelected(current => [...current, ...off]);
    else if (off.length) void save(off, "active");
  };

  // 正常启用或关闭不写字，只写需要留意的情况
  const partial = (ids: SettingId[]) => { const on = ids.filter(isOn).length; return on > 0 && on < ids.length ? `${on} / ${ids.length} 项启用` : ""; };
  const status = (id: SettingId) => {
    const item = settingOf(id);
    if (!item) return "";
    if (selected.includes(id)) return "待确认";
    if (PLUGIN_CHILDREN.includes(id) && pluginsOff) return "随插件停用";
    const changed = item.current_mode !== item.pending_mode;
    return [changed ? `待重启 · 当前${modeLabel(item.current_mode)}` : item.pending_mode === "prototype" ? "原型" : "",
      id === "plugins" && item.pending_mode !== "off" ? partial(PLUGIN_CHILDREN) : ""].filter(Boolean).join(" · ");
  };
  const toggleOf = (id: SettingId) => <Switch aria-label={id === "workbench" ? "工作台总开关" : `${LABELS[id]}启用`} aria-checked={isOn(id)}
    disabled={saving || !settingOf(id)?.can_change || (PLUGIN_CHILDREN.includes(id) && !pluginsReady)} onClick={() => toggle(id)}/>;
  const dim = (id: SettingId) => !isOn(id) || (PLUGIN_CHILDREN.includes(id) && !pluginsReady) || undefined;
  const card = (id: SettingId, art: ReactNode, note?: string) => <div className="feature-card" data-off={dim(id)} key={id}>{art}
    <div className="feature-card__bar"><div><strong>{LABELS[id]}</strong>{note && <p>{note}</p>}</div><span className="feature-status">{status(id)}</span>{toggleOf(id)}</div></div>;
  const child = (id: SettingId, art: ReactNode) => <div className="feature-child" data-off={dim(id)} key={id}>{art}
    <div className="feature-card__bar"><div><strong>{LABELS[id]}</strong>{status(id) && <p className="feature-status">{status(id)}</p>}</div>{toggleOf(id)}</div></div>;

  const pages = [{ id: "modules", label: "功能" }, { id: "workbenches", label: "工作台" }] as const;
  const moveTab = (event: KeyboardEvent) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0 : event.key === "End" ? 1 : tab === "modules" ? 1 : 0;
    setTab(pages[next].id);
    tabs.current?.querySelectorAll<HTMLElement>("[role=tab]")[next]?.focus();
  };

  return <section className="settings-page feature-settings" aria-label="功能模块">
    <h2>功能模块</h2>
    <p className="feature-settings__note">影响所有人，服务重启后生效。{waiting > 0 && <span role="status">{waiting} 项设置待重启生效</span>}</p>
    <div className="feature-tabs">
      <div role="tablist" aria-label="功能模块分类" ref={tabs} onKeyDown={moveTab}>{pages.map(page => <button key={page.id} type="button" role="tab" id={`${panel}-${page.id}`} aria-selected={tab === page.id} aria-controls={panel} tabIndex={tab === page.id ? 0 : -1} onClick={() => setTab(page.id)}>{page.label}</button>)}</div>
      {tab === "workbenches" && settingOf("workbench") && <div className="feature-tabs__master"><span className="feature-status">{status("workbench")}</span><strong>工作台总开关</strong>{toggleOf("workbench")}</div>}
    </div>
    <div className="settings-page__scroll fading-scrollbar" role="tabpanel" id={panel} aria-labelledby={`${panel}-${tab}`} tabIndex={0}>
      {tab === "modules" ? <div className="feature-grid">
        {card("chat", <ChatArt/>, "和 AI 对话")}
        {card("tasks", <TasksArt/>, "交给 AI 的工作和进度")}
        <div className="feature-card" role="group" aria-label="插件" data-off={dim("plugins")}>
          <div className="feature-card__bar"><div><strong>插件</strong></div><span className="feature-status">{status("plugins")}</span>{toggleOf("plugins")}</div>
          <div className="feature-children">{child("skills", <SkillsArt/>)}{child("mcp", <ConnectorsArt/>)}</div>
        </div>
        <div className="feature-card" role="group" aria-label="资料库" data-off={!LIBRARY_ITEMS.some(isOn) || undefined}>
          <div className="feature-card__bar"><div><strong>资料库</strong></div><span className="feature-status">{partial(LIBRARY_ITEMS)}</span><Switch aria-label="资料库启用" aria-checked={libraryAllOn} disabled={saving || !libraryItems.length} onClick={toggleLibrary}/></div>
          <div className="feature-children">{child("library", <FilesArt/>)}{child("knowledge", <KnowledgeArt/>)}</div>
        </div>
      </div> : <div className="feature-grid feature-grid--workbenches">
        {workbenchSettings.map(item => card(item.id, <WorkbenchArt id={item.id}/>))}
      </div>}
    </div>
    {selected.length > 0 && <section className="feature-gate" aria-label="启用确认">
      <span role="status">{selected.length} 项待启用 · 重启后生效</span>
      <button className="secondary-button" type="button" disabled={saving} onClick={() => setSelected([])}>取消</button>
      <button className="primary-button" type="button" disabled={saving} onClick={() => void save(selected, "active", true)}>{saving ? "正在保存…" : "确认启用"}</button>
    </section>}
    {closing && <DiscardChangesDialog title={`关闭「${closing.label}」？`} description={closing.description} cancelLabel="取消" confirmLabel="关闭功能" disabled={saving} onCancel={() => setClosing(null)}
      onDiscard={() => { unstage(closing.staged); void save(closing.ids, "off").then(() => setClosing(null)); }}/>}
  </section>;
}

/* 以下画面只作装饰：静态、读屏跳过，文字都是虚构的。坐标是「左, 上, 宽, 高」，超出画面的部分裁掉。 */
type Box = [left: number, top: number, width: number, height?: number];
const at = ([left, top, width, height]: Box): CSSProperties => ({ left, top, width, height });
function Art({ size, children }: { size: "large" | "small" | "workbench"; children: ReactNode }) {
  return <div className="feature-art" data-size={size} aria-hidden="true"><div className="feature-art__stage">{children}</div></div>;
}
const Bar = ({ width }: { width?: number }) => <i className="feature-line" style={{ width }}/>;

function ChatArt() {
  return <Art size="large">
    <div className="feature-paper feature-chat" style={at([34, 18, 270, 170])}>
      <span className="feature-bubble">这周有几条客诉？</span>
      <span className="feature-reply"><BrandMark/>共 12 条，3 条待跟进</span>
    </div>
    <div className="feature-paper feature-composer" data-raised style={at([16, 122, 306, 42])}><span>按客户汇总成一张表<i/></span><b><ArrowUp size={16} strokeWidth={1.75}/></b></div>
  </Art>;
}

function TasksArt() {
  const columns = [["待执行", "wait", ["销售周报", "合同比对", "排产核对"]], ["处理中", "run", []], ["已完成", "done", ["会议纪要", "报价复核", "样品登记"]]] as const;
  return <Art size="large">
    {columns.map(([label, state, cards], index) => <div className="feature-column" key={state} style={at([12 + index * 107, 16, 100, 180])}>
      <span className="feature-column__title"><i data-state={state}>{state === "done" && <Check size={14} strokeWidth={1.75}/>}</i>{label}</span>
      {cards.map(title => <span className="feature-paper feature-task" key={title}>{title}<Bar width={52}/></span>)}
    </div>)}
    <div className="feature-paper feature-running" data-raised style={at([109, 54, 120, 78])}>客诉汇总<Bar/><span><i className="feature-progress"/>3/5</span></div>
  </Art>;
}

function SkillsArt() {
  return <Art size="small">
    <span className="feature-paper feature-tile" style={at([13, 48, 36, 36])}><FileText size={18} strokeWidth={1.75}/></span>
    <span className="feature-paper feature-tile" style={at([114, 48, 36, 36])}><Table2 size={18} strokeWidth={1.75}/></span>
    <span className="feature-paper feature-tile feature-tile--main" data-raised style={at([51, 36, 60, 60])}><LibraryIcon name="skill" size={42}/></span>{/* ds-allow: 装饰画面里的图形，不是控件图标 */}
  </Art>;
}

function ConnectorsArt() {
  return <Art size="small">
    <i className="feature-wire" style={at([48, 65, 66])}/>
    <span className="feature-paper feature-tile feature-tile--service" style={at([8, 51, 42, 30])}>CRM</span>
    <span className="feature-paper feature-tile feature-tile--service" style={at([113, 51, 42, 30])}>MES</span>
    <span className="feature-mark" style={at([59, 44, 44, 44])}><BrandMark/></span>
  </Art>;
}

function FilesArt() {
  return <Art size="small">
    <span className="feature-file" data-tilt="left" style={at([9, 44, 50, 50])}><LibraryIcon name="docx" size={50}/></span>{/* ds-allow: 装饰画面里的图形，不是控件图标 */}
    <span className="feature-file" data-tilt="right" style={at([103, 44, 50, 50])}><LibraryIcon name="pdf" size={50}/></span>{/* ds-allow: 装饰画面里的图形，不是控件图标 */}
    <span className="feature-file" style={at([50, 33, 62, 62])}><LibraryIcon name="xlsx" size={62}/></span>{/* ds-allow: 装饰画面里的图形，不是控件图标 */}
  </Art>;
}

function KnowledgeArt() {
  return <Art size="small">
    <div className="feature-paper feature-sheet" data-side="right" style={at([44, 18, 105, 130])}>公共</div>
    <div className="feature-paper feature-sheet" data-raised style={at([16, 42, 111, 110])}>个人{[74, 56, 66, 48, 70].map((width, index) => <Bar key={index} width={width}/>)}</div>
  </Art>;
}

/** 有专门画面的工作台；以后新增、还没配画面的，用它自己的图标。 */
const WORKBENCH_ART: Partial<Record<WorkbenchId, () => ReactNode>> = {
  airesults: () => <>{([[2, "二档", [8, 30, 62]], [3, "三档", [151, 30, 54]], [1, "一档", [68, 13, 74]]] as const).map(([tier, label, [left, top, width]]) =>
    <div className="feature-paper feature-award" data-tier={tier} data-raised={tier === 1 || undefined} key={tier} style={at([left, top, width])}>
      <span><Trophy size={tier === 1 ? 16 : 14} strokeWidth={1.75}/></span><b>{label}</b><Bar/>
    </div>)}</>,
  workmanagement: () => <>
    {([["run", "处理中", 8], ["review", "待验收", 109]] as const).map(([state, label, left]) => <div className="feature-column" key={state} style={at([left, 10, 94, 100])}>
      <span className="feature-column__title"><i data-state={state}/>{label}</span>
      {state === "run" ? <i className="feature-slot"/> : <span className="feature-paper feature-work"><Bar width={36}/><UserAvatar user={{ id: state, display_name: label, avatar_id: 47 }} className="feature-work__avatar"/></span>}
    </div>)}
    <div className="feature-paper feature-work" data-raised style={at([28, 52, 92])}>客诉汇总<UserAvatar user={{ id: "hand", display_name: "客", avatar_id: 23 }} className="feature-work__avatar"/></div>
  </>,
};
function WorkbenchArt({ id }: { id: WorkbenchId }) {
  const Icon = workbenches.find(item => item.id === id)!.icon;
  return <Art size="workbench">{WORKBENCH_ART[id]?.() ?? <span className="feature-paper feature-tile feature-tile--workbench"><Icon size={20} strokeWidth={1.75}/></span>}</Art>;
}
