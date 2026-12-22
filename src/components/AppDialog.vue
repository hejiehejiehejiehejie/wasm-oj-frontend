<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { isTouchPointer } from '../composables/useMobileKeyboard.js'
import { pushBackLayer } from '../services/backStack.js'
import { t } from '../i18n/index.js'
import AppIcon from './AppIcon.vue'

/**
 * 全站对话框底座（基于原生 `<dialog>` Top Layer，按 Modern Web Guidance `dialog` 规范实现）。
 *
 * 负责「壳」：Top Layer 模态呈现（`showModal()`）、`::backdrop`、玻璃卡面、初始焦点与归还、
 * 原生 Esc / 系统返回关闭、防拖拽误关的点外部关闭（`closedby` + 坐标回退）、窄屏底部抽屉与动效。
 * 标题 / 正文 / 动作分别走 title、默认、footer 插槽；动作按钮样式在全局 `.app-dialog__btn`（styles/base.css）。
 */
const props = defineProps({
  /** 标题；也可以用 title 插槽覆盖（两者都留空时只显示图标，不推荐） */
  title: { type: String, default: '' },
  /** AppIcon 名；留空则不显示图标块 */
  icon: { type: String, default: '' },
  /** default | warn | danger —— 只影响图标块与标题的语义色 */
  tone: { type: String, default: 'default' },
  /** dialog | alertdialog：不可逆动作传 alertdialog；普通 dialog 由原生 <dialog> 隐式提供 */
  role: { type: String, default: 'dialog' },
  /** sm 380 / md 460 / lg 520 */
  size: { type: String, default: 'sm' },
  /** 正文里描述段的 id，供读屏播报 */
  describedby: { type: String, default: '' },
  /** 打开时优先聚焦的选择器；不传就落到第一个可聚焦元素 */
  initialFocus: { type: String, default: '' },
  /** 导出那种三个并列落点：动作区改竖排、按钮拉满 */
  stackActions: { type: Boolean, default: false },
  closeOnBackdrop: { type: Boolean, default: true },
  /** 窄屏 / 移动端下是否保持居中浮窗，而不切为底部抽屉 */
  floating: { type: Boolean, default: false },
  /** 取消后是否把焦点还给打开前的元素；调用方自己接管时关掉 */
  restoreFocus: { type: Boolean, default: true },
  /** 仅手机端（layout=mobile）：改为无边框大圆角居中悬浮窗；桌面端 / 窄屏完全不受影响 */
  mobileCentered: { type: Boolean, default: false },
  /** 仅手机端 + mobileCentered：头部右上角显示圆盘 × 关闭钮（其它布局下不渲染可见） */
  mobileClose: { type: Boolean, default: false },
})

const emit = defineEmits(['close'])

const titleId = `app-dialog-title-${Math.random().toString(36).slice(2, 9)}`

const dialogRef = ref(null)
const cardRef = ref(null)
let previousFocus = null
let releaseBack = null
let closedEmitted = false
let pressedOutside = false
let leaveTimer = 0
const leaving = ref(false)
const LEAVE_MS = 190

const widthClass = computed(() => `app-dialog__card--${props.size}`)
// 危险动作只染图标块与主按钮，标题保持正常前景色 —— 整行红字太重，
// 也与站内其它危险态（图标红、文字中性）不一致。
const titleClass = computed(() => ({
  'app-dialog__title--warn': props.tone === 'warn',
}))

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), ' +
  'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** 只收「当前真的能看见、能聚焦」的元素：隐藏字段 / display:none 的控件不进 Tab 环 */
function focusableElements() {
  if (!cardRef.value) return []
  return Array.from(cardRef.value.querySelectorAll(FOCUSABLE)).filter(
    (el) => el.getClientRects().length > 0 && el.getAttribute('aria-hidden') !== 'true',
  )
}

function resolveInitialTarget() {
  const preferred = props.initialFocus ? cardRef.value?.querySelector(props.initialFocus) : null
  const target = preferred ?? focusableElements()[0] ?? cardRef.value
  // 触屏端打开弹窗时不主动聚焦表单输入控件，避免软键盘未经点击直接弹出遮挡内容
  if (isTouchPointer() && target?.matches?.('input, textarea, select')) {
    return cardRef.value
  }
  return target
}

function focusInitial() {
  resolveInitialTarget()?.focus({ preventScroll: true })
}

