export function readChartTheme() {
  const styles = getComputedStyle(document.documentElement);
  const color = (name: string) => `rgb(${styles.getPropertyValue(`--c-${name}`).trim()})`;
  return {
    grid: color("outline-variant"),
    tick: { fill: color("on-surface-variant"), style: { font: "var(--type-caption)" } },
    line: color("on-surface"),
    emphasis: color("primary-container"),
    point: color("surface-container-lowest"),
  };
}
