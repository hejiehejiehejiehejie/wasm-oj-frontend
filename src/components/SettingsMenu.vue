<script setup>
/**
 * SettingsMenu —— 齿轮点出来的下拉菜单（Quick Settings）。
 *
 * 形态照 VS Code 那颗齿轮：一级列里既有「点开二级再选」的多档项，也有当场就能改完的
 * 内联开关 / 步进器；末尾留两个进完整设置面板的入口（一个总入口，一个按分类直达）。
 * 「云端同步」是第三种二级（2026-10-11 加）：**二级里是个小表单**，形态跟着「这台设备绑没绑
 * 人」走（见 `cloudBound`）—— 未绑定只有一行：用户名框 + 导入 + 登录；已绑定则是
 * 「用户名 + 已绑定标记」一行、这位自己的三件事（上传 / 下载 / 解绑）一行、分隔线，最后仍
 * 是用户名框 + 导入那一行（导入是「取一份配置」，与绑不绑无关）。用户名框与其按钮同处一行，
 * 不拆成两步。
 * 取到码之后原地换成「验证码 + 两步操作 + 验证」，要覆盖本机或断开绑定的则先问一句确认。
 * 表单的状态与动作都在 `services/cloudSession.js`，与设置面板**同一份**（否则一边取了码
 * 另一边看不见）；这里只画它。
 *
 * 【为什么不用 ContextMenu.vue】那份只有扁平的 action 列表。二级 + 内联控件 + 键盘导航
 * 塞进去，会把站内唯一的右键菜单拖成两件套。但有四件事仍然共用：
 * - 颜色走同一组 `--menu-*` 令牌（base.css 里 VS Code Dark+ / Light+ 的原装配对）；
 * - 尺寸走同一个等比缩放系数 `--menu-scale`（HANDOFF 第 5 节坑 33 明令
 *   「要调大小只动这一个数，别单独动某一项 px」）；
 * - 定位收敛与关闭逻辑走同一个 `composables/usePopoverLayer.js`；
 * - 外部点击走同一张遮罩 `MenuScrim.vue`（2026-11-18 起，见下面【遮罩】）。
 *
 * 【遮罩】2026-11-18 用户要求与右键菜单统一口径：**点菜单外部只收起菜单，不触发
 * 该区域的点击、跳转、选择或任何业务逻辑**。此前这张菜单不铺遮罩（旧口径是「下拉开着
 * 还要能点别处」），点外部虽然会经 usePopoverLayer 的 pointerdown 捕获关掉菜单，但那一发
 * 点击仍会继续落到底下的元素上 —— 点到文件会顺手把它打开、点到编辑区会把光标落进去。
 * 现在与右键菜单一样铺一张铺满视口的透明遮罩（`MenuScrim`，z-index 124）：指针命中全落在
 * 它身上，底下什么也收不到；点它 = 点在菜单外面，由 usePopoverLayer 收掉菜单（触屏会先
 * 登记一次吞点，抬手不会补发点击）。菜单本体（125）与二级（126）都在遮罩之上，
 * 内部点击照常；遮罩压过通知中心（115）、页签组卡片（120）等应用层浮层，130 及以上的
 * 模态确认框与菜单不该同时开、不必被它压住 —— 层级取舍的完整记录见 MenuScrim.vue 文件头。
 * 一处要注意的联动：FileExplorer 按坐标反查「遮罩底下的真实落点」时按 `.menu-scrim`
 * 类名认这张层（`underScrim`），三个菜单的遮罩共用一个类名，改要成对改。
 *
 * 【数据在哪】一行数据都不在本文件：整张表连同「写哪份偏好」都在
 * `services/settingsMenu.js`，这里只按 `kind` 挑控件。加一项不必改这个组件。
 *
 * 【键盘】↑↓ 移动高亮，→ / Enter 进二级或触发，← 收回二级，Esc 关，Tab 也关
 * （原生菜单的口径：焦点走出菜单就等于放弃）。高亮行用 roving tabindex 收焦点 ——
 * 只有当前那一行是 Tab 能到的（tabindex=0），其余 -1，Tab 因此不会在菜单里空转一轮。
 */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import LoadingSpinner from './LoadingSpinner.vue'
import MenuScrim from './MenuScrim.vue'
import { isTouchPointer, onViewportChange } from '../composables/useMobileKeyboard.js'
import { resolveSubmenuRect, usePopoverLayer } from '../composables/usePopoverLayer.js'
import { formatCombo, useShortcutManager } from '../composables/useShortcutManager.js'
import { t } from '../i18n/index.js'
import { SETTINGS_MENU_ROWS } from '../services/settingsMenu.js'
import { layoutMode, narrowCollapseSide } from '../services/shellSettings.js'
import { THEMES } from '../services/editorOptions.js'
import { openSettingsTab } from '../services/editorViews.js'
import { COMPONENT_GROUPS } from '../services/activityBarPins.js'
import { readActiveProfile } from '../services/cloudEntry.js'
import {
  adoptCloud,
  busy as cloudBusy,
  CF_SOCIAL_URL,
  cancelCloudCode,
  canFillCode,
  cloudCfHint,
  cloudAccount,
  code as cloudCode,
  codeCopied,
  codeCountdown as cloudCodeCountdown,
  codeMode as cloudCodeMode,
  confirmCloudCode,
  copyCloudCode,
  downloadCloud,
  error as cloudError,
  fillCloudCode,
  fillCodeChained,
  filling as cloudFilling,
  handleInput as cloudHandle,
  loginCloud,
  notice as cloudNotice,
  probeCloud,
  refreshCloudCode,
  splitLinkText,
  syncAccountHandleCase,
  unbindCloud,
  uploadCloud,
} from '../services/cloudSession.js'

const props = defineProps({
  /** 锚点（通常是那颗齿轮）的 rect；菜单按它的位置展开 */
  anchor: { type: Object, required: true },
  /**
   * 展开方式：
   * - `below-end`：挂在锚点下方、右缘与锚点右缘对齐（侧栏页头那颗齿轮）
   * - `above-start`：挂在锚点上方、左缘与锚点左缘对齐（电脑窄屏底部状态条）
   * - `beside`：贴在锚点旁边往屏幕内侧展开（折叠图标栏那颗 —— 它就贴在屏幕边缘，
   *   往下会让菜单压到自己那一栏或者直接溢出）
   */
  placement: { type: String, default: 'below-end' },
})

const emit = defineEmits(['close'])

const { bindings } = useShortcutManager()

// ---------------------------------------------------------------------- 展开位置
const GAP = 4

/** 二级那个盒子：Teleport 到 body、单独定位（见下面 placeSubmenu 那一段） */
const subRoot = ref(null)
/**
 * 此刻这个 `subRoot` 是被哪一行的 `v-if` 挂上来的。
 *
 * 二级各挂在自己那一行的 `v-if` 里，同一时刻只有一份；换展开项时 Vue 按 v-for 的**行序**
 * 逐行 patch：展开项往后换（下标变大）是「先卸旧的、再挂新的」，往回换却反过来 ——
 * 先挂新的、再卸旧的，而卸下发的那发 ref 回调会带一个 `null` 进来，把刚挂好的新盒子抹掉。
 * 于是 `placeSubmenu` 量不到东西、`subPos` 停在 null，二级一直 `visibility: hidden`：
 * 观感就是「先开主题、再开别的、回头再点主题打不开」（2026-11-14 用户报，触屏点按路径
 * 最容易踩 —— 触屏没有悬停，换二级只能点，每一步都走这个卸载）。所以这里记一份归属，
 * 卸下的那一发只清自己那一行，别人的不动。
 */
const subRootIndex = ref(null)
/** 二级的定位结果；null = 还没量好（此时靠样式表的 visibility: hidden 藏着） */
const subPos = ref(null)

/**
 * 二级盒子的 ref 回调（两处 Teleport 共用）。
 *
 * 挂上：记为当前盒子并记下归属；卸下：只有它正是当前这一份时才清空 ——
 * 上面那段说的「后到的 null 抹掉新盒子」就挡在这里。
 */
function bindSubRoot(el, index) {
  if (el) {
    subRoot.value = el
    subRootIndex.value = index
    return
  }
  if (subRootIndex.value !== index) return
  subRoot.value = null
  subRootIndex.value = null
}

/**
 * 一级菜单的声明式定位策略。
 *
 * `beside` 的朝向判据取「锚点在视口的哪一半」而不是「侧边栏的首选项」：要躲的是屏幕边缘，
 * 而那条图标栏本来就贴在边缘上，与用户把侧边栏放左还是放右无关。
 * 窄屏折叠态由 `dock-bottom` 主动长在按钮上方（中线判据收在 `usePopoverLayer.js` 里）；
 * 宽屏竖排栏用 `element-box(beside)`，只靠视口夹紧，不被强行抬到半空。
 */
