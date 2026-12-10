<script setup>
/**
 * ComponentsMenu —— 侧栏那颗「组件」按钮唤出的组件菜单。
 *
 * 形态照应用抽屉（手机上的「九宫格」）那一路：深色圆角面板、网格，
 * 每格一枚圆角方块图标 + 图标下方的名字。抬头只有一行「组件」（2026-10-20 按类分组时
 * 这行是去掉的 —— 两组各自带小标题；2026-11-14 并成一组，反过来留一行抬头更省地方）。与
 * SettingsMenu / ContextMenu 共用四样东西（同它们同一套纪律）：
 * - 颜色走同一组 `--menu-*` 令牌（base.css 的 VS Code Dark+ / Light+ 配对）；
 * - 尺寸走同一个等比缩放系数 `--menu-scale`（HANDOFF 第 5 节坑 33：
 *   要调大小只动这一个数，别单独动某一项 px）；
 * - 定位收敛与关闭逻辑走同一个 `composables/usePopoverLayer.js`；
 * - 外部点击走同一张遮罩 `MenuScrim.vue`（2026-11-18 起，见下面【遮罩】）。
 *
 * 【遮罩】2026-11-18 用户要求三个浮层菜单统一口径：**点菜单外部只收起菜单，不触发
 * 该区域的点击、跳转、选择或任何业务逻辑**。此前这张菜单不铺遮罩，点外部虽然会经
 * usePopoverLayer 的 pointerdown 捕获关掉菜单，但那一发点击仍会继续落到底下的元素上。
 * 现在与右键菜单 / 设置菜单一样铺一张铺满视口的透明遮罩（`MenuScrim`，z-index 124）：
 * 指针命中全落在它身上，底下什么也收不到；点它 = 点在菜单外面，由 usePopoverLayer 收掉
 * 菜单（触屏会先登记一次吞点，抬手不会补发点击）。菜单本体（125）在遮罩之上，内部点击
 * 照常；遮罩压过通知中心（115）、页签组卡片（120）等应用层浮层，130 及以上的模态确认框
 * 与菜单不该同时开、不必被它压住 —— 层级取舍的完整记录见 MenuScrim.vue 文件头。
 *
 * 【菜单里有什么】一格一个组件，一屏并排两格（2026-11-14 用户要求：Codeforces 与倒计时
 * **并排**、抬头只留一个「组件」，所以原来的「Codeforces / 工具」两组并成一组）：
 * - Codeforces：抽题与比赛 2026-10-27 合并成一个页签（CfCodeforcesPanel），这里只有一格。
 * - 倒计时：悬浮卡（CountdownCard），原来单列的「工具」那一类。
 * 两格各按自己的安装态显隐（条目级的 `available()`）：Codeforces 看 `cfReady`（模块没下载
 * 时不该留一颗点了没反应的格子），倒计时看设置里装没装。两格都不在时，面板本身仍然
 * 弹出来并给一句「装哪儿」—— 侧栏那颗「组件」按钮常驻（2026-10-20 之前是 cfReady 为假
 * 就整颗不渲染），点了不能毫无反应。
 * 点哪项就把那个界面亮出来，然后收掉菜单。
 *
 * 【键盘】Esc 关（usePopoverLayer 捕获阶段）；Tab 在可见项之间自然走，
 * **鼠标设备上**打开时焦点送上第一项（触屏上不送，理由见下面 watch 那段）。方向键漫游不做：一屏只有两格，Tab 足够。
 */
