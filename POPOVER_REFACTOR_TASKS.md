# POPOVER_REFACTOR_TASKS.md

> 目标：将分散在 `SettingsMenu.vue`、`ComponentsMenu.vue`、`EditorTabs.vue`、`TestCaseTabs.vue` 中的浮层定位特判，收拢为 `src/composables/usePopoverLayer.js` 的统一声明式配置接口（`policy` + 语义化 `preset`：`cursor` / `element-y` / `element-box` / `dock-bottom` + 二级菜单纯几何函数 `resolveSubmenuRect`），并 100% 保留现有 5 类底层护栏与全站旧调用点向后兼容。

---

## 一、统一声明式定位架构设计（JS + JSDoc 签名）

### 1.1 内部不变量（绝不向 `policy` 暴露，由 `usePopoverLayer.js` 强约束）

以下 5 类底层护栏全部留在 `src/composables/usePopoverLayer.js` 内部，**禁止**任何业务组件通过配置关闭或绕过：

| 护栏类别 | 现有实现位置 | 内部不变量约束 |
| :--- | :--- | :--- |
| **1. 触发源可达性、关闭五路与吞点** | `usePopoverLayer.js` L119–184、L339–400 | `pointerdown` 捕获延迟 `setTimeout(0)` 防自关，点外部先 `swallowGestureTail()` 再 `dismiss()`；`Escape` / `blur` / `resize` / `onViewportChange` / `pushBackLayer` 当场挂、卸载成对清；`contains()` 统一合并 `root` 与 `alsoInside()`；`ownsFocus()` + `focusOwned` 接住表单换相焦点掉回 `body` 时不误关。 |
| **2. `appViewportBox()` 与 `max-height` 自适应** | `usePopoverLayer.js` L205–223 | 视口四边与中线一律取 `appViewportBox()`，**绝不直接读 `window.innerHeight` 或裸 `visualViewport`**；量自然高度前必须暂撤 `el.style.maxHeight = 'none'` 再恢复，超出 `span = box.bottom - box.top - gap * 2` 时强制写 `maxHeight` 交由样式滚动。 |
| **3. `offsetWidth/Height` 与动画二次钳制** | `usePopoverLayer.js` L192–207、L318–320、L376–382 | 尺寸只取不受 `scale()` 影响的布局盒 `offsetWidth / offsetHeight`；挂载后固定保留 `animationend`（仅 `event.target === root.value`）+ `200ms` 定时器二次幂等重匣；`watch` 监听锚点与策略变化自动重匣。 |
| **4. `--flip` / `--menu-enter-y` 联动** | `usePopoverLayer.js` L97、L254–255 | 凡主动下缘对齐、向下放不下翻到锚点上方、或被视口底往上推（`top < desiredTop - 0.5`），均由内部统一置 `flipped.value = true`，驱动组件 `--flip` 类翻转 `transform-origin` 与 `--menu-enter-y`。 |
| **5. 二级菜单半区选侧与触屏长按防跳变** | `SettingsMenu.vue` L689–727（抽纯函数收口）；`EditorTabs.vue` L786–809；`TestCaseTabs.vue` L634–719 | 二级菜单**绝不**挂第二个 `usePopoverLayer`（否则会产生双 `backStack` 与双关闭监听），改为由 `usePopoverLayer.js` 导出纯几何函数 `resolveSubmenuRect()`，强制按一级主盒中点相对 `appViewportBox()` 中线选侧（不按“哪边塞得下”判，防窄屏两级重叠成一坨）；触屏长按防跳变与 `swallowClick` / `swallowContextMenu` 守卫保留在各自手势源头。 |

### 1.2 精确 JS + JSDoc 配置签名（`src/composables/usePopoverLayer.js`）

