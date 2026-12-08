# Monaco 0.56 输入兼容层加固与统一收口改造计划（IME_COMPAT_HARDEN_PLAN）

> **目标读者**：单兵执行改造的开发者或低阶模型。本文档为**零歧义执行规范**——所有文件路径、函数签名、状态字段、阈值常量、迁移步骤、测试用例与验收命令均已定死，按顺序逐项落地即可。
>
> **背景约束**：
> - 编辑器保持 `monaco-editor@0.56.0`，不升级内核、不禁用 Chrome 的原生 `EditContext`。
> - 个人开发者缺乏多品牌真机矩阵，因此必须将**所有决策逻辑下沉到零 DOM / 零 Monaco 依赖的纯 JS 状态机**，用 Vitest“魔鬼输入法时序回放”提供确定性回归防线，并用 `?paste-diag=1` 50 条事件黑匣子实现“真机一键抓包 -> 10 秒转单测”。
> - **Fail-Safe 铁律**：宁可漏触发兼容补丁，绝不误删代码、绝不重字/双插、绝不卡死状态、绝不误伤 Find Widget 或 Chrome `EditContext`。

---

## 1. 现状对抗性漏洞基线（本计划必须全部根除）

| 编号 | 现状代码位置 | 漏洞根因 | 本计划对应的根治设计 |
|---|---|---|---|
| V1 | `EditorPane.vue:792-834` + `firefoxCompositionBridge.js:13-18,51-57` | `EditorPane.vue` 先以 `model: null` 创建实例，在 `setModel` 前调用 `installFirefoxCompositionBridge` 导致 `editor.getDomNode()` 返回 `null`（死代码）；且一旦修复挂载顺序，`data: target.value` 会在桌面 Firefox / 桌面 UA 安卓平板（Monaco `isAndroid=false`）上把整页源码覆写进当前行 | 统一挂在稳定的容器 `host` 上；且组字滞后补发严格限定 `capabilities.needsAndroidCompositionLagBridge`（`isFirefox && isAndroidUA`），非 Android UA 绝对不启用 |
| V2 | `EditorPane.vue:948-965` + `lineStartBackspaceGuard.js:188-207` | Monaco 每次 `setModel`（切换任意标签页或关闭空页签再开）都会销毁并重建 `<textarea class="inputarea">`；原守卫只在 `onMounted` 绑定一次，切一次文件即永久失联 | 彻底删除 `requestAnimationFrame(bind)` 与直接绑死某个 `textarea` 实例的做法；改为在稳定 `host` 捕获阶段统一监听，按事件实时校验 `isOwnMonacoTextArea(event.target, editor, host)` |
| V3 | `pasteIndentGuard.js:217-230,264-265` | `host` 捕获阶段未校验 `event.target`，在 Monaco Find/Replace Widget 中粘贴多行文本会被劫持并写入主编辑器正文 | 统一通过 `isOwnMonacoTextArea` 过滤所有 `textarea` 通道 DOM 事件，Find/Replace/Peek Widget 一律直接放行 |
| V4 | `pasteIndentGuard.js:130-145,201-230,289-301` | 未检 `cancelable`、`isComposing`、`readOnly`（不可取消提交导致双插重字）；`EditContext` 单窗格焦点放宽在 Find Widget 聚焦时可能误投递；`lastFocusedEditor` 与 `DIAG` 定时器卸载未清理 | `textarea` 通道强制要求 `cancelable === true && !isComposing && !readOnly`；`EditContext` 通道强制 `!readOnly` 且排斥非编辑器焦点（如 `.find-widget` 含 `activeElement`）；卸载清理全部引用与定时器 |
| V5 | `lineStartBackspaceGuard.js:87-91,134-156,181-182` | 行首刚发 `compositionstart('')` 尚未发非空 `compositionupdate` 时按退格会击穿 `pendingPreeditLen === 0` 误删上一行换行；反之若输入法静默放弃 5 字预编辑不发 `compositionend`，会吞掉后续 5 次退格 | 改用带时间戳的 `col1Preedit` 状态（涵盖 `compositionstart` 400ms 宽限窗口 + 非空预编辑 1500ms TTL 超时自愈），单次退格或超时后自愈，既不误删也不卡死 |
| V6 | `lineStartBackspaceGuard.js:111-130` + `firefoxCompositionBridge.js:24-34` | 桌面 UA 平板上若守卫 `composing` 滞留而 Monaco 内部已非组字态，派发 `compositionstart`+`compositionend` 会无端开关组字触发 `.ime-input` 闪烁及拦截器；三守卫状态分裂、缺互斥管道 | 合并为单一状态机、单份 `composing` + `COMPOSITION_STALE_MS` 超时自愈 + 互斥优先级管道（`PasteIndent -> LineStartBackspace -> CompositionLagBridge`）+ 统一重入锁 |
| V7 | `pasteIndentGuard.js:184-198` | 手机拼音/英文联想一次上屏多字后 150~300ms 内，某些输入法发无 `keydown` 软回车 `'\n'` 会被误判为粘贴拆行，破坏正常回车自动缩进 | 仅当「前序多字符输入本身是非组字批量写入（`!isComposing`）且非单次正常联想词」或已发生过含换行多行粘贴时，才打开拆行 `\n` 窗口，并收紧窗口为 `250ms` |
| V8 | 全局 | 缺少逃生开关与离线可回放抓包格式，个人开发者线上遇到新输入法怪癖时无法止血也难写回归测试 | 增加 `?no-ime-compat=1` URL 逃生开关；`?paste-diag=1` 升级为 50 条标准化 JSON 环形缓冲黑匣子 + 一键复制 |

