# AI小组设计系统

本项目界面视觉的唯一来源（2026-12 起）。硬性约束写在根目录 `AGENTS.md`「界面设计规范」一节；组件入口与交互行为仍以 `docs/components.md` 为准。

| 文件 | 用途 | 谁读 |
| --- | --- | --- |
| `DESIGN_SYSTEM.md` | 品牌、颜色、字体、间距、圆角、层级、动效、图标，以及「已定决策」 | 改界面前必读 |
| `COMPONENTS.md` | 7 个组件的规格与状态，以及在本项目的实现入口 | 改界面前必读 |
| `IMPLEMENTATION.md` | 参考页（Tailwind）→ 本项目（CSS 变量 + lucide）的写法对照、接入步骤、旧变量过渡、例外 | 改界面前必读 |
| `REFERENCE_PAGES.md` | 参考页面与本项目界面的对应关系、范围 | 改界面前必读 |
| `reference/*.html` | 已按规范改好的参考页面（标准答案） | 对照着改 |
| `tokens.json` | 唯一的 token 来源 | — |
| `tokens.css` | 由 `tokens.json` 生成的 CSS 变量（浅色 + 深色 + 字号） | 由 `src/styles.css` 引入 |
| `check-ui.mjs` | 自查脚本：`node design-system/check-ui.mjs <文件>` | 每批改完运行 |
| `assets/` | 品牌标志与「问 AI」虹彩球 SVG | — |
| `build_tokens.py` | 从 `tokens.json` 重新生成 `tokens.css` | 只在改 token 时用 |
| `CODEX_PROMPT.md` | 给人看的：怎么分批给 Codex 下指令 | 不属于规范 |

`tokens.css` 不要手改；要改 token 就改 `tokens.json`，再运行 `python design-system/build_tokens.py design-system/tokens.json design-system`。规范本身的修改需要用户确认，Codex 改界面时不改本文件夹。

在线版（私有，供设计讨论）：https://claude.ai/artifact/1Lev6jsYEXKjhsA9SKNTZP 。两边不一致时以本文件夹为准。
