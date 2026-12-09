export function readChartTheme() {
  const styles = getComputedStyle(document.documentElement);
  const color = (name: string) => `rgb(${styles.getPropertyValue(`--c-${name}`).trim()})`;
  return {
    grid: color("outline-variant"),
    tick: { fill: color("on-surface-variant"), style: { font: "var(--type-caption)" } },
    primary: color("primary"),
    comparison: color("on-surface"),
    rise: color("error"),
    fall: color("success"),
    point: color("surface-container-lowest"),
  };
}
