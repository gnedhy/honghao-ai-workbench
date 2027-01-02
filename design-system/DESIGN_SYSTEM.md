# 搭子设计系统 2.0

全部页面的视觉和写法以这里为准。数值只有一个来源：[tokens.css](tokens.css)，`:root` 是浅色，`:root.dark` 是深色。怎么取舍看[设计判断](DESIGN_JUDGEMENT.md)，用哪个现成部件看[组件索引](../docs/components.md)。

## 整体感觉

近白的底、纯白的卡片、很轻的影子，字是近黑。黄色一屏只用在一两处重点。图标和插画扁平，不做立体和写实。浅色、深色、手机是同一套设计的三种样子，一起做，一起查。

新代码只用 `--ds-*`。`--c-*`、`--type-*`、`--space-*`、`--control-*` 留给聊天里的图表回复和少数旧样式。

## 颜色

| 用途 | 变量 |
| --- | --- |
| 页面底、侧栏、卡片 | `--ds-page`、`--ds-side`、`--ds-card` |
| 卡片里的浅灰底、凹槽、胶囊 | `--ds-fill`、`--ds-well`、`--ds-pill` |
| 文字：正文、次要、说明、不可用 | `--ds-ink`、`--ds-ink-2`、`--ds-ink-3`、`--ds-ink-off` |
| 分隔线、浮层细边、输入框边 | `--ds-line`、`--ds-hair`、`--ds-field-line` |
| 悬停 | `--ds-hover` |
| 重点黄、黄底上的字、浅黄底 | `--ds-accent`、`--ds-on-accent`、`--ds-accent-soft` |
| 任务状态：没开始、在做、等别人、待验收、完成 | `--ds-idle`、`--ds-doing`、`--ds-wait`、`--ds-review`、`--ds-done` |
| 出错和删除 | `--ds-bad`、`--ds-bad-text`、`--ds-bad-soft` |

- 弹窗里的主按钮是黄底黑字；发送按钮、开关、选中的选项是黑色；其余按钮用浅灰底或白底。
- 圆点只表示状态。超期用红字，不用色块。层级、类别、部门写文字，不配颜色。
- 聊天里的图表回复有自己的配色和圆环样式，不按这一节改。

## 字体

字体是 `--ds-font`，中文用系统自带的苹方、小米、鸿蒙或微软雅黑。只有这几档，写 `font: var(--ds-text-15)`：

| 档位 | 用在哪 |
| --- | --- |
| 12、13 | 时间、数量、次要说明 |
| 14、15 | 列表、按钮、正文 |
| 16、17 | 卡片标题、聊天正文 |
| 20、24 | 页面和弹窗标题 |
| `--ds-num-30` / `44` / `56` | 大数字，配 `--ds-num-tight` 收紧字距 |

- 单行和列表用 `--ds-line-*` 行高，会折行的说明和正文用 `--ds-read-*`。
- 字重只有 400 和 500。例外：大号展示字 300，项目页标题、聊天和文档里的加粗 600。
- 一组数字大小一样，并加 `font-variant-numeric: tabular-nums`。
- 字号跟着设置里的「字号」变，不自己写 `px` 字号，也不写死行高和容器高度。

## 间距和尺寸

- 间距是 4 的倍数。页面内容最宽 `--ds-wide`（1080），聊天正文除外。
- 按钮 `--ds-button`（32），手机 `--ds-button-phone`（36）；输入框 `--ds-composer`（48）；手机上能点的范围至少 `--ds-touch`（44）。
- 图标只有 14、16、18、20、22、24 六种，从 `src/icons.ts` 引入。
- 圆角：标签 `--ds-radius-tag`、输入格 `--ds-radius-field`、小块 `--ds-radius-tile`、卡片 `--ds-radius-card`、浮层 `--ds-radius-float`、底部面板 `--ds-radius-sheet`、胶囊 `--ds-radius-pill`。

## 影子和层次

| 场合 | 变量 |
| --- | --- |
| 卡片 | `--ds-shadow-card` |
| 菜单、筛选、悬停小窗（背景不变暗） | `--ds-shadow-pop` |
| 搜索、任务详情（背景变暗） | `--ds-shadow-panel` |
| 弹窗 | `--ds-shadow-dialog` |
| 输入框、铃铛这类浮着的条 | `--ds-shadow-float`，正在输入时 `--ds-shadow-focus` |

变暗用 `--ds-scrim`，任务详情用 `--ds-scrim-task`。叠放顺序只用 `--ds-layer-*`。

## 动效

- 时长和曲线只用 `--ds-motion-*`：出现 `show`、消失 `hide`、点按 `tap`、打开 `open`、移动 `move`、抽屉 `drawer`、折叠 `fold`、变色 `tint`。
- 从点的地方长出来，关的时候回到那里。列表增减时其余的让位，不突然跳。
- 脚本里的动画先问 `lessMotion()`；关掉动画后，功能和先后顺序不变。
- 引用的动画名必须存在，检查脚本会查。

## 浮层

- 菜单、日期、筛选、小确认的位置只由 `src/components/place.ts` 计算。离按钮 8，离屏幕边至少 12；不盖住点的地方；侧栏里的往右开。
- 筛选不盖住它改的内容。悬停浮层用 `useSafeZone`，不自己计时。
- 手机上内容多的用底部面板，高度随内容，最多占七成。
- 每开一层都接上 `useBackStep`，手机左滑先关最上面一层。

## 深色

`<html class="dark">`，可选浅色、深色或跟随系统。深色只换变量的值，不另写一套样式。导出的图片固定用浅色。

## 标志和名字

产品名写「搭子」，英文 DAZI；「AI小组」只指部门。标志用 `BrandMark` 和 [assets/brand](assets/brand)，四周留白是标志的一部分；积木不小于 32 像素。工作台图标只登记在 `src/components/appIcons.tsx`。

## 检查

```bash
npm run check:ui         # 颜色、字号、字重、间距、圆角、影子、控件高度、图标大小、动效
npm run check:old-ui     # 旧版文字和样式、不存在的动画
npm run check:comments   # 注释里的日期、版本号和待办
```

三项都应为 0 处，每个 PR 会自动跑。确实要例外，在那一行写 `/* ds-allow: 原因 */`。脚本看不出来的要人看：对齐、遮挡、长名字、深色和手机。