const policy = computed(() => {
  if (props.placement === 'above-start') {
    return {
      preset: 'element-box',
      side: 'above',
      align: 'left',
      anchorRect: props.anchor,
      anchorGap: GAP,
    }
  }
  if (props.placement === 'beside') {
    return layoutMode.value === 'mobile'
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
  // 二级 Teleport 到了 body，不再是主盒的子孙 —— 点它 / 焦点落进去都得算「还在菜单里」
  alsoInside: () => subRoot.value,
})

/**
 * 一级菜单能不能滚。
 *
 * 二级曾经因为「absolute 挂在行上、会被滚动容器裁掉」而在展开时让开这个上限（HANDOFF §54），
 * 代价是一级下沿露出屏幕。2026-11-14 起二级 Teleport 到 body、自己拿一条 fixed 坐标，
 * 一级的 overflow 再也管不到它，所以上限任何时候都照用 —— 见 §55。
 */
const menuScrollable = computed(() => Boolean(position.value.maxHeight))

// ---------------------------------------------------------------------- 键盘漫游
/** 一级表里的高亮下标（含 divider 位，只是 divider 不可选） */
const activeIndex = ref(-1)
/** 展开的二级是哪一个：存它在 SETTINGS_MENU_ROWS 里的下标；null = 不在二级里 */
const openSubmenu = ref(null)
/** 二级里的高亮行 */
const subActiveIndex = ref(0)
const itemRefs = ref([])
/**
 * 盯着二级自己的尺寸（见 `watchSubmenuSize`）：字体 / 文案 / 相一变，宽度就变，定位得跟着重算。
 * 每次展开重新挂一份。
 */
let subObserver = null

/**
 * 窄屏（2026-12-10 Step 2 建 / 2026-12-11 Step 2.6 重构成「双列紧凑控制卡」）：
 * 这颗菜单在手机上不再是「桌面下拉的等比挤压」，而是**贴着图标栏浮起的快捷设置 Sheet**。
 *
 * 三件事在这一层解决，模板只分两支（`v-if="narrow"` 那一支与桌面那张表互斥）：
 * 1. **只留三块高频项**（主题 / 界面缩放 / 字号），顺序写死；进设置面板的入口从「Sheet 底部
 *    一整行」挪到抬头右侧那颗「全部设置 ›」—— 同一件事不该在一张浮层里说两遍，也不再
 *    需要一条分隔线把底栏托起来。桌面那张表一行不动（低频项在设置页里都有）。
 * 2. **主题不再侧弹二级**：桌面那张 z126 的二级子菜单在 390px 宽里没有落脚处（它挂在行右缘，
 *    展开即溢出）。窄屏把它画成一条**单行横滑胶囊**（每颗左侧一颗主题色点），点一下直接落值
 *    —— 二级压根不出现（`openSubmenuAt` 在窄屏直接返回，兜住任何残留的 trigger 路径）。
 * 3. **两张步进器改成并列的卡片**：竖排两行各占一条整行时，右半屏是一大片空；
 *    换成 2 列等宽卡（骨架与组件菜单的扁块同一副），一屏就能扫完。
 */
const narrow = computed(() => layoutMode.value === 'mobile')

/**
 * 窄屏 Sheet 让开图标栏所在的边（2026-12-11 Step 2.5）。
 *
 * 与 ComponentsMenu 同一份口径：值从 `services/shellSettings.js` 读，**不**去嗅
 * `.workspace` 的 `is-fold-*` 类名 —— Sheet 被 Teleport 到 body，跟工作区没有祖先关系。
 * 当前 `narrowCollapseSide` 恒为 'bottom'（同日要求「折叠方向固定为下方」），
 * 所以这道判据恒 false，`top` 半段只是形态上的对称分支。
 */
const foldTop = computed(() => narrowCollapseSide.value === 'top')

/**
 * 窄屏那三块的 id 与顺序（改了这里就等于改了手机上的快捷设置）。
 * 2026-12-11 先去掉 `narrowCollapseSide`（折叠栏固定贴底，那一项已从整表删除），
 * Step 2.6 再去掉 `openSettings`（入口挪进抬头）。这三项在整表里都恒在，`find` 只是
 * 按这张顺序表取，缺失时自然跳过（不会渲染 undefined）。
 */
const NARROW_ROW_IDS = ['theme', 'uiScale', 'fontSize']

/** 整表（按 `when` 过滤后）—— 桌面与窄屏都从这一份派生 */
const allRows = computed(() => SETTINGS_MENU_ROWS.filter((row) => row.when?.() ?? true))

/**
 * 桌面上要画的那几行 = 整表。窄屏不再从这张表逐行画（它只有三块固定模块，见上），
 * 所以这里不需要再按 `narrow` 分叉 —— 那一份分支挪到 `themeRow` / `stepRows`。
 *
 * 过滤放在这里、判据留在表里（见 `settingsMenu.js` 文件头）：组件只认「这一行在不在」，
 * 不必知道「装没装扩展」这类业务事实。表里大多数行没有 `when`，缺省就是在。
 * 下标（`activeIndex` / `openSubmenu`）一律按**过滤后**这一份算，所以条件行的位置要挑对：
 * 它们都排在 `cloud` 之后、两颗导航行之前 —— 于是**所有可展开的行都在它们上面**，
 * `openSubmenu` 存的那份下标不会被它们出现 / 消失推着走（下面那两颗导航行只是行号会挪，
 * 它们本来就不存下标）。
 */
const rows = allRows

/** 窄屏那三块，按 `NARROW_ROW_IDS` 的顺序取出来（主题一块 + 两张步进卡） */
const narrowRows = computed(() =>
  NARROW_ROW_IDS.map((id) => allRows.value.find((row) => row.id === id)).filter(Boolean),
)
const themeRow = computed(() => narrowRows.value.find((row) => row.id === 'theme') ?? null)
const stepRows = computed(() => narrowRows.value.filter((row) => row.kind === 'stepper'))

/**
 * 顶行里随选中态实时变化的那份「当前主题名」（Step 2.10）。
 * 读数走 `themeRow.current()`（editorSettings 的 theme ref），所以点色片当场换字，
 * 不需要额外的事件同步 —— 与色片的 `is-on` 用的是同一个真值来源。
 */
const currentThemeLabel = computed(() =>
  themeRow.value ? optionLabel(currentOption(themeRow.value)) : '',
)

const FIRST_SELECTABLE = computed(() => rows.value.findIndex((row) => row.kind !== 'divider'))

// ------------------------------------------------------------------ 云端同步表单
/** 这台设备有没有绑着一位：`cp.cloudAccount` 里有用户名就是已绑定 */
const cloudBound = computed(() => Boolean(cloudAccount.value.handle))

/**
 * 二级表单的三个相，由「云会话状态」推出来，不另存一份状态：
 * - `code`：已经取到码、正等用户去 Codeforces 改完 Last name 回来点验证；
 * - `confirm`：等用户点头的那一下（导入会覆盖本机设置并刷新、解绑会断开绑定）；
 * - `input`：其余时候，就是填用户名的那个框。
 *
 * 码这个相**两种用途都要显示**：菜单里已绑定态有「上传本机设置」，令牌失效时它也要取码，
 * 那时遮住不显示的话，用户会看到按钮没反应（显示的文案按 `codeMode` 换，见下）。
 */
const cloudPhase = computed(() => {
  if (cloudCode.value) return 'code'
  if (cloudPendingConfirm.value) return 'confirm'
  return 'input'
})

/**
 * 等用户点头的那一下：`kind` 是 'import'（把云端的配置套到本机）还是 'unbind'（断开绑定）。
 * 两件事的可逆程度不同，但都属于「不该手滑就办了」，所以共用同一个相、同一句问法。
 */
const cloudPendingConfirm = ref(null)
/**
 * 用户名框本身：表单一展开就把焦点送进去。
 *
 * 用函数 ref 而不是字符串 ref：整个二级都在一级的 `v-for` 里面，同名字符串 ref 会被 Vue
 * 收成数组（二级盒子 `subRoot` 同一个坑，见模板里那条注释），`.focus()` 遂报「不是函数」。
 */
const cloudField = ref(null)

/**
 * 这次云端等待是从哪颗按钮起的：只让被点的那颗转圈，其余照常灰着。
 * 判据是本组件自己记的动作名，不拿全局的 `cloudBusy` 去点亮一整排 ——
 * 那一排同时灰着的时候，用户看不出到底哪件事在跑。
 */
const cloudPending = ref('')

async function runCloud(action, fn) {
  if (cloudPending.value) return
  cloudPending.value = action
  try {
    await fn()
  } finally {
    cloudPending.value = ''
  }
}

function focusCloudField() {
  const el = Array.isArray(cloudField.value) ? cloudField.value[0] : cloudField.value
  el?.focus()
}

/** 「把上面的验证码填进 {link}的 Last name」—— 链接那半句在整句里，两边共用同一份劈法 */
const cloudStep1 = computed(() => splitLinkText('settings.cloud.codeStep1'))

// 码那一步的说明、第二步与按钮名都有两份（登录 / 上传），按当前用途挑 —— 用哪个词
// 由 `codeMode` 决定，菜单不自己判断「这次是在干什么」。
const cloudCodeIntro = computed(() =>
  t(cloudCodeMode.value === 'upload' ? 'settings.cloud.codeIntroUpload' : 'settings.cloud.codeIntro'),
)
const cloudCodeStep2 = computed(() =>
  t(cloudCodeMode.value === 'upload' ? 'settings.cloud.codeStep2Upload' : 'settings.cloud.codeStep2'),
)
const cloudVerifyLabel = computed(() =>
  t(cloudCodeMode.value === 'upload' ? 'settings.cloud.verifyUpload' : 'settings.cloud.verifyLogin'),
)

/**
 * 代填那颗的文案 / title：链路版与老版本各一套。判据只有 `fillCodeChained` 一份
 * （与设置面板同一段写法，见 EditorSettingsPanel 的同名 computed）。
 */
const cloudFillLabel = computed(() =>
  t(
    cloudFilling.value
      ? fillCodeChained.value
        ? 'settings.cloud.fillCodeChainBusy'
        : 'settings.cloud.fillCodeBusy'
      : fillCodeChained.value
        ? 'settings.cloud.fillCodeChain'
        : 'settings.cloud.fillCode',
  ),
)
const cloudFillTitle = computed(() =>
  t(fillCodeChained.value ? 'settings.cloud.fillCodeChainTitle' : 'settings.cloud.fillCodeTitle'),
)

/** 等点头那一下的说明与按钮名，同样按 `kind` 挑 */
const cloudConfirmDesc = computed(() => {
  const pending = cloudPendingConfirm.value
  if (!pending) return ''
  return pending.kind === 'unbind'
    ? t('settings.cloud.unbindConfirmDesc', { handle: pending.handle })
    : t('settings.cloud.applyConfirmDesc', { handle: pending.handle })
})
const cloudConfirmLabel = computed(() =>
  t(cloudPendingConfirm.value?.kind === 'unbind' ? 'settings.cloud.unbind' : 'settings.cloud.import'),
)

async function runCloudImport() {
  const handle = cloudHandle.value.trim()
  if (!handle) {
    cloudError.value = t('settings.cloud.errorHandle')
    return
  }
  cloudBusy.value = true
  const probe = await probeCloud(handle)
  cloudBusy.value = false
  if (!probe.ok) {
    cloudError.value = probe.error
    return
  }
  cloudPendingConfirm.value = { kind: 'import', handle, data: probe.data, updatedAt: probe.updatedAt }
}

/** 解绑先问一句：它会把绑定与设备令牌一起丢掉，误触一次就得重新验证才能再上传 */
function requestCloudUnbind() {
  cloudPendingConfirm.value = { kind: 'unbind', handle: cloudAccount.value.handle }
}

async function confirmPending() {
  const pending = cloudPendingConfirm.value
  if (!pending) return
  if (pending.kind === 'unbind') {
    unbindCloud()
    cloudPendingConfirm.value = null
    return
  }
  cloudBusy.value = true
  // 成功那一步会整页刷新，所以下面这句只在「云端那份一个白名单键都没有」时才走得到
  const applied = await adoptCloud(pending.data, pending.handle, pending.updatedAt)
  cloudBusy.value = false
  if (!applied) cloudError.value = t('settings.cloud.emptyProfile')
}

function optionsOf(index) {
  const row = rows.value[index]
  return row && row.kind === 'radio' ? row.options() : []
}

// 主题二级：深色一行、浅色一行（与设置面板色卡同一口径，来源都是 editorOptions 的 THEMES）
const themeGroups = [
  { scheme: 'dark', items: THEMES.filter((item) => item.scheme === 'dark') },
  { scheme: 'light', items: THEMES.filter((item) => item.scheme === 'light') },
]

/** 主题卡在 optionsOf 里的全局下标：键盘上下键的高亮仍按扁平顺序走 */
function themeOptionIndex(option) {
  if (openSubmenu.value === null) return -1
  return optionsOf(openSubmenu.value).findIndex((item) => item.id === option.id)
}

/** 从 from 往 delta 方向找下一个可选项，找不到就原地不动 */
function step(from, delta) {
  for (let i = from + delta; i >= 0 && i < rows.value.length; i += delta) {
    if (rows.value[i].kind !== 'divider') return i
  }
  return from
}

function focusRow(index) {
  if (index < 0) return
  activeIndex.value = index
  nextTick(() => itemRefs.value[index]?.focus())
}

function closeSubmenu() {
  openSubmenu.value = null
}

function openSubmenuAt(index) {
  // 窄屏（2026-12-10）：Sheet 里不弹二级 —— 主题改成行内芯片，其余可展开行压根不在四行里。
  // 这条闸门是为「万一还有哪条路调到这里」兜底：窄屏唯一的容器是全宽贴底面板，
  // 从行右缘长出去的二级在 390px 宽里必然溢出。
  if (narrow.value) return
  const row = rows.value[index]
  // 云端同步那一行展开的是表单，没有档位可算高亮
  if (row?.kind === 'cloud') {
    openSubmenu.value = index
    return
  }
  if (row?.kind !== 'radio') {
    closeSubmenu()
    return
  }
  const options = optionsOf(index)
  // 二级高亮落在当前值上：鼠标扫过来时高亮所在的那一行就是已经选中的那一档
  const at = row.current ? options.findIndex((option) => option.id === row.current()) : -1
  subActiveIndex.value = at >= 0 ? at : 0
  openSubmenu.value = index
}

/** 执行一级行（switch 翻面 / toggle 换档 / radio 展开二级 / action 打开面板） */
function trigger(index) {
  const row = rows.value[index]
  if (!row || row.kind === 'divider') return
  if (row.kind === 'toggle') {
    // 一键切换：点行空白处 = 翻到另一档；行尾那两颗段钮负责点名（点谁选谁，见模板）。
    // 与 radio 不同，这里不展开二级、菜单也不关 —— 改完常常还想顺手改别的。
    const other = row.options().find((option) => option.id !== row.current())
    if (other) row.select(other.id)
    return
  }
  if (row.kind === 'radio' || row.kind === 'cloud') {
    openSubmenuAt(index)
    return
  }
  if (row.kind === 'action') {
    row.run()
    emit('close')
    return
  }
  if (row.kind === 'switch') row.toggle()
  // stepper 那一行没有「整行点击」的语义：改字号只认 ± 那两颗（或方向键，见 onRootKeydown）
}

/**
 * 选了二级里的一档。
 *
 * 刻意**不关菜单**：调缩放、切语言这类动作常常要连着试几档，关掉反而碍事。
 * （会关菜单的只有「打开设置面板」与「直达某个分类」那两类 action，见 trigger。）
 */
function pickOption(row, option) {
  if (!option) return
  row.select(option.id)
  if (row.closes) {
    emit('close')
    return
  }
  closeSubmenu()
}

function onRootKeydown(event) {
  if (event.key === 'Escape' || event.key === 'Tab') {
    event.preventDefault()
    emit('close')
    return
  }

  // 二级表单里的输入框：方向键 / Home / End / 组字用的键都得还给它，别拿去漫游菜单
  // （Esc 与 Tab 上面已经处理掉了 —— 它们仍然是「放弃这一层」）
  if (event.target instanceof HTMLInputElement) return

  // 在二级里：↑↓ 换档、← 收回、Enter / → 选中
  const subIndex = openSubmenu.value
  if (subIndex !== null) {
    const options = optionsOf(subIndex)
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      subActiveIndex.value = (subActiveIndex.value + 1) % options.length
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      subActiveIndex.value = (subActiveIndex.value - 1 + options.length) % options.length
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      closeSubmenu()
      focusRow(subIndex)
    } else if (event.key === 'Enter' || event.key === 'ArrowRight') {
      event.preventDefault()
      pickOption(rows.value[subIndex], options[subActiveIndex.value])
    }
    return
  }

  if (event.key === 'ArrowDown') {
    event.preventDefault()
    focusRow(activeIndex.value < 0 ? FIRST_SELECTABLE.value : step(activeIndex.value, 1))
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    focusRow(step(activeIndex.value < 0 ? rows.value.length : activeIndex.value, -1))
  } else if (event.key === 'ArrowRight' || event.key === 'Enter') {
    event.preventDefault()
    trigger(activeIndex.value)
  } else if (event.key === 'ArrowLeft') {
    closeSubmenu()
  }
}

