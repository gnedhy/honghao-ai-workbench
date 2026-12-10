const shanghaiTime = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function formatDateTime(value?: string | Date | null) {
  if (!value) return "—";
  const time = value instanceof Date ? value : new Date(value);
  return Number.isNaN(time.getTime()) ? "—" : shanghaiTime.format(time);
}
