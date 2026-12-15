import { LoaderCircle, type LucideIcon } from "lucide-react";
import type { CSSProperties, HTMLAttributes, ReactNode } from "react";
import styles from "./WorkbenchSurface.module.css";

export function LedgerFrame({ className = "", ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={`${styles.ledgerTableFrame} ${className}`}/>;
}
export function LedgerToolbar({ className = "", ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={`${styles.toolbar} ${className}`}/>;
}
export function DashboardPanel({ className = "", ...props }: HTMLAttributes<HTMLElement>) {
  return <section {...props} className={`${styles.dashboardPanel} ${className}`}/>;
}
export function FormFooter({ status, children, className = "" }: { status: ReactNode; children: ReactNode; className?: string }) {
  return <footer className={`ui-form-footer ${className}`}><div className="ui-form-footer__status">{status}</div><div className="ui-form-footer__actions">{children}</div></footer>;
}
export function PageState({ children, error = false, className = "", onRetry }: { children: ReactNode; error?: boolean; className?: string; onRetry?: () => void }) {
  return <div role={error ? "alert" : "status"} className={className}>{children}{onRetry && <button type="button" className="secondary-button" onClick={onRetry}>重试</button>}</div>;
}

// 空状态三种：默认大号（页面主区、卡片主体）；compact 小号（表格空数据、次要卡片），都在区块里居中；
// inline 行内（下拉、搜索结果里的「无结果」），靠左、不带图标。只写一句事实，最多一个操作。
export function EmptyState({ icon: Icon, title, children, compact = false, inline = false, className = "" }: { icon: LucideIcon | string; title: string; children?: ReactNode; compact?: boolean; inline?: boolean; className?: string }) {
  const size = inline ? styles.inlineEmptyState : compact ? styles.compactEmptyState : "";
  return <PageState className={`ui-empty-state ${styles.emptyState} ${size} ${className}`}>{!inline && <span className={styles.emptyStateIcon} aria-hidden="true">{typeof Icon==='string'?<svg><use href={Icon}/></svg>:<Icon strokeWidth={1.75}/>}</span>}<p>{title}</p>{children && <div className={styles.emptyStateDetail}>{children}</div>}</PageState>;
}

// skeleton：列表或正文首次加载时用骨架占位（Tone skeleton），读屏仍读出 title。
const SKELETON_ROWS = { list: [62, 48, 70, 55, 40], text: [92, 86, 95, 60] };
export function WorkbenchLoading({ title = "正在加载工作台", local = false, compact = false, skeleton }: { title?: string; local?: boolean; compact?:boolean; skeleton?: "list" | "text" }) {
  if (skeleton) return <PageState className={`ui-loading ui-skeleton-block ui-skeleton-block--${skeleton}`}><span className="sr-only">{title}</span>
    {SKELETON_ROWS[skeleton].map((width, index) => <span key={index} className="ui-skeleton-row" aria-hidden="true" style={{ "--skeleton-delay": `${index * 80}ms` } as CSSProperties}>
      <i className="ui-skeleton" style={{ width: `${width}%` }}/>{skeleton === "list" && <i className="ui-skeleton ui-skeleton--meta"/>}
    </span>)}
  </PageState>;
  return <PageState className={compact?'ui-loading-inline ui-loading':local ? "workspace-detail-empty ui-loading" : "workbench-detail workspace-detail-empty ui-loading"}><LoaderCircle className={styles.loadingSpinner} size={compact?16:20} aria-hidden="true"/><strong>{title}</strong></PageState>;
}