---

## 2. 目标目录结构与文件职责

新增目录 `src/services/monaco/textareaCompat/`，彻底取代原来分散的 3 个补丁文件：

```text
src/services/monaco/textareaCompat/
├── index.js                         # 唯一对外入口：installMonacoInputCompat(editor, host)
├── capabilities.js                  # 纯函数：环境能力探测 + ?no-ime-compat=1 + ?paste-diag=1
├── stateMachine.js                  # 纯 JS 核心决策状态机（零 DOM / 零 Monaco 依赖）
├── editContextHook.js               # 仅 Chrome/Edge EditContext 通道薄封装（模块加载时 hook）
├── domAdapter.js                    # 薄 DOM / Monaco 胶水层（稳定挂在 host 捕获阶段）
├── diagBlackbox.js                  # ?paste-diag=1 50 条事件环形缓冲 + 复制 JSON 浮层
└── __tests__/
    ├── stateMachine.spec.js         # 魔鬼输入法时序回放单测（纯 Node 环境，至少 15 条场景）
    ├── domAdapter.spec.js           # @vitest-environment jsdom（Find 隔离 / setModel 重建 / dispose / 逃生开关）
    └── diagBlackbox.spec.js         # @vitest-environment jsdom（50 条环形缓冲 / JSON 格式 / 零开销关闭态）
```

**旧文件处理方式**：
- 改造完成后**直接删除**以下 3 个旧文件（先用 `git grep` 确认全仓无其他引用）：
  - `src/services/monaco/pasteIndentGuard.js`
  - `src/services/monaco/firefoxCompositionBridge.js`
  - `src/services/monaco/lineStartBackspaceGuard.js`
- `src/components/EditorPane.vue` 仅保留单一入口调用：
  - 导入 `installMonacoInputCompat`（来自 `../services/monaco/textareaCompat/index.js`）。
  - 删除 `releasePasteGuard`、`releaseLineStartBackspaceGuard`、`installFirefoxCompositionBridge` 相关 3 处挂载与 2 处卸载，替换为单个 `let releaseInputCompat = null`，在 `onMounted` 中调用 `releaseInputCompat = installMonacoInputCompat(instance, host.value)`，在 `onBeforeUnmount` 中调用 `releaseInputCompat?.(); releaseInputCompat = null`。

---

## 3. 核心设计规范（零歧义接口与状态转移）

### 3.1 `capabilities.js`（纯函数环境探测）

```js
/**
 * @typedef {Object} InputCompatCapabilities
 * @property {boolean} disabled                        // URL 含 ?no-ime-compat=1 时为 true
 * @property {boolean} diagEnabled                     // URL 含 ?paste-diag(=|&|$) 时为 true
 * @property {boolean} isFirefox                       // /Firefox\//.test(ua)
 * @property {boolean} isAndroidUA                     // /Android/i.test(ua)
 * @property {boolean} isTouch                         // isAndroidUA || maxTouchPoints > 0
 * @property {boolean} supportsEditContext             // typeof EditContext === 'function'
 * @property {boolean} enablePasteIndent               // !disabled（两条通道按实际输入面各自工作）
 * @property {boolean} enableLineStartBackspace        // !disabled && isFirefox && isTouch && !supportsEditContext
 * @property {boolean} enableAndroidCompositionBridge  // !disabled && isFirefox && isAndroidUA && !supportsEditContext
 */

/**
 * @param {{ userAgent?: string, maxTouchPoints?: number, search?: string, hasEditContext?: boolean }} [env]
 * @returns {InputCompatCapabilities}
 */
export function detectInputCompatCapabilities(env)
```

**关键约束**：
1. `enableAndroidCompositionBridge` **必须严格要求 `isFirefox && isAndroidUA && !supportsEditContext`**（因为只有当 Monaco 判定 `browser.isAndroid === true` 时，`onCompositionUpdate` 才忽略 `event.data` 而改读 `textarea.value`；桌面 Firefox 与桌面 UA 平板绝对不可启用，否则补发 `compositionupdate` 会把整页 `textarea.value` 写进正文）。
2. `enableLineStartBackspace` 要求 `isFirefox && isTouch && !supportsEditContext`，覆盖手机 UA 与默认桌面 UA 的安卓平板，排除纯桌面 Firefox 与 Chrome。
3. URL 参数正则：
   - 逃生开关：`/[?&]no-ime-compat(=1|&|$)/`（`?no-ime-compat=1` 或 `?no-ime-compat` 均生效；`?no-ime-compat=0` 不禁用）。
   - 诊断黑匣子：`/[?&]paste-diag(=|&|$)/`（兼容现有 `?paste-diag=1`，`?paste-diag=0` 不开启）。

---

### 3.2 `stateMachine.js`（纯 JS 核心决策状态机，零 DOM / 零 Monaco 依赖）

#### 常量（必须导出以便单测引用与精确推进时间轴）
```js
export const COMPAT_CONSTANTS = {
  BULK_MIN_CHARS: 2,
  PASTE_KEYDOWN_GRACE_MS: 150,       // 拆行 '\n' 兜底：距最近物理 keydown 必须 >= 150ms
  PASTE_FRAGMENT_WINDOW_MS: 250,     // 拆行 '\n' 兜底：距前序批量粘贴窗口
  PHYSICAL_BACKSPACE_GRACE_MS: 100,  // 物理 Backspace/8 宽限窗口
  COL1_START_GRACE_MS: 400,          // 行首刚收到 compositionstart 尚未发 update 的保护窗口
  COL1_PREEDIT_TTL_MS: 1500,         // 行首未落库预编辑最大存活时间（防输入法静默放弃后卡死）
  COMPOSITION_STALE_MS: 10_000,      // 组字未闭合超时自愈阈值（10 秒无更新视为陈旧）
}
```