```js
/**
 * 浮层定位预设：
 * - `'cursor'`：跟光标 / 手指落点定位（空白右键、工作台行右键、触屏长按页签）
 * - `'element-y'`：横向跟光标 `x`，纵向贴 `anchorRect` 上下沿（页签 / 列表行右键，绝不压住文字行）
 * - `'element-box'`：横纵均锚定 `anchorRect`（支持 `side: 'below' | 'beside'`、对齐边、裁剪容器与微调偏移）
 * - `'dock-bottom'`：贴边通栏锚点（如窄屏横排折叠图标栏）—— 横向按半屏选侧，锚点在下半屏时主动上翻长在栏上方
 *
 * @typedef {'cursor' | 'element-y' | 'element-box' | 'dock-bottom'} PopoverPreset
 */

/**
 * 参与定位计算的矩形（DOMRect 或普通对象均可）。
 *
 * @typedef {Object} PopoverRect
 * @property {number} left
 * @property {number} right
 * @property {number} top
 * @property {number} bottom
 * @property {number} [width]
 * @property {number} [height]
 */

/**
 * 声明式浮层定位策略（仅暴露定位意图，不暴露关闭、视口来源、二次钳制等内部不变量）。
 *
 * @typedef {Object} PopoverPolicy
 * @property {PopoverPreset} preset 语义化定位预设
 * @property {number} [x] 光标 / 落点 X（`cursor` / `element-y` 使用）
 * @property {number} [y] 光标 / 落点 Y（`cursor` 以及 `element-y` 无 `anchorRect` 兜底时使用）
 * @property {PopoverRect|null} [anchorRect] 锚点元素矩形（`element-y` / `element-box` / `dock-bottom` 使用）
 * @property {PopoverRect|null} [clipRect] 可选横向裁剪容器矩形（如横滚胶囊轨 `tabsRowEl`：防锚点滚出左缘产生负坐标）
 * @property {'below' | 'beside'} [side='below'] 仅 `element-box` 生效：贴锚点下方还是贴锚点侧边（宽屏竖排栏）
 * @property {'left' | 'right'} [align='left'] 期望的水平对齐边（`cursor` / `element-y` / `element-box(below)` 生效）
 * @property {'top' | 'bottom'} [alignY='top'] 期望的纵向对齐边（`cursor` 生效）
 * @property {number} [anchorGap=4] 浮层与锚点边缘的间距（px）；默认沿用 `ANCHOR_GAP = 4`
 * @property {number} [offsetX=0] 横向微调偏移（px），如胶囊右键的 `+8`
 * @property {number} [offsetY=0] 纵向微调偏移（px），如触屏长按指尖下移 `+12`
 * @property {boolean} [flipY] 向下空间不足时是否翻到 `anchorRect` 上方（`element-y` 默认 `true`，`element-box(below)` 默认 `false`）
 */

/**
 * 二级子菜单定位参数（供共享同一 `alsoInside` 生命周期的浮层调用，如 `SettingsMenu`）。
 *
 * @typedef {Object} SubmenuRectOptions
 * @property {PopoverRect} menuRect 一级主菜单边框盒（用于按 `appViewportBox()` 半屏选侧）
 * @property {PopoverRect} rowRect 所属一级行矩形（用于纵向对齐）
 * @property {number} [gap=4] 与可视范围四边的最小间隙（px）
 * @property {number} [offsetY=0] 纵向对齐修正（px，如 `-6 * menuScale` 对齐首项）
 */

/**
 * 纯几何函数：按屏幕半区选侧 + `appViewportBox()` 边界钳制 + `max-height` 规则计算二级菜单坐标。
 * 不注册关闭/返回栈监听，避免与一级 `usePopoverLayer` 冲突。
 *
 * @param {HTMLElement} el 二级菜单 DOM 节点
 * @param {SubmenuRectOptions} options
 * @returns {{ left: number, top: number, width: number, height: number, maxHeight: string|undefined }}
 */
export function resolveSubmenuRect(el, { menuRect, rowRect, gap = 4, offsetY = 0 }) { /* ... */ }

/**
 * @typedef {Object} PopoverLayerOptions
 * @property {PopoverPolicy|null|import('vue').Ref<PopoverPolicy|null>|(() => PopoverPolicy|null)} [policy]
 *   声明式定位策略（推荐使用）。传入有效对象时接管定位；为 null/undefined 时 100% 回退旧字段。
 * @property {number|import('vue').Ref<number>|(() => number)} [x] 旧参数（向后兼容）
 * @property {number|import('vue').Ref<number>|(() => number)} [y] 旧参数（向后兼容）
 * @property {() => void} onDismiss 请求关闭回调
 * @property {number} [gap=8] 与 `appViewportBox()` 四边的最小间隙
 * @property {string|(() => string)} [align='left'] 旧参数（向后兼容）
 * @property {string|(() => string)} [alignY='top'] 旧参数（向后兼容）
 * @property {PopoverRect|null|(() => PopoverRect|null)} [anchorRect=null] 旧参数（向后兼容）
 * @property {() => (Element|null|Array<Element|null>)} [alsoInside] 伴生元素判定（如 Teleport 出去的二级菜单）
 */
export function usePopoverLayer(options) { /* returns { root, position, ready, flipped } */ }
```

### 1.3 四种 `preset` 内部几何规则摘要

