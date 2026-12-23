import type {TaskReminder} from "../tasks/taskFilters";
import { Menu, PanelRightOpen, Plus } from "lucide-react";
import type { ReactNode } from "react";
import type { ModuleMode, RuntimeEnvironment } from "../types";

export type ScreenChromeProps = {
  contextOpen: boolean;
  onOpenNavigation: () => void;
  onToggleContext: () => void;
  moduleMode: ModuleMode;
  environment: RuntimeEnvironment | null;
  /** 手机上侧栏收起时，在菜单按钮上提示有任务要处理。 */
  taskReminder?: TaskReminder;
};

type TopBarProps = ScreenChromeProps & {
  title: string;
  titleBadge?: ReactNode;
  subtitle?: string;
  titleMenu?: ReactNode;
  tabs: ReactNode;
  action?: ReactNode;
  leading?: ReactNode;
  minimal?: boolean;
  contextEnabled?: boolean;
  contextLabel?: string;
  contextAlert?: string;
};

export function TopBar({
  title,
  titleBadge,
  subtitle,
  titleMenu,
  tabs,
  action,
  leading,
  minimal = false,
  contextEnabled = true,
  contextLabel = "打开右侧工具栏",
  contextAlert,
  contextOpen,
  onOpenNavigation,
  onToggleContext,
  moduleMode,
  environment,
  taskReminder,
}: TopBarProps) {
  return (
    <header className={minimal ? "screen-header screen-header--minimal" : "screen-header"} style={leading && !tabs ? { gridTemplateColumns: "1fr auto auto" } : undefined}>
      <div className="screen-header__identity">
        <button className="icon-button mobile-nav-trigger" type="button" onClick={onOpenNavigation} aria-label="打开导航" aria-description={taskReminder?.detail}>
          <Menu size={16} strokeWidth={1.75} />{taskReminder&&<span className="nav-reminder-dot" data-tone={taskReminder.tone} aria-hidden="true"/>}
        </button>
        {leading}
        <div className="screen-header__title">
          <div className="screen-header__headline"><strong title={title}>{title}{environment === "test" && <span className="mobile-environment-badge">测试</span>}</strong>{titleBadge}</div>
          {titleMenu ? <div className="screen-header__menu">{titleMenu}</div> : (subtitle || moduleMode === "prototype") && <span>{moduleMode === "prototype" ? `功能原型 · 演示数据${subtitle ? ` · ${subtitle}` : ""}` : subtitle}</span>}
        </div>
      </div>
      <div className="screen-header__tabs">{tabs}</div>
      <div className="screen-header__actions">
        {action}
        {contextEnabled && (
          <button
            className={`icon-button context-toggle${contextOpen ? " is-context-open" : ""}`}
            type="button"
            onClick={onToggleContext}
            aria-label={contextAlert ? `${contextLabel}（${contextAlert}）` : contextLabel}
            data-tooltip={contextAlert ? `${contextLabel}：${contextAlert}` : contextLabel}
            data-alert={contextAlert ? "" : undefined}
            aria-expanded={contextOpen}
            aria-hidden={contextOpen}
            tabIndex={contextOpen ? -1 : 0}
          >
            <PanelRightOpen size={16} strokeWidth={1.75} />
          </button>
        )}
      </div>
    </header>
  );
}

export function HeaderCreate({label,onClick,disabled,title=label}:{label:string;onClick:()=>void;disabled?:boolean;title?:string}) {
  return <button type="button" className="primary-button header-create" aria-label={label} title={title} disabled={disabled} onClick={onClick}><Plus size={16} strokeWidth={1.75}/><span>{label}</span></button>;
}