#### 输入快照与事件类型
```js
/**
 * 编辑器当前只读快照（由胶水层在每次事件时采集）
 * @typedef {Object} EditorSnapshot
 * @property {boolean} hasModel
 * @property {boolean} readOnly
 * @property {boolean} hasTextFocus
 * @property {number} lineNumber       // 1-based，无光标时 0
 * @property {number} column           // 1-based，无光标时 0
 * @property {boolean} selectionEmpty
 * @property {number} selectionCount
 * @property {string} taValue          // textarea.value（EditContext 通道为空串 ''）
 * @property {number} taSelStart       // textarea.selectionStart（无则 0）
 * @property {number} taSelEnd         // textarea.selectionEnd（无则 0）
 */

/**
 * 统一输入事件（纯对象，支持从 DOM 事件构造或直接从黑匣子 JSON 回放）
 * @typedef {Object} CompatEvent
 * @property {'keydown'|'beforeinput'|'textupdate'|'compositionstart'|'compositionupdate'|'compositionend'|'compositionLagFrame'|'blur'|'focusout'|'syntheticTap'|'modelChanged'|'modelContentChanged'|'cursorChanged'|'visibilityHidden'} type
 * @property {number} now              // 单调递增毫秒时间戳
 * @property {string} [key]
 * @property {number} [keyCode]
 * @property {string} [inputType]
 * @property {string|null} [data]
 * @property {boolean} [cancelable]
 * @property {boolean} [isComposing]
 * @property {boolean} [synthetic]     // 胶水层检测到处于重入锁内时传 true
 * @property {boolean} [isSingleGuard] // EditContext 通道：当前是否仅 1 个编辑器实例
 * @property {boolean} [isLastFocused] // EditContext 通道：是否最后聚焦的编辑器
 * @property {boolean} [focusInsideSubWidget] // 当前 document.activeElement 是否在 .find-widget 等子控件内
 */
```

#### 动作输出类型（纯数据指令，胶水层按序执行）
```js
/**
 * @typedef {
 *   | { type: 'noop', reason: string }
 *   | { type: 'insertVerbatim', channel: 'textarea'|'editContext', text: string, cancelPendingBridge: boolean, clearCompositionMode: 'none'|'android-tap'|'desktop-reset' }
 *   | { type: 'mergeLineStart', clearCompositionMode: 'none'|'android-tap'|'desktop-reset', cancelPendingBridge: boolean }
 *   | { type: 'scheduleBridgeFrame', valueAtEvent: string }
 *   | { type: 'cancelBridgeFrame' }
 *   | { type: 'dispatchSyntheticCompositionUpdate', data: string }
 * } CompatDecision
 */
```

#### 内部状态字段（全部封装在 `createInputCompatMachine(capabilities)` 闭包内，通过 `getState()` 只读导出用于单测断言）
```js
{
  composing: false,               // 当前是否处于已见 compositionstart 未见 compositionend 的状态
  composingStartedAt: 0,          // 最近一次 compositionstart 时间
  composingUpdatedAt: 0,          // 最近一次 compositionstart / compositionupdate 时间（用于 10s 超时自愈）
  col1StartAt: 0,                 // 在 col===1 收到 compositionstart 的时刻（用于 400ms 保护窗）
  col1PreeditActive: false,       // 在 col===1 收到未落库预编辑字符的标记
  col1PreeditAt: 0,               // 最近一次置位 col1PreeditActive 的时刻（用于 1500ms TTL 自愈）
  lastKeydownAt: 0,               // 最近一次非 Process/229 物理/软键 keydown 时间（仅用于粘贴拆行判据）
  lastPhysicalBackspaceAt: 0,     // 最近一次 key==='Backspace' && keyCode===8 的时间
  lastPasteBulkAt: 0,             // 最近一次非组字批量粘贴（或含换行整段粘贴）时间
  bridgePendingValue: null,       // string | null：当前挂起 rAF 时记录的 textarea.value
}
```

#### 严格状态转移与互斥优先级规则

**前置统一规则（每个 `handle(event, snapshot)` 入口必执行）**：
1. **重入短路**：若 `event.synthetic === true`，直接返回 `{ type: 'noop', reason: 'synthetic-reentry' }`，**不修改任何状态**。
2. **逃生开关短路**：若 `capabilities.disabled === true`，直接返回 `{ type: 'noop', reason: 'disabled' }`。
3. **超时自愈（Lazy Self-Healing）**：
   - 若 `composing === true` 且 `event.now - composingUpdatedAt > COMPOSITION_STALE_MS`，自动清零 `composing = false`、`col1StartAt = 0`、`col1PreeditActive = false`、`bridgePendingValue = null`。
   - 若 `col1PreeditActive === true` 且 `event.now - col1PreeditAt > COL1_PREEDIT_TTL_MS`，自动清零 `col1PreeditActive = false`、`col1PreeditAt = 0`。

**生命周期与环境重置事件**：
- `blur` / `focusout` / `syntheticTap` / `modelChanged` / `visibilityHidden`：
  - 重置 `composing = false`、`composingStartedAt = 0`、`composingUpdatedAt = 0`、`col1StartAt = 0`、`col1PreeditActive = false`、`col1PreeditAt = 0`；
  - 若 `bridgePendingValue !== null`，清零并返回 `{ type: 'cancelBridgeFrame' }`，否则 `{ type: 'noop', reason: 'state-reset' }`。
