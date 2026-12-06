# UI 美化原子任务清单（cp-ide）

> 技术栈：Vue 3.5 `<script setup>` + Vite + Monaco Editor 0.56（PWA + Tauri），无 Tailwind、无 UI 组件库，全部使用 `src/styles/base.css` 全局 CSS 变量 + 组件 `scoped` CSS。
> 排序原则：改动小、见效快、风险低；5 个任务所涉文件完全互斥，可独立派发给初级 AI Agent 执行。

---

## Task 01 · 全局浮层材质、边框阶梯、分割条光感与字体令牌校准（1 个文件 / 极低风险）

### 1. 任务目标
统一全站 Z=2 浮层（右键菜单、弹窗、Tooltip、悬浮评测岛）的顶沿光学质感与底色阶梯，修正边框透明度倒挂、`dusk` 卡片亮度倒挂与 `--font-sans` 断层，并微调分割条激活态反馈。

### 2. 精确文件范围
- 允许修改：`/Users/hejie/Code/998244353/unnamed/src/styles/base.css`
- **禁止修改其他文件**。

### 3. 具体改造指令
在 `src/styles/base.css` 中精确调整以下 6 处：

1. **统一默认深色浮层底色与顶沿微光（`:root` 块，约 L605、L650–654）**：
   - 将 `--menu-bg: #151518;` 改为 `--menu-bg: var(--bg-raised);`（使其与 `midnight` / `dusk` / `forest` 保持同阶，抬到 `#17171a`）。
   - 将 `--menu-shadow` 改为在原 4 层外阴影之前增加一层顶沿内高光（不画四边线框）：
     ```css
     --menu-shadow:
       inset 0 1px 0 rgba(255, 255, 255, 0.055),
       0 0 1px rgba(0, 0, 0, 0.8),
       0 0 2px rgba(0, 0, 0, 0.4),
       0 8px 16px rgba(0, 0, 0, 0.3),
       0 16px 32px -8px rgba(0, 0, 0, 0.35);
     ```
2. **浅色浮层顶沿微光对齐（`:root[data-scheme='light']` 块，约 L1068–1072）**：
   - 将 `--menu-shadow` 改为前置一层白面顶沿高光：
     ```css
     --menu-shadow:
       inset 0 1px 0 rgba(255, 255, 255, 0.75),
       0 0 1px rgba(0, 0, 0, 0.22),
       0 0 2px rgba(0, 0, 0, 0.11),
       0 8px 16px rgba(0, 0, 0, 0.06),
       0 16px 32px -8px rgba(0, 0, 0, 0.04);
     ```
3. **修正 `--border*` 四档透明度单调阶梯（深色 `:root` L267–288、浅色 `:root[data-scheme='light']` L874–891、高对比 `:root[data-theme='contrast']` L1747–1750）**：
   - 深色 `:root`：
     - `--border: rgba(255, 255, 255, 0.14);`
     - `--border-soft: rgba(255, 255, 255, 0.08);`
     - `--border-hairline: rgba(255, 255, 255, 0.065);`（修复原本 `0.1` 亮过 `--border-soft` 的倒挂）
     - `--border-faint: rgba(255, 255, 255, 0.045);`
   - 浅色 `:root[data-scheme='light']`：
     - `--border: rgba(0, 0, 0, 0.15);`
     - `--border-soft: rgba(0, 0, 0, 0.085);`
     - `--border-hairline: rgba(0, 0, 0, 0.07);`
     - `--border-faint: rgba(0, 0, 0, 0.045);`
   - 高对比 `:root[data-theme='contrast']`（约 L1749 后追加一条）：
     - `--border-hairline: #4a4a4a;`（防止高对比纯黑主题继承 `0.065` 白线导致虚线框不可见）。
4. **修复 `dusk` 主题卡片面亮过浮层的倒挂（`:root[data-theme='dusk']` 块，约 L1518–1519）**：
   - `--bg-card: #272732;`（原 `#454a63`）
   - `--bg-card-head: #24242e;`（原 `#40445a`）
5. **修复弹窗按钮未定义字体变量（`.app-dialog__btn`，约 L2289）**：
   - 将 `font: 500 12.5px/1 var(--font-sans, system-ui);` 改为 `font: 500 12.5px/1 var(--ui-font);`。
6. **分割条激活把柄微光（`:root` 约 L360、`:root[data-scheme='light']` 约 L911、`.ide-splitter__grip` L2413–2420 & L2459–2464）**：
   - 深色 `:root` 新增变量 `--sp-active-glow: 0 0 6px color-mix(in srgb, var(--splitter-line) 38%, transparent);`；
   - 浅色 `:root[data-scheme='light']` 新增变量 `--sp-active-glow: none;`（白底保持锐利无脏影）；
   - `.ide-splitter__grip` 的 `transition` 列表补入 `box-shadow 140ms var(--ease-fade) 0ms`；
   - `.ide-splitter:focus-visible .ide-splitter__grip, .ide-splitter.is-active .ide-splitter__grip` 补入 `box-shadow: var(--sp-active-glow);`。

### 4. 防踩坑约束
- 禁止修改任何 `.vue` / `.js` 文件，不碰 `<script setup>` 状态与事件、Monaco 实例与配置、拖拽/分屏/停靠逻辑、`v-if`/`v-show` 显隐、i18n 文案、`localStorage`/`IndexedDB` 键名、组件 `props`/`emits`。
- **绝对不要删除或重命名任何已有 CSS 变量名**；仅可调整指定变量的取值或按指令新增 `--sp-active-glow`。
- **绝对不要修改 `--island-rim: none`**（保持全站无框岛屿语言，且不要改动 `:root[data-theme='contrast']` 已有的 `--island-rim` 与 `--menu-shadow`）。
- 禁止改动 `--workspace-pad` / `--island-gap` / `--pane-gap` / `--splitter-hit` / `--splitter-track` 等几何尺寸 token，防止拖拽热区与缝宽错位。
- 禁止改动 `.monaco-editor` 相关覆盖规则、View Transitions 规则、`@media (forced-colors: active)` 块与 `prefers-reduced-motion` 块。

