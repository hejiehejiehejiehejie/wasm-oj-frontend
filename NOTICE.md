# 第三方开源组件致谢（NOTICE）

本站（松果 Acorn，仓库 `wasm-oj-frontend`）自己写的只有界面、交互与判题逻辑；能跑起来靠的是一批开源项目。
这份文件是**第三方组件的唯一清单**，目的有两个：**致谢**，以及在分发时**保留各项目要求的版权与许可声明**。

面向用户的精简版在 `guide.html` 的「致谢与开源许可」一节，**完整版（就是本文件）会自动生成成站点上的 `notice.html`**（`npm run notice`，那一页从 `guide.html` 链接过去）；**以本文件为准**。

英文版是 `NOTICE.en.md` → `notice.en.html`（同样从 `guide.en.html` 链接过去）。**两份源文件之间没有自动同步**：章节与表格行逐条对应，改一份就要手改另一份。

## 维护约定

- 改 `package.json`（增删依赖 / 升级大版本）、换 `public/wasm/` 下的工具链目录、换 `public/md/` 下的渲染运行时（跟着 katex / marked 的版本走）、换 `public/extension/` 里的扩展包、换 `public/fonts/` 下的内置字体 —— 五件事任一发生，都要回来同步这份文件。
- **版本号一律实机核出来，不要凭记忆手写**（末尾附了核对命令）。
- 站点是公开部署的，产物里带着别人的代码，所以这份清单不是「本地备忘」，是分发义务的一部分。
- 本文件只列**别人的**项目。本仓库自己目前没有 `LICENSE` 文件（即默认「保留所有权利」），这不影响上面那些第三方许可的义务，但若将来要开源本站代码，需要另做决定。