- `modelContentChanged` / `cursorChanged`：
  - 仅清零行首未落库保护：`col1PreeditActive = false`、`col1PreeditAt = 0`、`col1StartAt = 0`（不清除 `composing`，因为正常组字落库会推进光标，组字本身尚未结束）；返回 `{ type: 'noop', reason: 'preedit-cleared' }`。

**按键事件 (`keydown`)**：
- 若 `event.key === 'Backspace' && event.keyCode === 8`，记录 `lastPhysicalBackspaceAt = event.now`。
- 记录 `lastKeydownAt = event.now`。
- 返回 `{ type: 'noop', reason: 'keydown-recorded' }`。

**组字事件 (`compositionstart` / `compositionupdate` / `compositionend` / `compositionLagFrame`)**：
- `compositionstart`：
  - `composing = true`，`composingStartedAt = event.now`，`composingUpdatedAt = event.now`。
  - 若 `snapshot.column === 1`，记录 `col1StartAt = event.now`；若 `typeof event.data === 'string' && event.data.length > 0`，同步置 `col1PreeditActive = true`、`col1PreeditAt = event.now`。
  - 返回 `{ type: 'noop', reason: 'composition-started' }`。
- `compositionupdate`：
  - 若 `!composing`，容错开启 `composing = true`、`composingStartedAt = event.now`。
  - `composingUpdatedAt = event.now`。
  - 若 `snapshot.column === 1`：
    - 若 `typeof event.data === 'string' && event.data.length > 0`：`col1PreeditActive = true`、`col1PreeditAt = event.now`。
    - 若 `event.data === ''`：`col1PreeditActive = false`、`col1PreeditAt = 0`、`col1StartAt = 0`（用户已删空预编辑词）。
  - **Stage 3（Android 组字滞后补发）**：仅当 `capabilities.enableAndroidCompositionBridge === true` 且 `!snapshot.readOnly` 时，设置 `bridgePendingValue = snapshot.taValue`，返回 `{ type: 'scheduleBridgeFrame', valueAtEvent: snapshot.taValue }`；否则返回 `{ type: 'noop', reason: 'composition-updated' }`。
- `compositionLagFrame`（由胶水层 rAF 触发回传当前最新 `snapshot`）：
  - 取出 `expected = bridgePendingValue`，置 `bridgePendingValue = null`。
  - 若 `!capabilities.enableAndroidCompositionBridge || !composing || expected === null || snapshot.readOnly` -> `{ type: 'noop', reason: 'bridge-aborted' }`。
  - 若 `snapshot.taValue === expected` -> `{ type: 'noop', reason: 'bridge-unchanged' }`（无滞后，绝不重发）。
  - 否则返回 `{ type: 'dispatchSyntheticCompositionUpdate', data: snapshot.taValue }`（**仅在 `isAndroidUA === true` 时可达此分支，Monaco Android 分支读取 textarea 做 diff，安全无整页覆写风险**）。
- `compositionend`：
  - 全部清零 `composing = false`、`col1StartAt = 0`、`col1PreeditActive = false`、`col1PreeditAt = 0`。
  - 若 `bridgePendingValue !== null`，置 `bridgePendingValue = null` 并返回 `{ type: 'cancelBridgeFrame' }`；否则 `{ type: 'noop', reason: 'composition-ended' }`。

**核心互斥决策管道：`beforeinput`（`textarea` 通道）**：
按 **Stage 0 -> Stage 1 -> Stage 2** 严格互斥执行：

- **Stage 0（行首预编辑感知）**：
  - 若 `event.inputType === 'insertCompositionText'`：
    - 若 `snapshot.column === 1 && typeof event.data === 'string'`：
      - `event.data.length > 0` -> `col1PreeditActive = true`、`col1PreeditAt = event.now`；
      - `event.data.length === 0` -> `col1PreeditActive = false`、`col1PreeditAt = 0`、`col1StartAt = 0`。
    - 返回 `{ type: 'noop', reason: 'insert-composition-text' }`（**绝不进入粘贴接管或退格接管**）。

- **Stage 1（粘贴缩进接管 — 最高编辑优先级）**：
  - 仅当 `capabilities.enablePasteIndent === true` 且 `snapshot.hasModel && !snapshot.readOnly` 时评估：
  - Fail-Safe 硬门禁：**若 `event.cancelable !== true` 或 `event.isComposing === true` 或 `composing === true`，不接管**（防不可取消提交双插重字、防破坏进行中的组字）。
  - 文本判断 `data = typeof event.data === 'string' ? event.data : ''`：
    - 分支 A（整段含换行粘贴）：`data.length >= BULK_MIN_CHARS && data.includes('\n')` -> 记录 `lastPasteBulkAt = event.now`，命中接管！
    - 分支 B（拆行灌入兜底）：`data === '\n'` 且 `event.now - lastKeydownAt >= PASTE_KEYDOWN_GRACE_MS` 且 `event.now - lastPasteBulkAt < PASTE_FRAGMENT_WINDOW_MS` -> 命中接管！
    - 若 `data.length >= BULK_MIN_CHARS && event.inputType === 'insertFromPaste'`（仅明确粘贴类多字符，排除普通中文/英文联想词上屏！）-> 记录 `lastPasteBulkAt = event.now` 但本次放行。
  - 若命中接管：清零 `bridgePendingValue = null`，返回 `{ type: 'insertVerbatim', channel: 'textarea', text: data.replace(/\r\n?/g, '\n'), cancelPendingBridge: true, clearCompositionMode: 'none' }`（**短路，不进入 Stage 2**）。