// ---------------------------------------------------------------------- 鼠标 / 触屏
// hover 当场展开二级；**收起一律走宽限**，分四档（2026-11-19 用户口径「鼠标一滑出二级就直接
// 消失，有些不方便」）：
//
// - `GRACE_ROW`：指针压到另一行（那一行没有二级），且那一行**不在去二级的路上**。以前这里是
//   **当场收**（`openSubmenuAt` 对不可展开的行直接 `closeSubmenu`），指针一路过就没了。
// - `GRACE_ROW_BLOCK`：压到的那一行**挡在去二级的路上** —— 它的纵向范围与二级重叠。二级比
//   一级高时（「主题」那两排色卡就压在「界面缩放 / 字体大小」上），从行中心斜着往二级里挪，
//   中途必然压过这一行；这一行既是「另一行」又是「必经之路」，只能按路算：给足 520ms
//   （慢慢挪的人斜穿也要三四百毫秒），停在上面不动才收。
// - `GRACE_AWAY`：指针离开两级（去别处干别的）。原来 220ms，手脚慢一点就超时；放宽到 420ms。
// - `GRACE_CORRIDOR`：指针还在「两级之间的通道」里 —— 从一级走向二级、或从二级走回一级时会
//   经过的那片空地。二级比一级高时尤其明显：「设置分类」那七档比所属那一行高出一大截，
//   斜着走过去必然先离开一级、再进入二级，中间那段既不属于一级也不属于二级，以前只能靠
//   220ms 硬闯。这一段不收起，只留 1.2s 兜底：真停在空地上不动，二级也不会永远挂着。
//
// 一进一级（任何位置，含内边距）/ 一进二级就撤掉待收的定时器 —— 回来了就该留着。
// 四档都只对鼠标生效；触屏那套「轻点展开、二级常驻」一行都没动，理由见下面两个函数。
const GRACE_ROW = 200
const GRACE_ROW_BLOCK = 520
const GRACE_AWAY = 420
const GRACE_CORRIDOR = 1200
/** 通道判断往外放宽一点：行按钮与一级盒子差着 1px 边框，手停在缝上时不该判成「已经离开」 */
const CORRIDOR_SLACK = 4

let closeTimer = 0

/** 撤掉待收的定时器（指针回来了、或者换了一个要展开的行） */
function cancelClose() {
  window.clearTimeout(closeTimer)
  closeTimer = 0
}

/** 排一次收起：同名定时器只留最后一个 */
function scheduleClose(delay) {
  cancelClose()
  closeTimer = window.setTimeout(() => {
    closeTimer = 0
    closeSubmenu()
  }, delay)
}

/**
 * 指针还在不在「两级之间的通道」里。
 *
 * 通道 = 四块拼起来（见下），刻意**不用两级的整体包络**：二级比一级宽时，包络会横向拉满，
 * 连一级右边那片与二级毫无关系的空地都算进来，指针往右一甩二级要赖够 1.2s 才收。
 *
 *   1. 一级本身、2. 二级本身；
 *   3. 两级之间那条**横带**（二级贴着长出来时只有几个像素宽 —— 一级盒子与行按钮差着 1px
 *      边框；窄屏上二级被夹回视口、压在一级身上时就整个落在里面）；
 *   4. 二级比一级**高**时，多出来的那一截在一级旁边撑出的**台阶**。这一块是重点：
 *      「设置分类」那七档比所属那一行高出一大截，从行中心斜着往最后一档走，落点是从
 *      一级的**下沿**出去的 —— 那一路上既不属于一级也不属于二级，就是一个大台阶。
 *      二级比一级矮时（「主题」那两排色卡）台阶不存在，往右一甩就按 GRACE_AWAY 收，
 *      正好。
 *
 * 判据都放宽 `CORRIDOR_SLACK`：手停在两道边的缝上时不该判成「已经离开」。
 * 二级还没量好（`subRoot` 为空）时退化成只看一级 —— 那一发通常由二级随后那发
 * `pointerenter` 兜住，只是多排了一次定时器又撤掉。
 */
function inSubmenuCorridor(event) {
  if (openSubmenu.value === null) return false
  const menu = root.value?.getBoundingClientRect()
  if (!menu) return false
  const x = event.clientX
  const y = event.clientY
  const hit = (rect) =>
    x >= rect.left - CORRIDOR_SLACK &&
    x <= rect.right + CORRIDOR_SLACK &&
    y >= rect.top - CORRIDOR_SLACK &&
    y <= rect.bottom + CORRIDOR_SLACK
  if (hit(menu)) return true

  const sub = subRoot.value?.getBoundingClientRect() ?? null
  if (!sub) return false
  if (hit(sub)) return true

  // 3. 横带：两级相对的那两条边之间，纵向盖住两者
  const gapLeft = Math.min(menu.right, sub.right)
  const gapRight = Math.max(menu.left, sub.left)
  if (gapLeft < gapRight && hit({
    left: gapLeft,
    right: gapRight,
    top: Math.min(menu.top, sub.top),
    bottom: Math.max(menu.bottom, sub.bottom),
  })) return true

  // 4. 台阶：二级探出一级上/下沿的那一截。横向取两级合起来的宽度 —— 指针是从一级的
  // 任意一列往下走、再拐进二级的，窄了就会在半路上判成「已经离开」
  const step = sub.bottom > menu.bottom
    ? { left: Math.min(menu.left, sub.left), right: Math.max(menu.right, sub.right), top: menu.bottom, bottom: sub.bottom }
    : sub.top < menu.top
      ? { left: Math.min(menu.left, sub.left), right: Math.max(menu.right, sub.right), top: sub.top, bottom: menu.top }
      : null
  return step ? hit(step) : false
}

/**
 * 指针移进一级行：鼠标才当场展开二级；不可展开的行给一段宽限再收。
 *
 * 【触屏为什么不能走这条】触屏没有「悬停」，`pointerenter` 是在 **touchstart 那一刻**来的，
 * 于是二级立刻插进 DOM；而同一根手指抬起后浏览器补的那发 `click`，是按**那一刻**落点
 * 重新做命中测试的 —— 它会落到刚长出来的二级上。窄屏首当其冲：二级按「两侧都塞不下就夹回
 * 视口」被压在所属那一行上（见 placeSubmenu），第一格「深色」正好在指头下面，于是「点主题」
 * 变成「直接切深色」（2026-11-01 用户报障）。
 * 触屏的展开改由 click 走 `trigger` → `openSubmenuAt`：DOM 在那发 click **之后**才变，
 * 自己长出来的二级就不可能把自己这一下接走。`activeIndex` 仍在这里记 —— 按下即高亮。
 */
function onRowPointerEnter(event, index) {
  cancelClose()
  // 触屏的 pointerenter 是 touchstart 带出来的：不记高亮，免得松手后 .is-active 残留
  if (event?.pointerType && event.pointerType !== 'mouse') return
  activeIndex.value = index
  const row = rows.value[index]
  if (row?.kind === 'radio' || row?.kind === 'cloud') {
    openSubmenuAt(index)
    return
  }
  // 不可展开的行：以前是当场收，斜穿去二级时会被这一下打断（见上面两档 GRACE_ROW 那段）
  if (openSubmenu.value !== null) {
    scheduleClose(blocksSubmenu(event) ? GRACE_ROW_BLOCK : GRACE_ROW)
  }
}

/**
 * 指针压到的这一行，是不是挡在「去二级的路上」—— 它的纵向范围与二级重叠。
 *
 * 二级的横向就在一级旁边，所以纵向一旦重叠，从这一行往右挪就是二级；二级比一级高时
 * （「主题」压在「界面缩放 / 字体大小」上、同步表单压在「安装为应用」上），斜着往二级
 * 里走必然先压过这样的行。拿事件里那一行自己的盒子比，不比 `activeIndex` —— 条件行会让
 * 屏幕上的第几行与 `rows` 下标对不上（同 `placeSubmenu` 里 rowElement 那条注释）。
 */
function blocksSubmenu(event) {
  const row = event?.currentTarget instanceof Element ? event.currentTarget : rowElement()
  const sub = subRoot.value?.getBoundingClientRect()
  if (!row || !sub) return false
  const rect = row.getBoundingClientRect()
  return rect.bottom > sub.top && rect.top < sub.bottom
}

/**
 * 指针进了二级：撤掉待收的定时器，并把一级高亮收回**所属那一行**。
 *
 * 二级比一级高时，从所属行斜着往二级里挪会先压过中间那几行（见 GRACE_ROW_BLOCK），
 * `activeIndex` 于是停在半路那一行上。进了二级就没有「指针底下的一级行」了，
 * 高亮该回到这个二级的主人身上 —— 否则一级会亮着一行与当前操作无关的项。
 */
function onSubmenuPointerEnter(event, index) {
  cancelClose()
  if (event?.pointerType && event.pointerType !== 'mouse') return
  activeIndex.value = index
}

/** 二级里的主题芯片 / 普通选项：触屏残留的高亮同样要挡掉（见 onRowPointerEnter） */
function onThemeOptionPointerEnter(event, index) {
  if (event?.pointerType && event.pointerType !== 'mouse') return
  subActiveIndex.value = index
}

function onOptionPointerEnter(event, index) {
  if (event?.pointerType && event.pointerType !== 'mouse') return
  subActiveIndex.value = index
}

/**
 * 移出整块后收二级 —— **只收鼠标那一套**，而且要过宽限。
 *
 * 触屏没有「悬停」：手指抬起时那个 pointer 直接不存在了，浏览器会照规矩补一发
 * `pointerleave`（`pointerType === 'touch'`）。照鼠标那样排定时器，二级会在用户手指还没
 * 落下去之前自己收掉 —— 实测（430×800、hasTouch）轻点「设置分类」后 160ms 二级还在（8 项）、
 * 450ms 已经归零，二级**根本点不到**；手速极快（80ms 内）才选得中。
 * 所以触屏改成「轻点展开、二级常驻」：轻点别的行换二级，收起交给「点菜单外」那一路。
 *
 * 二级 Teleport 到了 body，两个盒子之间不再有包含关系 —— 指针跨过去时一级会先收到一发
 * `pointerleave`，这一发要能分辨「是往二级走」还是「真走了」，所以先问 `inSubmenuCorridor`。
 */
function onRootPointerLeave(event) {
  if (event?.pointerType && event.pointerType !== 'mouse') return
  scheduleClose(inSubmenuCorridor(event) ? GRACE_CORRIDOR : GRACE_AWAY)
}

// 打开即接过焦点 —— 但要接给**菜单盒子本身**（`tabindex="-1"`），不是第一行。
//
// 以前是 `focusRow(FIRST_SELECTABLE)`，两个动作绑在一起：先 `activeIndex = 第一行`（点亮
// `is-active`），再把焦点送过去。于是「打开即有高光」—— 2026-11-18 触屏报过一次，当时只挡住了
// 触屏（`isTouchPointer()`）；鼠标点开的路一条没挡，2026-11-19 用户再报「打开设置菜单，
// 第一个元素有高光」，就是这条。**高亮应当由用户动作产生**（悬停 / 方向键），不该是打开的副作用。
//
// 焦点放容器上照样满足「Esc / 方向键落在菜单里」：↑↓ 在 activeIndex 为 -1 时各有兜底起点
// （见 onRootKeydown，FIRST_SELECTABLE / 表尾），按一下才亮起第一行 / 最后一行。
// `preventScroll` 是因为盒子刚定位好，聚焦不该再让它自己滚一下。
// **触屏仍不送**：没有方向键要走，而脚本聚焦在 Chrome 里会被判成键盘意图
// （见 ComponentsMenu 里 2026-10-31 那次同类记录），徒增误判。
watch(ready, (shown) => {
  if (!shown || isTouchPointer()) return
  nextTick(() => root.value?.focus({ preventScroll: true }))
})

/**
 * 二级的定位：Teleport 到 body、`position: fixed`，按所属那一行的实测盒子摆。
 *
 * 以前它 `position: absolute` 挂在行上，于是躲不开两件事：一级在矮视口里被压了
 * `max-height`、变成滚动容器时，二级会被裁进容器里；而一级的视口收敛又管不到它，
 * 得再自己算一次上抬 / 左右挪，两套坐标的来源还不一样。现在它自己拿一条 fixed 坐标：
 *
 * - 横向：**往哪边长只看一级站在屏幕哪一半** —— 一级在左半屏就往右长、在右半屏就往左长。
 *   刻意不问「哪边塞得下」：窄屏上一级 202 + 二级 278 本来就超过一屏，右侧永远不够，
 *   按「塞得下」判就会把二级翻到左边、整段压在所属那一行上，两级叠成一坨
 *   （2026-11-14 触屏用户报）。按半屏判则始终是「一级在左、二级在右」这种错开的读法；
 *   真放不下时夹回视口，允许压住一级的一角 —— **不必强求不重叠**（同日用户口径），
 *   为躲重叠去收窄二级反而把它的胶囊挤成一列、长出一大截，得不偿失。
 * - 纵向：顶端与所属行对齐后往上让一截容器内边距，底部放不下就整体上抬，
 *   比可视范围还高时压 `max-height` 自己滚。
 *
 * 「可视范围」取 `appViewportBox()`（与应用层 `.app.is-keyboard` 同一份几何）：
 * 键盘顶起来时上沿是 `--vv-top`，只认底边会把二级抬到应用上方那块空白里去。
 *
 * 返回量到的几何给收敛循环比对；没得量（行没挂出来）时返回 null。
 */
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

/**
 * 二级的缩放系数从它自己的 `--menu-scale` 读。
 *
 * 2026-11-18 起这个令牌定义在 `base.css` 的 `:root`（四个菜单共用一份），
 * Teleport 出去也照样继承得到；这里仍按「读元素上的计算值」取，别在脚本里再写一个 0.92。
 */
function menuScaleOf(el) {
  const scale = Number.parseFloat(getComputedStyle(el).getPropertyValue('--menu-scale'))
  return Number.isFinite(scale) && scale > 0 ? scale : 1
}

