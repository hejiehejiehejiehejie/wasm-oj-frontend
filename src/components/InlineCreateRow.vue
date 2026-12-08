<script setup>
/**
 * InlineCreateRow —— 内联新建的输入行。
 *
 * 由 FileExplorer 在根目录渲染，或由 FileTreeItem 在目标目录的 role="group" 里渲染，
 * 两处共用同一份实现（状态与提交逻辑都在 FileExplorer，这里只负责画和收焦点）。
 *
 * 刻意不放进 .tree-item__row 内：那一行挂着 @keydown="onKeyDown"（方向键导航）和
 * 由 onTreeFocus 的 closest('[data-tree-id]') 驱动的 roving tabindex，输入框落在里面
 * 会让编辑文字的方向键被树抢走。
 */
import { inject, onBeforeUnmount, onMounted, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import { t } from '../i18n/index.js'
import { stem } from '../services/vfs/paths.js'

defineOptions({ name: 'InlineCreateRow' })

const props = defineProps({
  /** FileExplorer 的 creating 状态对象：{ type, targetId, targetPath, value, error } */
  state: { type: Object, required: true },
  /** 树的缩进层级；与 FileTreeItem 的行用同一套 depth（0 = 根目录下的行） */
  depth: { type: Number, default: 0 },
})

const commitCreate = inject('commitCreate')
const cancelCreate = inject('cancelCreate')
const onCreateBlur = inject('onCreateBlur')
/** FileExplorer 的句柄 ref：注册进去，供「程序性失焦后把焦点抢回来」使用 */
const creatingRow = inject('creatingRow')

const input = ref(null)

/**
 * autofocus 对动态插入的节点不生效，得自己把焦点送进去。
 * 选中范围按类型分流：文件（默认名 new.cpp / new.py）只选中主干、「.cpp」留着不动，
 * 免得用户改个名字就把后缀一起打没了；目录名整段选中。默认名都能直接回车接受。
 */
function focus() {
  const el = input.value
  if (!el) return
  el.focus()
  const end = props.state.type === 'file' ? stem(props.state.value).length : el.value.length
  el.setSelectionRange(0, end)
}

/**
 * 回车提交。中文输入法里「回车」常常是「确认候选词」而不是「提交」，
 * 组字期间敲下去会把半截拼音当成新文件名落盘 —— 和全局快捷键同一条规矩（见 App.vue 的 onKeydown）：
 * 组字中一律不当成提交。keyCode 229 是部分输入法在组字时不报 isComposing 的补漏。
 */
function submitCreateOnEnter(event) {
  if (event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  commitCreate()
}

// 父组件的 nextTick(focusCreateInput) 排在 mounted 之后，所以这里注册完就能被调到
onMounted(() => {
  creatingRow.value = { focus }
})
onBeforeUnmount(() => {
  if (creatingRow.value?.focus === focus) creatingRow.value = null
})
</script>

<template>
  <div class="create-row" :class="{ 'create-row--dir': state.type !== 'file' }" :style="{ '--depth': depth }">
    <AppIcon v-if="state.type === 'file'" class="create-row__icon" name="file" :size="15" />
    <input
      ref="input"
      v-model="state.value"
      class="create-row__input"
      data-keep-focus-on-pan
      :placeholder="state.type === 'file' ? 'new.cpp' : t('explorer.menu.newFolder')"
      @keydown.enter="submitCreateOnEnter"
      @keydown.esc.prevent="cancelCreate"
      @blur="onCreateBlur"
    />
  </div>
  <p v-if="state.error" class="create-row__error" :style="{ '--depth': depth }">
    {{ state.error }}
  </p>
</template>

<style scoped>
.create-row {
  display: flex;
  align-items: center;
  height: 24px;
  /* 与 FileTreeItem 的行用同一套缩进公式（--depth 是模板给的无单位层数） */
  padding-left: calc(var(--depth, 0) * 10px + 8px);
}

.create-row__icon {
  flex: 0 0 auto;
  /* 与 FileTreeItem 的 .tree-item__icon 取同一组值（左侧 3px 小缝 + 右侧 2px）：
     新建行的输入框左边缘才会跟树里的名字对齐 */
  margin-left: 3px;
  margin-right: 2px;
}

/* 新建文件夹那行没有图标（树里的文件夹也没有），补一道缝，让输入框落到文件夹名所在的那一列。
   20px = 折角箭头槽 16px + 4px —— 树里文件夹名就是从这个位置起的。 */
.create-row--dir .create-row__input {
  margin-left: 20px;
}

.create-row__input {
  flex: 1 1 auto;
  min-width: 0;
  height: 22px;
  margin-right: 8px;
  padding: 0 6px;
  background: var(--bg-input);
  border: 1px solid var(--accent);
  border-radius: 4px;
  color: var(--text);
  font: 400 13px/20px var(--font-mono, ui-monospace, monospace);
}

.create-row__error {
  margin: 2px 8px 2px 0;
  /* 对齐输入框左侧（文件行的图标 15px + 5px 间距；文件夹行是同宽的一道缝）；28px = 8px 基准 + 20px */
  padding-left: calc(var(--depth, 0) * 10px + 28px);
  color: var(--danger-text);
  font-size: 11px;
  line-height: 16px;
}
</style>