- **Stage 2（行首软退格合行接管）**：
  - 仅当 `capabilities.enableLineStartBackspace === true` 且 `event.inputType === 'deleteContentBackward'` 时评估：
  - 依次执行 Fail-Safe 校验，任一失败立即返回带明确 `reason` 的 `noop`：
    1. `event.cancelable !== true` -> `noop('not-cancelable')`
    2. `event.now - lastPhysicalBackspaceAt < PHYSICAL_BACKSPACE_GRACE_MS` -> `noop('physical-backspace')`
    3. `!snapshot.hasModel || snapshot.readOnly` -> `noop('readonly-or-no-model')`
    4. `snapshot.selectionCount !== 1 || !snapshot.selectionEmpty` -> `noop('non-empty-or-multi-selection')`
    5. `snapshot.lineNumber <= 1 || snapshot.column !== 1` -> `noop('not-line-start')`
    6. 行首预编辑防误删检查：
       - 若 `col1PreeditActive === true` 或 `(col1StartAt > 0 && event.now - col1StartAt < COL1_START_GRACE_MS)`：
         将 `col1PreeditActive = false`、`col1PreeditAt = 0`、`col1StartAt = 0`（放行这一发退格给 IME 删掉行首预编辑字母，且下次再按退格不再卡死），返回 `noop('col1-preedit-guard')`！
  - 全部通过，决定组字态清理模式 `clearCompositionMode`：
    - `!composing` -> `'none'`
    - `composing && capabilities.isAndroidUA` -> `'android-tap'`
    - `composing && !capabilities.isAndroidUA` -> `'desktop-reset'`
  - 清零 `composing = false`、`col1StartAt = 0`、`col1PreeditActive = false`、`col1PreeditAt = 0`、`bridgePendingValue = null`。
  - 返回 `{ type: 'mergeLineStart', clearCompositionMode, cancelPendingBridge: true }`。

**`EditContext` 通道事件 (`textupdate`)**：
- 仅当 `capabilities.enablePasteIndent === true` 时评估：
- 校验：
  1. `event.focusInsideSubWidget === true` -> `noop('sub-widget-focus')`（绝不误伤 Find Widget！）
  2. `!snapshot.hasTextFocus && !event.isLastFocused && !event.isSingleGuard` -> `noop('skip-focus')`
  3. `!snapshot.hasModel || snapshot.readOnly` -> `noop('readonly-or-no-model')`
  4. 同 Stage 1 的文本判定（多行 `text.length >= 2 && text.includes('\n')`；或拆行 `text === '\n'` 且 `!typedRecently && inFragmentWindow`，其中单行 `text.length >= 2 && !event.isComposing` 仅当 `event.now - lastKeydownAt >= PASTE_KEYDOWN_GRACE_MS` 时才更新 `lastPasteBulkAt`，排除正常打字/联想上屏！）。
- 命中返回 `{ type: 'insertVerbatim', channel: 'editContext', text: normalized, cancelPendingBridge: false, clearCompositionMode: 'none' }`。

---

### 3.3 `editContextHook.js`（Chrome/Edge `EditContext` 薄封装）

- 仅在 `typeof window !== 'undefined' && typeof window.EditContext === 'function'` 且 `!detectInputCompatCapabilities().disabled` 时替换 `window.EditContext`（单例标记 `editContextHooked`）。
- 导出 `registerEditContextHandler(handler)` 返回注销函数，同时暴露 `getEditContextHandlerCount()` 和 `isEditContextHooked()`。
- 当 `textupdate` 触发时，依次调用已注册 `handler(event)`；若返回 `true` 则立即 `event.stopImmediatePropagation()` 并退出循环。

---

### 3.4 `domAdapter.js`（薄 DOM / Monaco 胶水层）

**核心设计原则**：**绝不缓存单个 `textarea` 引用，绝不使用 `requestAnimationFrame(bind)` 轮询！**

1. **精确输入面归属校验（彻底根除 V2 / V3）**：
   ```js
   function isOwnMonacoTextArea(target, editor, host) {
     if (!(target instanceof HTMLTextAreaElement)) return false
     if (!target.classList.contains('inputarea')) return false
     if (!host.contains(target)) return false
     const editorDom = editor.getDomNode()
     // 排除 Peek/嵌入式子编辑器的 textarea：最近的 .monaco-editor 必须就是本编辑器
     return editorDom ? target.closest('.monaco-editor') === editorDom : true
   }
   ```
   - `host` 是 `EditorPane.vue` 提供的持久容器 `host.value`，在 `setModel(null)` / 切换页签重建 `textarea` 时**永远有效、零断联**！
   - 所有注册在 `host` 捕获阶段的监听（`keydown`、`beforeinput`、`input`、`compositionstart`、`compositionupdate`、`compositionend`、`blur`、`-monaco-textarea-synthetic-tap`）第一行均检查 `isOwnMonacoTextArea(event.target, editor, host)`，非本编辑器 `textarea.inputarea` 直接 `return`（Find Widget、Replace Widget、Peek Widget 零干扰）。
2. **重入锁**：
   - 维护整数计数器 `syntheticDepth = 0`。
   - 任何主动派发合成事件（`dispatchSyntheticCompositionUpdate`、`-monaco-textarea-synthetic-tap`、`desktop-reset` 的 `compositionstart`/`compositionend`）均在 `syntheticDepth += 1; try { ... } finally { syntheticDepth -= 1 }` 内执行。
   - 当 `syntheticDepth > 0` 时，事件送入状态机时附带 `synthetic: true`（状态机直接 `noop`）。
