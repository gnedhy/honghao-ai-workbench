# 标志

产品名「搭子」，英文 DAZI。文件都在 `brand/`，SVG 是原件，WebP 是界面里用的同一张图。

| 文件 | 什么时候用 | 积木最小高度 |
| --- | --- | --- |
| `dazi-zh-*` | 平时用这个 | 32px |
| `dazi-en-*` | 位置窄，或全英文页面 | 32px |
| `dazi-zh-en-*` | 正式介绍、封面 | 72px，再小换成 `dazi-zh-*` |
| `dazi-mark` | 只放积木 | 32px |
| `icon-rounded` | 应用图标，96px 以上；64px 以下用 `icon-rounded-small` | 图标 32px |
| `icon-square` | 系统会自己切圆角的地方，如手机桌面 | 图标 32px |

- `-light` 放在浅色底上，`-dark` 放在深色底上。
- 画布四周的留白是标志的一部分，不裁，也不让别的内容压进去。画布高度是积木的 1.362 倍，积木 32px 就是画布 44px。
- 界面里统一用 `src/components/BrandMark.tsx`，要换写法只改那里的文件名。
