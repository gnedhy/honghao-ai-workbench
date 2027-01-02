import './topBar.css';
import {Plus} from "../icons";
import type { ReactNode } from "react";
import type { ModuleMode, RuntimeEnvironment } from "../types";

export type ScreenChromeProps = {
  onOpenNavigation: () => void;
  moduleMode: ModuleMode;
  environment: RuntimeEnvironment | null;
  /** 手机上侧栏收起时，在菜单按钮上提示里面有新消息；内容给读屏用。 */
  navNews?: string;
};

type TopBarProps = ScreenChromeProps & {
  title: string;
  titleBadge?: ReactNode;
  subtitle?: string;
  titleMenu?: ReactNode;
  /** 代替标题文字，比如「待办」的切换。 */
  titleSwitch?: ReactNode;
  tabs?: ReactNode;
  action?: ReactNode;
  leading?: ReactNode;
  minimal?: boolean;
};

export function TopBar({
  title,
  titleBadge,
  subtitle,
  titleMenu,
  titleSwitch,
  tabs,
  action,
  leading,
  minimal = false,
  onOpenNavigation,
  moduleMode,
  navNews,
}: TopBarProps) {
  return (
    <header className={minimal ? "screen-header screen-header--minimal" : "screen-header"}>
      <div className="screen-header__identity">
        <button className="icon-button mobile-nav-trigger" type="button" onClick={onOpenNavigation} aria-label="打开导航" aria-description={navNews}>
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M4 8.5h16M4 15.5h10"/></svg>{navNews&&<span className="news-mark" aria-hidden="true"/>}
        </button>
        {leading}
        <div className="screen-header__title">
          <div className="screen-header__headline">{titleSwitch ?? <strong title={title}>{title}</strong>}{titleBadge}</div>
          {titleMenu ? <div className="screen-header__menu">{titleMenu}</div> : (subtitle || moduleMode === "prototype") && <span>{moduleMode === "prototype" ? `功能原型 · 演示数据${subtitle ? ` · ${subtitle}` : ""}` : subtitle}</span>}
        </div>
      </div>
      <div className="screen-header__tabs">{tabs}</div>
      <div className="screen-header__actions">
        {action}
      </div>
    </header>
  );
}

export function HeaderCreate({label,onClick,disabled,title=label}:{label:string;onClick:()=>void;disabled?:boolean;title?:string}) {
  return <button type="button" className="primary-button header-create" aria-label={label} title={title} disabled={disabled} onClick={onClick}><Plus size={16}/><span>{label}</span></button>;
}