| Preset | 横向计算（`rawX`） | 纵向计算（`rawTop`） | `flipped` 触发条件 |
| :--- | :--- | :--- | :--- |
| **`cursor`** | `align === 'right' ? (x + offsetX) - width : (x + offsetX)` | `alignY === 'bottom' ? (y + offsetY) - height : (y + offsetY)` | `alignY === 'bottom'` 或被底边上推 |
| **`element-y`** | 同 `cursor`（跟光标 `x + offsetX`） | 优先 `anchor.bottom + anchorGap`；`flipY !== false` 且下方溢出时翻到 `anchor.top - height - anchorGap`（无 `anchorRect` 退化为 `cursor`） | 发生上翻或被底边上推 |
| **`element-box`**<br>`side: 'below'` | `align === 'right'` 取 `anchor.right + offsetX - width`；`align === 'left'` 取 `(clipRect ? max(anchor.left, clipRect.left) : anchor.left) + offsetX` | 优先 `anchor.bottom + anchorGap + offsetY`；仅 `flipY === true` 且下方溢出时翻到 `anchor.top - height - anchorGap - offsetY` | 发生上翻或被底边上推 |
| **`element-box`**<br>`side: 'beside'` | 按 `anchor` 中点相对 `appViewportBox()` 中线选侧：左半 `anchor.right + anchorGap`，右半 `anchor.left - anchorGap - width` | `anchor.top + offsetY`（仅靠视口底夹紧，宽屏竖排栏不主动抬到半空） | 被底边上推 |
| **`dock-bottom`** | 同 `element-box(beside)`（按 `appViewportBox()` 半屏选侧） | `anchor` 垂直中点在下半屏时 `anchor.top - anchorGap - height`（长在底栏上方）；上半屏时 `anchor.top` | 下半屏主动上翻或被底边上推 |

---

## 二、业务组件现有特判 → `policy` 迁移映射表

| 组件与位置 | 现有定位特判实现 | 迁移后声明式写法 | 需保留的特例与护栏说明 |
| :--- | :--- | :--- | :--- |
| `src/components/SettingsMenu.vue` L150–180<br>`placement === 'below-end'` | `{ x: rect.right, y: rect.bottom + 4, align: 'right', alignY: 'top' }` | `{ preset: 'element-box', side: 'below', align: 'right', anchorRect: props.anchor, anchorGap: 4 }` | 保持 `flipY: false`（默认），侧栏顶栏齿轮空间不足时走视口夹紧 + `maxHeight` 滚动，不把菜单顶到屏幕最顶边。 |
| `src/components/SettingsMenu.vue` L152–168<br>`placement === 'beside'`（宽屏竖排） | `onLeftHalf ? rect.right + 4 : rect.left - 4`，`above = false`，`y: rect.top` | `{ preset: 'element-box', side: 'beside', anchorRect: props.anchor, anchorGap: 4 }` | **保留宽屏不上翻约定**：宽屏竖排齿轮贴底时只由视口底夹起并触发 `flipped`，不抬到半空。 |
| `src/components/SettingsMenu.vue` L164–167<br>`placement === 'beside'`（窄屏折叠） | `isNarrowLayout() && rect 中心在下半屏` → `y: rect.top - 4, alignY: 'bottom'` | `{ preset: 'dock-bottom', anchorRect: props.anchor, anchorGap: 4 }` | 窄屏横排折叠图标栏贴底时整块长在按钮上方、不盖同栏相邻按钮；贴顶时自动正常向下。 |
| `src/components/SettingsMenu.vue` L689–727<br>二级菜单 `placeSubmenu()` | 手算 `appViewportBox()`、半屏 `toRight`、暂撤 `maxHeight`、`-6 * scale` | `resolveSubmenuRect(el, { menuRect, rowRect: rect, gap: GAP, offsetY: -6 * scale })` | **保留全部二级护栏**：`alsoInside: () => subRoot.value`、12 帧 `settleSubmenu()`、`ResizeObserver`、一级滚动/重锚同步、四档 hover corridor。 |
| `src/components/ComponentsMenu.vue` L62–85<br>`below-end` / `beside`（宽/窄屏） | 与 `SettingsMenu` 完全重复的 16 行 `desired` 手算 | 与 `SettingsMenu` 一级完全一致的 3 分支 `policy`（`element-box(below, right)` / `element-box(beside)` / `dock-bottom`） | 消除双份手算重复；保留触屏不自动 focus 第一项、`MenuScrim`、`--flip` 样式不变。 |
| `src/components/EditorTabs.vue` L965–979<br>页签鼠标右键 `openTabMenu` | `menu.value = { x: clientX, y: clientY, anchorRect: el.getBoundingClientRect(), ... }` | `policy: { preset: 'element-y', x: clientX, y: clientY, anchorRect }` | 横向跟鼠标，纵向贴页签上下沿 +4px，绝不压住页签文件名。 |
| `src/components/EditorTabs.vue` L807–809<br>页签触屏长按 `onStripLongPress` | `openTabMenuAt(item, x, y + 12)`（无 `anchorRect`） | `policy: { preset: 'cursor', x, y, offsetY: 12 }` | **保留触屏长按手指下方 12px 偏移**，与 `useTabDrag` 长按移动即调 `dismissStripMenus` 联动不动。 |
| `src/components/EditorTabs.vue` L1667–1679<br>分组芯片右键 & 长按 `TabGroupCard` | `openGroupCardFromChip` 取 `chip` 的 `rect.left, rect.bottom + 6`（查不到退回 `x, y + 12`） | **本次不改 `TabGroupCard` 接口，原样保留** | `TabGroupCard.vue` 不在本次范围；原样保留可 100% 维持“触屏长按与真机补发 `contextmenu` 同坐标防跳变”。 |
| `src/components/TestCaseTabs.vue` L586–607<br>非工作台胶囊右键 & 长按 | 手算 `Math.max(tab.left, row.left) + 8` 与 `(tab ?? row).bottom + 2` | `policy: { preset: 'element-box', side: 'below', align: 'left', anchorRect: tab ?? row, clipRect: row, offsetX: 8, anchorGap: 2, flipY: true }` | **保留横向滚出裁剪防越界 + 右移 8px + 下沿 2px**；底部评测岛胶囊靠近视口底时还可安全上翻不遮胶囊；保留 `swallowClick` / `swallowContextMenu` 与长按存元素本体。 |
| `src/components/TestCaseTabs.vue` L679–718<br>工作台样例行右键 & 长按 | `origin ? { x: origin.x, y: origin.y } : ...` | `policy: { preset: 'cursor', x: origin.x, y: origin.y }` | **明确保留特例**：工作台样例行横贯整条左侧轨，必须维持跟光标/指尖位置起菜单，绝不贴行下沿。 |

