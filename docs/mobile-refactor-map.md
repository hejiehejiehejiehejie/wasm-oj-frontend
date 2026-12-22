# 移动端重构代码测绘表（`docs/mobile-refactor-map.md`）

本文档为面向移动端架构重构的只读事实测绘，所有文件路径、行号与符号名均通过代码库实际搜索与读取验证。

---

## 1. `mobileActiveView` 全量引用清单

全局代码搜索显示：除设计文档 `docs/mobile-refactor-spec.md:14` 提及外，业务源码中**仅 `src/App.vue`** 定义并读写 `mobileActiveView`（共 29 行匹配）。

### `src/App.vue` 引用明细

| 行号 | 所属符号 / 上下文 | 读写类型 | 精确用途说明 |
| :--- | :--- | :--- | :--- |
| `L172` | `const mobileActiveView = ref('code')` | 定义 / 写入初始值 | 定义移动端四态互斥视图状态（`'code' \| 'files' \| 'tests' \| 'more'`），非持久化模块内 `ref` |
| `L173–175` | `watch(mobileActiveView, (view) => ...)` | 读取（watch 源） | 将 `view === 'tests'` 同步写入 `mobileTestsOpen.value`（`services/shellSettings.js`） |
| `L176–188` (`L179`, `L185`) | `panelVisible` (`computed({ get, set })`) | 读写（computed） | 仅当 `layoutMode.value === 'mobile'`：`get` 返回 `mobileActiveView.value === 'files'`；`set(next)` 写入 `next ? 'files' : 'code'` |
| `L648–656` (`L649`) | `mobileTestsStatusDot` (`computed`) | 读取 | 若 `!isMobileLayout.value \|\| mobileActiveView.value === 'tests'` 返回 `null`，否则计算评测状态红/绿/运行点 |
| `L658–710` (`L668`, `L676`, `L683`, `L692`) | `sidebarPanels` (`computed`) | 读取 | 在 `isMobileLayout.value` 分支构造底部 4 个主导航项的 `active` 状态：`explorer`（`=== 'files'`）、`code`（`=== 'code'`）、`tests`（`=== 'tests'`）、`more`（`=== 'more'`） |
| `L916–921` (`L920`) | `accessoryFlushBottom` (`computed`) | 读取 | 控制 `<TouchAccessoryBar>` 是否贴底无底圆角：排除 `isMobileLayout.value && mobileActiveView.value === 'code' && !keyboardUp.value`（此时底栏可见，需要底圆角与间距） |
| `L1128–1145` (`L1134`) | `watch(layoutMode, (next, prev) => ...)` | 写入 | 当切入 `next === 'mobile'` 时重置 `mobileActiveView.value = 'code'` 与 `mobileTestsOpen.value = false` |
| `L1636–1645` (`L1639`, `L1640`) | `selectSidebarPanel(id)` | 读写 | 接收 `<ActivityBar @select>`：映射 `explorer -> 'files'`、`tests -> 'tests'`、`more -> 'more'`、其余 `'code'`；若与当前相等则 `return`，否则赋值；切回 `'code'` 时在 `nextTick` 调用 `editorPane.value?.layout()`（`L1641–1643`） |
| `L1660–1663` (`L1661`) | `revealTestsPanel()` | 写入 | 当执行运行评测且评测面板未打开（`L2156`）时，在 mobile 下写入 `mobileActiveView.value = 'tests'`（注：此分支未调用 `editorPane.value?.layout()`） |
| `L1704–1708` (`L1705`, `L1706`) | `closeFileWorkbench()` | 读写 | 绑定到 `<NarrowFileWorkbench @close>`（`L3198`）；mobile 下若 `=== 'files'` 则切回 `'code'` 并在 `nextTick` 调用 `editorPane.value?.layout()`（`L1707`） |
| `L1844–1851` (`L1845`, `L1847`) | `stopBackMobileView = watchBackLayer(...)` | 读写（`backStack`） | 注册系统返回层（`priority: BACK_LAYER_PRIORITY.MOBILE_VIEW`）：当 `isMobileLayout.value && mobileActiveView.value !== 'code'` 激活；触发返回时重置为 `'code'` 并 `nextTick(() => editorPane.value?.layout())`；组件卸载时在 `L3045` 注销 |
| `L1859–1879` (`L1869`, `L1870`) | `watch([focusedTabId, editorViewActivationSeq], ...)` | 读写 | 任意文件标签或内置视图（设置/CF）被激活或聚焦（且非关闭前态引发）时，若处于 mobile 且非 `'code'`，强制拉回 `'code'` 并 `nextTick(() => editorPane.value?.layout())`（`L1871`） |
| `L2717–2722` (`L2718`) | `createFileInExplorer()` | 写入 | 移动端新建文件：先设 `mobileActiveView.value = 'files'`，再 `nextTick` 调 `narrowWorkbenchRef.value?.startCreate('file')` |
| `L2739–2744` (`L2740`) | `findFileInExplorer()` | 写入 | 移动端查找文件：先设 `mobileActiveView.value = 'files'`，再 `nextTick` 调 `narrowWorkbenchRef.value?.focusSearch()` |
| `L3099–3100` | `<main ref="workspace" class="workspace" :class="...">` | 读取（模板类绑定） | 绑定 `'is-mobile-full-stage': isMobileLayout && mobileActiveView !== 'code'` 与 `'is-mobile-tests-open': isMobileLayout && mobileActiveView === 'tests'` |
| `L3107` | `<section class="pane pane--editor">` | 读取（`v-show`） | `v-show="!(isMobileLayout && mobileActiveView !== 'code')"`；通过 `v-show` 而非 `v-if` 保活 Monaco 实例与滚动状态 |
| `L3194` | `<NarrowFileWorkbench>` | 读取（`v-if`） | `v-if="((isDesktopNarrow && narrowDrawerVisible) \|\| (isMobileLayout && mobileActiveView === 'files')) && !mdFullscreen"` |
| `L3246`, `L3261` | `<TestsPane mode="mobile-fullscreen">` | 读取 / 写入（`v-if` & `@close`） | `L3246`：`v-if="isMobileLayout && mobileActiveView === 'tests' && !mdFullscreen"`；`L3261`：`@close="mobileActiveView = 'code'"` |
| `L3266` | `<MobileMoreView class="mobile-more-fullscreen">` | 读取（`v-if`） | `v-if="isMobileLayout && mobileActiveView === 'more' && !mdFullscreen"` |

