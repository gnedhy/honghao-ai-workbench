import {LoaderCircle,type LucideIcon} from "../icons";
import type { ReactNode } from "react";
import styles from "./WorkbenchSurface.module.css";

export function PageState({ children, error = false, className = "", onRetry }: { children: ReactNode; error?: boolean; className?: string; onRetry?: () => void }) {
  return <div role={error ? "alert" : "status"} className={className}>{children}{onRetry && <button type="button" className="secondary-button" onClick={onRetry}>再试一次</button>}</div>;
}

// 空状态三种：默认大号（页面主区、卡片主体）；compact 小号（表格空数据、次要卡片），都在区块里居中；
// inline 行内（下拉、搜索结果里的「无结果」），靠左、不带图标。只写一句事实，最多一个操作。
export function EmptyState({ icon: Icon, title, children, compact = false, inline = false, className = "" }: { icon: LucideIcon | string; title: string; children?: ReactNode; compact?: boolean; inline?: boolean; className?: string }) {
  const size = inline ? styles.inlineEmptyState : compact ? styles.compactEmptyState : "";
  return <PageState className={`ui-empty-state ${styles.emptyState} ${size} ${className}`}>{!inline && <span className={styles.emptyStateIcon} aria-hidden="true">{typeof Icon==='string'?<svg><use href={Icon}/></svg>:<Icon/>}</span>}<p>{title}</p>{children && <div className={styles.emptyStateDetail}>{children}</div>}</PageState>;
}

// 加载时先画出内容的灰块，一明一暗；读屏仍读出 title。compact 是一行小字，用在面板里面。
const CARD=<><b/><b/><b/></>;
export function WorkbenchLoading({ title = "正在加载", compact = false, skeleton = "list" }: { title?: string; compact?: boolean; skeleton?: "list" | "text" | "board" }) {
  if (compact) return <PageState className="ui-loading"><LoaderCircle className={styles.loadingSpinner} size={16} aria-hidden="true"/>{title}</PageState>;
  return <div className={`waiting is-${skeleton}`} role="status" aria-label={title}>{skeleton === "board" ? [3, 2, 2, 1, 1].map((count, column) => <div key={column}>{Array.from({length: count}, (_, index) => <i key={index}>{CARD}</i>)}</div>)
    : Array.from({length: skeleton === "list" ? 4 : 1}, (_, index) => <i key={index}>{CARD}</i>)}</div>;
}
