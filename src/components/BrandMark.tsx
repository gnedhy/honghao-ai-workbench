const mark = new URL("../../design-system/assets/ai-xiaozu-mark.svg?no-inline", import.meta.url).href;

export function BrandMark() {
  return <img className="brand-mark" src={mark} width="32" height="32" alt="" />;
}