import { computed, nextTick, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import MenuScrim from './MenuScrim.vue'
import { usePopoverLayer } from '../composables/usePopoverLayer.js'
import { isTouchPointer } from '../composables/useMobileKeyboard.js'
import { t } from '../i18n/index.js'
import { COMPONENT_GROUPS } from '../services/activityBarPins.js'
import { isNarrowLayout, narrowCollapseSide } from '../services/shellSettings.js'

const props = defineProps({
  /** 锚点（那颗「组件」按钮）的 rect；菜单按它的位置展开 */
  anchor: { type: Object, required: true },
  /**
   * 展开方式，与 SettingsMenu 同一套：
   * - `below-end`：挂在锚点下方、右缘对齐（侧栏页头那颗）
   * - `beside`：贴在锚点旁边往屏幕内侧展开（折叠图标栏那颗 —— 它贴着屏幕边缘）
   */
  placement: { type: String, default: 'below-end' },
})

const emit = defineEmits(['close'])

const GAP = 4

/**
 * 窄屏（2026-12-10 Step 2）：这颗菜单不再从锚点旁弹出，而是**全宽贴底的 Bottom Sheet**。
 *
 * 判据只在渲染期用一次：加类名 + 让开桌面那套内联坐标。`usePopoverLayer` 照旧挂着 ——
 * 它的关闭五路（点外面 / Esc / 失焦 / 视口变化 / 系统返回）与遮罩全靠它，
 * 窄屏只是**不用它算出来的 left/top**（那套匣是给「贴着某个按钮的小卡」准备的）。
 */
const narrow = computed(() => isNarrowLayout())

/**
 * 窄屏 Sheet 让开图标栏所在的边（2026-12-11 Step 2.5）。
 *
 * 值从 `services/shellSettings.js` 读，**不**去嗅 `.workspace` 的 `is-fold-*` 类名：
 * Sheet 是 `Teleport` 到 body 的，跟 `.workspace` 没有祖先关系，靠类名就只能跨越
 * Teleport 去查一个与自己无关的节点 —— 那是一条随时会断的隐式依赖。
 *
 * 当前 `narrowCollapseSide` 恒为 'bottom'（同日用户要求「折叠方向固定为下方」），
 * 所以这道判据恒 false，`top` 那半段只是形态上的对称分支，防的是将来值真的变化时
 * 菜单浮在图标栏身上。
 */
const foldTop = computed(() => narrowCollapseSide.value === 'top')

/** 声明式定位策略（与 SettingsMenu 同一口径，上翻只在窄屏折叠态，见那边注释） */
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

const { root, position, ready, flipped } = usePopoverLayer({
  policy,
  onDismiss: () => emit('close'),
})

/**
 * 分组表从 `services/activityBarPins.js` 的 COMPONENT_GROUPS 派生（2026-10-22）——
 * 那张表同时喂给折叠图标栏的右键菜单与固定格，**不要再在这里另抄一份**：
 * 图标名 / 文案键 / 可用判据三样一旦分叉，同一个组件会在两处长得不一样。
 *
 * 过滤规则没变（2026-10-21 定）：每一格都只在「装着」时出现 —— 没装的组件不该留一颗
 * 点了没反应的格子，与设置里卸载那一行是同一条判据（各自的 `available()`）。
 * 2026-11-14 起表里只有一节，所以「整节被过滤空」就等于「两格都不在」→ 走 empty 那句。
 * 动作直接用目录里的 `run`（open*Tab / openCountdown）：
 * 重复点亮同一个页签、重复开同一张卡都没有副作用。
 */
const groups = computed(() =>
  COMPONENT_GROUPS.map((group) => ({
    id: group.id,
    label: t(group.labelKey),
    items: group.items
      .filter((item) => item.available())
      .map((item) => ({ ...item, label: t(item.labelKey) })),
  })).filter((group) => group.items.length),
)

/** 扁平表只用于「第一项是谁」：焦点落点与 ref 回收都按 id 走 */
const flatItems = computed(() => groups.value.flatMap((group) => group.items))

function choose(item) {
  item.run()
  emit('close')
}

// 打开即把焦点送上第一项：Esc / Tab 立刻有着落，不用先点一下面板。
// **触屏上不送**（2026-10-31，用户报「没按它，Codeforces 那格却是按下状态」）：
// 脚本 focus 在 Chrome 里被判成键盘意图、`:focus-visible` 当场成立，而那一格
// 的选中高亮与悬停共用同一条规则（下面 `.components-menu__item:focus-visible`
// 那条），于是第一格被画成「选中」。触屏没有 Tab 要走，判断与
// EditorPane / FileExplorer 那几处「不许程序化抢焦点」同一条口径。
const itemRefs = {}

function setItemRef(id, el) {
  itemRefs[id] = el
}

watch(ready, (shown) => {
  if (!shown || isTouchPointer()) return
  nextTick(() => itemRefs[flatItems.value[0]?.id]?.focus())
})
</script>

<template>
  <Teleport to="body">
    <!-- 遮罩：与右键菜单 / 设置菜单同一张（MenuScrim.vue），铺满视口、只负责
         「别让底下任何东西被点到 / 被滚到」。它没有自己的关闭逻辑 —— 点它就等于点菜单
         外面，由 usePopoverLayer 的 pointerdown 捕获收掉（触屏先登记吞点）。层级 124：
         菜单本体 125 在它上面，内部点击照常；理由见文件头【遮罩】。
         窄屏（Step 2.7）：这两个弹层在半屏上不再是「贴锚点的小下拉」，遮罩跟着压暗一档
         （`dimmed`，浓度复用文件抽屉的 --drawer-scrim），并把图标栏那一整条让出来 ——
         栏在哪条边由 `fold-side` 告诉它（遮罩在 body 下，读不到外壳的 is-fold-*）。 -->
    <MenuScrim :z="124" :dimmed="narrow" :fold-side="foldTop ? 'top' : 'bottom'" />
    <div
      ref="root"
      class="components-menu"
      :class="{
        'components-menu--ready': ready,
        'components-menu--flip': flipped,
        'is-narrow-sheet': narrow,
        'is-fold-top': narrow && foldTop,
      }"
      :style="narrow ? undefined : position"
      role="menu"
      :aria-label="t('components.menu.title')"
    >
      <!-- 窄屏**没有顶栏**（2026-12-11 Step 2.9）：Step 2 那条「组件 + ×」连同它的底边
           发丝线一起删掉 —— 面板里只剩一屏两列的扁块，抬头既占高又是一句重复的话；
           关闭交给遮罩 / 重按底栏那颗「组件」/ 系统返回三路。桌面下拉的抬头本来就没有。 -->
      <p v-if="!groups.length" class="components-menu__empty">{{ t('components.menu.empty') }}</p>
      <section v-for="group in groups" :key="group.id" class="components-menu__section">
        <h3 class="components-menu__section-label">{{ group.label }}</h3>
        <div class="components-menu__grid">
          <button
            v-for="item in group.items"
            :key="item.id"
            :ref="(el) => setItemRef(item.id, el)"
            type="button"
            class="components-menu__item"
            role="menuitem"
            @click="choose(item)"
          >
            <span class="components-menu__tile" aria-hidden="true">
              <!-- 24 而不是 22：AppIcon 的 viewBox 是 24 网格，渲染尺寸必须是它的整数倍，
                   否则路径坐标落到物理像素的非整数位置上，圆弧的抗锯齿被量化成台阶（锯齿）。
                   2026-11-01 实测（dpr 2，边缘硬边占比）：22px 28% → 24px 15%；
                   dpr 3 更明显（18% → 9%）。非整数 dpr（系统缩放 125% / 150%）下两者一样，
                   那是浏览器光栅化的固有限制。 -->
              <AppIcon :name="item.icon" :size="24" />
            </span>
            <span class="components-menu__label">{{ item.label }}</span>
          </button>
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
/* 与 SettingsMenu 同一条纪律：尺寸单一来源 --menu-scale（2026-11-18 起挂在 base.css 的
   :root 上，四个菜单共用一份），颜色走 --menu-* 令牌 */
