# AI小组设计系统

界面视觉的唯一来源。硬性约束写在根目录 `AGENTS.md`「界面设计规范」一节；组件入口与交互行为以 `docs/components.md` 为准。

| 文件 | 用途 |
| --- | --- |
| `DESIGN_SYSTEM.md` | 品牌、颜色、字体、间距、圆角、层级、动效、图标，以及「已定决策」 |
| `COMPONENTS.md` | 组件的规格与状态，以及在本项目的实现入口 |
| `IMPLEMENTATION.md` | CSS 写法、布局、深色主题、允许的例外和自查方法 |
| `tokens.json` | 唯一的 token 来源 |
| `tokens.css` | 由 `tokens.json` 生成的 CSS 变量，由 `src/styles.css` 引入 |
| `build_tokens.py` | 重新生成 `tokens.css` |
| `check-ui.mjs` | 自查脚本：`node design-system/check-ui.mjs <文件>` |
| `assets/` | 品牌标志与「问 AI」虹彩球 SVG |

改界面前先读前三份。`tokens.css` 不要手改：改 `tokens.json`，再运行 `python design-system/build_tokens.py design-system/tokens.json design-system`。规范本身的修改需要用户确认。
