<script setup>
/**
 * MenuScrim —— 菜单浮层底下那张「铺满视口的透明遮罩」。
 *
 * 【它负责什么】菜单一开，**整页都不可点、也不许滚**：编辑区、文件树、页签条一概不响应
 * 滚轮 / 触摸拖动 / 点击，点任意位置只是把菜单收掉。做法是铺一层透明层，指针命中全落在
 * 它身上 —— 底下那些滚动容器与 Monaco 的 mousedown 那一套根本收不到事件，
 * 「点空白顺手把光标落进编辑器 / 顺手切了页签 / 顺手选中了某个文件」这类副作用一并没了。
 *
 * 【关闭不在这里】它没有自己的关闭逻辑：点它就等于点菜单外面，走 `usePopoverLayer`
 * 的 `pointerdown` 捕获收掉。那一发手势的**收尾**（compat 鼠标 mousedown / click 等）由
 * `swallowGestureTail()` 整段吞掉（鼠标 + 触屏同一口径）—— 遮罩一卸载，收尾会被浏览器
 * 重新命中到底下的元素上（光标落进编辑器 / 弹键盘 / 切页签 / 开文件，2026-11-18 探针
 * 实测），吞掉才真正做到「点外部只收菜单」（含 Monaco 的 Tap 那条路，一并在收尾里吞）。
 * 下一发新手势照常，不会「点了没反应」。
 *
 * 【谁在用】2026-11-18 起三个菜单共用（用户口径统一：**点外部只收菜单，不触发底下
 * 的业务逻辑**）：
 * - `ContextMenu.vue`（右键菜单）：z-index 119 —— 压过编辑区里所有抬层（最高的
 *   选择手柄是 118），菜单本体 120 在它上面；
 * - `SettingsMenu.vue`（设置下拉）：z-index 124 —— 压过通知中心（115）、页签组卡片
 *   （120）等应用层浮层，菜单本体 125、二级 126 在它上面；
 * - `ComponentsMenu.vue`（组件菜单）：z-index 124 —— 同设置菜单那一档，本体 125。
 * 130 及以上的层是模态确认框（删除确认 / 提交确认 / 题目信息），与菜单不该同时开，
 * 不必被它压住；AppTooltip（160）是悬停提示，留着无妨。
 *
 * 【滚动的两条分工】`touch-action: none` 让这一层上的手指不再产生平移 / 缩放（浏览器在
 * `touchstart` 那一刻就定下了手势归属，晚改没用，必须写在静态样式里）；滚轮的
 * `preventDefault` 由模板上的 `@wheel.prevent` 出，Vue 挂的是非被动监听（这一层是 div，
 * 不是 Chrome 默认加被动的 window/document/body）。两条都只作用于「指针落在遮罩上」——
 * 菜单自己是遮罩的上层，菜单内部滚不受影响。`@contextmenu.prevent` 吃掉右键：
 * 否则系统菜单会冒出来（那时菜单已经被上面那一发 pointerdown 收掉了）。
 *
 * 【压不压暗：一张层，两档】（2026-12-11 Step 2.7 加第二档）
 * - 缺省（右键菜单、页签组卡片、宽屏下拉）：**不压暗**。IDE 菜单本就不带幕布，透明即可，
 *   菜单本体靠自己的 `--menu-bg` 与 `--menu-shadow` 从内容里浮出来。
 * - `dimmed`：窄屏的组件 / 快捷设置 **Sheet** 用它。窄屏这两个弹层不是「贴着锚点的小下拉」，
 *   而是覆盖半个屏幕的一张面 —— 背后若不压暗，编辑区的等宽代码会跟 Sheet 里的文字抢注意力，
 *   「这是浮起来的一层」也读不出来。压暗程度**完全复用文件抽屉那张遮罩的令牌**
 *   （`--drawer-scrim`：深色 34% / 浅色 14%，见 base.css），不在这里另造色值 ——
 *   同一个应用里两处「浮层压暗」必须是同一个浓度，否则开关抽屉与开关 Sheet 会各暗一层。
 *   过渡也跟抽屉一致：那张是 `display` 直切、没有过渡，这里同样不写。
 *
 * 【窄屏：全屏覆盖】（2026-12-12 收口）
 * 打开文件抽屉 / 合一浮层时，悬浮胶囊会整条隐藏（App.vue 的 v-show + ActivityBar 的
 * `is-capsule-hidden`），这一层从此不需要给图标栏让位：`inset: 0` 铺满视口，胶囊四周的
 * 代码一并压暗。压暗档的浓度与文件抽屉的 `.drawer-scrim` 完全同源（`--drawer-scrim`），
 * 两处开合是同一种观感。
 *
 * 打字态（`App.vue` 的 `.app.is-typing`）胶囊整条收起 —— 但既然胶囊已不参与遮罩的
 * 几何算式，`data-typing` 属性现在只剩诊断意义（模板上保留，样式表不再消费）。
 *
 * 【FileExplorer 的坐标反查】遮罩把 pointerdown 吞了之后，「用户点的是哪儿」只能按坐标
 * 反查（`FileExplorer.vue` 的 `underScrim`）；它按类名 `.menu-scrim` 认这一层 ——
 * 改类名必须两处成对改。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

import { isKeyboardShown, onViewportChange } from '../composables/useMobileKeyboard.js'

const props = defineProps({
  /** 遮罩所在的 z-index：必须低于所属菜单本体、高于要挡住的所有应用层内容 */
  z: { type: Number, required: true },
  /**
   * 压暗画面（2026-12-11 Step 2.7）：窄屏的组件 / 快捷设置 Sheet 传 `true`，
   * 右键菜单、页签组卡片、宽屏下拉一律不传（保持原来那层透明命中层）。
   * 颜色与抽屉遮罩同源（`--drawer-scrim`），理由见文件头【压不压暗】。
   */
  dimmed: { type: Boolean, default: false },
  /**
   * 图标栏贴在哪条边（`'bottom'` / `'top'`）：只在 `dimmed` 时参与「把那一整条让出去」
   * 的算式。由宿主传（它手里有 `narrowCollapseSide`），遮罩自己不读那个单例 ——
   * 它是 Teleport 的通用件，不该知道窄屏外壳长什么样。
   */
  foldSide: { type: String, default: 'bottom' },
})

