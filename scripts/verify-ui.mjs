import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import puppeteer from 'puppeteer-core'

// 一条命令跑完整回归：自检 Monaco 是否真的挂载、布局对调是否只靠 CSS、
// 偏好是否持久化、分隔条拖拽、以及运行全部测试的真实结果。
const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
]
const CHROME = process.env.CHROME_PATH ?? CHROME_CANDIDATES[0]

/**
 * 让系统分配一个空闲端口。
 *
 * 这里原来是写死的 5199 配 `--strictPort` —— 后果是「开发者自己开着 npm run dev」时
 * 回归必定以 `dev server 意外退出 code=1` 收场，还得手动 `VERIFY_PORT=xxxx` 绕开。
 * 端口是环境噪音，不该让用脚本的人去记这件事。
 */
async function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(() => resolve(port))
    })
  })
}

// 显式给了 VERIFY_PORT 就照用（想看现场时有用），否则自己挑一个空的
const PORT = Number(process.env.VERIFY_PORT ?? 0) || (await freePort())
const APP_URL = `http://localhost:${PORT}/`
const ROOT = new URL('../', import.meta.url).pathname
const SHOTS = process.env.SHOT_DIR ?? ROOT

const server = spawn(
  process.execPath,
  [`${ROOT}node_modules/vite/bin/vite.js`, 'dev', '--port', String(PORT), '--strictPort'],
  { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] },
)