### 5. 给初级 Agent 的直接提示词
```text
你正在参与 Vue 3 + Vite 项目 `/Users/hejie/Code/998244353/unnamed` 的样式精细化改造。本项目无 Tailwind、无 UI 组件库，纯原生 CSS 变量架构。

【严格文件范围】
只允许修改 `/Users/hejie/Code/998244353/unnamed/src/styles/base.css`，禁止修改或新建其他任何文件。

【具体改造步骤】
1. 在 `:root` 块内（约 L605）：将 `--menu-bg: #151518;` 改为 `--menu-bg: var(--bg-raised);`。
2. 在 `:root` 块内（约 L650–654）：将 `--menu-shadow` 改为在原 4 层投影前前置一行 `inset 0 1px 0 rgba(255, 255, 255, 0.055),`，原有 4 层外投影原样保留。
3. 在 `:root[data-scheme='light']` 块内（约 L1068–1072）：将 `--menu-shadow` 改为在原 4 层投影前前置一行 `inset 0 1px 0 rgba(255, 255, 255, 0.75),`，原有 4 层外投影原样保留。
4. 修正四档边框变量顺序：
   - 在 `:root` 块内（约 L267–288）：
     `--border: rgba(255, 255, 255, 0.14);`
     `--border-soft: rgba(255, 255, 255, 0.08);`
     `--border-faint: rgba(255, 255, 255, 0.045);`
     `--border-hairline: rgba(255, 255, 255, 0.065);`
   - 在 `:root[data-scheme='light']` 块内（约 L874–891）：
     `--border: rgba(0, 0, 0, 0.15);`
     `--border-soft: rgba(0, 0, 0, 0.085);`
     `--border-faint: rgba(0, 0, 0, 0.045);`
     `--border-hairline: rgba(0, 0, 0, 0.07);`
   - 在 `:root[data-theme='contrast']` 块内（约 L1749 `--border-faint` 下方）：新增一行 `--border-hairline: #4a4a4a;`。
5. 在 `:root[data-theme='dusk']` 块内（约 L1518–1519）：将 `--bg-card: #454a63;` 改为 `--bg-card: #272732;`，将 `--bg-card-head: #40445a;` 改为 `--bg-card-head: #24242e;`。
6. 在 `.app-dialog__btn` 规则内（约 L2289）：将 `font: 500 12.5px/1 var(--font-sans, system-ui);` 改为 `font: 500 12.5px/1 var(--ui-font);`。
7. 分割条激活把柄微光：
   - 在 `:root` 块内 `--sp-neutral` 下方新增：`--sp-active-glow: 0 0 6px color-mix(in srgb, var(--splitter-line) 38%, transparent);`
   - 在 `:root[data-scheme='light']` 块内 `--sp-neutral` 下方新增：`--sp-active-glow: none;`
   - 在 `.ide-splitter__grip` 规则（约 L2413–2420）的 `transition` 列表末尾追加 `, box-shadow 140ms var(--ease-fade) 0ms`；
   - 在 `.ide-splitter:focus-visible .ide-splitter__grip, .ide-splitter.is-active .ide-splitter__grip` 规则（约 L2459–2464）内新增：`box-shadow: var(--sp-active-glow);`。

【禁止事项】
- 禁止改动任何其他文件；禁止改名或删除任何已有 CSS 变量；禁止改动 `--island-rim`、`--workspace-pad`、`--island-gap`、`--pane-gap`、`--splitter-hit`、`--splitter-track`；禁止改动 `:root[data-theme='contrast']` 原有的 `--menu-shadow`；禁止写入裸 `cubic-bezier` 或 Tailwind 类名。

【完成后自检】
1. 搜索 `--font-sans` 确认 `base.css` 中已无残留。
2. 搜索 `--border-hairline` 确认在 `:root`、`:root[data-scheme='light']`、`:root[data-theme='contrast']` 三处各有一条且数值正确。
3. 搜索 `--sp-active-glow` 确认在深色、浅色及 `.ide-splitter` 激活态三处均存在。
4. 分别在深色默认、浅色（light）、紫夜（dusk）、高对比（contrast）四套主题下目视检查：右键菜单顶沿柔和清晰、评测面板虚线“添加测试样例”边框不抢眼、拖拽分割条时把柄高亮干净、无控制台 CSS 语法错误。
```

---

## Task 02 · 标签栏分组芯片柔底化与过渡曲线收口（1 个文件 / 低风险）

### 1. 任务目标
将标签栏高饱和实底的分组芯片改造为 Linear 风格的低饱和柔底芯片，统一芯片字体变量为 `--ui-font`，并将折叠芯片竖线隐没与页签关闭淡出收口到标准 `--ease-fade` 曲线。

### 2. 精确文件范围
- 允许修改：`/Users/hejie/Code/998244353/unnamed/src/components/EditorTabs.vue`
- **禁止修改其他文件**。

### 3. 具体改造指令
仅修改 `src/components/EditorTabs.vue` 的 `<style scoped>` 区域（约 L2067–3365），全部使用现有 CSS 变量与 `color-mix`，禁止写死十六进制：

1. **分组芯片柔底化与字体修复（`.editor-tabs__chip`，约 L2992–3055）**：
   - 将 `font-family: var(--font-sans, system-ui);`（L3012）改为 `font-family: var(--ui-font);`，并补充 `font-weight: 500;`。
   - 默认深色下，将原 `background: var(--group-c); color: var(--tab-group-text);`（L3010–3011）替换为：
     ```css
     background: color-mix(in oklab, var(--group-c) 22%, var(--bg-editor-pane));
     color: color-mix(in oklab, var(--group-c) 76%, var(--text));
     box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--group-c) 34%, transparent);
     ```
   - 浅色主题覆写（在 `.editor-tabs__chip` 规则之后补充）：
     ```css
     :root[data-scheme='light'] .editor-tabs__chip {
       background: color-mix(in oklab, var(--group-c) 24%, var(--bg-panel-head));
       color: color-mix(in oklab, var(--group-c) 52%, var(--text));
       box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--group-c) 42%, transparent);
     }
     ```
   - 未命名纯色方块（`.editor-tabs__chip:not(.editor-tabs__chip--named)`，约 L3046–3048）提高色块浓度保证无字可辨：
     ```css
     .editor-tabs__chip:not(.editor-tabs__chip--named) {
       background: color-mix(in oklab, var(--group-c) 44%, var(--bg-editor-pane));
       box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--group-c) 55%, transparent);
     }

     :root[data-scheme='light'] .editor-tabs__chip:not(.editor-tabs__chip--named) {
       background: color-mix(in oklab, var(--group-c) 46%, var(--bg-panel-head));
       box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--group-c) 58%, transparent);
     }
     ```
   - 高对比主题保底（排在浅色覆写之后）：
     ```css
     :root[data-theme='contrast'] .editor-tabs__chip,
     :root[data-theme='contrast'] .editor-tabs__chip:not(.editor-tabs__chip--named) {
       background: var(--group-c);
       color: var(--tab-group-text);
       box-shadow: none;
     }
     ```
2. **折叠芯片右侧竖线同频淡出（约 L3077–3092）**：
   - 在 `.editor-tabs__chip--collapsed:not(.editor-tabs__chip--tail)::after` 中增加 `transition: opacity 120ms var(--ease-fade);`。
   - 将 `.editor-tabs__chip--collapsed.editor-tabs__chip--before-active::after` 中的 `display: none;` 改为 `opacity: 0;`（与普通页签竖线 L2678 保持同频淡出）。
3. **非激活页签点击瞬间微响应（在 `.editor-tabs__item` 悬停规则之后，约 L2480 附近）**：
   - 新增一条极轻按压文字反馈（不动底色、不动 `border-radius`、不动伪元素）：
     ```css
     .editor-tabs__item:not(.editor-tabs__item--active):not(.editor-tabs__item--dragging):active {
       color: var(--text);
     }
     ```
4. **清除关闭动画残留的裸 `ease-out`（约 L3302–3315）**：
   - `.editor-tabs__item.is-leaving .editor-tabs__content`：`transition: opacity 75ms ease-out;` → `transition: opacity 75ms var(--ease-fade);`。
   - `.editor-tabs__item.is-leaving.editor-tabs__item--active::before` 等合并规则：`transition: opacity 60ms ease-out;` → `transition: opacity 60ms var(--ease-fade);`。

### 4. 防踩坑约束
- **严禁修改 `<script setup>`（L1–1816）和 `<template>`（L1818–2065）的任何一行**；不碰 `useTabDrag`、SVG 包络线测量、分组折叠/展开、拖拽排序、`props`/`emits`、`v-if`/`v-show`、i18n 文案、持久化键名。
- 严禁修改 `.editor-tabs__item` 的 `height: 30px`、`padding: 0 6px 5px 9px`、`isolation: isolate` 及激活签 `::before`/`::after` 反圆角脚坐标。
- 严禁给 `.editor-tabs__item` 的 `transition` 恢复 `background-color` / `box-shadow` / `border-radius`（会与静态反圆角脚脱节）。
- 严禁改动任何 `:where(html.is-hoverable)` 触屏闸门，所有 `:hover` 规则必须留在原闸门内。
- 严禁改动 `.editor-tabs__chip` 的 `height: 20px`、`min-width: 20px`、`margin: 0 6px` 及 `overflow`（不能加 `overflow: hidden`），防止折叠芯片 `::after` 竖线被裁掉。
- 严禁在组件样式里写死任何十六进制颜色（`#xxx`）。