function shouldAnimateLeave() {
  if (!props.mobileCentered || typeof window === 'undefined') return false
  if (document.documentElement.dataset.layout !== 'mobile') return false
  return !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

function requestClose() {
  if (closedEmitted) return
  closedEmitted = true
  releaseBack?.()
  releaseBack = null
  // 手机端居中浮窗：先播完退场（scale + opacity），再通知父级卸载
  if (shouldAnimateLeave() && dialogRef.value?.open) {
    leaving.value = true
    leaveTimer = window.setTimeout(() => emit('close'), LEAVE_MS)
    return
  }
  emit('close')
}

function isOutsideCard(event) {
  const card = cardRef.value
  if (!card) return false
  const r = card.getBoundingClientRect()
  return event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom
}

// 点击卡片外区域关闭（按下与松手均在卡片外才触发，避免在弹窗内框选文本拖出边界时误关）。
// 因 <dialog> 承担全屏 flex 容器（兼容宽屏居中与窄屏底部抽屉），点击卡片外实为点在 <dialog> 自身，
// 统一由坐标判定触发，在 Chrome / Firefox / Safari 行为完全一致。
function onPointerDown(event) {
  if (!props.closeOnBackdrop) return
  pressedOutside = isOutsideCard(event)
}

function onPointerUp(event) {
  if (!props.closeOnBackdrop) return
  if (pressedOutside && isOutsideCard(event)) requestClose()
  pressedOutside = false
}

function onCancel(event) {
  event.preventDefault()
  requestClose()
}

function onNativeClose() {
  const el = dialogRef.value
  if (el) el.returnValue = ''
  requestClose()
}

onMounted(() => {
  previousFocus = document.activeElement
  releaseBack = pushBackLayer(requestClose)
  const initialTarget = resolveInitialTarget()
  // 原生 dialog.showModal() 会在调用当下同步执行 dialog focusing steps：
  // 若不提前把 autofocus 落到目标节点（触屏端下为 cardRef），浏览器会先同步聚焦
  // 对话框内的首个 <input> 并立刻弹起移动端软键盘，等 nextTick 再挪走焦点已经晚了。
  const addedAutofocus = initialTarget && !initialTarget.hasAttribute('autofocus')
  if (addedAutofocus) initialTarget.setAttribute('autofocus', '')
  const el = dialogRef.value
  if (el && !el.open) {
    if (typeof el.showModal === 'function') el.showModal()
    else el.setAttribute('open', '')
  }
  if (addedAutofocus) initialTarget.removeAttribute('autofocus')
  if (document.activeElement !== initialTarget) {
    nextTick(focusInitial)
  }
})

onBeforeUnmount(() => {
  window.clearTimeout(leaveTimer)
  releaseBack?.()
  releaseBack = null
  const el = dialogRef.value
  if (el?.open && typeof el.close === 'function') el.close()
  if (props.restoreFocus && previousFocus?.isConnected) previousFocus.focus()
})
</script>

<template>
  <Teleport to="body">
    <!-- 原生 <dialog> 通过 showModal() 进入浏览器 Top Layer，自动获得 inert、焦点圈定、::backdrop 与 Esc 支持；
         仅在 alertdialog 时显式声明 role，普通 dialog 不写冗余 role="dialog" / aria-modal -->
    <dialog
      ref="dialogRef"
      class="app-dialog"
      :class="{
        'app-dialog--floating': floating,
        'app-dialog--mcenter': mobileCentered,
        'is-leaving': leaving,
      }"
      :role="role === 'alertdialog' ? 'alertdialog' : undefined"
      :closedby="closeOnBackdrop ? 'any' : 'closerequest'"
      :aria-labelledby="titleId"
      :aria-describedby="describedby || undefined"
      @cancel="onCancel"
      @close="onNativeClose"
      @pointerdown="onPointerDown"
      @pointerup="onPointerUp"
      @contextmenu.prevent
    >
      <div ref="cardRef" class="app-dialog__card" :class="widthClass" tabindex="-1">
        <header class="app-dialog__head">
          <span
            v-if="icon"
            class="app-dialog__icon"
            :class="`app-dialog__icon--${tone}`"
            aria-hidden="true"
          >
            <AppIcon :name="icon" :size="16" />
          </span>
          <div class="app-dialog__heading">
            <h1 :id="titleId" class="app-dialog__title" :class="titleClass">
              <slot name="title">{{ title }}</slot>
            </h1>
            <div v-if="$slots.subtitle" class="app-dialog__subtitle">
              <slot name="subtitle" />
            </div>
          </div>
          <slot name="head-extra" />
          <button
            v-if="mobileCentered && mobileClose"
            type="button"
            class="app-dialog__close"
            :aria-label="t('app.mobile.close')"
            :title="t('app.mobile.close')"
            @click="requestClose"
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
              <path d="M6.5 6.5L17.5 17.5" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" />
              <path d="M17.5 6.5L6.5 17.5" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" />
            </svg>
          </button>
        </header>

        <div class="app-dialog__body">
          <slot />
        </div>

        <footer
          v-if="$slots.footer"
          class="app-dialog__foot"
          :class="{ 'app-dialog__foot--stack': stackActions }"
        >
          <slot name="footer" />
        </footer>
      </div>
    </dialog>
  </Teleport>
