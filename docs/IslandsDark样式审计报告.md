# JetBrains Islands Dark 设计基准采集与样式审计报告

> 审计范围：`LAYOUT_SPEC.md`、全局样式 Token（`src/styles/base.css`、`src/styles/file-tree.css` 等）及核心组件样式（`App.vue`、`FileExplorer.vue`、`NarrowFileWorkbench.vue`、`TestsPane.vue`、`TestPanel.vue`、`TestCaseTabs.vue`、`TestCaseBody.vue`、`TestCaseBodyPane.vue`、`NarrowStatusBar.vue`、`FullscreenStatusBar.vue`、`ActivityBar.vue`、`Sidebar.vue`、`EditorPane.vue`、`EditorPaneGrid.vue`、`EditorTabs.vue`、`ContextMenu.vue`、`SettingsMenu.vue`、`ComponentsMenu.vue`、`AppDialog.vue`）。
>
> 约束原则：
> 1. 保留本项目现有的「极深黑底布 + 稍浅深灰岛」明暗极性，重点评估对比度与层级是否清晰，不强行反转为浅底布。
> 2. 视觉语法（灰阶差值、文字对比度、圆角嵌套比例、去贯穿细线）全端统一审计；交互密度（字号、行高、控件高度）仅审计桌面端（`data-input="fine"`），移动端（`data-input="coarse"` / `mobile`）严格保护 `LAYOUT_SPEC.md` §4.4 定义的触控密度（常规按钮 `>= 44px`、输入框字号 `>= 16px`；文件树行高以全局 `--tree-row-h: 30px` 为准）。

---

## 一、JetBrains Islands Dark 官方基准参数表

### 1.1 灰阶与对比度（色值、层级差与透明边框规则）

