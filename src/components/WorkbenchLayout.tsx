import { LoaderCircle, type LucideIcon } from "lucide-react";
import type { HTMLAttributes, ReactNode } from "react";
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

export function EmptyState({ icon: Icon, title, children, compact = false, className = "" }: { icon: LucideIcon | string; title: string; children?: ReactNode; compact?: boolean; className?: string }) {
  return <PageState className={`ui-empty-state ${styles.emptyState} ${compact ? styles.compactEmptyState : ""} ${className}`}><span className={styles.emptyStateIcon} aria-hidden="true">{typeof Icon==='string'?<svg><use href={Icon}/></svg>:<Icon strokeWidth={1.75}/>}</span><p>{title}</p>{children && <div className={styles.emptyStateDetail}>{children}</div>}</PageState>;
}

export function WorkbenchLoading({ title = "正在加载工作台", local = false, compact = false }: { title?: string; local?: boolean; compact?:boolean }) {
  return <PageState className={compact?'ui-loading-inline':local ? "workspace-detail-empty" : "workbench-detail workspace-detail-empty"}><LoaderCircle className={styles.loadingSpinner} size={compact?16:20} aria-hidden="true"/><strong>{title}</strong></PageState>;
}