/** 当前展开的那一行：从行按钮往上找 `.settings-menu__row`（比按选择器数第几个可靠） */
function rowElement() {
  const index = openSubmenu.value
  if (index === null) return null
  return itemRefs.value[index]?.closest?.('.settings-menu__row') ?? null
}

/**
 * 分帧收敛：一级菜单弹开后的头一百来毫秒还在 0.95 → 1 的缩放入场动画里，行位置每帧都在变，
 * 量一次就定死会偏。量到连续两帧不动就收工，最多 12 帧。
 */
async function settleSubmenu() {
  let prev = null
  for (let pass = 0; pass < 12; pass += 1) {
    const now = await placeSubmenu()
    if (!now) return
    if (prev && sameSpot(prev, now)) return
    prev = now
    await new Promise((resolve) => requestAnimationFrame(resolve))
  }
}

/** 两帧量到的位置 / 尺寸是不是同一个（半个像素内算同一个） */
function sameSpot(a, b) {
  return ['left', 'top', 'width', 'height'].every((key) => Math.abs(a[key] - b[key]) <= 0.5)
}

/**
 * 一级滚动了：二级是 fixed 的，不会跟着行走，得按行的新位置重算一次。
 * 用 rAF 收一下 —— 惯性滚动时会连着来几十发。
 */
let scrollRaf = 0
function onMenuScroll() {
  if (openSubmenu.value === null || scrollRaf) return
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0
    placeSubmenu()
  })
}

watch(openSubmenu, async (index) => {
  subPos.value = null
  subObserver?.disconnect()
  subObserver = null
  if (index === null) return
  await nextTick()
  // 云端同步那一行：表单一展开就把焦点送进用户名框。框空着时把本机认得的那一位填进去
  // （先认已绑定的账号、再认「本机在跟谁」），导入过一次之后就不必把用户名重打一遍。
  if (rows.value[index]?.kind === 'cloud') {
    // 老账号的存档可能还是随手填的大小写：这里要显示账号名，顺手核对一次（一个会话只问一次）
    void syncAccountHandleCase()
    if (!cloudHandle.value.trim()) {
      cloudHandle.value = cloudAccount.value.handle || readActiveProfile().handle
    }
    nextTick(focusCloudField)
  }
  await settleSubmenu()
  watchSubmenuSize()
})

/**
 * 二级的宽度不是写死的，是**内容算出来的**（用户名框的固有宽度、按钮文字、账号名长短），
 * 而字体会在打开之后的一百来毫秒里陆续换上去 —— 逐帧实测：414×896 下它从 227.23 慢慢长到
 * 239.19（约 120ms / 7 帧）。于是首次定位量到的是「还没长开」的那一份，右缘就出屏一截；
 * 换语言、切到验证码 / 确认相、账号名变长变短也都属于同一类变化。
 *
 * 所以盯着它自己的尺寸：一长一缩就重算一次定位（定位改的是 left / top，不改它的
 * border-box，因此不会自己触发自己）。每次展开重新挂。
 */
function watchSubmenuSize() {
  if (typeof ResizeObserver === 'undefined') return
  const el = subRoot.value
  if (!el) return
  subObserver = new ResizeObserver(() => settleSubmenu())
  subObserver.observe(el)
}

/**
 * 视口变了就重新定位一次：手机上点进用户名框会顶起软键盘，视口矮一截 ——
 * 一级菜单由 usePopoverLayer 重新匣进视口，二级得按行的新位置 / 新可视范围跟上。
 *
 * 两个触发源都要挂：
 * - `window.resize`：桌面拖窗 / 旋转；
 * - `onViewportChange`：useMobileKeyboard 实测出来的 `--vvh` / `--vv-top` 变化 ——
 *   **收键盘那一下有的引擎一个 resize 都不派发**（安卓 Firefox），而那时视口恰恰变高了，
 *   二级要是不重算，就会留在「按键盘弹着时那点高度算出来的」位置上，整块飘在所属那一行
 *   上方几百像素处（2026-11-07 用户报「关掉键盘后显示错位」，截图里那个表单就是飘着的）。
 */
function onViewportResize() {
  if (openSubmenu.value !== null) settleSubmenu()
}
window.addEventListener('resize', onViewportResize)
const offViewport = onViewportChange(onViewportResize)

/**
 * 一级菜单自己也动了（换边重锚、视口收敛改位置）时，二级要重新定位。
 *
 * 二级是 fixed 的，按所属那一行的实测盒子摆 —— 一级挪一格，行也跟着挪，上一轮算出来的
 * 绝对坐标就不再成立。触发源的先后不保证（重锚在父组件、收敛在 usePopoverLayer），
 * 所以不指望通知的顺序，改成盯 position 本身。
 */
watch(position, () => {
  if (openSubmenu.value !== null) settleSubmenu()
})

onBeforeUnmount(() => {
  window.clearTimeout(closeTimer)
  window.cancelAnimationFrame(scrollRaf)
  scrollRaf = 0
  window.removeEventListener('resize', onViewportResize)
  offViewport()
  subObserver?.disconnect()
})

/** 键位显示：数据一律来自绑定表，不写死字符串（面板里改绑这里跟着变） */
function comboOf(actionId) {
  const combo = actionId ? bindings.value[actionId] : ''
  return combo ? formatCombo(combo) : ''
}

function optionLabel(option) {
  return option.labelKey ? t(option.labelKey) : option.label
}

/** 一键切换行的「当前档」：按 current() 在档位表里反查，找不到（值异常）退回第一档 */
function currentOption(row) {
  return row.options().find((option) => option.id === row.current()) ?? row.options()[0]
}

/**
 * 窄屏圆形色片的填充色（Step 2.10：整颗色片 = 那套主题的**真实底色**）。
 *
 * 取 `swatch` 的**第一格**而不是第三格：swatch[0] 抄的就是 base.css 里该主题的
 * `--bg-editor`（编辑区底色，十套主题的最大面积色），换一套底色换一颗「实样」；
 * 2.6 那版取强调色（swatch[2]）是因为 8px 色点太小，只有中间调才立得住 ——
 * 20px 的圆片不存在这个问题，反而应该让「纯黑 / 纯白 / 米色」这些底色本色出场。
 * （`dark` 与 `oled` 的底色一个是 #111113 一个是 #000000，色片上分得开。）
 *
 * 唯一的特例是 `contrast`（高对比）：它的底色与正文色就是 #000 / #fff 这对极值，
 * 一颗纯黑圆片表达不出「黑白两截」的性格 —— 按用户口径画成 135° 对半斜切，
 * 两个色都取该主题 swatch 里自己的真实值（底色 / 正文色），不新造颜色。
 */
function themeDisc(option) {
  const bg = option.swatch?.[0]
  if (!bg) return 'transparent'
  if (option.id === 'contrast') {
    const ink = option.swatch?.[3] ?? bg
    return `linear-gradient(135deg, ${bg} 50%, ${ink} 50%)`
  }
  return bg
}

/** 步进卡片的 ± 还能不能往这个方向挪一格（行里没写 `canStep` 就是恒能，见 settingsMenu.js） */
function canStep(row, delta) {
  return row.canStep ? row.canStep(delta) : true
}

/** 抬头那颗「全部设置 ›」：与表里那颗 action 行同一条出口（先切页签，再收掉 Sheet） */
function openAllSettings() {
  openSettingsTab()
  emit('close')
}

/**
 * 窄屏合一浮层**第一排工具条**（2026-12-12 结构 1：三段紧凑块）。
 *
 * 窄屏图标栏改胶囊后，独立的「组件」按钮整颗隐藏 —— 组件入口并进这颗「···」的
 * 快捷设置 Sheet，浮层第一排就是 3 等分工具条（2 枚组件 + 1 枚「设置」）。数据
 * **复用 ComponentsMenu 的同一张目录表**（`services/activityBarPins.js` 的
 * COMPONENT_GROUPS，唯一出处）：图标名 / 文案键 / available() 三样一旦分叉，
 * 同一个组件会在两处长得不一样，所以不另抄一份。
 * 过滤规则与 ComponentsMenu 相同：只在「装着」时出现（available()）。
 * 点一下执行对应动作（openCodeforcesTab / openCountdown）并收掉浮层 —— 与
 * ComponentsMenu 的 choose() 同一件事。
 */
const narrowCompItems = computed(() =>
  COMPONENT_GROUPS.flatMap((group) => group.items)
    .filter((item) => item.available())
    .map((item) => ({ ...item, label: t(item.labelKey) })),
)

function runNarrowComp(item) {
  item.run()
  emit('close')
}
</script>