### 5. 给初级 Agent 的直接提示词
```text
你正在参与 Vue 3 + Vite 项目 `/Users/hejie/Code/998244353/unnamed` 的前端样式微调。本项目无 Tailwind、无 UI 组件库，组件样式全部为原生 scoped CSS 并消费 CSS 变量。

【严格文件范围】
只允许修改 `/Users/hejie/Code/998244353/unnamed/src/components/EditorTabs.vue` 的 `<style scoped>` 区域（约 L2067–3365）。严禁修改 `<script setup>` 和 `<template>`，禁止修改其他任何文件。

【具体改造步骤】
1. 修改 `.editor-tabs__chip`（约 L2992–3031）：
   - 将 `font-family: var(--font-sans, system-ui);` 改为 `font-family: var(--ui-font);`，并添加 `font-weight: 500;`。
   - 将 `background: var(--group-c);` 与 `color: var(--tab-group-text);` 替换为：
     `background: color-mix(in oklab, var(--group-c) 22%, var(--bg-editor-pane));`
     `color: color-mix(in oklab, var(--group-c) 76%, var(--text));`
     `box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--group-c) 34%, transparent);`
   - 在 `.editor-tabs__chip` 下方新增浅色主题覆写：
     ```css
     :root[data-scheme='light'] .editor-tabs__chip {
       background: color-mix(in oklab, var(--group-c) 24%, var(--bg-panel-head));
       color: color-mix(in oklab, var(--group-c) 52%, var(--text));
       box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--group-c) 42%, transparent);
     }
     ```
2. 修改 `.editor-tabs__chip:not(.editor-tabs__chip--named)`（约 L3046–3048），并补充浅色与高对比覆写：
   ```css
   .editor-tabs__chip:not(.editor-tabs__chip--named) {
     background: color-mix(in oklab, var(--group-c) 44%, var(--bg-editor-pane));
     box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--group-c) 55%, transparent);
   }

   :root[data-scheme='light'] .editor-tabs__chip:not(.editor-tabs__chip--named) {
     background: color-mix(in oklab, var(--group-c) 46%, var(--bg-panel-head));
     box-shadow: inset 0 0 0 1px color-mix(in oklab, var(--group-c) 58%, transparent);
   }

   :root[data-theme='contrast'] .editor-tabs__chip,
   :root[data-theme='contrast'] .editor-tabs__chip:not(.editor-tabs__chip--named) {
     background: var(--group-c);
     color: var(--tab-group-text);
     box-shadow: none;
   }
   ```
3. 在 `.editor-tabs__item` 悬停规则（约 L2474–2479）之后新增非激活签按压文字反馈：
   ```css
   .editor-tabs__item:not(.editor-tabs__item--active):not(.editor-tabs__item--dragging):active {
     color: var(--text);
   }
   ```
4. 修改折叠芯片竖线规则（约 L3077–3092）：
   - 在 `.editor-tabs__chip--collapsed:not(.editor-tabs__chip--tail)::after` 内增加 `transition: opacity 120ms var(--ease-fade);`。
   - 将 `.editor-tabs__chip--collapsed.editor-tabs__chip--before-active::after` 中的 `display: none;` 改为 `opacity: 0;`。
5. 替换关闭淡出动画的裸缓动（约 L3302–3315）：
   - `.editor-tabs__item.is-leaving .editor-tabs__content`：`transition: opacity 75ms ease-out;` → `transition: opacity 75ms var(--ease-fade);`。
   - `.editor-tabs__item.is-leaving.editor-tabs__item--active::before` 等合并选择器：`transition: opacity 60ms ease-out;` → `transition: opacity 60ms var(--ease-fade);`。

【禁止事项】
- 禁止修改 `<script setup>` 和 `<template>` 任何内容；禁止写死十六进制颜色；禁止使用 Tailwind 类名；禁止给 `.editor-tabs__item` 的 `transition` 加回 `background-color` / `border-radius` / `box-shadow`；禁止给 `.editor-tabs__chip` 加 `overflow: hidden` 或改高度/边距。

【完成后自检】
1. 确认 `<script setup>` 与 `<template>` 区域 0 行改动。
2. 在文件中搜索 `--font-sans` 与 `ease-out`，确认均为 0 匹配。
3. 在文件中搜索 `#`，确认新增代码里没有写死任何十六进制颜色。
4. 在深色默认、浅色（light）、高对比（contrast）三套主题下创建带名和无名标签页组，验证芯片可读性、折叠后竖线显隐、以及关闭页签时的流畅度。
```

---

## Task 03 · 悬浮评测岛拖拽空间感、分屏落点质感与折叠窄条微交互（2 个文件 / 低风险）

### 1. 任务目标
为悬浮评测迷你岛补齐“抓起离地”的 Z 轴投影与微抬反馈，强化分屏落点与页签插入线的视觉锚定，并清理折叠评测窄条里的重复样式与裸 `ease` 曲线。

### 2. 精确文件范围
- 允许修改：
  - `/Users/hejie/Code/998244353/unnamed/src/components/EditorPaneGrid.vue`
  - `/Users/hejie/Code/998244353/unnamed/src/components/TestsPane.vue`
- **禁止修改其他文件**。

### 3. 具体改造指令
两份文件均**只修改 `<style scoped>` 区域**，不写死十六进制：

1. **`src/components/EditorPaneGrid.vue`（`<style scoped>` L1042–1462）**：
   - **悬浮岛释放回弹补齐 `scale` 过渡（`.tests-float.is-ready`，约 L1220–1225）**：
     ```css
     .tests-float.is-ready {
       transition:
         transform 200ms var(--ease-motion),
         scale 140ms var(--ease-motion),
         box-shadow 160ms var(--ease-fade),
         opacity 140ms var(--ease-fade);
     }
     ```
   - **悬浮岛拖拽态“拎起”质感（`.tests-float.is-dragging`，约 L1249–1253）**：
     将原 `transition: none; cursor: grabbing; box-shadow: var(--shadow-float);` 改为（使用独立 `scale` 属性不与 JS 的 `transform: translate3d` 冲突；`--dialog-shadow` 在深浅主题均已校准）：
     ```css
     .tests-float.is-dragging {
       cursor: grabbing;
       scale: 1.02;
       box-shadow: var(--dialog-shadow);
       transition:
         transform 0s linear,
         scale 140ms var(--ease-motion),
         box-shadow 160ms var(--ease-fade);
     }
     ```
   - **悬浮岛拖拽微杠激活反馈（约 L1182 & L1214–1216 之后）**：
     - `.tests-float::before` 的 `transition` 补充 `background-color 140ms var(--ease-fade)`；
     - 新增拖拽中微杠点亮规则：
       ```css
       .tests-float.is-dragging::before {
         opacity: 0.65;
         background: var(--accent-text);
       }
       ```
   - **评测岛停靠落点轻内沿收口（`.editor-grid__tests-drop`，约 L1353–1399）**：
     - 在 `.editor-grid__tests-drop` 中增加 `box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent-text) 28%, transparent);`（深浅两套均自动随 `--accent-text` 适配）；
     - 在 `.editor-grid__tests-drop.is-current` 与 `.editor-grid__tests-drop.is-sidebar` 中显式补充 `box-shadow: none;`（确保“保持当前位置”与侧栏落点不画框）。
   - **跨窗格页签插入线微光（`.editor-grid__insert`，约 L1421–1428）**：
     - 增加 `box-shadow: 0 0 6px color-mix(in srgb, var(--accent) 45%, transparent);`；
     - 追加浅色压淡分支：
       ```css
       :root[data-scheme='light'] .editor-grid__insert {
         box-shadow: 0 0 4px color-mix(in srgb, var(--accent) 22%, transparent);
       }
       ```

2. **`src/components/TestsPane.vue`（`<style scoped>` L560–1287）**：
   - **删除重复空规则**：移除 L594–598 重复声明的 `.tests-pane.is-floating { background: transparent; }`（L590–592 已有完全相同的规则）。
   - **收口 3 处裸 `ease` 并补充按压微缩反馈**：
     - `.tests-rail__submit`（约 L841–843）：`transition: color 140ms var(--ease-fade), opacity 140ms var(--ease-fade), transform 100ms var(--ease-motion);`
     - `.tests-rail__run`（约 L893–896）：`transition: background-color 140ms var(--ease-fade), color 140ms var(--ease-fade), opacity 140ms var(--ease-fade), transform 100ms var(--ease-motion);`
     - `.tests-rail__case`（约 L971–973）：`transition: background-color 140ms var(--ease-fade), color 140ms var(--ease-fade), transform 100ms var(--ease-motion);`
     - 在文件末尾 `:hover` 规则之后新增按压触感：
       ```css
       .tests-rail__run:active:not(:disabled),
       .tests-rail__submit:active:not(:disabled),
       .tests-rail__case:active {
         transform: scale(0.94);
       }
       ```

### 4. 防踩坑约束
- **严禁修改两个文件的 `<script setup>` 和 `<template>` 任何一行**；不碰 `paneResize`、分屏树算法、拖拽阈值、磁吸吸附计算、`Teleport` 目标、`v-if`/`v-show`、`props`/`emits`、i18n 文案或本地存储键名。
- `EditorPaneGrid.vue` 中 `.tests-float` 的位置完全由 JS 写入 `transform: translate3d(...)`，因此拖拽抬升**必须用独立的 CSS `scale` 属性**，严禁在 `.tests-float.is-dragging` 里写 `transform: scale(...)`（会覆盖定位导致浮岛闪回左上角）。
- 严禁给 `.editor-grid__cell` 加 `box-shadow`（会在分屏缝中叠加出深色核），严禁修改 `.editor-grid__splitter` 的 `z-index` 与热区计算公式。
- `TestsPane.vue` 中严禁改动 `.tests-rail__measure` 的几何尺寸与隐藏方式、严禁去掉 `:where(html.is-hoverable)` 触屏闸门、严禁写死十六进制颜色。
- 唯一允许 `linear` 的位置是 `.tests-float.is-dragging` 的 `transform 0s linear`（原因：拖拽位移由 JS 逐帧直写，必须零延迟跟手，与 `EditorTabs.vue` 拖拽规范一致）。

### 5. 给初级 Agent 的直接提示词
```text
你正在参与 Vue 3 + Vite 项目 `/Users/hejie/Code/998244353/unnamed` 的前端微交互与空间感打磨。本项目无 Tailwind、无 UI 组件库，纯原生 scoped CSS + CSS 变量。