3. **动作执行器**：
   - `insertVerbatim`：
     - `textarea` 通道：先 `event.preventDefault()`；
     - 统一调用 `editor.pushUndoStop()` -> `editor.executeEdits('ime-compat-paste', edits, cursorState)` -> `editor.pushUndoStop()`，计算每个选区末尾的新光标位置，最后 `editor.revealPosition(lastEnd)`。
   - `mergeLineStart`：
     - 先 `event.preventDefault()`；
     - 若 `cancelPendingBridge` 为真则 `cancelAnimationFrame(bridgeRaf); bridgeRaf = 0`；
     - 按 `clearCompositionMode` 清理组字态：
       - `'none'`：什么都不派发；
       - `'android-tap'`：在 `syntheticDepth` 锁内向 `event.target` 派发 `new Event('-monaco-textarea-synthetic-tap', { bubbles: true })`；
       - `'desktop-reset'`：在 `syntheticDepth` 锁内先向 `event.target` 派发 `new CompositionEvent('compositionstart', { bubbles: false, cancelable: false, data: '' })`（将 Monaco `CompositionContext._lastTypeTextLength` 归零），再派发 `new CompositionEvent('compositionend', { bubbles: true, cancelable: false, data: '' })`；
     - 读取当前 `model`、`position`（重新读取以防万一），校验 `position.lineNumber > 1 && position.column === 1`，执行 `pushUndoStop()` -> `executeEdits('ime-compat-line-start-bs', [{ range, text: '' }], [targetSelection])` -> `pushUndoStop()` -> `revealPosition({ lineNumber: prevLineNumber, column: prevCol })`。
   - `scheduleBridgeFrame`：先取消旧 `bridgeRaf`，再 `bridgeRaf = requestAnimationFrame(() => { bridgeRaf = 0; if (!target.isConnected) return; ... })` 回调状态机 `type: 'compositionLagFrame'`；若状态机返回 `dispatchSyntheticCompositionUpdate`，则在 `syntheticDepth` 锁内派发 `new CompositionEvent('compositionupdate', { data, bubbles: true, cancelable: true })`。
4. **焦点与清理**：
   - 维护模块级 `lastFocusedEditor`；在 `dispose()` 时如果 `lastFocusedEditor === editor`，必须执行 `lastFocusedEditor = null`（修复内存泄漏）。
   - `dispose()` 一次性释放：所有 `host` 捕获监听、`document` 的 `visibilitychange` 监听、`EditContext` handler 注销、Monaco 5 条事件订阅（`onDidFocusEditorText`、`onDidBlurEditorText`、`onDidChangeModel`、`onDidChangeModelContent`、`onDidChangeCursorPosition`）、`bridgeRaf` 以及 `diagBlackbox` 句柄（含 ready 定时器）。

---

## 4. 魔鬼输入法时序回放 Vitest 测试套件规范

### 4.1 `src/services/monaco/textareaCompat/__tests__/stateMachine.spec.js`（纯 Node，15 条必测场景）

所有测试使用纯对象 `CompatEvent` + `EditorSnapshot` 驱动 `createInputCompatMachine(caps)`，**禁止依赖 DOM 或 Monaco**：

