import {ChartNoAxesCombined} from "lucide-react";
import {EmptyState,PageState} from "../components/WorkbenchLayout";
import styles from "../components/WorkbenchSurface.module.css";
export function ChartEmpty({ title, detail, error = false }: { title: string; detail: string; error?: boolean }) {
  return error ? <PageState error className={styles.chartEmpty}><strong>{title}</strong><span>{detail}</span></PageState> : <EmptyState icon={ChartNoAxesCombined} className={styles.chartEmpty} title={title}>{detail}</EmptyState>;
}
export function price(value?: string | null) { return value == null ? "—" : `¥${value}`; }

const priceFormatter = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function Price({ value, strong = false }: { value?: string | null; strong?: boolean }) {
  if (value == null) return "—";
  const Tag = strong ? "strong" : "span";
  const numeric = value.trim() !== "" && Number.isFinite(Number(value));
  return <Tag title={numeric ? price(value) : value}>{numeric ? `¥${priceFormatter.format(Number(value))}` : value}</Tag>;
}
export function formatPriceDate(value: string) { return value.slice(0, 10).replaceAll("-", "."); }

export function shortDate(value: string) { return new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit" }).format(new Date(value)); }