> **来源**：`JetBrains/intellij-community` 仓库 [`ManyIslandsDark.theme.json`](https://raw.githubusercontent.com/JetBrains/intellij-community/master/platform/platform-resources/src/themes/islands/ManyIslandsDark.theme.json)、[`expUI_dark.theme.json`](https://raw.githubusercontent.com/JetBrains/intellij-community/master/platform/platform-resources/src/themes/expUI/expUI_dark.theme.json) 及官方文档 [Supporting Islands Theme](https://plugins.jetbrains.com/docs/intellij/supporting-islands-theme.html)。

| 参数项 | JetBrains Islands Dark 基准值 | 说明 / 计算对比度 | 来源 |
| :--- | :--- | :--- | :--- |
| **画布底色 (`MainWindow.background`)** | `#26282C` (`gray-30`)；`alt` 变体为 `#33353B` (`gray-40`) | 同样用于 `MainToolbar` / `ToolWindow.Stripe` / `StatusBar` | `ManyIslandsDark.theme.json` |
| **岛屿背景 (`Editor` / `ToolWindow.background`)** | `#191A1C` (`gray-10`)；`alt` 变体为 `#212326` (`gray-20`) | 编辑器岛与侧栏工具窗岛保持同色等高 | `ManyIslandsDark.theme.json` |
| **画布 vs 岛屿对比度** | **规范要求 `≥ 1.20:1`**（实算默认 `#26282C` vs `#191A1C` = **`1.18:1`**，`alt` 版 `#33353B` vs `#212326` = **`1.33:1`**） | 规范明示暗色主题靠“底布与岛”明显色阶分离 | `Supporting Islands Theme` |
| **浮层 / 菜单背景 (`Popup.background` / `Menu.background`)** | `#26282C` (`gray-30`) + `1px` 边框 `#33353B` (`gray-40`) | 相对岛屿 `#191A1C` 对比度 **`1.18:1`**，并由 `borderColor` 收边 | `ManyIslandsDark.theme.json` |
| **列表 / 树悬停态 (`List.hoverBackground` / `Tree.hoverBackground`)** | `#FFFFFF10`（约 6.3% 白叠加 `#191A1C` → `#27282A`） | 相对岛屿对比度 **`1.18:1`**；通用控件/页签悬停为 `#FFFFFF17`（→ `#2E2F30`，**`1.30:1`**） | `ManyIslandsDark.theme.json` |
| **列表 / 树选中态** | 聚焦选中 `#2A4371` (`blue-50`)；失焦选中 `#33353B` (`gray-40`)；弱选中 `#233558` (`blue-40`) | 聚焦选中相对岛屿 **`1.77:1`**；失焦选中 **`1.42:1`** | `ManyIslandsDark.theme.json` |
| **外围边框透明化规则** | `StatusBar.borderColor`、`ToolWindow.Stripe.borderColor`、`MainToolbar.borderColor`、`ToolWindow.borderColor` 均设为 **`#191A1C00`**（100% 透明）；`Island.borderColor` 设为与 `ToolWindow.background` 同值 `#191A1C` | 彻底隐藏窗口外围/边栏的贯穿边框线，靠色阶与岛缝区分 | `Supporting Islands Theme` & `ManyIslandsDark.theme.json` |
| **文字三级色值** | 主文字 `text-default`: **`#D1D3D9`** (`gray-130`)<br>次级文字 `text-muted`: **`#9FA2A8`** (`gray-100`)<br>弱文字 `text-secondary`: **`#73767C`** (`gray-80`)<br>（禁用态 `text-disabled`: `#4C4F56`） | 在 `#191A1C` 上对比度分别为：<br>主 **`11.64:1`** / 次 **`6.81:1`** / 弱 **`3.82:1`** | `ManyIslandsDark.theme.json` |

### 1.2 圆角与间距（Swing `arc` 为直径 = 2 × CSS `border-radius`）

> **说明**：JetBrains 官方文档明确 `Island.arc = 20` 对应实际 UI 圆角 `10px`（`2x` 口径），[`DarculaButtonPainter.java`](https://raw.githubusercontent.com/JetBrains/intellij-community/master/platform/platform-impl/src/com/intellij/ide/ui/laf/darcula/ui/DarculaButtonPainter.java) 中 `RoundRectangle2D.Float(..., arc, arc)` 同样以直径传参；而 `*CornerRadius` 字段直接为半径（px）。

| 参数项 | JetBrains 原始配置值 | 折算 CSS 等效值 | 来源 |
| :--- | :--- | :--- | :--- |
| **外层岛屿圆角** | `Island.arc`: `20`（`compact`: `16`） | **`10px`**（紧凑档 `8px`） | `ManyIslandsDark.theme.json`、`Supporting Islands Theme` |
| **岛间缝隙** | `Island.borderWidth`: `6`（`Supporting Islands Theme` 默认表为 `5`，`compact`: `4`） | **`5px`（默认表 `4px`）**（官方标注实际视觉间距为 `borderWidth - 1px`） | `ManyIslandsDark.theme.json`、`Supporting Islands Theme` |
| **弹窗 / 菜单外圆角** | `PopupMenu.borderCornerRadius`: `8`（`ToolTip.borderCornerRadius`: `4`） | **`8px`**（单行 Tooltip **`4px`**） | `IdeaPopupMenuUI.java`、`JBUI.java`、`WindowRoundedCornersManager.java` |
| **内层按钮 / 输入框圆角** | `Button.arc`: `8`；`Component.arc`: `8`（`compact`: `6`） | **`4px`**（紧凑控件 `3px`） | `ManyIslandsDark.theme.json` |
| **内层列表 / 菜单 / 树选中项圆角** | `Popup.Selection.arc`: `8`、`Menu.Selection.arc`: `8`、`PopupMenu.Selection.arc`: `8`、`Tree.Selection.arc`: `8` | **`4px`** | `JBUI.java` |
| **页签选中 / 指示圆角** | `TabbedPane.tabSelectionArc`: `4`、`EditorTabs.underlineArc`: `4`、`Button.ToolWindow.arc`: `12`（`compact`: `8`） | 指示条 `2px` 半径（工具窗按钮 `6px` / `4px`） | `ManyIslandsDark.theme.json`、`JBUI.java` |

### 1.3 字号梯度与行高（桌面端）

> **来源**：[Typography](https://plugins.jetbrains.com/docs/intellij/typography.html)、[`JBFont.java`](https://raw.githubusercontent.com/JetBrains/intellij-community/master/platform/util/ui/src/com/intellij/util/ui/JBFont.java)、`ManyIslandsDark.theme.json`。

| 语义层级 | JetBrains 基准规格 | 默认字号 / 行高 | 来源 |
| :--- | :--- | :--- | :--- |
| **UI 字体栈** | 默认 `Inter`（代码区 `JetBrains Mono`） | 跨 OS 统一基准 `13` | `Typography` |
| **常规正文 (`Default`)** | `JBFont.regular()`，用于标签、输入框、树、表格、链接 | **`13px`** | `Typography`、`JBFont.java` |
| **多行说明正文 (`Paragraph`)** | 字号 `Default`，行高 `Default + 3` | **`13px` / 行高 `16px`**（约 `1.23`） | `Typography` |
| **弹窗/工具窗/对话框标题 (`Default semibold`)** | `JBFont.regular().asBold()` | **`13px`**（Semibold/Bold） | `Typography` |
| **次级 / 辅助 / 弹窗分组标题 (`Medium`)** | `JBFont.medium()` / `asBold()`：`Default - 1`；`Popup.Advertiser.fontSizeOffset: -1` | **`12px`** | `Typography`、`ManyIslandsDark.theme.json` |
| **小徽章 / 极小字 (`Small`)** | `JBFont.small()`：`Default - 2`（New UI 建议尽量升级用 `Medium` `12px`，仅极紧凑场景用 `Small`） | **`11px`** | `JBFont.java` |
| **页面级标题 (`H1` / `H2`)** | 文档规范：`H1 = Default + 5`、`H2 = Default + 3`；`JBFont.java`：`h1 (+9)`、`h2 (+5)`、`h3 (+3)`、`h4 (+1)` | 文档 **`18px` / `16px`**（代码 `22 / 18 / 16 / 14px`） | `Typography`、`JBFont.java` |

### 1.4 列表与控件密度（桌面端）

> **来源**：`ManyIslandsDark.theme.json`、`JBUI.java`。

| 控件项 | JetBrains 桌面端基准值 | 紧凑模式 (`compact`) | 来源 |
| :--- | :--- | :--- | :--- |
| **文件树 / 列表行高 (`Tree.rowHeight` / `List.rowHeight`)** | **`24px`** | `22px` | `ManyIslandsDark.theme.json`、`JBUI.java` |
| **常规按钮高度 (`Button.minimumSize`)** | **`28px`**（最小宽 `72px`） | `24px` | `ManyIslandsDark.theme.json` |
| **输入框高度 (`TextField.minimumSize`)** | **`28px`**（最小宽 `49px`） | `24px` | `ManyIslandsDark.theme.json` |
| **工具窗页头 / 编辑器页签栏高度** | `TabbedPane.tabHeight`: `40px`；`DebuggerTabs.tabHeight`: `35px`；`StripeToolbar.Button`: `37×40` | — | `ManyIslandsDark.theme.json`、`JBUI.java` |

---

## 二、本项目 vs JetBrains 核心参数逐项对比表

### 2.1 灰阶、对比度与外围去线（全端视觉语法）

| 审计维度 | 本项目当前值（深色默认 `:root` 及变体） | 参考基准 (Islands Dark) | 差异分析 |
| :--- | :--- | :--- | :--- |
| **画布底色 vs 岛屿背景** | 默认 `:root`：`--canvas-bg #070708` vs `--bg-panel #111113`；<br>`midnight` `#08090B` vs `#131518`；`oled` `#000` vs `#0E0E0E`；`forest` `#080C09` vs `#131B16`；`dusk` `#131216` vs `#212026`（`src/styles/base.css`） | 画布 `#26282C` vs 岛 `#191A1C`（方向相反，准则要求 **`≥ 1.20:1`**） | 本项目保留“深画布 + 亮岛”极性正确，但因 sRGB 暗端 γ 压缩，默认 `#070708` vs `#111113` 对比度仅 **`1.068:1`**（`oled` `1.088:1`、`midnight` `1.089:1`、`forest` `1.121:1`、`dusk` `1.154:1`），均显著低于 `1.20:1` 下限；关闭微光（`data-ambient="off"`）或暗屏下岛界较弱。 |
| **浮层 / 菜单背景分离** | `--bg-raised: #17171A`（与 `--bg-panel #111113` 差 6 阶），菜单 `border: none` + `--menu-shadow`（`src/styles/base.css`、`ContextMenu.vue`） | 浮层 `#26282C` vs 岛 `#191A1C` = **`1.18:1`** + `1px` 细边 `#33353B` | `#17171A` vs `#111113` 对比度仅 **`1.054:1`**。当菜单/浮层盖在编辑器岛上时，无边框仅靠暗阴影（`rgba(0,0,0,0.8)` 在 `#111113` 上几乎不可见）与 `1.05:1` 面差，边界辨识度偏弱。 |
| **文件树悬停 / 选中态** | 悬停 `--bg-hover-soft #18181B`（**`1.065:1`**）；<br>失焦选中 `color-mix(#232327 70%, #111113)`（≈ `#1E1E21`，**`1.134:1`**）；<br>聚焦选中 `--bg-hover #232327`（**`1.205:1`**）；<br>工作台预览 `--accent-face`（`rgba(14,99,156,0.18)`）（`src/styles/file-tree.css`） | 悬停 `#FFFFFF10`（**`1.18:1`**）；<br>失焦选中 `#33353B`（**`1.42:1`**）；<br>聚焦选中 `#2A4371`（**`1.77:1`**） | 本项目三阶梯度清晰（软悬停 < 失焦选中 < 聚焦选中），但整体对比度偏低一档：悬停态 `1.065:1`（JetBrains 为 `1.18:1`），常规树聚焦选中 `1.205:1`（JetBrains 失焦选中已有 `1.42:1`），普通暗屏上略暗。 |
| **文字主 / 次 / 弱三级** | 主 `--text #D7D7DA`（**`13.13:1`**）<br>次 `--text-dim #A0A0A5`（**`7.24:1`**）<br>弱 `--text-faint #7C7C82`（**`4.55:1`** on `#111113` / **`4.31:1`** on `#17171A`） | 主 `#D1D3D9`（`11.64:1`）<br>次 `#9FA2A8`（`6.81:1`）<br>弱 `#73767C`（`3.82:1`） | 本项目主/次/弱三级灰度曲线**优于或齐平** JetBrains 基准，`--text-faint` 在 `#111113` 上仍达到 WCAG AA（`4.55:1`）。但部分辅助微字（如 `TestCaseBodyPane.vue` `.field__count` 叠了 `opacity: 0.7`，`--io-empty` 仅 `rgba(255,255,255,0.25)`）可读性偏低。 |
| **外围边框与贯穿细线** | 主岛 `.pane--editor` / `.pane--tests` / `.wide-span-tests` / `.tests-pane.is-mobile-fullscreen` / `.nfw-scrim.is-mobile` 均已 `border: none` + `--island-rim: none`；<br>`NarrowStatusBar.vue` 与移动端底栏 `ActivityBar` 已实现无框透明落底布；<br>**例外残留**：<br>1. `App.vue` `.pane` 基础类仍有死属性 `border: 1px solid var(--border-soft)`；<br>2. `NarrowFileWorkbench.vue` `.nfw-card` 仍有 `1px solid var(--border)` 外框，且内部 `.nfw-header` / `.nfw-tabs` / `.nfw-splitter` / `.nfw-preview__head` 堆叠了 4 道贯穿水平 `border-top/bottom`，移动端预览滑出另有 `border-top: 1px solid var(--border)`。 | 外围边栏与岛外框零描边（`#XXXXXX00`），岛内靠背景色阶或极弱局部暗缝分隔 | 顶层主工作区已高度契合 Islands 去线美学，但 `NarrowFileWorkbench` 内部仍沿用旧式“多条贯穿 1px 分隔线 + 外层白灰框”的卡片画法，与桌面端主岛“零框硬切”语言出现割裂。 |

### 2.2 圆角与间距（全端视觉语法）

| 审计维度 | 本项目当前值 | 参考基准 (Islands Dark) | 差异分析 |
| :--- | :--- | :--- | :--- |
| **外层岛屿圆角** | `--island-radius: 10px`（`src/styles/base.css`）<br>⚠️ `TestsPane.vue` `.is-narrow-bottom` 写成了未定义的 `var(--radius-island, 10px)` | **`10px`**（`Island.arc: 20`） | **完全一致（10px）**；唯 `TestsPane.vue` 存在变量名拼写漂移。 |
| **岛间缝隙** | `--workspace-pad: 8px`、`--island-gap: 6px`、`--pane-gap: 6px` | `Island.borderWidth: 6`（视觉 **`5px`**，规范默认 `4px`） | 6px 主/子缝 + 8px 外留白形成了干净的“外宽内紧”呼吸感，且为 4px 分隔条轨道保留了各 1px 缝底，略宽于 JetBrains `5px`（差异合理）。 |
| **弹窗 / 菜单外圆角** | `AppDialog`: `--dialog-radius: 10px`<br>`ComponentsMenu`: `--menu-radius-lg: 10px`<br>`ContextMenu` / `SettingsMenu` / `tests-float`: `calc(6px * 0.92) = 5.52px` | **`8px`**（`PopupMenu.borderCornerRadius: 8`） | 菜单与悬浮小岛 `5.52px` 偏小且含非整数小数，与主岛 / 对话框 / `ComponentsMenu` `10px` 家族不统一；内层条目 `3.68px` 与外框 `5.52px` 差仅 `1.84px`（而容器 `padding` 为 `3.68px`），**同心圆角几何倒挂**（理想嵌套应满足 `外圆角 ≈ 内圆角 + padding`，即 `8px ≈ 4px + 4px`）。 |
| **内层按钮 / 页签 / 列表选中项圆角** | 大多数内层按钮/胶囊：`6px`（运行钮、样例胶囊、`nsb-btn`、`meta-input`、`nfw-tab`）；<br>部分图标钮/文件树选中行/菜单条目/编辑器内部输入框：`4px`（或 `3.68px`）；<br>确认弹窗按钮：`7px`（`app-dialog__btn`）；<br>宽屏活动栏方块：`10px`；<br>手机端底栏激活胶囊：`8px` | **`4px`**（`Button.arc: 8`、`Component.arc: 8`、`Tree/Menu/Popup.Selection.arc: 8`） | 存在多套混用（`3.68px / 4px / 6px / 7px / 8px / 10px`）。文件树 `4px` 行圆角与 `4px` 容器水平 padding 符合同心；`7px` 按钮等属于局部零散档位。 |

### 2.3 字号梯度与行高（仅审计桌面端 `data-input="fine"`）

| 审计维度 | 本项目当前值（桌面端 `fine`） | 参考基准 (JetBrains Typography) | 差异分析 |
| :--- | :--- | :--- | :--- |
| **UI 字体栈** | `--ui-font`: `'Inter Web', 'Inter', ...`；`--mono-font`: `ui-monospace, 'SF Mono', 'JetBrains Mono', ...` | `Inter` + `JetBrains Mono` | 与 JetBrains 官方完全一致。 |
| **常规正文 (`body` / 树 / 输入框)** | `--font-size-body: 13px`、`--font-size-input: 13px`、`body { font-size: 13px }` | **`13px`** | 基准对齐（`13px`）。但 `AppDialog` 按钮/部分表单/页签使用了 `12.5px`、右键菜单乘 `--menu-scale: 0.92` 后变成 `11.96px`（中文界面在非整数 px 下易出现字体网格对齐发虚）。 |
| **次级文案** | 分散使用 `12px`（`NarrowStatusBar`、`TestPanel`、`TestsPane` 标题、`TestCaseTabs`）和 `11.5px`（状态栏 `EditorPane`、表单标签 `.meta-label`、`explorer__notice`） | **`12px`**（`JBFont.medium()` = `Default - 1`） | 主体符合 `12px` 档，但 `11.5px` 与 `12.5px` 混杂制造了不必要的亚像素梯度。 |
| **小徽章 / 角标 / 极小文字** | 快捷键/错误/字段头：`11px`（菜单快捷键 `11px × 0.92 = 10.12px`）；<br>耗时单位 `.elapsed__unit` / 行数 `.field__count` / `.field__verdict`：**`10px`**；<br>Markdown 统计单位 `.md-stat__unit`：**`8px`**；<br>CF 标签：**`9px`** | `Small` 下限 **`11px`**（且 New UI 推荐能用 `12px` 则不用 `11px`） | **明显偏小**：`8px / 9px / 10px / 10.12px` 在桌面常规 DPI 屏幕上均低于 JetBrains 最小字号下限 `11px`，可读性折损。 |
| **常规正文行高** | 树节点：`20px`（`20 / 13 = 1.54`）；<br>表单与搜索输入：`1.4`（`18.2px`）；<br>列表结果：`1.35`；<br>多行错误/提示：`1.4 ~ 1.6` | 多行正文 `line-height: 16px`（`1.23`）；单行控件跟随字体自然居中 | 多行描述 `1.45~1.6` 对中英文混排更友好，属于合理本地化；部分微件写死 `line-height: 1`（如 `.nsb-btn`、`.field__verdict`）。 |

### 2.4 列表与控件密度（仅审计桌面端 `data-input="fine"`；附移动端保护核查）

| 审计维度 | 本项目当前值 | 参考基准 | 差异分析 |
| :--- | :--- | :--- | :--- |
| **桌面端文件树行高 (`--tree-row-h`)** | **`24px`**（`src/styles/base.css`） | JetBrains `Tree.rowHeight`: **`24px`**（compact `22px`） | **24px 与 JetBrains 原生完全一致**；与 `LAYOUT_SPEC.md` §4.4 写的 `26px ~ 28px` 略有差异（24px 更贴近 JetBrains 桌面紧凑基准）。 |
| **桌面端常规按钮高度 (`--ctrl-h`)** | 全局 `--ctrl-h: 28px`；<br>局部硬编码：`NarrowFileWorkbench` 页头图标/标签 `26px / 24px`、行内操作 `20px`、预览钮 `22px`；`NarrowStatusBar` 按钮 `24px`；`TestsPane` 窄底栏最大/最小按钮 `24px`；`TestPanel` 运行钮 `28px`、空态按钮 `32px` | JetBrains `Button.minimumSize` 高度：**`28px`**（compact `24px`） | 全局 `--ctrl-h: 28px` 与 JetBrains 基准完全对齐；部分桌面组件未消费 `--ctrl-h`，在 `20px / 22px / 24px / 26px / 28px / 32px` 之间碎片化。 |
| **桌面端输入框高度** | 宽屏 `.explorer__search-input` / `.meta-input` 消费 `--ctrl-h`（**`28px`**）；<br>`NarrowFileWorkbench` `.nfw-search` 硬编码 **`26px`**；<br>行内新建/重命名 `.tree-item__input` 硬编码 **`22px`** | JetBrains `TextField.minimumSize` 高度：**`28px`**（compact `24px`） | 主输入框 `28px` 符合基准；树内编辑框 `22px` 嵌入 `24px` 行内合理；`nfw-search` 26px 为非标中间值。 |
| **【保护核查】移动端 (`coarse` / `mobile`) 触控密度** | `--tree-row-h: 30px`、`--ctrl-h: 44px`、`--font-size-body: 14px`、`--font-size-input: 16px`、底栏按钮 `48px`（`src/styles/base.css`、`ActivityBar.vue`） | 保护 `LAYOUT_SPEC.md` §4.4 触控密度（按钮 `>= 44px`、输入框字号 `>= 16px`；文件树行高按 `--tree-row-h: 30px` 保留） | 已严格维持 `>= 44px` 按钮与 `16px` 输入框防缩放；后续桌面端密度调整不得波及移动端触控尺寸。 |

---

## 三、分优先级优化建议（含精确 CSS 变量与组件）

> 以下所有建议均严格保持**「极深黑底布 + 稍浅深灰岛」**明暗极性，且**绝不缩小任何移动端触控密度**。

### P0：明显违和 / 低于可用基准下限的问题

1. **拉开深色画布、停靠岛与浮层三层灰阶对比度（保留深画布+亮岛极性）**
   - **现状问题**：默认深色下 `--canvas-bg` (`#070708`) vs `--bg-panel` (`#111113`) 仅 **`1.068:1`**（低于 JetBrains 规范下限 `1.20:1`），`--bg-raised` (`#17171A`) vs `--bg-panel` 仅 **`1.054:1`**，且全站采用 Zero-Border 无描边设计，导致关闭微光或暗屏环境下岛界与浮层界限极弱。
   - **优化建议**：
     - 保持极深画布 `#070708` 不动，将 Z=1 岛屿材质 `--bg-panel` / `--bg-editor-pane` / `--bg-tab-active` 从 `#111113` 微抬至约 `#17171A ~ #191A1D`（相对 `#070708` 达到 **`≥ 1.18~1.22:1`**；注意同步更新 Monaco `editor.background`），同时将 Z=2 浮层 `--bg-raised` 抬升至 `#212226 ~ #232428`（相对 Z=1 岛达到 **`≥ 1.18:1`**）。
     - 同步校准 `midnight`（当前 `1.089:1`）、`oled`（当前 `1.088:1`）、`forest`（当前 `1.121:1`）的岛面亮度，确保关闭微光时岛界依然清晰；若 `oled` 需保黑，则参照 `contrast` 赋予极低饱和暗灰微沿（`--island-rim`）兜底。
   - **涉及文件 / 变量**：`src/styles/base.css`（`--bg-editor`、`--bg-panel`、`--bg-editor-pane`、`--bg-tab-active`、`--bg-raised` 及 `midnight` / `oled` / `forest` 主题覆盖块）、`src/services/monaco/` 中对应 `editor.background`。

2. **消除桌面端 < 11px 的微缩字号与非整数缩放（`--menu-scale: 0.92`）**
   - **现状问题**：菜单家族乘以 `--menu-scale: 0.92` 后正文变成 `11.96px`、快捷键变成 `10.12px`；同时存在 `8px`（`.md-stat__unit`）、`9px`（`cf-console.css` 标签）、`10px`（`.elapsed__unit`、`.field__count`、`.field__verdict`）等大量低于 JetBrains 最小档 `11px` 的字号。
   - **优化建议**：
     - 桌面端（`data-input="fine"`）将 `--menu-scale` 归为 `1`（或明确只缩紧内边距而不再对 `font-size` 做 `0.92` 倍缩放），让菜单正文落回标准 `13px`（或次级 `12px`）、快捷键落回 `11px ~ 12px`。
     - 将全站桌面端小于 `11px` 的字号（`8px / 9px / 10px`）统一收敛至 **`11px`**（极窄角标底线，如 `.field__count`、`.elapsed__unit`、`.md-stat__unit`），次级信息统一为 **`12px`**。
   - **涉及文件 / 变量**：`src/styles/base.css`（`--menu-scale`）、`src/components/ContextMenu.vue`、`src/components/SettingsMenu.vue`、`src/components/ComponentsMenu.vue`、`src/components/TestPanel.vue`（`.elapsed__unit`）、`src/components/EditorPane.vue`（`.md-stat__unit`）、`src/components/TestCaseBodyPane.vue`（`.field__count`、`.field__verdict`）、`src/styles/cf-console.css`。

---

### P1：质感提升（圆角同心、去贯穿线与状态反馈）

3. **统一浮层圆角层级，修复菜单内外圆角同心关系**
   - **现状问题**：`ContextMenu` / `SettingsMenu` / `tests-float` 外圆角为 `5.52px`、条目 `3.68px`、容器水平内距 `3.68px`，既与 `ComponentsMenu` / `AppDialog` 的 `10px` 割裂，也违反同心圆角规律（内 `4px` + 距 `4px` 应得外 **`8px`**，正好对应 JetBrains `PopupMenu.borderCornerRadius: 8` + `Selection.arc: 8` (`4px`)）。
   - **优化建议**：
     - 统一浮层/弹出菜单外圆角为 **`8px`**（比主岛 `10px` 略收一档以体现浮层尺度），内层悬停胶囊保持 **`4px`**、容器内距 `4px`（`8 = 4 + 4` 严格同心）。
     - `TestsPane.vue` `.tests-pane.is-narrow-bottom` 中未定义的 `var(--radius-island, 10px)` 修正为全局唯一变量 **`var(--island-radius)`**。
   - **涉及文件 / 变量**：`src/styles/base.css`、`src/components/ContextMenu.vue`、`src/components/SettingsMenu.vue`、`src/components/EditorPaneGrid.vue`（`.tests-float`、`.tests-toggle-hint`）、`src/components/TestsPane.vue`（`.tests-pane.is-narrow-bottom`）。

4. **清理 `NarrowFileWorkbench` 贯穿分隔线与硬外框，对齐 Islands 无框语汇**
   - **现状问题**：`NarrowFileWorkbench` 作为与主岛平级的文件工作台，在 `desktop-narrow` 下外层 `.nfw-card` 画了 `1px solid var(--border)` 白灰硬框，内部又画了 **4 条**通栏 `border-top/bottom`（页头下、标签条下、分隔条上下、预览页头下），偏“老式分割线盒子”。
   - **优化建议**：
     - 桌面窄屏 `.nfw-card` 参照 `AppDialog` / 悬浮岛策略：去掉硬描边 `border: 1px solid var(--border)`（仅 `contrast` 主题保留），依靠 `--bg-raised` 与 `--drawer-scrim` + `--shadow-float` 定界。
     - 内部 `.nfw-header`、`.nfw-tabs`、`.nfw-preview__head` 移除静态通栏 `border-bottom`（可复用 `Sidebar` 的 `.is-scrolled` 仅在列表滚动时显影发丝线），三段之间改用背景微差（如 `--bg-panel` / `--bg-editor-pane`）或柔和留白自然区隔。
   - **涉及文件 / 变量**：`src/components/NarrowFileWorkbench.vue`（`.nfw-card`、`.nfw-header`、`.nfw-tabs`、`.nfw-splitter`、`.nfw-preview__head`）。

5. **提升文件树悬停/选中态及浮层轮廓的可辨识度**
   - **现状问题**：文件树鼠标悬停 `--bg-hover-soft #18181B` 相对 `#111113` 只有 `1.065:1`（JetBrains 悬停为 `1.18:1`），常规点击选中的 `--bg-hover #232327` 对比度 `1.205:1`（JetBrains 聚焦选中为 `1.77:1`，失焦选中都有 `1.42:1`），亮环境下不易一眼锁定当前聚焦行。
   - **优化建议**：
     - 若按 P0 将岛面抬升至 `#17171A ~ #191A1D`，需同步将 `--bg-hover-soft` 与 `--bg-hover` 按比例上移，使深色文件树悬停达到 **`~1.15:1`**、聚焦选中达到 **`~1.35:1 ~ 1.50:1`**，同时不抢占蓝色预览高亮。
     - 浮层 `--menu-shadow` 在保持“无外边框”的前提下，提高浮层与岛面明度差至 `≥ 1.18:1`，或在深色非 OLED 主题上加入极其克制的微光内沿，确保同色叠层时不融边。
   - **涉及文件 / 变量**：`src/styles/base.css`（`--bg-hover`、`--bg-hover-soft`、`--menu-shadow`）、`src/styles/file-tree.css`。

---

### P2：可选微调（桌面端密度一致性与冗余清理）

6. **收敛桌面端（`data-input="fine"`）控件高度与非标字号**
   - **现状问题**：桌面端已定义 `--ctrl-h: 28px`（与 JetBrains `28px` 一致），但 `NarrowFileWorkbench` 页头搜索框 (`26px`) / 按钮 (`26px`) / 页签 (`24px`)、`AppDialog` 按钮 (`30px` / `12.5px`)、`EditorTabs` (`12.5px`) 存在零散硬编码。
   - **优化建议**：
     - 桌面端主输入框（如 `.nfw-search`）统一消费 `var(--ctrl-h)`（`28px`）或显式归入桌面紧凑档 `24px`，减少 `26px` 中间尺寸。
     - 将 `12.5px`（`.app-dialog__btn`、`.editor-tabs__item`、`.drag-ghost__label`、`.md-insert__*`）逐步统一至 **`12px`**（次级/紧凑标签）或 **`13px`**（正文），形成 `13px / 12px / 11px` 清晰三阶。
   - **涉及文件 / 变量**：`src/styles/base.css`（`.app-dialog__btn`）、`src/components/NarrowFileWorkbench.vue`、`src/components/EditorTabs.vue`、`src/components/EditorPane.vue`。

7. **移除死样式规则并对齐 `LAYOUT_SPEC.md` 桌面端文件树行高口径**
   - **现状问题**：`App.vue` `.pane` 上保留了注记为“死属性”的 `border: 1px solid var(--border-soft)`；同时 `LAYOUT_SPEC.md` §4.4 记录桌面端 `--tree-row-h` 为 `26px ~ 28px`，与 `src/styles/base.css` 实际 `24px`（及 JetBrains `24px` 基准）存在偏差。
   - **优化建议**：删除 `.pane` 上的冗余 `border` 声明（仅由 `::after` + `--island-rim` 统一管控高对比主题边框）；并可将 `LAYOUT_SPEC.md` §4.4 的桌面端 `--tree-row-h` 同步为 `24px`（与 JetBrains Islands Dark 一致）。
   - **涉及文件**：`src/App.vue`（`.pane`）、`LAYOUT_SPEC.md`。

8. **补齐空态/计数微字的弱对比度下限**
   - **现状问题**：`src/styles/base.css` 中 `--io-empty: rgba(255, 255, 255, 0.25)` 与 `TestCaseBodyPane.vue` 中 `.field__count`（`--text-faint` 叠加 `opacity: 0.7`）在深色岛面上实际对比度接近或低于 `2.5:1`。
   - **优化建议**：移除 `.field__count` 的额外 `opacity: 0.7`（直接用 `--text-faint`，已达 `4.55:1`），并将 `--io-empty` / `--io-gutter` 适度提亮至 `rgba(255, 255, 255, 0.34 ~ 0.38)` 或复用 `--text-faint`，保持视觉降噪的同时避免在暗屏上隐身。
   - **涉及文件 / 变量**：`src/styles/base.css`（`--io-empty`、`--io-gutter`）、`src/components/TestCaseBodyPane.vue`、`src/components/TestCaseBody.vue`。