<template>
  <Teleport to="body">
    <!-- 遮罩：与右键菜单同一张（MenuScrim.vue），铺满视口、只负责「别让底下任何东西
         被点到 / 被滚到」。它没有自己的关闭逻辑 —— 点它就等于点菜单外面，由 usePopoverLayer
         的 pointerdown 捕获收掉（触屏先登记吞点）。层级 124：菜单本体 125、二级 126 在它
         上面，内部点击照常；压过通知中心 / 页签组卡片等应用层浮层，理由见文件头【遮罩】。
         窄屏（Step 2.7）：Sheet 盖了半屏，遮罩跟着压暗一档（`dimmed`，浓度复用文件抽屉的
         --drawer-scrim），图标栏那一整条照旧露在外面、保持可点。 -->
    <MenuScrim :z="124" :dimmed="narrow" :fold-side="foldTop ? 'top' : 'bottom'" />
    <div
      ref="root"
      class="settings-menu"
      :class="{
        'settings-menu--ready': ready,
        'settings-menu--flip': flipped,
        'settings-menu--start': placement === 'above-start',
        'settings-menu--scroll': menuScrollable,
        'is-narrow-sheet': narrow,
        'is-fold-top': narrow && foldTop,
      }"
      :style="narrow ? undefined : position"
      role="menu"
      :aria-label="t('app.settings')"
      tabindex="-1"
      @keydown="onRootKeydown"
      @pointerenter="cancelClose"
      @pointerleave="onRootPointerLeave"
      @scroll.passive="onMenuScroll"
    >
      <!-- ================= 窄屏：合一浮层（组件 + 快捷设置，结构 1：三段紧凑块） =================
           这一支与下面桌面那张表**互斥**。三段自上而下、全程零分割线：
           ① 3 等分扁平工具条：Codeforces / 倒计时 / 设置 →
           ② 「主题 · 当前主题名」合排 + 10 列全宽色板 →
           ③ 2 列单行紧凑步进条：缩放 / 字号。
           外壳 14px 内衬，三段的左右边界都压在同一个基准上。桌面那张表一个字都不动。 -->
      <template v-if="narrow">
        <!-- ① 3 等分工具条：前两枚来自 ComponentsMenu 同一张目录表（narrowCompItems），
             第 3 枚是「设置」——齿轮 14px + 文案，点它直接开设置页签并收掉浮层。 -->
        <div
          v-if="narrowCompItems.length"
          class="settings-sheet__comps"
          role="group"
          :aria-label="t('components.menu.title')"
        >
          <button
            v-for="item in narrowCompItems"
            :key="item.id"
            type="button"
            class="settings-sheet__comp"
            :aria-label="item.label"
            @click="runNarrowComp(item)"
          >
            <span class="settings-sheet__comp-icon" aria-hidden="true">
              <AppIcon :name="item.icon" :size="14" />
            </span>
            <span class="settings-sheet__comp-label">{{ item.label }}</span>
          </button>
          <button
            type="button"
            class="settings-sheet__comp"
            :aria-label="t('app.settings')"
            @click="openAllSettings"
          >
            <span class="settings-sheet__comp-icon" aria-hidden="true">
              <AppIcon name="gear" :size="14" />
            </span>
            <span class="settings-sheet__comp-label">{{ t('app.settings') }}</span>
          </button>
        </div>

        <!-- ② 主题：左对齐合排「主题 · 当前主题名」（22px 高 + 6px 下距），接 10 列色板 -->
        <div v-if="themeRow" class="settings-sheet__head" data-row="theme">
          <span class="settings-sheet__label">{{ t(themeRow.labelKey) }}</span>
          <span class="settings-sheet__dot" aria-hidden="true">·</span>
          <span class="settings-sheet__current">{{ currentThemeLabel }}</span>
        </div>

        <!-- 主题：10 列等宽铺满，每列 28px 高透明触控钮 + 20px 扁平色片（填各主题真实
             编辑区底色，见 themeDisc）。首枚左沿 / 末枚右沿正好压住 14px 内衬线，
             不横滑、无右侧留白；< 320px 由 minmax(0,1fr) 自然压缩。 -->
        <div
          v-if="themeRow"
          class="settings-sheet__swatches"
          role="group"
          :aria-label="t(themeRow.labelKey)"
        >
          <button
            v-for="option in themeRow.options()"
            :key="option.id"
            type="button"
            class="settings-sheet__chip"
            :class="{ 'is-on': themeRow.current && option.id === themeRow.current() }"
            role="menuitemradio"
            :aria-checked="themeRow.current ? option.id === themeRow.current() : undefined"
            :aria-label="optionLabel(option)"
            :data-theme-id="option.id"
            @click="themeRow.select(option.id)"
          >
            <span
              class="settings-sheet__disc"
              :style="{ background: themeDisc(option) }"
              aria-hidden="true"
            ></span>
          </button>
        </div>

        <!-- ③ 2 列单行紧凑步进条：缩放 / 字号各一枚扁平浅灰块，块内直接摆内联步进组
             （不再嵌套第二层灰胶囊）。左标签短文案，aria-label 保留完整名称。 -->
        <div class="settings-sheet__rows">
          <div
            v-for="row in stepRows"
            :key="row.id"
            class="settings-sheet__row"
            :data-row="row.id"
          >
            <span class="settings-sheet__row-label" :aria-label="t(row.labelKey)">
              {{ row.id === 'uiScale' ? t('settings.menu.sheetScale') : t(row.labelKey) }}
            </span>
            <div class="settings-sheet__stepper">
              <button
                type="button"
                class="settings-sheet__step"
                :aria-label="t('settings.menu.decrease')"
                :disabled="!canStep(row, -1)"
                @click="row.step(-1)"
              >
                <AppIcon name="hr" :size="11" :stroke-width="1.6" />
              </button>
              <span class="settings-sheet__value">{{ row.value() }}</span>
              <button
                type="button"
                class="settings-sheet__step"
                :aria-label="t('settings.menu.increase')"
                :disabled="!canStep(row, 1)"
                @click="row.step(1)"
              >
                <AppIcon name="plus" :size="11" :stroke-width="1.6" />
              </button>
            </div>
          </div>
        </div>
      </template>

      <!-- ================= 桌面：一级行 + 二级子菜单（100% 保持原样） ================= -->
      <template v-else v-for="(row, index) in rows" :key="row.id ?? index">
        <div v-if="row.kind === 'divider'" class="settings-menu__divider" role="separator"></div>

        <!-- 一级行：可点的是里面那颗 <button>；二级在下面 Teleport 到 body 单独定位，
             这里只留一个 pointerenter 用来换展开项 -->
        <div
          v-else
          class="settings-menu__row"
          :data-row="row.id"
          @pointerenter="onRowPointerEnter($event, index)"
        >
          <!-- 高亮只认 activeIndex（悬停 / 方向键），不把 openSubmenu 算进来：换行悬停时
               二级还要按宽限（GRACE_ROW 那组）多留几百毫秒，那一行若凭 openSubmenu 继续亮着，
               观感就是「旧行暂留、两行同时高亮」（2026-12-06 报）。指针进了二级由
               onSubmenuPointerEnter 把高亮交回所属行。 -->
          <button
            :ref="(el) => (itemRefs[index] = el)"
            type="button"
            class="settings-menu__item"
            :class="{ 'is-active': activeIndex === index }"
            :tabindex="activeIndex === index ? 0 : -1"
            :aria-haspopup="row.kind === 'radio' || row.kind === 'cloud' ? 'true' : undefined"
            :aria-expanded="
              row.kind === 'radio' || row.kind === 'cloud' ? openSubmenu === index : undefined
            "
            :role="row.kind === 'switch' ? 'menuitemcheckbox' : 'menuitem'"
            :aria-checked="row.kind === 'switch' ? row.checked() : undefined"
            @click="trigger(index)"
            @focus="activeIndex = index"
          >
            <span class="settings-menu__label">{{ t(row.labelKey) }}</span>

            <span class="settings-menu__tail">
              <!-- 快捷键提示：窄屏不画（`⌘,` 在手机上既按不出、也不该占宽度）。
                   用 v-show 而不是改 v-if 的条件：下面那条 v-else-if 链靠 `row.actionId` 选图标，
                   把条件挪走会让动作行错误地长出一枚子菜单箭头。 -->
              <span
                v-if="row.actionId"
                v-show="layoutMode !== 'mobile'"
                class="settings-menu__shortcut"
              >{{ comboOf(row.actionId) }}</span>

              <!-- 箭头转 90°：子菜单往右展开，三角就得指向右（它是「往哪边长出来」的指示器） -->
              <AppIcon
                v-else-if="row.kind === 'radio' || row.kind === 'cloud'"
                name="chevron"
                :size="12"
                class="settings-menu__chevron"
              />

              <!-- 两档一键切换（侧边栏位置）：行尾一颗钮，显示当前档
                   （形如「左侧」），点一下翻到另一档。与步进器同款：内嵌在行按钮里，
                   事件自己 .stop —— 点这颗钮翻面；点行空白处走外层的 trigger，同样是翻面。 -->
              <button
                v-else-if="row.kind === 'toggle'"
                type="button"
                class="settings-menu__seg"
                :aria-label="optionLabel(currentOption(row))"
                @pointerdown.stop
                @click.stop="trigger(index)"
              >
                {{ optionLabel(currentOption(row)) }}
              </button>

              <template v-else-if="row.kind === 'stepper'">
                <button
                  type="button"
                  class="settings-menu__step"
                  :aria-label="t('settings.menu.decrease')"
                  @pointerdown.stop
                  @click.stop="row.step(-1)"
                >
                  <span aria-hidden="true">−</span>
                </button>
                <span class="settings-menu__value">{{ row.value() }}</span>
                <button
                  type="button"
                  class="settings-menu__step"
                  :aria-label="t('settings.menu.increase')"
                  @pointerdown.stop
                  @click.stop="row.step(1)"
                >
                  <span aria-hidden="true">+</span>
                </button>
              </template>

              <span
                v-else-if="row.kind === 'switch'"
                class="settings-menu__switch"
                :class="{ 'is-on': row.checked() }"
                aria-hidden="true"
              >
                <span class="settings-menu__thumb"></span>
              </span>
            </span>
          </button>

          <!-- 二级单独 Teleport 到 body、fixed 定位（见 placeSubmenu）：这样一级在矮视口里
               压高度、出现滚动条时也不会把它裁掉，两级各自夹进可视范围。
               注意 ref 用函数写法：这段还在 `v-for` 里，字符串 ref 会被 Vue 收成数组。 -->
          <Teleport v-if="row.kind === 'radio' && openSubmenu === index" to="body">
            <div
              :ref="(el) => bindSubRoot(el, index)"
              class="settings-menu__sub"
              :class="{ 'settings-menu__sub--ready': subPos }"
              :style="subPos"
              role="menu"
              :aria-label="t(row.labelKey)"
              @keydown="onRootKeydown"
              @pointerenter="onSubmenuPointerEnter($event, index)"
              @pointerleave="onRootPointerLeave"
            >
              <!-- 主题：10 档横排成两行（深色一行、浅色一行）。竖排列表在这里会长到
                   比屏幕还高，也不利于一次扫完；键盘仍按扁平顺序上下走（见 themeOptionIndex） -->
              <div v-if="row.id === 'theme'" class="settings-menu__theme-rows">
                <div v-for="group in themeGroups" :key="group.scheme" class="settings-menu__theme-row">
                  <button
                    v-for="option in group.items"
                    :key="option.id"
                    type="button"
                    class="settings-menu__theme-chip"
                    :class="{
                      'is-active': subActiveIndex === themeOptionIndex(option),
                      'is-on': row.current && option.id === row.current(),
                    }"
                    role="menuitemradio"
                    :aria-checked="row.current ? option.id === row.current() : undefined"
                    tabindex="-1"
                    @click.stop="pickOption(row, option)"
                    @pointerenter="onThemeOptionPointerEnter($event, themeOptionIndex(option))"
                  >
                    {{ optionLabel(option) }}
                  </button>
                </div>
              </div>

              <template v-else>
                <button
                  v-for="(option, optionIndex) in row.options()"
                  :key="option.id"
                  type="button"
                  class="settings-menu__item settings-menu__item--sub"
                  :class="{
                    'is-active': subActiveIndex === optionIndex,
                    'settings-menu__item--with-icon': option.icon,
                  }"
                  :role="row.current ? 'menuitemradio' : 'menuitem'"
                  :aria-checked="row.current ? option.id === row.current() : undefined"
                  tabindex="-1"
                  @click.stop="pickOption(row, option)"
                  @pointerenter="onOptionPointerEnter($event, optionIndex)"
                >
                  <!-- 打勾位常驻（哪怕这一档没选中也占位），选中的标记出现时文字不横向弹跳。
                       设置分类那几档带图标：图标就占这一格 —— 它本来对分类永远空着，
                       两者不会同时出现，文字左缘也不动 -->
                  <span v-if="option.icon" class="settings-menu__icon" aria-hidden="true">
                    <AppIcon :name="option.icon" :size="12" />
                  </span>
                  <span v-else class="settings-menu__check" aria-hidden="true">
                    <AppIcon v-if="row.current && option.id === row.current()" name="check" :size="12" />
                  </span>
                  <span class="settings-menu__label">{{ optionLabel(option) }}</span>
                </button>
              </template>
            </div>
          </Teleport>

          <!-- 云端同步的二级：一个小表单，三相互斥（填用户名 / 看验证码 / 问一句确认）。
               整块竖排、比档位列表宽一号；点里面任何一处都不该牵动一级那一行的行为。
               与档位列表一样 Teleport 到 body、单独定位（见 placeSubmenu）。 -->
          <Teleport v-else-if="row.kind === 'cloud' && openSubmenu === index" to="body">
            <div
              :ref="(el) => bindSubRoot(el, index)"
              class="settings-menu__sub settings-menu__sub--form"
              :class="{ 'settings-menu__sub--ready': subPos }"
              :style="subPos"
              role="group"
              :aria-label="t(row.labelKey)"
              @keydown="onRootKeydown"
              @pointerenter="onSubmenuPointerEnter($event, index)"
              @pointerleave="onRootPointerLeave"
              @click.stop
            >
              <template v-if="cloudPhase === 'input'">
                <!-- 已绑定：先报一句「这台设备在跟谁」（用户名 + 已绑定标记），再是这位自己的事
                     （上传 / 下载 / 解绑）；分隔线以下是 handle + 导入 —— 导入是「取一份配置」，
                     与绑不绑无关，绑着的时候照样能取别人的。
                     未绑定时上面这一块整个不出现，就只剩下面那一行、外加一颗「登录」。 -->
                <template v-if="cloudBound">
                  <div class="settings-menu__account">
                    <AppIcon name="cloud" :size="12" />
                    <span class="settings-menu__account-name">{{ cloudAccount.handle }}</span>
                    <span class="settings-menu__account-tag">{{ t('settings.cloud.boundTag') }}</span>
                  </div>
                  <div class="settings-menu__actions">
                    <button
                      type="button"
                      class="settings-menu__action settings-menu__action--primary"
                      :disabled="cloudBusy"
                      @click="runCloud('upload', uploadCloud)"
                    >
                      <LoadingSpinner v-if="cloudPending === 'upload'" :size="11" />
                      <span>{{ t('settings.cloud.upload') }}</span>
                    </button>
                    <button
                      type="button"
                      class="settings-menu__action"
                      :disabled="cloudBusy"
                      @click="runCloud('download', downloadCloud)"
                    >
                      <LoadingSpinner v-if="cloudPending === 'download'" :size="11" />
                      <span>{{ t('settings.cloud.download') }}</span>
                    </button>
                    <button
                      type="button"
                      class="settings-menu__action settings-menu__action--danger"
                      :disabled="cloudBusy"
                      @click="requestCloudUnbind"
                    >
                      {{ t('settings.cloud.unbind') }}
                    </button>
                  </div>
                  <div class="settings-menu__divider" role="separator"></div>
                </template>

                <!-- handle 框与导入 / 登录挤在同一行：它是同一件事的两半（填谁 → 取谁的），
                     摆成两行会被读成两个步骤。窄的时候先挤框（框 flex:1 + min-width:0），
                     按钮不缩、标签不折行。 -->
                <div class="settings-menu__row">
                  <input
                    :ref="(el) => (cloudField = el)"
                    v-model.trim="cloudHandle"
                    class="settings-menu__input"
                    type="text"
                    spellcheck="false"
                    autocomplete="off"
                    autocapitalize="off"
                    :aria-label="t('settings.cloud.handle.label')"
                    :placeholder="t('settings.menu.cloudHandlePlaceholder')"
                    @keydown.enter.prevent="
                      cloudBound
                        ? runCloud('import', runCloudImport)
                        : runCloud('login', loginCloud)
                    "
                  />
                  <button
                    type="button"
                    class="settings-menu__action"
                    :class="{ 'settings-menu__action--primary': cloudBound }"
                    :disabled="cloudBusy"
                    @click="runCloud('import', runCloudImport)"
                  >
                    <LoadingSpinner v-if="cloudPending === 'import'" :size="11" />
                    <span>{{ t('settings.cloud.import') }}</span>
                  </button>
                  <button
                    v-if="!cloudBound"
                    type="button"
                    class="settings-menu__action settings-menu__action--primary"
                    :disabled="cloudBusy"
                    @click="runCloud('login', loginCloud)"
                  >
                    <LoadingSpinner v-if="cloudPending === 'login'" :size="11" />
                    <span>{{ t('settings.cloud.login') }}</span>
                  </button>
                </div>
              </template>

              <template v-else-if="cloudPhase === 'code'">
                <div class="settings-menu__code">
                  <span class="settings-menu__code-label">{{ t('settings.cloud.codeLabel') }}</span>
                  <span class="settings-menu__code-row">
                    <!-- user-select: all：点一下就整段选中，省得手动拖 -->
                    <code class="settings-menu__code-value">{{ cloudCode }}</code>
                    <button
                      type="button"
                      class="settings-menu__copy"
                      :class="{ 'is-copied': codeCopied }"
                      :title="t('settings.cloud.copyCodeTitle')"
                      @click="copyCloudCode"
                    >
                      <AppIcon :name="codeCopied ? 'check' : 'copy'" :size="12" />
                      <span>{{
                        t(codeCopied ? 'settings.cloud.copied' : 'settings.cloud.copyCode')
                      }}</span>
                    </button>
                  </span>
                  <!-- 倒计时：见面板侧同一行，判据与文案都由 cloudSession 的 codeCountdown 给 -->
                  <span
                    class="settings-menu__code-timer"
                    :class="{ 'is-expired': cloudCodeCountdown.expired }"
                  >
                    {{ t(cloudCodeCountdown.key, cloudCodeCountdown.params) }}
                  </span>
                  <span class="settings-menu__code-hint">{{ t('settings.cloud.codeHint') }}</span>
                </div>
                <p class="settings-menu__note">{{ cloudCodeIntro }}</p>
                <!-- 代填只在装了扩展（且扩展自报 fill-code 能力）时出现；没装的用户看到的与改动前
                     一样。扩展能回报「保存完了」时（fill-saved）它会把验证也一起做完，文案随之换成
                     链路版 —— 下面那两步是给人手动填的路子，两种情况都照旧摆着。 -->
                <div v-if="canFillCode" class="settings-menu__fill">
                  <button
                    type="button"
                    class="settings-menu__action settings-menu__action--primary settings-menu__fill-btn"
                    :disabled="cloudBusy || cloudFilling"
                    :title="cloudFillTitle"
                    @click="fillCloudCode"
                  >
                    <LoadingSpinner v-if="cloudFilling" :size="11" />
                    <AppIcon v-else name="codeforces" :size="12" />
                    <span>{{ cloudFillLabel }}</span>
                  </button>
                  <span
                    class="settings-menu__note"
                    :class="cloudCfHint.tone && `settings-menu__note--${cloudCfHint.tone}`"
                  >
                    {{ t(cloudCfHint.key, cloudCfHint.params) }}
                  </span>
                </div>
                <ol class="settings-menu__steps">
                  <li>
                    {{ cloudStep1.before
                    }}<a
                      class="settings-menu__link"
                      :href="CF_SOCIAL_URL"
                      target="_blank"
                      rel="noopener noreferrer"
                      >{{ t('settings.cloud.codeStep1Link') }}</a
                    >{{ cloudStep1.after }}
                  </li>
                  <li>{{ cloudCodeStep2 }}</li>
                </ol>
                <div class="settings-menu__actions">
                  <button
                    type="button"
                    class="settings-menu__action"
                    :disabled="cloudBusy"
                    @click="cancelCloudCode"
                  >
                    {{ t('settings.cloud.cancel') }}
                  </button>
                  <!-- 过期后「验证」必然被打回，这里直接换成「重新取码」（与面板那颗同一判据） -->
                  <button
                    v-if="cloudCodeCountdown.expired"
                    type="button"
                    class="settings-menu__action settings-menu__action--primary"
                    :disabled="cloudBusy"
                    @click="runCloud('refresh', refreshCloudCode)"
                  >
                    <LoadingSpinner v-if="cloudPending === 'refresh'" :size="11" />
                    <span>{{ t('settings.cloud.refreshCode') }}</span>
                  </button>
                  <button
                    v-else
                    type="button"
                    class="settings-menu__action settings-menu__action--primary"
                    :disabled="cloudBusy"
                    @click="runCloud('verify', confirmCloudCode)"
                  >
                    <LoadingSpinner v-if="cloudPending === 'verify'" :size="11" />
                    <span>{{ cloudVerifyLabel }}</span>
                  </button>
                </div>
              </template>

              <template v-else>
                <p class="settings-menu__note">{{ cloudConfirmDesc }}</p>
                <div class="settings-menu__actions">
                  <button
                    type="button"
                    class="settings-menu__action"
                    :disabled="cloudBusy"
                    @click="cloudPendingConfirm = null"
                  >
                    {{ t('settings.cloud.cancel') }}
                  </button>
                  <button
                    type="button"
                    class="settings-menu__action settings-menu__action--primary"
                    :disabled="cloudBusy"
                    @click="runCloud('confirm', confirmPending)"
                  >
                    <LoadingSpinner v-if="cloudPending === 'confirm'" :size="11" />
                    <span>{{ cloudConfirmLabel }}</span>
                  </button>
                </div>
              </template>

              <p
                v-if="cloudError || cloudNotice"
                class="settings-menu__feedback"
                :class="{ 'is-error': cloudError }"
              >
                {{ cloudError || cloudNotice }}
              </p>
            </div>
          </Teleport>
        </div>
      </template>
    </div>
  </Teleport>
