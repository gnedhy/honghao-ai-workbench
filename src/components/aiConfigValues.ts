// Presentation validation only; the server remains authoritative.
type Amount = string | number;
const scale = 1_000_000_000_000n;

// The ledger returns decimal strings with at most twelve fractional digits.
function scaledAmount(amount: Amount) {
  const text = String(amount);
  const [whole, fraction = ''] = (/e/i.test(text) ? Number(amount).toFixed(12) : text).split('.');
  return BigInt(whole) * scale + BigInt(fraction.padEnd(12, '0'));
}

export function money(amount: Amount | bigint) {
  const units = typeof amount === 'bigint' ? amount : scaledAmount(amount);
  const fraction = (units % scale).toString().padStart(12, '0').replace(/0+$/, '').padEnd(2, '0');
  return `¥${(units / scale).toLocaleString('zh-CN')}.${fraction}`;
}

export function budgetUsage(totals: {cost_cny: Amount; pending_cny: Amount}, budget: Amount | null = null) {
  const used = scaledAmount(totals.cost_cny) + scaledAmount(totals.pending_cny);
  const limit = budget === null ? null : scaledAmount(budget);
  const balance = limit === null ? null : limit - used;
  let notice = '';
  if (balance !== null && limit !== null) {
    if (balance < 0n) notice = `已超出预算 ${money(-balance)}`;
    else if (balance === 0n) notice = '已达预算';
    else if (used * 5n >= limit * 4n) notice = '已达预算的 80%';
  }
  const percent = limit !== null && limit > 0n ? `已使用 ${used * 100n / limit}%` : '';
  return {used: money(used), percent, remaining: balance === null ? '未设置预算' : money(balance > 0n ? balance : 0n), notice};
}

export function aiAmountError(value: string, maximum: number, optional: boolean): string {
  if (value === '') return optional ? '' : '请填写金额';
  const parts = value.match(/^(?:\d+(?:\.(\d*))?|\.(\d+))(?:e([+-]?\d+))?$/i);
  if (!parts || !Number.isFinite(Number(value)) || Number(value) < 0) return '请输入有效非负金额';
  if (Number(value) > maximum) return `金额不能超过 ${maximum.toLocaleString('zh-CN')} 元`;
  if ((parts[1]?.length ?? parts[2]?.length ?? 0) - Number(parts[3] ?? 0) > 12) return '金额最多支持十二位小数';
  return '';
}

export function queueElapsed(start: string | null, readAt: number | null): string {
  if (!start || !readAt || !Number.isFinite(Date.parse(start))) return '—';
  const seconds = Math.max(0, Math.floor((readAt - Date.parse(start)) / 1000));
  return seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`;
}