| # | 用例名称 | 关键能力/初始态 | 模拟事件序列（含精确时间戳） | 必须断言 |
|---|---|---|---|---|
| 1 | Firefox Android + 搜狗组字慢一帧补发 & 空格提交无重字 | `isFirefox:true, isAndroidUA:true, isTouch:true` | `t=0 cs` -> `t=10 cu(data:'df', ta:'df')` -> `t=26 compositionLagFrame(ta:'dfs')` -> `t=100 ce(data:'dfs ')` | `cu` 返回 `scheduleBridgeFrame('df')`；`LagFrame` 返回 `dispatchSyntheticCompositionUpdate('dfs')`；`ce` 复位 `composing=false` 且无多余补发 |
| 2 | 组字无滞后时不重复补发 | 同上 | `t=0 cs` -> `t=10 cu(ta:'df')` -> `t=26 compositionLagFrame(ta:'df')` | `LagFrame` 返回 `noop('bridge-unchanged')` |
| 3 | 快速连续输入 1 帧内去重 | 同上 | `t=0 cs` -> `t=10 cu(ta:'d')` -> `t=15 cu(ta:'df')` -> `t=32 compositionLagFrame(ta:'dfs')` | 第二次 `cu` 覆盖 `bridgePendingValue='df'`；仅当 `ta='dfs'` 时补发一次 |
| 4 | 桌面 Firefox & 桌面 UA 平板绝对不触发滞后补发（防整页覆写炸弹 V1） | `isFirefox:true, isAndroidUA:false, isTouch:true`（以及 `isTouch:false`） | `t=0 cs` -> `t=10 cu(data:'d', ta:'230 chars...')` | 返回 `noop('composition-updated')`，`bridgePendingValue === null`，永不产出 `scheduleBridgeFrame` 或 `dispatchSyntheticCompositionUpdate` |
| 5 | 行首组字卡住且 `isComposing=false` 退格合行（手机 UA vs 平板桌面 UA） | 分别测 `isAndroidUA:true` 与 `isAndroidUA:false` | `t=0 cs(col:5)` -> `t=100 cursorChanged(line:3,col:1)` -> `t=200 keydown(Process,229)` -> `t=201 beforeinput(deleteContentBackward, cancelable:true, isComposing:false, line:3, col:1)` | 分别返回 `mergeLineStart` 且 `clearCompositionMode` 为 `'android-tap'`（手机 UA）和 `'desktop-reset'`（平板桌面 UA）；执行后 `composing === false` |
| 6 | 直接点击已有行首（未触发过 `cs`）按软退格 | `isFirefox:true, isTouch:true` | `t=0 keydown(Process,229)` -> `t=1 beforeinput(deleteContentBackward, cancelable:true, line:3, col:1)` | 返回 `mergeLineStart` 且 `clearCompositionMode === 'none'` |
| 7 | 连续快速退格 3 次合并 3 行空行 | `isFirefox:true, isTouch:true` | `t=0,50,100` 连续 3 组 `Process/229` + `deleteContentBackward`（`line:5->4->3, col:1`） | 3 次全部返回 `mergeLineStart`，零漏判、零双删 |
| 8 | 行首敲入联想字母后立刻退格（场景 A：已发 `cu('d')`；场景 B：刚发 `cs('')` 400ms 内未发 `cu`） | `isFirefox:true, isTouch:true` | A: `t=0 cs(col:1)` -> `t=10 cu('d', col:1)` -> `t=50 deleteContentBackward(col:1)`；B: `t=0 cs('', col:1)` -> `t=100 deleteContentBackward(col:1)` | A、B 第 1 次退格均严格返回 `noop('col1-preedit-guard')`（**绝不误删上一行换行**）；随后 `t=200` 再按第 2 次退格返回 `mergeLineStart`（不卡死） |
| 9 | 行首预编辑静默放弃后超时自愈（防 V5 卡死 5 次） | `isFirefox:true, isTouch:true` | `t=0 cs(col:1)` -> `t=10 cu('hello', col:1)` ->（无 `ce`）-> `t=1600 deleteContentBackward(col:1)` | 超过 `COL1_PREEDIT_TTL_MS(1500ms)` 后自动自愈，返回 `mergeLineStart` |
| 10 | 组字未闭合超 10 秒超时自愈（防 V6 卡死） | `isFirefox:true, isTouch:true` | `t=0 cs(col:5)` -> `t=10500 deleteContentBackward(line:3, col:1)` | 入口自动清零陈旧 `composing`，返回 `mergeLineStart` 且 `clearCompositionMode === 'none'` |
| 11 | 不可取消 `beforeinput(cancelable:false)` 防双删与双插 | 分别测退格与多行粘贴 | `beforeinput(deleteContentBackward, cancelable:false, line:3, col:1)` 与 `beforeinput(insertText, data:'a\nb', cancelable:false)` | 两者均严格返回 `noop`，绝不触发双删或双插 |
| 12 | 含换行整段粘贴接管 & 组字隔离 & 联想词上屏后正常软回车不误拦（防 V7） | `textarea` 通道 + `EditContext` 通道 | A: `beforeinput(data:'int a;\nint b;', cancelable:true)` -> `insertVerbatim`；B: `beforeinput(insertCompositionText, data:'main')` 后 200ms 发 `beforeinput(data:'\n', cancelable:true)` -> 必须 `noop`（不误拦正常回车！） | 断言 A 接管且 CRLF 归一为 LF；断言 B 不误拦 |
| 13 | 失焦 / 切光标 / 切文件 / 切后台状态自动自愈 | `isFirefox:true, isAndroidUA:true` | `cs` -> `cu`（挂起 rAF）-> 分别注入 `blur`、`modelChanged`、`visibilityHidden`、`syntheticTap` | 全部清零 `composing`、`col1PreeditActive`、`bridgePendingValue`，并返回 `cancelBridgeFrame` |
| 14 | 物理键盘 `Backspace/8` 与中文拼音空栏退格放行 | `isFirefox:true, isTouch:true` | `t=0 keydown(Backspace, 8)` -> `t=20 beforeinput(deleteContentBackward, cancelable:true, line:3, col:1)` | 返回 `noop('physical-backspace')` |
| 15 | 只读 / 非空选区 / 多光标 / 首行 / Find Widget 焦点 / 逃生开关 / 重入锁 | 覆盖全部负向门禁 | 逐项注入 `readOnly:true`、`selectionEmpty:false`、`selectionCount:2`、`lineNumber:1`、`focusInsideSubWidget:true`、`disabled:true`、`synthetic:true` | 全部严格返回对应 `reason` 的 `noop` |

### 4.2 `src/services/monaco/textareaCompat/__tests__/domAdapter.spec.js`（`@vitest-environment jsdom`，5 条集成场景）

用轻量 mock `editor` + 真实 jsdom 结构（`.monaco-editor` 内含 `textarea.inputarea` 与 `.find-widget > textarea.input`）测试：
1. **Find Widget 隔离**：向 `.find-widget textarea.input` 派发多行粘贴 `beforeinput`、行首 `deleteContentBackward`、`compositionupdate`，验证 `preventDefault` 未被调用且 `editor.executeEdits` 零调用。
2. **`setModel` 重建 `textarea.inputarea` 后持续有效（防 V2 回归）**：移除旧 `textarea.inputarea`，触发 `onDidChangeModel`，插入新 `textarea.inputarea` 并派发软退格，验证新节点上仍正常触发合并且旧节点零响应。
3. **重入锁防递归**：`desktop-reset` 派发 `compositionstart` + `compositionend` 期间不会重入状态机或死循环。
4. **逃生开关 `?no-ime-compat=1`**：安装后所有事件完全穿透，零 `preventDefault`、零 `executeEdits`。
5. **`dispose()` 彻底清理**：销毁后移除全部 DOM 监听、取消挂起 rAF、清空 `lastFocusedEditor`；再派发事件零调用。