---

## 2. 核心模块路径、关键行号与符号定位

### 2.1 移动端底栏（Bottom Navigation Bar）
- **`src/App.vue`**
  - `L658–697`：`sidebarPanels`（`isMobileLayout` 下生成 4 个底栏项：`explorer` / `code` / `tests` / `more`）
  - `L648–656`：`mobileTestsStatusDot`
  - `L3343–3353`：`<ActivityBar v-if="layoutMode !== 'desktop-narrow'" v-show="(isMobileLayout || !panelVisible) && !mdFullscreen" ... @select="selectSidebarPanel" @run-tests="runAll" />`
  - `L4253–4293`：移动端底栏固定定位 CSS（`:where(html[data-layout='mobile']) .workspace :deep(.activity-bar)`，含 `.app.is-typing` 软键盘弹起时隐藏底栏与安全区占位逻辑）
- **`src/components/ActivityBar.vue`**
  - `L109–143`：`onPanelPointerDown`、`fireTestsLongPress`（长按 `tests` 450ms 触发 `emit('run-tests')`）、`onPanelClick`
  - `L174–187`：`MOBILE_ICON_SIZE = 23`、`iconOptics`
  - `L347`：`isMobile`（`layoutMode.value === 'mobile'`）
  - `L367–413`：`.activity-bar__group--panels`（移动端 4 格按钮、`.activity-bar__pill`、`.activity-bar__dot`）
  - `L438–493`：`v-if="!isMobile"` 隐藏桌面端组件菜单与设置齿轮区
  - `L715–887`：移动端底栏样式（`:where(html[data-layout='mobile'])`）

### 2.2 编辑器标签栏（Tab Bar）
- **`src/components/EditorPane.vue`**
  - `L1290`：`<EditorTabs v-show="!mdFullscreen && !stripEmpty" :pane-id="paneId" />`
- **`src/components/EditorTabs.vue`**
  - `L97–118`：`paneTabs`、`paneFocusedTabId`、`panePreviewId`
  - `L250–306`：`stripItems`（混合渲染 `chip` 分组头、`file` 文件标签、`view` 合成视图标签）
  - `L453–472`：`useTabDrag`（标签拖拽重排/拆窗）
  - `L1862–2083`：`<div role="tablist" class="editor-tabs__strip">` 模板结构
  - `L3475–3491`：`@media (pointer: coarse), (any-pointer: coarse)` 触屏保护（非激活标签隐藏关闭 `×`；激活标签关闭 `×` 扩展 `26×28` 透明命中热区）
- **`src/services/tabFlow.js`** & **`src/services/tabStrip.js`**
  - `tabFlow.js:1–198`：`focusedTabId`、`focusTab`、`closeTabItem`（统一文件与视图标签的聚焦与关闭流转）
  - `tabStrip.js:1–63`：`stripOrder`（计算带分组/芯片顺序的标签序列）

### 2.3 触屏快捷按键条（Touch Accessory Bar）
- **`src/App.vue`**
  - `L770–939`：`useMobileKeyboard()`、`editorFocused`、`accessorySuppressed`、`accessoryRecallable`、`hardwareKeyboardActive`、`noteHardwareKeyboard`、`onEditorFocusIn` / `onEditorFocusOut`、`onEditorGestureTap`、`recallTouchAccessoryBar`、`showTouchAccessoryBar`、`showTouchAccessoryRecall`、`accessoryVertical`、`accessoryFlushBottom`、`onTouchAccessoryAction`、`dismissTouchKeyboard`
  - `L3120–3127`：横屏竖置 `<TouchAccessoryBar variant="vertical" ... />`
  - `L3166–3174`：底部停靠 `<TouchAccessoryBar ... :flush-bottom="accessoryFlushBottom" />`
  - `L3179–3189`：收起后的右侧悬浮唤回钮 `<button class="touch-accessory-recall">`
  - `L3925–3964`：快捷按键条布局与安全区样式
