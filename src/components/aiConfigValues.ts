// Presentation only; the server remains authoritative for amounts, prices and validation.
type Amount = string | number;

export function aiAmountError(value: string, maximum: number, optional: boolean): string {
  if (value === '') return optional ? '' : '请输入金额';
  const parts = value.match(/^(?:\d+(?:\.(\d*))?|\.(\d+))(?:e([+-]?\d+))?$/i);
  if (!parts || !Number.isFinite(Number(value)) || Number(value) < 0) return '请输入不小于 0 的金额';
  if (Number(value) > maximum) return `金额不能超过 ${maximum.toLocaleString('zh-CN')} 元`;
  if ((parts[1]?.length ?? parts[2]?.length ?? 0) - Number(parts[3] ?? 0) > 12) return '金额最多保留 12 位小数';
  return '';
}

/** 默认保留两位；digits 为 0 时取整。 */
export const yuan = (amount: Amount, digits = 2) => `¥${Number(amount).toLocaleString('zh-CN', {minimumFractionDigits: digits, maximumFractionDigits: digits})}`;
/** 额度：最多两位小数，不补零。 */
export const limit = (amount: Amount) => Number(amount).toLocaleString('zh-CN', {maximumFractionDigits: 2});
/** 单价：去掉多余的零。 */
export const rate = (amount: Amount) => Number(amount).toLocaleString('zh-CN', {maximumFractionDigits: 12, useGrouping: false});

/** Token 数拆成数字和单位，如 4.16 亿、1,700 万。 */
export function tokens(value: number): string {
  if (value >= 1e8 - 5e5) return `${(value / 1e8).toLocaleString('zh-CN', {maximumFractionDigits: 2})} 亿`;
  if (value >= 1e4) return `${(value / 1e4).toLocaleString('zh-CN', {maximumFractionDigits: value < 1e6 ? 1 : 0})} 万`;
  return value.toLocaleString('zh-CN');
}

export const spent = (row: {cost_cny: Amount; pending_cny: Amount}) => Number(row.cost_cny) + Number(row.pending_cny);

/** 当月从 1 日到今天的累计值，没有用量的日子沿用前一天。 */
export function cumulative(days: {day: number; value: number}[], today: number): number[] {
  const values = new Map(days.map(item => [item.day, item.value]));
  let total = 0;
  return Array.from({length: today}, (_, index) => total += values.get(index + 1) ?? 0);
}

/** 横向刻度：取整数步长，最多三条，都不超过最大值。 */
export function ticks(maximum: number): number[] {
  if (!(maximum > 0)) return [];
  const power = 10 ** Math.floor(Math.log10(maximum));
  const step = [.5, 1, 2, 5].map(value => value * power).find(value => maximum / value < 4) ?? power * 5;
  return Array.from({length: Math.floor(maximum / step + 1e-9)}, (_, index) => (index + 1) * step);
}

/** 横轴日期：离「今天」和月底太近的不写，免得字叠在一起。 */
export function axisDays(today: number, last: number): {day: number; label: string}[] {
  const fixed = [1, 5, 10, 15, 20, 25, last].filter(day => (day !== 25 || today < 20) && Math.abs(day - today) > 2 && (day === last || last - day > 2));
  return [...fixed.map(day => ({day, label: `${day} 日`})), {day: today, label: '今天'}].sort((a, b) => a.day - b.day);
}

export function duration(seconds: number): string {
  const value = Math.max(0, Math.floor(seconds)), pad = (part: number) => String(part).padStart(2, '0');
  if (value < 60) return `${value} 秒`;
  return value < 3600 ? `${Math.floor(value / 60)} 分 ${pad(value % 60)} 秒` : `${Math.floor(value / 3600)} 小时 ${pad(Math.floor(value % 3600 / 60))} 分`;
}

export function elapsedSeconds(start: string | null, end: number | null): number | null {
  const from = start ? Date.parse(start) : NaN;
  return end !== null && Number.isFinite(from) ? Math.max(0, (end - from) / 1000) : null;
}

export const clock = (minute: number) => `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, '0')}`;

/** 把一天切成高峰和空闲相间的几段。 */
export function daySegments(periods: number[][]): {start: number; end: number; peak: boolean}[] {
  const segments = [];
  let at = 0;
  for (const [start, end] of periods) {
    if (start > at) segments.push({start: at, end: start, peak: false});
    segments.push({start, end, peak: true});
    at = end;
  }
  if (at < 1440) segments.push({start: at, end: 1440, peak: false});
  return segments;
}

/** 示例对话：新输入 3,000、命中缓存 9,000、输出 800。 */
export const SAMPLE = {input: 3000, cache: 9000, output: 800} as const;
export function sampleCost(rates: {input: Amount; cache: Amount; output: Amount}) {
  const part = (key: keyof typeof SAMPLE) => (Number(rates[key]) || 0) * SAMPLE[key] / 1e6;
  const parts = {input: part('input'), cache: part('cache'), output: part('output')};
  return {...parts, total: parts.input + parts.cache + parts.output};
}