【严格文件范围】
只允许修改以下 2 个文件的 `<style scoped>` 区域：
1. `/Users/hejie/Code/998244353/unnamed/src/components/EditorPaneGrid.vue`（仅 L1042–1462）
2. `/Users/hejie/Code/998244353/unnamed/src/components/TestsPane.vue`（仅 L560–1287）
严禁修改这两个文件的 `<script setup>` 和 `<template>`，禁止修改其他任何文件。

【具体改造步骤】
一、修改 `src/components/EditorPaneGrid.vue` 的 `<style scoped>`：
1. 在 `.tests-float::before`（约 L1182）中，将 `transition: opacity 0.16s var(--ease-fade);` 改为 `transition: opacity 160ms var(--ease-fade), background-color 140ms var(--ease-fade);`。
2. 在 `:where(html.is-hoverable) .tests-float:hover::before`（约 L1214–1216）之后新增：
   ```css
   .tests-float.is-dragging::before {
     opacity: 0.65;
     background: var(--accent-text);
   }
   ```
3. 在 `.tests-float.is-ready`（约 L1220–1225）的 `transition` 中补入 `scale 140ms var(--ease-motion),`。
4. 将 `.tests-float.is-dragging`（约 L1249–1253）改为：
   ```css
   .tests-float.is-dragging {
     cursor: grabbing;
     scale: 1.02;
     box-shadow: var(--dialog-shadow);
     transition:
       transform 0s linear,
       scale 140ms var(--ease-motion),
       box-shadow 160ms var(--ease-fade);
   }
   ```
   （注意：必须写独立的 `scale: 1.02`，绝对不能写成 `transform: scale(1.02)`！）