</template>

<style scoped>
/* 不在无条件选择器上写 display，避免覆盖关闭态；仅在 [open] 态启用 flex 居中布局 */
.app-dialog {
  margin: 0;
  padding: 16px;
  border: none;
  background: transparent;
  color: inherit;
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
  overflow: visible;
}

.app-dialog[open] {
  display: flex;
  align-items: center;
  justify-content: center;
}

.app-dialog:modal {
  overscroll-behavior: contain;
}

.app-dialog::backdrop {
  overflow: hidden;
  overscroll-behavior: contain;
  background: var(--dialog-scrim);
  backdrop-filter: blur(3px);
  animation: app-dialog-fade 120ms ease-out;
}

.app-dialog__card {
  display: flex;
  flex-direction: column;
  width: min(380px, 100%);
  max-height: calc(100dvh - 32px);
  padding: var(--dialog-pad);
  border: none;
  border-radius: var(--dialog-radius);
  background: var(--dialog-bg);
  box-shadow: var(--dialog-shadow);
  backdrop-filter: var(--dialog-backdrop);
  color: var(--text);
  outline: none;
  animation: app-dialog-fade 120ms ease-out;
}

@media (prefers-reduced-motion: no-preference) {
  .app-dialog__card {
    animation: app-dialog-pop 160ms cubic-bezier(0.16, 1, 0.3, 1);
  }
}

.app-dialog__card--md {
  width: min(460px, 100%);
}

.app-dialog__card--lg {
  width: min(520px, 100%);
}

.app-dialog__head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  flex: none;
}

.app-dialog__icon {
  display: grid;
  place-items: center;
  flex: none;
  width: 28px;
  height: 28px;
  margin-top: -2px;
  border-radius: 8px;
  background: var(--accent-face);
  color: var(--accent);
}

.app-dialog__icon--warn {
  background: var(--warn-face);
  color: var(--warn);
}

.app-dialog__icon--danger {
  background: var(--fail-face);
  color: var(--danger-text);
}

.app-dialog__heading {
  flex: 1 1 auto;
  min-width: 0;
}

.app-dialog__title {
  margin: 0;
  font-size: 14.5px;
  font-weight: 650;
  line-height: 1.35;
  letter-spacing: -0.01em;
  color: var(--text);
  overflow-wrap: anywhere;
  text-wrap: balance;
}

.app-dialog__title--warn {
  color: var(--warn);
}

.app-dialog__subtitle {
  margin-top: 3px;
  font-size: 11.5px;
  line-height: 16px;
  color: var(--text-faint);
  overflow-wrap: anywhere;
}

.app-dialog__body {
  flex: 1 1 auto;
  min-height: 0;
  margin-top: 14px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scroll-padding-block: 12px;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--text-dim);
}

.app-dialog__foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  flex: none;
  margin-top: 18px;
}

.app-dialog__foot--stack {
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
}

/* 窄屏（含触屏竖屏）：默认底部抽屉。上圆角 + safe-area，水平方向最宽 520px，
   平板竖屏不会拉成一整条；带 floating 标记的弹窗（如题目信息）保持居中浮窗。 */
:where(html[data-layout='desktop-narrow'], html[data-layout='mobile']) .app-dialog:not(.app-dialog--floating):not(.app-dialog--mcenter)[open] {
  align-items: flex-end;
  padding: 0;
}

:where(html[data-layout='desktop-narrow'], html[data-layout='mobile']) .app-dialog:not(.app-dialog--floating):not(.app-dialog--mcenter) .app-dialog__card {
  width: min(520px, 100%);
  max-height: min(88dvh, 760px);
  border-radius: 12px 12px 0 0;
  padding-bottom: calc(var(--dialog-pad) + env(safe-area-inset-bottom, 0px));
}

:where(html[data-input='coarse']) .app-dialog.app-dialog--floating {
  top: var(--vv-top, 0px);
  bottom: auto;
  height: var(--vvh, 100%);
}

:where(html[data-input='coarse']) .app-dialog.app-dialog--floating .app-dialog__card {
  max-height: calc(var(--vvh, 100dvh) - 32px);
}

@media (prefers-reduced-motion: no-preference) {
  :where(html[data-layout='desktop-narrow'], html[data-layout='mobile']) .app-dialog:not(.app-dialog--floating):not(.app-dialog--mcenter) .app-dialog__card {
    animation-name: app-dialog-sheet;
  }
}