.components-menu {
  position: fixed;
  z-index: 125;
  /* 与 SettingsMenu 同一条：View Transition 里浮层要自己成组，否则会被两栏快照盖住，
     表现是「换边 / 折叠那一下菜单闪没了」 */
  view-transition-name: components-menu;
  min-width: calc(200px * var(--menu-scale));
  padding: calc(10px * var(--menu-scale));
  background: var(--menu-bg);
  /* 无 border（2026-11-18）：不画任何环，轮廓靠 --menu-shadow 首层那道虚化发丝影，
     不再向外占 1px、把这块菜单框成一个盒子 */
  border: none;
  /* 圆角 10px 是全系唯一**不乘** --menu-scale 的那档（2026-10-25 用户指定「量出来 10px」，
     乘 0.92 只有 9.2px）。2026-11-18 起收到令牌层 --menu-radius-lg，不再在本文件写死字面量；
     其余尺寸照旧跟着 --menu-scale 缩放。 */
  border-radius: var(--menu-radius-lg);
  box-shadow: var(--menu-shadow);
  /* 与另三个菜单同一层微毛玻璃 */
  backdrop-filter: var(--menu-backdrop);
  visibility: hidden;
  /* 匣比菜单矮时（矮窗口 / 键盘顶起来）usePopoverLayer 会压一个 max-height，这里负责滚 */
  overflow-y: auto;
  transform-origin: top right;
}