5. 在 `.editor-grid__tests-drop`（约 L1353–1362）中新增 `box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent-text) 28%, transparent);`；并在 `.editor-grid__tests-drop.is-current`（约 L1388）和 `.editor-grid__tests-drop.is-sidebar`（约 L1396）中各新增 `box-shadow: none;`。
6. 在 `.editor-grid__insert`（约 L1421–1428）中新增 `box-shadow: 0 0 6px color-mix(in srgb, var(--accent) 45%, transparent);`，并在其下方新增浅色覆写：
   ```css
   :root[data-scheme='light'] .editor-grid__insert {
     box-shadow: 0 0 4px color-mix(in srgb, var(--accent) 22%, transparent);
   }
   ```

二、修改 `src/components/TestsPane.vue` 的 `<style scoped>`：
1. 删除重复的第二个 `.tests-pane.is-floating { background: transparent; }` 规则块（约 L594–598，保留前面 L590–592 那一块）。
2. 将以下三处的 `0.14s ease` 替换为标准曲线并补入 `transform` 过渡：
   - `.tests-rail__submit`（约 L841–843）：`transition: color 140ms var(--ease-fade), opacity 140ms var(--ease-fade), transform 100ms var(--ease-motion);`
   - `.tests-rail__run`（约 L893–896）：`transition: background-color 140ms var(--ease-fade), color 140ms var(--ease-fade), opacity 140ms var(--ease-fade), transform 100ms var(--ease-motion);`
   - `.tests-rail__case`（约 L971–973）：`transition: background-color 140ms var(--ease-fade), color 140ms var(--ease-fade), transform 100ms var(--ease-motion);`
3. 在 `</style>` 前新增按压回弹规则：
   ```css
   .tests-rail__run:active:not(:disabled),
   .tests-rail__submit:active:not(:disabled),
   .tests-rail__case:active {
     transform: scale(0.94);
   }
   ```

【禁止事项】
- 禁止改动任何 `<script setup>` 或 `<template>`；禁止给 `.tests-float.is-dragging` 写 `transform`；禁止给 `.editor-grid__cell` 加 `box-shadow`；禁止写死十六进制颜色；禁止使用 Tailwind 类名。