- **`src/components/TouchAccessoryBar.vue`**
  - `L126–203`：`CONTROL_KEYS`、`SYMBOL_GROUPS_BY_LANGUAGE`、`resolveKey`
  - `L334–685`：横向滑动惯性状态机与点击/收起键盘控制
  - `L688–998`：光标控制板（cursor pad HUD）手势与移动逻辑
  - `L1000–1161`：按钮组与光标 HUD 模板
- **`src/components/EditorPane.vue`** & **`src/components/EditorPaneGrid.vue`**
  - `EditorPane.vue:1128–1273`：`applyTouchKey`、`execTouchKey`（通过 `defineExpose` 暴露）
  - `EditorPaneGrid.vue:936`：`execTouchKey` 代理到当前聚焦窗格
- **`src/composables/useMobileKeyboard.js`**
  - `L94`：`isTouchPointer = () => inputMode.value === 'coarse'`；维护 `keyboardUp`、`--vvh`、`--vv-top`、`KEYBOARD_MIN = 100`、`SHORT_VIEWPORT = 480`、`PAN_SLOP = 10`

### 2.4 评测视图（Judge / Test View）
- **`src/App.vue`**
  - `L3245–3262`：`<TestsPane v-if="isMobileLayout && mobileActiveView === 'tests' && !mdFullscreen" mode="mobile-fullscreen" class="mobile-tests-fullscreen" ... @close="mobileActiveView = 'code'" />`
  - `L4235–4243`、`:4291`：`.mobile-tests-fullscreen` 定位与样式
- **`src/components/TestsPane.vue`**
  - `L53–89`：`mode`（`'docked' | 'narrow-bottom' | 'mobile-fullscreen'`）、`isMobileFullscreen`
  - `L364–436`：`.tests-pane.is-mobile-fullscreen` 模板，声明 `#tests-pane-tabs`、`#tests-pane-context` Teleport 目标，并挂载 `<TestPanel variant="pane" :vertical-dock="isSideDocked || isMobileFullscreen">`
  - `L1353–1386`：`.tests-pane.is-mobile-fullscreen` 全屏样式
- **`src/components/TestPanel.vue`**
  - `L21`：`isMobile`（`layoutMode.value === 'mobile'`）
  - `L267–286`：`verticalBar`、`showHeaderVerdict`
  - `L454–561`：样例列表 / 卡片区（`ul.cases` 与 `<TestCaseTabs>`）及 `<Teleport defer>`
  - `L568–630`：`footer.panel__foot.is-vertical`（运行全部 / 添加样例操作栏）
  - `L1139–1200`：移动端评测面板布局样式
- **`src/components/TestCaseTabs.vue`**
  - `L36`：`isMobile`；`L909`、`L924` 移动端标签交互分支；`L1864–1925` `:where(html[data-layout='mobile']) .case-tabs*` 样式

### 2.5 文件树与文件工作台（File Tree / Workbench）
- **移动端与窄屏桌面专用：`src/components/NarrowFileWorkbench.vue`**
  - 挂载：`src/App.vue:3193–3199`（`v-if="((isDesktopNarrow && narrowDrawerVisible) || (isMobileLayout && mobileActiveView === 'files')) && !mdFullscreen"`，附带 `:class="{ 'mobile-files-stage': isMobileLayout }"` 与 `:keyboard-up="keyboardUp"`）
  - `L82–105`：`isMobile`、`isTouch`、`mobilePreviewOpen`、`mobilePreviewExpanded`、`mobileSearchOpen`
  - `L150–301`：`openTabGroups`、`onClickOpenTab`（触屏双点打开文件/单点预览切换逻辑）
  - `L305–499`：`visibleTreeRows`、`searchRows`、`onRowClick`、`openAndClose`
  - `L553–680`：`startCreate`（新建文件/目录）
  - `L1400–1456`：`collapseMobilePreview`、`onSearchFocus`、`keyboardUp` 监听、`backStack` 返回层监听
  - `L1745–1783`：`onMounted`
  - `L1805–2400`：`.nfw-open-section`、`.nfw-dir-island`、`.nfw-tree`、`.nfw-preview`、`.nfw-thumb-bar`、`.nfw-sheet-scrim` 模板
- **宽屏桌面专用：`src/components/Sidebar.vue` + `src/components/FileExplorer.vue`**
  - `App.vue:3269–3273` 仅在宽屏桌面侧栏分支渲染 `<Sidebar>` 与 `<FileExplorer>`

### 2.6 「更多」面板（Mobile More View）
- **`src/App.vue`**
  - `L3265–3268`：`<MobileMoreView v-if="isMobileLayout && mobileActiveView === 'more' && !mdFullscreen" class="mobile-more-fullscreen" />`
- **`src/components/MobileMoreView.vue`**（纯移动端独立整页组件，共 724 行）
  - `L1–351`：顶部「全部设置」入口（调用 `openSettingsTab()`）、工具/组件区（读取 `COMPONENT_GROUPS` 动态渲染，点击执行 `item.run()`）、云同步（`openSettingsTab('cloud')`）、安装/外观/偏好/帮助（`openSettingsTab('help')`）与问题反馈（`openFeedback()`），设置菜单快捷项复用 `SETTINGS_MENU_ROWS`