/**
 * 挂载点：压暗档挂 `.app`，透明档照旧 body。
 *
 * 压暗档挂 `.app`（而不是 body）的理由是颜色令牌与主题作用域：`--drawer-scrim` 由
 * `:root` 的明暗主题定义，挂进 `.app` 里与文件抽屉那张遮罩处在同一棵主题树上，计算值
 * 才能逐字一致。遮罩是 `position: fixed; inset: 0`，挂进 `.app` 依旧铺满视口
 * （.app 本身就是全屏壳，overflow: hidden 也裁不到恰好等于视口的 fixed 子元素）。
 * 透明档（右键菜单 / 宽屏下拉）没有压暗需求，照旧挂 body。
 */
const mountTarget = computed(() => (props.dimmed ? '.app' : 'body'))

/**
 * 软键盘此刻弹着没有 —— 只在 `dimmed` 时有意义：打字态图标栏整条收起（见 `.app.is-typing`），
 * 遮罩不必再让那条缝。这张层被 Teleport 到 body，CSS 里够不着 `.app` 的祖先链，
 * 所以判据在这里读（模块级读数，由 useMobileKeyboard 的唯一实例写入），
 * 再挂一次 `onViewportChange` 跟着收 / 弹键盘重算。
 */
const typing = ref(isKeyboardShown())
let offViewport = null

onMounted(() => {
  typing.value = isKeyboardShown()
  offViewport = onViewportChange(() => {
    typing.value = isKeyboardShown()
  })
})

onBeforeUnmount(() => {
  offViewport?.()
  offViewport = null
})
</script>

<template>
  <Teleport :to="mountTarget">
    <div
      class="menu-scrim"
      :class="{ 'is-dimmed': dimmed }"
      aria-hidden="true"
      :style="{ zIndex: z }"
      :data-fold-side="dimmed ? foldSide : null"
      :data-typing="dimmed && typing ? '1' : null"
      @wheel.prevent
      @contextmenu.prevent
    ></div>
  </Teleport>
</template>

<style scoped>
.menu-scrim {
  position: fixed;
  inset: 0;
  /* 缺省透明（只是命中层）。压暗那一档见下面的 .is-dimmed —— 想临时给透明档一点反馈
     就换 rgba(0, 0, 0, 0.08)（深浅两套通用），并同步写进注释 */
  background-color: transparent;
  touch-action: none;
  /* 遮罩上的滚到头别再往父级链（body 是 overflow: hidden，本来也滚不动，这道是兜底） */
  overscroll-behavior: contain;
  /* 光标保持箭头：遮罩不算文字区域，出 I 形光标会让人以为能选字 */
  cursor: default;
}

/* 压暗档（2026-12-11 Step 2.7 加，Step 2.8 补 fallback）：浓度与文件抽屉那张遮罩
   **同一份令牌、同一个观感**（深色 34% / 浅色 14%，见 base.css 的 --drawer-scrim）。
   抽屉那张是 `display: none ↔ block` 直切，所以这里也不写 transition —— 两处一键开合
   的节奏必须一样，一边淡入一边硬切会读成两种材质。

   ⚠️ 这里写 `background-color`（而不是 `background` 简写）：基础规则同样是
   background-color，两条只有颜色这一项在竞争，不会被别的简写顺手重置成 transparent。
   计算值由 verify-ui 的 J2b 与抽屉遮罩逐字对比（同一个 rgba 字符串），并校验 alpha。 */
.menu-scrim.is-dimmed {
  background-color: var(--drawer-scrim, rgba(0, 0, 0, 0.34));
  /* 特异性：scoped 会给两条规则各加一枚属性选择器 ——
     基础 `.menu-scrim[data-v]` 是 (0,2,0)，本条 `.menu-scrim.is-dimmed[data-v]` 是 (0,3,0)，
     永远压得住，不需要 !important（Step 2.8 / J2b 探针实测计算值就是 34%）。 */
}

/* 窄屏：**全屏覆盖**（2026-12-12 收口）。
   打开文件抽屉 / 合一浮层时悬浮胶囊整条隐藏（App.vue 的 v-show + ActivityBar 的
   `is-capsule-hidden`），这一层按 `inset: 0` 铺满整屏即可 —— 不再有「让出图标栏」
   或「胶囊提到遮罩之上」的需求，两处旧规则已删除。 */
</style>
