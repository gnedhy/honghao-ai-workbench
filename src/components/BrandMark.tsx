import { useDark } from "../colorMode";

// 平时用中文版。要换成英文或中英版，把下面两处文件名里的 zh 换成 en 或 zh-en 就行，文件都在同一个文件夹
const light = new URL("../../design-system/assets/brand/dazi-zh-light.webp", import.meta.url).href;
const dark = new URL("../../design-system/assets/brand/dazi-zh-dark.webp", import.meta.url).href;

/** 「积木 + 搭子」标志，全站同一个。画布四周的留白是标志的一部分，不裁、不让别的内容压进去；高度由所在位置的样式决定，积木不小于 32px。 */
export function BrandMark({ onLight = false }: { /** 所在位置一直是浅色底，如导出的图片 */ onLight?: boolean }) {
  const isDark = useDark();
  return <img className="brand-mark" src={isDark && !onLight ? dark : light} width="81" height="44" alt="搭子" />;
}