</template>

<style scoped>
/* 尺寸的单一来源是 --menu-scale（与右键菜单共用同一个值，2026-11-18 起定义在
   base.css 的 :root 上，本文件不再自己声明）：模板原值留在 calc() 里当被乘数，
   别把乘出来的结果当成手感值写死 —— HANDOFF 第 5 节坑 33。
   颜色一律走 base.css 的 --menu-* 令牌，这里不写死任何色值。
   2026-11-18 与另四个菜单同步：玻璃面 + 无描边 + 多层影 + 胶囊式条目悬停 + 0.15s 阻尼动效；
   条目左右内边距统一走 --menu-item-pad-x（原先这里 12px、右键菜单 20px 两套）。
   容器不画 border、也不画内环：轮廓全靠 --menu-shadow 首层那道虚化发丝影 + 明度差。 */
.settings-menu {
  position: fixed;
  z-index: 125;
  /* 换边 / 折叠这类 View Transition 里必须自己成组：浮层 Teleport 到 body、排在 #app 之后，
     成组后画在两栏快照之上；不成组的话它只是 root 快照的一部分，会被两栏的组盖住 ——
     观感就是「换边那一下菜单闪没了、动画结束又冒出来」（2026-11-01 用户报）。
     自身位置变化（换边后重锚）也因此跟着布局一起移动，而不是硬跳。 */
  view-transition-name: settings-menu;
  min-width: calc(220px * var(--menu-scale));
  padding: calc(6px * var(--menu-scale)) calc(var(--menu-pad-x) * var(--menu-scale));
  background: var(--menu-bg);
  /* 无 border、也不画内环：轮廓靠 --menu-shadow 首层那道虚化发丝影 */
  border: none;
  border-radius: calc(6px * var(--menu-scale));
  box-shadow: var(--menu-shadow);
  backdrop-filter: var(--menu-backdrop);
  visibility: hidden;
  /* 弹开时从齿轮那个角长出来：与右键菜单同一种动画，只是 transform-origin 换成右上 */
  transform-origin: top right;
}

/**
 * 盒子自己会被聚焦（打开时把焦点接过来，见 `watch(ready)` 那段），但不该画出聚焦环 ——
 * 它是容器不是可操作项，高亮只属于行（`.settings-menu__item.is-active`）。
 * 鼠标 / 键盘两条路都压掉：Chrome 对脚本聚焦有时判成键盘意图，`outline: none` 兜住即可。
 */
.settings-menu:focus,
.settings-menu:focus-visible {
  outline: none;
}

/**
 * 长在锚点**上方**时翻个面（2026-11-18 加）。
 *
 * 齿轮那颗（`.activity-bar__group--tools`）用 `placement="beside"`，菜单顶对齐齿轮顶、向下长。
 * 两条路会让菜单整块落到齿轮上方，此时 origin 若还钉在右上角，菜单就是「从离齿轮最远的那一角
 * 长出来、还向下掉」，而人眼期待它从齿轮那一侧（右下角）往上浮 —— 所以 origin 与位移一起翻：
 *  · 窄屏折叠态（横排通栏贴底）：`desired` 直接给 `alignY: 'bottom'`，主动挂在按钮上方；
 *  · 宽屏矮窗口：照旧从按钮顶往下长，被匣往上夹（判据是最终 top 比期望 y 小）。
 * 判据都在 usePopoverLayer 的 `flipped`，组件侧不需要再分辨是哪一种。
 */
.settings-menu--flip {
  transform-origin: bottom right;
  --menu-enter-y: calc(4px * var(--menu-scale));
}

.settings-menu--start.settings-menu--flip {
  transform-origin: bottom left;
}

.settings-menu--ready {
  visibility: visible;
  /* 0.15s + 自定义缓出，与右键菜单同一支曲线（2026-11-18） */
  animation: settings-menu-in 0.15s cubic-bezier(0.16, 1, 0.3, 1) forwards;
  /* 阴影 + 玻璃面的浮层提前提层，避免动画首帧掉帧（与另三个菜单同一条） */
  will-change: transform, opacity;
}

/**
 * 匣比菜单矮时（矮窗口 / 键盘顶起来只剩一小条）由 usePopoverLayer 压一个 max-height，
 * 这里负责让整份表能滚到 —— 否则最底下的「同步设置」永远点不到。
 *
 * 任何时候都能挂：二级已经 Teleport 到 body、单独 fixed 定位（见 placeSubmenu），
 * 不再受一级这个滚动容器的裁剪影响（2026-11-14，HANDOFF §55）。
 */
.settings-menu--scroll {
  overflow-y: auto;
  /* 滚到边界别再带着背后的页面一起滚 */
  overscroll-behavior: contain;
}

@keyframes settings-menu-in {
  from {
    opacity: 0;
    /* 位移方向读令牌：默认 -4px（从上落下），--flip 时 +4px（从下浮上） */
    transform: scale(0.92) translateY(var(--menu-enter-y));
  }
}

.settings-menu__row {
  position: relative;
}

/* 与 ContextMenu 同一套条目写法：胶囊式悬停（容器左右 --menu-pad-x 给了这份余地）、
   12px 左右内边距（走 --menu-item-pad-x）、行高交给字体的天然行盒。
   2026-11-18 之前这里 12px 而右键菜单 20px，鼠标在两份菜单间游走时文字左缘差 8px —— 现已统一。 */
.settings-menu__item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: calc(12px * var(--menu-scale));
  width: 100%;
  padding: calc(6px * var(--menu-scale)) calc(var(--menu-item-pad-x) * var(--menu-scale));
  background: transparent;
  border: none;
  border-radius: calc(4px * var(--menu-scale));
  color: var(--menu-text);
  font-family: var(--font-sans, system-ui);
  font-size: calc(13px * var(--menu-scale));
  line-height: normal;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.1s ease, color 0.1s ease;
}

/* 悬停与键盘高亮共用同一种反馈：胶囊色块 + 提亮的文字 —— 「这是我的目标」只有一种说法 */
.settings-menu__item.is-active,
:where(html.is-hoverable) .settings-menu__item:hover:not(:disabled) {
  background: var(--menu-hover-bg);
  color: var(--menu-hover-text);
}

/* 粗指针设备：条目与步进器按基础尺寸抬半档（28 → 33 / 16.56 → 22），
   兼顾手指命中率与菜单高度 */
@media (pointer: coarse) {
  .settings-menu__item {
    min-height: 33px;
  }

  .settings-menu__step {
    width: 22px;
    height: 22px;
  }
}

.settings-menu__item:focus-visible {
  outline: none;
}

.settings-menu__label {
  white-space: nowrap;
}

/* 右列：键位 / 箭头 / 步进器 / 开关，四选一 */
.settings-menu__tail {
  display: inline-flex;
  align-items: center;
  gap: calc(8px * var(--menu-scale));
  margin-left: auto;
}

.settings-menu__shortcut {
  color: var(--menu-muted);
  font-size: calc(11px * var(--menu-scale));
}

.settings-menu__item.is-active .settings-menu__shortcut {
  color: var(--menu-hover-muted);
}

.settings-menu__chevron {
  color: var(--menu-muted);
  transform: rotate(-90deg);
}

.settings-menu__item.is-active .settings-menu__chevron {
  color: var(--menu-hover-muted);
}

/* 步进器（字号）：± 两颗小方钮夹着当前值。value 一列必须定宽 + 居中 + 等宽数字，
   否则 13 → 14 的那一帧整行会左右弹一下。 */
.settings-menu__step {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: calc(18px * var(--menu-scale));
  height: calc(18px * var(--menu-scale));
  padding: 0;
  border: none;
  border-radius: calc(3px * var(--menu-scale));
  background: transparent;
  color: inherit;
  font-size: calc(13px * var(--menu-scale));
  line-height: 1;
  cursor: pointer;
}

:where(html.is-hoverable) .settings-menu__step:hover {
  background: rgba(255, 255, 255, 0.12);
}

.settings-menu__value {
  min-width: calc(18px * var(--menu-scale));
  text-align: center;
  font-variant-numeric: tabular-nums;
}

/* 两档一键切换（侧边栏位置）：行尾一颗小钮，显示当前档（如「左侧」），
   点一下翻到另一档。**亮度**跟同列的步进器读数（.settings-menu__value）对齐 —— 它读的也是
   「当前值」，压成 muted 会在菜单里显得暗一档；**字号**比它小一档（12 对 13）：段钮是行尾
   的状态胶囊，跟正文同号会抢行首标签。2026-11-01 用户要求「再小一点」定的这一档。
   亮底沿用步进器 hover 那份白（菜单这一层自有一套 --menu-* 变量，不认主题的输入框底），
   尺寸挂 --menu-scale 跟整组等比缩放。 */