### 2.7 设置页与工具页打开逻辑（Settings / Tool Opening）
- **合成编辑器视图（打开后变成编辑器内页签）**
  - `src/services/editorViewIds.js:14–47`：定义 `EDITOR_VIEWS`（`settings`、`codeforces`）及 `isViewId()`
  - `src/services/editorViews.js`：
    - `L114`：`editorViewActivationSeq`
    - `L121–139`：`show(id)` 将视图页签插入 `focusedLeaf()`（通过 `placeTab`），置 `open/active` 并递增 `editorViewActivationSeq`
    - `L148–157`：`closeView`
    - `L174–191`：`deactivateViews` / `deactivateViewsIn`
    - `L319`：`settingsSectionEntry`（指定默认定位到的设置分组）
    - `L330–343`：`openSettingsTab(sectionId)`、`closeSettingsTab`、`deactivateSettingsTab`
    - `L351–358`：`openCodeforcesTab`、`closeCodeforcesTab`
    - `L365–379`：监听 `workspace.activeId` 与 `codeViewIntent.show` 自动失活视图页签
  - **`src/App.vue:1859–1879` 关键联动**：`watch([focusedTabId, editorViewActivationSeq])` 在移动端会自动将 `mobileActiveView.value` 切回 `'code'`，使设置页 / Codeforces 面板在 `<EditorPane>` 内以 `v-show` 渲染，从而退出 `'more'` / `'files'` / `'tests'`
  - **主要调用方**：`MobileMoreView.vue:93, 111, 128, 319`、`SettingsMenu.vue:967`、`services/settingsMenu.js:298, 316`、`services/activityBarPins.js:49, 62`、`App.vue:2131, 2401, 3009`、`Sidebar.vue:153`、`CfCodeforcesPanel.vue:286`
- **独立弹窗 / 浮层工具（不走编辑器页签）**
  - **倒计时**：`src/services/countdown.js:383–395`（`openCountdown()` 设 `countdown.open = true`，非宽屏设 `countdownCompact = layoutMode.value !== 'desktop-wide'`）→ `src/App.vue:3429` 渲染 `<CountdownCard v-if="countdownMounted" />`（`Teleport to="body"`）
  - **反馈弹窗**：`src/services/feedback.js:12`（`openFeedback()`）→ `src/App.vue:3433` 渲染 `<FeedbackDialog v-if="feedbackOpen" />`

### 2.8 Monaco 实例挂载与 `layout()` 调用位置
- **实例创建与挂载节点**
  - `src/components/EditorPane.vue:795–811`：`onMounted` 中调用 `monaco.editor.create(host.value, { ..., model: null, automaticLayout: true, ... })` 并存入 `editor = shallowRef(null)`
  - `src/components/EditorPane.vue:1413–1418`：`<div ref="host" class="editor-pane__host" v-show="!viewActive && ...">`
  - `src/components/EditorPaneGrid.vue:950, 972–985`：按 `layout.leaves` 渲染 `<EditorPane :pane-id="rect.id" :key="rect.id" ... />`
  - `src/App.vue:3106–3108`：外层 `<section class="pane pane--editor" v-show="!(isMobileLayout && mobileActiveView !== 'code')">`（`v-show` 保活，避免每次切换底栏 Tab 重建 Monaco）
- **全部 `layout()` 暴露与显式调用清单**
  - `src/components/EditorPane.vue:1261`：`defineExpose({ layout: () => editor.value?.layout(), ... })`
  - `src/components/EditorPane.vue:305`：软键盘状态变化进入 `keyboardUp` 时调用 `instance.layout()`
  - `src/components/EditorPane.vue:1003`：`watch(viewActive)` 退出设置/CF 视图回到代码编辑时在 `nextTick` 调用 `editor.value?.layout()`
  - `src/components/EditorPane.vue:1008`：`watch([mdViewMode, mdFullscreen])` Markdown 视图切换后 `nextTick` 调用 `editor.value?.layout()`
  - `src/components/EditorPane.vue:1047`：`watch(() => props.uiScale)` 界面缩放变更后 `nextTick` 调用 `instance.layout()`
  - `src/components/EditorPaneGrid.vue:931`：`defineExpose({ layout: () => focusedPane()?.layout(), ... })`
  - `src/App.vue:747, 758`：`beginNarrowTestsResize` 拖动窄屏底部评测高度过程与结束时调用
  - `src/App.vue:1142`：`watch(layoutMode)` 端形态切换后 `nextTick` 调用
  - `src/App.vue:1465, 1478, 1531`：`beginDrag` 桌面分栏拖拽过程与结束时调用
  - `src/App.vue:1630, 1642`：`selectSidebarPanel`（`desktop-narrow` 开关评测 / `mobile` 切回 `'code'` 后）
  - `src/App.vue:1657`：`revealTestsPanel`（`desktop-narrow` 分支；注意 `mobile` 分支 `L1660–1663` 未调用）
  - `src/App.vue:1707`：`closeFileWorkbench`（`mobile` 从 `'files'` 返回 `'code'` 后 `nextTick`）
  - `src/App.vue:1718`：`closeNarrowTests`（`desktop-narrow` 关闭评测抽屉后）
  - `src/App.vue:1848`：`stopBackMobileView`（系统返回回到 `'code'` 后 `nextTick`）
  - `src/App.vue:1871`：`watch([focusedTabId, editorViewActivationSeq])`（`mobile` 激活标签拉回 `'code'` 后 `nextTick`）