---

## 三、分步原子重构任务清单（3 个独立 Task）

### Task 1 · 在 `usePopoverLayer.js` 实现声明式 `policy` + `resolveSubmenuRect`，并在 `ContextMenu.vue` 透传（2 个文件 / 向后兼容）

- **允许修改的文件**：
  - `src/composables/usePopoverLayer.js`
  - `src/components/ContextMenu.vue`
- **禁止修改其他任何文件**（本 Task 完成后，全站所有旧调用点 0 改动即可正常运行）。

#### 直接复制给轻量 Agent 的执行指令

````markdown
你正在对 Vue 3 + Vite 项目 `/Users/hejie/Code/998244353/unnamed` 的浮层定位层做架构收口重构。

【严格文件范围】
只允许修改以下 2 个文件，禁止修改或新建其他任何文件：
1. `/Users/hejie/Code/998244353/unnamed/src/composables/usePopoverLayer.js`
2. `/Users/hejie/Code/998244353/unnamed/src/components/ContextMenu.vue`

【改造步骤一：`src/composables/usePopoverLayer.js`】
1. 保留现有 `ANCHOR_GAP = 4` 与所有 import（`pushBackLayer`、`appViewportBox`、`onViewportChange`、`swallowGestureTail`）。
2. 在文件顶部补充完整的 JSDoc `@typedef`：`PopoverPreset`（`'cursor' | 'element-y' | 'element-box' | 'dock-bottom'`）、`PopoverRect`、`PopoverPolicy`、`SubmenuRectOptions`。
3. 新增并导出纯几何函数 `resolveSubmenuRect`（横向强制按一级主盒中点相对 `appViewportBox()` 中线选侧，绝不按“哪边塞得下”判）：

```js
export function resolveSubmenuRect(el, { menuRect, rowRect, gap = 4, offsetY = 0 }) {
  const box = appViewportBox()
  const width = el.offsetWidth || el.getBoundingClientRect().width

  const applied = el.style.maxHeight
  el.style.maxHeight = 'none'
  const natural = el.offsetHeight || el.getBoundingClientRect().height
  el.style.maxHeight = applied
  const span = box.bottom - box.top - gap * 2
  const capped = span > 0 && natural > span
  const height = capped ? span : natural

  const menuW = menuRect.width ?? menuRect.right - menuRect.left
  const middle = (box.left + box.right) / 2
  const toRight = menuRect.left + menuW / 2 < middle
  let left = toRight ? menuRect.right : menuRect.left - width
  left = Math.max(box.left + gap, Math.min(left, box.right - width - gap))

  const wantTop = rowRect.top + offsetY
  const top = Math.max(box.top + gap, Math.min(wantTop, box.bottom - height - gap))

  return {
    left,
    top,
    width,
    height,
    maxHeight: capped ? `${span}px` : undefined,
  }
}
```