/* 长在锚点上方时（贴底打开）：origin 翻到右下角 —— 那一角才挨着按钮，
   起手位移同时翻成正的（从下浮上来）。见 base.css 的 --menu-enter-y */
.components-menu--flip {
  transform-origin: bottom right;
  --menu-enter-y: calc(4px * var(--menu-scale));
}

.components-menu--ready {
  visibility: visible;
  /* 0.15s + 自定义缓出，与右键菜单同一支曲线（2026-11-18） */
  animation: components-menu-in 0.15s cubic-bezier(0.16, 1, 0.3, 1) forwards;
  /* 阴影 + 玻璃面的浮层提前提层，避免动画首帧掉帧（与另三个菜单同一条） */
  will-change: transform, opacity;
}

@keyframes components-menu-in {
  from {
    opacity: 0;
    transform: scale(0.92) translateY(var(--menu-enter-y));
  }
}

/* 节与节之间的分隔线：2026-11-14 起只有一节（两格并排），这条规则暂时没人用 ——
   留着是因为分组表本身还支持多节，将来再加一类时不至于忘了分隔线怎么画。 */
.components-menu__section + .components-menu__section {
  margin-top: calc(8px * var(--menu-scale));
  padding-top: calc(8px * var(--menu-scale));
  border-top: 1px solid var(--menu-separator);
}

/* 抬头（现在只有「组件」一行）：小一号、灰一档，别抢戏 */
.components-menu__section-label {
  margin: 0 0 calc(4px * var(--menu-scale)) calc(4px * var(--menu-scale));
  color: var(--menu-muted);
  font-family: var(--font-sans, system-ui);
  font-size: calc(11px * var(--menu-scale));
  font-weight: 600;
  line-height: 1.2;
}

/* 两格都不在（Codeforces 没下、倒计时也卸了）：面板本身还在，不然一颗常驻按钮点了毫无反应；
   这里给一句话说明「装哪儿」。文案走 i18n，与别处同一纪律 */
.components-menu__empty {
  margin: 0;
  padding: calc(4px * var(--menu-scale)) calc(6px * var(--menu-scale)) calc(6px * var(--menu-scale));
  color: var(--menu-muted);
  font-family: var(--font-sans, system-ui);
  font-size: calc(12px * var(--menu-scale));
  line-height: 1.4;
}

.components-menu__grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: calc(4px * var(--menu-scale));
}

/* 一格：图标方块在上、名字在下，整格可点。hover 通栏提亮（圆角），与两个菜单同语言 */
.components-menu__item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: calc(6px * var(--menu-scale));
  padding: calc(10px * var(--menu-scale)) calc(6px * var(--menu-scale)) calc(8px * var(--menu-scale));
  background: transparent;
  border: none;
  border-radius: calc(6px * var(--menu-scale));
  cursor: pointer;
  transition: background-color 0.1s ease;
}

:where(html.is-hoverable) .components-menu__item:hover,
.components-menu__item:focus-visible {
  background: var(--menu-hover-bg);
  outline: none;
}

/* 圆角方块图标位：应用抽屉里放的是彩色 logo，站内是一色图标，
   所以给方块一层底色把它从背景里托出来 */