### 4.3 `src/services/monaco/textareaCompat/__tests__/diagBlackbox.spec.js`（`@vitest-environment jsdom`，3 条测试）

1. 默认关闭态（`enabled: false`）：写入 10 条事件后 `document.body.children.length === 0`，`dump()` 返回空壳。
2. 开启态 50 条环形缓冲：写入 65 条事件 -> 缓冲区严格保留最近 50 条（`seq: 16..65`），超长 `data` 截断为 64 字符且保留 `dataLen` 与 `nl` 计数。
3. 回放兼容性：`exportTrace()` 产出的标准 JSON 可直接喂给测试辅助函数 `replayBlackboxTrace(trace)` 复现状态机决策序列。

---

## 5. `?paste-diag=1` 轻量“事件黑匣子”规范 (`diagBlackbox.js`)

### 5.1 零开销门禁
- 仅在 `capabilities.diagEnabled === true` 时创建环形缓冲区和悬浮 DOM；否则返回全空 `noop` 句柄（**零监听、零内存缓冲、零 DOM 节点**）。

### 5.2 环形缓冲区与标准化 JSON Schema
- 容量固定 `CAPACITY = 50`，采用定长数组 + 写指针（无 `shift()` 搬移开销）。
- 每条记录结构（全 ASCII 键名，不含用户完整源码，保护隐私）：
  ```json
  {
    "seq": 1,
    "dt": 12,
    "channel": "textarea",
    "type": "beforeinput",
    "inputType": "deleteContentBackward",
    "key": null,
    "keyCode": null,
    "data": null,
    "dataLen": 0,
    "nl": 0,
    "cancelable": true,
    "isComposing": false,
    "isTrusted": true,
    "targetRole": "inputarea",
    "pos": [3, 1],
    "selEmpty": true,
    "selCount": 1,
    "readOnly": false,
    "taLen": 229,
    "taSel": [45, 46],
    "decision": "mergeLineStart",
    "reason": "col1-soft-backspace"
  }
  ```
- 导出包裹格式：
  ```json
  {
    "schema": "ime-compat-trace@1",
    "capturedAt": "2026-12-08T15:30:00.000Z",
    "env": {
      "ua": "...",
      "maxTouchPoints": 5,
      "surface": "textarea",
      "capabilities": { "...": true }
    },
    "events": [ ... ]
  }
  ```

### 5.3 浮层 UI 与一键复制
- 保留底部窄条实时日志（最多展示最近 16 条，外层容器 `pointer-events: none` 不挡手势点击编辑器）。
- 顶部内嵌一行极简操作栏（仅按钮设 `pointer-events: auto`）：
  - `Copy JSON (N/50)`：点击复制 `JSON.stringify(exportTrace(), null, 2)`；优先 `navigator.clipboard.writeText`，失败时降级创建临时只读 `textarea` + `document.execCommand('copy')`；复制成功后按钮短暂变为 `Copied!` 1.2 秒。
  - `Clear`：清空环形缓冲区与屏幕日志行。
- 同步挂载 `window.__imeDiagDump = () => exportTrace()`（仅 `diagEnabled === true` 时挂载，最后一个实例 `dispose()` 时删除该全局属性并清理 DOM 与 `ready` 600ms 定时器）。
- 所有界面文字使用纯 ASCII（不进 i18n，避免触发 `lint:text` 提示）。

---

## 6. 分步实施顺序（严格按序执行）

1. 新建 `src/services/monaco/textareaCompat/capabilities.js`。
2. 新建 `src/services/monaco/textareaCompat/stateMachine.js`（纯 JS，零 DOM / Monaco 导入）。
3. 新建 `src/services/monaco/textareaCompat/diagBlackbox.js`。
4. 新建 `src/services/monaco/textareaCompat/editContextHook.js`。
5. 新建 `src/services/monaco/textareaCompat/domAdapter.js` 与 `src/services/monaco/textareaCompat/index.js`。
6. 修改 `src/components/EditorPane.vue`：接入 `installMonacoInputCompat(instance, host.value)`，移除旧的 3 处导入/挂载/卸载。
7. 删除 3 个旧文件：`pasteIndentGuard.js`、`firefoxCompositionBridge.js`、`lineStartBackspaceGuard.js`，并用 `git grep` 确认全仓零残留引用。
8. 编写 3 个 Vitest 测试文件：`stateMachine.spec.js`（15 场景）、`domAdapter.spec.js`（5 场景）、`diagBlackbox.spec.js`（3 场景）。
9. 运行下方验收命令，确认全部绿灯后做一次真机冒烟（`?paste-diag=1` 点击 `Copy JSON` 验证抓包可直接贴入单测）。

---

## 7. 验收命令与通过标准

```bash
# 1. 全量单元测试（含新增 23+ 条 IME 兼容回放测试，必须 0 失败）
npm test

# 2. 样式与文案静态检查（必须 0 报错、0 新增提示）
npm run lint

# 3. 生产构建（确认模块引用、tree-shaking、无循环依赖）
npm run build

# 4. 确认旧补丁文件已彻底清理、无孤儿引用
git grep -n -E "pasteIndentGuard|firefoxCompositionBridge|lineStartBackspaceGuard" src/
```

**通过标准**：
- `npm test` 全部通过（新增 `textareaCompat/__tests__/*.spec.js` 全部绿灯）。
- `npm run lint` 与 `npm run build` 退出码 `0`。
- `git grep` 无任何残留旧模块引用。
- 真机或浏览器验证：`?paste-diag=1` 可一键复制 50 条环形 JSON；`?no-ime-compat=1` 下所有兼容补丁完全旁路。