【完成后自检】
1. 确认两个文件的 `<script setup>` 与 `<template>` 均为 0 改动。
2. 在 `TestsPane.vue` 中搜索 `0.14s ease`，确认已全部清除；搜索 `.tests-pane.is-floating {`，确认只保留 1 处。
3. 在 `EditorPaneGrid.vue` 中搜索 `.tests-float.is-dragging`，确认使用的是 `scale: 1.02` 而非 `transform`。
4. 在深色与浅色主题下各测试一次：拖动悬浮评测迷你岛确认不跳回左上角且有轻微放大落影、拖动评测岛换边确认落点框干净且当前侧不画框、点击折叠窄条样例胶囊确认有按压手感。
```

---

## Task 04 · 评测卡片与判定徽标排版降噪、错例快速定位与动效统一（2 个文件 / 低风险）

### 1. 任务目标
收敛评测样例卡片过重的 `700` 双粗体排版，为 `WA / RE` 错例增加不占宽度的极细左侧定位标，补齐 `VerdictBadge` 分子/分母层次与变色过渡，并消除 `TestCaseCard` 全部裸 `ease` 曲线。

### 2. 精确文件范围
- 允许修改：
  - `/Users/hejie/Code/998244353/unnamed/src/components/TestCaseCard.vue`
  - `/Users/hejie/Code/998244353/unnamed/src/components/VerdictBadge.vue`
- **禁止修改其他文件**。

### 3. 具体改造指令
两份文件均**只修改 `<style scoped>` 区域**，不写死十六进制，深浅主题天然通过语义变量适配：

1. **`src/components/TestCaseCard.vue`（`<style scoped>` L145–572）**：
   - **标题与徽标字重降噪**：
     - `.card__title`（约 L206–208）：`font-size: 13.5px; font-weight: 700; letter-spacing: 0.1px;` → `font-size: 13px; font-weight: 600; letter-spacing: -0.01em;`。
     - `.badge`（约 L237–241）：`font-size: 12.5px; font-weight: 700; letter-spacing: 0.03em; transition: color 0.18s ease;` → `font-size: 12px; font-weight: 600; letter-spacing: 0.02em; transition: color 180ms var(--ease-fade);`。
   - **错例极细左侧定位标（仅 `failed` / `error`，不占宽度、不裁切）**：
     - 在 `.card__head`（约 L165）中增加 `position: relative;`。
     - 在 `.card__head` 规则之后新增（利用折叠箭头左侧 6.75px 净空，贴 `left: 0` 即使在 `.panel.is-pane .cases` 零左内边距下也不会被 `overflow-x: hidden` 裁切；浅色下 `--fail` `#c93c2c` 与 `--err` `#a35b00` 已独立校准）：
       ```css
       .card[data-status='failed'] .card__head::before,
       .card[data-status='error'] .card__head::before {
         content: '';
         position: absolute;
         left: 0;
         top: 50%;
         width: 2px;
         height: 14px;
         transform: translateY(-50%);
         border-radius: 999px;
         pointer-events: none;
         opacity: 0.85;
       }

       .card[data-status='failed'] .card__head::before {
         background: var(--fail);
       }

       .card[data-status='error'] .card__head::before {
         background: var(--err);
       }
       ```
   - **全部裸 `ease` 收口到 `--ease-fade` / `--ease-motion`**：
     - `.card`（L156）：`transition: opacity 180ms var(--ease-fade);`
     - `.icon-btn`（L312）：`transition: background-color 150ms var(--ease-fade), color 150ms var(--ease-fade), transform 100ms var(--ease-motion);`
     - `.icon-btn.icon-btn--danger`（L343）：`transition: background-color 150ms var(--ease-fade), color 150ms var(--ease-fade), opacity 150ms var(--ease-fade), transform 100ms var(--ease-motion);`
     - `.icon-btn--toggle`（L422）：`transition: color 150ms var(--ease-fade);`
     - `.icon-btn--toggle svg`（L455）：`transition: transform 180ms var(--ease-motion);`
     - `.card__fold`（L471）：`transition: grid-template-rows 200ms var(--ease-motion);`
     - `.card__fold > .card__body`（L496）：`transition: visibility 0s linear, padding 200ms var(--ease-motion);`（`visibility 0s linear` 原样保留，仅替换 `padding` 缓动）
     - `.card__fold.is-collapsed > .card__body`（L503）：`transition: visibility 0s linear 200ms, padding 200ms var(--ease-motion);`
   - **头栏动作钮按压微缩反馈（约 L410 之后新增）**：
     ```css
     .icon-btn--run:not([aria-disabled='true']):active,
     .icon-btn--danger:not(:disabled):active {
       transform: scale(0.94);
     }
     ```

2. **`src/components/VerdictBadge.vue`（`<style scoped>` L47–131）**：
   - `.verdict__num`（约 L99–102）：将 `font-weight: 500;` 提半档至 `font-weight: 600;`（与分母 `400` 拉开更利落的精密层次），并补入 `transition: color 180ms var(--ease-fade);`。
   - `.verdict__label`（约 L123–130）：补入 `transition: color 180ms var(--ease-fade);`。
   - 深浅两套主题均通过既有 `--v-tone` + `color-mix(in srgb, var(--v-tone) 78%, var(--text))` 自动成立。

### 4. 防踩坑约束
- **严禁修改两个文件的 `<script setup>` 和 `<template>` 任何一行**；不碰 `props`/`emits`、`toggleCollapse`、`requestRun`、`v-if`/`v-show`、i18n 文案、本地存储键名。
- **严禁给 `.badge[data-status='running']` 或 `.verdict[data-tone='info']` 加回任何 `infinite` 呼吸/闪烁动画**（会导致多条用例同步闪烁，属于项目明确禁止项）。
- **严禁给 `.badge` 或 `.verdict` 加回背景色块、圆角胶囊或边框**（保持 Typographic Status 纯文字判定语言）。
- 严禁改动 `.card__head` 的 `padding: 2px 8px 2px 0` 与 `.icon-btn--toggle` 的负外边距算式，以及末尾 `@container` 断点规则，确保 22px 左轨对齐不被破坏。
- 严禁改动 `:where(html.is-hoverable)` 触屏闸门与 `.icon-btn--danger` 的非悬停设备常亮兜底规则。