4. 在 `usePopoverLayer` 参数中新增可选 `policy = null`（支持对象、Ref 或 getter，统一通过 `toValue(policy)` 读取），原有 `{ x, y, onDismiss, gap = 8, align = 'left', alignY = 'top', anchorRect = null, alsoInside }` 参数全部保留、100% 向后兼容：
   - 初始 `position`：优先读 `p = toValue(policy)` 的 `p?.x ?? p?.anchorRect?.left ?? toValue(x) ?? 0` 与 `p?.y ?? p?.anchorRect?.bottom ?? toValue(y) ?? 0`。
   - 抽取内部纯计算函数 `resolvePolicyCoords(p, { box, width, height, gap })` 处理 4 种 `preset`：

```js
function resolvePolicyCoords(p, { box, width, height, gap }) {
  const resolveCursor = () => {
    const px = (p.x ?? 0) + (p.offsetX ?? 0)
    const py = (p.y ?? 0) + (p.offsetY ?? 0)
    const rawX = p.align === 'right' ? px - width : px
    const alignBottom = p.alignY === 'bottom'
    const rawTop = alignBottom ? py - height : py
    return { rawX, rawTop, alignBottom, desiredTop: py, hasAnchor: false }
  }

  if (p.preset === 'cursor' || !p.anchorRect) return resolveCursor()

  const a = p.anchorRect
  const ag = p.anchorGap ?? ANCHOR_GAP
  const ox = p.offsetX ?? 0
  const oy = p.offsetY ?? 0

  if (p.preset === 'element-y') {
    const px = (p.x ?? a.left) + ox
    const rawX = p.align === 'right' ? px - width : px
    const belowTop = a.bottom + ag
    const shouldFlip = p.flipY !== false && belowTop + height > box.bottom - gap
    const rawTop = shouldFlip ? a.top - height - ag : belowTop
    return { rawX, rawTop, alignBottom: shouldFlip, desiredTop: rawTop, hasAnchor: true }
  }

  if (p.preset === 'dock-bottom') {
    const aw = a.width ?? a.right - a.left
    const ah = a.height ?? a.bottom - a.top
    const onLeftHalf = a.left + aw / 2 < (box.left + box.right) / 2
    const rawX = onLeftHalf ? a.right + ag + ox : a.left - ag + ox - width
    const above = a.top + ah / 2 > (box.top + box.bottom) / 2
    const desiredTop = above ? a.top - ag + oy : a.top + oy
    const rawTop = above ? desiredTop - height : desiredTop
    return { rawX, rawTop, alignBottom: above, desiredTop, hasAnchor: false }
  }

  // preset === 'element-box'
  if (p.side === 'beside') {
    const aw = a.width ?? a.right - a.left
    const onLeftHalf = a.left + aw / 2 < (box.left + box.right) / 2
    const rawX = onLeftHalf ? a.right + ag + ox : a.left - ag + ox - width
    const desiredTop = a.top + oy
    return { rawX, rawTop: desiredTop, alignBottom: false, desiredTop, hasAnchor: false }
  }

  const baseLeft = p.clipRect ? Math.max(a.left, p.clipRect.left) : a.left
  const rawX = p.align === 'right' ? a.right + ox - width : baseLeft + ox
  const belowTop = a.bottom + ag + oy
  const shouldFlip = p.flipY === true && belowTop + height > box.bottom - gap
  const rawTop = shouldFlip ? a.top - height - ag - oy : belowTop
  return { rawX, rawTop, alignBottom: shouldFlip, desiredTop: belowTop, hasAnchor: shouldFlip }
}
```

   - 在 `clampIntoViewport()` 中：
     - 当 `toValue(policy)` 非空时，调用 `resolvePolicyCoords(p, { box, width, height, gap })`；
     - 当 `toValue(policy)` 为 null/undefined 时，**原样执行旧的 `x / y / align / alignY / anchorRect` 分支**，一字不改其计算结果；
     - 两路共用同一段边界钳制与 `flipped` 判定：

```js
const left = Math.max(box.left + gap, Math.min(rawX, box.right - width - gap))
const top = Math.max(box.top + gap, Math.min(rawTop, box.bottom - height - gap))
flipped.value = alignBottom || top < (hasAnchor ? rawTop : desiredTop) - 0.5
```

5. 扩展现有 `watch(...)` 依赖数组（约 L290–303）：保留旧依赖的同时，加入 `p = toValue(policy)` 的标量字段（`p?.preset, p?.x, p?.y, p?.side, p?.align, p?.alignY, p?.anchorGap, p?.offsetX, p?.offsetY, p?.flipY, p?.anchorRect?.left, p?.anchorRect?.right, p?.anchorRect?.top, p?.anchorRect?.bottom, p?.clipRect?.left`），确保锚点挪动时自动重匣。