.components-menu__tile {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: calc(42px * var(--menu-scale));
  height: calc(42px * var(--menu-scale));
  border-radius: calc(10px * var(--menu-scale));
  background: var(--menu-tile-bg);
  color: var(--menu-text);
}

:where(html.is-hoverable) .components-menu__item:hover .components-menu__tile,
.components-menu__item:focus-visible .components-menu__tile {
  background: var(--menu-bg);
}

/* 悬停 / 键盘选中时整格变蓝，文字也要跟着转白，否则浅色主题下是深灰压亮蓝 */
:where(html.is-hoverable) .components-menu__item:hover .components-menu__label,
.components-menu__item:focus-visible .components-menu__label {
  color: var(--menu-hover-text);
}

.components-menu__label {
  color: var(--menu-text);
  font-family: var(--font-sans, system-ui);
  font-size: calc(12px * var(--menu-scale));
  line-height: 1.2;
  white-space: nowrap;
}

/* ---------------------------------------------------------------------------
 * 窄屏：悬浮岛 Sheet（2026-12-10 Step 2 建 / 2026-12-11 Step 2.5 精修）
 *
 * 形态从「全宽贴底的 Bottom Sheet」改成「四周留白的扁平悬浮岛」：位置向文件抽屉
 * （App.vue 的 `:where(html.is-narrow) .pane--tests`）看齐 —— 左右各让 `--workspace-pad`，
 * 上下让开图标栏（48px + `--island-gap`）、`--island-radius` 圆角。
 * **材质在 Step 2.8 收敛成「与文件抽屉同一份」**：--bg-sidebar-solid 实底、不画描边、
 * --island-radius 圆角、`0 12px 28px rgba(0,0,0,.28)` 扩散影 —— 上一版（Step 2.7）
 * 用的 1px --border 就是用户说的那圈白线，理由见下面那段盒子规则。
 *
 * ⚠️ 这一段在 SettingsMenu.vue 里有**成对的孪生段**：两个菜单是同一个容器形态，
 * 改一处必须同步那一处（顶栏与抓手在 Step 2.9 已经全部删除，剩下这份盒子几何是两文件
 * 各一份 —— 它与各自的基础类 `.components-menu` / `.settings-menu` 是同一份样式表里的
 * 竞争关系，收进 base.css 反而压不住：全局 `:where()` 是 (0,1,0)，而本文件基础类带
 * scoped 属性是 (0,2,0)）。
 * ------------------------------------------------------------------------- */