/* ---------------------------------------------------------------------------
   手机端居中悬浮窗（mobileCentered）：无边框大圆角卡 + 轻量 scale/opacity 过渡。
   全部以 html[data-layout='mobile'] 起头，桌面宽 / 窄屏不会命中。
   --------------------------------------------------------------------------- */
.app-dialog__close {
  display: none;
}

html[data-layout='mobile'] .app-dialog--mcenter {
  padding: 16px 22px;
}

html[data-layout='mobile'] .app-dialog--mcenter::backdrop {
  background: var(--drawer-scrim);
  backdrop-filter: none;
}

html[data-layout='mobile'] .app-dialog--mcenter .app-dialog__card {
  width: min(calc(100vw - 48px), 336px);
  max-height: calc(100dvh - 32px);
  padding: 20px 18px 18px;
  border: none;
  border-radius: 22px;
  background: var(--menu-bg, var(--bg-raised));
  box-shadow: none;
  backdrop-filter: none;
  animation: none;
}

html[data-layout='mobile'] .app-dialog--mcenter .app-dialog__card--md {
  width: min(calc(100vw - 44px), 400px);
}

html[data-layout='mobile'] .app-dialog--mcenter .app-dialog__icon {
  display: none;
}

html[data-layout='mobile'] .app-dialog--mcenter .app-dialog__head {
  align-items: center;
}

html[data-layout='mobile'] .app-dialog--mcenter .app-dialog__title {
  font-size: 17px;
  font-weight: 700;
  text-wrap: pretty;
}

html[data-layout='mobile'] .app-dialog--mcenter[role='alertdialog'] .app-dialog__title {
  text-align: center;
}

html[data-layout='mobile'] .app-dialog--mcenter .app-dialog__subtitle {
  margin-top: 2px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  overflow-wrap: normal;
  color: var(--text-faint);
}

html[data-layout='mobile'] .app-dialog--mcenter .app-dialog__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 36px;
  height: 36px;
  padding: 0;
  line-height: 0;
  border: none;
  border-radius: 999px;
  box-shadow: none;
  background: var(--bg-control);
  color: var(--text);
  cursor: pointer;
  touch-action: manipulation;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 140ms var(--ease-motion), transform 120ms var(--ease-motion);
}

html[data-layout='mobile'][data-scheme='light'] .app-dialog--mcenter .app-dialog__close {
  background: color-mix(in srgb, var(--text) 8%, transparent);
}

html[data-layout='mobile'] .app-dialog--mcenter .app-dialog__close:active {
  transform: scale(0.94);
}

html[data-layout='mobile'] .app-dialog--mcenter .app-dialog__close:focus-visible {
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}

html[data-layout='mobile'] .app-dialog--mcenter .app-dialog__body {
  margin-top: 14px;
  scrollbar-width: none;
}

html[data-layout='mobile'] .app-dialog--mcenter .app-dialog__body::-webkit-scrollbar {
  display: none;
}

html[data-layout='mobile'] .app-dialog--mcenter .app-dialog__foot {
  gap: 10px;
  margin-top: 18px;
}

@media (prefers-reduced-motion: no-preference) {
  html[data-layout='mobile'] .app-dialog--mcenter .app-dialog__card {
    animation: app-dialog-mcenter-in 240ms var(--ease-motion) both;
  }

  html[data-layout='mobile'] .app-dialog--mcenter::backdrop {
    animation: app-dialog-fade 240ms var(--ease-motion) both;
  }

  html[data-layout='mobile'] .app-dialog--mcenter.is-leaving .app-dialog__card {
    animation: app-dialog-mcenter-out 190ms var(--ease-motion) both;
  }

  html[data-layout='mobile'] .app-dialog--mcenter.is-leaving::backdrop {
    animation: app-dialog-fade-out 190ms var(--ease-motion) both;
  }
}

@keyframes app-dialog-mcenter-in {
  from {
    opacity: 0;
    transform: scale(0.96);
  }

  to {
    opacity: 1;
    transform: scale(1);
  }
}

@keyframes app-dialog-mcenter-out {
  from {
    opacity: 1;
    transform: scale(1);
  }

  to {
    opacity: 0;
    transform: scale(0.96);
  }
}

@keyframes app-dialog-fade-out {
  to {
    opacity: 0;
  }
}

@keyframes app-dialog-fade {
  from {
    opacity: 0;
  }
}

@keyframes app-dialog-pop {
  from {
    opacity: 0;
    transform: translateY(6px) scale(0.96);
  }
}

@keyframes app-dialog-sheet {
  from {
    opacity: 0;
    transform: translateY(100%);
  }
}
</style>