【改造步骤二：`src/components/ContextMenu.vue`】
1. 在 `defineProps`（约 L67–77）中：
   - 将 `x`、`y` 改为 `{ type: Number, default: 0 }`（确保只传 `:policy` 的新调用点零 Vue missing prop 警告，同时兼容全部旧调用点）；
   - 保留 `anchorRect` 和 `items` 不变；
   - 新增可选 prop：`policy: { type: Object, default: null }`。
2. 在 `usePopoverLayer({...})` 调用（约 L93–98）中补传 `policy: () => props.policy`，原有 `x`、`y`、`anchorRect`、`onDismiss` 全部保留。

【禁止触碰清单】
- 禁止修改 `usePopoverLayer.js` 中的 `contains`、`onPointerDown`（含 `swallowGestureTail`）、`onKeyDown`、`onFocusTrack`、`ownsFocus`、`onResize`、`onOwnAnimationEnd`、`onMounted`（含 `setTimeout(0)`、`pushBackLayer`、`200ms` 二次钳制）、`onBeforeUnmount` 的任何逻辑。
- 禁止修改 `ContextMenu.vue` 的 `<template>` 和 `<style scoped>`，禁止改 `MenuScrim` 层级、`hasChecks`、`select` 或 `emits`。
- 禁止使用 `window.innerWidth` / `window.innerHeight` / 裸 `visualViewport` 做边界或中线判断。

【逐项验收点】
1. 核对 `git diff --stat` 仅包含 `usePopoverLayer.js` 和 `ContextMenu.vue`。
2. 全站旧调用点（文件树右键、编辑区右键、页签右键、设置菜单、组件菜单）未改一行代码时，全部功能与位置逐像素不变，控制台零 Vue prop warning。
3. 核对 `usePopoverLayer.js` 中 `onMounted` / `onBeforeUnmount` / `swallowGestureTail` / `pushBackLayer` / `ownsFocus` / `animationend` 全部原样保留。
````

---

### Task 2 · 迁移 `SettingsMenu.vue` 与 `ComponentsMenu.vue` 到声明式 `policy` 与 `resolveSubmenuRect`（2 个文件）

- **前置依赖**：Task 1 已合入。
- **允许修改的文件**：
  - `src/components/SettingsMenu.vue`
  - `src/components/ComponentsMenu.vue`
- **禁止修改其他任何文件**。

#### 直接复制给轻量 Agent 的执行指令

````markdown
你正在对 Vue 3 + Vite 项目 `/Users/hejie/Code/998244353/unnamed` 的菜单浮层组件进行定位逻辑收口迁移（前置 `usePopoverLayer.js` 已支持 `policy` 与 `resolveSubmenuRect`）。

【严格文件范围】
只允许修改以下 2 个文件的 `<script setup>` 定位相关片段，禁止修改其他任何文件：
1. `/Users/hejie/Code/998244353/unnamed/src/components/SettingsMenu.vue`
2. `/Users/hejie/Code/998244353/unnamed/src/components/ComponentsMenu.vue`

【改造步骤一：`src/components/SettingsMenu.vue`】
1. 更新 `usePopoverLayer.js` 导入（约 L52）：
   `import { resolveSubmenuRect, usePopoverLayer } from '../composables/usePopoverLayer.js'`
   检查 `appViewportBox` 导入（约 L48）：若文件内除 `placeSubmenu` 外不再使用 `appViewportBox`，则从 `useMobileKeyboard.js` 导入列表移除它，避免 unused import 告警（务必保留 `isTouchPointer` 与 `onViewportChange`）。
2. 将一级菜单的 `desired` computed（约 L150–170）替换为声明式 `policy` computed，彻底移除 `window.innerWidth` / `window.innerHeight` 手算：

```js
const policy = computed(() => {
  if (props.placement === 'beside') {
    return isNarrowLayout()
      ? { preset: 'dock-bottom', anchorRect: props.anchor, anchorGap: GAP }
      : { preset: 'element-box', side: 'beside', anchorRect: props.anchor, anchorGap: GAP }
  }
  return {
    preset: 'element-box',
    side: 'below',
    align: 'right',
    anchorRect: props.anchor,
    anchorGap: GAP,
  }
})
```

3. 更新 `usePopoverLayer` 调用（约 L172–180）：

```js
const { root, position, ready, flipped } = usePopoverLayer({
  policy,
  onDismiss: () => emit('close'),
  alsoInside: () => subRoot.value,
})
```

4. 精简二级菜单 `placeSubmenu()`（约 L689–727），改用 `resolveSubmenuRect`（保留 `nextTick`、`menuRect`、`menuScaleOf` 与返回值格式）：