---

## 3. 桌面端与移动端共用文件清单及高耦合风险评估

### 3.1 高耦合核心文件（拆分移动端独立壳层的首要目标）

| 文件路径 | 同时承载的桌面能力与移动端能力 | 高耦合风险点 |
| :--- | :--- | :--- |
| `src/App.vue` (4515 行) | **桌面**：宽屏侧栏/树+底部评测停靠+拖拽分割条；**窄屏桌面**：`narrowDrawerVisible`+`NarrowStatusBar`+`narrowTestsOpen`；**移动端**：`mobileActiveView`+底栏+全屏评测/文件/更多+`TouchAccessoryBar` | 单文件承担三端总调度；`panelVisible` computed 与 `mobileActiveView` 语义复用；`watch([focusedTabId, editorViewActivationSeq])` 强绑定标签激活即强制跳转 `'code'` |
| `src/components/EditorPaneGrid.vue` (1560 行) | **桌面**：二叉树分屏渲染（`editorPanes.root`）、分屏分割线、`tests` 悬浮岛（`isTestsLeaf`）；**移动端**：通过 `visiblePaneRoot(root, includeTests)` 虚拟隐藏 `tests` 叶子节点 | 仅隐藏 `tests` 叶子但未压扁代码分屏树；移动端如果存在桌面残留的多分屏 `leaves`，`EditorPaneGrid` 仍会在窄屏里并排渲染多个 `<EditorPane>` |
| `src/components/EditorPane.vue` (2705 行) | **桌面**：Monaco、MD 预览/工具栏、设置页/Codeforces 合成视图、键盘快捷键空态、底栏状态栏（`footer.editor-pane__status`）；**移动端**：触屏选区手柄、放大镜、快捷按键条执行入口 `execTouchKey`、移动端空态快捷按钮（`L1599–1616`） | 把全屏型功能页（`EditorSettingsPanel`、`CfCodeforcesPanel`）耦合在代码编辑窗格的 `v-show` 内；同时包含桌面状态栏与触屏选区浮层逻辑 |
| `src/components/EditorTabs.vue` (3588 行) | **桌面**：Chrome 曲边反圆角标签、标签分组胶囊芯片与 SVG 包络线、预览斜体、拖拽拆窗分屏（`useTabDrag`）；**移动端**：共用同条标签栏 + `@media (pointer: coarse)` 隐藏未激活关闭钮 | 移动端若保留独立顶栏或文件切换器，现有组件耦合了分组包络、拖拽拆窗和合成视图标签（`settings`/`codeforces`）混排 |
| `src/components/ActivityBar.vue` (1003 行) | **桌面**：宽屏折叠侧栏后的 44px 竖向图标轨（含可拖出评测图标、置顶组件、ComponentsMenu、SettingsMenu 入口）；**移动端**：52px 底部 4-Tab 导航栏（含长按评测运行） | 同一份 `.activity-bar` 根据 `layoutMode` 在“竖向靠边停靠轨”与“横向底部 Tab 栏”间切换样式与数据结构；`desktop-narrow` 完全不渲染该组件 |
| `src/components/TestsPane.vue` (1388 行) + `TestPanel.vue` (1553 行) | **三端共用**：`mode='docked'`（桌面停靠）、`'narrow-bottom'`（窄屏桌面底部抽屉）与 `'mobile-fullscreen'`（移动全屏）以及桌面悬浮拖拽；`TestPanel` 还另有 `variant='sidebar'` | 依赖 `#tests-pane-tabs`、`#tests-pane-context` 等 `<Teleport defer>` 目标与多种高度/横竖栏条件（`verticalDock`、`isMobileFullscreen`），样式层大量混用 `:where(html[data-layout='mobile'])` 覆写 |
| `src/components/NarrowFileWorkbench.vue` (4011 行) | **窄屏桌面**：居中/抽屉浮窗文件工作台（带左侧分割预览窗、键盘导航）；**移动端**：全屏文件工作台（两段点击打开、底部预览抽屉、底部操作胶囊条与 ActionSheet） | 同一巨型 SFC（4011 行）同时维护桌面窄屏双栏预览缩放与移动端全屏交互、`backStack` 栈层及移动预览收起逻辑 |

### 3.2 次级共用 / 条件适配 SFC 与核心 Service