function waitForServer() {
  return new Promise((resolve, reject) => {
    const onData = (chunk) => {
      if (String(chunk).includes('Local')) {
        cleanup()
        resolve()
      }
    }
    const onExit = (code) => {
      cleanup()
      reject(new Error(`dev server 意外退出 code=${code}`))
    }
    function cleanup() {
      server.stdout.off('data', onData)
      server.off('exit', onExit)
    }
    server.stdout.on('data', onData)
    server.once('exit', onExit)
    setTimeout(() => {
      cleanup()
      reject(new Error('dev server 启动超时'))
    }, 30000).unref()
  })
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// 单击分隔条 = 折叠 / 展开（**宽屏专属**：窄屏 2026-10-13 起把这个入口去掉了，
// `stop()` 里先 `if (isNarrowLayout()) return`；本脚本跑在 1680 桌面档，不受影响）。
// App.vue 在 pointerup 上认这件事，不看原生 click
// （pointerdown 里的 preventDefault 会抑制兼容鼠标事件，各浏览器补不补回 click 并不一致），
// 所以要合成 pointerdown + 冒泡到 window 的 pointerup，且中间不带位移（位移超 10px 算拖拽）。
const clickSplitter = (page) =>
  page.evaluate(() => {
    const splitter = document.querySelector('.splitter')
    const opts = { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse' }
    splitter.dispatchEvent(new PointerEvent('pointerdown', opts))
    window.dispatchEvent(new PointerEvent('pointerup', opts))
  })

// 快捷键里的主修饰键：macOS 是 ⌘、其他平台是 Ctrl（与 useShortcutManager 的 IS_MAC 同口径）
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

// 当前可见的那个面板的 data-panel（'explorer' | 'tests' | ''）
const visiblePanelId = (page) =>
  page.evaluate(
    () =>
      [...document.querySelectorAll('.sidebar__panel')].find(
        (el) => el.getClientRects().length > 0,
      )?.dataset.panel ?? '',
  )

/**
 * 侧栏是否折叠。
 *
 * 不能用 `getClientRects().length === 0`：2026-10-10 起折叠态**不摘节点**，
 * `.pane--tests` 收成 1px 留在排版里（View Transitions 快照与 syncSidebarPin 都靠它），
 * 只把内层 `visibility/opacity` 归零（见 App.vue 的 `.pane--tests.is-collapsed`）。
 * 所以那条判据恒为假、E / G / H 会集体误报。判据只认 `.is-collapsed`。
 */
const panelCollapsed = (page) =>
  page.evaluate(() => Boolean(document.querySelector('.pane--tests')?.classList.contains('is-collapsed')))

/** 侧栏是否展开（与 panelCollapsed 同一口径；宽度 > 1 只是防御性双保险） */
const panelExpanded = (page) =>
  page.evaluate(() => {
    const pane = document.querySelector('.pane--tests')
    return Boolean(pane) && !pane.classList.contains('is-collapsed') && pane.getBoundingClientRect().width > 1
  })

/** 侧栏被折叠时先展开：E 失败会把侧栏留在收起态，F 的 showPanel 找不到可见面板。 */
const ensurePanelExpanded = async (page) => {
  if (await panelCollapsed(page)) {
    await clickSplitter(page)
    await wait(350)
  }
}

const probe = (page) =>
  page.evaluate(() => {
    const rect = (selector) => {
      const el = document.querySelector(selector)
      if (!el) return null
      const box = el.getBoundingClientRect()
      return { x: Math.round(box.x), w: Math.round(box.width) }
    }
    const text = (selector) => document.querySelector(selector)?.textContent.trim() ?? null
    // 偏好一律以 JSON 形式落在 localStorage（读出来是 '"left"' 这种带引号的字符串），
    // 不解析就永远比不中 'left' —— 这一条曾让 B / C 长期误报
    const stored = (key) => {
      try {
        return JSON.parse(localStorage.getItem(key))
      } catch {
        return null
      }
    }
    // .minimap 节点是常驻 DOM 的：Monaco 靠把宽度压到 0 来隐藏它，而不是移除节点。
    // 所以「可见性」只能看渲染宽度，看节点存在与否恒为真。
    const minimapWidth = Math.round(document.querySelector('.minimap')?.getBoundingClientRect().width ?? 0)
    // 「资源管理器 / 评测样例」的面板可见性用 getClientRects 判（computed display 会误报）。
    const visiblePanel = () =>
      [...document.querySelectorAll('.sidebar__panel')].find((el) => el.getClientRects().length > 0)
    // 页头切换器全站只有一份（2026-10-11 上提到 Sidebar 的共享页头），直接在页头作用域里读
    const sidebarHead = () => document.querySelector('.sidebar__head')
    // 页头上可点的控件：胶囊那颗 toggle（`.sidebar-switcher__pill`）+ 设置那颗。
    // ⚠️ 必须按**可见性**过滤（`getClientRects`，与上面 visiblePanel 同一口径）：
    // 2026-10-13 起页头里还挂着窄屏底部那条那颗「收起侧栏」箭头（同一个 `__tab` 外观类），
    // 它在本脚本的桌面宽度下是 `display: none`，但 `querySelectorAll` 照样拿得到它 ——
    // 不过滤的话 A 组那条精确清单会凭空多一项、整组变红。
    // 这个清单的语义本来就是「眼前看得见的控件」，函数名里的 visible 也该落实在这里。
    const visibleSwitcherTabs = () => [
      ...(sidebarHead()?.querySelectorAll('.sidebar-switcher__pill, .sidebar-switcher__tab') ?? []),
    ].filter((el) => el.getClientRects().length > 0)
    // 胶囊里的两段：纯视觉指示，不可点，所以按它们自己的标记读「哪一段亮着」
    const visibleSegs = () => [...(sidebarHead()?.querySelectorAll('.sidebar-switcher__seg') ?? [])]
    return {
      // 顶栏已在 2026-09 整体删除（设置入口搬进侧栏页头、运行按钮搬进编辑器页签栏），
      // 这里守的是「它真的不回来了」以及工作区仍然贴顶
      topbarPresent: !!document.querySelector('.topbar'),
      workspaceTop: Math.round(document.querySelector('.workspace').getBoundingClientRect().top),
      flexDirection: getComputedStyle(document.querySelector('.workspace')).flexDirection,
      editorPane: rect('.pane--editor'),
      testsPane: rect('.pane--tests'),
      minimapVisible: minimapWidth > 0,
      minimapWidth,
      editorText: document.querySelector('.view-lines')?.textContent ?? '',
      codeLineCount: document.querySelectorAll('.view-line').length,
      cardCount: document.querySelectorAll('.card').length,
      stdinBoxes: document.querySelectorAll('.card textarea.ta').length,
      readonlyOuts: document.querySelectorAll('.card pre.out').length,
      verdict: text('.verdict'),
      // 列表模式是 .badge；分项标签模式把判定码叠印在 .tab__stamp 上（无 .card）。
      badges: [...document.querySelectorAll('.badge, .tab__stamp')].map((el) =>
        el.textContent.trim(),
      ),
      outputs: [...document.querySelectorAll('.card pre.out')].map((el) => el.textContent.trim().slice(0, 60)),
      hints: [...document.querySelectorAll('.card .hint')].map((el) => el.textContent.trim()),
      metrics: [...document.querySelectorAll('.card .metric')].map((el) => el.textContent.trim()),
      horizontalScroll: document.documentElement.scrollWidth > window.innerWidth + 1,
      storedPanel: stored('cp.panelPosition'),
      storedShare: stored('cp.editorShare'),
      // 页头控件的 aria-label：胶囊那颗写的是「将要去的那一个」，设置那颗恒定
      sidebarTabs: visibleSwitcherTabs().map((el) => el.getAttribute('aria-label')),
      // 胶囊里被填亮的那一段。这条守的是「胶囊真的把当前面板画出来了」——
      // 早先那颗动作钮没有这个信号。读 data-current 而不是 class：class 是样式，
      // 这里要的是「哪一段被标记成当前」，换个样式名就不该让断言红。
      sidebarSegActive: visibleSegs()
        .filter((el) => el.dataset.current === 'true')
        .map((el) => el.dataset.panel),
      // 「现在停在哪个面板」认 .sidebar__panel 的 data-panel：比从 class 反推稳。
      sidebarPanel: visiblePanel()?.dataset.panel ?? '',
    }
  })

// 切到指定面板：整枚胶囊是一颗 toggle（2026-09-28 定稿），点它一次就是「翻到另一个」。
// 所以只有两个面板时这一下必然到位；先判当前面板是不是目标，是就不点（否则会翻过头）。
// 注意必须把 page 当参数传进来：const page 在下面的 try {} 块里，模块级函数引用不到它。
const showPanel = (page, id) =>
  page.evaluate((target) => {
    const panel = [...document.querySelectorAll('.sidebar__panel')].find(
      (el) => el.getClientRects().length > 0,
    )
    if (!panel || panel.dataset.panel === target) return
    document.querySelector('.sidebar__head .sidebar-switcher__pill')?.click()
  }, id)

// 主修饰键 + 一个键码。题解那 14 条格式键与几条全局键同键，所以按下之前
// 必须知道焦点在哪，见 focusEditor。
const pressMod = async (page, code) => {
  await page.keyboard.down(MOD)
  await page.keyboard.press(code)
  await page.keyboard.up(MOD)
  await wait(150)
}

/**
 * 把焦点确定地送进 Monaco。
 * 题解那 14 条（⌘B / ⌘⇧E …）与全局的「收侧栏」「翻面板」同键，App.vue 的让路判据
 * 正是「焦点在不在编辑器里」—— 靠上一步顺手留下的焦点太看运气，这里显式点一把。
 */
const focusEditor = (page) =>
  page.evaluate(async () => {
    const { monaco } = await import('/src/monaco-setup.js')
    monaco.editor.getEditors()[0]?.focus()
  })

/**
 * 活跃 model 的全文。VFS 的 model uri 是 `vfs://file/<uuid>`，认不出文件名，
 * 所以不问「哪个文件」只问「这个编辑器现在挂着什么」——本应用只有一个编辑器组。
 */
const editorValue = (page) =>
  page.evaluate(async () => {
    const { monaco } = await import('/src/monaco-setup.js')
    return monaco.editor.getEditors()[0]?.getValue() ?? ''
  })

const results = []
const logs = []

function record(name, ok, detail) {
  results.push({ step: name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${JSON.stringify(detail).slice(0, 460)}`)
}

async function step(name, fn) {
  try {
    await fn()
  } catch (error) {
    record(name, false, { error: String(error?.message ?? error).slice(0, 300) })
    throw error
  }
}

/* ---------------------------------------------------------------------------
 * 窄屏冒烟（Step 0 护栏）：另开一页手机形态，验证外壳在 390×844 下能起来。
 *
 * 与下面 J / K 两组的分工：**这一组是门禁**，只验「窄屏能起来、首屏画得出来、控制台干净」；
 * J / K 是既有的深场景（抽屉几何 / 题解换行 / 入口禁用 / 齿轮直达），各自另开 context，
 * 不受这里影响。Step 1 / Step 2 的新断言按标记追加在本函数内部。
 *
 * 为什么不是 `browser.newPage()`：`newPage` 用的是**默认 context**，localStorage 与 IndexedDB
 * 都跟桌面 A–H 那一页共用（`cp.panelPosition`、H 建的 `notes.md` 都在里面），量到的是
 * 「被桌面污染过的窄屏」。独立 context 才真正隔离；进页之后再 clear 一遍并 reload，
 * 保证每次都是从空存档冷启动（与用户第一次用手机打开一致）。
 *
 * 视口按真机给：isMobile + hasTouch + dpr2 —— `pointer: coarse` 与 2 倍像素比会影响触控热区
 * 和 1px 边框的取整，只改宽度测不到这些。判据仍只认 `html.is-narrow` 这一个类。
 * ------------------------------------------------------------------------- */
async function verifyNarrowSmoke(browser, url) {
  const context = await browser.createBrowserContext()
  const page = await context.newPage()
  const pageErrors = []

  try {
    await page.setViewport({
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    })
    page.on('console', (msg) => {
      if (msg.type() === 'error' || msg.type() === 'warning') {
        logs.push(`[narrow-${msg.type()}] ${String(msg.text()).slice(0, 200)}`)
      }
    })
    page.on('pageerror', (err) => {
      const message = String(err.message).slice(0, 240)
      pageErrors.push(message)
      logs.push(`[narrow-pageerror] ${message}`)
    })

    // ---- 落地 → 清空 localStorage → reload ----
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await page.evaluate(() => localStorage.clear())
    // 面板先种成收起：下面 Step 1 那条「点 explorer → 抽屉展开」只有在收起态才成立
    // （空存档的默认值是展开，点一下反而会把它关掉）。与 J 组的播种同一口径，存 JSON。
    await page.evaluate(() => {
      localStorage.setItem('cp.panelVisible', JSON.stringify(false))
      localStorage.setItem('cp.sidebarTab', JSON.stringify('explorer'))
    })
    // 只统计 reload 之后那一发的 uncaught：首次落地读的是被清掉之前的存档，不算基线
    pageErrors.length = 0
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 })
    await page.waitForSelector('.monaco-editor', { visible: true, timeout: 40000 })
    await page.waitForFunction(
      () => document.documentElement.classList.contains('is-narrow'),
      { timeout: 20000 },
    )
    await page.waitForFunction(() => document.querySelectorAll('.view-line').length > 3, {
      timeout: 40000,
    })
    await wait(400)

    // ---- 基础基线 ----
    const baseline = await page.evaluate(() => {
      const bar = document.querySelector('.activity-bar')
      const pane = document.querySelector('.pane--tests')
      const barBox = bar?.getBoundingClientRect() ?? null
      const paneBox = pane?.getBoundingClientRect() ?? null
      return {
        narrow: document.documentElement.classList.contains('is-narrow'),
        width: window.innerWidth,
        height: window.innerHeight,
        dpr: window.devicePixelRatio,
        // 面板种成收起 → 窄屏首屏是「只有图标栏」的折叠态
        barRendered: !!barBox && barBox.width > 0 && barBox.height > 0,
        drawerRendered: !!paneBox && paneBox.width > 0 && paneBox.height > 0,
        drawerOpen: !!pane && !pane.classList.contains('is-collapsed'),
        editorRendered:
          (document.querySelector('.pane--editor')?.getBoundingClientRect().width ?? 0) > 0,
        horizontalScroll: document.documentElement.scrollWidth > window.innerWidth + 1,
      }
    })
    await page.screenshot({
      path: `${SHOTS}cp-12-narrow-smoke.png`,
      captureBeyondViewport: false,
    })

    record(
      'J0. 窄屏冒烟基线（390×844）：is-narrow / 首屏渲染 / 无 pageerror',
      baseline.narrow &&
        baseline.width === 390 &&
        (baseline.barRendered || baseline.drawerRendered) &&
        baseline.editorRendered &&
        !baseline.horizontalScroll &&
        pageErrors.length === 0,
      { ...baseline, pageErrors },
    )

    // [STEP1_ASSERTIONS] 底栏常驻不变形 · 抽屉收口为文件树 · 评测直连底部岛
    //
    // 三条断言各自压着一个具体回归：
    //   a) 图标栏在**收起态**就该在（改造前它等同于「侧栏收起时才出现」）；
    //   b) 展开抽屉之后它还在、且 4 颗按钮的横坐标一动不动（改造前整条让位、底排变形）；
    //   c) 抽屉开着时点评测：抽屉自动收、底部岛出来、抽屉里**不出现**评测页；
    //   d) 再点一次：岛关掉。
    const barRects = () =>
      page.evaluate(() => {
        // 胶囊里只数**画得出来**的按钮：独立「组件」格在窄屏 display:none（节点还在 DOM），
        // 必须按 getClientRects 过滤 —— 胶囊里恰好 3 颗（文件 / 评测 / ···）
        const items = [...document.querySelectorAll('.activity-bar__item')].filter(
          (el) => el.getClientRects().length > 0,
        )
        const bar = document.querySelector('.activity-bar')
        const barBox = bar?.getBoundingClientRect() ?? null
        const barSt = bar ? getComputedStyle(bar) : null
        const editor = document.querySelector('.pane--editor')?.getBoundingClientRect() ?? null
        const workspace = document.querySelector('.workspace')?.getBoundingClientRect() ?? null
        const divider = document.querySelector('.activity-bar__divider')
        return {
          visible: !!bar && bar.getClientRects().length > 0 && (barBox?.height ?? 0) >= 40,
          xs: items.map((el) => Math.round(el.getBoundingClientRect().x)),
          ids: items.map((el) => el.dataset.panel ?? 'menu'),
          // 窄屏短标签（explorerShort / testsShort =「文件 / 评测」）
          labels: items.map(
            (el) => el.querySelector('.activity-bar__label')?.textContent.trim() ?? '',
          ),
          barZ: barSt?.zIndex ?? '',
          // 悬浮胶囊本体（2026-12-12 全屏画布重构）：几何 / 材质 / 水平居中
          bar:
            barBox && barSt
              ? {
                  h: Math.round(barBox.height),
                  w: Math.round(barBox.width),
                  radius: parseFloat(barSt.borderTopLeftRadius),
                  bg: barSt.backgroundColor,
                  border: `${barSt.borderTopWidth} ${barSt.borderTopStyle}`,
                  backdrop: barSt.backdropFilter,
                  centerX: Math.round((barBox.left + barBox.width / 2) * 10) / 10,
                  viewportCenter: Math.round((window.innerWidth / 2) * 10) / 10,
                  top: Math.round(barBox.top),
                  bottom: Math.round(barBox.bottom),
                }
              : null,
          // 细竖分割线（文件 / 评测 ｜ ···），仅窄屏可见
          dividerVisible: !!divider && divider.getClientRects().length > 0,
          // 独立「组件」格必须整颗隐藏（display:none，不进布局）
          compHidden: (() => {
            const el = document.querySelector('.activity-bar__item--comp')
            return !!el && el.getClientRects().length === 0
          })(),
          // 全屏画布：编辑区上下沿都贴 .workspace 的 padding box（gap = --workspace-pad 8）
          editor:
            editor && workspace
              ? {
                  topGap: Math.round(editor.top - workspace.top),
                  bottomGap: Math.round(workspace.bottom - editor.bottom),
                }
              : null,
        }
      })

    const stepA = await barRects()
    stepA.drawerOpen = await page.evaluate(
      () => !document.querySelector('.pane--tests')?.classList.contains('is-collapsed'),
    )

    // ---- b) 点 explorer：抽屉展开，但底栏不许动 ----
    // 翻面那一帧把入场动画的现场抓下来存到 window 上（is-narrow-opening 类 + 计算样式）：
    // 动画只有 0.22s，等下面的 wait(500) 跑完类已经被摘了，事后量不到 —— 必须在这一帧抓。
    await page.evaluate(() =>
      document.querySelector('.activity-bar__item[data-panel="explorer"]')?.click(),
    )
    await page.waitForFunction(() => {
      const pane = document.querySelector('.pane--tests')
      if (!pane || pane.classList.contains('is-collapsed')) return false
      const st = getComputedStyle(pane)
      window.__drawerAnim = {
        // 类必须是 JS 挂上去的（togglePanel 直切打点），而不是样式表裸挂在展开态上
        // —— 后者会在每次进页面时凭空播一遍（见 App.vue markDrawerOpening 的注释）
        cls: pane.classList.contains('is-narrow-opening'),
        name: st.animationName,
        duration: st.animationDuration,
      }
      return true
    }, { timeout: 10000 })
    await wait(500)
    const stepB = await barRects()
    Object.assign(
      stepB,
      await page.evaluate(() => {
        const box = (sel) => document.querySelector(sel)?.getBoundingClientRect() ?? null
        const switcher = document.querySelector('.sidebar__switcher')
        const pane = box('.pane--tests')
        const panel = document.querySelector('.sidebar__panel[data-panel="explorer"]')
        // 窄屏抽屉**没有标题栏**（Step 2.9）：这里量「树的第一行离抽屉上沿多远」，
        // 顶栏删掉之后那个间距就是树自己的 padding-top（12px 呼吸），不许贴边。
        const treeEl = document.querySelector('.explorer__tree')
        // 抽屉此刻是展开态 —— 它那张遮罩（`.drawer-scrim` 的窄屏规则）与抽屉岛面
        // 就是 Step 2.8 的**基准材质**：Sheet 必须与这三样逐字相等，所以趁现在抓下来。
        // （抽屉一收，`.drawer-scrim` 回到基础的 `display: none` + 无底色，读到的就是空。）
        const scrimEl = document.querySelector('.drawer-scrim')
        const paneEl = document.querySelector('.pane--tests')
        const scrimSt = scrimEl ? getComputedStyle(scrimEl) : null
        const paneSt = paneEl ? getComputedStyle(paneEl) : null
        // 抽屉开着时，底栏那颗 explorer 必须**自己亮着**（App.vue 的 sidebarPanels 窄屏重算
        // active，ActivityBar 那条 `[data-panel].is-active { color: --text-active }` 负责画）。
        // 与 tests 那颗比色：它是关着的，两色相同就说明「激活态根本没生效」。
        const explorerBtn = document.querySelector('.activity-bar__item[data-panel="explorer"]')
        const testsBtn = document.querySelector('.activity-bar__item[data-panel="tests"]')
        return {
          drawerOpen: !document.querySelector('.pane--tests')?.classList.contains('is-collapsed'),
          switcherVisible: !!switcher && switcher.getClientRects().length > 0,
          // Step 2.9：那条 40px「文件 + ×」连同底边发丝线整个删掉 —— 节点数必须是 0
          narrowHeadCount: document.querySelectorAll('.sidebar__narrow-head').length,
          // 2026-12-11 晚：抽屉重新有了标题栏，但换成了**组件自己**的一份
          // （FileExplorer 的 .explorer__drawer-head：标题「文件」+ 查找 / 题目信息）。
          // 老的 .sidebar__narrow-head 依然不许回来 —— 两条断言一进一出。
          drawerHead: (() => {
            const head = document.querySelector('.explorer__drawer-head')
            if (!head) return null
            const box = head.getBoundingClientRect()
            const bar = head.querySelector('.explorer__cmdbar')
            const input = head.querySelector('.explorer__cmdbar-input')
            const sep = head.querySelector('.explorer__cmdbar-sep')
            const btn = head.querySelector('.explorer__drawer-btn')
            const fb = bar?.getBoundingClientRect()
            const sb = sep?.getBoundingClientRect()
            const bb = btn?.getBoundingClientRect()
            return {
              h: Math.round(box.height),
              // 2026-12-12 三改（VS Code 复合命令框）：头里只有**一只**复合槽，
              // 槽里依次是 输入框 /（清空钮）/ 16px 短竖线 / 题目信息钮
              // —— 「文件」标题、独立搜索框、独立按钮底色、底边发丝线都不许回来
              titleCount: head.querySelectorAll('.explorer__drawer-title').length,
              bars: head.querySelectorAll('.explorer__cmdbar').length,
              searchIcons: head.querySelectorAll('.explorer__search-icon').length,
              infoButtons: head.querySelectorAll('.explorer__drawer-btn').length,
              fieldH: fb ? Math.round(fb.height) : null,
              fieldRadius: bar ? getComputedStyle(bar).borderRadius : '',
              fieldBg: bar ? getComputedStyle(bar).backgroundColor : '',
              inputSize: input ? getComputedStyle(input).fontSize : '',
              placeholder: input?.placeholder ?? '',
              sep: sb ? `${Math.round(sb.width)}x${Math.round(sb.height)}` : '',
              btn: bb ? `${Math.round(bb.width)}x${Math.round(bb.height)}` : '',
              btnRadius: btn ? getComputedStyle(btn).borderRadius : '',
              // 三件必须落在同一条水平中线上（竖线两边分别是输入区与按钮）
              centerOff:
                fb && sb && bb
                  ? +Math.max(
                      Math.abs(fb.top + fb.height / 2 - (sb.top + sb.height / 2)),
                      Math.abs(fb.top + fb.height / 2 - (bb.top + bb.height / 2)),
                    ).toFixed(2)
                  : null,
              // 没有 ::after 规则时，伪元素的 content 读回来是 none
              hairline: getComputedStyle(head, '::after').content,
            }
          })(),
          // 树的第一行离抽屉上沿的间距（= 内衬 8 + 头部 34 + 树的 padding-top 12）：要求 52~56
          treeInset:
            treeEl && pane
              ? Math.round(
                  treeEl.getBoundingClientRect().top -
                    pane.top +
                    parseFloat(getComputedStyle(treeEl).paddingTop || '0'),
                )
              : -1,
          explorerPanelVisible: !!panel && panel.getClientRects().length > 0,
          explorerActive: !!explorerBtn?.classList.contains('is-active'),
          explorerColor: explorerBtn ? getComputedStyle(explorerBtn).color : '',
          testsColor: testsBtn ? getComputedStyle(testsBtn).color : '',
          // ---- 抽屉通高（2026-12-12 收口）：胶囊在抽屉打开时整条隐藏，抽屉不再让位，
          //      下沿回到 workspace 的 padding box（844 − 8 = 836，与左右同一圈留白） ----
          drawerBottomGap: pane ? Math.round(window.innerHeight - pane.bottom) : -1,
          drawerNearBottom:
            !!pane && window.innerHeight - pane.bottom <= 20 && pane.height >= window.innerHeight - 24,
          // ---- Step 2.8 的基准材质（趁抽屉开着抓） ----
          drawerScrimBg: scrimSt?.backgroundColor ?? '',
          drawerScrimTop: Math.round(box('.drawer-scrim')?.top ?? 0),
          drawerScrimBottom: Math.round(box('.drawer-scrim')?.bottom ?? 0),
          // 全屏覆盖（2026-12-12 全屏画布重构）：遮罩 top 0 / 底到视口底，
          // 否则胶囊下方会漏出一条没压暗的代码带
          drawerScrimCovers:
            !!scrimEl &&
            Math.round(scrimEl.getBoundingClientRect().top) === 0 &&
            scrimEl.getBoundingClientRect().bottom >= window.innerHeight - 2,
          drawerPaneBg: paneSt?.backgroundColor ?? '',
          drawerPaneShadow: paneSt?.boxShadow ?? '',
          drawerPaneBorder: `${paneSt?.borderTopWidth ?? ''} ${paneSt?.borderTopStyle ?? ''}`,
          drawerPaneRadius: paneSt?.borderTopLeftRadius ?? '',
          // 入场动画已收场：标志类被 JS 摘掉（300ms 定时器），计算样式回到无动画
          animClsGone: !paneEl?.classList.contains('is-narrow-opening'),
          animNameSettled: paneSt?.animationName ?? '',
        }
      }),
    )
    // 翻面那一帧的动画现场（waitForFunction 存在 window 上）
    stepB.animAtFlip = await page.evaluate(() => window.__drawerAnim ?? null)

    /**
     * Step 2.8 的**基准材质**：抽屉展开态那一刻的 `.drawer-scrim` 与 `.pane--tests`。
     *
     * 这两样是「窄屏浮层」的全站唯一定义 —— 组件 / 快捷设置两张 Sheet 与它必须逐字相等，
     * 所以基准只能趁抽屉开着抓（抽屉一收，`.drawer-scrim` 回基础的 `display: none`、
     * 底色也没了，那时读到的是一串空值）。
     *
     * 为什么用「相等」而不是「差不多」：
     *   · 遮罩浓度差一档，开关抽屉与开关 Sheet 就是两种压暗，用户一眼能看出两个浮层不同源；
     *   · Sheet 的描边差 1px、阴影差一层 `0 0 1px` 贴边环，就是上一轮那圈白线的回归。
     */
    const drawerRef = {
      scrimBg: stepB.drawerScrimBg,
      scrimBottom: stepB.drawerScrimBottom,
      paneBg: stepB.drawerPaneBg,
      paneShadow: stepB.drawerPaneShadow,
      paneBorder: stepB.drawerPaneBorder,
      paneRadius: stepB.drawerPaneRadius,
    }

    // 抽屉展开态实拍：标题栏 + 常驻底栏 + 两者之间那条缝
    await page.screenshot({
      path: `${SHOTS}cp-13-narrow-drawer.png`,
      captureBeyondViewport: false,
    })

    // ---- b2) 点抽屉遮罩关闭：胶囊当场恢复可见（2026-12-12 收口）----
    // 抽屉打开时胶囊整条 display:none（v-show），抽屉自身通高贴底；点遮罩露出的
    // 编辑区区域收起抽屉，胶囊必须同一帧回来。
    await page.mouse.click(370, 420)
    await wait(700)
    const stepB2 = await page.evaluate(() => ({
      drawerOpen: !document.querySelector('.workspace')?.classList.contains('is-collapsed'),
      barVisible: !!document.querySelector('.activity-bar')?.getClientRects().length,
    }))
    // 重开，还 c) 一个「抽屉开着」的现场
    await page.evaluate(() =>
      document.querySelector('.activity-bar__item[data-panel="explorer"]')?.click(),
    )
    await wait(700)

    // ---- c) 抽屉开着就点 tests：抽屉自动收，评测落到底部岛 ----
    await page.evaluate(() =>
      document.querySelector('.activity-bar__item[data-panel="tests"]')?.click(),
    )
    await page.waitForSelector('.tests-pane', { visible: true, timeout: 20000 })
    await wait(600)
    const stepC = await barRects()
    Object.assign(
      stepC,
      await page.evaluate(() => {
        const island = document.querySelector('.tests-pane')?.getBoundingClientRect() ?? null
        const editor = document.querySelector('.pane--editor')?.getBoundingClientRect() ?? null
        const drawerTests = document.querySelector('.sidebar__panel[data-panel="tests"]')
        return {
          drawerCollapsed:
            document.querySelector('.workspace')?.classList.contains('is-collapsed') ?? null,
          scrimDisplay: getComputedStyle(document.querySelector('.drawer-scrim')).display,
          islandVisible: !!island && island.width > 0 && island.height > 0,
          // 岛在**下半屏**：上沿过了编辑区中线，且下沿贴着编辑区底部
          islandIsBottom:
            !!island && !!editor && island.top > editor.top + editor.height * 0.35 &&
            Math.abs(island.bottom - editor.bottom) <= 2,
          islandWidth: Math.round(island?.width ?? 0),
          // 抽屉里不该再出现评测页（评测已经脱钩抽屉）
          drawerTestsVisible: !!drawerTests && drawerTests.getClientRects().length > 0,
        }
      }),
    )

    // 岛在下半屏的实拍：上半屏仍是代码，底栏 4 颗原位
    await page.screenshot({
      path: `${SHOTS}cp-14-narrow-island.png`,
      captureBeyondViewport: false,
    })

    // ---- d) 再点一次：岛关掉（关的是岛，不是抽屉） ----
    await page.evaluate(() =>
      document.querySelector('.activity-bar__item[data-panel="tests"]')?.click(),
    )
    await wait(800)
    const stepD = await barRects()
    Object.assign(
      stepD,
      await page.evaluate(() => ({
        islandGone: !document.querySelector('.tests-pane')?.getClientRects().length,
        drawerStillCollapsed:
          document.querySelector('.workspace')?.classList.contains('is-collapsed') ?? null,
      })),
    )

    // ---- e) 形态 / 位置记忆（2026-12-12）：按钮是纯开关，重开按记忆形态给 ----
    // closeTestsPane 把「离开时的形态」记进 preferFloating（浮岛 true / 停靠 false），
    // 浮岛的吸附边与沿边位置（edge/ratio）常驻 testsRail 且随布局落盘。窄屏按钮重开时
    // 上次是浮岛 → 同一帧「开停靠叶 + 收成浮岛」，回到记住的那条边与位置。
    // 步骤：重开（应回停靠）→ 双击页头收成浮条 → 真手势拖到别处（磁吸记位）→
    //       按钮关 → 按钮开（浮条回原位，≤1px 舍入差）。
    // ⚠️ 拖拽起手点必须用 page.mouse 真手势（监听在 pointerdown 上，合成 click 无效），
    //    且起手点选浮条**自身角落**：读数区中心可能被通知卡遮挡（hit-test 实测）。
    await page.evaluate(() =>
      document.querySelector('.activity-bar__item[data-panel="tests"]')?.click(),
    )
    await page.waitForSelector('.tests-pane', { visible: true, timeout: 10000 })
    await wait(600)
    const headPoint = await page.evaluate(() => {
      const el = document.querySelector('.workbench__rail-head, .tests-pane__head')
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
    })
    // 双击页头：第一下冒「再次点击折叠」气泡，第二下才收成浮岛
    await page.mouse.click(headPoint.x, headPoint.y)
    await wait(180)
    await page.mouse.click(headPoint.x, headPoint.y)
    await page.waitForSelector('.tests-float', { visible: true, timeout: 10000 })
    await wait(600)
    const drag = await page.evaluate(() => {
      const f = document.querySelector('.tests-float')
      const r = f.getBoundingClientRect()
      const parse = (t) =>
        (t.match(/matrix\(([^)]+)\)/)?.[1] ?? '')
          .split(',')
          .slice(4)
          .map((n) => Number.parseFloat(n.trim()))
      return {
        edgeCls: ['is-horizontal', 'is-edge-left', 'is-edge-right'].filter((c) =>
          f.classList.contains(c),
        ).join(','),
        beforeXy: parse(getComputedStyle(f).transform),
        corner: { x: Math.round(r.left + 3), y: Math.round(r.top + 3) },
      }
    })
    await page.mouse.move(drag.corner.x, drag.corner.y)
    await page.mouse.down()
    // 沿吸附边拖远一点再松手：磁吸按中心就近选边、ratio 记沿边位置
    for (let i = 1; i <= 6; i++) {
      await page.mouse.move(drag.corner.x + i * 34, drag.corner.y, { steps: 3 })
      await wait(40)
    }
    await page.mouse.up()
    await wait(600)
    const memAfterDrag = await page.evaluate(() => {
      const f = document.querySelector('.tests-float')
      const parse = (t) =>
        (t.match(/matrix\(([^)]+)\)/)?.[1] ?? '')
          .split(',')
          .slice(4)
          .map((n) => Number.parseFloat(n.trim()))
      return {
        present: !!f && f.getClientRects().length > 0,
        edgeCls: f
          ? ['is-horizontal', 'is-edge-left', 'is-edge-right'].filter((c) =>
              f.classList.contains(c),
            ).join(',')
          : '',
        xy: f ? parse(getComputedStyle(f).transform) : null,
      }
    })
    await page.evaluate(() =>
      document.querySelector('.activity-bar__item[data-panel="tests"]')?.click(),
    )
    await wait(700)
    const memFloatClosed = await page.evaluate(
      () => !document.querySelector('.tests-float')?.getClientRects().length,
    )
    await page.evaluate(() =>
      document.querySelector('.activity-bar__item[data-panel="tests"]')?.click(),
    )
    await wait(700)
    const memStepE = await page.evaluate(() => {
      const f = document.querySelector('.tests-float')
      const parse = (t) =>
        (t.match(/matrix\(([^)]+)\)/)?.[1] ?? '')
          .split(',')
          .slice(4)
          .map((n) => Number.parseFloat(n.trim()))
      return {
        floatingAgain: !!f && f.getClientRects().length > 0,
        edgeCls: f
          ? ['is-horizontal', 'is-edge-left', 'is-edge-right'].filter((c) =>
              f.classList.contains(c),
            ).join(',')
          : '',
        xy: f ? parse(getComputedStyle(f).transform) : null,
      }
    })
    // 与拖完磁吸那一帧逐项比：edge 同类、translate 分量差 ≤1px（placeFloat 重算的舍入）
    const memSameSpot =
      memStepE.floatingAgain &&
      memStepE.edgeCls === memAfterDrag.edgeCls &&
      memStepE.xy?.length === 2 &&
      Math.abs(memStepE.xy[0] - memAfterDrag.xy[0]) <= 1 &&
      Math.abs(memStepE.xy[1] - memAfterDrag.xy[1]) <= 1

    record(
      'J1. 窄屏：全屏画布 + 悬浮胶囊 / 抽屉打开时胶囊隐藏且通高 / 评测岛时胶囊常驻 / 位置记忆',
      stepA.visible &&
        !stepA.drawerOpen &&
        // 胶囊里恰好 3 颗可见按钮（组件格已隐藏）+ 短标签「文件 / 评测」
        stepA.ids.join('/') === 'explorer/tests/menu' &&
        // 前两颗有短标签「文件 / 评测」，第 3 颗的合并入口是纯图标（无文字）
        stepA.labels[0] === '文件' &&
        stepA.labels[1] === '评测' &&
        stepA.labels[2] === '' &&
        stepA.compHidden &&
        stepA.dividerVisible &&
        // ---- 悬浮胶囊（2026-12-12 全屏画布重构）：高 44 / 胶囊圆角 / 宽 < 280 /
        //      水平居中 ≤4 / 零外框 / 有面（毛玻璃半透） ----
        !!stepA.bar &&
        Math.abs(stepA.bar.h - 44) <= 2 &&
        stepA.bar.radius >= 20 &&
        stepA.bar.w < 280 &&
        Math.abs(stepA.bar.centerX - stepA.bar.viewportCenter) <= 4 &&
        stepA.bar.border === '0px none' &&
        stepA.bar.bg !== 'rgba(0, 0, 0, 0)' &&
        // ---- 全屏画布：编辑区上下沿都贴 padding box（8px）—— 原底部 48px 让位取消 ----
        !!stepA.editor &&
        Math.abs(stepA.editor.topGap - 8) <= 3 &&
        Math.abs(stepA.editor.bottomGap - 8) <= 3 &&
        // 打开文件抽屉 → 胶囊整条隐藏；抽屉通高贴底（844 − 836 = 8，与左右留白一致）
        !stepB.visible &&
        stepB.drawerOpen &&
        !stepB.switcherVisible &&
        // Step 2.9 的老标题栏（.sidebar__narrow-head）不许回来
        stepB.narrowHeadCount === 0 &&
        // 2026-12-12 三改：抽屉头只有**一只**复合槽（34 = 上留白 4 + 槽 30），
        // 顶部那道 8px 内衬还在，树再让 12px 起 → 8 + 34 + 12 = 54，容差 ±2
        stepB.drawerHead?.h === 34 &&
        stepB.drawerHead.titleCount === 0 &&
        stepB.drawerHead.bars === 1 &&
        // 放大镜撤掉：复合槽里不许再出现搜索图标
        stepB.drawerHead.searchIcons === 0 &&
        stepB.drawerHead.infoButtons === 1 &&
        // 槽 30 高 / 6 圆角；槽内竖线 1×16；信息钮 26×26 / 圆角 4；三者同一条中线
        stepB.drawerHead.fieldH === 30 &&
        stepB.drawerHead.fieldRadius === '6px' &&
        stepB.drawerHead.sep === '1x16' &&
        stepB.drawerHead.btn === '26x26' &&
        stepB.drawerHead.btnRadius === '4px' &&
        stepB.drawerHead.centerOff <= 0.5 &&
        // 底边发丝线撤掉：头部不再有 ::after 规则（伪元素 content 读回来是 none）
        stepB.drawerHead.hairline === 'none' &&
        stepB.treeInset >= 52 &&
        stepB.treeInset <= 56 &&
        stepB.explorerPanelVisible &&
        // 抽屉开着 → 胶囊 explorer 自己亮着（激活色与关着的 tests 那颗不同）
        stepB.explorerActive &&
        stepB.explorerColor !== stepB.testsColor &&
        // 抽屉不再给胶囊让位：下沿落到底部留白，消灭那条横向黑缝
        stepB.drawerNearBottom &&
        // 抽屉遮罩必须全屏覆盖：打开浮层 / 抽屉时背后代码整屏同浓度压暗
        stepB.drawerScrimCovers &&
        // ---- 入场动画（2026-12-12）：翻面那一帧挂着 is-narrow-opening + drawer-in-* ----
        // （0.22s 同 Sheet 曲线；类是 togglePanel 打点挂的，不是样式表裸挂 —— 后者每次
        //   进页面都会凭空播一遍）；尘埃落定后类被摘、计算样式回到 none，不残留。
        stepB.animAtFlip?.cls === true &&
        // scoped CSS 会给 keyframes 名加 hash 后缀（实测 drawer-in-left-7a7a37b1），只比前缀
        stepB.animAtFlip?.name.startsWith('drawer-in-left') &&
        stepB.animAtFlip?.duration === '0.22s' &&
        stepB.animClsGone &&
        stepB.animNameSettled === 'none' &&
        // b2) 点抽屉遮罩收起：胶囊当场恢复可见
        !stepB2.drawerOpen &&
        stepB2.barVisible &&
        // 评测岛是非模态的：打开它时胶囊保持可见、横坐标一动不动
        stepC.visible &&
        stepC.drawerCollapsed &&
        stepC.scrimDisplay === 'none' &&
        stepC.islandVisible &&
        stepC.islandIsBottom &&
        !stepC.drawerTestsVisible &&
        stepC.xs.every((x, i) => Math.abs(x - stepA.xs[i]) <= 1) &&
        stepD.visible &&
        stepD.islandGone &&
        stepD.drawerStillCollapsed &&
        stepD.xs.every((x, i) => Math.abs(x - stepA.xs[i]) <= 1) &&
        // ---- e) 形态/位置记忆（2026-12-12）：按钮是纯开关，重开按记忆形态给 ----
        // · stepD 关掉的是停靠岛 → 重开必须还是停靠岛（waitForSelector 过了，浮条存在即非此态）
        // · 双击页头收成浮条（is-horizontal = 贴底磁吸，窄屏默认）
        // · 真手势拖走后位置确实变了（transform 与起手帧不同）
        // · 按钮关掉浮条再开：edge 同类、translate 分量差 ≤1px —— 位置记忆成立
        memAfterDrag.present &&
        memAfterDrag.edgeCls === 'is-horizontal' &&
        memAfterDrag.xy?.length === 2 &&
        memAfterDrag.xy[0] !== drag.beforeXy[0] &&
        memFloatClosed &&
        memStepE.floatingAgain &&
        memSameSpot,
      { stepA, stepB, stepB2, stepC, stepD, memStepE, float: { drag: drag.beforeXy, memAfterDrag: memAfterDrag.xy, reopen: memStepE.xy, memFloatClosed } },
    )

    // [STEP2_ASSERTIONS] 窄屏**合一浮层**：组件 + 快捷设置（2026-12-12 全屏画布重构）
    //
    // 图标栏改胶囊后，独立「组件」按钮整颗隐藏 —— 组件入口并进胶囊第 3 颗「···」的
    // 快捷设置 Sheet，浮层自上而下：① 顶部组件区（COMPONENT_GROUPS 真实组件，2 列 40px
    // 扁块）→ ② 主题（顶行 + 扁平方片横滑条）→ ③ 两条微缩步进行 → ④ 沉底「全部设置」。
    // 几何与材质仍向文件抽屉看齐（四周留 --workspace-pad、底部落到 pad + 安全区、
    // --island-radius 圆角、--bg-sidebar-solid 实底、无描边、`0 12px 28px rgba(0,0,0,.28)`
    // 扩散影），遮罩**全屏覆盖**（顶 0 / 底到视口底）；浮层打开时胶囊整条隐藏
    // （ActivityBar 的 is-capsule-hidden），点遮罩关闭后恢复。基准值不写死：
    // 趁抽屉开着抓 drawerRef 对照。
    // 这里按流程断言：
    //   a) 「···」打开合一浮层：悬浮岛几何 / 无顶栏无分割线 / 首块内衬 14px / 组件块两列 40px /
    //      胶囊隐藏 / 遮罩全屏同浓度；点组件项（Codeforces）→ 动作触发且浮层收掉、胶囊恢复；
    //   b) 快捷设置区（Step 2.10/2.11 原样）：主题行 + 方片色卡 + 步进胶囊 + 沉底入口；
    //   c) 重开浮层点「全部设置」→ 浮层收掉并切到设置页签。

    /**
     * 点图标栏上某个 aria-label 的格子（组件 / 设置）。
     *
     * ⚠️ 必须走**真手势**（先量坐标，再 `page.mouse.click`），不能 `el.click()`：
     * 关浮层那一发手势会登记 `swallowGestureTail`（useMobileKeyboard.js，800ms 兜底），
     * 脚本合成的 `.click()` 里没有 `pointerdown`，于是不会被「新手势」放行，
     * 会被那层**当成收尾吞掉** —— 表现是「点了没反应」，而人手点（有 pointerdown）从不会。
     */
    const tapBarItem = async (label) => {
      const point = await page.evaluate((text) => {
        const bar = document.querySelector('.activity-bar')
        const btn = [...(bar?.querySelectorAll('.activity-bar__item') ?? [])].find(
          (el) => el.getAttribute('aria-label') === text,
        )
        if (!btn) return null
        const box = btn.getBoundingClientRect()
        return {
          x: Math.round(box.left + box.width / 2),
          y: Math.round(box.top + box.height / 2),
        }
      }, label)
      if (!point) return false
      await page.mouse.click(point.x, point.y)
      return true
    }

    const sheetOf = (selector) =>
      page.evaluate((sel) => {
        const el = document.querySelector(sel)
        if (!el) return null
        const box = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        const scrim = document.querySelector('.menu-scrim')
        const scrimStyle = scrim ? getComputedStyle(scrim) : null
        const sbox = scrim?.getBoundingClientRect() ?? null
        const barEl = document.querySelector('.activity-bar')
        const bar = barEl?.getBoundingClientRect() ?? null
        /** `rgba(r, g, b, a)` → a（`rgb()` 没有第四位就是 1） */
        const alphaOf = (color) => {
          const m = /rgba?\(([^)]+)\)/.exec(color ?? '')
          if (!m) return 0
          const parts = m[1].split(',').map((v) => Number.parseFloat(v))
          return parts.length === 4 ? parts[3] : 1
        }
        // 胶囊 3 颗（可见的）中心逐个命中测试：胶囊若被遮罩盖住，这里全返回 null
        const barHits = [...document.querySelectorAll('.activity-bar__item')]
          .filter((item) => item.getClientRects().length > 0)
          .filter((item) => {
            const r = item.getBoundingClientRect()
            const hit = document.elementFromPoint(
              Math.round(r.left + r.width / 2),
              Math.round(r.top + r.height / 2),
            )
            return Boolean(hit?.closest?.('.activity-bar__item'))
          }).length
        return {
          visible: el.getClientRects().length > 0,
          width: Math.round(box.width),
          height: Math.round(box.height),
          left: Math.round(box.left),
          bottom: Math.round(box.bottom),
          top: Math.round(box.top),
          position: style.position,
          zIndex: style.zIndex,
          radiusTop: style.borderTopLeftRadius,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          scrimVisible: !!scrim && scrim.getClientRects().length > 0,
          // ---- Step 2.9：两张 Sheet 都没有顶栏 ----
          // 判据是「节点数 0」而不是「看不见」：这一轮是把整段结构删掉了（页签下方也没有），
          // 用 display: none 藏起来的话，第一个内容块离上沿的距离会照旧被那 38px 顶掉。
          headCount: el.querySelectorAll('.menu-sheet__head').length,
          // 分割线：设置那套 divider（`role="separator"`）与组件菜单的节间发丝线，
          // 两条都要为 0 —— 顶栏那条底边线随节点一起没了，这两条是本轮一并封住的其它来源。
          dividerCount:
            [...el.querySelectorAll('.settings-menu__divider')].filter(
              (node) => node.getClientRects().length > 0,
            ).length +
            [...el.querySelectorAll('.components-menu__section')].filter(
              (node) => parseFloat(getComputedStyle(node).borderTopWidth) > 0,
            ).length,
          // 第一个画得出来的内容块离 Sheet **外沿**的距离（内衬 12px ⇒ 应为 12）
          contentInset: (() => {
            const first = [...el.children].find((node) => node.getClientRects().length > 0)
            return first ? Math.round(first.getBoundingClientRect().top - box.top) : -1
          })(),
          // 抓手（36×4 的 drag handle pill）在 Step 2.5 已删：悬浮岛不该有「贴边可下拉」的语言
          hasSheetGrip: !!el.querySelector('.menu-sheet__grip'),
          // ---- Step 2.7：压暗遮罩（透明 = 只挡不压；这里要的是「压下去一档」） ----
          scrimDimmed: !!scrim && scrim.classList.contains('is-dimmed'),
          scrimBg: scrimStyle?.backgroundColor ?? '',
          scrimAlpha: alphaOf(scrimStyle?.backgroundColor),
          // 遮罩必须**全屏覆盖**（顶 0 / 底到视口底 —— 胶囊两侧不再漏亮色代码条）
          scrimTop: sbox ? Math.round(sbox.top) : null,
          scrimBottom: sbox ? Math.round(sbox.bottom) : null,
          barTop: bar ? Math.round(bar.top) : null,
          barHits,
          // ---- 2026-12-12 收口：浮层打开时胶囊整条 display:none ----
          barHidden: !!barEl && barEl.getClientRects().length === 0,
          barZ: barEl ? getComputedStyle(barEl).zIndex : null,
          // ---- Step 2.7 / 2.8：Sheet 的表面 / 描边 / 投影（要与文件抽屉逐字一致） ----
          sheetBg: style.backgroundColor,
          // 编辑区自己画的那层底（Monaco 的 canvas 面），用来判「面 ≠ 编辑区」
          editorBg: getComputedStyle(document.querySelector('.monaco-editor')).backgroundColor,
          sheetBorderWidth: style.borderTopWidth,
          sheetBorder: `${style.borderTopWidth} ${style.borderTopStyle}`,
          sheetShadow: style.boxShadow,
          sheetRadius: style.borderTopLeftRadius,
          sheetBackdrop: style.backdropFilter,
          // 窄屏 Sheet 上不该出现任何伪元素描边（上一轮那圈白线的另一种可能来源）
          sheetOutline: `${style.outlineWidth} ${style.outlineStyle}`,
          sheetAfter: getComputedStyle(el, '::after').content,
          sheetBefore: getComputedStyle(el, '::before').content,
        }
      }, selector)

    // ---- a) 合一浮层：胶囊第 3 颗「···」打开（组件 + 快捷设置同层） ----
    const gearTapped = await tapBarItem('设置')
    await page.waitForSelector('.settings-menu.is-narrow-sheet', { visible: true, timeout: 10000 })
    await wait(450)
    const setSheet = await sheetOf('.settings-menu.is-narrow-sheet')
    if (setSheet) {
      Object.assign(
        setSheet,
        await page.evaluate(() => {
          // 第一排：3 等分扁平工具条（Codeforces / 倒计时 / 设置）
          const comps = [...document.querySelectorAll('.settings-sheet__comp')]
          const grid = document.querySelector('.settings-sheet__comps')
          const first = comps[0]
          const labelOf = (el) => el.querySelector('.settings-sheet__comp-label')
          return {
            compCount: comps.length,
            compLabels: comps.map((el) => labelOf(el)?.textContent.trim() ?? ''),
            compCols: grid
              ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length
              : 0,
            compTops: comps.map((el) => Math.round(el.getBoundingClientRect().top)),
            compWidths: comps.map((el) => Math.round(el.getBoundingClientRect().width)),
            compHeight: first ? Math.round(first.getBoundingClientRect().height) : 0,
            compBg: first ? getComputedStyle(first).backgroundColor : '',
            compRadius: first ? getComputedStyle(first).borderTopLeftRadius : '',
            compJustify: first ? getComputedStyle(first).justifyContent : '',
            compGap: first ? getComputedStyle(first).gap : '',
            compIconW: first
              ? Math.round(
                  first.querySelector('.settings-sheet__comp-icon svg')?.getBoundingClientRect()
                    .width ?? 0,
                )
              : 0,
            compLabelWeight: first ? getComputedStyle(labelOf(first)).fontWeight : '',
            compLabelSize: first ? getComputedStyle(labelOf(first)).fontSize : '',
            // 文字横向溢出量：390px 下 Codeforces 必须整词放下（不许裁切、不许换行）
            compLabelOverflow: Math.max(
              0,
              ...comps.map((el) => {
                const label = labelOf(el)
                return label ? label.scrollWidth - label.clientWidth : 0
              }),
            ),
            compsMarginBottom: grid ? Math.round(parseFloat(getComputedStyle(grid).marginBottom)) : -1,
            compLeft: first ? Math.round(first.getBoundingClientRect().left) : -1,
            compRight: comps.length
              ? Math.round(comps[comps.length - 1].getBoundingClientRect().right)
              : -1,
            // 合一浮层开着 → 胶囊整条隐藏（display:none，节点还在但画不出来）
            barHidden: document.querySelector('.activity-bar')?.getClientRects().length === 0,
            barZ: getComputedStyle(document.querySelector('.activity-bar')).zIndex,
          }
        }),
      )
    }

    // 合一浮层实拍（顶部组件块 + 主题 / 步进 / 全部设置）
    await page.screenshot({
      path: `${SHOTS}cp-15-narrow-sheet-components.png`,
      captureBeyondViewport: false,
    })

    if (setSheet) {
      Object.assign(
        setSheet,
        await page.evaluate(() => {
          const menu = document.querySelector('.settings-menu')
          const box = menu.getBoundingClientRect()
          // 第二排：左对齐合排「主题 · 当前主题名」；第三排：2 列单行步进条
          const headRow = menu.querySelector('.settings-sheet__head')
          const label = menu.querySelector('.settings-sheet__label')
          const dot = menu.querySelector('.settings-sheet__dot')
          const currentName = menu.querySelector('.settings-sheet__current')
          const swatches = menu.querySelector('.settings-sheet__swatches')
          const chips = [...menu.querySelectorAll('.settings-sheet__chip')]
          const discs = [...menu.querySelectorAll('.settings-sheet__disc')]
          const rows = [...menu.querySelectorAll('.settings-sheet__row')]
          const rowOf = (id) => rows.find((el) => el.dataset.row === id)
          const fontRow = rowOf('fontSize')
          const readFont = () =>
            Number(fontRow?.querySelector('.settings-sheet__value')?.textContent.trim())
          const stepsOf = (row) =>
            [...(row?.querySelectorAll('.settings-sheet__step') ?? [])].map((btn) => {
              const r = btn.getBoundingClientRect()
              const svg = btn.querySelector('svg')
              return {
                w: Math.round(r.width),
                h: Math.round(r.height),
                // 图标必须是**内联 SVG**（原先的 `—` / `+` 两个字符在中文等宽字体里字重不齐）
                svg: !!svg,
                stroke: svg ? getComputedStyle(svg).strokeWidth : '',
                // 到两端（100% / 区间边界）时那颗必须是 disabled —— 表里的 canStep 说了算
                disabled: btn.disabled,
              }
            })
          const left = (el) => Math.round(el?.getBoundingClientRect().left ?? -1)
          const right = (el) => Math.round(el?.getBoundingClientRect().right ?? -1)
          const top = (el) => Math.round(el?.getBoundingClientRect().top ?? -1)
          const height = (el) => Math.round(el?.getBoundingClientRect().height ?? -1)
          const width = (el) => Math.round(el?.getBoundingClientRect().width ?? -1)
          const st = (el) => (el ? getComputedStyle(el) : null)
          const rowIds = rows.map((el) => el.dataset.row ?? '')
          const steppers = rows.map((el) => el.querySelector('.settings-sheet__stepper'))
          // 三段的左右基准：第一排工具条 / 「主题」标签 / 第三排步进条，6 个点各自同线
          const leftEdges = [
            left(menu.querySelector('.settings-sheet__comp')),
            left(label),
            left(rows[0]),
          ]
          const rightEdges = [
            right(menu.querySelectorAll('.settings-sheet__comp')[2]),
            right(rows[1]),
            right(swatches),
          ]
          // 色片的「面」：backgroundColor（纯色）或 backgroundImage（contrast 的斜切渐变），
          // 拼在一起当一枚指纹 —— 十套主题不该抄出同一颗色
          const surfaceOf = (el) => {
            const s = getComputedStyle(el)
            return s.backgroundImage !== 'none' ? s.backgroundImage : s.backgroundColor
          }
          return {
            // 第二排顶行：22px 高，「主题 · 当前主题名」左对齐同一行
            themeHeadHeight: Math.round(headRow?.getBoundingClientRect().height ?? 0),
            themeHeadMarginBottom: headRow
              ? Math.round(parseFloat(st(headRow).marginBottom))
              : -1,
            themeLabelTop: top(label),
            currentTop: top(currentName),
            dotTop: top(dot),
            dotText: dot?.textContent.trim() ?? '',
            // 「主题」标签：12.5px / opacity .85
            themeLabelSize: label ? st(label).fontSize : '',
            themeLabelOpacity: label ? st(label).opacity : '',
            // 当前主题名（随选中实时变化，点色片后在下面复测）：12.5px 次级色
            currentName: currentName?.textContent.trim() ?? '',
            currentSize: currentName ? st(currentName).fontSize : '',
            currentLeft: left(currentName),
            labelRight: right(label),
            dotRight: right(dot),
            // 底部独立的「全部设置」行已删除（第 3 枚工具按钮取代它）
            hasAllRow: !!menu.querySelector('.settings-sheet__all'),
            // 顶栏已整条删除：这两个查询必须都是 null（不是「看不见」）
            headCount: menu.querySelectorAll('.menu-sheet__head').length,
            titleCount: menu.querySelectorAll('.menu-sheet__title').length,
            closeCount: menu.querySelectorAll('.menu-sheet__close').length,
            // 主体三块：主题 / 界面缩放 / 字号（顺序即 data-row 的顺序）
            blockIds: [...menu.querySelectorAll('[data-row]')].map((el) => el.dataset.row ?? ''),
            // 底部那一行与它的分割线都不许再出现
            hasPrimaryRow: !!menu.querySelector('.settings-menu__row.is-primary'),
            hasLegacyRows: menu.querySelectorAll('.settings-menu__row').length,
            themeChipCount: chips.length,
            // 触控钮 24×28（透明，纵向扩热区横向零缩进）、色片 24×16 扁平方片
            chipSize: chips[0]
              ? `${Math.round(chips[0].getBoundingClientRect().width)}x${Math.round(
                  chips[0].getBoundingClientRect().height,
                )}`
              : '',
            chipBg: chips[0] ? st(chips[0]).backgroundColor : '',
            discSize: discs[0]
              ? `${Math.round(discs[0].getBoundingClientRect().width)}x${Math.round(
                  discs[0].getBoundingClientRect().height,
                )}`
              : '',
            discRadius: discs[0] ? st(discs[0]).borderTopLeftRadius : '',
            // 十颗色片的「面」指纹：全同 = 退回了 2.6 的全蓝点，不合格
            discSurfaces: discs.map(surfaceOf),
            onChipId: menu.querySelector('.settings-sheet__chip.is-on')?.dataset.themeId ?? '',
            // 主题条必须**单行**（折行的话第二行 top 会差出 30px 上下）
            themeChipTops: chips.map((el) => Math.round(el.getBoundingClientRect().top)),
            // 390px 下十颗恰好放得下（不滚动）；更窄的机型才真滚 —— 只作展示信息
            chipsScrollable:
              !!swatches && swatches.scrollWidth > swatches.clientWidth + 4,
            chipsMask: swatches ? st(swatches).maskImage || st(swatches).webkitMaskImage : '',
            // 2026-12-12 精修：10 列等宽铺满（无横滑、无右侧空洞）
            firstDiscLeft: left(discs[0]),
            lastDiscRight: right(discs[discs.length - 1]),
            swatchesOverflow: swatches ? swatches.scrollWidth - swatches.clientWidth : -1,
            swatchesScrollWidth: swatches ? swatches.scrollWidth : -1,
            swatchesClientWidth: swatches ? swatches.clientWidth : -1,
            chipHeight: chips[0] ? height(chips[0]) : -1,
            discHeight: discs[0] ? height(discs[0]) : -1,
            discWidth: discs[0] ? width(discs[0]) : -1,
            rowIds,
            rowLabels: rows.map(
              (el) => el.querySelector('.settings-sheet__row-label')?.textContent.trim() ?? '',
            ),
            rowTops: rows.map(top),
            rowWidths: rows.map(width),
            rowHeights: rows.map(height),
            // 第三排：两枚 36px 扁平浅灰块（与第一排按钮同一档表面）
            rowBg: rows[0] ? st(rows[0]).backgroundColor : '',
            rowRadius: rows[0] ? st(rows[0]).borderTopLeftRadius : '',
            rowPadding: rows[0] ? st(rows[0]).padding : '',
            rowGap: rows[0] ? st(rows[0]).gap : '',
            rowLabelSize: rows[0]
              ? st(rows[0].querySelector('.settings-sheet__row-label')).fontSize
              : '',
            swatchesMarginBottom: swatches
              ? Math.round(parseFloat(st(swatches).marginBottom))
              : -1,
            // 内联步进组：不再有第二层灰胶囊（background 必须是 transparent）
            stepperBg: steppers[0] ? st(steppers[0]).backgroundColor : '',
            stepperGap: steppers[0] ? st(steppers[0]).gap : '',
            stepper: stepsOf(rowOf('uiScale')),
            fontStepper: stepsOf(fontRow),
            valueSize: st(fontRow?.querySelector('.settings-sheet__value'))?.fontSize ?? '',
            valueWeight: st(fontRow?.querySelector('.settings-sheet__value'))?.fontWeight ?? '',
            valueMinWidth: st(fontRow?.querySelector('.settings-sheet__value'))?.minWidth ?? '',
            // 「界面缩放」在 100%（种子值）时，减号必须是禁用态
            scaleMinusDisabled: stepsOf(rowOf('uiScale'))[0]?.disabled === true,
            chipLeft: left(chips[0]),
            leftEdges,
            rightEdges,
            // 二级一次都不许出现（主题走行内色片条）
            submenuCount: menu.querySelectorAll('.settings-menu__sub').length,
            // 快捷键提示在窄屏是 `v-show` 藏起来的（节点还在 DOM 里，textContent 会读到它），
            // 所以判据必须是「有没有一颗画得出来的」—— getClientRects 为空即 display:none
            hasShortcutHint: [...menu.querySelectorAll('.settings-menu__shortcut')].some(
              (el) => el.getClientRects().length > 0,
            ),
            fontBefore: readFont(),
            sheetInnerWidth: Math.round(box.width),
          }
        }),
      )
      // 点字号那颗 `+`：读数当场 +1，Sheet 不关
      await page.evaluate(() => {
        const row = [...document.querySelectorAll('.settings-sheet__row')].find(
          (el) => el.dataset.row === 'fontSize',
        )
        row?.querySelectorAll('.settings-sheet__step')?.[1]?.click()
      })
      await wait(350)
      Object.assign(
        setSheet,
        await page.evaluate(() => {
          const menu = document.querySelector('.settings-menu')
          const row = [...(menu?.querySelectorAll('.settings-sheet__row') ?? [])].find(
            (el) => el.dataset.row === 'fontSize',
          )
          return {
            fontAfter: Number(row?.querySelector('.settings-sheet__value')?.textContent.trim()),
            stillOpen: !!menu,
          }
        }),
      )
      // 点一颗非当前主题的色片：顶行当前名与 is-on 必须当场跟过去（Step 2.10 的同步判据）。
      // 选 dusk（深色系）——不切明暗，后面 J3 起的深色基线不受扰动；验完点回 dark 复原。
      await page.evaluate(
        () => document.querySelector('.settings-sheet__chip[data-theme-id="dusk"]')?.click(),
      )
      await wait(350)
      Object.assign(
        setSheet,
        await page.evaluate(() => ({
          currentNameAfter: document.querySelector('.settings-sheet__current')?.textContent.trim(),
          onChipIdAfter: document.querySelector('.settings-sheet__chip.is-on')?.dataset.themeId,
          stillOpenAfterTheme: !!document.querySelector('.settings-menu'),
        })),
      )
      await page.evaluate(
        () => document.querySelector('.settings-sheet__chip[data-theme-id="dark"]')?.click(),
      )
      await wait(350)
      Object.assign(
        setSheet,
        await page.evaluate(() => ({
          currentNameRestored: document.querySelector('.settings-sheet__current')?.textContent.trim(),
          onChipIdRestored: document.querySelector('.settings-sheet__chip.is-on')?.dataset.themeId,
        })),
      )
    }

    await page.screenshot({
      path: `${SHOTS}cp-16-narrow-sheet-settings.png`,
      captureBeyondViewport: false,
    })

    // ---- b2) 点组件项（Codeforces）：动作触发（CF 面板出现）且浮层收掉 ----
    // 与组件菜单里点它是同一件事（同一张目录表、同一个 run）。点完浮层收掉、
    // 底下不再有遮罩。
    await page.evaluate(() => {
      const btn = [...document.querySelectorAll('.settings-sheet__comp')].find(
        (el) => el.querySelector('.settings-sheet__comp-label')?.textContent.trim() === 'Codeforces',
      )
      btn?.click()
    })
    await page.waitForFunction(() => !document.querySelector('.settings-menu'), { timeout: 10000 })
    await wait(400)
    const compClosed = await page.evaluate(() => ({
      sheetGone: !document.querySelector('.settings-menu') && !document.querySelector('.menu-scrim'),
      cfOpen: !!document.querySelector('.cf-codeforces'),
      // 浮层收掉 → 胶囊应恢复可见
      barBack: !!document.querySelector('.activity-bar')?.getClientRects().length,
    }))

    // ---- c) 重开合一浮层，点第一排第 3 枚「设置」：浮层收掉，编辑区切到设置页签 ----
    await tapBarItem('设置')
    await page.waitForSelector('.settings-menu.is-narrow-sheet', { visible: true, timeout: 10000 })
    await wait(450)
    await page.evaluate(() => {
      const btn = [...document.querySelectorAll('.settings-sheet__comp')].find(
        (el) => el.querySelector('.settings-sheet__comp-label')?.textContent.trim() === '设置',
      )
      btn?.click()
    })
    await page.waitForFunction(() => !document.querySelector('.settings-menu'), { timeout: 10000 })
    await wait(400)
    const afterOpenSettings = await page.evaluate(() => ({
      sheetGone: !document.querySelector('.settings-menu'),
      settingsVisible: (() => {
        const view = document.querySelector('.settings-view')
        return !!view && view.getBoundingClientRect().width > 0
      })(),
      settingsTabActive: [...document.querySelectorAll('.editor-tabs__item')].some(
        (el) => el.classList.contains('editor-tabs__item--active') && el.textContent.includes('设置'),
      ),
      // 浮层收掉 → 胶囊恢复可见
      barBack: !!document.querySelector('.activity-bar')?.getClientRects().length,
    }))

    // 悬浮岛的硬指标（2026-12-12 收口后收紧）：
    //   · 左右各让 --workspace-pad（8px）→ 宽 374、左 8；
    //   · 底边落到「屏幕底 − workspace-pad」那一圈留白上（844 − 836 = 8），
    //     胶囊在浮层打开时整条隐藏，不再有 66px 的悬空缝；
    //   · 没有抓手、**没有顶栏**（节点数 0）、没有分割线，第一个内容块（组件区）
    //     离外沿正好是内衬 14px。
    const fitsViewport = (sheet, inset = 14) =>
      !!sheet &&
      sheet.visible &&
      sheet.width >= 350 &&
      sheet.width < 390 &&
      sheet.bottom >= sheet.viewportHeight - 20 &&
      sheet.bottom <= sheet.viewportHeight - 2 &&
      sheet.position === 'fixed' &&
      sheet.left >= 4 &&
      sheet.left <= 12 &&
      sheet.zIndex === '125' &&
      sheet.scrimVisible &&
      sheet.barHidden &&
      !sheet.hasSheetGrip &&
      sheet.headCount === 0 &&
      sheet.dividerCount === 0 &&
      sheet.contentInset === inset

    /** 一组横向位置是否落在同一条线上（±1px 是抗锯齿/取整的余量） */
    const sameLine = (values) => values.length > 1 && values.every((v) => Math.abs(v - values[0]) <= 1)

    /**
     * Step 2.7 立、Step 2.8 收紧，2026-12-12 再收口：遮罩**压暗**且**全屏**。
     *
     * 判据从「alpha > 0」换成「与抽屉那张遮罩的 computed 颜色**逐字相等**」——
     * 同一个 --drawer-scrim 令牌、同一份浓度，开关抽屉与开关浮层才是同一次压暗；
     * alpha 同时必须肉眼可辨（>= 0.2）。
     * 几何上：顶 0 / 底到视口底；浮层打开时胶囊整条隐藏（barHidden），
     * 不再有「胶囊提层压过遮罩」那套逻辑。
     */
    const dimmedOk = (sheet) =>
      !!sheet &&
      sheet.scrimDimmed &&
      sheet.scrimAlpha >= 0.2 &&
      // 底色必须和抽屉那张一模一样（深 34% / 浅 14%，跟着主题走）
      sheet.scrimBg === drawerRef.scrimBg &&
      // 全屏覆盖：顶 0、底到视口底
      sheet.scrimTop === 0 &&
      sheet.scrimBottom >= sheet.viewportHeight - 2 &&
      // 浮层打开 → 胶囊整条隐藏
      sheet.barHidden

    /**
     * Step 2.8：Sheet 表面**逐字复刻**文件抽屉（App.vue 的
     * `:where(html.is-narrow) .pane--tests`）。
     *
     * 五样一起比，缺一条就会出现「看得出是两只盒子」的那种偏差：
     *   · 面 = 抽屉面（--bg-sidebar-solid 实底）；
     *   · 边 = **0px**（抽屉特意不写真 border，Sheet 跟着不画 —— 这就是那圈白线）；
     *   · 影 = 抽屉那条 `0 12px 28px rgba(0,0,0,.28)` 纯黑扩散影（不是 --menu-shadow：
     *     它首层 `0 0 1px` 是给贴锚点的小下拉定轮廓的贴边环，铺在半屏上就是一圈多余描边）；
     *   · 圆角 = 抽屉那支 --island-radius；
     * 外加：无 outline、无毛玻璃、无伪元素描边（三条都是「白线」的其它可能来源，成对封住）。
     */
    const surfaceOk = (sheet) =>
      !!sheet &&
      sheet.sheetBg === drawerRef.paneBg &&
      sheet.sheetBorderWidth === '0px' &&
      sheet.sheetBorder === drawerRef.paneBorder &&
      sheet.sheetShadow === drawerRef.paneShadow &&
      // 圆角：2026-12-11 晚起抽屉右侧两角收成 15px、左侧贴工作面保持直角，而 Sheet 仍是
      // 标准岛圆角 10px —— 两只盒子不再逐字同角，所以比的是 Sheet 自己该有的那一档
      // （--island-radius），不再抄抽屉的 borderTopLeftRadius（那是 0px）。
      sheet.sheetRadius === '10px' &&
      // outline 只看**样式**是不是 none：`outline: none` 会把宽度留在初始值 medium
      // （Chrome 读到 `3px none`），这时没有任何线被画出来 —— 拿宽度当判据是假失败
      sheet.sheetOutline.endsWith('none') &&
      sheet.sheetBackdrop === 'none' &&
      sheet.sheetAfter === 'none' &&
      sheet.sheetBefore === 'none'

    record(
      'J2. 窄屏合一浮层：胶囊「···」打开 / 3 等分工具条 / 主题合排 + 10 列色板 / 2 列步进条',
      gearTapped &&
        // ---- 悬浮岛几何：左右留白 / 底停胶囊之上 / fixed z125 / 无抓手无顶栏无分割线 ----
        fitsViewport(setSheet, 14) &&
        // ---- 第一排：3 等分工具条（Codeforces / 倒计时 / 设置），同排同宽、文字不溢出 ----
        setSheet.compCount === 3 &&
        setSheet.compLabels.join('/') === 'Codeforces/倒计时/设置' &&
        setSheet.compCols === 3 &&
        Math.max(...setSheet.compTops) - Math.min(...setSheet.compTops) <= 2 &&
        Math.max(...setSheet.compWidths) - Math.min(...setSheet.compWidths) <= 2 &&
        Math.abs(setSheet.compHeight - 36) <= 2 &&
        setSheet.compBg === 'rgba(128, 128, 128, 0.12)' &&
        setSheet.compRadius === '8px' &&
        setSheet.compJustify === 'center' &&
        setSheet.compGap === '5px' &&
        Math.abs(setSheet.compIconW - 14) <= 1 &&
        setSheet.compLabelWeight === '500' &&
        setSheet.compLabelSize === '12.5px' &&
        setSheet.compLabelOverflow <= 1 &&
        setSheet.compsMarginBottom === 14 &&
        // 合一浮层开着 → 胶囊整条隐藏（关掉后由 compClosed.barBack 证明恢复）
        setSheet.barHidden &&
        compClosed.sheetGone &&
        compClosed.cfOpen &&
        compClosed.barBack &&
        // ---- 顶栏整条删除（标题 / × 的节点都不在）；第一排归工具条 ----
        setSheet.headCount === 0 &&
        setSheet.titleCount === 0 &&
        setSheet.closeCount === 0 &&
        // ---- 第二排：左对齐合排「主题 · 当前主题名」（22px 高 + 6px 下距） ----
        setSheet.themeHeadHeight >= 21 &&
        setSheet.themeHeadHeight <= 23 &&
        setSheet.themeHeadMarginBottom === 6 &&
        setSheet.themeLabelSize === '12.5px' &&
        setSheet.themeLabelOpacity === '0.85' &&
        setSheet.currentSize === '12.5px' &&
        setSheet.dotText === '·' &&
        Math.abs(setSheet.themeLabelTop - setSheet.currentTop) <= 2 &&
        Math.abs(setSheet.dotTop - setSheet.currentTop) <= 2 &&
        // 名字在「主题 ·」右边紧挨着，不是被推到行尾（两端分散）
        setSheet.labelRight <= setSheet.dotRight &&
        setSheet.dotRight <= setSheet.currentLeft &&
        // ---- 只剩三段、顺序固定；桌面那套行都不许出现 ----
        setSheet.blockIds.join('/') === 'theme/uiScale/fontSize' &&
        setSheet.rowIds.join('/') === 'uiScale/fontSize' &&
        !setSheet.hasPrimaryRow &&
        setSheet.hasLegacyRows === 0 &&
        setSheet.submenuCount === 0 &&
        !setSheet.hasShortcutHint &&
        // ---- 主题条：10 列等宽铺满的 28px 触控钮 + 20px 扁平方片（无横滑、无右侧空洞） ----
        setSheet.themeChipCount >= 10 &&
        setSheet.chipHeight === 28 &&
        setSheet.chipBg === 'rgba(0, 0, 0, 0)' &&
        // 扁平矩形（宽 > 高）、圆角 5px —— 不再是 24×16 的定宽片
        setSheet.discHeight === 20 &&
        setSheet.discWidth > 20 &&
        setSheet.discRadius === '5px' &&
        // 色片的「面」不许全同 —— 全同 = 退回了 2.6 那种「十颗全蓝点」
        new Set(setSheet.discSurfaces).size >= 5 &&
        Math.max(...setSheet.themeChipTops) - Math.min(...setSheet.themeChipTops) <= 2 &&
        // 铺满全宽：首枚左沿 / 末枚右沿与第一排工具条左右边对齐（≤3px），且无横向溢出
        Math.abs(setSheet.firstDiscLeft - setSheet.compLeft) <= 3 &&
        Math.abs(setSheet.lastDiscRight - setSheet.compRight) <= 3 &&
        setSheet.swatchesScrollWidth <= setSheet.swatchesClientWidth + 2 &&
        setSheet.swatchesMarginBottom === 14 &&
        // 点色片：顶行当前名与 is-on 当场跟过去，再点回 dark 复原（后续步骤仍是深色基线）
        setSheet.onChipId === 'dark' &&
        setSheet.currentNameAfter === '紫夜' &&
        setSheet.onChipIdAfter === 'dusk' &&
        setSheet.stillOpenAfterTheme &&
        setSheet.currentNameRestored === '深色' &&
        setSheet.onChipIdRestored === 'dark' &&
        // ---- 第三排：2 列单行紧凑步进条（缩放 / 字号），同排同宽 ----
        setSheet.rowLabels.join('/') === '缩放/字号' &&
        setSheet.rowHeights.every((h) => Math.abs(h - 36) <= 1) &&
        Math.max(...setSheet.rowTops) - Math.min(...setSheet.rowTops) <= 2 &&
        Math.max(...setSheet.rowWidths) - Math.min(...setSheet.rowWidths) <= 2 &&
        setSheet.rowBg === 'rgba(128, 128, 128, 0.12)' &&
        setSheet.rowRadius === '8px' &&
        setSheet.rowPadding === '0px 4px 0px 12px' &&
        setSheet.rowGap === '4px' &&
        setSheet.rowLabelSize === '12.5px' &&
        // 内联步进组：块内不再嵌套第二层灰胶囊
        setSheet.stepperBg === 'rgba(0, 0, 0, 0)' &&
        setSheet.stepperGap === '2px' &&
        // ---- 步进钮：± 是 11px 内联 SVG（等粗 1.6）、热区 26×28、读数 36px 定宽 ----
        setSheet.stepper.length === 2 &&
        setSheet.stepper.every((s) => s.w === 26 && s.h === 28 && s.svg) &&
        setSheet.stepper[0].stroke === '1.6px' &&
        setSheet.fontStepper.every((s) => s.svg && s.stroke === '1.6px') &&
        setSheet.valueSize === '12.5px' &&
        setSheet.valueWeight === '500' &&
        setSheet.valueMinWidth === '36px' &&
        setSheet.scaleMinusDisabled &&
        setSheet.fontAfter === setSheet.fontBefore + 1 &&
        setSheet.stillOpen &&
        // ---- 底部不再存在独立的「全部设置」行（第 3 枚工具按钮取代它） ----
        !setSheet.hasAllRow &&
        // ---- 三段左右基准：工具条 / 主题标签 / 步进条三组各贴同一条 14px 内衬线 ----
        sameLine(setSheet.leftEdges) &&
        sameLine(setSheet.rightEdges) &&
        Math.abs(setSheet.chipLeft - setSheet.leftEdges[0]) <= 3 &&
        setSheet.leftEdges[0] - setSheet.left === 14 &&
        setSheet.sheetInnerWidth - (setSheet.rightEdges[0] - setSheet.left) === 14 &&
        afterOpenSettings.sheetGone &&
        afterOpenSettings.settingsVisible &&
        afterOpenSettings.settingsTabActive &&
        afterOpenSettings.barBack,
      {
        // record 只打 460 字：这里挑最能说明问题的标量（宽高行高与三块的 id 都在）
        comps: setSheet && {
          n: `${setSheet.compCount}块[${setSheet.compLabels.join('/')}]`,
          geo: `${setSheet.compCols}列 ${setSheet.compHeight}h r${setSheet.compRadius} g${setSheet.compGap}`,
          w: setSheet.compWidths.join('+'),
          barZ: setSheet.barZ,
          barHidden: setSheet.barHidden,
        },
        compClosed,
        set: setSheet && {
          box: `${setSheet.width}@${setSheet.left},${setSheet.bottom}`,
          head: `${setSheet.headCount}h/${setSheet.dividerCount}d/${setSheet.contentInset}in`,
          blocks: setSheet.blockIds.join('/'),
          themeRow: `${setSheet.labelRight}>${setSheet.dotRight}·${setSheet.currentLeft}[${setSheet.currentName}] h${setSheet.themeHeadHeight}`,
          chips: `${setSheet.themeChipCount}颗 ${setSheet.chipHeight}h 片${setSheet.discSize}r${setSheet.discRadius} 面${new Set(setSheet.discSurfaces).size}种`,
          chipRows: Math.max(...setSheet.themeChipTops) - Math.min(...setSheet.themeChipTops),
          // 铺满全宽：首枚左沿 / 末枚右沿 vs 工具条左右边，swatches 的溢出量
          align: `${setSheet.firstDiscLeft}/${setSheet.compLeft}..${setSheet.lastDiscRight}/${setSheet.compRight} 溢${setSheet.swatchesOverflow}`,
          theme: `${setSheet.onChipId}→${setSheet.onChipIdAfter}(${setSheet.currentNameAfter})→${setSheet.onChipIdRestored}`,
          rows: `${setSheet.rowIds.join('/')}[${setSheet.rowLabels.join('/')}] ${setSheet.rowTops.join('=')}h ${setSheet.rowWidths.join('+')}w ${setSheet.rowBg.replace(/\s/g, '')}r${setSheet.rowRadius}`,
          stepper: `bg${setSheet.stepperBg.replace(/\s/g, '')} g${setSheet.stepperGap}`,
          step: setSheet.stepper.map((s) => `${s.w}x${s.h}/${s.stroke}`).join(' '),
          lines: `${setSheet.leftEdges.join('/')}/${setSheet.chipLeft} | ${setSheet.rightEdges.join('/')}`,
          font: `${setSheet.fontBefore}→${setSheet.fontAfter} @${setSheet.valueMinWidth}/${setSheet.valueWeight}`,
          allRow: setSheet.hasAllRow,
          // Step 2.8：遮罩浓度@下沿/栏顶·命中颗数 ｜ 面/边/影/圆角（都与抽屉基准对照）
          dim: `${setSheet.scrimBg}${setSheet.scrimBg === drawerRef.scrimBg ? '=抽屉' : '≠抽屉'}@${setSheet.scrimBottom}/barHidden:${setSheet.barHidden}`,
          surf: `${setSheet.sheetBg === drawerRef.paneBg ? '面=抽屉' : setSheet.sheetBg}|${setSheet.sheetBorder}|${setSheet.sheetShadow === drawerRef.paneShadow ? '影=抽屉' : setSheet.sheetShadow}|${setSheet.sheetRadius}`,
        },
        after: afterOpenSettings,
      },
    )

    // [STEP2_8_ASSERTIONS] 合一浮层与文件抽屉**同源**：面 / 边 / 影 / 圆角 / 遮罩浓度
    //
    // 单独立一条（而不是塞进 J2）：这一组压的是「外圈那根白线」与「编辑区没被压暗」两个
    // 具体报障，失败时要一眼看清是**哪一样**对不上，而不是笼统的「J2 红了」。
    // 基准全部来自 drawerRef（抽屉展开那一刻实测的 .pane--tests 与 .drawer-scrim）：
    //   · 面：--bg-sidebar-solid 实底，与抽屉同一个颜色；
    //   · 边：0px —— 抽屉特意不写真 border（pinSidebarWidth 靠 border 宽反算内容宽），
    //         浮层跟着不画，这就是那圈白线的根；
    //   · 影：`0 12px 28px rgba(0,0,0,.28)` 纯黑扩散影，不是 --menu-shadow（首层 0 0 1px 贴边环）；
    //   · 圆角：--island-radius（两边同一个 token）；
    //   · 遮罩：同一个 --drawer-scrim 令牌 ⇒ computed 颜色必须逐字相等，且全屏覆盖。
    record(
      'J2b. 合一浮层与文件抽屉同源：无外框描边 / 面与影照抄 / 遮罩全屏同浓度',
      !!setSheet && dimmedOk(setSheet) && surfaceOk(setSheet),
      {
        ref: {
          scrim: `${drawerRef.scrimBg}@${drawerRef.scrimBottom}`,
          pane: `${drawerRef.paneBg}|${drawerRef.paneBorder}|${drawerRef.paneShadow}|${drawerRef.paneRadius}`,
        },
        set: setSheet && {
          scrim: `${setSheet.scrimBg}@${setSheet.scrimTop},${setSheet.scrimBottom}/barHidden:${setSheet.barHidden}`,
          // 描边 / 投影 / 圆角 / 伪元素四项一起打：白线的任何一种来源都能一眼看出
          surface: `${setSheet.sheetBg}|${setSheet.sheetBorder}|${setSheet.sheetRadius}|after:${setSheet.sheetAfter}`,
          shadow: setSheet.sheetShadow,
          outline: setSheet.sheetOutline,
          backdrop: setSheet.sheetBackdrop,
        },
      },
    )

    // [STEP3_ASSERTIONS] 窄屏倒计时胶囊（2026-12-10 Step 3）
    //
    // 这一组压的是「浮卡在窄屏不许变成一个盖住编辑区的大件」：
    //   a) 从组件菜单打开 → **默认就是胶囊**（120×36、999 圆角、z110、无遮罩），
    //      落点在图标栏上沿之上（不压那四格），卡片之外的地方命中测试打不到它；
    //   b) 点胶囊 → 设置卡整张收进视口（窄屏只有一屏，露一半等于主按钮摸不着），
    //      抬头里「收起为胶囊」与「关闭窗口」两颗都在，缩放手柄回家；
    //   c) 开始倒计时 → **44px 单行横条**（结构二）：四段同一中线、无横溢、无顶栏，
    //      贴底 2px 进度条；暂停 / 继续只换 aria-label 与进度色；再收起，读数在走；
    //   d) 拖胶囊：拖得动、拖完仍是胶囊（不能被「拖完补发的那一发 click」展开）、仍在视口里；
    //   e) 再点展开仍是横条 →「停止」回到设置态 → 关闭钮收场。
    //
    // ⚠️ 展开那一发会登记 `swallowGestureTail`（800ms）：之后的点击必须等它过期，
    // 否则脚本的下一发点击会被当成「收尾」吞掉 —— 这正是下面那些 wait(850) 的由来。

    /** 卡片此刻的几何与形态（含「有没有压住图标栏」「有没有遮罩」两个判据） */
    const cardState = () =>
      page.evaluate(() => {
        const card = document.querySelector('.cd-card')
        if (!card) return null
        const r = card.getBoundingClientRect()
        const st = getComputedStyle(card)
        const bar = document.querySelector('.activity-bar')?.getBoundingClientRect() ?? null
        const scrim = document.querySelector('.menu-scrim')
        const drawerScrim = document.querySelector('.drawer-scrim')
        const hit = document.elementFromPoint(
          Math.round(window.innerWidth / 2),
          Math.round(window.innerHeight * 0.3),
        )
        return {
          compact: card.classList.contains('is-compact'),
          w: Math.round(r.width),
          h: Math.round(r.height),
          left: Math.round(r.left),
          top: Math.round(r.top),
          right: Math.round(r.right),
          bottom: Math.round(r.bottom),
          radius: parseFloat(st.borderTopLeftRadius),
          z: st.zIndex,
          position: st.position,
          // 2026-12-12 方案 B：三态统一纯平哑光外壳（实底 / 零描边 / 单层柔影）
          bg: st.backgroundColor,
          borderWidth: st.borderTopWidth,
          outline: `${st.outlineWidth} ${st.outlineStyle}`,
          shadow: st.boxShadow,
          // 横向溢出量：窄屏展开态宽度受 min(300px, 100vw - pad*2) 约束，必须为 0
          overflowX: card.scrollWidth - card.clientWidth,
          hasOps: card.querySelectorAll('.cd-op').length,
          hasProgress: !!card.querySelector('.cd-progress'),
          hasRing: !!card.querySelector('.cd-ring'),
          // 运行 / 暂停：44px 单行横条（结构二）
          hasBar: !!card.querySelector('.cd-bar'),
          barProgress: !!card.querySelector('.cd-bar__progress'),
          dotW: card.querySelector('.cd-dot')
            ? Math.round(card.querySelector('.cd-dot').getBoundingClientRect().width)
            : -1,
          headH: Math.round(card.querySelector('.cd-head')?.getBoundingClientRect().height ?? -1),
          time: card.querySelector('.cd-capsule__time')?.textContent?.trim() ?? '',
          hasCapsule: !!card.querySelector('.cd-capsule'),
          hasSetup: !!card.querySelector('.cd-setup'),
          // 2026-12-11 重构：收起 / 关闭都收进「⋯」菜单
          minimize: !!card.querySelector('[data-testid="cd-more"]'),
          closeBtn: !!card.querySelector('[data-testid="cd-start"]'),
          resizeHandle: !!card.querySelector('.cd-resize'),
          barTop: bar ? Math.round(bar.top) : null,
          viewportW: window.innerWidth,
          viewportH: window.innerHeight,
          // 浮卡是**非模态**的：它自己没有遮罩，抽屉那张也不该被它带出来
          hasScrim:
            (!!scrim && scrim.getClientRects().length > 0) ||
            (!!drawerScrim && getComputedStyle(drawerScrim).display !== 'none'),
          // 卡片之外仍应命中别的东西（证明它没铺一层透明命中层）
          hitCenter: hit ? String(hit.className).slice(0, 40) : '',
        }
      })

    const centerOf = (s) => ({
      x: Math.round(s.left + s.w / 2),
      y: Math.round(s.top + s.h / 2),
    })

    /**
     * 运行 / 暂停横条（2026-12-12 结构二）的现场：44px 高、四段同一水平行、
     * 无横向溢出、纯平外壳、双图标按钮只有图标没有文字、窗口三图标 13.5×13.5/1.6。
     */
    const barState = () =>
      page.evaluate(() => {
        const card = document.querySelector('.cd-card')
        if (!card) return null
        const r = card.getBoundingClientRect()
        const st = getComputedStyle(card)
        const partTop = (sel) => {
          const el = card.querySelector(sel)
          return el ? Math.round(el.getBoundingClientRect().top) : null
        }
        // 「同一水平行」按四段的中线比，而不是 top —— 6px 点与 15px 数字的盒高不同，
        // top 天然差几像素，中线才是真正的对齐判据（align-items: center）
        const partCenter = (sel) => {
          const el = card.querySelector(sel)
          if (!el) return null
          const b = el.getBoundingClientRect()
          return Math.round(b.top + b.height / 2)
        }
        const play = card.querySelector('[data-testid="cd-play"]')
        const ring = card.querySelector('.cd-ring')
        const arc = card.querySelector('.cd-ring__arc')
        const bar = card.querySelector('.cd-bar')
        const more = card.querySelector('[data-testid="cd-more"]')
        return {
          h: Math.round(r.height),
          w: Math.round(r.width),
          right: Math.round(r.right),
          bottom: Math.round(r.bottom),
          viewportW: window.innerWidth,
          viewportH: window.innerHeight,
          z: st.zIndex,
          position: st.position,
          bg: st.backgroundColor,
          borderWidth: st.borderTopWidth,
          outline: `${st.outlineWidth} ${st.outlineStyle}`,
          shadow: st.boxShadow,
          // 三段（进度环 / 数字 / 动作钮）必须落在同一水平行
          centers: ['.cd-ring', '.cd-bar__clock', '[data-testid="cd-play"]', '[data-testid="cd-more"]'].map(
            (sel) => partCenter(sel),
          ),
          overflowX: card.scrollWidth - card.clientWidth,
          barOverflow: bar ? bar.scrollWidth - bar.clientWidth : -1,
          hasHead: !!card.querySelector('.cd-head'),
          hasBody: !!card.querySelector('.cd-body'),
          hasOldProgress: !!card.querySelector('.cd-bar__progress'),
          hasOpsText: [...card.querySelectorAll('.cd-bar__btn')].some(
            (btn) => btn.textContent.trim().length > 0,
          ),
          btnCount: card.querySelectorAll('.cd-bar__btn').length,
          hasMore: !!more,
          ringSize: ring ? `${ring.getAttribute('width')}x${ring.getAttribute('height')}` : '',
          arcOffset: arc ? parseFloat(arc.getAttribute('stroke-dashoffset')) : -1,
          paused: bar ? bar.classList.contains('is-paused') : false,
          playLabel: play?.getAttribute('aria-label') ?? '',
          barTop: document.querySelector('.activity-bar')?.getBoundingClientRect().top ?? null,
        }
      })

    /** 点开「⋯」菜单并按文案执行其中一项 */
    const runMoreAction = async (label) => {
      await page.evaluate(() => document.querySelector('[data-testid="cd-more"]')?.click())
      await wait(250)
      await page.evaluate((text) => {
        const item = [...document.querySelectorAll('[role="menuitem"], .context-menu button')].find(
          (el) => el.textContent.trim() === text,
        )
        item?.click()
      }, label)
      await wait(300)
    }

    // ---- a) 合一浮层 → 倒计时：默认落成胶囊 ----
    // 窄屏组件入口已并入「···」的合一浮层顶部组件区（2026-12-12 全屏画布重构）。
    const opened = await tapBarItem('设置')
    await page.waitForSelector('.settings-menu.is-narrow-sheet', { visible: true, timeout: 10000 })
    await wait(450)
    const cdCellPoint = await page.evaluate(() => {
      const btn = [...document.querySelectorAll('.settings-sheet__comp')].find(
        (el) => el.querySelector('.settings-sheet__comp-label')?.textContent.trim() === '倒计时',
      )
      if (!btn) return null
      const r = btn.getBoundingClientRect()
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
    })
    if (cdCellPoint) await page.mouse.click(cdCellPoint.x, cdCellPoint.y)
    await page.waitForSelector('.cd-card', { visible: true, timeout: 10000 })
    await wait(500)
    const capA = await cardState()
    await page.screenshot({
      path: `${SHOTS}cp-17-narrow-countdown-capsule.png`,
      captureBeyondViewport: false,
    })

    // ---- b) 点胶囊 → 完整面板 ----
    const pA = centerOf(capA)
    await page.mouse.click(pA.x, pA.y)
    await wait(850)
    const capB = await cardState()
    await page.screenshot({
      path: `${SHOTS}cp-18-narrow-countdown-setup.png`,
      captureBeyondViewport: false,
    })

    // ---- c) 开始倒计时 → 44px 单行横条 → 暂停 / 继续 ----
    await page.evaluate(() => document.querySelector('[data-testid="cd-start"]')?.click())
    await page.waitForFunction(() => !!document.querySelector('.cd-bar'), { timeout: 10000 })
    await wait(1100)
    const barA = await barState()
    await page.screenshot({
      path: `${SHOTS}cp-19-narrow-countdown-running.png`,
      captureBeyondViewport: false,
    })
    const ringText = await page.evaluate(
      () => document.querySelector('.cd-clock')?.textContent?.trim() ?? '',
    )
    // 暂停：按钮 aria-label 立刻转成「继续」，底部进度条转次级灰
    await page.evaluate(() => document.querySelector('[data-testid="cd-play"]')?.click())
    await wait(380)
    const barPaused = await barState()
    // 继续：回到「暂停」标签 + 主色进度
    await page.evaluate(() => document.querySelector('[data-testid="cd-play"]')?.click())
    await wait(380)
    const barResumed = await barState()

    // 收起为胶囊
    await runMoreAction('收起为胶囊')
    await wait(600)
    const capC = await cardState()
    await wait(1300)
    const capD = await cardState()

    // ---- d) 拖胶囊：真手势拖到左上方 50×60 ----
    const pC = centerOf(capC)
    await page.mouse.move(pC.x, pC.y)
    await page.mouse.down()
    await page.mouse.move(pC.x - 50, pC.y - 60, { steps: 8 })
    await wait(120)
    await page.mouse.up()
    await wait(500)
    const capE = await cardState()

    // ---- e) 再展开（横条）→ 停止 → 回到设置态 → 关闭 ----
    const pE = centerOf(capE)
    await page.mouse.click(pE.x, pE.y)
    await wait(850)
    const capF = await cardState()
    await runMoreAction('停止倒计时')
    await wait(500)
    const afterStop = await cardState()
    await runMoreAction('关闭窗口')
    await wait(400)
    const cdClosed = await page.evaluate(() => !document.querySelector('.cd-card'))

    const insideViewport = (s) =>
      !!s && s.left >= 0 && s.top >= 0 && s.right <= s.viewportW && s.bottom <= s.viewportH
    const clearsBar = (s) => !!s && s.barTop !== null && s.bottom <= s.barTop + 1

    record(
      'J3. 窄屏倒计时（结构二）：纯平胶囊 120×36 / 设置条 300×44/ 运行横条 44px 单行',
      opened &&
        !!capA &&
        capA.compact &&
        capA.hasCapsule &&
        !capA.hasSetup &&
        Math.abs(capA.w - 120) <= 1 &&
        Math.abs(capA.h - 36) <= 1 &&
        capA.radius === 999 &&
        capA.borderWidth === '0px' &&
        capA.outline.endsWith('none') &&
        capA.bg === drawerRef.paneBg &&
        capA.shadow.includes('0px 8px 24px') &&
        !capA.shadow.includes('inset') &&
        capA.z === '110' &&
        capA.position === 'fixed' &&
        !capA.hasScrim &&
        capA.time === '05:00' &&
        insideViewport(capA) &&
        clearsBar(capA) &&
        !capA.hitCenter.startsWith('cd-') &&
        // 展开：纯平完整卡（零描边 / 单层柔影 / 无横向溢出），整张在视口里、顶部让开页签栏
        !!capB &&
        !capB.compact &&
        capB.hasSetup &&
        capB.minimize &&
        capB.closeBtn &&
        !capB.resizeHandle &&
        Math.abs(capB.w - 300) <= 2 &&
        Math.abs(capB.h - 44) <= 2 &&
        capB.borderWidth === '0px' &&
        capB.outline.endsWith('none') &&
        capB.shadow.includes('0px 2px 8px') &&
        !capB.shadow.includes('inset') &&
        capB.overflowX <= 0 &&
        capB.top >= 44 &&
        insideViewport(capB) &&
        clearsBar(capB) &&
        !capB.hasScrim &&
        // ---- 运行态：44px 单行极客横条（四段同一中线 / 无横溢 / 无顶栏 / 图标无文字）----
        !!barA &&
        Math.abs(barA.h - 44) <= 2 &&
        barA.w <= barA.viewportW - 16 &&
        barA.overflowX <= 0 &&
        barA.barOverflow <= 0 &&
        Math.max(...barA.centers) - Math.min(...barA.centers) <= 2 &&
        !barA.hasHead &&
        !barA.hasBody &&
        !barA.hasOpsText &&
        barA.borderWidth === '0px' &&
        barA.outline.endsWith('none') &&
        barA.shadow.includes('0px 2px 8px') &&
        !barA.hasOldProgress &&
        barA.hasMore &&
        barA.btnCount === 2 &&
        barA.ringSize === '20x20' &&
        barA.arcOffset >= 0 &&
        barA.position === 'fixed' &&
        barA.barTop !== null &&
        barA.bottom <= barA.barTop &&
        // 暂停 / 继续：aria-label 互转、进度条转次级灰，高度不变
        !!barPaused &&
        barPaused.playLabel === '继续' &&
        barPaused.paused &&
        Math.abs(barPaused.h - 44) <= 2 &&
        !!barResumed &&
        barResumed.playLabel === '暂停' &&
        !barResumed.paused &&
        // 收小后仍是胶囊，读数在走
        !!capC &&
        capC.compact &&
        !!ringText &&
        !!capC.time &&
        capC.time !== capD.time &&
        // 拖完还在胶囊里、位置变了、没被拖出视口
        !!capE &&
        capE.compact &&
        (capE.left !== capC.left || capE.top !== capC.top) &&
        insideViewport(capE) &&
        // 再展开仍是 44px 横条；「停止」回到设置态（200 高 = 锁定的最小高度、调节区在）
        !!capF &&
        !capF.compact &&
        capF.hasBar &&
        Math.abs(capF.h - 44) <= 2 &&
        !!afterStop &&
        afterStop.hasSetup &&
        Math.abs(afterStop.h - 44) <= 2 &&
        cdClosed,
      {
        capA: capA && {
          size: `${capA.w}x${capA.h}`,
          at: `${capA.left},${capA.top}`,
          radius: capA.radius,
          shell: `${capA.bg}/${capA.borderWidth}/${capA.shadow}`,
          time: capA.time,
          barTop: capA.barTop,
          scrim: capA.hasScrim,
        },
        capB: capB && {
          compact: capB.compact,
          size: `${capB.w}x${capB.h}`,
          at: `${capB.left},${capB.top}`,
          min: capB.minimize,
          close: capB.closeBtn,
          shell: `${capB.borderWidth}/${capB.outline}/溢${capB.overflowX}`,
        },
        text: ringText,
        bar: barA && {
          size: `${barA.w}x${barA.h}`,
          centers: barA.centers.join('/'),
          shell: `${barA.bg}/${barA.borderWidth}/${barA.outline}`,
          ring: barA.ringSize,
          barTop: barA.barTop,
        },
        pause: barPaused && { label: barPaused.playLabel, fill: barPaused.paused },
        resume: barResumed && { label: barResumed.playLabel, fill: barResumed.paused },
        tick: `${capC?.time}→${capD?.time}`,
        drag: capE && { at: `${capE.left},${capE.top}`, compact: capE.compact },
        reopened: capF && { compact: capF.compact, h: capF.h, bar: capF.hasBar },
        stopped: afterStop && { setup: afterStop.hasSetup, h: afterStop.h },
        cdClosed,
      },
    )

    // [STEP4_ASSERTIONS] 从折叠图标栏把「评测」拖进编辑区（2026-12-11 修的回归）
    //
    // 起因：`ActivityBar.onPanelPointerDown` 里一句 `if (isNarrowLayout()) return`
    // 把「点按开关」和「拖出口」一起砍了 —— 按下就返回，`beginTestsPaneDrag` 根本没
    // 执行，连跟手的幽灵都不出现，用户看到的就是「拖不动」。这一组把两条语义分开锁：
    //   ① 真手势（按下 → 过 5px 阈值 → 移到编辑区底部带 → 松手）：编辑区长出评测岛；
    //   ② 随后一次点按仍是开关（把岛关掉）—— 拖拽不许把点按语义吃掉。
    // 顺带压住「拖完补发的那一发 click」：松手后要等过吞点窗口，岛还在才算数。
    const islandState = () =>
      page.evaluate(() => {
        const pane = document.querySelector('.editor-grid .tests-pane')
        const cell = pane?.closest('.editor-grid__cell')
        const r = cell?.getBoundingClientRect()
        const grid = document.querySelector('.editor-grid')?.getBoundingClientRect()
        return {
          present: !!pane,
          cell: r
            ? {
                x: Math.round(r.x),
                y: Math.round(r.y),
                w: Math.round(r.width),
                h: Math.round(r.height),
              }
            : null,
          grid: grid
            ? {
                x: Math.round(grid.x),
                y: Math.round(grid.y),
                w: Math.round(grid.width),
                h: Math.round(grid.height),
              }
            : null,
        }
      })
    const testsBarPoint = () =>
      page.evaluate(() => {
        const el = document.querySelector('.activity-bar__item[data-panel="tests"]')
        const r = el?.getBoundingClientRect()
        return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null
      })

    // 归位：岛若还开着，先点一下关掉（否则「从无到有」这件事无从观察）
    const beforeDrag = await islandState()
    if (beforeDrag.present) {
      const q = await testsBarPoint()
      await page.mouse.click(q.x, q.y)
      await wait(700)
    }
    const clean = !(await islandState()).present
    const gridBefore = (await islandState()).grid
    const from = await testsBarPoint()
    let draggingSeen = false
    let afterDrag = null
    let stayed = false
    let afterTap = null
    if (from) {
      await page.mouse.move(from.x, from.y)
      await page.mouse.down()
      // 先纵向过 5px 阈值：`onMove` 只在这之后挂 `is-tests-pane-dragging`
      await page.mouse.move(from.x, from.y - 16, { steps: 3 })
      await wait(90)
      // 落到底部带（ry > 0.56）：窄屏的岛只能是底部那一侧
      const midX = gridBefore ? gridBefore.x + Math.round(gridBefore.w / 2) : 195
      const midY = gridBefore ? gridBefore.y + Math.round(gridBefore.h * 0.7) : 300
      await page.mouse.move(midX, midY, { steps: 14 })
      await wait(160)
      draggingSeen = await page.evaluate(() =>
        document.body.classList.contains('is-tests-pane-dragging'),
      )
      await page.mouse.up()
      await wait(800)
      afterDrag = await islandState()
      // 吞点窗口（350ms 标记 / 800ms 兜底）过后岛仍在：拖完那发 click 没把它关掉
      await wait(700)
      stayed = (await islandState()).present
      const q = await testsBarPoint()
      await page.mouse.click(q.x, q.y)
      await wait(700)
      afterTap = await islandState()
    }

    // 底部岛：贴在编辑网格的下半屏（share 0.5），不是整屏也不是顶部
    const atBottom =
      !!afterDrag?.cell &&
      !!afterDrag?.grid &&
      Math.abs(afterDrag.cell.y - (afterDrag.grid.y + afterDrag.grid.h / 2)) <= 24 &&
      Math.abs(afterDrag.cell.h - afterDrag.grid.h / 2) <= 24

    record(
      'J4. 窄屏：从折叠图标栏把评测拖进编辑区 / 点按仍是开关',
      clean && !!from && draggingSeen && !!afterDrag?.present && atBottom && stayed && !!afterTap && !afterTap.present,
      {
        from,
        draggingSeen,
        island: afterDrag?.cell ?? null,
        grid: afterDrag?.grid ?? null,
        stayed,
        tapKeptOpen: afterTap?.present ?? null,
      },
    )
    // [STEP5_ASSERTIONS] 模态浮层打开时胶囊整条隐藏、点遮罩关闭后原地恢复（2026-12-12 收口）
    //
    // 口径：文件抽屉与合一浮层都是「模态」的 —— 打开即整条收起胶囊（抽屉走 App.vue 的
    // v-show，浮层走 ActivityBar 的 is-capsule-hidden），遮罩全屏压暗；点遮罩关闭后
    // 胶囊立刻回来。非模态的评测岛不在此列（J1 已锁「岛开着胶囊仍在」）。
    // 这一组把三条路径各点一遍：浮层开 → 点遮罩收 → 抽屉开 → 点遮罩收 → 岛开（胶囊常驻）。
    const shellMix = () =>
      page.evaluate(() => {
        const scrim = document.querySelector('.menu-scrim')
        const sr = scrim?.getBoundingClientRect()
        const bar = document.querySelector('.activity-bar')
        const barRect = bar?.getBoundingClientRect() ?? null
        const drawerScrim = document.querySelector('.drawer-scrim')
        const st = scrim ? getComputedStyle(scrim) : null
        const alphaOf = (c) => {
          const m = /rgba?\(([^)]+)\)/.exec(c ?? '')
          if (!m) return 0
          const p = m[1].split(',').map((v) => Number.parseFloat(v))
          return p.length === 4 ? p[3] : 1
        }
        return {
          sheetOpen: !!document.querySelector('.settings-menu'),
          drawerOpen: !document.querySelector('.workspace')?.classList.contains('is-collapsed'),
          island: !!document.querySelector('.editor-grid .tests-pane'),
          drawerScrimShown:
            !!drawerScrim && getComputedStyle(drawerScrim).display !== 'none',
          scrimOpen: !!scrim,
          scrimDimmed: !!scrim?.classList.contains('is-dimmed'),
          scrimZ: st?.zIndex ?? null,
          scrimBg: st?.backgroundColor ?? '',
          scrimAlpha: alphaOf(st?.backgroundColor),
          scrimTop: sr ? Math.round(sr.top) : null,
          scrimBottom: sr ? Math.round(sr.bottom) : null,
          viewportH: window.innerHeight,
          barHidden: !bar || bar.getClientRects().length === 0,
          barTop: barRect && barRect.height > 0 ? Math.round(barRect.top) : null,
        }
      })

    const barPoint = (sel) =>
      page.evaluate((s) => {
        const r = document.querySelector(s)?.getBoundingClientRect()
        return r && r.width > 0
          ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
          : null
      }, sel)

    const EXPLORER = '.activity-bar__item[data-panel="explorer"]'
    const TESTS = '.activity-bar__item[data-panel="tests"]'
    const GEAR = '.activity-bar__item[aria-label="设置"]'

    // 归位：岛 / 抽屉若还开着，先收掉（J4 结束时应已干净，这里兜底）。
    // ⚠️ 抽屉开着时胶囊是 display:none，量不到坐标 —— 走抽屉遮罩收起。
    if ((await shellMix()).island) {
      const p = await barPoint(TESTS)
      if (p) await page.mouse.click(p.x, p.y)
      await wait(700)
    }
    if ((await shellMix()).drawerOpen) {
      await page.mouse.click(370, 420)
      await wait(700)
    }

    const before = await shellMix()

    // ---- ① 合一浮层：胶囊打开 → 胶囊隐藏；点遮罩 → 浮层收、胶囊回 ----
    const gearPoint = await barPoint(GEAR)
    await page.mouse.click(gearPoint.x, gearPoint.y)
    await wait(900)
    const sheetOpen = await shellMix()
    await page.mouse.click(195, 200)
    await wait(700)
    const sheetClosed = await shellMix()

    // ---- ② 文件抽屉：胶囊打开 → 胶囊隐藏；点抽屉遮罩 → 抽屉收、胶囊回 ----
    const explorerPoint = await barPoint(EXPLORER)
    await page.mouse.click(explorerPoint.x, explorerPoint.y)
    await wait(900)
    const drawerOpen = await shellMix()
    await page.mouse.click(370, 420)
    await wait(700)
    const drawerClosed = await shellMix()

    // ---- ③ 评测岛（非模态）：胶囊保持可见 ----
    const testsPoint = await barPoint(TESTS)
    await page.mouse.click(testsPoint.x, testsPoint.y)
    await wait(1000)
    const islandOpen = await shellMix()

    record(
      'J5. 窄屏：抽屉 / 合一浮层打开时胶囊隐藏，点遮罩关闭后恢复；评测岛时胶囊常驻',
      !!before &&
        !before.barHidden &&
        !before.sheetOpen &&
        !before.drawerOpen &&
        // ① 浮层：胶囊隐藏 + 遮罩全屏压暗（与抽屉同浓度、alpha 肉眼可辨）
        sheetOpen.sheetOpen &&
        sheetOpen.barHidden &&
        sheetOpen.scrimOpen &&
        sheetOpen.scrimDimmed &&
        sheetOpen.scrimZ === '124' &&
        sheetOpen.scrimTop === 0 &&
        sheetOpen.scrimBottom >= sheetOpen.viewportH - 2 &&
        sheetOpen.scrimAlpha >= 0.2 &&
        // 点遮罩：浮层收、遮罩撤、胶囊回
        !sheetClosed.sheetOpen &&
        !sheetClosed.scrimOpen &&
        !sheetClosed.barHidden &&
        !sheetClosed.drawerOpen &&
        // ② 抽屉：胶囊隐藏、抽屉遮罩在
        drawerOpen.drawerOpen &&
        drawerOpen.barHidden &&
        drawerOpen.drawerScrimShown &&
        // 点遮罩：抽屉收、胶囊回
        !drawerClosed.drawerOpen &&
        !drawerClosed.barHidden &&
        // ③ 评测岛：非模态，胶囊常驻
        islandOpen.island &&
        !islandOpen.barHidden,
      {
        before: `barHidden:${before.barHidden}`,
        sheet: `open:${sheetOpen.sheetOpen} barHidden:${sheetOpen.barHidden} scrim:${sheetOpen.scrimZ}/${sheetOpen.scrimBg}/${sheetOpen.scrimTop}-${sheetOpen.scrimBottom} a${sheetOpen.scrimAlpha}`,
        sheetClosed: `open:${sheetClosed.sheetOpen} scrim:${sheetClosed.scrimOpen} barHidden:${sheetClosed.barHidden}`,
        drawer: `open:${drawerOpen.drawerOpen} barHidden:${drawerOpen.barHidden} scrim:${drawerOpen.drawerScrimShown}`,
        drawerClosed: `open:${drawerClosed.drawerOpen} barHidden:${drawerClosed.barHidden}`,
        island: `open:${islandOpen.island} barHidden:${islandOpen.barHidden}`,
      },
    )
  } finally {
    await context.close()
  }
}

await waitForServer()

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-gpu'],
})

let exitCode = 0
try {
  const page = await browser.newPage()
  await page.setViewport({ width: 1680, height: 1000, deviceScaleFactor: 1 })
  page.on('console', (msg) => {
    if (msg.type() === 'error' || msg.type() === 'warning') {
      logs.push(`[${msg.type()}] ${String(msg.text()).slice(0, 200)}`)
    }
  })
  page.on('pageerror', (err) => logs.push(`[pageerror] ${String(err.message).slice(0, 240)}`))

  await step('A. 首屏：Monaco 与评测面板真实渲染', async () => {
    await page.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await page.waitForSelector('.monaco-editor', { visible: true, timeout: 40000 })
    // Monaco 画出行 ≠ 工作区就绪（VFS 根是在 init() 里索引的，界面会先渲染出来）。
    // 首启要等 /main.cpp 真的被打开、正文落进编辑器，再往下读面板状态，否则会抓到
    // 「编辑器还空着」的中间态（届时侧栏停在哪儿都不作数）。
    await page.waitForFunction(() => document.querySelectorAll('.view-line').length > 3, {
      timeout: 40000,
    })
    // 新契约（2026-09 统一侧边栏）：侧边栏默认停在「资源管理器」，评测面板被 v-show 藏着。
    // 先确认页头那枚胶囊在，再点过去，面板才真的渲染出来——这也是切面板这条路本身的回归。
    // 首启的虚拟工作区**没有样例**：样例只来自当前文件的 config.tests（见 App.vue 的
    // normalizeTests），而 /main.cpp 是普通模板，所以这里守的是空态，不是在数卡片。
    // 切换器全站只有一份（2026-10-11 上提到 Sidebar 的共享页头），直接在页头里找；
    // 段位带短标签（窄屏退回纯图标），所以认 aria-label / data-panel 而不是 textContent。
    // 面板那枚胶囊整体是一颗 toggle，文案是「将要去的那一个」；两段在它里面，
    // 所以这里钉住的是「胶囊在（且说的是去向）+ 两段都渲染出来了」。
    // 同上：按可见性过滤（页头里还挂着窄屏才显示的「收起侧栏」那颗，桌面下是 display: none）
    const tabs = await page.evaluate(() => {
      const head = document.querySelector('.sidebar__head')
      return [...(head?.querySelectorAll('.sidebar-switcher__pill, .sidebar-switcher__tab') ?? [])]
        .filter((el) => el.getClientRects().length > 0)
        .map((el) => el.getAttribute('aria-label'))
    })
    const segIds = await page.evaluate(() => {
      const head = document.querySelector('.sidebar__head')
      return [...(head?.querySelectorAll('.sidebar-switcher__seg') ?? [])].map(
        (el) => el.dataset.panel,
      )
    })
    await showPanel(page, 'tests')
    await page.waitForSelector('.cases .empty', { visible: true, timeout: 20000 })
    const state = await probe(page)
    await page.screenshot({ path: `${SHOTS}cp-1-default-right.png` })
    const ok =
      // 「组件」那颗是侧栏页头的第三颗控件（2026-10 加入），清单按可见顺序写全
      tabs.join('/') === '切换到评测样例/组件/设置' &&
      segIds.join('/') === 'explorer/tests' &&
      state.sidebarSegActive.join('/') === 'tests' &&
      state.sidebarPanel === 'tests' &&
      !state.topbarPresent &&
      state.workspaceTop === 0 &&
      state.codeLineCount > 3 &&
      state.editorText.includes('include') &&
      !state.minimapVisible &&
      state.flexDirection === 'row' &&
      state.cardCount === 0 &&
      state.stdinBoxes === 0 &&
      state.readonlyOuts === 0 &&
      state.storedPanel === 'left' &&
      !state.horizontalScroll
    record('A. 首屏：Monaco 与评测面板真实渲染', ok, state)
    process.stdout.write('')
  })

  await step('B. 切换布局：order 换序，DOM/Monaco 不重建', async () => {
    const monacoBefore = await page.evaluate(() => {
      const el = document.querySelector('.monaco-editor')
      el.dataset.marker = 'keep-me'
      return el.dataset.marker
    })
    // 新架构：换边入口在「设置」页签里。打开设置 → 选「右侧」→ 关掉页签回到代码。
    // 打开设置现在要走两步（2026-10-11）：侧栏页头那颗齿轮先弹出 Quick Settings 菜单，
    // 再由菜单里的「打开设置面板…」开出编辑区里那个页签 —— 齿轮本身不再直接开页签。
    await page.evaluate(async () => {
      const btn = [
        ...(document
          .querySelector('.sidebar__head')
          ?.querySelectorAll('.sidebar-switcher__tab') ?? []),
      ].find((el) => el.getAttribute('aria-label') === '设置')
      btn?.click()
      await new Promise((resolve) => setTimeout(resolve, 120))
      const row = [...document.querySelectorAll('.settings-menu__row')].find((el) =>
        el.textContent.includes('打开设置面板'),
      )
      row?.querySelector('.settings-menu__item')?.click()
    })
    await wait(500)
    const settingsShown = await page.evaluate(() => {
      const view = document.querySelector('.settings-view')
      const tab = [...document.querySelectorAll('.editor-tabs__item')].find((el) =>
        el.textContent.includes('设置'),
      )
      return {
        viewVisible: !!view && view.getBoundingClientRect().width > 0,
        tabActive: tab?.classList.contains('editor-tabs__item--active') ?? false,
        menuTrigger: !!document.querySelector('.settings-menu'),
      }
    })
    // 目录换成「齿轮 + Quick Settings 下拉菜单」后，分类藏在「设置分类」的二级子菜单里。
    // 从菜单里逐项点开、要求它真的渲染出内容：分类是 v-else-if 互斥的，所以每一项点开后
    // `section.setting-group` 必须恰好是 1 个，且设置视图的目录里当前那一项就是刚点的那个。
    // ⚠️ 2026-11-07 起横滑翻页要「两页一起走」，设置正文是**一页一个** DOM（`.settings-pane`，
    // 当前页 + 左右各一页都在树里），所以「恰好 1 个」这个契约点搬到了**当前页内部**：
    // `.settings-pane--current` 必须恰好 1 个，它里面的 `section.setting-group` 恰好 1 个。
    //
    // 三个契约点跟着实现走（2026-10-11）：
    // - 齿轮是侧栏页头里 aria-label 为「设置」的那颗 `.sidebar-switcher__tab`，
    //   而 `.settings-menu` 是**弹出来的浮层本身**，不能再拿它当触发器点；
    // - 菜单项统一是 `.settings-menu__item`（二级那批额外带 `--sub`）；
    // - 「设置分类」选完会连菜单一起收掉（它把人送到设置面板去），所以每一项都要重开一次。
    const navCoverage = await page.evaluate(async () => {
      const gear = () => {
        return [
          ...(document
            .querySelector('.sidebar__head')
            ?.querySelectorAll('.sidebar-switcher__tab') ?? []),
        ].find((el) => el.getAttribute('aria-label') === '设置')
      }
      const tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
      const labelOf = (el) => el?.querySelector('.settings-menu__label')?.textContent?.trim() ?? ''
      /**
       * 重开菜单并展开「设置分类」的二级，返回那一批子项。
       * 齿轮是 toggle：上一步可能把菜单留在开着的状态，先按一次把状态归零再开，
       * 否则这一次点下去是「关」。
       */
      const openSections = async () => {
        if (document.querySelector('.settings-menu')) gear()?.click()
        await tick(90)
        gear()?.click()
        await tick(120)
        if (!document.querySelector('.settings-menu')) {
          gear()?.click()
          await tick(120)
        }
        const row = [...document.querySelectorAll('.settings-menu__row')].find((el) =>
          el.textContent.includes('设置分类'),
        )
        row?.querySelector('.settings-menu__item')?.click()
        await tick(90)
        return [...document.querySelectorAll('.settings-menu__sub .settings-menu__item--sub')]
      }

      const labels = (await openSections()).map(labelOf)
      // 先随便选一项把菜单收掉，回到「设置已打开」这个稳定状态
      const first = document.querySelector('.settings-menu__sub .settings-menu__item--sub')
      first?.click()
      await tick(80)

      const results = []
      for (const label of labels) {
        const items = await openSections()
        const target = items.find((el) => labelOf(el) === label)
        target?.click()
        await tick(80)
        const current = document.querySelectorAll('.settings-pane--current')
        results.push({
          label,
          current:
            document.querySelector('.settings-nav__item--active .settings-nav__label')?.textContent?.trim() ===
            label,
          panes: current.length,
          // 普通分类的「页」就是那个 section 自己，云端那页是包着两张卡的 div —— 两头都算上
          groups: current[0]
            ? (current[0].matches('section.setting-group') ? 1 : 0) +
              current[0].querySelectorAll('section.setting-group').length
            : 0,
          textLength: (current[0]?.textContent ?? '').trim().length,
        })
      }
      return results
    })
    const navOk =
      navCoverage.length > 0 &&
      navCoverage.every((entry) => entry.current && entry.panes === 1 && entry.groups === 1 && entry.textLength > 0)

    // 换边入口（侧边栏位置）在「外观」这一组里。目录改成菜单后，仍显式从菜单里点「外观」，
    // 这样默认分类以后再变，这一步也不会跟着坏。
    await page.evaluate(async () => {
      const tick = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
      const gear = () => {
        return [
          ...(document
            .querySelector('.sidebar__head')
            ?.querySelectorAll('.sidebar-switcher__tab') ?? []),
        ].find((el) => el.getAttribute('aria-label') === '设置')
      }
      gear()?.click()
      await tick(90)
      const row = [...document.querySelectorAll('.settings-menu__row')].find((el) =>
        el.textContent.includes('设置分类'),
      )
      row?.querySelector('.settings-menu__item')?.click()
      await tick(90)
      const item = [...document.querySelectorAll('.settings-menu__sub .settings-menu__item--sub')].find(
        (el) => (el.querySelector('.settings-menu__label')?.textContent ?? '').includes('外观'),
      )
      item?.click()
    })
    await wait(200)
    // 侧边栏位置已改成单颗钮一键切换（2026-10-30，原先是下拉）：按钮显示当前档（如「左侧」），
    // 点一下翻到另一档。这里的目标是「左侧 → 右侧」，所以只有当前显示「左侧」时点一下；
    // 若已是「右侧」（残留）就再点一下翻回左侧后重试，保证落到右侧。
    await page.evaluate(() => {
      const row = [...document.querySelectorAll('.settings-view .settings-pane--current .setting-row')].find(
        (r) => r.querySelector('.setting-row__label')?.textContent === '侧边栏位置',
      )
      const btn = row?.querySelector('.toggle-seg')
      if (!btn) return
      if (btn.textContent.trim() !== '左侧') btn.click() // 先翻回左侧
    })
    await wait(120)
    await page.evaluate(() => {
      const row = [...document.querySelectorAll('.settings-view .settings-pane--current .setting-row')].find(
        (r) => r.querySelector('.setting-row__label')?.textContent === '侧边栏位置',
      )
      row?.querySelector('.toggle-seg')?.click() // 左侧 → 右侧
    })
    await wait(600)
    await page.evaluate(() => {
      document.querySelector('.editor-tabs__close[aria-label="关闭设置"]')?.click()
    })
    // 页签关闭走 TransitionGroup 退场补间（200ms 上下）：300ms 在负载高时量到的是
    // 「视图已收、页签还在退场」的中间帧，会假报「设置页签没关掉」。
    await wait(600)
    const settingsClosed = await page.evaluate(() => {
      const view = document.querySelector('.settings-view')
      const tab = [...document.querySelectorAll('.editor-tabs__item')].find((el) =>
        el.textContent.includes('设置'),
      )
      return {
        viewVisible: !!view && view.getBoundingClientRect().width > 0,
        tabPresent: !!tab,
      }
    })
    const state = await probe(page)
    const markerAlive = await page.evaluate(() => document.querySelector('.monaco-editor')?.dataset.marker)
    await page.screenshot({ path: `${SHOTS}cp-2-swapped-right.png` })
    // 新契约：flex-direction 恒为 row；靠 order 让测试面板跑到右边；Monaco 实例与 DOM 不重建；
    // 设置是个页签（开时铺满编辑区、关时视图与页签一起消失）
    const ok =
      state.flexDirection === 'row' &&
      state.testsPane.x > state.editorPane.x &&
      state.storedPanel === 'right' &&
      markerAlive === monacoBefore &&
      state.codeLineCount > 3 &&
      settingsShown.viewVisible &&
      settingsShown.tabActive &&
      navOk &&
      !settingsClosed.tabPresent &&
      !settingsClosed.viewVisible
    record('B. 切换布局：order 换序，DOM/Monaco 不重建', ok, {
      ...state,
      monacoInstanceReused: markerAlive === monacoBefore,
      settingsShown,
      navCoverage: navCoverage.map((entry) => `${entry.current ? '✓' : '✗'}${entry.panes}p/${entry.groups}g${entry.textLength > 0 ? '' : '!空'} ${entry.label}`),
      settingsClosed,
    })
  })

  await step('C. 刷新后偏好仍在 localStorage', async () => {
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.monaco-editor', { visible: true, timeout: 40000 })
    await wait(600)
    const state = await probe(page)
    await page.screenshot({ path: `${SHOTS}cp-3-persisted-right.png` })
    record('C. 刷新后偏好仍在 localStorage', state.storedPanel === 'right' && state.flexDirection === 'row', {
      storedPanel: state.storedPanel,
      flexDirection: state.flexDirection,
    })
  })

  await step('D. 拖动分隔条改变两栏比例', async () => {
    const before = await probe(page)
    // 往哪边拖取决于面板实际位置（新架构 flex-direction 恒为 row，看 x 坐标判断）：
    // 测试面板在右 → 往右拖它变窄；在左 → 往左拖。写死方向会被 B / C 留下的状态坑掉。
    const delta = before.testsPane.x > before.editorPane.x ? 220 : -220
    const handle = await page.waitForSelector('.splitter', { timeout: 10000 })
    const box = await handle.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + delta, box.y + box.height / 2, { steps: 16 })
    await page.mouse.up()
    await wait(400)
    const after = await probe(page)
    await page.screenshot({ path: `${SHOTS}cp-4-resized.png` })
    const shrank = after.testsPane.w < before.testsPane.w - 100
    record('D. 拖动分隔条改变两栏比例', shrank, {
      dragDelta: delta,
      beforeTests: before.testsPane,
      afterTests: after.testsPane,
      storedShare: after.storedShare,
    })
  })

  await step('E. 添加用例并运行全部（真实评测）', async () => {
    // E 开始前侧栏可能停在资源管理器；先展开并切到「评测样例」。
    // 空态的添加按钮在隐藏面板里仍是 DOM 节点，但 display:none，按文案找会点空。
    await ensurePanelExpanded(page)
    await showPanel(page, 'tests')
    await wait(300)
    const clickedAdd = await page.evaluate(() => {
      // 空态是 .empty__add；已有用例时是 .cases__add 里的 .add。
      // 不按文案找：2026-11-24 文案已从「添加测试样例」缩成「添加样例」。
      const btn = [...document.querySelectorAll('.empty__add, .cases__add button.add')].find(
        (el) => el.getClientRects().length > 0,
      )
      btn?.click()
      return Boolean(btn)
    })
    await wait(400)
    // 加之前面板是空的（首启工作区不带默认样例），所以这一下是 0 → 1。
    // 分项标签模式没有 .card：数 case-tabs 页签；列表模式才数 .card。
    const added = await page.evaluate(() => {
      const tabs = document.querySelectorAll(
        '.case-tabs .tab:not(.tab--measure):not(.tab-add)',
      ).length
      const cards = document.querySelectorAll('.card').length
      return Math.max(tabs, cards)
    })
    // 先把侧栏切回「资源管理器」再单击分隔条折叠它——为的是验新契约：点运行按钮时
    // 侧栏要自己展开、并切到「评测样例」，不然点了运行看不到结果。
    // （顺序不能反：折叠后内层被 visibility 收掉，页头那颗切换钮也就点不到了。）
    await showPanel(page, 'explorer')
    await wait(300)
    await clickSplitter(page)
    await wait(400)
    const collapsed = await panelCollapsed(page)
    // 运行入口：页签栏那颗运行按钮已删（2026-09-28），现在只剩全局快捷键与评测面板
    // 页脚那颗 ▶。此刻侧栏正折叠着（上面刚单击折起来），页脚那颗 display:none 点不到，
    // 所以走快捷键 —— 顺带守住「侧栏收起时快捷键照样能跑、且能把侧栏重新捞回来」。
    await page.keyboard.down(MOD)
    await page.keyboard.press('Enter')
    await page.keyboard.up(MOD)
    await page.waitForFunction(
      () => {
        const el = document.querySelector('.verdict')
        if (!el) return false
        // VerdictBadge 用 data-tone=info 表示运行中/下载中；旧判据只看「不是运行中」，
        // 会把「下载 99%」和缺失节点都当成已完成。
        return el.dataset.tone !== 'info' && el.textContent.trim() !== ''
      },
      { timeout: 120000, polling: 500 },
    )
    // 运行确实把侧栏捞了回来，且落在「评测样例」上（这正是「点运行自动亮出结果」那条契约）
    const revealed = await page.evaluate(() => {
      const panel = [...document.querySelectorAll('.sidebar__panel')].find(
        (el) => el.getClientRects().length > 0,
      )
      const pane = document.querySelector('.pane--tests')
      return {
        visible: Boolean(pane) && !pane.classList.contains('is-collapsed'),
        activePanel: panel?.dataset.panel ?? '',
      }
    })
    const state = await probe(page)
    await page.screenshot({ path: `${SHOTS}cp-5-run-all.png` })
    record(
      'E. 添加用例并运行全部（真实评测）',
      clickedAdd &&
        added === 1 &&
        state.badges.length === 1 &&
        collapsed &&
        revealed.visible &&
        revealed.activePanel === 'tests',
      {
        clickedAdd,
        casesAfterAdd: added,
        collapsedBeforeRun: collapsed,
        revealedAfterRun: revealed,
        verdict: state.verdict,
        badges: state.badges,
        metrics: state.metrics,
        outputs: state.outputs,
        hints: state.hints,
      },
    )
  })

  // 语言不再有顶栏下拉（2026-09 移除）：语言跟着活跃文件的扩展名走，所以这一步走真实 UI ——
  // 在资源管理器里点开 main.py（迁移在首次启动时已种下它），断言模板 / 页签 / 判题语言都变成 Python。
  await step('F. 打开 main.py：Python 模板与判题语言', async () => {
    // E 失败时可能把侧栏留在折叠态；先展开，否则 showPanel 找不到可见面板，
    // 下面的 .tree-item__label 会一直等到超时（这是 E 失败后的级联红）。
    await ensurePanelExpanded(page)
    // E 步把侧栏切到了「评测样例」（点运行会自动亮出结果），这里先切回「资源管理器」。
    await showPanel(page, 'explorer')
    await page.waitForSelector('.tree-item__label', { visible: true, timeout: 10000 })
    // 用 DOM click（不是坐标点击）：面板被拖窄后标签会省略号化，坐标点击会点偏。
    // 点 .tree-item__row 才走 FileTreeItem.onClick → openFile。
    const clicked = await page.evaluate(() => {
      const label = [...document.querySelectorAll('.tree-item__label')].find(
        (el) => el.textContent.trim() === 'main.py',
      )
      if (!label) return false
      label.closest('.tree-item__row')?.click()
      return true
    })
    if (!clicked) {
      const labels = await page.evaluate(() =>
        [...document.querySelectorAll('.tree-item__label')].map((el) => el.textContent.trim()),
      )
      record('F. 打开 main.py：Python 模板与判题语言', false, {
        treeLabels: labels,
        note: '资源管理器里没有 main.py（迁移未种下？）',
      })
      return
    }
    // Monaco 渲染时把空格转成不间断空格（\u00a0），匹配前先规范化空白
    const hasPythonCode = () => {
      const text = document.querySelector('.view-lines')?.textContent
      return Boolean(text && text.replace(/\u00a0/g, ' ').includes('def solve'))
    }
    await page.waitForFunction(hasPythonCode, { timeout: 20000, polling: 300 })
    const pythonLoaded = await page.evaluate(hasPythonCode)
    // 选择器必须收窄到编辑器页签：侧边栏的切换按钮也是 tab 语义，
    // 用 [role="tab"][aria-selected="true"] 会跟它们撞上（谁在 DOM 里靠前就看运气）。
    const activeIsPy = await page.evaluate(() =>
      document.querySelector('.editor-tabs__item--active')?.textContent.trim() === 'main.py',
    )
    // 判题语言与 model 语言同源（activeLanguage → languageForPath），直接问 workspaceStore；
    // 与 App.vue 是同一个模块实例（URL 一致），不是另建一份。
    const derived = await page.evaluate(async () => {
      const store = await import('/src/services/vfs/workspaceStore.js')
      return { language: store.activeLanguage.value, path: store.activeNode.value?.path ?? null }
    })
    // 语言下拉确实已经没了：全应用的下拉只剩设置视图里那几个（时限 / 换行 / 栏位 / 主题）
    const noLangSelect = await page.evaluate(() =>
      [...document.querySelectorAll('select')].every((el) => !!el.closest('.settings-view')),
    )
    await page.screenshot({ path: `${SHOTS}cp-6-python.png` })
    record(
      'F. 打开 main.py：Python 模板与判题语言',
      Boolean(pythonLoaded) &&
        activeIsPy &&
        derived.language === 'python' &&
        derived.path === '/main.py' &&
        noLangSelect,
      { pythonLoaded, activeIsPy, ...derived, noLangSelect },
    )
  })

  // G. 快捷键切换侧栏面板（switch-panel，默认 Mod+Shift+E）：等价于点页头那枚胶囊。
  //    F 步结束时侧栏正停在「资源管理器」，正好当起点。
  await step('G. 快捷键切换侧栏面板', async () => {
    const pressSwitch = async () => {
      await page.keyboard.down(MOD)
      await page.keyboard.down('Shift')
      await page.keyboard.press('KeyE')
      await page.keyboard.up('Shift')
      await page.keyboard.up(MOD)
      await wait(200)
    }

    await showPanel(page, 'explorer')
    await pressSwitch()
    const afterFirst = await visiblePanelId(page)
    await pressSwitch()
    const afterSecond = await visiblePanelId(page)

    // 侧栏收起时按同一个键：既要翻面，也得先把它捞回来（否则按了看不见任何反应）
    await clickSplitter(page)
    await wait(400)
    const collapsed = await panelCollapsed(page)
    await pressSwitch()
    // 收起时按一下 = 先捞回来 + 再翻面，所以落点应当是「评测样例」而不是折叠前那个
    const afterCollapsedPress = await visiblePanelId(page)
    const revealed = await panelExpanded(page)
    // 收尾把侧栏恢复成「可见 + 资源管理器」，免得给后续步骤留个歪状态
    await showPanel(page, 'explorer')
    await page.screenshot({ path: `${SHOTS}cp-7-switch-panel.png` })

    record(
      'G. 快捷键切换侧栏面板',
      afterFirst === 'tests' &&
        afterSecond === 'explorer' &&
        collapsed &&
        revealed &&
        afterCollapsedPress === 'tests',
      {
        afterFirst,
        afterSecond,
        collapsedBeforePress: collapsed,
        revealed,
        afterCollapsedPress,
      },
    )
  })

  // H. 题解（.md）回归（2026-09-30 加）。.md 是非判题语言，编辑器里多出一行工具栏、
  //    状态栏收掉、运行入口整体置灰；同在编辑器里按 ⌘B，题解里是加粗、回到 .cpp 仍是收侧栏。
  await step('H. 题解（.md）：工具栏、运行闸门与快捷键让路', async () => {
    // G 步收尾把侧栏留在「资源管理器」上，正好从这里开工。
    await showPanel(page, 'explorer')
    await page.waitForSelector('.explorer__btn', { visible: true, timeout: 10000 })
    // 页头第一颗就是「新建文件」（第二颗是新建文件夹）
    await page.evaluate(() => document.querySelector('.explorer__btn')?.click())
    await page.waitForSelector('.create-row__input', { timeout: 5000 })
    // 预填名（new.cpp）只选中主干、后缀留在选区外，直接打字会得到 notes.cpp ——
    // 全选再敲，才是连扩展名一起换掉
    await page.evaluate(() => {
      const input = document.querySelector('.create-row__input')
      input.focus()
      input.select()
    })
    await page.keyboard.type('notes.md')
    await page.keyboard.press('Enter')
    // 建完会自动打开它（createFile → openFile）。题解那行工具栏就是「.md 真被当成题解」的信号
    await page.waitForSelector('.md-tools', { visible: true, timeout: 20000 })
    await wait(400)

    const mdState = await page.evaluate(() => {
      const visible = (selector) => {
        const el = document.querySelector(selector)
        return !!el && el.getClientRects().length > 0
      }
      const runButton = document.querySelector('.run-inline')
      return {
        toolsVisible: visible('.md-tools'),
        stats: document.querySelector('.md-stats')?.textContent.trim() ?? null,
        // 统计块是「数字在上、单位在下」的两列（2026-11-01 起不再用「N 字 · M 行」整句），
        // 两块各自带一个数字 + 单位，竖线只管视觉、不带文字
        statCount: document.querySelectorAll('.md-stats > .md-stat').length,
        // 状态栏是 v-if 存在、靠 .editor-pane.is-md 收掉，所以只能看渲染盒
        statusVisible: visible('.editor-pane__status'),
        // 运行按钮在「评测样例」页签里；runBlocked 时现在是 v-if 移除（不是 disabled），
        // 所以节点不存在（null）也算闸门生效 —— 只要不是「按钮在且可点」（false）。
        runDisabled: runButton ? runButton.disabled : null,
        // 闸门原因（2026-11-18 起随 TestPanel 的口径走）：列表空着时原因写在空态标题
        // （.empty__title），页脚那行 .run-blocked 让位避重复 —— 所以这里读标题；
        // 断言要求非空且不是写死的英文兜底，闸门若失效这里会退回「No test cases yet.」
        runBlocked: document.querySelector('.empty__title')?.textContent.trim() ?? '',
      }
    })

    // ⌘B：焦点在题解编辑器里时这一发归 Monaco 的「加粗」，不该去收侧栏
    const mdTextBefore = await editorValue(page)
    await focusEditor(page)
    await pressMod(page, 'KeyB')
    await wait(300)
    const mdTextAfter = await editorValue(page)
    const mdSidebarAfter = await panelExpanded(page)

    // 回到 .cpp 按同一个键：题解那 14 条只认 .md，这一发应当落回全局的「收侧栏」
    await page.evaluate(() => {
      const label = [...document.querySelectorAll('.tree-item__label')].find(
        (el) => el.textContent.trim() === 'main.cpp',
      )
      label?.closest('.tree-item__row')?.click()
    })
    await wait(400)
    await pressMod(page, 'KeyB')
    await wait(400)
    const cppSidebarCollapsed = await panelCollapsed(page)
    // 收尾：把侧栏再打开，别给后续留个折叠状态
    await pressMod(page, 'KeyB')
    await wait(400)
    await page.screenshot({ path: `${SHOTS}cp-8-markdown.png` })

    record(
      'H. 题解（.md）：工具栏、运行闸门与快捷键让路',
      mdState.toolsVisible &&
        mdState.statCount === 2 &&
        /\d+\s*(字|chars)/.test(mdState.stats ?? '') &&
        /\d+\s*(行|lines)/.test(mdState.stats ?? '') &&
        !mdState.statusVisible &&
        mdState.runDisabled !== false &&
        mdState.runBlocked.length > 0 &&
        mdState.runBlocked !== 'No test cases yet.' &&
        !mdTextBefore.includes('**') &&
        mdTextAfter.includes('**') &&
        mdSidebarAfter &&
        cppSidebarCollapsed,
      { ...mdState, mdTextBefore, mdTextAfter, mdSidebarAfter, cppSidebarCollapsed },
    )
  })

  /**
   * I. 触屏长按（CDP 原生触摸事件）。
   * 450ms 定时器 → 长按接管 → 松手那一发 Tap 被吞，这条链路鼠标点不出来，只能真触摸。
   * 单独开一页、横屏 + touch 跑 I1–I7，跑完关掉，不影响前面 A–H 的桌面状态。
   */
  await step('I. 触屏长按：空白落点直接弹菜单、第二拍容差与代理对', async () => {
    const touchPage = await browser.newPage()
    try {
      const cdp = await touchPage.target().createCDPSession()
      // 必须横屏：竖屏触屏会进窄屏抽屉布局（isNarrowLayout），侧栏盖住编辑器，
      // 落点会打到资源管理器上而不是正文
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: 1400,
        height: 1000,
        deviceScaleFactor: 1,
        mobile: false,
        screenOrientation: { type: 'landscapePrimary', angle: 90 },
      })
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
      touchPage.on('pageerror', (err) =>
        logs.push(`[touch-pageerror] ${String(err.message).slice(0, 240)}`),
      )

      await touchPage.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 60000 })
      await touchPage.waitForSelector('.monaco-editor', { visible: true, timeout: 40000 })
      await touchPage.waitForFunction(() => document.querySelectorAll('.view-line').length > 3, {
        timeout: 40000,
      })

      // 固定一份可预期的正文：第 5 行缩进、第 6 行带 emoji、第 8 行空行
      const TOUCH_LINES = [
        '#include <bits/stdc++.h>',
        'using namespace std;',
        '',
        'void solve() {',
        '    int a, b;',
        '    // 注释 😀 结束',
        '    cin >> a >> b;',
        '',
        '    cout << a + b << endl;',
        '}',
        '',
      ]
      await touchPage.evaluate(async (lines) => {
        const { monaco } = await import('/src/monaco-setup.js')
        const editor = monaco.editor.getEditors().find((item) => item.getModel())
        window.__touchEd = editor
        editor.getModel().setValue(lines.join('\n'))
        editor.setPosition({ lineNumber: 1, column: 1 })
        editor.revealLine(1)
      }, TOUCH_LINES)
      await wait(400)

      // 落点：先确保该行在视口里，再按 caret 左缘 +3px 取坐标（+3px 落在字符内）
      const tapPoint = async (lineNumber, column) => {
        await touchPage.evaluate((line) => window.__touchEd.revealLine(line), lineNumber)
        await wait(120)
        return touchPage.evaluate(
          ({ lineNumber, column }) => {
            const editor = window.__touchEd
            const rect = editor.getDomNode().getBoundingClientRect()
            const pos = editor.getScrolledVisiblePosition({ lineNumber, column })
            return { x: rect.left + pos.left + 3, y: rect.top + pos.top + pos.height / 2 }
          },
          { lineNumber, column },
        )
      }

      const touchLongPress = async (x, y, holdMs = 550) => {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [{ x, y, radiusX: 4, radiusY: 4, id: 1 }],
        })
        await wait(holdMs)
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await wait(220)
      }

      const touchTap = async (x, y) => {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [{ x, y, radiusX: 4, radiusY: 4, id: 1 }],
        })
        await wait(50)
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      }

      const readTouch = () =>
        touchPage.evaluate(() => {
          const editor = window.__touchEd
          const selection = editor.getSelection()
          return {
            text: selection ? editor.getModel().getValueInRange(selection) : null,
            range: selection
              ? [
                  selection.startLineNumber,
                  selection.startColumn,
                  selection.endLineNumber,
                  selection.endColumn,
                ]
              : null,
            handles: document.querySelectorAll('.selection-handles .selection-handle').length,
            menu: Boolean(document.querySelector('.context-menu')),
          }
        })

      const clearTouchState = async () => {
        await touchPage.keyboard.press('Escape')
        await touchPage.evaluate(() => {
          window.__touchEd.setPosition({ lineNumber: 1, column: 1 })
        })
        await wait(200)
      }

      // I1 标识符长按：选整词、出手柄、不弹菜单（550ms < Monaco 的 700ms 阈值，
      // 松手那一发 Tap 正是被 onMonacoGestureTap 吞掉的那一拍）
      const solvePoint = await tapPoint(4, 7)
      await touchLongPress(solvePoint.x, solvePoint.y)
      const i1 = await readTouch()
      record(
        'I1 触屏长按识别符：选整词 + 手柄、不弹菜单',
        i1.text === 'solve' && i1.handles === 2 && !i1.menu,
        i1,
      )
      await clearTouchState()

      // I2 缩进空白（2026-11-18 用户口径）：**不选字符** —— 光标落按点、菜单直接弹
      const indentPoint = await tapPoint(5, 2)
      await touchLongPress(indentPoint.x, indentPoint.y)
      const i2 = await readTouch()
      record(
        'I2 触屏长按缩进空白：不选字符、光标落按点 + 菜单',
        i2.text === '' &&
          i2.range?.[0] === 5 &&
          i2.range[1] === i2.range[3] &&
          i2.handles === 0 &&
          i2.menu,
        i2,
      )
      await touchPage.screenshot({ path: `${SHOTS}cp-9-touch-longpress.png` })
      await clearTouchState()

      // I4 第二拍容差：先长按出窄选区（"a"，跨度 1 列），再按在容差 ±2 列内的 ','
      // （第 10 列）→ 算第二拍：选区不动、弹菜单
      const aPoint = await tapPoint(5, 9)
      await touchLongPress(aPoint.x, aPoint.y)
      const i4setup = await readTouch()
      record('I4 前置：长按 "a" 选出窄选区、不弹菜单', i4setup.text === 'a' && !i4setup.menu, i4setup)
      const tolerancePoint = await tapPoint(5, 10)
      await touchLongPress(tolerancePoint.x, tolerancePoint.y)
      const i4 = await readTouch()
      record('I4 第二拍容差命中：选区保持 + 弹菜单', i4.text === 'a' && i4.menu === true, i4)
      await clearTouchState()

      // I5 容差之外：按在真实字符上（"int" 的 n，第 6 列，超出窄选区 ±2 列容差之外）
      // → 重起选（选词）、不弹菜单
      const restartPoint = await tapPoint(5, 6)
      await touchLongPress(restartPoint.x, restartPoint.y)
      const i5 = await readTouch()
      record(
        'I5 容差之外长按：重起选、不弹菜单',
        i5.text === 'int' && !i5.menu,
        i5,
      )
      await clearTouchState()

      // I3 空行长按（2026-11-18 用户口径）：空白，不选行尾换行 —— 光标落按点、菜单直接弹
      const emptyPoint = await tapPoint(8, 1)
      await touchLongPress(emptyPoint.x, emptyPoint.y)
      const i3 = await readTouch()
      record(
        'I3 触屏长按空行：不选字符、光标落按点 + 菜单',
        i3.text === '' &&
          i3.range?.[0] === 8 &&
          i3.range[1] === i3.range[3] &&
          i3.handles === 0 &&
          i3.menu,
        i3,
      )
      await clearTouchState()

      // I6 代理对：emoji 必须整码点选中，不能截成半个代理项
      const emojiColumn = await touchPage.evaluate(
        () => window.__touchEd.getModel().getLineContent(6).indexOf('😀') + 1,
      )
      const emojiPoint = await tapPoint(6, emojiColumn)
      await touchLongPress(emojiPoint.x, emojiPoint.y)
      const i6 = await readTouch()
      record(
        'I6 触屏长按 emoji：整码点选中',
        i6.text === '😀' && i6.range?.[3] - i6.range?.[1] === 2 && !i6.menu,
        i6,
      )
      await clearTouchState()
      // 离上一发被吞掉的 Tap 超过 400ms，让 Monaco 的 tapCount 归 1，别把双击算成三击
      await wait(500)

      // I7 双击选词回归（吞 Tap 不能污染下一轮轻点的计数）
      const cinPoint = await tapPoint(7, 5)
      await touchTap(cinPoint.x, cinPoint.y)
      await wait(90)
      await touchTap(cinPoint.x, cinPoint.y)
      await wait(320)
      const i7 = await readTouch()
      record('I7 触屏双击选词照旧', i7.text === 'cin' && i7.handles === 2, i7)
    } finally {
      await touchPage.close()
    }
  })

  // 桌面 A–I 全绿之后才进窄屏：桌面坏了先修桌面，不必再看窄屏
  if (results.every((item) => item.ok)) {
    await verifyNarrowSmoke(browser, APP_URL)
  } else {
    console.log('窄屏冒烟跳过：桌面用例未全绿（先修桌面）')
  }

  /**
   * J6. 窄屏三张面板的第三条关闭路径：**系统返回**（backStack）。
   *
   * 为什么单开一条（而不是塞进 J5）：它只能在 `?backstack=1` 下跑。
   * `services/backStack.js` 的 `isAppWindow()` 只认独立窗口那几档 display-mode，
   * 浏览器标签页里根本不武装 —— 它为此留了一个复核口子（查询串带 `backstack` 即按
   * 「装成 app」跑一遍）。而带查询串**必须整页重载**才能让它生效，重载又会把
   * 上面那一整轮窄屏现场（打开着的 Sheet / 跑着的倒计时）全部打回初始态，
   * 所以这里另起一个 context：既拿到「装成 app」的武装，也不污染 J1–J5 的现场。
   *
   * 背景（2026-12-11 Step 2.9）：三张窄屏面板（抽屉 / 组件 / 快捷设置）的顶栏里
   * 那颗 `×` 删掉了，关闭只剩三条路 —— 点暗遮罩、重按底栏那颗已高亮的图标（Toggle）、
   * 系统返回。前两条分别在 J/J2（遮罩）与 J5/J（Toggle）里锁着，这一条补第三种。
   * 判据一律「开 → 返回 → 关」成对：只看「关」的话，一开始就没开也会绿。
   */
  await step('J6. 窄屏：删掉 × 之后，抽屉 / 设置 Sheet 仍能被系统返回关掉', async () => {
    const context = await browser.createBrowserContext()
    const phone = await context.newPage()
    try {
      await phone.setViewport({ width: 390, height: 844, hasTouch: true, deviceScaleFactor: 2 })
      await phone.evaluateOnNewDocument(() => {
        try {
          localStorage.setItem('cp.panelVisible', JSON.stringify(false))
          localStorage.setItem('cp.sidebarTab', JSON.stringify('explorer'))
          localStorage.setItem('cp.uiScale', JSON.stringify(1))
        } catch {
          /* about:blank 不透明源，忽略 */
        }
      })
      const errors = []
      phone.on('pageerror', (err) => errors.push(String(err.message).slice(0, 200)))
      await phone.goto(`${APP_URL}?backstack=1`, { waitUntil: 'domcontentloaded', timeout: 60000 })
      await phone.waitForSelector('.monaco-editor', { visible: true, timeout: 40000 })
      await wait(700)

      /** 底栏两颗入口的中心（真手势：`el.click()` 带不出 pointerdown） */
      const pointOf = (sel) =>
        phone.evaluate((s) => {
          const r = document.querySelector(s)?.getBoundingClientRect()
          return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null
        }, sel)

      /** 此刻开着的层 + 哨兵是否压在历史里（返回能接住的前提） */
      const layers = () =>
        phone.evaluate(() => ({
          drawerOpen: !document.querySelector('.workspace')?.classList.contains('is-collapsed'),
          compOpen: !!document.querySelector('.components-menu'),
          setOpen: !!document.querySelector('.settings-menu'),
          scrimOpen: !!document.querySelector('.menu-scrim'),
          sentinel: window.history.state?.cpBackSentinel === true,
        }))

      const explorerAt = await pointOf('.activity-bar__item[data-panel="explorer"]')
      const gearAt = await pointOf('.activity-bar__item[aria-label="设置"]')

      // ① 抽屉：开 → 返回 → 收（App.vue 的 watchBackLayer 把返回接到 togglePanel）
      await phone.mouse.click(explorerAt.x, explorerAt.y)
      await wait(700)
      const drawerOpen = await layers()
      await phone.evaluate(() => window.history.back())
      await wait(900)
      const drawerClosed = await layers()

      // ② 合一浮层（胶囊「···」）：同一套 usePopoverLayer 关闭链
      //    （窄屏独立「组件」按钮已并入这颗「···」的浮层 —— 2026-12-12 全屏画布重构）
      await phone.mouse.click(gearAt.x, gearAt.y)
      await wait(800)
      const sheetOpen = await layers()
      await phone.evaluate(() => window.history.back())
      await wait(900)
      const sheetClosed = await layers()

      record(
        'J6. 窄屏：删掉 × 之后，抽屉与合一浮层仍能被系统返回关掉（backStack）',
        drawerOpen.sentinel &&
          drawerOpen.drawerOpen &&
          !drawerClosed.drawerOpen &&
          sheetOpen.setOpen &&
          !sheetClosed.setOpen &&
          !sheetClosed.scrimOpen &&
          errors.length === 0,
        {
          sentinel: drawerOpen.sentinel,
          drawer: `${drawerOpen.drawerOpen}→${drawerClosed.drawerOpen}`,
          sheet: `${sheetOpen.setOpen}→${sheetClosed.setOpen}/scrim:${sheetClosed.scrimOpen}`,
          errors,
        },
      )
    } finally {
      await context.close()
    }
  })

  /**
   * J. 窄屏外壳（390×844 + 触屏）：抽屉、图标栏、不溢出。
   *
   * 为什么必须单开一个 browser context（不是 newPage）：A–H 把 `cp.panelPosition` /
   * `cp.editorShare` 落进了 localStorage，VFS 还落在 IndexedDB 里（`notes.md` 就是 H 建的）——
   * 同一个 browser 下另开一页会把这些全带过来，量到的是「被桌面上一步污染过的窄屏」。
   * `createBrowserContext` 是唯一能同时隔离这两处存储的路子（见 HANDOFF 的探针纪律）。
   *
   * 判据只认 `html.is-narrow` 这一个类：宽度 390 < 600 就够进窄屏，不必伪造
   * `pointer: coarse`（`shellSettings.js` 的 computeNarrowLayout 两条判据取或）。
   */
  await step('J. 窄屏外壳（390×844）：抽屉、图标栏、不溢出', async () => {
    const context = await browser.createBrowserContext()
    const phone = await context.newPage()
    try {
      await phone.setViewport({ width: 390, height: 844, hasTouch: true, deviceScaleFactor: 2 })
      // 冷启动就落在折叠态：手机第一屏该看见代码，而不是一块盖住 86% 宽的抽屉。
      // cp.* 一律存 JSON（读回来是带引号的字符串），与其余步骤同一口径。
      await phone.evaluateOnNewDocument(() => {
        try {
          localStorage.setItem('cp.panelVisible', JSON.stringify(false))
          localStorage.setItem('cp.sidebarTab', JSON.stringify('explorer'))
          localStorage.setItem('cp.uiScale', JSON.stringify(1))
        } catch {
          /* about:blank 是不透明源，这一发会抛 SecurityError，忽略即可 */
        }
      })
      phone.on('console', (msg) => {
        if (msg.type() === 'error' || msg.type() === 'warning') {
          logs.push(`[narrow-${msg.type()}] ${String(msg.text()).slice(0, 200)}`)
        }
      })
      phone.on('pageerror', (err) =>
        logs.push(`[narrow-pageerror] ${String(err.message).slice(0, 240)}`),
      )

      await phone.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 60000 })
      await phone.waitForSelector('.monaco-editor', { visible: true, timeout: 40000 })
      await phone.waitForFunction(() => document.querySelectorAll('.view-line').length > 3, {
        timeout: 40000,
      })
      await wait(300)

      // ---- 折叠态：图标栏是**居中悬浮胶囊**（2026-12-12 全屏画布重构，默认 is-fold-bottom） ----
      const collapsed = await phone.evaluate(() => {
        const bar = document.querySelector('.activity-bar')
        const workspace = document.querySelector('.workspace')
        const box = bar?.getBoundingClientRect() ?? null
        const editor = document.querySelector('.pane--editor')?.getBoundingClientRect() ?? null
        return {
          narrow: document.documentElement.classList.contains('is-narrow'),
          collapsedClass: document.querySelector('.workspace')?.classList.contains('is-collapsed') ?? null,
          // 贴底（左停靠）＝ column-reverse：主轴方向仍是这一条（胶囊本身 absolute 出流）
          workspaceFlex: getComputedStyle(workspace).flexDirection,
          barVisible: !!box && box.width > 0 && box.height > 0,
          barHeight: Math.round(box?.height ?? 0),
          barSpan: Math.round(box?.width ?? 0),
          // 悬浮胶囊水平居中（≤4px）+ 悬在画布底部（bottom 在编辑区之内）
          barCenterOff: box
            ? Math.round(Math.abs(box.left + box.width / 2 - window.innerWidth / 2))
            : -1,
          barRadius: bar ? parseFloat(getComputedStyle(bar).borderTopLeftRadius) : 0,
          // 全屏画布：编辑区吃满工作区（底部不再让位 48px 的通栏）
          editorBottomGap: !!editor && workspace
            ? Math.round(workspace.getBoundingClientRect().bottom - editor.bottom)
            : -1,
          viewportWidth: window.innerWidth,
          panelItems: [...document.querySelectorAll('.activity-bar__item[data-panel]')].map(
            (el) => el.dataset.panel,
          ),
          horizontalScroll: document.documentElement.scrollWidth > window.innerWidth + 1,
        }
      })

      // ---- 点底栏的资源管理器 → 覆盖式抽屉 + 遮罩 ----
      await phone.evaluate(() =>
        document.querySelector('.activity-bar__item[data-panel="explorer"]')?.click(),
      )
      await phone.waitForFunction(
        () => {
          const pane = document.querySelector('.pane--tests')
          return !!pane && !pane.classList.contains('is-collapsed')
        },
        { timeout: 10000 },
      )
      await wait(500)
      const drawer = await phone.evaluate(() => {
        const pane = document.querySelector('.pane--tests')
        const scrim = document.querySelector('.drawer-scrim')
        const workspace = document.querySelector('.workspace')
        const head = document.querySelector('.explorer__drawer-head')
        const fab = document.querySelector('.explorer__fab')
        const p = pane.getBoundingClientRect()
        const w = workspace.getBoundingClientRect()
        const scrimStyle = getComputedStyle(scrim)
        return {
          position: getComputedStyle(pane).position,
          paneZ: getComputedStyle(pane).zIndex,
          // width: min(78%, 420px) —— 390 宽下应当是 78%（304px）
          widthRatio: +(p.width / w.width).toFixed(3),
          leftInset: Math.round(p.left - w.left),
          // 2026-12-12（贴边）：上 / 下 / 靠外侧三条边全部 0 —— 抽屉不再浮在留白里
          topInset: Math.round(p.top - w.top),
          bottomInset: Math.round(w.bottom - p.bottom),
          // 贴边之后内容从抽屉内部再让一道（padding-block = --workspace-pad 8）：
          // 顶栏离抽屉上沿 8，悬浮胶囊离下沿 20（8 内衬 + 它自己的 12）
          contentInsetTop: head ? Math.round(head.getBoundingClientRect().top - p.top) : null,
          fabClearance: fab ? Math.round(p.bottom - fab.getBoundingClientRect().bottom) : null,
          scrimDisplay: scrimStyle.display,
          scrimZ: scrimStyle.zIndex,
          scrimCoversWorkspace: Math.round(scrim.getBoundingClientRect().width) === Math.round(w.width),
          // 抽屉打开时胶囊整条隐藏（2026-12-12 收口），抽屉回到通高贴底
          barHidden: !document.querySelector('.activity-bar')?.getClientRects().length,
          drawerNearBottom: window.innerHeight - p.bottom <= 20,
        }
      })
      drawer.activePanel = await visiblePanelId(phone)

      // ---- 点遮罩收起抽屉 ----
      // Step 2.9 删掉了抽屉那条标题栏（`×` 随之消失），收起抽屉还剩三条路：
      // 点这张遮罩 / 重按底栏那颗已高亮的「文件」/ 系统返回（App.vue 的 watchBackLayer）。
      // 这里走第一条 —— 它就是 `.drawer-scrim` 的 `@click="togglePanel()"`。
      const scrimClicked = await phone.evaluate(() => {
        const scrim = document.querySelector('.drawer-scrim')
        if (!scrim || !scrim.getClientRects().length) return false
        scrim.click()
        return true
      })
      await wait(600)
      const afterClose = await phone.evaluate(() => ({
        collapsedClass: document.querySelector('.workspace')?.classList.contains('is-collapsed') ?? null,
        barVisible: !!document.querySelector('.activity-bar')?.getClientRects().length,
        scrimDisplay: getComputedStyle(document.querySelector('.drawer-scrim')).display,
        horizontalScroll: document.documentElement.scrollWidth > window.innerWidth + 1,
      }))

      await phone.screenshot({ path: `${SHOTS}cp-10-narrow-shell.png`, captureBeyondViewport: false })

      record(
        'J. 窄屏外壳（390×844）：全屏画布、悬浮胶囊、抽屉遮罩',
        collapsed.narrow &&
          collapsed.collapsedClass &&
          collapsed.workspaceFlex === 'column-reverse' &&
          collapsed.barVisible &&
          // 胶囊高 44（±2 容差）、圆角 >= 20、宽 < 280（不再是 374 的通栏）
          Math.abs(collapsed.barHeight - 44) <= 2 &&
          collapsed.barRadius >= 20 &&
          collapsed.barSpan < 280 &&
          // 水平居中（≤4px）+ 编辑区吃满工作区（底部让位取消，gap = --workspace-pad 8）
          collapsed.barCenterOff <= 4 &&
          Math.abs(collapsed.editorBottomGap - 8) <= 3 &&
          collapsed.panelItems.join('/') === 'explorer/tests' &&
          !collapsed.horizontalScroll &&
          drawer.position === 'absolute' &&
          drawer.paneZ === '30' &&
          drawer.widthRatio >= 0.76 &&
          drawer.widthRatio <= 0.8 &&
          drawer.leftInset === 0 &&
          drawer.topInset === 0 &&
          drawer.bottomInset === 0 &&
          drawer.contentInsetTop === 8 &&
          drawer.fabClearance >= 16 &&
          drawer.scrimDisplay === 'block' &&
          drawer.scrimZ === '29' &&
          drawer.scrimCoversWorkspace &&
          drawer.barHidden &&
          drawer.drawerNearBottom &&
          drawer.activePanel === 'explorer' &&
          scrimClicked &&
          afterClose.collapsedClass &&
          afterClose.barVisible &&
          afterClose.scrimDisplay === 'none' &&
          !afterClose.horizontalScroll,
        { ...collapsed, drawer, scrimClicked, afterClose },
      )
    } finally {
      await context.close()
    }
  })

  /**
   * K. 窄屏里的三件事（2026-12-10 的改造，与 A–I 的桌面口径互不影响）：
   *   1) 题解强制换行：`wordWrap` 存档是 'off'，窄屏 `.md` 下发给 Monaco 的必须是 'on'，
   *      而且**不能**顺手把代码文件也换行（那是另一档，用户自己在 `···` 里开）；
   *   2) 非代码文件下评测入口禁用：底栏那一格仍是四格之一（位置不动），但点不动、拖不出去；
   *   3) 齿轮弹的是**底部快捷设置面板**：窄屏不再有桌面下拉；齿轮点开的是全宽的 Sheet
   *      （Step 1 曾直达设置页签，Step 2 把快捷设置做成 Sheet 后那条捷径取消），
   *      抽屉同时收起来（两者 1-tap 互斥），而设置页**不该**被这一下打开。
   * 逐项都成对断言（该发生的 + 不该发生的），否则「什么都没做」也会绿。
   */
  await step('K. 窄屏：题解强制换行 / 评测入口禁用 / 齿轮直达设置', async () => {
    const context = await browser.createBrowserContext()
    const phone = await context.newPage()
    try {
      await phone.setViewport({ width: 390, height: 844, hasTouch: true, deviceScaleFactor: 2 })
      await phone.evaluateOnNewDocument(() => {
        try {
          localStorage.setItem('cp.panelVisible', JSON.stringify(false))
          localStorage.setItem('cp.sidebarTab', JSON.stringify('explorer'))
          localStorage.setItem('cp.uiScale', JSON.stringify(1))
          // 存档里明确是「关闭」：改造要证明它在窄屏题解下被改写、在代码文件下不被改写。
          // 版本号必须一起种（当前 10）：对不上会走迁移，把这份存档整份覆盖回默认值
          localStorage.setItem(
            'cp.editorSettings',
            JSON.stringify({ wordWrap: 'off' }),
          )
          localStorage.setItem('cp.editorSettingsVersion', '10')
        } catch {
          /* about:blank 不透明源，忽略 */
        }
      })
      phone.on('pageerror', (err) =>
        logs.push(`[narrow-pageerror] ${String(err.message).slice(0, 240)}`),
      )
      await phone.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 60000 })
      await phone.waitForSelector('.monaco-editor', { visible: true, timeout: 40000 })
      await phone.waitForFunction(() => document.querySelectorAll('.view-line').length > 3, {
        timeout: 40000,
      })

      /** 此刻真正下发给 Monaco 的换行档（getRawOptions 给的是选项值，不是 DOM 推断） */
      const wrapOf = () =>
        phone.evaluate(async () => {
          const { monaco } = await import('/src/monaco-setup.js')
          return monaco.editor.getEditors()[0]?.getRawOptions()?.wordWrap ?? null
        })

      // 抽屉开着才能点资源管理器页头那颗「新建文件」
      await phone.evaluate(() =>
        document.querySelector('.activity-bar__item[data-panel="explorer"]')?.click(),
      )
      await phone.waitForFunction(
        () => !document.querySelector('.pane--tests')?.classList.contains('is-collapsed'),
        { timeout: 10000 },
      )
      await wait(400)
      await phone.evaluate(() => document.querySelector('.explorer__btn')?.click())
      await phone.waitForSelector('.create-row__input', { timeout: 5000 })
      await phone.evaluate(() => {
        const input = document.querySelector('.create-row__input')
        input.focus()
        input.select()
      })
      await phone.keyboard.type('notes.md')
      await phone.keyboard.press('Enter')
      // 建完会自动打开它（createFile → openFile）
      await phone.waitForFunction(
        () => document.querySelector('.editor-tabs__item--active')?.textContent.trim() === 'notes.md',
        { timeout: 20000 },
      )
      await wait(600)

      const inMarkdown = await phone.evaluate(() => ({
        tabs: [...document.querySelectorAll('.editor-tabs__item')].map((el) => el.textContent.trim()),
        mdToolsVisible: (() => {
          const el = document.querySelector('.md-tools')
          return !!el && el.getClientRects().length > 0
        })(),
      }))
      inMarkdown.wrap = await wrapOf()

      // ---- 折叠态：底栏那枚「评测」应当被禁用（位置不动），点下去也不该展开抽屉 ----
      // 收起抽屉走「重按底栏那颗已高亮的『文件』」（Step 2.9 删掉 `×` 之后的三条路之一；
      // 另外两条是点遮罩与系统返回，分别在 J 与 J6 里）。
      await phone.evaluate(() =>
        document.querySelector('.activity-bar__item[data-panel="explorer"]')?.click(),
      )
      await wait(600)
      const barBlocked = await phone.evaluate(() => {
        const item = document.querySelector('.activity-bar__item[data-panel="tests"]')
        return {
          present: !!item,
          blocked: item?.dataset.blocked ?? null,
          disabled: item?.disabled ?? null,
          title: item?.getAttribute('title') ?? '',
          items: document.querySelectorAll('.activity-bar__item[data-panel]').length,
        }
      })
      await phone.evaluate(() =>
        document.querySelector('.activity-bar__item[data-panel="tests"]')?.click(),
      )
      await wait(500)
      const afterBlockedTap = await phone.evaluate(() => ({
        stillCollapsed: document.querySelector('.workspace')?.classList.contains('is-collapsed') ?? null,
        barVisible: !!document.querySelector('.activity-bar')?.getClientRects().length,
      }))

      // ---- 抽屉里已经没有面板切换条（2026-12-10：胶囊 + `<` 整条撤掉，入口全在图标栏） ----
      await phone.evaluate(() =>
        document.querySelector('.activity-bar__item[data-panel="explorer"]')?.click(),
      )
      await phone.waitForFunction(
        () => !document.querySelector('.pane--tests')?.classList.contains('is-collapsed'),
        { timeout: 10000 },
      )
      await wait(400)
      const drawerBlocked = await phone.evaluate(() => {
        const switcher = document.querySelector('.sidebar__switcher')
        const seg = document.querySelector('.sidebar-switcher__seg[data-panel="tests"]')
        const testsPanel = document.querySelector('.sidebar__panel[data-panel="tests"]')
        return {
          switcherVisible: !!switcher && switcher.getClientRects().length > 0,
          segBlocked: seg?.dataset.blocked ?? null,
          // 段位节点仍在 DOM 里（撤的是显隐，不是结构），桌面口径不受影响
          segCount: document.querySelectorAll('.sidebar-switcher__seg').length,
          testsPanelVisible: !!testsPanel && testsPanel.getClientRects().length > 0,
          // Step 2.9：窄屏抽屉的标题栏已整条删除（节点都不在了，不是 display: none）
          narrowHeadCount: document.querySelectorAll('.sidebar__narrow-head').length,
        }
      })

      // ---- 切回代码文件：换行必须回到存档的 'off'、评测入口恢复可用 ----
      await phone.evaluate(() => {
        const label = [...document.querySelectorAll('.tree-item__label')].find(
          (el) => el.textContent.trim() === 'main.cpp',
        )
        label?.closest('.tree-item__row')?.click()
      })
      await phone.waitForFunction(
        () => document.querySelector('.editor-tabs__item--active')?.textContent.trim() === 'main.cpp',
        { timeout: 20000 },
      )
      await wait(400)
      const inCode = { wrap: await wrapOf() }
      inCode.blocked = await phone.evaluate(() => {
        const seg = document.querySelector('.sidebar-switcher__seg[data-panel="tests"]')
        return seg?.dataset.blocked ?? null
      })

      // ---- 齿轮：窄屏弹的是「快捷设置」悬浮岛，且**不**跳到设置页 ----
      // 2026-12-10 起窄屏的齿轮在**常驻图标栏**上（抽屉里那条切换器已撤掉）；
      // 2026-12-11 Step 2.5 起容器是悬浮岛：左右各留 --workspace-pad，不再是全宽贴边。
      await phone.evaluate(() => {
        const bar = document.querySelector('.activity-bar')
        const gear = [...(bar?.querySelectorAll('.activity-bar__item') ?? [])].find(
          (el) => el.getAttribute('aria-label') === '设置',
        )
        gear?.click()
      })
      await wait(800)
      const gearTap = await phone.evaluate(() => {
        const menu = document.querySelector('.settings-menu')
        const box = menu?.getBoundingClientRect() ?? null
        return {
          sheetOpen: !!menu && menu.classList.contains('is-narrow-sheet') && !!box && box.height > 0,
          sheetIsland:
            !!box &&
            Math.round(box.width) >= 350 &&
            Math.round(box.width) < window.innerWidth &&
            Math.round(box.left) >= 4 &&
            Math.round(box.left) <= 12,
          settingsVisible: (() => {
            const view = document.querySelector('.settings-view')
            return !!view && view.getBoundingClientRect().width > 0
          })(),
          drawerCollapsed:
            document.querySelector('.workspace')?.classList.contains('is-collapsed') ?? null,
          barHidden: !document.querySelector('.activity-bar')?.getClientRects().length,
          tabActive: [...document.querySelectorAll('.editor-tabs__item')].some(
            (el) => el.classList.contains('editor-tabs__item--active') && el.textContent.includes('设置'),
          ),
        }
      })

      await phone.screenshot({ path: `${SHOTS}cp-11-narrow-md.png`, captureBeyondViewport: false })

      record(
        'K. 窄屏：题解强制换行 / 评测入口禁用 / 齿轮弹快捷设置 Sheet',
        inMarkdown.wrap === 'on' &&
          inMarkdown.mdToolsVisible &&
          barBlocked.present &&
          barBlocked.blocked === 'true' &&
          barBlocked.disabled === true &&
          barBlocked.title.length > 0 &&
          barBlocked.items === 2 &&
          afterBlockedTap.stillCollapsed &&
          afterBlockedTap.barVisible &&
          drawerBlocked.segBlocked === 'true' &&
          drawerBlocked.segCount === 2 &&
          // 抽屉里不再有面板切换条，也不会有评测页（评测已脱钩抽屉）
          !drawerBlocked.switcherVisible &&
          !drawerBlocked.testsPanelVisible &&
          drawerBlocked.narrowHeadCount === 0 &&
          // 代码文件：换行没有被连坐
          inCode.wrap === 'off' &&
          inCode.blocked !== 'true' &&
          // 齿轮 → 悬浮岛；而「设置页被打开」这件不该发生的事必须没发生
          gearTap.sheetOpen &&
          gearTap.sheetIsland &&
          !gearTap.settingsVisible &&
          !gearTap.tabActive &&
          gearTap.drawerCollapsed &&
          // 浮层打开 → 胶囊整条隐藏（2026-12-12 收口）
          gearTap.barHidden,
        { inMarkdown, barBlocked, afterBlockedTap, drawerBlocked, inCode, gearTap },
      )
    } finally {
      await context.close()
    }
  })

  console.log(`\n控制台告警/错误: ${JSON.stringify(logs.slice(0, 12), null, 1)}`)
  console.log(`localStorage: panel=${await page.evaluate(() => localStorage.getItem('cp.panelPosition'))}`)
  if (results.some((item) => !item.ok)) exitCode = 1
} catch (error) {
  console.log(`运行中断: ${String(error?.message ?? error).slice(0, 300)}`)
  console.log(JSON.stringify({ results, logs: logs.slice(0, 12) }, null, 1))
  exitCode = 1
} finally {
  await browser.close()
  server.kill('SIGTERM')
}

process.exit(exitCode)
