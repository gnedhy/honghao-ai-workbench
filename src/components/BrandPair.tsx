import './brandPair.css';

const logos={light:[new URL('../../design-system/assets/brand/honghao-zh-en-light.webp',import.meta.url).href,new URL('../../design-system/assets/brand/dazi-zh-en-light.webp',import.meta.url).href],dark:[new URL('../../design-system/assets/brand/honghao-zh-en-dark.webp',import.meta.url).href,new URL('../../design-system/assets/brand/dazi-zh-en-dark.webp',import.meta.url).href]};
export const SLOGAN='宏昊人自己的 AI 搭子';

/** 宏昊和搭子的标志并排，深浅色各一套。大小由放它的地方定。 */
export function BrandPair() {
  return (['light','dark'] as const).map(mode=><span key={mode} className="brand-pair" data-mode={mode}><img src={logos[mode][0]} alt="宏昊化工"/><i/><img src={logos[mode][1]} alt="搭子"/></span>);
}