- **次级共用 SFC（按 `layoutMode` / `data-layout='mobile'` / `isTouchPointer` 适配 UI 或弹窗形态）**：
  - `src/components/TestCaseTabs.vue`（`isMobile` + `:where(html[data-layout='mobile'])` 样式）
  - `src/components/EditorSettingsPanel.vue`（`layoutMode !== 'desktop-wide'` 控制 `narrowHintKey` 提示与单列左右滑动导航、`watchBackLayer`）
  - `src/components/HelpPanel.vue`（`layoutMode === 'desktop-wide'` 控制评测引导重放按钮 `L110`）
  - `src/components/SettingsMenu.vue` & `src/components/ComponentsMenu.vue`（`layoutMode === 'mobile'` / 非 `desktop-wide` 时走底部抽屉/Sheet 形态与 `usePopoverLayer`）
  - `src/components/AppDialog.vue`（`isTouchPointer()` 输入防误触 + `data-layout='mobile'/'desktop-narrow'` 底部抽屉化 + `pushBackLayer`）
  - `src/components/NotificationCenter.vue`（`App.vue:3177` 桌面挂 `.pane--editor` 内 vs `App.vue:3404` 移动挂 `.workspace` 内 + `:where(html[data-layout='mobile'])` 居中/贴底位置）
  - `src/components/CountdownCard.vue`（`layoutMode !== 'desktop-wide'` 切 `compact` 紧凑胶囊）
  - `src/components/CfCodeforcesPanel.vue`（挂载于 `EditorPane` 内部，`addBackFallback` 接管移动/应用返回层）
  - `src/components/Sidebar.vue`、`SidebarSwitcher.vue`、`FileExplorer.vue`、`TestsGuide.vue`、`TabGroupCard.vue`、`ContextMenu.vue`（含 `isTouchPointer()`、`layoutMode` 判断或 `@media (pointer: coarse)` 命中区规则）
- **共用关键 Service / Composable（高状态耦合点）**：
  - `src/services/editorViews.js` & `editorViewIds.js` & `tabFlow.js` & `tabStrip.js`：将设置页与 Codeforces 强绑定为编辑器分屏叶子内的页签（`placeTab` 进 `focusedLeaf()`），移动端打开设置必然切回 `'code'` 标签页。
  - `src/services/editorPanes.js`：管理二叉树分屏状态，`visiblePaneRoot`（`L727` 等）只特殊处理了 `tests` 叶子，未对移动端做单窗格归一化。
  - `src/services/shellSettings.js`（`L225–298`）：全站 `layoutMode`（`desktop-wide` / `desktop-narrow` / `mobile`）与 `inputMode`（`fine` / `coarse`）唯一真相源，同步写入 `<html data-layout>` 与 `<html data-input>`。
  - `src/services/backStack.js`（`L234`, `L260`）：`watchBackLayer` 与 `addBackFallback` 仲裁移动端系统返回优先级。
  - `src/services/testsPaneDrag.js`、`services/testsGuide.js`、`services/countdown.js`、`services/fileMenuActions.js`、`composables/useMobileKeyboard.js`、`composables/usePopoverLayer.js`、`composables/useSelectionHandles.js`、`composables/useTreeDrag.js`。
- **当前已独立专供移动 / 触屏的 SFC**：
  - `src/components/MobileMoreView.vue`（移动端专用整页 SFC）
  - `src/components/TouchAccessoryBar.vue`（按触屏/软键盘态挂载，覆盖手机与触屏平板）

---

## 4. 静态校验规则摘要与主题 CSS 变量清单

### 4.1 `scripts/lint-css.mjs` 核心校验规则（`npm run lint:css`）
扫描 `src/` 下 `.css` 与 `.vue` `<style>` 块；默认仅 error 导致退出码为 1，加 `--strict` 参数时 warn 也报错退出 1。

| 规则名 | 默认级别 | 校验内容与例外 |
| :--- | :--- | :--- |
| `selector-comma-missing` (`L329–342`) | **error** | 选择器列表分行时，前一行末尾缺少逗号 `,`（多由误删逗号导致选择器合并失效） |
| `selector-html-not-first` (`L353–362`) | **error** | 复合选择器中出现 `html[...]` / `html.` 但未放在最前面（如 `.foo html[data-layout='mobile']` 不合法） |
| `selector-repeated-class` (`L368–380`) | **error** | 后代选择器中同一类名连续重复出现（如 `.foo .foo`） |
| `hover-without-gate` (`L383–389`) | **error** | `:hover` 选择器必须包含 `is-hoverable` 闸门（如 `:where(html.is-hoverable)`），防止触屏点击后 `:hover` 粘滞；`guide.css` / `privacy.css` 豁免 |
| `color-hardcoded` (`L407–412`) | **error** | 禁止在 `src/styles/base.css` 以外文件硬编码 `#hex` 颜色；`COLOR_OK_HEX`（`L63–68`）仅放行 12 个 Codeforces 段位等级色 |
| `radius-off-scale` (`L444–447`) | **warn** | `border-radius` 数值必须在允许阶 `{0, 4, 6, 10}` px 内；跳过 `var()`、四角不同形状、圆角 `>=100px`、`guide.css`/`privacy.css` 及 `RADIUS_OK` 白名单（`L93–127`） |
| `radius-pill` (`L431–436`) | **warn** | 禁止使用胶囊大圆角（`>= 100px`，如 `9999px` / `50%` 视作 `PILL_OK` 管控），仅允许开关轨道/圆点/头像等 `PILL_OK` 白名单元素（`L77–90`） |