:where(html.is-narrow) .components-menu.is-narrow-sheet {
  position: fixed;
  top: auto;
  /* 左右各留 --workspace-pad：不再是「贴死屏幕边、只有上缘圆角」的面板，
     而是一块浮在编辑区之上的岛 —— 四条边都看得见，四角都是同一档圆角。 */
  right: var(--workspace-pad);
  /* 底部落到 --workspace-pad + 底部安全区（2026-12-12 收口）：胶囊在浮层打开时整条
     隐藏，不再让出「栏高 + 岛缝」那一段悬空。 */
  bottom: calc(var(--workspace-pad) + env(safe-area-inset-bottom));
  left: var(--workspace-pad);
  width: auto;
  min-width: 0;
  max-width: none;
  /* 兜底：Sheet 自己纵向滚动，绝不顶出屏幕 */
  max-height: calc(100dvh - var(--workspace-pad) * 2 - env(safe-area-inset-bottom));
  /* 四周统一 12px（2026-12-11 Step 2.9）：顶栏删掉之后这里是**唯一**一层内衬，
     上下左右必须同值 —— 上一版是「横向 12 / 底部 8」加一条 40px 抬头，抬头一走，
     2px 的不对称会被读成「面板没对齐」。12 仍是文件树那条 12px 基准线。 */
  padding: 12px;
  /* ---------------- 材质（2026-12-11 Step 2.8：逐字复刻文件抽屉）----------------
     Step 2.7 曾把这块面拉到「浮层」那一阶：--bg-raised 面 + 1px --border 边 +
     --menu-shadow 影。面与影都没问题，问题出在**那条边** —— 深色主题的 --border 是
     `rgba(255,255,255,.14)`，压在近黑的底上就是 Sheet 外圈的一根白线；390px 宽的屏上要的是
     「一块压住代码的实心面」，不是一只描过边的盒子（上一轮刚为此删过 --border-soft，同一条）。

     这一轮不再自己拼材质，改成与文件抽屉**同一份**（App.vue 的
     `:where(html.is-narrow) .pane--tests`），四处逐字对齐：
       · 面：--bg-sidebar-solid（抽屉的实底；宽屏 --bg-sidebar 那条纵向微光梯度只属于停靠态）；
       · 边：**不画**。抽屉特意不写真 border（pinSidebarWidth 靠 borderLeft/RightWidth 反算
         内容宽，多一条就多扣 2px），Sheet 跟着不画，两根边界才长得一样；
       · 圆角：--island-radius（两边同一个 token，10px）；
       · 影：`0 12px 28px rgba(0,0,0,.28)` —— 抽屉那条纯黑扩散影。**不复用** --menu-shadow：
         它首层是 `0 0 1px` 的贴边环（深色 80% 黑 / 浅色 22% 黑），那是给「贴着锚点的小下拉」
         定轮廓用的，铺在半屏大面板上只读成一圈多余的描边。
     面与代码区同色不是问题：背后那层遮罩（MenuScrim 的 dimmed 档）已经把编辑区压暗一档，
     「浮着」由投影 + 明度差交代 —— 与抽屉开着时看到的完全是同一种关系。
     ⚠️ 外沿没有伪元素参与：这两段（本文件与 SettingsMenu）的 ::before / ::after 都是
     `content: none`，探针实测过，所以不存在「删掉 border 还剩一圈亮线」的残留。
     ⚠️ 没有描边就不再有 border-box 那 1px：12px 内衬现在量到岛的外缘就是 12
     （Step 2.7 时是 13），verify-ui 里那两条基准线断言按此写。 */
  border: none;
  outline: none;
  border-radius: var(--island-radius);
  background: var(--bg-sidebar-solid);
  /* 面是实底，基础类（桌面下拉）那条 backdrop-filter 在这里只剩每帧的后背采样开销 */
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.28);
  /* 从图标栏上方长出来，而不是从齿轮那一角飞入 */
  transform-origin: bottom center;
  /* 窄屏这层是「换了一种容器」，不是同一枚浮层的位移动画；参与 View Transition 会闪 */
  view-transition-name: none;
  visibility: visible;
  overflow-y: auto;
  /* 滚到边界别再带着背后的页面一起滚 */
  overscroll-behavior: contain;
}

/* 图标栏若真被翻到顶上（`narrowCollapseSide === 'top'`，当前恒为 'bottom'）：整块岛改从
   上沿落位（顶部留白 + 顶部安全区）、下沿回 auto。两档成对、互斥，不需要 !important。
   判据落在自己的类上而不是 `.workspace` 的 `is-fold-*`：Sheet 在 body 下，读不到宿主。 */
:where(html.is-narrow) .components-menu.is-narrow-sheet.is-fold-top {
  top: calc(var(--workspace-pad) + env(safe-area-inset-top));
  bottom: auto;
  max-height: calc(100dvh - var(--workspace-pad) * 2 - env(safe-area-inset-top));
}

/* 入场：从下往上抬一小段。覆盖 `.components-menu--ready` 那条 scale(0.92) 的桌面动画
   （那条的 origin 钉在右上角，在贴底面板上会读成「从角落弹出来」） */
:where(html.is-narrow) .components-menu.is-narrow-sheet.components-menu--ready {
  animation: components-sheet-in 0.22s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

@keyframes components-sheet-in {
  from {
    opacity: 0;
    transform: translateY(14px);
  }
}

/* 两列等宽（`minmax(0, 1fr)`：长名字不许把某一列顶宽），格距 8px —— 条目自己已经是
   一条 42px 的扁块，格子之间不需要再靠 10px 的缝撑开视觉分组。 */
:where(html.is-narrow) .components-menu.is-narrow-sheet .components-menu__grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  /* 上下外边距归零（Step 2.9）：容器的 12px 已经给了四周留白，抬头那行也删了 ——
     再留 10px 顶距，第一排扁块就会离面板上沿 22px、离下沿 12px，四周不对称。 */
  margin: 0;
}

