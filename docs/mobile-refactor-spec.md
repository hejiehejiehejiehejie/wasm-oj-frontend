# 移动端三级工作台重构规格书（Mobile 3-Level Workspace Spec）

## 0. 全局不可逾越红线（所有子代理必须遵守）
1. **桌面端零破坏**：严禁改变 `editorPanes` 及桌面端默认布局/Tab 行为；共享组件只允许通过新增可选 props（且默认值为桌面端旧行为）或独立移动端分支兼容。
2. **禁止修改依赖**：不引入任何新 npm 包（包括 UI 库、Vue Router、Pinia）。
3. **样式与文案规范**：必须复用项目现有 CSS 变量与 Scoped CSS，遵循 `postcss-pxtorem` 习惯，严禁硬编码主题色；改动后必须通过 `npm run lint`（含 `lint-css.mjs` / `lint-text.mjs`）。
4. **Monaco 保活原则**：Level 1 ↔ Level 2 切换严禁销毁 Monaco 实例（禁止用 `v-if` 卸载编辑器容器）；当评测面板高度变化或视图回到 Level 2 时，必须确保触发一次 `layout()` 重排。
5. **纯 JS 防御式编程**：所有新增状态导出、组件 props 必须附带 JSDoc 注释与合法默认值，避免 `undefined` 崩溃。

---

## 1. 状态契约（Phase 1 唯一真相源）

在现有移动端状态 composable / service 中，将原四态互斥 `mobileActiveView` 演进为以下正交状态（保留模块级响应式单例）：

```js
// 1. 一二级主层级：'hub'（Level 1 文件大厅） | 'editor'（Level 2 沉浸编码）
// 对 usePersistentRef 里的旧缓存值做一次性兜底迁移：
// 'files' | 'more' -> 'hub'；'code' | 'judge' -> 'editor'
mobileLevel: ref('hub' | 'editor')

// 2. Level 3 评测面板状态：'collapsed' | 'half' | 'full'
// 仅在 mobileLevel === 'editor' 时有效；切回 'hub' 时自动重置为 'collapsed'
mobileJudgeSheetState: ref('collapsed' | 'half' | 'full')

// 3. 移动端独立全屏覆盖层（彻底替代把设置/工具塞进代码标签栏）：
// null | 'settings' | 'sync' | 'tool:<toolId>'
mobileOverlay: ref(null | string)

// 4. 标签栏右侧“已打开文件总览”下拉面板开关
mobileTabPopoverOpen: ref(false)
```

### 核心行为契约
- **纯化移动端代码标签**：移动端处于编辑态时，标签栏只展示代码文件 Tab（过滤或拦截设置页、组件工具页）；移动端触发“打开设置/组件工具”时，改为设置 `mobileOverlay`，不再往代码标签列表推入非代码页（桌面端逻辑保持原样）。
- **回退闭环（统一封装 `handleMobileBack()`）**：按以下优先级逐级关闭，供左上角 `←`、遮罩点击及 Tauri/浏览器返回事件复用：
  1. `mobileOverlay !== null` → 清空 `mobileOverlay`
  2. `mobileTabPopoverOpen === true` → 关闭下拉
  3. `mobileJudgeSheetState !== 'collapsed'` → 降回 `'collapsed'`
  4. `mobileLevel === 'editor'` → 切回 `'hub'`
- **空标签闭环**：在移动端关闭最后一个代码标签时，自动将 `mobileLevel` 切回 `'hub'`。
- **点击文件下钻**：在 Level 1 单击代码文件 → 打开/激活该文件并设置 `mobileLevel = 'editor'`；长按文件才弹出只读快速预览浮层。

---

## 2. 分模块 UI 与交互规格

### 模块 A：Level 2 顶部三段式标签栏（单行，高 40~44px，绝不在上方加第二层顶栏）
- **左固定区（约 40px）**：`←` 返回图标，点击调用 `handleMobileBack()` 退回 Level 1。
- **中滚动轨道（`flex: 1, min-width: 0`）**：
  - 仅渲染代码文件标签，保留现有圆角激活卡片视觉。
  - 左右边缘使用 CSS `mask-image` 做 12px~16px 渐隐遮罩，消除文字硬截断。
  - 单标签设置 `max-width: 55vw`（约 170~185px），保证相邻标签可见。
  - 仅激活标签显示关闭按钮 `×`，非激活态隐藏 `×` 防误触；未保存文件用状态点提示。
- **右固定区（约 36~40px）**：标签总览按钮（`⌄` 或带已开文件数角标），点击展开纵向列表（支持完整查看长文件名、单独关闭、关闭其他、新建临时文件，顶部可放 2~3 个当前编辑高频开关如自动换行/字号）。

### 模块 B：Level 2 底部上下文执行栏 + Level 3 评测面板
- **键盘收起态底栏（替代原 4 栏导航）**：
  - 左侧：评测状态触发区（如 `>_ 样例 0/3` / 编译状态徽标），点击或上滑拉起 `mobileJudgeSheetState = 'half'`。
  - 右侧：高频主按钮 `▶ 运行`（点击触发运行并自动展开至 `'half'` 查看结果）与 `提交` 入口。
- **键盘弹起态**：底部上下文执行栏隐藏让位，无缝切换为原有触屏快捷按键条，严禁两者同时出现。
- **Level 3 评测 Bottom Sheet**：
  - 支持 `half`（约 45~50% 视口高，上半屏保留代码可视与滚动）与 `full`（约 90%+ 视口高，用于样例增删编辑、长 Diff 对比与提交）两档切换（顶部拖拽手柄 + 点击展开/收起按钮双保险，避免纯手势在移动端浏览器冲突）。
  - 点击编译错误行号时，自动将编辑器滚动定位到该行并高亮（若当前是 `full` 态则自动降为 `half` 态以便看到代码）。

### 模块 C：Level 1 工作台大厅（合并原「文件」+「更多」）
- **单行顶栏**：左侧为工作区/目录标题；右侧放 云同步状态图标 + 全局设置图标（`⚙`）。
- **主体区**：PWA 未安装横幅（已安装或关闭后隐藏）+ 文件树（增删改、单击进 Level 2、长按预览）。
- **底部活跃会话迷你条**：当存在已打开代码文件时，底部悬浮单行迷你条（显示当前活跃文件名 + 最近评测状态点），点击直接切回 `mobileLevel = 'editor'`。
- **原「更多」归宿**：点击顶栏 `⚙` 打开 `mobileOverlay = 'settings'` 全屏覆盖层（带明确返回按钮），收纳外观、快捷偏好、帮助反馈与全部设置。