### 4.2 `scripts/lint-text.mjs` 核心校验规则（`npm run lint:text`）
扫描 `src/` 下 `.vue`、`.js`、`.mjs` 文件，旨在拦截硬编码中文文案（强制走 i18n）。默认 `.vue` 报错（exit 1）、`.js/.mjs` 警告（exit 0），传 `--strict` 时全部报错退出 1。
- **跳过范围**：`src/i18n/**` 目录、注释、`<style>` 块、正则字面量；单行含 `lint-text-ok` 注释可豁免。
- **核心规则**：
  - `string-cjk`：双引号 / 单引号 / 模板字符串字面量及 HTML 属性值内出现汉字 `[\u3400-\u4dbf\u4e00-\u9fff]`。
  - `template-cjk`：Vue `<template>` 非注释文本节点中出现汉字或中文标点。

### 4.3 `src/styles/base.css` 常用主题 CSS 变量清单
主题架构：`:root` 定义默认深色（Obsidian Neutral），`:root[data-scheme='light']` 翻转浅色基座，文件下半部分包含 8 套主题覆写块（`midnight`、`oled`、`paper`、`leaf`、`dusk`、`forest`、`contrast`、`mist`，`L1235–1967+`）。

- **表面色（Surface / Background）**
  - `--canvas-bg` (`#070708` / light: `var(--bg-ground)` `#dcdfe4`)：画布底、岛屿外缝底色
  - `--bg-ground` (`#070708` / light: `#dcdfe4`)：壳层地面色
  - `--bg-editor` (`#131316` / light: `#fbfbfb`)：编辑器宿主底色
  - `--bg-editor-pane` (`#131316`)：Z=1 核心编辑岛 / 激活标签内芯实底
  - `--bg-panel` (`#131316` / light: `#fcfcfd`)：Z=1 停靠面板通用底色
  - `--bg-sidebar-solid` / `--bg-sidebar`：侧栏实底/透光底
  - `--bg-panel-head` (`#18181c`)、 `--bg-card` (`#18181c`)、`--bg-card-head` (`#151519`)
  - `--bg-raised` (`#1f1f24`)：Z=2 浮层（抽屉 / Sheet / 悬浮评测岛 / 菜单）实底
  - `--bg-fab` (`color-mix(in srgb, var(--bg-raised) 96.5%, #fff)`)：双联胶囊浮钮底
  - `--bg-control` (`#29292f`)、`--bg-control-hover` (`#33333a`)、`--bg-input` (`#0c0c0f`)、`--bg-field` (`rgba(0, 0, 0, 0.26)`)
  - `--bg-hover` (`#292930`)、`--bg-hover-soft` (`#1d1d22`)、`--bg-selection` (`#264f78`)、`--icon-hover-bg` (`rgba(255, 255, 255, 0.08)`)
  - `--bg-tab-active` (`#131316`)、`--bg-tab-hover` (`#2a2a2f`)、`--tabs-bar-bg` (`var(--bg-editor-pane)`)
  - `--drawer-scrim` (`rgba(0, 0, 0, 0.34)`)、`--dialog-scrim` (`rgba(0, 0, 0, 0.46)`)
  - `--menu-bg` (`var(--bg-raised)`)、`--toast-bg` (`rgba(31, 31, 36, 0.8)`)、`--dialog-bg` (`var(--menu-bg)`)
  - `--settings-surface` / `--settings-surface-strong` / `--settings-row-hover` / `--settings-btn-bg` / `--settings-btn-bg-hover`（`L803–808`，使用 `color-mix` 相对白/黑，兼容各主题）
- **文本色（Text）**
  - `--text` (`#d7d7da`)：主文本
  - `--text-dim` (`#a0a0a5`)：次要文本 / 未选中标签
  - `--text-active` (`#bcbcc1`)：选中图标栏文字
  - `--text-faint` (`#84848a`)：行号 / 弱辅助信息
  - `--text-on-accent` (`#f1f7f4`)：主色按钮反白字
  - `--menu-text` (`#d7d7da`)、`--menu-muted` (`#8f8f95`)、`--statusbar-text` (`#cfe3f2`)
- **边框、分隔线与岛屿轮廓（Border / Rim）**
  - `--border` (`rgba(255, 255, 255, 0.14)`)、`--border-soft` (`rgba(255, 255, 255, 0.08)`)
  - `--border-faint` (`rgba(255, 255, 255, 0.045)`)、`--border-divider` (`rgba(255, 255, 255, 0.06)`)、`--border-hairline` (`rgba(255, 255, 255, 0.065)`)
  - `--island-rim` (`none`，仅 `contrast` 主题画线)、`--island-ambient` (`none`，浅色主题提供外微影)
  - `--menu-border` (`rgba(255, 255, 255, 0.13)`)、`--case-border` (`rgba(255, 255, 255, 0.13)`)、`--io-card-line` (`rgba(255, 255, 255, 0.045)`)