```js
async function placeSubmenu() {
  await nextTick()
  const el = subRoot.value
  const row = rowElement()
  if (!el || !row) return null
  const rect = row.getBoundingClientRect()
  const menuRect = root.value?.getBoundingClientRect() ?? rect
  const scale = menuScaleOf(el)
  const placed = resolveSubmenuRect(el, {
    menuRect,
    rowRect: rect,
    gap: GAP,
    offsetY: -6 * scale,
  })
  subPos.value = {
    left: `${placed.left}px`,
    top: `${placed.top}px`,
    maxHeight: placed.maxHeight,
  }
  return {
    left: placed.left,
    top: placed.top,
    width: placed.width,
    height: placed.height,
  }
}
```

【改造步骤二：`src/components/ComponentsMenu.vue`】
1. 将 `desired` computed（约 L61–77）替换为与 `SettingsMenu.vue` 同口径的 `policy` computed，移除 `window.innerWidth` / `window.innerHeight` 手算：

```js
const policy = computed(() => {
  if (props.placement === 'beside') {
    return isNarrowLayout()
      ? { preset: 'dock-bottom', anchorRect: props.anchor, anchorGap: GAP }
      : { preset: 'element-box', side: 'beside', anchorRect: props.anchor, anchorGap: GAP }
  }
  return {
    preset: 'element-box',
    side: 'below',
    align: 'right',
    anchorRect: props.anchor,
    anchorGap: GAP,
  }
})
```

2. 更新 `usePopoverLayer` 调用（约 L79–85）：

```js
const { root, position, ready, flipped } = usePopoverLayer({
  policy,
  onDismiss: () => emit('close'),
})
```

【禁止触碰清单】
- 禁止修改两个组件的 `<template>`、`<style scoped>`、`defineProps`、`defineEmits`。
- 禁止给 `SettingsMenu` 二级菜单实例化第二个 `usePopoverLayer`；禁止改动 `alsoInside: () => subRoot.value`、`bindSubRoot`、`subRootIndex`、`settleSubmenu`、`watchSubmenuSize`、`onMenuScroll`、`onViewportResize`、`watch(position, ...)`。
- 禁止改动 `SettingsMenu` 的四档 hover corridor 定时器（`GRACE_*`、`inSubmenuCorridor`、`blocksSubmenu`）、键盘漫游、云端同步表单逻辑。
- 禁止改动两处 `watch(ready, ...)` 中的 `isTouchPointer()` 焦点守卫。

【逐项验收点】
1. 在 `SettingsMenu.vue` 与 `ComponentsMenu.vue` 中搜索 `window.innerWidth`、`window.innerHeight`、`desired`，确认均已清零。
2. 宽屏侧栏展开态点击页头「齿轮」与「组件」：菜单挂在按钮下方右对齐，侧栏换边后重锚正确。
3. 宽屏侧栏折叠态点击竖排图标栏底部「齿轮」与上簇「组件」：左停靠向右展、右停靠向左展；矮窗口时底部齿轮菜单被夹起并触发 `--flip` 从下往上淡入，且不被强行抬到半空。
4. 窄屏折叠态（横排底栏）点击「齿轮」与「组件」：整块菜单长在底栏上方（`flipped = true`），不盖住同栏相邻图标；切到顶栏折叠时正常向下展开。
5. `SettingsMenu` 展开「主题」「设置分类」「云端同步」二级菜单：窄屏左半屏向右展开、右半屏向左展开不叠成一坨；唤起/收起软键盘不误关菜单且二级位置正确跟随。
````

---

### Task 3 · 迁移 `EditorTabs.vue` 与 `TestCaseTabs.vue` 的右键/长按菜单到声明式 `policy`（2 个文件）

- **前置依赖**：Task 1 已合入（与 Task 2 完全解耦，可并行或顺次执行）。
- **允许修改的文件**：
  - `src/components/EditorTabs.vue`
  - `src/components/TestCaseTabs.vue`
- **禁止修改其他任何文件**（明确不碰 `TabGroupCard.vue`、`AppTooltip.vue`、`useTabDrag.js`）。

#### 直接复制给轻量 Agent 的执行指令

````markdown
你正在对 Vue 3 + Vite 项目 `/Users/hejie/Code/998244353/unnamed` 的页签右键菜单进行声明式定位迁移（前置 `ContextMenu.vue` 已支持 `:policy` prop）。

【严格文件范围】
只允许修改以下 2 个文件，禁止修改其他任何文件：
1. `/Users/hejie/Code/998244353/unnamed/src/components/EditorTabs.vue`
2. `/Users/hejie/Code/998244353/unnamed/src/components/TestCaseTabs.vue`

【改造步骤一：`src/components/EditorTabs.vue`】
1. 调整 `openTabMenu`、`openTabMenuAt` 与 `onStripLongPress` 的页签菜单分支（约 L807–809、L965–979）：
   - `onStripLongPress({ id, gid, x, y })` 中**仅改页签那一行（约 L808）**，分组芯片（L798–806）一字不动：