### 5. 给初级 Agent 的直接提示词
```text
你正在参与 Vue 3 + Vite 项目 `/Users/hejie/Code/998244353/unnamed` 的评测反馈样式优化。本项目无 Tailwind、无 UI 组件库，全部使用原生 scoped CSS 与全局 CSS 变量。

【严格文件范围】
只允许修改以下 2 个文件的 `<style scoped>` 区域：
1. `/Users/hejie/Code/998244353/unnamed/src/components/TestCaseCard.vue`（仅 L145–572）
2. `/Users/hejie/Code/998244353/unnamed/src/components/VerdictBadge.vue`（仅 L47–131）
严禁修改两个文件的 `<script setup>` 与 `<template>`，禁止修改其他任何文件。

【具体改造步骤】
一、修改 `src/components/TestCaseCard.vue` 的 `<style scoped>`：
1. 在 `.card__head`（约 L165）中增加 `position: relative;`，并在 `.card__head` 规则之后新增错例极细左侧定位标：
   ```css
   .card[data-status='failed'] .card__head::before,
   .card[data-status='error'] .card__head::before {
     content: '';
     position: absolute;
     left: 0;
     top: 50%;
     width: 2px;
     height: 14px;
     transform: translateY(-50%);
     border-radius: 999px;
     pointer-events: none;
     opacity: 0.85;
   }

   .card[data-status='failed'] .card__head::before {
     background: var(--fail);
   }

   .card[data-status='error'] .card__head::before {
     background: var(--err);
   }
   ```
2. 在 `.card__title`（约 L206–208）中：将 `font-size: 13.5px; font-weight: 700; letter-spacing: 0.1px;` 改为 `font-size: 13px; font-weight: 600; letter-spacing: -0.01em;`。
3. 在 `.badge`（约 L237–241）中：将 `font-size: 12.5px; font-weight: 700; letter-spacing: 0.03em;` 改为 `font-size: 12px; font-weight: 600; letter-spacing: 0.02em;`，并将 `transition: color 0.18s ease;` 改为 `transition: color 180ms var(--ease-fade);`。
4. 替换以下所有裸 `ease` 曲线：
   - `.card`（约 L156）：`transition: opacity 180ms var(--ease-fade);`
   - `.icon-btn`（约 L312）：`transition: background-color 150ms var(--ease-fade), color 150ms var(--ease-fade), transform 100ms var(--ease-motion);`
   - `.icon-btn.icon-btn--danger`（约 L343）：`transition: background-color 150ms var(--ease-fade), color 150ms var(--ease-fade), opacity 150ms var(--ease-fade), transform 100ms var(--ease-motion);`
   - `.icon-btn--toggle`（约 L422）：`transition: color 150ms var(--ease-fade);`
   - `.icon-btn--toggle svg`（约 L455）：`transition: transform 180ms var(--ease-motion);`
   - `.card__fold`（约 L471）：`transition: grid-template-rows 200ms var(--ease-motion);`
   - `.card__fold > .card__body`（约 L496）：`transition: visibility 0s linear, padding 200ms var(--ease-motion);`
   - `.card__fold.is-collapsed > .card__body`（约 L503）：`transition: visibility 0s linear 200ms, padding 200ms var(--ease-motion);`
5. 在 `.icon-btn--run:focus-visible`（约 L410）之后新增：
   ```css
   .icon-btn--run:not([aria-disabled='true']):active,
   .icon-btn--danger:not(:disabled):active {
     transform: scale(0.94);
   }
   ```

二、修改 `src/components/VerdictBadge.vue` 的 `<style scoped>`：
1. 在 `.verdict__num`（约 L99–102）中：将 `font-weight: 500;` 改为 `font-weight: 600;`，并新增 `transition: color 180ms var(--ease-fade);`。
2. 在 `.verdict__label`（约 L123–130）中：新增 `transition: color 180ms var(--ease-fade);`。

【禁止事项】
- 禁止修改 `<script setup>` 与 `<template>`；禁止给 `running` 状态加任何闪烁或 `infinite` 动画；禁止给 `.badge` 或 `.verdict` 加背景色或边框；禁止修改 `.card__head` 的 `padding` 或 `.icon-btn--toggle` 的负外边距；禁止写死十六进制颜色或使用 Tailwind 类名。

【完成后自检】
1. 确认两个文件的 `<script setup>` 与 `<template>` 均为 0 改动。
2. 在 `TestCaseCard.vue` 中搜索 ` ease`，确认不再存在裸 `ease`。
3. 分别在深色与浅色主题下运行样例，核对：AC 卡片无左侧竖标，WA / RE 卡片标题最左端有 2px 细竖标且不遮挡折叠箭头，折叠/展开卡片动画顺滑无抖动，页头 VerdictBadge 分子清晰略重于分母。
```

---

## Task 05 · `LoadingSpinner` 双轨圆头精密升级与 `AppTooltip` 浮层显影打磨（2 个文件 / 中低风险）

### 1. 任务目标
将 `LoadingSpinner` 从有 45° 斜切毛刺的 CSS `border` 缺口环升级为圆头双轨矢量 SVG，同时消除 `AppTooltip` 的小数像素字号并补上微浮入场动效。

### 2. 精确文件范围
- 允许修改：
  - `/Users/hejie/Code/998244353/unnamed/src/components/LoadingSpinner.vue`
  - `/Users/hejie/Code/998244353/unnamed/src/components/AppTooltip.vue`
- **禁止修改其他文件**。

### 3. 具体改造指令
两组件均纯消费 `currentColor` 或既有 `--tooltip-*` 变量，深浅两套与全部 10 套主题自动成立，禁止写死十六进制：

1. **`src/components/LoadingSpinner.vue`（保留原 `<script setup>` 与根 `<span class="loading-spinner">` 不动，仅在 L15–19 的 `<span>` 内放入轻量 `<svg>` 并更新 `<style scoped>`）**：
   - `<template>`（L14–20，不改变根标签 `span.loading-spinner`、不改变 `:style` 与 `aria-hidden`）：
     ```html
     <template>
       <span
         class="loading-spinner"
         :style="{ '--spinner-size': `${size}px` }"
         aria-hidden="true"
       >
         <svg class="loading-spinner__svg" viewBox="0 0 16 16" fill="none">
           <circle class="loading-spinner__track" cx="8" cy="8" r="6" />
           <circle class="loading-spinner__arc" cx="8" cy="8" r="6" />
         </svg>
       </span>
     </template>
     ```
   - `<style scoped>`（L22–48）：
     ```css
     .loading-spinner {
       display: inline-flex;
       align-items: center;
       justify-content: center;
       flex: 0 0 auto;
       width: var(--spinner-size);
       height: var(--spinner-size);
       vertical-align: -0.1em;
     }

     .loading-spinner__svg {
       display: block;
       width: 100%;
       height: 100%;
     }

     .loading-spinner__track,
     .loading-spinner__arc {
       stroke: currentColor;
       stroke-width: 1.85;
     }

     .loading-spinner__track {
       opacity: 0.2;
     }

     .loading-spinner__arc {
       opacity: 0.88;
       stroke-linecap: round;
       stroke-dasharray: 24 14;
       transform-origin: 8px 8px;
     }

     /* 例外说明：连续等待旋转环必须用 linear 匀速旋转，用变速曲线会出现停顿卡顿感 */
     @media (prefers-reduced-motion: no-preference) {
       .loading-spinner__arc {
         animation: loading-spinner-spin 0.75s linear infinite;
       }
     }

     @keyframes loading-spinner-spin {
       to {
         transform: rotate(360deg);
       }
     }
     ```