/* 每一格是**横向的扁平快捷块**（图标 + 单行名字），不再是「大方块图标 + 下方名字」的
   应用抽屉格：那种格子既占高，42px 的方块与 40px 的抬头也不成比例。 */
:where(html.is-narrow) .components-menu.is-narrow-sheet .components-menu__item {
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: flex-start;
  gap: 10px;
  height: 42px;
  min-height: 42px;
  padding: 0 12px;
  border-radius: 8px;
  /* 微弱浅底：把「这一条可点」从岛面上托出来 —— 悬浮岛里没有弹层边框帮忙分组 */
  background: var(--menu-tile-bg);
}

/* 点击反馈走站内通用的灰悬停，不用 --menu-hover-bg（那是蓝的，一整块压在悬浮岛上太响） */
:where(html.is-narrow) .components-menu.is-narrow-sheet .components-menu__item:active {
  background: var(--bg-hover);
}

/* 触屏的 `:hover` 会由 touch 带出来并 sticky 住：桌面那套「整格变蓝 + 字转白」在手机上
   会留下一块蓝斑。窄屏一律只保留上面的静态浅底，悬停 / 焦点不换色。 */
:where(html.is-hoverable.is-narrow) .components-menu.is-narrow-sheet .components-menu__item:hover,
:where(html.is-narrow) .components-menu.is-narrow-sheet .components-menu__item:focus-visible {
  background: var(--menu-tile-bg);
  outline: none;
}

:where(html.is-hoverable.is-narrow) .components-menu.is-narrow-sheet .components-menu__item:hover .components-menu__label,
:where(html.is-narrow) .components-menu.is-narrow-sheet .components-menu__item:focus-visible .components-menu__label {
  color: var(--menu-text);
}

/* 图标位在横向条目里退成一枚 18px 的裸图标：不再有 42px 方块底色，也不再占一整列 */
:where(html.is-narrow) .components-menu.is-narrow-sheet .components-menu__tile {
  flex: 0 0 auto;
  width: 18px;
  height: 18px;
  border-radius: 0;
  background: transparent;
  color: var(--text);
}

/* AppIcon 的尺寸是 svg 的 width / height 属性（24 网格）：属性只是渲染提示，CSS 天然压过它 */
:where(html.is-narrow) .components-menu.is-narrow-sheet .components-menu__tile svg {
  width: 18px;
  height: 18px;
}

:where(html.is-narrow) .components-menu.is-narrow-sheet .components-menu__label {
  min-width: 0;
  overflow: hidden;
  font-size: 13px;
  text-overflow: ellipsis;
}

/* 抬头（现在是「组件」一行）在 Sheet 里**不画**：这块面板只有一屏两列的扁块，
   分组名与面板本身是同一个词（窄屏又没有 Sheet 标题栏去重复它），顶一行小字只吃高度。
   桌面那份留着，那里是下拉、靠这行小字交代分组。分组表将来真长出第二类时再按类名单独放出来。 */
:where(html.is-narrow) .components-menu.is-narrow-sheet .components-menu__section-label {
  display: none;
}

/* 节与节之间那条发丝线在 Sheet 里也**不画**（Step 2.9 同一条口径：这张面板上没有任何分割线）。
   真长出第二类时两节只靠 8px 的缝分开 —— 与网格自己的 gap 同一档。 */
:where(html.is-narrow) .components-menu.is-narrow-sheet .components-menu__section + .components-menu__section {
  margin-top: 8px;
  padding-top: 0;
  border-top: none;
}

/* 没装组件时那句话的左右内边距归零（容器的 12px 已经给了） */
:where(html.is-narrow) .components-menu.is-narrow-sheet .components-menu__empty {
  padding: 0;
  font-size: 13px;
}
</style>
