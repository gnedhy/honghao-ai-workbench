# 组件索引

做界面之前先查这里，用现成的。样式数值看[设计系统](../design-system/DESIGN_SYSTEM.md)，怎么取舍看[设计判断](../design-system/DESIGN_JUDGEMENT.md)。文件没有写目录的，都在 `src/components/`。

## 浮层和窗口

| 要做什么 | 用什么 |
| --- | --- |
| 菜单、单选、多选、二级菜单 | `WorkbenchMenus.tsx` 的 `WorkbenchOptionMenu`；右上角的「…」用 `MoreMenu.tsx` |
| 挨着按钮的小面板、筛选、日期 | `Pop.tsx` 的 `Pop`、`Panel`；改名、资料这类用 `PopPanel.tsx` |
| 浮层放在哪里 | `place.ts` 的 `placeMenu`，页面不自己算位置 |
| 悬停弹出、移开收起 | `safeZone.ts` 的 `useSafeZone` |
| 看一样东西的弹窗 | `DialogPane.tsx` |
| 设置、账号、意见反馈这类窗口 | `Window.tsx`，逐级返回用 `src/settings/stack.tsx` |
| 删除、移除前问一句，没保存就离开 | `Interaction.tsx` 的 `DiscardChangesDialog`、`useUnsavedChanges` |
| 关闭时先播完动画 | `ghost.ts` 的 `useGhost` |
| 手机底部面板、往下拖着关、避开键盘 | `sheet.ts` |
| 手机左滑返回 | `backStep.ts` 的 `useBackStep`、`useBackPages` |
| 操作后的小提示、悬停提示 | `Toaster.tsx` 的 `toast`；`Tooltip.tsx` |

## 输入和卡片

| 要做什么 | 用什么 |
| --- | --- |
| 输入框 | `Composer.tsx`；页面底部的用 `src/chat/PageComposer.tsx` |
| 输入框变成卡片、卡片飞走和收回 | `src/chat/cardMotion.ts` |
| 安排卡、项目卡、企业微信卡、传文件卡、AI 请人补信息 | `src/workbenches/ArrangeCard.tsx`、`ProjectCard.tsx`；`src/chat/WecomCard.tsx`、`UploadCard.tsx`、`ReplyForm.tsx` |
| 搜这一页、全局搜索 | `PageFind.tsx`；`SearchPanel.tsx` |
| 一格输入、密码、新密码 | `PasswordField.tsx`、`NewPasswordFields.tsx` |
| 提交按钮：转圈、打勾、没成晃一下 | `DoneButton.tsx` |
| 开关 | `Switch.tsx`，设置页用 `src/settings/ui.tsx` 的 `Toggle` |
| 拖文件进来的提示 | `DropHere.tsx` |

## 页面骨架

| 要做什么 | 用什么 |
| --- | --- |
| 侧栏、收起后的小面板、手机底部导航 | `Sidebar.tsx`、`SidebarFly.tsx`、`PhoneNav.tsx` |
| 顶栏、页面栏目 | `TopBar.tsx`、`PageTabs.tsx` |
| 空的、没找到、没读出来 | `Blank.tsx` 的 `Blank`、`NotRead` |
| 正在读取 | `WorkbenchLayout.tsx` 的 `WorkbenchLoading` |
| 打开时才下载的页面 | `onDemand.tsx` |
| 设置里的行、卡片、折叠 | `src/settings/ui.tsx` |
| 应用卡片和进出动画 | `src/screens/AppGrid.tsx`、`appFlight.ts` |
| 工作台页面清单 | `src/workbenchRegistry.ts`，接入步骤看[工作台接入](agents/workbench-integration.md) |

## 图标、头像和数字

| 要做什么 | 用什么 |
| --- | --- |
| 普通图标 | `src/icons.ts`，不从图标库直接引入 |
| 工作台图标 | `appIcons.tsx`，只在这里登记 |
| 项目图标和颜色 | `ProjectMark.tsx`、`ProjectLook.tsx` |
| 文件图标 | `FileIcons.tsx` |
| 头像 | `UserAvatar.tsx` |
| 标志 | `BrandMark.tsx`；和公司标志并排用 `BrandPair.tsx` |
| 未读数字和小点 | `NewsBadge.tsx`，写什么字在 `newsText.ts` |
| 会滚动的数字和进度条 | `Rolling.tsx` |

## 动效

| 要做什么 | 用什么 |
| --- | --- |
| 是否关掉动画 | `src/motion.ts` 的 `lessMotion` |
| 列表里收走一行、撑开一行 | `foldRow.ts` |
| 移动、落位的弹性 | `settle.ts` |
| 看板拖动、卡片换列 | `BoardDrag.tsx`、`BoardMoves.tsx` |
| 伙伴 | `src/buddy/` |

## 聊天

| 要做什么 | 用什么 |
| --- | --- |
| 聊天页 | `src/screens/ConversationScreen.tsx`，数据在 `src/chat/useChatWorkspace.ts` |
| 正文、图表、图片和看板回复 | `src/chat/MessageBody.tsx`、`ReplyVisual.tsx`、`visualCards.tsx`、`visualBoard.tsx` |
| 执行过程、计划 | `src/chat/RunActivity.tsx`、`PlanCard.tsx`、`PlanConfirm.tsx` |
| 文件卡片、预览、资料库 | `src/chat/FileCards.tsx`、`FilePreview.tsx`、`FileLibrary.tsx` |
| 图片放大 | `src/chat/ImagePreview.tsx` |
| 回答依据、评价 | `src/chat/AnswerEvidence.tsx`、`AnswerFeedback.tsx` |

## 共同的行为

- 首次读取、没有内容、读取失败是三种样子，不混在一起。后台刷新保留已有内容；没有权限时立即清空。
- 提交中不能重复点，也不能关窗口。结果以接口返回为准，不等动画播完。
- 失败写清原因，留着已经填的内容，能再试。
- 关闭后光标回到打开它的按钮。Esc 先关最上面一层。
- 开关显示真实生效的状态，没保存成功就弹回去。
- 零和没有数据是两回事，没有数据写「—」或说明，不写 0。

改了公用部件，要看所有用到它的页面。不同目录之间能不能互相引用，由 `scripts/frontend-boundaries.json` 规定，`npm run check:frontend` 会查。