> 最后核对：**2026-11-03**（换扩展包 → `cc-for-web-2.71.2.zip`。**修「一键提交停在提交页」**：Codeforces 把提交按钮的解禁改成了异步 —— 题目下拉框的 change 处理器（2026-11-03 的提交页里叫 `updateProblemLockInfo`）先 `POST /data/problemLock`，**在回调里**才 `removeAttr("disabled")`；扩展此前选完题 50ms 就点按钮，点在仍为灰色的按钮上（`click()` 是空操作），页面既不跳转也不报错，后台白等 20 秒后误报「拒收」。现在先等按钮真的可点（最长 4 秒，小于后台 8 秒回执超时）再回执并点击；一直不解禁（如题目被锁）按 `rejected` 收尾。依据 contest/2272 的真实提交页源码核对。清单**一条未改**，API `permissions`、`host_permissions` 195 条、`content_scripts` 5 条全部不变，依赖与包内第三方组件的版本、许可**未变**）。
>
> 此前核对：**2026-11-03**（换扩展包 → `cc-for-web-2.71.1.zip`。只修两处**真实榜单页面上的解析错误**：① 好友榜的名次格是 `2 (1236)` 两段（`好友内第 2 · 总榜第 1236`），旧实现只取第一个数，「我的名次」于是显示成「第 2」；现在优先取括号里的总榜名次，合并榜兜底页的单个数字照旧。② 榜单表头不在 `<thead>` 里（整张表只有一个 tbody、第一行是 `<th>`），只认 thead 会让逐题格一个都读不到；现在按「第一行带 `<th>` 的那一行」取列位。两处都用 2278 的真实页面抓出并复核。清单**一条未改**，API `permissions`、`host_permissions` 195 条、`content_scripts` 5 条全部不变，依赖与包内第三方组件的版本、许可**未变**）。
>
> 此前核对：**2026-11-03**（换扩展包 → `cc-for-web-2.71.0.zip`。**开过 VP 之后，这一场在站内要像正式参赛一样**：① **VP 发现** —— CF 的 `contest.list` 从不反映 VP，只有登录态的 `/contests` 页「Recent virt. contests」侧栏知道，扩展现在把那一栏读回来（`cp-contest-states-result` 多带 `virtuals`，每场只含 id / 名称 / 开始时刻）；开始时刻优先取条目的 `countdown` 倒计时（页面不给绝对时刻时），否则按页面 `meta[name="utc_offset"]` 把 `Nov/03/2026 01:55` 这类页面时刻换算成绝对毫秒。站点据此把这一场摆到 VP 开始的那一刻、开赛前锁住题面与榜单。② **非正式行详情** —— 新能力 `contest-unofficial-row`，`cp-unofficial-rank-result` 的名次行多带 `score` 与 `cells`（`A` / `B` / `C`… 各题状态串，按榜单表头的列位映射，`Hacks` / `Penalty` 这类列不误认成题号），站点据此在榜上单独摆出用户自己那一行。信任边界不变：只回枚举、数字与短文本，不读 cookie、不回传页面内容。清单**一条未改**，API `permissions`、`host_permissions` 195 条、`content_scripts` 5 条全部不变，依赖与包内第三方组件的版本、许可**未变**）。
>
> 此前核对：**2026-11-03**（换扩展包 → `cc-for-web-2.70.0.zip`。**开 VP 的两处修正**：① 旧实现把「个人 / 队伍」两颗单选都派发一次 `change`，CF 的报名脚本按「刚触发的那一颗」缓存身份、于是误判为「队伍」，提交时弹「Please, choose the team」、表单根本没发出去；现在只在勾选状态真的变化时才派发。② VP 表单本来就有开始时间两格（`startDay` / `startTime`，默认现在），站点的确认卡片把它摆了出来、随 `startAt` 一起下发，扩展按 CF 自己的格式 `MMM/DD/YYYY` + `HH:mm` 写入并同步 `clientTimezoneOffset`；新能力 `contest-virtual-start-time`，老扩展下这一行不出现。清单**一条未改**，API `permissions`、`host_permissions` 195 条、`content_scripts` 5 条全部不变，依赖与包内第三方组件的版本、许可**未变**）。
>
> 此前核对：**2026-10-28**（换扩展包 → `cc-for-web-2.68.1.zip`。**装上 / 重载扩展后不再需要刷新页面**：内容脚本只在页面加载那一刻注入，所以页面开在扩展装上之前的那些标签页里没有桥，网站探活永远没人接、界面停在「未检测到」。扩展现在在后台每次启动时（装上、更新、在扩展管理页点「重新加载」都会走到）按 manifest 里桥那一条的 `matches` 查一遍已打开的标签页，给它们补注入一份 `js/bridge.js`；桥自带幂等标记（同一个隔离世界里只注册一次监听），重复注入是空操作。清单**一条未改**（`scripting` 权限与站点 host 权限本来就有），API `permissions`、`host_permissions` 195 条、`content_scripts` 5 条全部不变，依赖与包内第三方组件的版本、许可**未变**）。
>
> 此前核对：**2026-10-26**（换扩展包 → `cc-for-web-2.68.0.zip`。**比赛核心功能**：扩展新增 `contest-schedule` / `contest-register` / `contest-virtual` / `contest-unofficial` 四项能力与 `cp-contest-states` / `cp-register` / `cp-start-virtual` / `cp-unofficial-rank` 四对跨仓消息 —— 读 `/contests` 列表上每一场的报名状态、在用户确认后替其报名或开一场虚拟参赛（只提交这一次表单，绝不自动重放）、以及读好友榜（拿不到时退到合并榜第一页）得出含非正式参赛者的名次。信任边界与其它动作一致：只回状态枚举、原因枚举与名次数字，不读 cookie、不回传页面内容，且只在用户显式点按时发生。清单随之变化：`host_permissions` 190 → 195、`content_scripts` 4 → 5（多出的一条注入 `/contests`、`/contestRegistration` 与三种榜单页），API `permissions` 一条未新增。依赖与包内第三方组件的版本、许可**未变**）。
>
> 此前核对：**2026-10-24**（换扩展包 → `cc-for-web-2.67.4.zip`。**判定为非 AC 时保留提交页**：扩展以前在判定落定后一律关掉自己开的那个 Codeforces 标签页；现在只有 AC 才关，WA / TLE / MLE / RE / CE 等会把那一页导航到这条提交的详情页并切到前台，方便用户直接看失败测试点与编译错误。依赖、清单与 API `permissions` 均未动，包内第三方组件的版本与许可**未变**）。
>
> 此前核对：**2026-10-23**（换扩展包 → `cc-for-web-2.67.3.zip`。**修「填好了却不提交」**：Codeforces 的提交按钮在服务端就渲染成 `disabled`，只有题目下拉框的 `change` 事件会解禁它；扩展此前只改 `.value`、不派发事件，点的是灰按钮（`click()` 是空操作），20 秒后误报「Codeforces 拒绝了这次提交」。现在选题目 / 选编译器都派发 `change`。真页面实测：全新提交页按扩展时序提交，#395709826 → `Accepted`（46 ms）。依赖、清单与 API `permissions` 均未动）。
>
> 此前核对：**2026-10-23**（换扩展包 → `cc-for-web-2.67.2.zip`。**修正一键提交在真页面上的源码框选择器**：Codeforces 的源码文本域叫 `source`（`#sourceCodeTextarea`，被 Ace 编辑器盖住），`sourceFile` 是旁边的文件上传框；此前按 `textarea[name="sourceFile"]` 找，真页面上永远落空，用户看到的就是「提交页认不出来」。本轮在登录态的真实页面上核对了表单结构，并真实提交一次（Educational Round 148 A 题，#395707398，`Accepted`）。依赖未动（仍与下一条相同：108 包 / 32 生产 / 76 开发），清单与 API `permissions` 一条未动，包内第三方组件的版本与许可**未变**）。
>
> 此前核对：**2026-10-23**（新增一条**运行时**依赖 `canvas-confetti` 1.9.4（ISC）—— 一次评测全部样例通过时、在样例面板里飘落的彩带，随主包分发；画面落在样例面板自己那块 canvas 上、跑在主线程（**不用它的 worker 模式**）。版本与许可由 `node_modules/canvas-confetti/package.json` 实读，不是照写。依赖条数按同日 `package-lock.json` 重核：`lockfileVersion: 3`，共 **108** 个包 —— **32** 条生产、**76** 条开发；下面 2026-09-30 那条记的 94 / 30 / 64 是那天的读数，此后陆续加了 `@tauri-apps/api` 等，**以本条为准**）。
>
> 此前核对：**2026-10-23**（换扩展包 → `cc-for-web-2.67.1.zip`。当日补丁，修一键提交的三处：① 新建标签页在导航真正开始前就可能报 `complete`（那会儿还是 `about:blank`），扩展因此过早去问内容脚本、页面没应答，最终误报「提交页认不出来」—— 现在要等落在真文档（http / https）上才算加载完成；② 页面上找不到提交表单时**保留并亮出那一页**（和未登录一样），留着改版 / 重定向的现场；③ 把 Cloudflare 人机验证页从「认不出来」里分出来，单报 `challenge` —— 判据取自验证页自己的标记（`cf-chl-widget-*`、`window._cf_chl_opt`、标题里的「请稍候 / Just a moment」），站点会提示用户去打开的页面里完成验证。清单与 API `permissions` 一条未动，包内第三方组件的版本与许可**未变**）。
>
> 此前核对：**2026-10-23**（换扩展包 → `cc-for-web-2.67.0.zip`。本次是**一键提交到 Codeforces**：新增 `submit-code` 能力与 `cp-submit` / `cp-submit-result` / `cp-submit-status` 三条跨仓消息 —— 用户在本站样例面板点那颗提交按钮（或按快捷键）时，扩展把当前编辑器正文填进 Codeforces 的提交页并点提交，随后在 `/my` 页上轮询判定、逐次推回本站。信任边界与验证码代填一致：只往提交框里写源码、不读 cookie、不回传页面内容，且只在用户显式点按时发生一次。清单随之变化：`host_permissions` 184 → 190、`content_scripts` 3 → 4（多出的一条注入 Codeforces 的 `contest` / `gym` / `group` 提交页与「我的提交」页），API `permissions` 一条未新增。属于行为/清单改动而非依赖变动，包内第三方组件的版本与许可**未变**）。
>
> 此前核对：**2026-10-11**（换扩展包 → `cc-for-web-2.66.4.zip`。本次两项行为改动，都是云同步登录的便利：① **验证码代填** —— 用户在本站点那颗按钮时，扩展去 Codeforces 的 Social 设置页把本站取到的码写进 Last name 并提交（只写这一格，不读 cookie、不读凭据）；② **登录态预检** —— 扩展在本地比对本浏览器登录的 handle 与用户填的是否一致，只回 `match` / `mismatch` / `not-logged-in` / `unknown` 四个枚举、**绝不回用户名**。清单随之变化：`host_permissions` 183 → 184、`content_scripts` 2 → 3（多出的一条只注入 `https://codeforces.com/settings/social*`），API `permissions` 一条未新增。属于行为/清单改动而非依赖变动，包内第三方组件的版本与许可**未变**）。
>
> 此前二次核对：**2026-10-10**（换扩展包 → `cc-for-web-2.66.3.zip`。三项行为改动：① 扩展开始支持 **Firefox for Android**（manifest 增加 `gecko_android`、下限 142），并修复后台脚本在安卓上的两处致命崩溃（`contextMenus` / `commands` 命名空间在安卓端不存在，原代码在模块求值时抛 TypeError 导致整个后台失效，安卓上表现为网站「未检测到插件」、抓题无反应——已在真机 Firefox 143 实测通过）；② 题目**来源**站点注入范围改由 parser 注册表自动推导，`host_permissions` 与自动解析脚本的范围随之扩大（6 条 → 183 条 / 2 条 → 182 条）；③ Firefox 端 manifest 描述加注「Fork of Competitive Companion, now also working on Firefox for Android.」。三项都属于行为/清单改动而非依赖变动，包内第三方组件的版本与许可**未变**）。
>
> 此前三次核对：**2026-10-02**（代码区新增三款内置等宽字体：JetBrains Mono 2.211 / Fira Code 5.002 / Cascadia Code 2407.024，源文件落在 `public/fonts/`。**只取 latin 子集的 woff2（Regular + Bold，合计 149KB）**，来自 [@fontsource](https://github.com/fontsource/fontsource) 5.3.0 的构建产物，上游均为 **OFL-1.1**。版本号按字体内部的真实版本核出 —— fontsource 的包偏旧，例如 Fira Code 上游 6.2 而包内是 5.002，按上游 release 号写文件名就会记错。属于新增素材而非依赖变动，`package.json` 与运行时清单**未变**）。
>
> 此前四次核对：**2026-10-01**（同日两次换扩展包：先 → `cc-for-web-2.66.1.zip`（行为改动同上一条，握手消息名去 `cph-` 前缀），随即 → `cc-for-web-2.66.2.zip`（行为改动：「样例待抓名单」机制整体移除 —— 扩展不再保存名单，改成用户打开题目页时由扩展现场问网页「这道题在工作区里且样例为空吗」（新消息 `cp-query-need` / `cp-need-answer`，见 `src/composables/useCompanionBridge.js`），要抓才抓；跨仓契约，必须与本站同版发布）。两次都属于行为改动而非依赖变动，包内第三方组件的版本与许可**未变**）。
>
> 此前五次核对：**2026-10-01**（换扩展包 → `cc-for-web-2.66.0.zip`。唯一的改动是插件与网页之间的握手消息名去掉 `cph-` 前缀、统一成 `cp-`（跨仓契约，见 `src/composables/useCompanionBridge.js`），属于行为改动而非依赖变动，包内第三方组件的版本与许可**未变**）。
>
> 此前六次核对：**2026-09-30**（同日两件事：① 换扩展包 → `cc-for-web-2.65.3.zip`，行为改动是「可在本站设置页直接切换投递目标」，包内第三方组件的版本与许可**未变**；
> ② 题解功能上线，新增自托管的 Markdown / LaTeX 渲染运行时 `public/md/`（KaTeX 0.18.9 + marked 14.0.0），并因此把 `marked` / `dompurify` / `katex` 提为本站的**直接依赖**。
> 依赖清单按同一天的 `package-lock.json` 重核：`lockfileVersion: 3`，共 **94** 条依赖：**30** 条生产、**64** 条开发）。

---

## 一、站点运行时依赖（随产物分发）

| 组件 | 版本 | 许可 | 用途 |
| --- | --- | --- | --- |
| [Vue](https://github.com/vuejs/core) | 3.5.42 | MIT | 整个界面的框架 |
| [Monaco Editor](https://github.com/microsoft/monaco-editor) | 0.56.0 | MIT | 代码编辑器（VS Code 的编辑器内核） |
| ├─ [marked](https://github.com/markedjs/marked) | 14.0.0 | MIT | Monaco 的传递依赖（Markdown 渲染） |
| └─ [DOMPurify](https://github.com/cure53/DOMPurify) | 3.4.8 | **MPL-2.0 OR Apache-2.0**（双许可） | Monaco 的传递依赖（HTML 净化）。**这是本站唯一一个非宽松许可的运行时依赖** |
| [KaTeX](https://github.com/KaTeX/KaTeX) | 0.18.9 | MIT | 题解的 LaTeX 公式渲染。**不在主包里**，只在 `public/md/` 按需下载（见 2.2） |
| [@runno/wasi](https://github.com/taybenlor/runno) | 0.10.0 | MIT | 本地沙箱的 WASI 运行时：起实例、喂 stdin、`kill()`（TLE 靠它） |
| [canvas-confetti](https://github.com/catdad/canvas-confetti) | 1.9.4 | ISC | 全部样例通过时的彩带庆祝。随主包分发：画面落在样例面板自己那块 canvas 上（由 `TestPanel.vue` 摆放，`position: absolute; inset: 0; pointer-events: none`），**刻意不用它的 Web Worker 模式**（`useWorker: false`，理由见 `src/services/confetti.js`）；系统开启「减弱动态效果」时不出动画 |

题解功能（2026-09-30 上线）把上面那两条 Monaco 的传递依赖也提成了**本站的直接依赖**：`mdRenderer.js` 直接 `import` DOMPurify（本来就随 Monaco 进主包），marked 则除了 Monaco 拉进主包的那一份之外，还在 `public/md/` 里自托管一份按需下载。已实测（在主包 `dist/assets/main-*.js` 里搜）：
`DOMPurify` ✓、`marked` ✓（Monaco 依赖树那一份）、`katex` ✗（主包里只有「katex」字样的文案与文件名）。
所以「按需下载」不等于「没下载过的用户外壳里一份 marked 都没有」—— **marked 早在主包里了**；`public/md/` 那一份是为了让渲染器与站点版本对齐，同时把 katex 整个挡在首屏之外。

`package-lock.json` 里那 32 条「生产依赖」的其余部分（`@vue/compiler-*`、`@babel/*`、`entities`、`postcss`、`magic-string`、`source-map-js`、`estree-walker`、`csstype`、`nanoid`、`picocolors` 等）是 Vue 的编译器链，只在**构建期**使用，不进产物。

## 二、自托管运行时（`public/` 下，都只在用户点过「下载」之后才进浏览器）

两处共同点：资产都来自上游，按上游许可随文件一并分发（`public/md/` 那份由 `scripts/prepare-md-runtime.mjs` 从 `node_modules` 抄出来；C++ 工具链由 `scripts/wasm-core/` 从 LLVM 23.1.0 源码编出，**没有改动上游代码**），并且都**不在 Service Worker 的预缓存清单里** —— 没点过下载的用户，外壳里一份都没有。

### 2.1 本地沙箱工具链（`public/wasm/`，现役档约 23MB）

站点当前只加载 `23.1.0/` 这一档。三件资产都是 `.br`：brotli 是**传输编码**，由浏览器网络栈按 `Content-Encoding: br` 透明解压，所以文件名带着 `.br` 也没关系。`8.0.1/`（约 50MB）仍留在仓库里，只作**部署回退**用 —— 没有任何代码会选它（口径见 `HANDOFF.md` §22.4）。

| 组件 | 版本 | 许可 | 落点与用途 |
| --- | --- | --- | --- |
| [LLVM / clang](https://github.com/llvm/llvm-project) | 23.1.0 | Apache-2.0 WITH LLVM-exception | `public/wasm/23.1.0/clang.wasm.br`（13.6MB）—— 本地编译 C++。由 `scripts/wasm-core/build.mjs` 从 `llvmorg-23.1.0` 源码编到 `wasm32-wasip1` |
| [LLVM lld](https://github.com/llvm/llvm-project)（wasm-ld） | 23.1.0 | Apache-2.0 WITH LLVM-exception | `public/wasm/23.1.0/wasm-ld.wasm.br`（8.1MB）—— 链接。同一份源码编出，运行时加 `-flavor wasm` |
| [wasi-libc](https://github.com/WebAssembly/wasi-libc) | 取自 wasi-sdk 34.0 | Apache-2.0 WITH LLVM-exception | `sys23-fs.tar.br`（1.54MB，解包 1385 个文件）里的 `sys/lib/wasm32-wasip1/` 下 `libc.a`、`libm.a`、`libpthread.a`、`libdl.a`、`librt.a`、`libutil.a`、`libxnet.a`、`libcrypt.a`、`libresolv.a`、`libwasi-emulated-*.a`、`crt1-command.o` —— C 标准库与启动代码 |
| [libc++ / libc++abi](https://github.com/llvm/llvm-project) | wasi-sdk 34.0 的 `eh` 变体 | MIT（University of Illinois / NCSA 系） | 同上 tar 里的 `sys/lib/wasm32-wasip1/eh/libc++.a`、`libc++abi.a`、`libunwind.a` —— C++ 标准库（异常版，`try` / `catch` 靠它）；头在 `sys/include/wasm32-wasip1/eh/c++/v1` |
| [compiler-rt](https://github.com/llvm/llvm-project) | 随上述 LLVM 23 | Apache-2.0 WITH LLVM-exception | 同上 tar 里的 `sys/lib/clang/23/lib/wasm32-unknown-wasip1/libclang_rt.builtins.a` —— 编译器运行时内建函数 |
| [CPython](https://github.com/python/cpython) | 3.11.3 | PSF License | `public/wasm/python-3.11.3/python.wasm` + `python-fs.tar.gz` —— 本地跑 Python。wasm32-wasi 构建，标准库在 `usr/local/lib/python311.zip`；构建同样取自 runno 的 `langs/` |

- **sysroot 是子集，不是整份**：从 wasi-sdk 34 的全量 sysroot（约 416MB）按「浏览器里编 C++20 竞赛代码」裁到 1.54MB。裁剪口径写在 `scripts/wasm-core/pack-sysroot.mjs` 的文件头：丢掉 `noeh` 与 `__cxx03`、另外三个 target 的头、全部 `.so`、以及绝大多数 clang intrinsic 头，归档一律 `llvm-strip --strip-debug`。改裁剪清单时那份文件头就是要一起改的唯一说明。
- **回退档 `8.0.1/`**：clang 8.0.1、wasm-ld 8.0.1 与 `clang-fs.tar.gz`（合计约 50MB），预编译产物出自 [binji/wasm-clang](https://github.com/binji/wasm-clang)，经 runno 的 `langs/` 分发，许可同上。只在「线上出问题、把部署整档退回上一版」时才会被加载 —— 站点自己不会挑它。

### 2.2 题解渲染运行时（`public/md/`，约 578KB）

题解的 Markdown 解析与 LaTeX 公式渲染走的也是同一条「按需下载」的路（`src/services/mdRuntime.js`）：下载前只有一句提示，下载后落进 Cache Storage 的 `cp-md-runtime`，设置页「本地运行环境」里可以连同缓存与浏览器上的全局变量一起卸载。

| 组件 | 版本 | 许可 | 落点与用途 |
| --- | --- | --- | --- |
| [KaTeX](https://github.com/KaTeX/KaTeX) | 0.18.9 | MIT | `katex.min.js` + `katex.min.css` + `fonts/KaTeX_*.woff2`（20 个字重）—— 体积的大头 |
| [marked](https://github.com/markedjs/marked) | 14.0.0 | MIT | `marked.min.js` —— Markdown 解析（与第一节里主包中的那一份同版本） |

- **只留 woff2**：KaTeX 的 CSS 同时引 woff / ttf 两套回退，全拷是 1.1MB，woff2 一共 296KB，所以脚本把回退项裁掉了（改完会断言没有残留）。
- `public/md/assets.json` 是下载清单的**唯一出处**（`{ katex, marked, bytes, assets[] }`，由脚本写入），所以版本号不必在这里手抄——但本文件的规矩是「实机核出来」，所以上表仍以 `public/md/assets.json` 为准。

## 三、界面素材

| 素材 | 许可 | 出处 |
| --- | --- | --- |
| seti-ui 的 `icons/cpp.svg` | MIT | [jesseweed/seti-ui](https://github.com/jesseweed/seti-ui)（VS Code 默认文件图标主题，字形 `\E01A`）。用在 `src/components/AppIcon.vue` 的 `SOLID_PATHS.cpp`，文件内注释已记出处 |
| 内置代码字体 [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) 2.211 / [Fira Code](https://github.com/tonsky/FiraCode) 5.002 / [Cascadia Code](https://github.com/microsoft/cascadia-code) 2407.024 | **OFL-1.1**（三款各自随附 SIL OFL，再分发允许） | `public/fonts/*.woff2`，**latin 子集 + Regular/Bold 各一份**（6 个文件 149KB），取自 [@fontsource](https://github.com/fontsource/fontsource) 5.3.0 的构建产物；`src/styles/fonts.css` 里的 `@font-face` 是唯一声明处。文件名带的是字体**内部**的真实版本号，不是上游 release 号 |
| 内置界面字体 [Inter](https://github.com/rsms/inter) 4.001（Variable） | **OFL-1.1**（SIL OFL，再分发允许） | `public/fonts/inter-latin-opsz-4.001.woff2`，**latin 子集可变字体（wght 100–900 + opsz 光学尺寸双轴，71KB）**，取自 [@fontsource-variable/inter](https://github.com/fontsource/fontsource) 5.3.0 的构建产物；在 `src/styles/fonts.css` 声明为 `'Inter Web'` 并挂到 `--ui-font` 首位，中文仍由系统原生字体兜底 |

- 其余图标（`play` / `gear` / `files` / `cases` / `file-plus` / `folder-plus` / `python` 等）都是本站自绘的内联 SVG，形状参考 lucide 的 24×24 描边风格，**没有引入图标依赖**。
- 界面西文与数字由自托管的 `Inter Web` 统一跨端渲染，中文仍全部走系统原生字体栈（`-apple-system` / PingFang SC / Microsoft YaHei / …），**没有**引入中文字体包或外部 CDN webfont。
- **代码区是例外**：上表那三款等宽字体是自托管的，但**只在用户于「设置 › 编辑器 › 字体」里选中时才下载**（不选的人一个字节都不下）；也不进 Service Worker 的预缓存清单，靠首次使用的缓存策略落进外壳桶 —— 所以文件名必须带版本号，同名覆盖会让老用户永远吃旧文件。
- PWA 图标（`public/icons/*.png`）、`favicon.svg`、`og-cover.png` 均为本站自制。
- ⚠️ **待确认**：`SOLID_PATHS.python` 那枚 Python 双蛇标志在代码里**没有写出处**（形状与 simple-icons 的 Python 标志一致）。谁加的、从哪儿取的，确认后再往本表补一行。

## 四、浏览器扩展 CC for Web

安装包由本站分发（`public/extension/cc-for-web-<版本>.zip`，当前 **2.68.1**；2026-10-28 换版：后台每次启动时给已打开的目标网站标签页补注入桥接脚本，装上 / 重载扩展后不必刷新页面（清单一条未改）；此前 2026-10-26 换版：报名状态、报名 / 虚拟参赛与非正式名次（`host_permissions` 190 → 195、`content_scripts` 4 → 5）；此前 2026-10-24 换版：判定为非 AC 时保留提交页并导航到详情页，只有 AC 才关；再此前 2026-10-23 换版（先修源码框选择器 —— 真页面叫 `source`、`sourceFile` 是文件上传框；再修提交按钮解禁 —— 题目下拉框必须派发 `change`，按钮才会从 `disabled` 变可点；另修新建标签页的空白页竞态、找不到提交表单时保留那一页，并把 Cloudflare 人机验证页单报为 `challenge`），行为改动是**一键提交到 Codeforces** —— 用户点样例面板页脚那颗提交按钮（或按快捷键）时，扩展把当前编辑器正文填进 Codeforces 的提交页并点提交，随后在 `/my` 页上轮询判定推回本站（只写提交框、不读 cookie、不回传页面内容，且只在用户显式点按时发生；`host_permissions` 也因此 184 → 190、`content_scripts` 3 → 4）；包里第三方组件的版本与上表一致），源码在另一个仓库（`CC-for-Web`）。

| 组件 | 版本 | 许可 | 说明 |
| --- | --- | --- | --- |
| [Competitive Companion](https://github.com/jmerle/competitive-companion) | 上游主版本 2.x | MIT（© 2017 Jasper van Merle） | 本项目的改造版（改名 CC for Web、改为同时向网页与本机 IDE 工具投递）。zip 内附上游 `LICENSE` |
| [jszip](https://github.com/Stuk/jszip) | 3.10.1 | **MIT OR GPL-3.0-or-later**（双许可，本项目按 MIT 一支使用） | 扩展运行时 |
| [pdfjs-dist](https://github.com/mozilla/pdf.js) | 4.2.67 | Apache-2.0 | 扩展运行时（PDF 题面） |
| [nanobar](https://github.com/jacoborus/nanobar) | 0.4.2 | MIT | 扩展运行时 |
| [snarkdown](https://github.com/developit/snarkdown) | 2.0.0 | MIT | 扩展运行时 |
| [p-limit](https://github.com/sindresorhus/p-limit) | 7.3.0 | MIT | 扩展运行时 |
| [cyrillic-to-translit-js](https://github.com/gerigo/cyrillic-to-translit-js) | 3.2.1 | MIT | 扩展运行时 |

以上都被打进 `js/content.js`（约 2MB），随扩展包分发。

## 五、构建期工具（不进产物，一并致谢）

| 组件 | 版本 | 许可 | 用途 |
| --- | --- | --- | --- |
| [Vite](https://github.com/vitejs/vite) | 8.3.0 | MIT | 构建与 dev server |
| [Rolldown](https://github.com/rolldown/rolldown) | 1.2.8 | MIT | Vite 8 的打包内核 |
| [Lightning CSS](https://github.com/parcel-bundler/lightningcss) | 1.33.0 | MPL-2.0 | CSS 处理 |
| [@vitejs/plugin-vue](https://github.com/vitejs/vite-plugin-vue) | 6.0.9 | MIT | SFC 编译 |
| [PostCSS](https://github.com/postcss/postcss) + [postcss-pxtorem](https://github.com/cuth/postcss-pxtorem) | 8.5.28 / 6.1.0 | MIT | 全局界面缩放的 px→rem 转换 |
| [puppeteer-core](https://github.com/puppeteer/puppeteer) | 25.11.0 | Apache-2.0 | 无头回归脚本（`npm run verify`） |
| [Binaryen](https://github.com/WebAssembly/binaryen) | 132.0.0 | Apache-2.0 | `npm run wasm:opt`（当前结论是不用跑） |

## 六、外部评测服务（本仓库**不含**其代码）

这两者是本站**通过 HTTP 对接**的外部服务，服务端要你自己部署；本站只实现协议客户端，没有复制或链接它们的代码。

| 服务 | 许可 | 说明 |
| --- | --- | --- |
| [Piston](https://github.com/engineer-man/piston) | MIT | 默认引擎，推荐 `docker run -p 2000:2000 ghcr.io/piston-cli/piston:stable` |
| [Judge0](https://github.com/judge0/judge0) | **GPL-3.0** | 可选引擎。GPL 的义务跟着它的服务端走，与本站前端无关；但**若将来把 Judge0 的代码搬进本项目**，许可就变了，届时必须重新评估 |

## 七、许可全文在哪

- **npm 包**：`node_modules/<包名>/LICENSE*`；归属（生产 / 开发）看 `package-lock.json`。
- **工具链二进制**：见第二节表格里对应的上游仓库（LLVM / wasi-libc / CPython / runno）。
- **自托管的渲染运行时**：本质是 npm 包里的 `dist` 产物被抄了一份（KaTeX / marked），所以许可全文同样看 `node_modules/<包名>/LICENSE*`。
- **扩展**：`public/extension/cc-for-web-<版本>.zip` 里的 `LICENSE`。

## 附：怎么重新核对这份清单

```bash
# 1) 直接依赖
cat package.json

# 2) 全部依赖的版本与许可证（区分生产 / 开发）
node -e "const l=require('./package-lock.json');for(const [k,v] of Object.entries(l.packages))if(k)console.log((v.dev?'dev ':'prd ')+k.replace('node_modules/','')+' '+v.version+' '+(v.license||'?'))"

# 3) 工具链版本（实测串，不是靠目录名猜。产物是 brotli，先解压再找）
node -e "const z=require('node:zlib'),fs=require('node:fs');const s=z.brotliDecompressSync(fs.readFileSync('public/wasm/23.1.0/clang.wasm.br')).toString('latin1');console.log([...new Set(s.match(/LLVM[0-9][^\x00]{0,10}/g)||[])])"
#    → [ 'LLVM23.1.0' ]；版本钉子在 scripts/wasm-core/versions.json（含源码 tar 的 sha256）
LC_ALL=C grep -a -o -E "3\.11\.[0-9]+" public/wasm/python-3.11.3/python.wasm | sort -u

# 4) sysroot 里到底有哪些库（确认 wasi-libc / libc++ / compiler-rt 的落点）
node -e "process.stdout.write(require('node:zlib').brotliDecompressSync(require('node:fs').readFileSync('public/wasm/23.1.0/sys23-fs.tar.br')))" | tar tf - | grep "sys/lib/"

# 5) 产物里是否真的带上了某个依赖（注意：katex / marked 走的是按需下载，主包里搜不到库本身）
grep -l DOMPurify dist/assets/*.js
grep -c "marked" dist/assets/main-*.js

# 6) 题解渲染运行时的版本与字节数
cat public/md/assets.json
```

> 改完这份清单，做两件事：跑 `npm run notice` 把站点上的 `notice.html` 与 `notice.en.html` 重新生成一遍（不跑就是过期页面，`node scripts/render-notice.mjs --check` 能查出来），
> 再看一眼 `guide.html` 的「致谢与开源许可」一节是否还说得通——那边是给用户看的精简版。**别忘了同步改 `NOTICE.en.md`（英文版是人工对应的，没有自动同步）。**