.settings-menu__seg {
  display: inline-flex;
  align-items: center;
  padding: calc(2px * var(--menu-scale)) calc(7px * var(--menu-scale));
  border: none;
  border-radius: calc(3px * var(--menu-scale));
  background: transparent;
  color: var(--menu-text);
  font-size: calc(12px * var(--menu-scale));
  line-height: 1.2;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease;
}

.settings-menu__item.is-active .settings-menu__seg {
  color: var(--menu-hover-text);
}

:where(html.is-hoverable) .settings-menu__seg:hover {
  background: rgba(255, 255, 255, 0.14);
}

/* 开关：与设置面板那只 .switch 同一种语言（轨道 + 圆 thumb，on 时推到右端并填主题色），
   尺寸挂 --menu-scale 让它跟着整组等比缩放 */
.settings-menu__switch {
  position: relative;
  display: inline-block;
  width: calc(22px * var(--menu-scale));
  height: calc(12px * var(--menu-scale));
  flex: 0 0 auto;
  border-radius: calc(6px * var(--menu-scale));
  background: var(--menu-muted);
  transition: background-color 0.14s ease;
}

.settings-menu__switch.is-on {
  background: var(--accent);
}

.settings-menu__thumb {
  position: absolute;
  top: calc(2px * var(--menu-scale));
  left: calc(2px * var(--menu-scale));
  width: calc(8px * var(--menu-scale));
  height: calc(8px * var(--menu-scale));
  border-radius: 50%;
  /* 旋钮必须是**不透明**的实色：--menu-bg 现在是 0.72 / 0.80 的玻璃面，压在 accent 轨道上会把
     那抹蓝透上来（浅色主题下白旋钮会变成淡蓝），所以单独走 --menu-knob-bg */
  background: var(--menu-knob-bg);
  transition: transform 0.14s ease;
}

.settings-menu__switch.is-on .settings-menu__thumb {
  transform: translateX(calc(10px * var(--menu-scale)));
}

/* ------------------------------------------------------------------ 二级子菜单
   Teleport 到 body、`position: fixed`，坐标由脚本按所属那一行实测给出（见 placeSubmenu）；
   这里只负责长相。

   它已经不在 `.settings-menu` 里了，但 `--menu-*` 令牌挂在 `:root` 上（2026-11-18 起
   连 --menu-scale 也在那边），Teleport 到 body 照样继承得到，**不用再补一份**。
   z-index 要压过一级（125），否则二级会被一级盖在下面。 */
.settings-menu__sub {
  position: fixed;
  z-index: 126;
  min-width: calc(150px * var(--menu-scale));
  padding: calc(6px * var(--menu-scale)) calc(var(--menu-pad-x) * var(--menu-scale));
  background: var(--menu-bg);
  /* 无 border、也不画内环：轮廓靠 --menu-shadow 首层那道虚化收束影。
     2026-11-18 叠压实测（窄视口下 placeSubmenu 会把二级回收、压在一级上）：
       一级面亮度 24 → 收束影 19 → 二级面 38。
     二级比一级**亮 14 个色阶** —— 两层 0.72 的玻璃叠在一起，上面那层逼近实色，
     所以「两级同色分不开」这件事其实没发生；收束影只负责中间那 5 个色阶的过渡。
     把首层从 .8 提到 1.0 只多 2 个色阶（19 → 17），不值得为它单独开一条规则。 */
  border: none;
  border-radius: calc(6px * var(--menu-scale));
  box-shadow: var(--menu-shadow);
  backdrop-filter: var(--menu-backdrop);
  /* 量好之前藏着（与一级的 --ready 同一套路）：fixed 元素还没有 left / top 时落在
     文档流的静态位置，露出半帧就会在屏幕角落闪一下 */
  visibility: hidden;
  /* 比可视范围还高时（矮窗口 / 键盘顶起来）脚本会压一个 max-height，这里负责滚 */
  overflow-y: auto;
}

.settings-menu__sub--ready {
  visibility: visible;
}

.settings-menu__item--sub {
  gap: calc(8px * var(--menu-scale));
}

/* 主题二级：深色一组、浅色一组；组内按宽度弹性排列（auto-fill），放不下就换行，
   不压成一条挤在一起的窄条。宽度与最小胶囊宽都随 --menu-scale 缩放。 */
.settings-menu__theme-rows {
  display: flex;
  flex-direction: column;
  gap: calc(6px * var(--menu-scale));
  padding: calc(4px * var(--menu-scale)) calc(6px * var(--menu-scale));
  width: calc(300px * var(--menu-scale));
}

.settings-menu__theme-row {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(calc(68px * var(--menu-scale)), 1fr));
  gap: calc(4px * var(--menu-scale));
}

.settings-menu__theme-chip {
  min-height: calc(24px * var(--menu-scale));
  padding: calc(3px * var(--menu-scale)) calc(4px * var(--menu-scale));
  border: 1px solid var(--menu-border);
  border-radius: calc(4px * var(--menu-scale));
  background: transparent;
  color: var(--menu-text);
  font: inherit;
  font-size: calc(11.5px * var(--menu-scale));
  line-height: 1.2;
  text-align: center;
  cursor: pointer;
}

:where(html.is-hoverable) .settings-menu__theme-chip:hover,
.settings-menu__theme-chip.is-active {
  border-color: var(--menu-muted);
}

/* 选中档铺色，和竖排列表里「高亮 + 打勾」的读法一致 */
.settings-menu__theme-chip.is-on {
  background: var(--menu-hover-bg);
  border-color: var(--menu-hover-bg);
  color: var(--menu-hover-text);
}

/* 带图标的二级项（「设置分类」）：图标紧挨文字，不跟着 space-between 被甩到最左、
   文字孤零零顶到右缘（实测图标右缘 232、文字左缘 275–311 不等）。有图标的一档
   才是「图标 + 名字」的一行，其余档位列表仍是打勾位 + 右对齐的短标签。
   用一个类而不是 `:has()`：后者要 Firefox 121+ 才有，老一档的安卓 Firefox 会退回上面的排法。 */
.settings-menu__item--with-icon {
  justify-content: flex-start;
}

.settings-menu__check {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: calc(12px * var(--menu-scale));
  flex: 0 0 auto;
  color: var(--menu-text);
}

/* 二级里带图标的那几档（设置分类）：占的正是打勾位那一格，尺寸也照它 ——
   于是有图标与没图标的二级项左缘一致，文字不会因多一颗图标整体右移。
   颜色跟着名字走（与上面 .settings-menu__check 同一口径）：这一格是**行首图标**，
   不是行尾的附注信息，用 muted 会比名字暗一档（浅色下 even 反过来更亮）；
   --menu-muted 留给箭头 / 快捷键 / 步进器那些真正的次要位。 */
.settings-menu__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: calc(12px * var(--menu-scale));
  flex: 0 0 auto;
  color: var(--menu-text);
}

.settings-menu__item.is-active .settings-menu__icon {
  color: var(--menu-hover-text);
}

.settings-menu__item.is-active .settings-menu__check {
  color: var(--menu-hover-text);
}

.settings-menu__divider {
  height: 1px;
  /* 容器左右已有 --menu-pad-x（4px），这里收到 6px —— 与右键菜单的分隔线同一条内缩 */
  margin: calc(6px * var(--menu-scale)) calc(6px * var(--menu-scale));
  background: var(--menu-separator);
}

/* ------------------------------------------------------------------ 云端同步表单
   二级里要放输入框 / 验证码 / 操作步骤，比档位列表宽一号、整块竖排。
   尺寸一律乘 --menu-scale（坑 33：要调大小只动那一个数）；颜色走 --menu-* 与通用的
   --border / --bg-control / --accent，不写死色值。 */
.settings-menu__sub--form {
  display: flex;
  flex-direction: column;
  gap: calc(8px * var(--menu-scale));
  min-width: calc(260px * var(--menu-scale));
  /* 已绑定态第一行是三颗按钮，英文那三句长标签会把表单撑得很宽 —— 封个顶，让按钮换行 */
  max-width: calc(320px * var(--menu-scale));
  padding: calc(10px * var(--menu-scale));
}

.settings-menu__input {
  width: 100%;
  padding: calc(5px * var(--menu-scale)) calc(8px * var(--menu-scale));
  border: 1px solid var(--border);
  border-radius: calc(4px * var(--menu-scale));
  background: var(--bg-control);
  color: var(--text);
  font-family: var(--font-sans, system-ui);
  font-size: calc(13px * var(--menu-scale));
}

.settings-menu__input:focus-visible {
  outline: none;
  border-color: var(--accent);
}

/* handle 框与导入 / 登录同一行：框吃掉剩余宽度，按钮不缩、标签不折行。
   `min-width: 0` 是必须的 —— flex 项的默认 `min-width: auto` 会撑住内容不让缩，
   窄屏上整行就会溢出（而不是把框挤窄）。 */
.settings-menu__row {
  display: flex;
  align-items: center;
  gap: calc(6px * var(--menu-scale));
}

.settings-menu__row .settings-menu__input {
  flex: 1 1 0;
  min-width: 0;
}

.settings-menu__row .settings-menu__action {
  flex: 0 0 auto;
  white-space: nowrap;
}

/* 已绑定态的头一行：这台设备在跟谁。用户名长了截断，标记与设置面板那一枚同款
   （等宽、暗色小字），不另造一种徽标样式。 */
.settings-menu__account {
  display: flex;
  align-items: center;
  gap: calc(6px * var(--menu-scale));
  color: var(--menu-muted);
}

.settings-menu__account-name {
  min-width: 0;
  overflow: hidden;
  color: var(--menu-text);
  font-size: calc(12px * var(--menu-scale));
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.settings-menu__account-tag {
  flex: 0 0 auto;
  color: var(--menu-muted);
  font-family: var(--mono-font);
  font-size: calc(10px * var(--menu-scale));
}

.settings-menu__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: calc(8px * var(--menu-scale));
}

/* 按钮与设置面板那颗 .download-button 同一种语言（描边次要 / 实心 accent 主要），
   只是整体跟着菜单缩一号 */
.settings-menu__action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: calc(5px * var(--menu-scale));
  height: calc(26px * var(--menu-scale));
  padding: 0 calc(10px * var(--menu-scale));
  border: 1px solid var(--border);
  border-radius: calc(4px * var(--menu-scale));
  background: var(--bg-control);
  color: var(--text);
  font-family: inherit;
  font-size: calc(12px * var(--menu-scale));
  cursor: pointer;
  transition: background-color 0.1s ease;
}

:where(html.is-hoverable) .settings-menu__action:hover:not(:disabled) {
  background: var(--bg-control-hover);
}

.settings-menu__action:disabled {
  color: var(--text-faint);
  cursor: default;
}

.settings-menu__action--primary {
  border-color: transparent;
  background: var(--accent);
  color: var(--text-on-accent);
}

:where(html.is-hoverable) .settings-menu__action--primary:hover:not(:disabled) {
  background: var(--accent-hover);
}

/* 解绑：描边次要按钮，只是文字换警告色 —— 它是「会断开绑定」那颗，不该长得像主行动，
   但也没到要整颗涂红的程度（面板里那颗同款是 `is-uninstall`） */
.settings-menu__action--danger {
  color: var(--danger-text);
}

/* 验证码：与面板那块同一种写法 —— 小标签 + 放大的等宽码 + 一句时效 */
.settings-menu__code {
  display: flex;
  flex-direction: column;
  gap: calc(2px * var(--menu-scale));
}

.settings-menu__code-label,
.settings-menu__code-hint {
  color: var(--menu-muted);
  font-size: calc(11px * var(--menu-scale));
}

/* 倒计时：与面板同一套写法 —— 等宽定宽数字防抖，到点转 --warn 并换回正文字体 */
.settings-menu__code-timer {
  color: var(--menu-text);
  font-family: var(--mono-font);
  font-size: calc(11.5px * var(--menu-scale));
  font-variant-numeric: tabular-nums;
}

.settings-menu__code-timer.is-expired {
  color: var(--warn);
  font-family: inherit;
  font-variant-numeric: normal;
}

/* 码与「复制」同一行：码自己撑开，按钮固定不缩 */
.settings-menu__code-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: calc(8px * var(--menu-scale));
}

/* 嵌在码卡片里的复制按钮：比常规动作按钮矮一号、字小一号，免得压过码本身 */
.settings-menu__copy {
  display: inline-flex;
  align-items: center;
  gap: calc(4px * var(--menu-scale));
  flex: 0 0 auto;
  height: calc(22px * var(--menu-scale));
  padding: 0 calc(8px * var(--menu-scale));
  border: 1px solid var(--menu-border);
  border-radius: calc(4px * var(--menu-scale));
  background: var(--bg-control);
  color: var(--text);
  font-family: inherit;
  font-size: calc(11.5px * var(--menu-scale));
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.1s ease, border-color 0.1s ease, color 0.1s ease;
}

:where(html.is-hoverable) .settings-menu__copy:hover {
  background: var(--bg-control-hover);
}

/* 复制成功：转绿 + 对勾，两秒后 codeCopied 自己复位 */
.settings-menu__copy.is-copied {
  border-color: var(--ok);
  background: transparent;
  color: var(--ok);
}

/* 代填：标签较长，主按钮独占一行，说明另起一行 */
.settings-menu__fill {
  display: flex;
  flex-direction: column;
  gap: calc(6px * var(--menu-scale));
}