2. **`src/components/AppTooltip.vue`（仅修改 `<style scoped>` L214–259，严禁改动 `<script setup>` 与 `<template>`）**：
   - `.app-tip`（约 L219–239）：
     - `padding: calc(5px * var(--menu-scale)) calc(10px * var(--menu-scale));` → `padding: 5px 9px;`
     - `font-size: calc(13px * var(--menu-scale));`（11.96px 小数发虚）→ `font-size: 12px;`
     - `line-height: 1.45;` → `line-height: 1.4;`
     - 增加初始微位移 `transform: translateY(2px);`
     - 将 `transition: opacity 0.12s ease;` 改为：
       `transition: opacity 130ms var(--ease-fade), transform 140ms var(--ease-motion);`
   - `.app-tip.is-ready`（约 L241–243）：
     ```css
     .app-tip.is-ready {
       opacity: 1;
       transform: translateY(0);
     }
     ```
   - `.app-tip--code`（约 L248–258）：
     - 将 `padding: calc(6px * var(--menu-scale)) calc(11px * var(--menu-scale));` 改为 `padding: 6px 10px;`（其余等宽字号与折行规则原样保留）。

### 4. 防踩坑约束
- **严禁修改两个文件的 `<script setup>`**：`LoadingSpinner.vue` 的 `size` prop 默认值与类型不得改变；`AppTooltip.vue` 的 `props`（`text`/`delay`/`gap`/`placement`/`code`）、`place()` 坐标计算、`isHoverable()` 触屏防残留逻辑、window 事件监听、`Teleport to="body"` 与模板结构（L188–212）绝对不能动。
- `LoadingSpinner.vue` 的 `<template>` 必须保留原 `<span class="loading-spinner" :style="{ '--spinner-size': `${size}px` }" aria-hidden="true">` 根节点，不绑定任何事件，只在内部加入 4 行静态 `<svg>`。
- `AppTooltip.vue` 不得修改 `--tooltip-bg` / `--tooltip-text` / `--tooltip-shadow` / `--tooltip-backdrop` 的引用关系，不得增加 `border`（保持与右键菜单同族的无边框浮层），不得删除 `pointer-events: none` 与 `z-index: 160`。
- 不碰 Monaco 实例、拖拽/分屏/停靠、i18n 文案、本地存储键名；不写死十六进制颜色、不使用 Tailwind 类名。

### 5. 给初级 Agent 的直接提示词
```text
你正在参与 Vue 3 + Vite 项目 `/Users/hejie/Code/998244353/unnamed` 的基础反馈组件视觉精修。本项目无 Tailwind、无 UI 组件库，样式为原生 scoped CSS + CSS 变量。

【严格文件范围】
只允许修改以下 2 个文件：
1. `/Users/hejie/Code/998244353/unnamed/src/components/LoadingSpinner.vue`
2. `/Users/hejie/Code/998244353/unnamed/src/components/AppTooltip.vue`
禁止修改其他任何文件。

【具体改造步骤】
一、修改 `src/components/LoadingSpinner.vue`（严禁修改 `<script setup>` L1–12）：
1. 保持原根元素 `<span class="loading-spinner" :style="{ '--spinner-size': \`${size}px\` }" aria-hidden="true">` 不变，仅在其内部加入双圆 SVG：
   ```html
   <template>
     <span
       class="loading-spinner"
       :style="{ '--spinner-size': `${size}px` }"
       aria-hidden="true"
     >
       <svg class="loading-spinner__svg" viewBox="0 0 16 16" fill="none">
         <circle class="loading-spinner__track" cx="8" cy="8" r="6" />
         <circle class="loading-spinner__arc" cx="8" cy="8" r="6" />
       </svg>
     </span>
   </template>
   ```
2. 将 `<style scoped>` 替换为：
   ```css
   .loading-spinner {
     display: inline-flex;
     align-items: center;
     justify-content: center;
     flex: 0 0 auto;
     width: var(--spinner-size);
     height: var(--spinner-size);
     vertical-align: -0.1em;
   }

   .loading-spinner__svg {
     display: block;
     width: 100%;
     height: 100%;
   }

   .loading-spinner__track,
   .loading-spinner__arc {
     stroke: currentColor;
     stroke-width: 1.85;
   }

   .loading-spinner__track {
     opacity: 0.2;
   }

   .loading-spinner__arc {
     opacity: 0.88;
     stroke-linecap: round;
     stroke-dasharray: 24 14;
     transform-origin: 8px 8px;
   }

   @media (prefers-reduced-motion: no-preference) {
     .loading-spinner__arc {
       animation: loading-spinner-spin 0.75s linear infinite;
     }
   }

   @keyframes loading-spinner-spin {
     to {
       transform: rotate(360deg);
     }
   }
   ```

二、仅修改 `src/components/AppTooltip.vue` 的 `<style scoped>`（严禁修改 `<script setup>` L1–186 与 `<template>` L188–212）：
1. 在 `.app-tip`（约 L219–239）中做以下 5 处替换/新增：
   - `padding: calc(5px * var(--menu-scale)) calc(10px * var(--menu-scale));` → `padding: 5px 9px;`
   - `font-size: calc(13px * var(--menu-scale));` → `font-size: 12px;`
   - `line-height: 1.45;` → `line-height: 1.4;`
   - 新增 `transform: translateY(2px);`
   - `transition: opacity 0.12s ease;` → `transition: opacity 130ms var(--ease-fade), transform 140ms var(--ease-motion);`
2. 在 `.app-tip.is-ready`（约 L241–243）中补充 `transform: translateY(0);`。
3. 在 `.app-tip--code`（约 L248–258）中将 `padding: calc(6px * var(--menu-scale)) calc(11px * var(--menu-scale));` 改为 `padding: 6px 10px;`。

【禁止事项】
- 禁止修改 `LoadingSpinner.vue` 的 `<script setup>` 和 `AppTooltip.vue` 的 `<script setup>` / `<template>`；禁止改动 `AppTooltip` 的 `--tooltip-*` 颜色变量、定位逻辑、`z-index: 160`、`pointer-events: none`；禁止写死十六进制颜色或使用 Tailwind 类名。

【完成后自检】
1. 确认 `LoadingSpinner.vue` 的 `<script setup>` 与 `AppTooltip.vue` 的 `<script setup>`、`<template>` 均为 0 改动。
2. 在 `AppTooltip.vue` 中搜索 `ease` 确认无裸 `ease` 残留，确认 `.app-tip` 字号为 `12px`。
3. 分别在深色与浅色主题下验证：点击“运行全部”时 `VerdictBadge` 左侧转圈为圆头双轨无斜切毛刺且垂直居中；悬停评测面板按钮时 `AppTooltip` 气泡文字清晰并带极轻上浮淡入，滚动或移出时正常消失。
```