- **圆角、间距、分割线与触屏密度 Token（Radius / Spacing / Density）**
  - 间距与圆角（`L392–404`, `L660–673`, `L751–752`）：
    - `--workspace-pad: 8px`、`--island-gap: 6px`、`--pane-gap: 6px`
    - `--island-radius: 10px`、`--menu-radius: 8px`、`--menu-item-radius: 4px`、`--tooltip-radius: 6px`、`--menu-radius-lg: 10px`、`--dialog-radius: 10px`、`--dialog-pad: 20px`
    - `--splitter-hit: 10px`、`--splitter-track: 4px`
    - `--ui-scale: 1`、`--ease-motion: cubic-bezier(0.2, 0, 0, 1)`、`--ease-fade: cubic-bezier(0.4, 0, 0.2, 1)`
  - 双密度令牌（`L2104–2116`，桌面默认 vs `html[data-input='coarse']`）：
    - `--tree-row-h`: `24px` → coarse `30px`
    - `--ctrl-h`: `28px` → coarse `44px`
    - `--font-size-body`: `13px` → coarse `14px`
    - `--font-size-caption`: `12px`、`--font-size-badge`: `11px`
    - `--font-size-input`: `13px` → coarse `16px`（防止 iOS 自动放大）
- **强调色与状态色（Accent / Status / Run）**
  - `--accent` (`#0e639c`)、`--accent-hover` (`#1177bb`)、`--accent-strong` (`#1f6feb`)、`--accent-deep` (`#0e4f8b`)、`--accent-text` (`#4fa8df`)、`--focus` (`#007acc`)、`--focus-ring` (`rgba(0, 122, 204, 0.28)`)
  - `--ok` (`#89d185`)、`--fail` (`#f48771`)、`--err` (`#e0a34e`)、`--info` (`#4fc1ff`)、`--warn` (`#c9a45c`)、`--hint-goose` (`#f5e6a8`)
  - 柔底面：`--ok-face`、`--accent-face`、`--accent-face-soft`、`--fail-face`、`--warn-face`、`--info-face`
  - 危险操作：`--danger-bg` (`#6d3a3a`)、`--danger-bg-hover` (`#854545`)、`--danger-text` (`#f0d7cf`)、`--danger-border` (`rgba(248, 113, 113, 0.3)`)
  - 运行按钮：`--run-accent` (`#3fb950`)、`--run-fg` (`#56d364`)、`--run-bg` / `--run-bg-hover` / `--run-bg-active`、`--run-green` (`#238636`)、`--run-green-hover` (`#2ea043`)、`--run-green-text` (`#d2dcd5`)

---

## 5. 现有 `puppeteer-core` 验证与构建脚本清单

`package.json` 依赖 `puppeteer-core: ^25.11.0`，仓库 `scripts/` 目录下共有 4 个调用 `puppeteer-core` 的脚本（全部自行拉起 `vite dev` 并使用 headless Chrome）：

1. **UI 全量回归验证：`scripts/verify-ui.mjs`**
   - **启动命令**：`npm run verify` 或 `node scripts/verify-ui.mjs`
   - **环境变量**：
     - `CHROME_PATH`（默认 `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`）
     - `VERIFY_PORT`（默认 `0`，由脚本找空闲端口传给 `vite dev --port <PORT> --strictPort`）
     - `SHOT_DIR`（截图输出目录，默认仓库根目录）
   - **启动与运行特征**：`headless: true`、`args: ['--no-sandbox', '--disable-gpu']`；包含桌面验证与窄屏/移动端验证（如 `verifyNarrowSmoke` 使用 `390×844`、`isMobile: true`、`hasTouch: true`、`deviceScaleFactor: 2` 及后续 J/K 窄屏专项检查，脚本内含对 `.activity-bar`、`.settings-menu`、`.nfw-*` 等当前选择器断言）。

2. **WASM 沙箱评测端到端验证：`scripts/verify-judge.mjs`**
   - **启动命令**：`npm run verify:judge` 或 `node scripts/verify-judge.mjs`
   - **环境变量**：`CHROME_PATH`、`VERIFY_PORT`
   - **启动与运行特征**：`headless: true`、`args: ['--no-sandbox', '--disable-gpu']`、`protocolTimeout: 900000`；驱动本地沙箱测试多语言编译运行与裁决结果。

3. **预编译头文件（PCH）构建：`scripts/build-pch.mjs`**
   - **启动命令**：`npm run pch:build`（保留临时文件：`npm run pch:build -- --keep`）或 `node scripts/build-pch.mjs [--keep]`
   - **CLI 参数**：`--keep`
   - **环境变量**：`CHROME_PATH`
   - **启动与运行特征**：`headless: true`、`args: ['--no-sandbox', '--disable-gpu']`、`protocolTimeout: 900000`；通过浏览器内 Clang 生成并导出 `bits/stdc++.h` PCH。

4. **应用商店宣传截图生成：`scripts/generate-store-screenshots.mjs`**
   - **启动命令**：`npm run screenshots:store` 或 `node scripts/generate-store-screenshots.mjs`
   - **环境变量**：`CHROME_PATH`、`SHOT_PORT`
   - **启动与运行特征**：`headless: true`、`args: ['--no-sandbox']`，视口 `1280×800`、`deviceScaleFactor: 2`（在 macOS 上结合 `sips` 做降采样输出）。