.settings-menu__fill-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: calc(5px * var(--menu-scale));
  width: 100%;
}

.settings-menu__code-value {
  font-family: var(--mono-font);
  font-size: calc(18px * var(--menu-scale));
  letter-spacing: 0.08em;
  color: var(--menu-text);
  user-select: all;
}

.settings-menu__note {
  margin: 0;
  color: var(--menu-muted);
  font-size: calc(11.5px * var(--menu-scale));
  line-height: 1.5;
}

/* 取码预检那一行的结论色（见 cloudSession 的 cloudCfHint）：绿 = 已确认是这个账号；
   琥珀 = 点之前就知道会失败。刻意没有红色 —— 这是事前提醒，不是已经发生的错误。
   两条 modifier 必须排在本体之后：同名权重，靠顺序覆盖 */
.settings-menu__note--ok {
  color: var(--ok);
}

.settings-menu__note--warn {
  color: var(--warn);
}

.settings-menu__steps {
  margin: 0;
  padding-left: calc(16px * var(--menu-scale));
  color: var(--menu-muted);
  font-size: calc(11.5px * var(--menu-scale));
  line-height: 1.6;
}

.settings-menu__link {
  color: var(--accent);
}

/* 反馈行：报错与提示共用一格，报错才换成警告色（同一时刻只会有一句） */
.settings-menu__feedback {
  margin: 0;
  color: var(--menu-muted);
  font-size: calc(11.5px * var(--menu-scale));
  line-height: 1.5;
}

.settings-menu__feedback.is-error {
  color: var(--danger-text);
}

/* ---------------------------------------------------------------------------
 * 窄屏：悬浮岛 Sheet + 双列紧凑控制卡
 * （2026-12-10 Step 2 建 / 2026-12-11 Step 2.5 精修外壳 / Step 2.6 重构内容 /
 *   Step 2.9 去掉顶栏，整张面板只剩一列内容；
 *   Step 2.10 再去卡片化：面板内容 = 顶行 + 一排圆形色片 + 两条透明步进行；
 *   Step 2.11 精修：色片从圆球改 24×16 扁平方片并修齐左基准线，顶行完全归属
 *   「主题」，「全部设置 ›」沉到最底部。
 *
 * 外壳与 ComponentsMenu.vue 的**孪生段**成对存在：两个菜单是同一个容器形态，改一处必须
 * 同步另一处。位置与材质全部向文件抽屉（App.vue 的
 * `:where(html.is-narrow) .pane--tests`）看齐 —— `--bg-sidebar-solid` 实底、
 * `--island-radius` 圆角、**不画描边**，左右让 `--workspace-pad`，上下让开图标栏
 * （48px + `--island-gap`）。没有新造的数值：这几个量就是 base.css 那套岛屿语言的全部出处。
 *
 * Step 2.10：容器改 flex 纵列 + `14px 16px` 的内衬（比 2.9 的 12 再松半格，给色片
 * 和 32px 行留呼吸）；里面的四块靠 margin 分段，**没有任何分割线**。
 *
 * 内容与组件菜单**分道**：那边是一屏两列横向扁块，这边是「顶行（主题标签 +
 * 当前名）+ 扁平方片横滑条 + 两条透明步进行 + 沉底的『全部设置』行」——
 * 四行的左沿同一条 16px 基准线，右侧件（当前名 / 胶囊 / 箭头）同一条右基准线。
 * ------------------------------------------------------------------------- */
:where(html[data-layout='mobile']) .settings-menu.is-narrow-sheet {
  position: fixed;
  top: auto;
  /* 左右各留 --workspace-pad：不再是「贴死屏幕边、只有上缘圆角」的面板 */
  right: var(--workspace-pad);
  /* 浮层打开时底栏保持可见（2026-12-17 改回）：下沿让开 48px 贴底通栏 + 安全区，
     再留一道 --workspace-pad，悬浮岛落在通栏正上方。 */
  bottom: calc(48px + env(safe-area-inset-bottom, 0px) + var(--workspace-pad));
  left: var(--workspace-pad);
  width: auto;
  min-width: 0;
  max-width: none;
  /* 兜底：Sheet 自己纵向滚动，绝不顶出屏幕（上沿让 --workspace-pad、下沿让通栏 + 安全区） */
  max-height: calc(100dvh - var(--workspace-pad) * 2 - env(safe-area-inset-bottom, 0px) - 48px);
  /* 四周统一 14px（结构 1）：三段都贴同一条 14px 内衬基准线，左右不再单独 16。 */
  padding: 14px;
  /* 纵列布局：组件区 / 顶行 / 色片条 / 两行步进 / 全部设置 依次往下排 */
  display: flex;
  flex-direction: column;
  /* 与组件菜单同一份材质（2026-12-11 Step 2.8，孪生段在 ComponentsMenu.vue，四处对齐的
     完整理由写在那边）：--bg-sidebar-solid 实底 / 不画描边 / --island-radius 圆角 /
     `0 12px 28px rgba(0,0,0,.28)` 纯黑扩散影 —— 与文件抽屉逐字相同。
     --menu-shadow 也不再用（首层 0 0 1px 是给贴锚点的小下拉定轮廓的，半屏面板上是一圈多余描边）。 */
  border: none;
  outline: none;
  border-radius: var(--island-radius);
  background: var(--bg-sidebar-solid);
  /* 实底面 + 半屏尺寸：毛玻璃在这里只剩每帧的后背采样开销（见组件菜单那段） */
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.28);
  /* 从图标栏上方长出来（贴底），而不是从齿轮那一角飞入 */
  transform-origin: bottom center;
  /* 窄屏是「换了一种容器」，不是同一枚浮层从齿轮那一角位移过来 —— 参与 View Transition
     会在动画首帧闪一下（且那条动画的 origin 钉在 right top，与悬浮岛完全相反） */
  view-transition-name: none;
  visibility: visible;
  overflow-y: auto;
  overscroll-behavior: contain;
}

/* 图标栏若真被翻到顶上（`narrowCollapseSide === 'top'`，当前恒为 'bottom'）：
   整块岛改从上沿落位（顶部留白 + 顶部安全区）、下沿回 auto。与上面那条成对、互斥。 */
:where(html[data-layout='mobile']) .settings-menu.is-narrow-sheet.is-fold-top {
  top: calc(var(--workspace-pad) + env(safe-area-inset-top));
  bottom: auto;
  max-height: calc(
    100dvh - var(--workspace-pad) * 2 - env(safe-area-inset-top) - env(safe-area-inset-bottom, 0px) - 48px
  );
}

/* 入场：从下往上抬一小段（覆盖 `.settings-menu--ready` 那条 scale(0.92) 的桌面动画） */
:where(html[data-layout='mobile']) .settings-menu.is-narrow-sheet.settings-menu--ready {
  animation: settings-sheet-in 0.22s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

@keyframes settings-sheet-in {
  from {
    opacity: 0;
    transform: translateY(14px);
  }
}

/* ---- 第一排：3 等分扁平工具条（Codeforces / 倒计时 / 设置）----
   36px 高、8px 圆角、rgba(128,128,128,.12) 统一浅底；图标 + 文字居中，
   三列等宽 gap 6，底部 14px 接主题区。 */
.settings-sheet__comps {
  display: grid;
  flex: 0 0 auto;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  margin-bottom: 14px;
}

.settings-sheet__comp {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-width: 0;
  height: 36px;
  padding: 0 8px;
  border: none;
  outline: none;
  border-radius: 8px;
  background: rgba(128, 128, 128, 0.12);
  color: var(--menu-text);
  font-family: var(--font-sans, system-ui);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 0.12s ease;
}

/* 按下反馈：同一套灰再压深一档（0.12 → 0.18），不用蓝色 hover */
.settings-sheet__comp:active {
  background: rgba(128, 128, 128, 0.18);
}

.settings-sheet__comp-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  color: var(--text);
}

.settings-sheet__comp-label {
  overflow: hidden;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ---- 第二排顶行：左对齐合排「主题 · 当前主题名」----
   22px 高、下面空 6px 接 10 列色板；三项基线对齐，不再两端分散。 */
.settings-sheet__head {
  display: flex;
  align-items: baseline;
  gap: 6px;
  height: 22px;
  margin-bottom: 6px;
}

/* 标签：12.5px 主文字色 85% —— 与右侧主题名同一档字号，层级靠颜色区分。 */
.settings-sheet__label {
  overflow: hidden;
  color: var(--menu-text);
  font-family: var(--font-sans, system-ui);
  font-size: 12.5px;
  line-height: 1.2;
  opacity: 0.85;
  white-space: nowrap;
}

/* 中点：12px 次级色，只做「主题」与当前名之间的分隔 */
.settings-sheet__dot {
  color: var(--menu-muted);
  font-family: var(--font-sans, system-ui);
  font-size: 12px;
  line-height: 1;
}

/* 当前主题名：随选中实时变（数据源与色片的 is-on 同一个 ref，见 currentThemeLabel）。
   12.5px 次级色，紧跟在「主题 ·」后面同一行左对齐排布。
   超长截断 —— 十套主题名都短，但换语言不保证，溢出时宁可省略号也不能顶破这一行。 */
.settings-sheet__current {
  overflow: hidden;
  color: var(--menu-muted);
  font-family: var(--font-sans, system-ui);
  font-size: 12.5px;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ---- 主题：10 列等宽铺满，每列一枚 28px 透明触控钮 + 20px 扁平色片 ----
   等宽网格从左内衬线一直铺到右内衬线，不再横滑、不再在右侧留出 1/3 空白；
   `minmax(0, 1fr)` 让极窄屏（< 320px）自然压缩、绝不溢出。触控钮 28px 高
   （片 20 + 上下各 4），横向零内衬，热区仍 ≥ 24。 */
.settings-sheet__swatches {
  display: grid;
  grid-template-columns: repeat(10, minmax(0, 1fr));
  gap: 6px;
  margin: 0 0 14px;
  padding: 0;
}

.settings-sheet__chip {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 28px;
  padding: 4px 0;
  border: none;
  background: transparent;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}

/* 色片：占满所在列，20px 高、5px 微圆角，填主题**真实底色**（见 themeDisc）。
   常态一圈 1px 中性灰内描边：纯黑片在深色岛面上、纯白片在浅色岛面上都靠它托出
   轮廓；128,128,128 是只描述「半透明灰」的字面量，不是任何主题的语义色。 */
.settings-sheet__disc {
  width: 100%;
  height: 20px;
  border-radius: 5px;
  box-shadow: inset 0 0 0 1px rgba(128, 128, 128, 0.28);
  transition: transform 0.12s ease;
}

.settings-sheet__chip:active .settings-sheet__disc {
  transform: scale(0.88);
}

/* 选中：不换底、不换字色 —— 只给色片边缘一圈克制的强调环：先 1.5px 底色缝把
   片从岛面上切下来，再 1.5px 强调色紧贴片沿，最多只外扩 1.5px；不再是 3px 的
   大环，也不向左侧吃出对齐线。 */
.settings-sheet__chip.is-on .settings-sheet__disc {
  box-shadow:
    inset 0 0 0 1.5px var(--bg-sidebar-solid),
    0 0 0 1.5px var(--accent);
}

/* ---- 第三排：2 列单行紧凑步进条（缩放 / 字号）----
   两块各是一枚 36px 扁平浅灰块（与第一排按钮同高、同圆角、同底色），块内直接摆
   内联步进组 —— 不嵌套第二层灰胶囊；两列 gap 8，从左内衬线铺到右内衬线。 */
.settings-sheet__rows {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.settings-sheet__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  min-width: 0;
  height: 36px;
  padding: 0 4px 0 12px;
  border-radius: 8px;
  background: rgba(128, 128, 128, 0.12);
}

/* 行标签：12.5px 次级色，短文案（缩放 / 字号）单行不折。 */
.settings-sheet__row-label {
  overflow: hidden;
  color: var(--text-muted, var(--menu-muted));
  font-family: var(--font-sans, system-ui);
  font-size: 12.5px;
  line-height: 1.2;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 内联步进组：不带底色，直接贴在灰块右端（灰块本身就是唯一的表面） */
.settings-sheet__stepper {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto;
}

/* ± 两颗：26×28 热区、默认透明、6px 圆角。图标（11px / stroke 1.6）由 AppIcon 出，
   等粗等大 —— 用 `—` 与 `+` 两个字符在中文等宽字体里字重不齐，减号还偏上。 */
.settings-sheet__step {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--menu-muted);
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 0.12s ease, color 0.12s ease, opacity 0.12s ease;
}

.settings-sheet__step:active:not(:disabled) {
  background: rgba(128, 128, 128, 0.18);
  color: var(--menu-text);
}

/* 到头了（缩放已在 100% / 150%，字号已到区间两端）：淡下去且按下无反应。
   判据来自表里的 `canStep`，与 `step()` 用的是同一份档位表 —— 不会「看着能点、点了不动」。 */
.settings-sheet__step:disabled {
  opacity: 0.32;
  cursor: default;
}

/* 读数：36px 定宽 + 等宽数字，摇杆在中缝不跳字。 */
.settings-sheet__value {
  min-width: 36px;
  color: var(--text-primary, var(--menu-text));
  font-family: var(--font-sans, system-ui);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  font-weight: 500;
  line-height: 1;
  text-align: center;
}

</style>