```js
const item = stripItemOf(id)
if (item) openTabMenuAt(item, { preset: 'cursor', x, y, offsetY: 12 })
```

   - `openTabMenu` 与 `openTabMenuAt`（约 L965–979）：

```js
function openTabMenu(event, item) {
  event.preventDefault()
  const anchorRect =
    event.currentTarget instanceof Element ? event.currentTarget.getBoundingClientRect() : null
  openTabMenuAt(item, {
    preset: anchorRect ? 'element-y' : 'cursor',
    x: event.clientX,
    y: event.clientY,
    anchorRect,
  })
}

function openTabMenuAt(item, policy) {
  menu.value = { policy, tabId: item.id, items: buildTabMenuItems(item) }
}
```

2. 更新模板中 `<ContextMenu>` 的绑定（约 L2053–2061）：

```html
<ContextMenu
  v-if="menu"
  :policy="menu.policy"
  :items="menu.items"
  @select="onMenuSelect"
  @close="menu = null"
/>
```

【改造步骤二：`src/components/TestCaseTabs.vue`】
1. 改造 `openTabMenuAt`（约 L586–607），把胶囊裁剪、偏移与工作台跟光标统一收成 `policy`（保留 `MENU_GAP = 2`、`MENU_OFFSET_X = 8` 常量）：

```js
function openTabMenuAt(id, anchorEl, origin = null) {
  if (!props.cases.some((item) => item.id === id)) return
  let policy
  if (origin) {
    // 工作台样例行横贯整条轨：必须保留跟光标 / 指尖位置起菜单，绝不贴行下沿
    policy = { preset: 'cursor', x: origin.x, y: origin.y }
  } else {
    const tab = anchorEl?.getBoundingClientRect() ?? null
    const row = tabsRowEl.value?.getBoundingClientRect() ?? null
    policy = {
      preset: 'element-box',
      side: 'below',
      align: 'left',
      anchorRect: tab ?? row,
      clipRect: row,
      offsetX: MENU_OFFSET_X,
      anchorGap: MENU_GAP,
      flipY: true,
    }
  }
  menu.value = {
    policy,
    caseId: id,
    items: [
      {
        id: 'run',
        label: t('tests.tabs.runOne'),
        disabled: props.running || Boolean(props.runBlocked),
      },
      { id: 'remove', label: t('tests.card.remove'), disabled: props.running },
    ],
  }
}
```

2. 更新模板中**两处** `<ContextMenu>` 绑定（约 L912–919 的非工作台分支与 L1095–1102 的工作台分支），均改为：

```html
<ContextMenu
  v-if="menu"
  :policy="menu.policy"
  :items="menu.items"
  @select="onMenuSelect"
  @close="menu = null"
/>
```

【禁止触碰清单】
- `EditorTabs.vue`：禁止修改 `openGroupCardFromChip` / `openGroupCard` / `openGroupCardAt` / `<TabGroupCard>`、禁止修改 `onStripLongPress` 的 `if (gid)` 芯片分支（保留芯片锚定防跳变）、禁止修改 `dismissStripMenus`、禁止修改 `useTabDrag` / SVG 包络线 / WAAPI 动画 / `<style scoped>`。
- `TestCaseTabs.vue`：禁止修改 `onTabPointerDown` / `onTabContextMenu` / `firePress` / `onTabClick` 中的 `LONG_PRESS_MS`、`swallowClick`、`swallowContextMenu` 手势守卫；禁止修改工作台分支传 `origin` 的判定（`props.workbench ? { x, y } : null`）；禁止改动 `AppTooltip`、`TestCaseBody`、`measureFormat`、`useScrollReveal` 与 `<style scoped>`。

【逐项验收点】
1. `EditorTabs.vue` 鼠标右键文件/视图页签：菜单横向跟鼠标、纵向贴页签下沿 +4px，不压文件名；触屏长按页签弹出在指尖下方 +12px，开始拖动立即收起菜单；右键/长按分组芯片弹出的 `TabGroupCard` 行为完全不变、无跳变。
2. `TestCaseTabs.vue` 非工作台模式右键/长按样例胶囊：菜单落在胶囊左缘 +8px、底边 +2px；横向滚出左侧的半截胶囊仍贴轨内左缘 +8px 不越界；若胶囊贴近视口底部，菜单自动上翻至胶囊上方且带 `--flip` 向上入场动效。
3. `TestCaseTabs.vue` 工作台模式（底部横跨评测岛）右键/长按左侧样例行：菜单严格跟光标/指尖位置弹出，不贴行下沿、不跳到轨外。
4. 两个文件的触屏长按抬手均不误触发切页签或二次重开菜单，控制台零报错零告警。
````
