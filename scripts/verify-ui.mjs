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
const RAW_SHOT_DIR = process.env.SHOT_DIR ?? ROOT
const SHOTS = RAW_SHOT_DIR.endsWith('/') ? RAW_SHOT_DIR : `${RAW_SHOT_DIR}/`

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
 * 手机端三级工作台冒烟与全流程验收（390×844 + 触屏 + dpr 2，Edge-to-Edge）：
 *   J0) 冷启动 Edge-to-Edge 基线（.workspace padding=0 / 无横向溢出 / Monaco 高度 > 0 / 0 报错）；
 *   J1) Level 1 大厅（.mobile-hub：56px 顶栏 4 图标、去噪文件树、长按/contextmenu 共用 ContextMenu 浮层、贴底活跃会话通栏）；
 *   J2) 点击 ⚙ 打开扁平全屏覆盖层（.mobile-overlay：56px 顶栏含「全部设置」、无重复内层标题），逐级返回关闭；
 *   J3) Level 2 编码：悬浮三胶囊 .mobile-tab-bar + 双层羽化遮罩 + 水平轻扫标题区切换文件且不误弹下拉 + 底部直角无拖拽条 Peek Bar；
 *   J4) 点击标题展开贴底抽屉 .mobile-tab-popover（顶部拖拽条 + 居中标题 + 右侧圆形 × + 单层圆角分组卡片列表，无「关闭其他」），支持点文件切换、单文件关闭、点 × / 遮罩 / 下滑拖拽关闭；
 *   J5) Level 3 .mobile-judge-sheet：'half'（44px 合并头部 / 内层 .tests-pane__title 隐藏 / 直角无圆角露底 / 上半屏代码可视）
 *       ↔ 'full' 切换，及点击顶栏运行钮自动拉起 'half'；
 *   J5b) 逐级返回到 Level 1 大厅 + 原生列表点选 main.py 进入 Level 2 + 0 报错无溢出。
 * ------------------------------------------------------------------------- */
async function verifyNarrowSmoke(browser, url) {
  const context = await browser.createBrowserContext()
  const page = await context.newPage()
  const cdp = await page.target().createCDPSession()
  const pageErrors = []
  const consoleErrors = []

  const hasOverflow = () =>
    page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)

  const touchSwipeX = async (x, y, dx, steps = 8) => {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x, y, radiusX: 4, radiusY: 4, id: 1 }],
    })
    for (let i = 1; i <= steps; i += 1) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: x + (dx * i) / steps, y, radiusX: 4, radiusY: 4, id: 1 }],
      })
      await wait(16)
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }

  const touchSwipeY = async (x, y, dy, steps = 10, stepDelayMs = 16) => {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x, y, radiusX: 4, radiusY: 4, id: 1 }],
    })
    for (let i = 1; i <= steps; i += 1) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: y + (dy * i) / steps, radiusX: 4, radiusY: 4, id: 1 }],
      })
      await wait(stepDelayMs)
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }

  try {
    await page.setViewport({
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    })
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = String(msg.text()).slice(0, 200)
        consoleErrors.push(text)
        logs.push(`[mobile-error] ${text}`)
      } else if (msg.type() === 'warning') {
        logs.push(`[mobile-warning] ${String(msg.text()).slice(0, 200)}`)
      }
    })
    page.on('pageerror', (err) => {
      const message = String(err.message).slice(0, 240)
      pageErrors.push(message)
      logs.push(`[mobile-pageerror] ${message}`)
    })

    // ---- J0) 冷启动清空存储并重载：Edge-to-Edge 基线 ----
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await page.evaluate(() => localStorage.clear())
    pageErrors.length = 0
    consoleErrors.length = 0
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 })
    await page.waitForSelector('.monaco-editor', { visible: true, timeout: 40000 })
    await page.waitForFunction(
      () => document.documentElement.dataset.layout === 'mobile',
      { timeout: 20000 },
    )
    await page.waitForFunction(() => document.querySelectorAll('.view-line').length > 3, {
      timeout: 40000,
    })
    await wait(400)

    const coldStart = await page.evaluate(() => {
      const ws = document.querySelector('.workspace')
      const wsStyle = ws ? getComputedStyle(ws) : null
      const monacoBox = document.querySelector('.monaco-editor')?.getBoundingClientRect() ?? null
      const peek = document.querySelector('.mobile-judge-sheet__peek')
      return {
        layout: document.documentElement.dataset.layout,
        input: document.documentElement.dataset.input,
        width: window.innerWidth,
        height: window.innerHeight,
        wsPadding: wsStyle
          ? [wsStyle.paddingTop, wsStyle.paddingRight, wsStyle.paddingBottom, wsStyle.paddingLeft]
          : null,
        tabBarPresent: !!document.querySelector('.mobile-tab-bar'),
        contextBarAbsent: !document.querySelector('.mobile-context-bar'),
        peekVisible: !!peek && peek.getClientRects().length > 0,
        activityBarCount: document.querySelectorAll('.activity-bar').length,
        monacoH: Math.round(monacoBox?.height ?? 0),
        horizontalScroll: document.documentElement.scrollWidth > window.innerWidth + 1,
      }
    })
    record(
      'J0. 手机端 Edge-to-Edge 基线（390×844）：workspace padding=0 / 无旧底栏 / Monaco 正常渲染',
      coldStart.layout === 'mobile' &&
        coldStart.width === 390 &&
        coldStart.wsPadding?.every((v) => v === '0px') &&
        coldStart.tabBarPresent &&
        coldStart.contextBarAbsent &&
        coldStart.peekVisible &&
        coldStart.activityBarCount === 0 &&
        coldStart.monacoH > 0 &&
        !coldStart.horizontalScroll &&
        pageErrors.length === 0 &&
        consoleErrors.length === 0,
      { ...coldStart, pageErrors, consoleErrors },
    )

    // ---- J1) Level 1 .mobile-hub：56px 顶栏 + 对齐桌面 FileExplorer 的去噪文件树 + 长按/contextmenu 共用 ContextMenu + 贴底活跃会话通栏 ----
    await page.evaluate(() => document.querySelector('.mobile-tab-bar__back')?.click())
    await page.waitForSelector('.mobile-hub', { visible: true, timeout: 10000 })
    await wait(350)

    // 先建一个目录与嵌套文件，确保同时覆盖「目录行无文件夹图标」与「嵌套子项纵向缩进引导线」
    await page.evaluate(() => document.querySelector('.mobile-hub__create-wrap .mobile-hub__icon-btn')?.click())
    await page.waitForSelector('.context-menu', { visible: true, timeout: 5000 })
    await page.evaluate(() => document.querySelectorAll('.context-menu__item')[1]?.click())
    await page.waitForSelector('.mobile-hub__inline-input', { visible: true, timeout: 5000 })
    await page.evaluate(() => {
      const input = document.querySelector('.mobile-hub__inline-input')
      input.focus()
      input.select()
    })
    await page.keyboard.type('contest')
    await page.keyboard.press('Enter')
    await page.waitForFunction(
      () => [...document.querySelectorAll('.mobile-hub__row-name')].some((el) => el.textContent.trim() === 'contest'),
      { timeout: 10000 },
    )
    await wait(150)

    await page.evaluate(() => document.querySelector('.mobile-hub__create-wrap .mobile-hub__icon-btn')?.click())
    await page.waitForSelector('.context-menu', { visible: true, timeout: 5000 })
    await page.evaluate(() => document.querySelectorAll('.context-menu__item')[0]?.click())
    await page.waitForSelector('.mobile-hub__inline-input', { visible: true, timeout: 5000 })
    await page.evaluate(() => {
      const input = document.querySelector('.mobile-hub__inline-input')
      input.focus()
      input.select()
    })
    await page.keyboard.type('A.cpp')
    await page.keyboard.press('Enter')
    await page.waitForFunction(
      () => [...document.querySelectorAll('.mobile-hub__row-name')].some((el) => el.textContent.trim() === 'A.cpp'),
      { timeout: 10000 },
    )
    await wait(250)

    const hubState = await page.evaluate(() => {
      const hub = document.querySelector('.mobile-hub')
      const bar = document.querySelector('.mobile-hub__bar')
      const brand = document.querySelector('.mobile-hub__brand')
      const logoSvg = brand?.querySelector('.mobile-hub__logo')
      const createBtn = document.querySelector('.mobile-hub__create-wrap .mobile-hub__icon-btn')
      const cloudBtn = document.querySelector('.mobile-hub__cloud-btn')
      const gearBtn = document.querySelector('.mobile-hub__actions > .mobile-hub__icon-btn:last-child')
      const topActionCount = document.querySelectorAll('.mobile-hub__actions .mobile-hub__icon-btn').length
      const list = document.querySelector('.mobile-hub__list')
      const rowEls = [...document.querySelectorAll('.mobile-hub__row')]
      const dirEls = rowEls.filter((el) => el.classList.contains('is-dir'))
      const rows = rowEls.map((el) => el.querySelector('.mobile-hub__row-name')?.textContent.trim() ?? '')
      const mainRow = rowEls.find((el) => el.querySelector('.mobile-hub__row-name')?.textContent.trim() === 'main.cpp')
      const nestedRow = rowEls.find((el) => el.querySelector('.mobile-hub__row-name')?.textContent.trim() === 'A.cpp')
      const nestedBefore = nestedRow ? getComputedStyle(nestedRow, '::before') : null
      const fabWrap = document.querySelector('.mobile-hub__fab')
      const fabMain = document.querySelector('.mobile-hub__fab-main')
      const fabAction = document.querySelector('.mobile-hub__fab-action')
      const fabName = document.querySelector('.mobile-hub__fab-name')?.textContent.trim() ?? ''
      const barBox = bar?.getBoundingClientRect() ?? null
      const brandBox = brand?.getBoundingClientRect() ?? null
      const logoBox = logoSvg?.getBoundingClientRect() ?? null
      const createBox = createBtn?.getBoundingClientRect() ?? null
      const cloudBox = cloudBtn?.getBoundingClientRect() ?? null
      const gearBox = gearBtn?.getBoundingClientRect() ?? null
      const listBox = list?.getBoundingClientRect() ?? null
      const listStyle = list ? getComputedStyle(list) : null
      const firstRowBox = rowEls[0]?.getBoundingClientRect() ?? null
      const fabMainBox = fabMain?.getBoundingClientRect() ?? null
      const fabActionBox = fabAction?.getBoundingClientRect() ?? null
      const centerY = (b) => (b ? Math.round(b.top + b.height / 2) : -1)
      return {
        hubVisible: !!hub && hub.getClientRects().length > 0,
        barHeight: Math.round(barBox?.height ?? 0),
        barWidth: Math.round(barBox?.width ?? 0),
        topActionCount,
        noTopSearchBar: !document.querySelector('.mobile-hub__search'),
        brandLogoPresent:
          !!brand &&
          !!logoSvg &&
          brand.textContent.trim() === '' &&
          Math.round(logoBox?.width ?? 0) >= 24 &&
          Math.round(logoBox?.width ?? 0) <= 28,
        singleRowTopBar:
          !!barBox &&
          !!brandBox &&
          !!createBox &&
          !!cloudBox &&
          !!gearBox &&
          Math.abs(centerY(brandBox) - centerY(createBox)) <= 3 &&
          Math.abs(centerY(createBox) - centerY(cloudBox)) <= 3 &&
          Math.abs(centerY(cloudBox) - centerY(gearBox)) <= 3,
        cloudIconOnly: !!cloudBtn && cloudBtn.textContent.trim() === '',
        noLegacyNfwTree: !document.querySelector('.nfw-tree'),
        listWidth: Math.round(listBox?.width ?? 0),
        listPaddingBottom: Math.round(parseFloat(listStyle?.paddingBottom ?? '0')),
        rowFullWidth:
          Math.round(firstRowBox?.width ?? 0) >= window.innerWidth - 28 &&
          Math.round(firstRowBox?.width ?? 0) <= window.innerWidth,
        noMoreButtons: document.querySelectorAll('.mobile-hub__row-more').length === 0,
        noRowBottomBorder:
          rowEls.length > 0 &&
          rowEls.every((el) => getComputedStyle(el).borderBottomWidth === '0px'),
        compactRowHeight:
          rowEls.length > 0 &&
          rowEls.every((el) => {
            const h = Math.round(el.getBoundingClientRect().height)
            return h >= 30 && h <= 34
          }),
        dirRowsNoFolderIcon:
          dirEls.length > 0 &&
          dirEls.every((el) => !!el.querySelector('.mobile-hub__row-arrow') && !el.querySelector('.mobile-hub__row-icon')),
        nestedGuideLineOk:
          !!nestedRow &&
          !!mainRow &&
          parseFloat(getComputedStyle(nestedRow).paddingLeft) > parseFloat(getComputedStyle(mainRow).paddingLeft) &&
          !!nestedBefore &&
          nestedBefore.content !== 'none' &&
          parseFloat(nestedBefore.width) >= 10 &&
          nestedBefore.backgroundImage.includes('gradient'),
        rows,
        fabVisible: !!fabWrap && !!fabMain && !!fabAction && (fabMainBox?.height ?? 0) >= 48,
        fabFloatingInsets:
          !!fabMainBox &&
          !!fabActionBox &&
          Math.round(fabMainBox.left) >= 12 &&
          Math.round(window.innerWidth - fabActionBox.right) >= 12 &&
          Math.round(fabActionBox.left - fabMainBox.right) >= 8 &&
          Math.round(window.innerHeight - fabMainBox.bottom) >= 10,
        fabMainRadius: fabMain ? parseFloat(getComputedStyle(fabMain).borderRadius) : 0,
        fabActionSquareCircle:
          !!fabActionBox &&
          Math.round(fabActionBox.width) === Math.round(fabActionBox.height) &&
          parseFloat(getComputedStyle(fabAction).borderRadius) >= 100,
        fabName,
        viewportH: window.innerHeight,
        horizontalScroll: document.documentElement.scrollWidth > window.innerWidth + 1,
      }
    })
    await page.screenshot({
      path: `${SHOTS}cp-10-mobile-hub.png`,
      captureBeyondViewport: false,
    })

    // 底部双胶囊原位变形测试：点击右侧搜索圆钮 -> 左胶囊变输入框并聚焦 -> 输入过滤 -> 点击 × 还原
    await page.evaluate(() => document.querySelector('.mobile-hub__fab-action')?.click())
    await page.waitForSelector('.mobile-hub__fab-search .mobile-hub__fab-input', { visible: true, timeout: 10000 })
    await wait(150)
    await page.type('.mobile-hub__fab-input', 'py')
    await wait(200)
    const fabSearchState = await page.evaluate(() => ({
      searchActive: !!document.querySelector('.mobile-hub__fab-search'),
      actionIsClose: !!document.querySelector('.mobile-hub__fab-action.is-search'),
      filteredRows: [...document.querySelectorAll('.mobile-hub__row-name')].map((el) => el.textContent.trim()),
      inputFocused: document.activeElement?.classList.contains('mobile-hub__fab-input') ?? false,
    }))
    await page.screenshot({
      path: `${SHOTS}cp-10b-mobile-hub-search.png`,
      captureBeyondViewport: false,
    })
    await page.evaluate(() => document.querySelector('.mobile-hub__fab-action')?.click())
    await page.waitForSelector('.mobile-hub__fab-main', { visible: true, timeout: 10000 })
    await wait(200)
    const fabRestored = await page.evaluate(() => ({
      mainVisible: !!document.querySelector('.mobile-hub__fab-main'),
      searchGone: !document.querySelector('.mobile-hub__fab-search'),
      rowCount: document.querySelectorAll('.mobile-hub__row').length,
    }))

    // 真实触屏长按 main.cpp（> 420ms）就近弹出共用 ContextMenu 浮层，松手瞬间无误触，点遮罩关闭
    const mainRowCenter = await page.evaluate(() => {
      const row = [...document.querySelectorAll('.mobile-hub__row')].find(
        (el) => el.querySelector('.mobile-hub__row-name')?.textContent.trim() === 'main.cpp',
      )
      const r = row?.getBoundingClientRect()
      return r ? { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) } : null
    })
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: mainRowCenter.x, y: mainRowCenter.y, radiusX: 4, radiusY: 4, id: 1 }],
    })
    await wait(460)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.waitForSelector('.context-menu', { visible: true, timeout: 10000 })
    // 在 280ms 误触保护窗内立即点击首个菜单条目，确认不会误触发菜单项或意外关闭
    const guardHeld = await page.evaluate(() => {
      document.querySelector('.context-menu__item')?.click()
      return (
        !!document.querySelector('.context-menu') &&
        document.querySelectorAll('.app-dialog').length === 0 &&
        !document.querySelector('.mobile-hub__inline-input')
      )
    })
    await wait(300)
    const contextMenuOpen = await page.evaluate(() => {
      const el = document.querySelector('.context-menu')
      const r = el?.getBoundingClientRect() ?? null
      const items = [...document.querySelectorAll('.context-menu__item')]
      return {
        visible: !!el && el.getClientRects().length > 0,
        role: el?.getAttribute('role') ?? '',
        inViewport:
          !!r &&
          r.width > 0 &&
          r.height > 0 &&
          r.left >= 0 &&
          r.right <= window.innerWidth &&
          r.top >= 0 &&
          r.bottom <= window.innerHeight,
        itemCount: items.length,
        noAccidentalDialog: document.querySelectorAll('.app-dialog').length === 0,
        noAccidentalRename: !document.querySelector('.mobile-hub__inline-input'),
        horizontalScroll: document.documentElement.scrollWidth > window.innerWidth + 1,
      }
    })
    const scrimTapPoint = await page.evaluate(() => {
      const r = document.querySelector('.context-menu')?.getBoundingClientRect()
      if (!r) return { x: 10, y: 10 }
      return r.top > 40 ? { x: 16, y: 16 } : { x: 16, y: Math.min(window.innerHeight - 16, Math.round(r.bottom + 24)) }
    })
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: scrimTapPoint.x, y: scrimTapPoint.y, radiusX: 4, radiusY: 4, id: 1 }],
    })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.waitForFunction(() => !document.querySelector('.context-menu'), { timeout: 10000 })
    await wait(200)
    const contextMenuClosed = await page.evaluate(() => !document.querySelector('.context-menu'))

    // 兼容 contextmenu 事件在目录行触发共用 ContextMenu
    await page.evaluate(() => {
      const row = [...document.querySelectorAll('.mobile-hub__row')].find(
        (el) => el.querySelector('.mobile-hub__row-name')?.textContent.trim() === 'contest',
      )
      if (!row) return
      const r = row.getBoundingClientRect()
      row.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: Math.round(r.left + r.width / 2),
          clientY: Math.round(r.top + r.height / 2),
        }),
      )
    })
    await page.waitForSelector('.context-menu', { visible: true, timeout: 10000 })
    await wait(200)
    const dirContextMenu = await page.evaluate(() => {
      const el = document.querySelector('.context-menu')
      const r = el?.getBoundingClientRect() ?? null
      const items = [...document.querySelectorAll('.context-menu__item')]
      return {
        visible: !!el && el.getClientRects().length > 0,
        role: el?.getAttribute('role') ?? '',
        inViewport:
          !!r &&
          r.width > 0 &&
          r.height > 0 &&
          r.left >= 0 &&
          r.right <= window.innerWidth &&
          r.top >= 0 &&
          r.bottom <= window.innerHeight,
        itemCount: items.length,
      }
    })
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('.context-menu'), { timeout: 10000 })
    await wait(200)

    record(
      'J1. 手机端 Level 1 大厅：56px 顶栏 3 图标 / 对齐桌面树与共用 ContextMenu / 底部悬浮双胶囊',
      hubState.hubVisible &&
        hubState.barHeight === 56 &&
        hubState.barWidth === 390 &&
        hubState.topActionCount === 3 &&
        hubState.noTopSearchBar &&
        hubState.brandLogoPresent &&
        hubState.singleRowTopBar &&
        hubState.cloudIconOnly &&
        hubState.noLegacyNfwTree &&
        hubState.listWidth === 390 &&
        hubState.listPaddingBottom >= 80 &&
        hubState.rowFullWidth &&
        hubState.noMoreButtons &&
        hubState.noRowBottomBorder &&
        hubState.compactRowHeight &&
        hubState.dirRowsNoFolderIcon &&
        hubState.nestedGuideLineOk &&
        hubState.rows.includes('main.cpp') &&
        hubState.rows.includes('main.py') &&
        hubState.fabVisible &&
        hubState.fabFloatingInsets &&
        hubState.fabMainRadius >= 100 &&
        hubState.fabActionSquareCircle &&
        hubState.fabName === 'main.cpp' &&
        !hubState.horizontalScroll &&
        fabSearchState.searchActive &&
        fabSearchState.actionIsClose &&
        fabSearchState.filteredRows.length === 1 &&
        fabSearchState.filteredRows[0] === 'main.py' &&
        fabRestored.mainVisible &&
        fabRestored.searchGone &&
        fabRestored.rowCount >= 3 &&
        guardHeld &&
        contextMenuOpen.visible &&
        contextMenuOpen.role === 'menu' &&
        contextMenuOpen.inViewport &&
        contextMenuOpen.itemCount >= 5 &&
        contextMenuOpen.noAccidentalDialog &&
        contextMenuOpen.noAccidentalRename &&
        !contextMenuOpen.horizontalScroll &&
        contextMenuClosed &&
        dirContextMenu.visible &&
        dirContextMenu.role === 'menu' &&
        dirContextMenu.inViewport &&
        dirContextMenu.itemCount >= 5,
      { hubState, fabSearchState, fabRestored, guardHeld, contextMenuOpen, contextMenuClosed, dirContextMenu },
    )

    // ---- J2) 点击 ⚙ 打开 Antigravity 风格模态 .mobile-overlay（居中标题 + 右侧圆形 × + 大圆角分组卡 + 主色「全部设置」胶囊），子页返回 & 下滑关闭 ----
    await page.evaluate(() =>
      document.querySelector('.mobile-hub__actions > .mobile-hub__icon-btn:last-child')?.click(),
    )
    await page.waitForSelector('.mobile-overlay', { visible: true, timeout: 10000 })
    await wait(380)

    const overlayMore = await page.evaluate(() => {
      const overlay = document.querySelector('.mobile-overlay')
      const box = overlay?.getBoundingClientRect() ?? null
      const bar = document.querySelector('.mobile-overlay__bar')
      const titleEl = document.querySelector('.mobile-overlay__title')
      const titleBox = titleEl?.getBoundingClientRect() ?? null
      const closeBtn = document.querySelector('.mobile-overlay__close')
      const closeBox = closeBtn?.getBoundingClientRect() ?? null
      const closeStyle = closeBtn ? getComputedStyle(closeBtn) : null
      const allBtn = document.querySelector('.mobile-more__all-btn')
      const allBtnStyle = allBtn ? getComputedStyle(allBtn) : null
      const cloudCard = document.querySelector('.mobile-more__cloud-card')
      const cardStyle = cloudCard ? getComputedStyle(cloudCard) : null
      const more = document.querySelector('.mobile-more')
      return {
        visible: !!overlay && overlay.getClientRects().length > 0,
        fullscreen:
          !!box &&
          Math.round(box.width) === window.innerWidth &&
          Math.round(box.height) === window.innerHeight,
        barHeight: Math.round(bar?.getBoundingClientRect().height ?? 0),
        noLeftBackOnRoot: !document.querySelector('.mobile-overlay__back'),
        titleCentered:
          !!titleBox &&
          Math.abs((titleBox.left + titleBox.right) / 2 - window.innerWidth / 2) <= 4,
        closeCircleVisible:
          !!closeBtn &&
          closeBtn.getClientRects().length > 0 &&
          !!closeBox &&
          Math.round(closeBox.width) === Math.round(closeBox.height) &&
          parseFloat(closeStyle?.borderRadius ?? '0') >= 100,
        allBtnPillVisible:
          !!allBtn &&
          allBtn.getClientRects().length > 0 &&
          allBtn.getBoundingClientRect().height >= 40 &&
          allBtn.textContent.trim().length > 0 &&
          parseFloat(allBtnStyle?.borderRadius ?? '0') >= 100,
        cloudCardVisible:
          !!cloudCard &&
          cloudCard.getClientRects().length > 0 &&
          cloudCard.getBoundingClientRect().height >= 56,
        largeCardRadius: parseFloat(cardStyle?.borderRadius ?? '0') >= 16,
        moreVisible: !!more && more.getClientRects().length > 0,
        isFlat: !!more?.classList.contains('is-flat'),
        noDuplicateInnerHeader: !document.querySelector('.mobile-overlay .mobile-more__header'),
        horizontalScroll: document.documentElement.scrollWidth > window.innerWidth + 1,
      }
    })
    await page.screenshot({
      path: `${SHOTS}cp-11-mobile-overlay-more.png`,
      captureBeyondViewport: false,
    })

    // 点卡片内主色「全部设置」胶囊按钮 → 验证设置面板在 .mobile-overlay 内打开、左侧显示 < 返回
    await page.evaluate(() => document.querySelector('.mobile-more__all-btn')?.click())
    await page.waitForSelector('.mobile-overlay .settings-view', { visible: true, timeout: 15000 })
    await wait(380)
    const overlaySettings = await page.evaluate(() => ({
      settingsInOverlay: !!document.querySelector('.mobile-overlay .settings-view'),
      backVisibleOnSub: !!document.querySelector('.mobile-overlay__back'),
      closeHiddenFromMore: !document.querySelector('.mobile-overlay__close'),
      horizontalScroll: document.documentElement.scrollWidth > window.innerWidth + 1,
    }))
    await page.screenshot({
      path: `${SHOTS}cp-12-mobile-overlay-settings.png`,
      captureBeyondViewport: false,
    })

    // 返回一层：settings -> more
    await page.evaluate(() => document.querySelector('.mobile-overlay__back')?.click())
    await page.waitForSelector('.mobile-overlay .mobile-more', { visible: true, timeout: 10000 })
    await wait(350)
    const backToMore = await page.evaluate(() => ({
      overlayStillOpen: !!document.querySelector('.mobile-overlay'),
      moreVisible: !!document.querySelector('.mobile-overlay .mobile-more'),
      closeBackOnRoot: !!document.querySelector('.mobile-overlay__close'),
      settingsGone: !document.querySelector('.mobile-overlay .settings-view'),
    }))

    // 点右上角圆形 × → 下滑关闭覆盖层回到 Hub
    await page.evaluate(() => document.querySelector('.mobile-overlay__close')?.click())
    await page.waitForFunction(() => !document.querySelector('.mobile-overlay'), { timeout: 10000 })
    await wait(300)
    const overlayClosed = await page.evaluate(() => ({
      overlayGone: !document.querySelector('.mobile-overlay'),
      hubVisible: !!document.querySelector('.mobile-hub'),
      horizontalScroll: document.documentElement.scrollWidth > window.innerWidth + 1,
    }))

    record(
      'J2. 手机端 Antigravity 模态覆盖层：居中标题 + 圆形 × / 大圆角卡片 + 全部设置胶囊 / 子页返回与关闭',
      overlayMore.visible &&
        overlayMore.fullscreen &&
        overlayMore.barHeight === 56 &&
        overlayMore.noLeftBackOnRoot &&
        overlayMore.titleCentered &&
        overlayMore.closeCircleVisible &&
        overlayMore.allBtnPillVisible &&
        overlayMore.cloudCardVisible &&
        overlayMore.largeCardRadius &&
        overlayMore.moreVisible &&
        overlayMore.isFlat &&
        overlayMore.noDuplicateInnerHeader &&
        !overlayMore.horizontalScroll &&
        overlaySettings.settingsInOverlay &&
        overlaySettings.backVisibleOnSub &&
        overlaySettings.closeHiddenFromMore &&
        !overlaySettings.horizontalScroll &&
        backToMore.overlayStillOpen &&
        backToMore.moreVisible &&
        backToMore.closeBackOnRoot &&
        backToMore.settingsGone &&
        overlayClosed.overlayGone &&
        overlayClosed.hubVisible &&
        !overlayClosed.horizontalScroll,
      { overlayMore, overlaySettings, backToMore, overlayClosed },
    )

    // ---- J3) 进入 Level 2 编码：悬浮三胶囊顶栏 + 双层羽化模糊遮罩 + 水平轻扫切文件 + 底部直角无拖拽条 Peek Bar ----
    await page.evaluate(() => document.querySelector('.mobile-hub__fab-main')?.click())
    await page.waitForFunction(() => !document.querySelector('.mobile-hub'), { timeout: 10000 })
    await page.waitForSelector('.mobile-tab-bar', { visible: true, timeout: 10000 })
    await wait(400)

    const editorState = await page.evaluate(() => {
      const tabBar = document.querySelector('.mobile-tab-bar')
      const backdropBlur = document.querySelector('.mobile-tab-bar__backdrop-blur')
      const backdropTint = document.querySelector('.mobile-tab-bar__backdrop-tint')
      const back = document.querySelector('.mobile-tab-bar__back')
      const doc = document.querySelector('.mobile-tab-bar__doc')
      const run = document.querySelector('.mobile-tab-bar__run')
      const hostEl = document.querySelector('.editor-pane__host')
      const monacoEl = document.querySelector('.monaco-editor')
      const sheet = document.querySelector('.mobile-judge-sheet')
      const peek = document.querySelector('.mobile-judge-sheet__peek')
      const tabBarBox = tabBar?.getBoundingClientRect() ?? null
      const backBox = back?.getBoundingClientRect() ?? null
      const docBox = doc?.getBoundingClientRect() ?? null
      const runBox = run?.getBoundingClientRect() ?? null
      const hostBox = hostEl?.getBoundingClientRect() ?? null
      const monacoBox = monacoEl?.getBoundingClientRect() ?? null
      const firstLineTop = [...document.querySelectorAll('.view-line')]
        .map((el) => el.getBoundingClientRect().top)
        .reduce((min, top) => Math.min(min, top), Infinity)
      const tabBarStyle = tabBar ? getComputedStyle(tabBar) : null
      const blurStyle = backdropBlur ? getComputedStyle(backdropBlur) : null
      const tintStyle = backdropTint ? getComputedStyle(backdropTint) : null
      const backStyle = back ? getComputedStyle(back) : null
      const docStyle = doc ? getComputedStyle(doc) : null
      const runStyle = run ? getComputedStyle(run) : null
      const sheetStyle = sheet ? getComputedStyle(sheet) : null
      const peekStyle = peek ? getComputedStyle(peek) : null
      const peekBox = peek?.getBoundingClientRect() ?? null
      const cy = (b) => (b ? b.top + b.height / 2 : -1)
      return {
        tabBarVisible: !!tabBar && tabBar.getClientRects().length > 0,
        tabBarHeight: Math.round(tabBarBox?.height ?? 0),
        tabBarFloating:
          !!tabBarStyle &&
          tabBarStyle.position === 'absolute' &&
          tabBarStyle.pointerEvents === 'none' &&
          Math.round(tabBarBox?.top ?? -1) === 0,
        backdropFeathered:
          !!blurStyle &&
          !!tintStyle &&
          blurStyle.pointerEvents === 'none' &&
          tintStyle.pointerEvents === 'none' &&
          blurStyle.backdropFilter.includes('blur') &&
          (blurStyle.maskImage.includes('gradient') || blurStyle.webkitMaskImage.includes('gradient')) &&
          tintStyle.backgroundImage.includes('gradient'),
        singleRowThreePills:
          !!backBox &&
          !!docBox &&
          !!runBox &&
          backBox.right <= docBox.left + 2 &&
          docBox.right <= runBox.left + 2 &&
          Math.abs(cy(backBox) - cy(docBox)) <= 2 &&
          Math.abs(cy(docBox) - cy(runBox)) <= 2,
        backCircleCapsule:
          !!backStyle &&
          Math.round(backBox?.width ?? 0) === Math.round(backBox?.height ?? 0) &&
          parseFloat(backStyle.borderRadius) >= 100 &&
          backStyle.borderTopWidth === '0px' &&
          backStyle.boxShadow === 'none' &&
          backStyle.backdropFilter.includes('blur'),
        docCapsule:
          !!docStyle &&
          parseFloat(docStyle.borderRadius) >= 100 &&
          docStyle.borderTopWidth === '0px' &&
          docStyle.boxShadow === 'none' &&
          docStyle.backdropFilter.includes('blur'),
        runCircleCapsule:
          !!runStyle &&
          Math.round(runBox?.width ?? 0) === Math.round(runBox?.height ?? 0) &&
          parseFloat(runStyle.borderRadius) >= 100 &&
          runStyle.borderTopWidth === '0px' &&
          runStyle.boxShadow === 'none' &&
          runStyle.backdropFilter.includes('blur'),
        hostStartsAtTop: !!hostBox && Math.round(hostBox.top) === 0,
        firstLineClear: Number.isFinite(firstLineTop) && !!docBox && firstLineTop >= docBox.bottom + 4,
        noDoubleTopbar:
          !document.querySelector('.topbar') && !document.querySelector('.editor-tabs'),
        activeTitle: document.querySelector('.mobile-tab-bar__title')?.textContent.trim() ?? '',
        hasChevron: !!document.querySelector('.mobile-tab-bar__doc-chevron'),
        monacoWidth: Math.round(monacoBox?.width ?? 0),
        monacoHeight: Math.round(monacoBox?.height ?? 0),
        codeLineCount: document.querySelectorAll('.view-line').length,
        peekVisible: !!peek && peek.getClientRects().length > 0,
        peekSquare: sheetStyle?.borderRadius === '0px',
        noDragPillInPeek: !document.querySelector('.mobile-judge-sheet__pill'),
        noPeekTerminalIcon: !document.querySelector('.mobile-judge-sheet__peek-icon'),
        noPeekArrow: !document.querySelector('.mobile-judge-sheet__peek-arrow'),
        noGrayDotInIdlePeek: !document.querySelector('.mobile-judge-sheet__peek-dot'),
        hasPeekLinearIcon: !!document.querySelector('.mobile-judge-sheet__peek-svg'),
        emptyPeekUnified:
          !document.querySelector('.mobile-judge-sheet__peek-svg path[d="M5 12h14"]') &&
          ['评测样例', 'Test cases'].includes(peek?.textContent?.trim() ?? ''),
        peekMatchesTopBar:
          !!peekStyle &&
          !!docStyle &&
          peekStyle.backgroundColor === docStyle.backgroundColor &&
          peekStyle.backdropFilter === docStyle.backdropFilter &&
          peekStyle.boxShadow === docStyle.boxShadow &&
          Math.round(peekBox?.height ?? 0) === Math.round(docBox?.height ?? 0),
        horizontalScroll: document.documentElement.scrollWidth > window.innerWidth + 1,
      }
    })
    await page.screenshot({
      path: `${SHOTS}cp-13-mobile-editor.png`,
      captureBeyondViewport: false,
    })

    // 打开第二个文件 main.py，再水平轻扫标题区切换回 main.cpp 并确认不误弹下拉
    await page.evaluate(() => document.querySelector('.mobile-tab-bar__back')?.click())
    await page.waitForSelector('.mobile-hub', { visible: true, timeout: 10000 })
    await wait(200)
    await page.evaluate(() => {
      const row = [...document.querySelectorAll('.mobile-hub__row')].find(
        (el) => el.querySelector('.mobile-hub__row-name')?.textContent.trim() === 'main.py',
      )
      row?.click()
    })
    await page.waitForFunction(
      () =>
        !document.querySelector('.mobile-hub') &&
        document.querySelector('.mobile-tab-bar__title')?.textContent.trim() === 'main.py',
      { timeout: 10000 },
    )
    await wait(300)

    const docCenter = await page.evaluate(() => {
      const r = document.querySelector('.mobile-tab-bar__doc').getBoundingClientRect()
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    })
    await touchSwipeX(docCenter.x - 50, docCenter.y, 110)
    await wait(350)
    const afterSwipe = await page.evaluate(() => ({
      activeTitle: document.querySelector('.mobile-tab-bar__title')?.textContent.trim() ?? '',
      countText: document.querySelector('.mobile-tab-bar__count')?.textContent.trim() ?? '',
      popoverNotOpened: !document.querySelector('.mobile-tab-popover'),
    }))

    record(
      'J3. 手机端 Level 2 编码：悬浮三胶囊顶栏 / 双层羽化遮罩 / 首行不遮挡 / 轻扫切文件',
      editorState.tabBarVisible &&
        editorState.tabBarHeight >= 46 &&
        editorState.tabBarHeight <= 56 &&
        editorState.tabBarFloating &&
        editorState.backdropFeathered &&
        editorState.singleRowThreePills &&
        editorState.backCircleCapsule &&
        editorState.docCapsule &&
        editorState.runCircleCapsule &&
        editorState.hostStartsAtTop &&
        editorState.firstLineClear &&
        editorState.noDoubleTopbar &&
        editorState.activeTitle === 'main.cpp' &&
        editorState.hasChevron &&
        editorState.monacoWidth > 0 &&
        editorState.monacoHeight > 0 &&
        editorState.codeLineCount > 3 &&
        editorState.peekVisible &&
        editorState.peekSquare &&
        editorState.noDragPillInPeek &&
        editorState.noPeekTerminalIcon &&
        editorState.noPeekArrow &&
        editorState.noGrayDotInIdlePeek &&
        editorState.hasPeekLinearIcon &&
        editorState.emptyPeekUnified &&
        editorState.peekMatchesTopBar &&
        !editorState.horizontalScroll &&
        afterSwipe.activeTitle === 'main.cpp' &&
        afterSwipe.countText === '2' &&
        afterSwipe.popoverNotOpened,
      { editorState, afterSwipe },
    )

    // ---- J4) 点击标题展开贴底抽屉 .mobile-tab-popover（Antigravity Bottom Sheet，无「关闭其他」），校验切文件 / 单关 / × / 遮罩 / 拖拽关闭 ----
    await page.evaluate(() => document.querySelector('.mobile-tab-bar__doc')?.click())
    await page.waitForSelector('.mobile-tab-popover', { visible: true, timeout: 10000 })
    await wait(350)

    const popoverOpen = await page.evaluate(() => {
      const pop = document.querySelector('.mobile-tab-popover')
      const scrim = document.querySelector('.mobile-tab-popover-scrim')
      const handle = pop?.querySelector('.mobile-tab-popover__handle') ?? null
      const title = pop?.querySelector('.mobile-tab-popover__title') ?? null
      const closeBtn = pop?.querySelector('.mobile-tab-popover__close') ?? null
      const card = pop?.querySelector('.mobile-tab-popover__card') ?? null
      const items = [...document.querySelectorAll('.mobile-tab-popover__item')]
      const tabBar = document.querySelector('.mobile-tab-bar')
      const judgePeek = document.querySelector('.mobile-judge-sheet')
      const popBox = pop?.getBoundingClientRect() ?? null
      const closeBox = closeBtn?.getBoundingClientRect() ?? null
      const popStyle = pop ? getComputedStyle(pop) : null
      const closeStyle = closeBtn ? getComputedStyle(closeBtn) : null
      const cardStyle = card ? getComputedStyle(card) : null
      return {
        visible: !!pop && pop.getClientRects().length > 0,
        scrimVisible: !!scrim && scrim.getClientRects().length > 0,
        bottomAttached:
          !!popBox &&
          Math.round(popBox.left) === 0 &&
          Math.round(popBox.right) === window.innerWidth &&
          Math.abs(popBox.bottom - window.innerHeight) <= 2 &&
          popBox.height <= window.innerHeight * 0.72 + 2,
        topRoundedOnly:
          !!popStyle &&
          parseFloat(popStyle.borderTopLeftRadius) >= 18 &&
          parseFloat(popStyle.borderTopRightRadius) >= 18 &&
          popStyle.borderBottomLeftRadius === '0px' &&
          popStyle.borderBottomRightRadius === '0px',
        aboveBarAndPeek:
          !!popStyle &&
          !!tabBar &&
          !!judgePeek &&
          Number(popStyle.zIndex) > Number(getComputedStyle(tabBar).zIndex) &&
          Number(popStyle.zIndex) > Number(getComputedStyle(judgePeek).zIndex),
        handleVisible: !!handle && handle.getClientRects().length > 0,
        titleVisible: !!title && title.getClientRects().length > 0 && title.textContent.trim().length > 0,
        closeBtnCircle:
          !!closeBox &&
          !!closeStyle &&
          Math.round(closeBox.width) >= 34 &&
          Math.round(closeBox.width) === Math.round(closeBox.height) &&
          parseFloat(closeStyle.borderRadius) >= 100,
        cardRounded: !!cardStyle && parseFloat(cardStyle.borderRadius) >= 16,
        comfortRows: items.length >= 2 && items.every((el) => Math.round(el.getBoundingClientRect().height) >= 48),
        noCloseOthers: !pop?.querySelector('.mobile-tab-popover__close-others'),
        noQuickSwitch: !pop?.querySelector('.mobile-tab-popover__quick-switch'),
        noQuickStepper: !pop?.querySelector('.mobile-tab-popover__quick-stepper'),
        noFooterNewBtn: !pop?.querySelector('.mobile-tab-popover__footer'),
        itemNames: items.map(
          (el) => el.querySelector('.mobile-tab-popover__item-name')?.textContent.trim() ?? '',
        ),
        insideViewport: !!popBox && popBox.left >= 0 && popBox.right <= window.innerWidth,
        horizontalScroll: document.documentElement.scrollWidth > window.innerWidth + 1,
      }
    })
    await page.screenshot({
      path: `${SHOTS}cp-14-mobile-tab-popover.png`,
      captureBeyondViewport: false,
    })

    // 1) 点击背景遮罩关闭
    await page.evaluate(() => document.querySelector('.mobile-tab-popover-scrim')?.click())
    await page.waitForFunction(() => !document.querySelector('.mobile-tab-popover'), {
      timeout: 10000,
    })
    await wait(150)
    const popoverClosedByScrim = await page.evaluate(() => ({
      gone: !document.querySelector('.mobile-tab-popover'),
      scrimGone: !document.querySelector('.mobile-tab-popover-scrim'),
    }))

    // 2) 重开后点击列表里的 main.py 切换文件并自动关闭抽屉
    await page.evaluate(() => document.querySelector('.mobile-tab-bar__doc')?.click())
    await page.waitForSelector('.mobile-tab-popover', { visible: true, timeout: 10000 })
    await wait(320)
    await page.evaluate(() => {
      const btn = [...document.querySelectorAll('.mobile-tab-popover__item-main')].find(
        (el) => el.querySelector('.mobile-tab-popover__item-name')?.textContent.trim() === 'main.py',
      )
      btn?.click()
    })
    await page.waitForFunction(() => !document.querySelector('.mobile-tab-popover'), {
      timeout: 10000,
    })
    await wait(150)
    const switchedFromSheet = await page.evaluate(() => ({
      gone: !document.querySelector('.mobile-tab-popover'),
      activeTitle: document.querySelector('.mobile-tab-bar__title')?.textContent.trim() ?? '',
    }))

    // 3) 重开后点击右上角圆形 × 关闭抽屉
    await page.evaluate(() => document.querySelector('.mobile-tab-bar__doc')?.click())
    await page.waitForSelector('.mobile-tab-popover__close', { visible: true, timeout: 10000 })
    await wait(320)
    await page.evaluate(() => document.querySelector('.mobile-tab-popover__close')?.click())
    await page.waitForFunction(() => !document.querySelector('.mobile-tab-popover'), {
      timeout: 10000,
    })
    await wait(150)
    const closedByHeaderBtn = !await page.evaluate(() => !!document.querySelector('.mobile-tab-popover'))

    // 4) 重开后验证拖拽：短距离缓慢下滑回弹不关闭，超过阈值下滑关闭
    await page.evaluate(() => document.querySelector('.mobile-tab-bar__doc')?.click())
    await page.waitForSelector('.mobile-tab-popover__top', { visible: true, timeout: 10000 })
    await wait(320)
    const dragAnchor = await page.evaluate(() => {
      const r = document.querySelector('.mobile-tab-popover__top').getBoundingClientRect()
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + 16) }
    })
    await touchSwipeY(dragAnchor.x, dragAnchor.y, 26, 6, 40)
    await wait(260)
    const stayedAfterShortDrag = await page.evaluate(() => !!document.querySelector('.mobile-tab-popover'))

    await touchSwipeY(dragAnchor.x, dragAnchor.y, 120, 8, 16)
    await page.waitForFunction(() => !document.querySelector('.mobile-tab-popover'), {
      timeout: 10000,
    })
    await wait(150)
    const closedByDrag = !await page.evaluate(() => !!document.querySelector('.mobile-tab-popover'))

    // 5) 重开后点击 main.py 行右侧 × 仅关闭该文件，再收起抽屉，验证只剩 main.cpp
    await page.evaluate(() => document.querySelector('.mobile-tab-bar__doc')?.click())
    await page.waitForSelector('.mobile-tab-popover__item-close', { visible: true, timeout: 10000 })
    await wait(320)
    await page.evaluate(() => {
      const row = [...document.querySelectorAll('.mobile-tab-popover__item')].find(
        (el) => el.querySelector('.mobile-tab-popover__item-name')?.textContent.trim() === 'main.py',
      )
      row?.querySelector('.mobile-tab-popover__item-close')?.click()
    })
    await wait(200)
    const afterSingleClose = await page.evaluate(() => ({
      sheetStillOpen: !!document.querySelector('.mobile-tab-popover'),
      remainingItems: [...document.querySelectorAll('.mobile-tab-popover__item-name')].map((el) =>
        el.textContent.trim(),
      ),
    }))
    await page.evaluate(() => document.querySelector('.mobile-tab-popover__close')?.click())
    await page.waitForFunction(() => !document.querySelector('.mobile-tab-popover'), {
      timeout: 10000,
    })
    await wait(150)
    const afterSheetFinished = await page.evaluate(() => ({
      popoverGone: !document.querySelector('.mobile-tab-popover'),
      activeTitle: document.querySelector('.mobile-tab-bar__title')?.textContent.trim() ?? '',
      countBadgeGone: !document.querySelector('.mobile-tab-bar__count'),
    }))

    record(
      'J4. 手机端贴底文件抽屉：底部展开 / 无关闭其他 / 切文件 / 单关 / ×・遮罩・拖拽关闭',
      popoverOpen.visible &&
        popoverOpen.scrimVisible &&
        popoverOpen.bottomAttached &&
        popoverOpen.topRoundedOnly &&
        popoverOpen.aboveBarAndPeek &&
        popoverOpen.handleVisible &&
        popoverOpen.titleVisible &&
        popoverOpen.closeBtnCircle &&
        popoverOpen.cardRounded &&
        popoverOpen.comfortRows &&
        popoverOpen.noCloseOthers &&
        popoverOpen.noQuickSwitch &&
        popoverOpen.noQuickStepper &&
        popoverOpen.noFooterNewBtn &&
        popoverOpen.itemNames.includes('main.cpp') &&
        popoverOpen.itemNames.includes('main.py') &&
        popoverOpen.insideViewport &&
        !popoverOpen.horizontalScroll &&
        popoverClosedByScrim.gone &&
        popoverClosedByScrim.scrimGone &&
        switchedFromSheet.gone &&
        switchedFromSheet.activeTitle === 'main.py' &&
        closedByHeaderBtn &&
        stayedAfterShortDrag &&
        closedByDrag &&
        afterSingleClose.sheetStillOpen &&
        afterSingleClose.remainingItems.length === 1 &&
        afterSingleClose.remainingItems[0] === 'main.cpp' &&
        afterSheetFinished.popoverGone &&
        afterSheetFinished.activeTitle === 'main.cpp' &&
        afterSheetFinished.countBadgeGone,
      {
        popoverOpen,
        popoverClosedByScrim,
        switchedFromSheet,
        closedByHeaderBtn,
        stayedAfterShortDrag,
        closedByDrag,
        afterSingleClose,
        afterSheetFinished,
      },
    )

    // ---- J5) Level 3 评测 Bottom Sheet（'half' ↔ 'full' + 顶栏运行钮自动拉起 'half'）----
    await page.evaluate(() => document.querySelector('.mobile-judge-sheet__peek')?.click())
    await page.waitForSelector('.mobile-judge-sheet.is-half', { visible: true, timeout: 10000 })
    await wait(350)

    const judgeHalf = await page.evaluate(() => {
      const sheet = document.querySelector('.mobile-judge-sheet')
      const bar = document.querySelector('.mobile-judge-sheet__bar')
      const innerHead = document.querySelector('.mobile-tests-fullscreen .tests-pane__head')
      const innerTitle = document.querySelector('.mobile-tests-fullscreen .tests-pane__title')
      const innerPane = document.querySelector('.mobile-tests-fullscreen')
      const sheetBox = sheet?.getBoundingClientRect() ?? null
      const editorPane = document.querySelector('.pane--editor')?.getBoundingClientRect() ?? null
      const monacoBox = document.querySelector('.monaco-editor')?.getBoundingClientRect() ?? null
      const peek = document.querySelector('.mobile-judge-sheet__peek')
      const scrim = document.querySelector('.mobile-judge-scrim')
      const handleBox = document.querySelector('.mobile-judge-sheet__handle')?.getBoundingClientRect() ?? null
      const sheetStyle = sheet ? getComputedStyle(sheet) : null
      return {
        isHalf: !!sheet?.classList.contains('is-half'),
        barHeight: Math.round(bar?.getBoundingClientRect().height ?? 0),
        scrimVisible: !!scrim && scrim.getClientRects().length > 0,
        topRadius: parseFloat(sheetStyle?.borderTopLeftRadius ?? '0'),
        bottomRadius: parseFloat(sheetStyle?.borderBottomLeftRadius ?? '0'),
        sheetBorderTop: sheetStyle?.borderTopWidth ?? null,
        headerRemoved:
          !document.querySelector('.mobile-judge-sheet__bar') &&
          !document.querySelector('.mobile-judge-sheet__ctrl') &&
          !document.querySelector('.mobile-judge-sheet__title'),
        handleCentered:
          !!handleBox && Math.abs((handleBox.left + handleBox.right) / 2 - window.innerWidth / 2) <= 2,
        innerTitleHidden: !innerTitle || getComputedStyle(innerTitle).display === 'none',
        innerHeadHeight: Math.round(innerHead?.getBoundingClientRect().height ?? -1),
        sheetRadius: sheet ? getComputedStyle(sheet).borderRadius : null,
        innerPaneBg: innerPane ? getComputedStyle(innerPane).backgroundColor : null,
        innerPaneRadius: innerPane ? getComputedStyle(innerPane).borderRadius : null,
        sheetH: Math.round(sheetBox?.height ?? 0),
        sheetTop: Math.round(sheetBox?.top ?? 0),
        editorVisibleH: Math.round(editorPane?.height ?? 0),
        monacoVisibleH: Math.round(monacoBox?.height ?? 0),
        editorAboveSheet: !!editorPane && !!sheetBox && editorPane.bottom <= sheetBox.top + 4,
        peekHidden: !peek || peek.getClientRects().length === 0,
        horizontalScroll: document.documentElement.scrollWidth > window.innerWidth + 1,
      }
    })
    await page.screenshot({
      path: `${SHOTS}cp-15-mobile-judge-half.png`,
      captureBeyondViewport: false,
    })

    // 切换到 'full'
    await page.evaluate(() => document.querySelector('.mobile-judge-sheet__handle')?.click())
    await page.waitForSelector('.mobile-judge-sheet.is-full', { visible: true, timeout: 10000 })
    await wait(350)

    const judgeFull = await page.evaluate(() => {
      const sheet = document.querySelector('.mobile-judge-sheet')
      const sheetBox = sheet?.getBoundingClientRect() ?? null
      return {
        isFull: !!sheet?.classList.contains('is-full'),
        topRadius: sheet ? parseFloat(getComputedStyle(sheet).borderTopLeftRadius) : 0,
        sheetH: Math.round(sheetBox?.height ?? 0),
        viewportH: window.innerHeight,
        horizontalScroll: document.documentElement.scrollWidth > window.innerWidth + 1,
      }
    })
    await page.screenshot({
      path: `${SHOTS}cp-16-mobile-judge-full.png`,
      captureBeyondViewport: false,
    })

    // 切回 'half'，再收起后点顶栏运行钮自动拉起至 'half'
    await page.evaluate(() => document.querySelector('.mobile-judge-sheet__handle')?.click())
    await page.waitForSelector('.mobile-judge-sheet.is-half', { visible: true, timeout: 10000 })
    await wait(300)
    const backToHalfMonacoH = await page.evaluate(
      () => Math.round(document.querySelector('.monaco-editor')?.getBoundingClientRect().height ?? 0),
    )

    await page.evaluate(() => document.querySelector('.mobile-judge-scrim')?.click())
    await page.waitForSelector('.mobile-judge-sheet.is-collapsed', { visible: true, timeout: 10000 })
    await wait(250)
    await page.evaluate(() => document.querySelector('.mobile-tab-bar__run')?.click())
    await page.waitForSelector('.mobile-judge-sheet.is-half', { visible: true, timeout: 10000 })
    await wait(300)
    const openedByRun = await page.evaluate(
      () => !!document.querySelector('.mobile-judge-sheet.is-half'),
    )

    record(
      'J5. 手机端 Level 3 评测抽屉：仅拖拽条（无标题栏与按钮） / 内层标题隐藏 / 顶部大圆角 + 压暗遮罩 / half↔full + 运行拉起',
      judgeHalf.isHalf &&
        judgeHalf.scrimVisible &&
        judgeHalf.topRadius >= 16 &&
        judgeHalf.bottomRadius === 0 &&
        judgeHalf.sheetBorderTop === '0px' &&
        judgeHalf.headerRemoved &&
        judgeHalf.handleCentered &&
        judgeHalf.innerTitleHidden &&
        judgeHalf.innerHeadHeight === 0 &&
        judgeHalf.innerPaneRadius === '0px' &&
        judgeHalf.innerPaneBg === 'rgba(0, 0, 0, 0)' &&
        judgeHalf.sheetH >= 200 &&
        judgeHalf.monacoVisibleH > 120 &&
        judgeHalf.peekHidden &&
        !judgeHalf.horizontalScroll &&
        judgeFull.isFull &&
        judgeFull.topRadius >= 16 &&
        judgeFull.sheetH >= judgeFull.viewportH * 0.8 &&
        !judgeFull.horizontalScroll &&
        backToHalfMonacoH > 120 &&
        openedByRun,
      { judgeHalf, judgeFull, backToHalfMonacoH, openedByRun },
    )

    // ---- J5b) 逐级点击返回按钮回到 Level 1 大厅 + 原生列表点选 main.py 进入 Level 2 ----
    // 第 1 次点击 ←：收起 Level 3 评测面板回到 collapsed Peek 态，留在 Level 2 编码
    await page.evaluate(() => document.querySelector('.mobile-tab-bar__back')?.click())
    await page.waitForSelector('.mobile-judge-sheet.is-collapsed', { visible: true, timeout: 10000 })
    await wait(250)
    const afterBack1 = await page.evaluate(() => ({
      sheetCollapsed: !!document.querySelector('.mobile-judge-sheet.is-collapsed'),
      peekBack: !!document.querySelector('.mobile-judge-sheet__peek'),
      stillInEditor: !!document.querySelector('.mobile-tab-bar'),
    }))

    // 第 2 次点击 ←：退出 Level 2 回到 Level 1 大厅
    await page.evaluate(() => document.querySelector('.mobile-tab-bar__back')?.click())
    await page.waitForSelector('.mobile-hub', { visible: true, timeout: 10000 })
    await wait(300)
    const afterBack2 = await page.evaluate(() => ({
      inHub: !!document.querySelector('.mobile-hub'),
      sessionVisible: !!document.querySelector('.mobile-hub__fab-main'),
      horizontalScroll: document.documentElement.scrollWidth > window.innerWidth + 1,
    }))

    // 从原生文件列表点击 main.py 进入 Level 2
    await page.evaluate(() => {
      const row = [...document.querySelectorAll('.mobile-hub__row')].find(
        (el) => el.querySelector('.mobile-hub__row-name')?.textContent.trim() === 'main.py',
      )
      row?.click()
    })
    await page.waitForFunction(() => !document.querySelector('.mobile-hub'), { timeout: 10000 })
    await page.waitForFunction(
      () => document.querySelector('.mobile-tab-bar__title')?.textContent.trim() === 'main.py',
      { timeout: 10000 },
    )
    await wait(350)
    const enteredFromTree = await page.evaluate(() => ({
      activeTitle: document.querySelector('.mobile-tab-bar__title')?.textContent.trim() ?? '',
      monacoH: Math.round(document.querySelector('.monaco-editor')?.getBoundingClientRect().height ?? 0),
      horizontalScroll: document.documentElement.scrollWidth > window.innerWidth + 1,
    }))

    const finalOverflow = await hasOverflow()
    record(
      'J5b. 手机端逐级返回与文件列表下钻：返回收起评测→退回大厅 + 列表切 main.py + 0 报错无溢出',
      afterBack1.sheetCollapsed &&
        afterBack1.peekBack &&
        afterBack1.stillInEditor &&
        afterBack2.inHub &&
        afterBack2.sessionVisible &&
        !afterBack2.horizontalScroll &&
        enteredFromTree.activeTitle === 'main.py' &&
        enteredFromTree.monacoH > 0 &&
        !enteredFromTree.horizontalScroll &&
        !finalOverflow &&
        consoleErrors.length === 0 &&
        pageErrors.length === 0,
      {
        afterBack1,
        afterBack2,
        enteredFromTree,
        finalOverflow,
        consoleErrors,
        pageErrors,
      },
    )

    // ---- J5c) 三条横线返回图标 + 跟手双向轻扫切换（含中途实测位移 + 取消回弹）+ 保留 Monaco 横向滚动 ----
    const backIconInfo = await page.evaluate(() => {
      const iconSvg = document.querySelector('.mobile-tab-bar__back svg')
      const pathCount = iconSvg ? iconSvg.querySelectorAll('path').length : 0
      const transform = iconSvg ? getComputedStyle(iconSvg).transform : ''
      return { pathCount, transform }
    })

    // 在代码区（scrollLeft === 0）中途向右跟手滑动：检查实时跟随位移与底层大厅浮现
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: 80, y: 380, radiusX: 4, radiusY: 4, id: 1 }],
    })
    for (let i = 1; i <= 6; i += 1) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: 80 + (150 * i) / 6, y: 380, radiusX: 4, radiusY: 4, id: 1 }],
      })
      await wait(16)
    }
    const midEditorDrag = await page.evaluate(() => {
      const ws = document.querySelector('.workspace')
      const hub = document.querySelector('.mobile-hub')
      const editor = document.querySelector('.pane--editor')
      const reveal = parseFloat(ws?.style.getPropertyValue('--mobile-stage-reveal') || '-1')
      const hubM = hub ? new DOMMatrix(getComputedStyle(hub).transform) : null
      const editorM = editor ? new DOMMatrix(getComputedStyle(editor).transform) : null
      return {
        isDragging: !!ws?.classList.contains('is-mobile-stage-dragging'),
        reveal,
        hubVisible: !!hub && hub.getClientRects().length > 0,
        hubTy: hubM ? Math.round(hubM.m42 * 10) / 10 : -1,
        editorTx: editorM ? Math.round(editorM.m41 * 10) / 10 : -1,
      }
    })
    await page.screenshot({
      path: `${SHOTS}cp-11b-mobile-swipe-mid.png`,
    })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.waitForSelector('.mobile-hub', { visible: true, timeout: 10000 })
    await page.waitForFunction(
      () => !document.querySelector('.workspace')?.classList.contains('is-mobile-stage-animating'),
      { timeout: 10000 },
    )
    await wait(120)
    const afterEditorSwipeRight = await page.evaluate(() => ({
      inHub: !!document.querySelector('.mobile-hub'),
      tabBarVisible: !!document.querySelector('.mobile-tab-bar')?.getClientRects().length,
    }))

    // 在文件大厅中途向左跟手滑动：检查底层大厅下沉 + 代码区从右往左实时覆盖
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: 310, y: 380, radiusX: 4, radiusY: 4, id: 1 }],
    })
    for (let i = 1; i <= 6; i += 1) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: 310 - (150 * i) / 6, y: 380, radiusX: 4, radiusY: 4, id: 1 }],
      })
      await wait(16)
    }
    const midHubDrag = await page.evaluate(() => {
      const ws = document.querySelector('.workspace')
      const hub = document.querySelector('.mobile-hub')
      const editor = document.querySelector('.pane--editor')
      const reveal = parseFloat(ws?.style.getPropertyValue('--mobile-stage-reveal') || '-1')
      const hubM = hub ? new DOMMatrix(getComputedStyle(hub).transform) : null
      const editorM = editor ? new DOMMatrix(getComputedStyle(editor).transform) : null
      return {
        isDragging: !!ws?.classList.contains('is-mobile-stage-dragging'),
        reveal,
        hubTy: hubM ? Math.round(hubM.m42 * 10) / 10 : -1,
        editorVisible: !!editor && editor.getClientRects().length > 0,
        editorTx: editorM ? Math.round(editorM.m41 * 10) / 10 : -1,
      }
    })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.waitForFunction(() => !document.querySelector('.mobile-hub'), { timeout: 10000 })
    await page.waitForSelector('.mobile-tab-bar', { visible: true, timeout: 10000 })
    await wait(320)
    const afterHubSwipeLeft = await page.evaluate(() => ({
      hubGone: !document.querySelector('.mobile-hub'),
      inEditor: !!document.querySelector('.mobile-tab-bar'),
      activeTitle: document.querySelector('.mobile-tab-bar__title')?.textContent.trim() ?? '',
    }))

    // 小幅慢速右拖后松手：未达阈值应自动回弹留在代码区
    await touchSwipeX(80, 380, 34, 6, 45)
    await wait(320)
    const afterCancelSwipe = await page.evaluate(() => ({
      stayedInEditor: !document.querySelector('.mobile-hub') && !!document.querySelector('.mobile-tab-bar'),
    }))

    // 注入超长单行触发 Monaco 横向滚动：先左滑横滚到右侧，再右滑回滚；不应误触返回大厅
    await page.evaluate(() => {
      document.querySelector('.monaco-editor textarea.inputarea')?.focus()
    })
    await page.keyboard.type(`# ${'horizontal_scroll_guard_'.repeat(5)}`)
    await page.keyboard.press('Enter')
    await wait(120)
    const beforeHScroll = await page.evaluate(() => {
      const slider = document.querySelector('.monaco-scrollable-element .scrollbar.horizontal .slider')
      return parseFloat(slider?.style.left || '0') || 0
    })
    await touchSwipeX(300, 380, -140)
    await wait(200)
    const afterHScrollLeftSwipe = await page.evaluate(() => {
      const slider = document.querySelector('.monaco-scrollable-element .scrollbar.horizontal .slider')
      return {
        sliderLeft: parseFloat(slider?.style.left || '0') || 0,
        stayedInEditor: !document.querySelector('.mobile-hub') && !!document.querySelector('.mobile-tab-bar'),
      }
    })
    await touchSwipeX(120, 380, 90)
    await wait(350)
    const afterHScrollRightSwipe = await page.evaluate(() => {
      const slider = document.querySelector('.monaco-scrollable-element .scrollbar.horizontal .slider')
      return {
        sliderLeft: parseFloat(slider?.style.left || '0') || 0,
        stayedInEditor: !document.querySelector('.mobile-hub') && !!document.querySelector('.mobile-tab-bar'),
      }
    })

    // 恢复主屏到 cp-11-mobile-editor（截图校验三条图标与胶囊页头）
    await page.screenshot({
      path: `${SHOTS}cp-11-mobile-editor-menu-icon.png`,
    })

    // 模拟 PWA 全屏下顶部 44px 摄像头挖孔（--status-bar-inset: 44px）：校验代码页与文件页均避让且上方模糊透出内容
    await page.evaluate(() => {
      document.querySelectorAll('.notif__close').forEach((el) => el.click())
      document.documentElement.style.setProperty('--status-bar-inset', '44px')
    })
    await wait(260)
    const cutoutCode = await page.evaluate(() => {
      const docBox = document.querySelector('.mobile-tab-bar__doc')?.getBoundingClientRect() ?? null
      const blurEl = document.querySelector('.mobile-tab-bar__backdrop-blur')
      const firstLineTop = [...document.querySelectorAll('.view-line')]
        .map((el) => el.getBoundingClientRect().top)
        .reduce((min, top) => Math.min(min, top), Infinity)
      return {
        docTop: Math.round(docBox?.top ?? 0),
        firstLineClear: Number.isFinite(firstLineTop) && !!docBox && firstLineTop >= docBox.bottom + 4,
        blurActive: !!blurEl && getComputedStyle(blurEl).backdropFilter.includes('blur'),
      }
    })
    // 在有顶部 44px 安全区时轻微向下滑看长文件内容（仅用于截图核验顶部模糊透出效果）
    await page.evaluate(() => {
      document.querySelector('.monaco-editor .lines-content')?.parentElement?.dispatchEvent?.(
        new WheelEvent('wheel', { deltaY: 36, bubbles: true }),
      )
    })
    await wait(120)
    await page.screenshot({
      path: `${SHOTS}cp-18-mobile-cutout-editor.png`,
    })

    await page.evaluate(() => document.querySelector('.mobile-tab-bar__back')?.click())
    await page.waitForSelector('.mobile-hub', { visible: true, timeout: 10000 })
    await wait(350)
    const cutoutHub = await page.evaluate(() => {
      const brandBox = document.querySelector('.mobile-hub__brand')?.getBoundingClientRect() ?? null
      const gearBox = document.querySelector('.mobile-hub__actions > .mobile-hub__icon-btn:last-child')?.getBoundingClientRect() ?? null
      const firstRowBox = document.querySelector('.mobile-hub__row')?.getBoundingClientRect() ?? null
      const blurEl = document.querySelector('.mobile-hub__bar-blur')
      return {
        brandClearsCutout: !!brandBox && brandBox.top >= 44,
        gearClearsCutout: !!gearBox && gearBox.top >= 44,
        firstRowClearsBar: !!firstRowBox && firstRowBox.top >= 96,
        blurActive: !!blurEl && getComputedStyle(blurEl).backdropFilter.includes('blur'),
      }
    })
    await page.screenshot({
      path: `${SHOTS}cp-19-mobile-cutout-hub.png`,
    })
    await page.evaluate(() => {
      document.documentElement.style.removeProperty('--status-bar-inset')
    })

    record(
      'J5c. 手机端三条抽屉图标与跟手双向轻扫：实时跟随 + 回弹 + 大厅左滑 + Monaco 横滚 + 顶部挖孔避让模糊',
      backIconInfo.pathCount === 3 &&
        backIconInfo.transform === 'none' &&
        midEditorDrag.isDragging &&
        midEditorDrag.reveal > 0.3 &&
        midEditorDrag.reveal < 0.85 &&
        midEditorDrag.hubVisible &&
        midEditorDrag.hubTy > 1 &&
        midEditorDrag.editorTx > 80 &&
        afterEditorSwipeRight.inHub &&
        midHubDrag.isDragging &&
        midHubDrag.reveal > 0.2 &&
        midHubDrag.reveal < 0.7 &&
        midHubDrag.hubTy > 1 &&
        midHubDrag.editorVisible &&
        midHubDrag.editorTx > 100 &&
        afterHubSwipeLeft.hubGone &&
        afterHubSwipeLeft.inEditor &&
        afterHubSwipeLeft.activeTitle === 'main.py' &&
        afterCancelSwipe.stayedInEditor &&
        afterHScrollLeftSwipe.stayedInEditor &&
        afterHScrollLeftSwipe.sliderLeft > beforeHScroll &&
        afterHScrollRightSwipe.stayedInEditor &&
        cutoutCode.docTop >= 48 &&
        cutoutCode.firstLineClear &&
        cutoutCode.blurActive &&
        cutoutHub.brandClearsCutout &&
        cutoutHub.gearClearsCutout &&
        cutoutHub.firstRowClearsBar &&
        cutoutHub.blurActive,
      {
        backIconInfo,
        midEditorDrag,
        afterEditorSwipeRight,
        midHubDrag,
        afterHubSwipeLeft,
        afterCancelSwipe,
        beforeHScroll,
        afterHScrollLeftSwipe,
        afterHScrollRightSwipe,
        cutoutCode,
        cutoutHub,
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
   * J6. 手机端（390×844）系统返回栈（?backstack=1）：
   * 覆盖层（.mobile-overlay）→ 标签总览（.mobile-tab-popover）→ Level 3 评测面板
   * （.mobile-judge-sheet）→ Level 2 返回 Level 1 大厅（.mobile-hub）。
   */
  await step('J6. 手机端（390×844）：backStack 系统返回逐级退出覆盖层/总览/评测/编辑态', async () => {
    const context = await browser.createBrowserContext()
    const phone = await context.newPage()
    try {
      await phone.setViewport({
        width: 390,
        height: 844,
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 2,
      })
      const errors = []
      phone.on('pageerror', (err) => errors.push(String(err.message).slice(0, 200)))
      phone.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(String(msg.text()).slice(0, 200))
      })
      await phone.goto(`${APP_URL}?backstack=1`, { waitUntil: 'domcontentloaded', timeout: 60000 })
      await phone.waitForSelector('.monaco-editor', { visible: true, timeout: 40000 })
      await phone.waitForFunction(
        () => document.documentElement.dataset.layout === 'mobile',
        { timeout: 20000 },
      )
      await wait(600)

      // 1) 从初始 Level 2 退回 Level 1 大厅
      const sentinelAtEditor = await phone.evaluate(
        () => window.history.state?.cpBackSentinel === true,
      )
      await phone.evaluate(() => window.history.back())
      await phone.waitForSelector('.mobile-hub', { visible: true, timeout: 10000 })
      await wait(400)
      const inHub = await phone.evaluate(() => !!document.querySelector('.mobile-hub'))

      // 2) 大厅打开设置覆盖层 → history.back() 关闭覆盖层
      await phone.evaluate(() =>
        document.querySelector('.mobile-hub__actions > .mobile-hub__icon-btn:last-child')?.click(),
      )
      await phone.waitForSelector('.mobile-overlay', { visible: true, timeout: 10000 })
      await wait(350)
      await phone.evaluate(() => window.history.back())
      await phone.waitForFunction(() => !document.querySelector('.mobile-overlay'), {
        timeout: 10000,
      })
      await wait(350)
      const overlayClosed = await phone.evaluate(
        () => !document.querySelector('.mobile-overlay') && !!document.querySelector('.mobile-hub'),
      )

      // 3) 进 Level 2 → 开总览 → back 关总览 → 开评测 → back 收评测 → back 回大厅
      await phone.evaluate(() => document.querySelector('.mobile-hub__fab-main')?.click())
      await phone.waitForSelector('.mobile-tab-bar', { visible: true, timeout: 10000 })
      await wait(300)

      await phone.evaluate(() => document.querySelector('.mobile-tab-bar__doc')?.click())
      await phone.waitForSelector('.mobile-tab-popover', { visible: true, timeout: 10000 })
      await wait(300)
      await phone.evaluate(() => window.history.back())
      await phone.waitForFunction(() => !document.querySelector('.mobile-tab-popover'), {
        timeout: 10000,
      })
      await wait(300)
      const popoverBackOk = await phone.evaluate(
        () => !document.querySelector('.mobile-tab-popover') && !!document.querySelector('.mobile-tab-bar'),
      )

      await phone.evaluate(() => document.querySelector('.mobile-judge-sheet__peek')?.click())
      await phone.waitForSelector('.mobile-judge-sheet.is-half', { visible: true, timeout: 10000 })
      await wait(300)
      await phone.evaluate(() => window.history.back())
      await phone.waitForSelector('.mobile-judge-sheet.is-collapsed', { visible: true, timeout: 10000 })
      await wait(300)
      const judgeBackOk = await phone.evaluate(
        () =>
          !!document.querySelector('.mobile-judge-sheet.is-collapsed') &&
          !!document.querySelector('.mobile-judge-sheet__peek') &&
          !!document.querySelector('.mobile-tab-bar'),
      )

      await phone.evaluate(() => window.history.back())
      await phone.waitForSelector('.mobile-hub', { visible: true, timeout: 10000 })
      await wait(300)
      const editorBackOk = await phone.evaluate(() => !!document.querySelector('.mobile-hub'))

      record(
        'J6. 手机端（390×844）：backStack 系统返回逐级退出覆盖层/总览/评测/编辑态',
        sentinelAtEditor &&
          inHub &&
          overlayClosed &&
          popoverBackOk &&
          judgeBackOk &&
          editorBackOk &&
          errors.length === 0,
        { sentinelAtEditor, inHub, overlayClosed, popoverBackOk, judgeBackOk, editorBackOk, errors },
      )
    } finally {
      await context.close()
    }
  })

  /**
   * K. 手机端（390×844）：题解（.md）强制换行与运行按钮禁用，切回代码文件自动恢复。
   */
  await step('K. 手机端（390×844）：题解强制换行 / 顶栏运行按钮禁用 / 代码文件恢复', async () => {
    const context = await browser.createBrowserContext()
    const phone = await context.newPage()
    try {
      await phone.setViewport({
        width: 390,
        height: 844,
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 2,
      })
      await phone.evaluateOnNewDocument(() => {
        try {
          localStorage.setItem('cp.editorSettings', JSON.stringify({ wordWrap: 'off' }))
          localStorage.setItem('cp.editorSettingsVersion', '10')
        } catch {
          /* about:blank 忽略 */
        }
      })
      const errors = []
      phone.on('pageerror', (err) => errors.push(String(err.message).slice(0, 200)))
      phone.on('console', (msg) => {
        if (msg.type() === 'error') errors.push(String(msg.text()).slice(0, 200))
      })

      await phone.goto(APP_URL, { waitUntil: 'domcontentloaded', timeout: 60000 })
      await phone.waitForSelector('.monaco-editor', { visible: true, timeout: 40000 })
      await phone.waitForFunction(
        () => document.documentElement.dataset.layout === 'mobile',
        { timeout: 20000 },
      )
      await phone.waitForFunction(() => document.querySelectorAll('.view-line').length > 3, {
        timeout: 40000,
      })

      const wrapOf = () =>
        phone.evaluate(async () => {
          const { monaco } = await import('/src/monaco-setup.js')
          return monaco.editor.getEditors()[0]?.getRawOptions()?.wordWrap ?? null
        })

      // 退回 Level 1 大厅通过顶栏 + 新建 notes.md
      await phone.evaluate(() => document.querySelector('.mobile-tab-bar__back')?.click())
      await phone.waitForSelector('.mobile-hub', { visible: true, timeout: 10000 })
      await wait(300)

      await phone.evaluate(() => document.querySelector('.mobile-hub__create-wrap .mobile-hub__icon-btn')?.click())
      await phone.waitForSelector('.context-menu', { visible: true, timeout: 5000 })
      await phone.evaluate(() => document.querySelector('.context-menu__item')?.click())
      await phone.waitForSelector('.mobile-hub__inline-input', { timeout: 5000 })
      await phone.evaluate(() => {
        const input = document.querySelector('.mobile-hub__inline-input')
        input.focus()
        input.select()
      })
      await phone.keyboard.type('notes.md')
      await phone.keyboard.press('Enter')
      await phone.waitForFunction(
        () =>
          [...document.querySelectorAll('.mobile-hub__row-name')].some(
            (el) => el.textContent.trim() === 'notes.md',
          ),
        { timeout: 10000 },
      )
      await wait(150)
      await phone.evaluate(() => {
        const row = [...document.querySelectorAll('.mobile-hub__row')].find(
          (el) => el.querySelector('.mobile-hub__row-name')?.textContent.trim() === 'notes.md',
        )
        row?.click()
      })
      await phone.waitForFunction(
        () =>
          !document.querySelector('.mobile-hub') &&
          document.querySelector('.mobile-tab-bar__title')?.textContent.trim() === 'notes.md',
        { timeout: 20000 },
      )
      await wait(500)

      const inMarkdown = await phone.evaluate(() => {
        const runBtn = document.querySelector('.mobile-tab-bar__run')
        const mdTools = document.querySelector('.md-tools')
        return {
          mdToolsVisible: !!mdTools && mdTools.getClientRects().length > 0,
          runDisabled: runBtn ? runBtn.disabled : null,
          horizontalScroll: document.documentElement.scrollWidth > window.innerWidth + 1,
        }
      })
      inMarkdown.wrap = await wrapOf()
      await phone.screenshot({
        path: `${SHOTS}cp-17-mobile-md.png`,
        captureBeyondViewport: false,
      })

      // 返回大厅切回 main.cpp：wordWrap 恢复为 'off'，顶栏运行按钮重新可用
      await phone.evaluate(() => document.querySelector('.mobile-tab-bar__back')?.click())
      await phone.waitForSelector('.mobile-hub', { visible: true, timeout: 10000 })
      await wait(250)
      await phone.evaluate(() => {
        const row = [...document.querySelectorAll('.mobile-hub__row')].find(
          (el) => el.querySelector('.mobile-hub__row-name')?.textContent.trim() === 'main.cpp',
        )
        row?.click()
      })
      await phone.waitForFunction(
        () =>
          !document.querySelector('.mobile-hub') &&
          document.querySelector('.mobile-tab-bar__title')?.textContent.trim() === 'main.cpp',
        { timeout: 20000 },
      )
      await wait(400)

      const inCode = {
        wrap: await wrapOf(),
        runDisabled: await phone.evaluate(
          () => document.querySelector('.mobile-tab-bar__run')?.disabled ?? null,
        ),
        horizontalScroll: await phone.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth + 1,
        ),
      }

      record(
        'K. 手机端（390×844）：题解强制换行 / 运行按钮禁用 / 切回代码恢复',
        inMarkdown.wrap === 'on' &&
          inMarkdown.mdToolsVisible &&
          inMarkdown.runDisabled === true &&
          !inMarkdown.horizontalScroll &&
          inCode.wrap === 'off' &&
          inCode.runDisabled === false &&
          !inCode.horizontalScroll &&
          errors.length === 0,
        { inMarkdown, inCode, errors },
      )

      // ---- L) 手机端「题目信息」/「删除确认」：居中无边框悬浮窗（桌面端不受影响，由其它段落覆盖） ----
      await phone.evaluate(() => document.querySelector('.mobile-tab-bar__back')?.click())
      await phone.waitForSelector('.mobile-hub', { visible: true, timeout: 10000 })
      await wait(250)
      const openRowMenuItem = async (label) => {
        await phone.evaluate(() => {
          const row = [...document.querySelectorAll('.mobile-hub__row')].find(
            (el) => el.querySelector('.mobile-hub__row-name')?.textContent.trim() === 'main.cpp',
          )
          const r = row.getBoundingClientRect()
          row.dispatchEvent(
            new MouseEvent('contextmenu', {
              bubbles: true,
              cancelable: true,
              clientX: r.left + r.width / 2,
              clientY: r.top + r.height / 2,
            }),
          )
        })
        await phone.waitForSelector('.context-menu', { visible: true, timeout: 10000 })
        await wait(400)
        await phone.evaluate((text) => {
          const item = [...document.querySelectorAll('.context-menu__item')].find((el) =>
            el.textContent.trim().includes(text),
          )
          item?.click()
        }, label)
        await phone.waitForSelector('.app-dialog--mcenter[open]', { visible: true, timeout: 10000 })
        await wait(320)
      }
      const dialogGeometry = () =>
        phone.evaluate(() => {
          const dlg = document.querySelector('.app-dialog--mcenter')
          const card = dlg?.querySelector('.app-dialog__card')
          const r = card?.getBoundingClientRect()
          const cs = card ? getComputedStyle(card) : null
          const btns = [...(dlg?.querySelectorAll('.app-dialog__foot > .app-dialog__btn') ?? [])]
          const boxes = btns.map((b) => b.getBoundingClientRect())
          const inputs = [...(dlg?.querySelectorAll('.meta-input') ?? [])]
          const list = dlg?.querySelector('.confirm-list')
          const closeBtn = dlg?.querySelector('.app-dialog__close')
          const closeBox = closeBtn?.getBoundingClientRect()
          const closeCs = closeBtn ? getComputedStyle(closeBtn) : null
          const mid = r ? r.top + r.height / 2 : 0
          return {
            centered:
              !!r &&
              Math.abs(r.left + r.width / 2 - window.innerWidth / 2) <= 2 &&
              Math.abs(mid - window.innerHeight / 2) <= 24,
            sideGap: r ? Math.round(r.left) : 0,
            fits: !!r && r.top >= 0 && r.bottom <= window.innerHeight,
            radius: cs ? parseFloat(cs.borderTopLeftRadius) : 0,
            cardBorder: cs ? cs.borderTopWidth : '',
            btnCount: btns.length,
            btnHeights: boxes.map((b) => Math.round(b.height)),
            btnEqual: boxes.length === 2 && Math.abs(boxes[0].width - boxes[1].width) <= 1,
            btnBorderless: btns.every((b) => getComputedStyle(b).borderTopWidth === '0px'),
            inputsBorderless: inputs.every((i) => getComputedStyle(i).borderTopWidth === '0px'),
            inputFontPx: inputs.length ? Math.min(...inputs.map((i) => parseFloat(getComputedStyle(i).fontSize))) : 16,
            listBorderless: list ? getComputedStyle(list).borderTopWidth === '0px' : true,
            closeOk:
              closeBtn === null
                ? 'none'
                : Math.round(closeBox.width) === 36 &&
                  Math.round(closeBox.height) === 36 &&
                  closeCs.borderTopWidth === '0px',
            horizontalScroll: document.documentElement.scrollWidth > window.innerWidth + 1,
          }
        })
      const setTheme = async (scheme, theme) => {
        await phone.evaluate(
          (sc, th) => {
            const el = document.documentElement
            if (sc === 'dark') el.removeAttribute('data-scheme')
            else el.dataset.scheme = sc
            if (th) el.dataset.theme = th
            else el.removeAttribute('data-theme')
          },
          scheme,
          theme,
        )
        await wait(120)
      }

      await openRowMenuItem('题目信息')
      const metaGeo = await dialogGeometry()
      for (const [name, scheme, theme] of [
        ['dark', 'dark', ''],
        ['light', 'light', ''],
        ['paper', 'light', 'paper'],
        ['oled', 'dark', 'oled'],
      ]) {
        await setTheme(scheme, theme)
        await phone.screenshot({ path: `${SHOTS}cp-18-mobile-meta-${name}.png`, captureBeyondViewport: false })
      }
      await setTheme('dark', '')
      await phone.evaluate(() => document.querySelector('.app-dialog__close')?.click())
      await wait(450)
      const metaClosed = await phone.evaluate(() => document.querySelectorAll('.app-dialog').length === 0)

      await openRowMenuItem('删除')
      const delGeo = await dialogGeometry()
      for (const [name, scheme, theme] of [
        ['dark', 'dark', ''],
        ['light', 'light', ''],
        ['paper', 'light', 'paper'],
        ['oled', 'dark', 'oled'],
      ]) {
        await setTheme(scheme, theme)
        await phone.screenshot({ path: `${SHOTS}cp-19-mobile-delete-${name}.png`, captureBeyondViewport: false })
      }
      await setTheme('dark', '')
      // 点遮罩（卡片外）关闭；随后文件仍在
      await phone.mouse.click(4, 4)
      await wait(450)
      const delClosed = await phone.evaluate(() => document.querySelectorAll('.app-dialog').length === 0)
      const fileStillThere = await phone.evaluate(() =>
        [...document.querySelectorAll('.mobile-hub__row-name')].some((el) => el.textContent.trim() === 'main.cpp'),
      )

      record(
        'L. 手机端：题目信息 / 删除确认为居中无边框悬浮窗（双等宽胶囊、圆盘 ×、无硬线输入框），遮罩/× 可关闭',
        metaGeo.centered &&
          metaGeo.fits &&
          metaGeo.sideGap >= 20 &&
          metaGeo.radius >= 20 &&
          metaGeo.cardBorder === '0px' &&
          metaGeo.btnCount === 2 &&
          metaGeo.btnEqual &&
          metaGeo.btnHeights.every((h) => h === 44) &&
          metaGeo.btnBorderless &&
          metaGeo.inputsBorderless &&
          metaGeo.inputFontPx >= 16 &&
          metaGeo.closeOk === true &&
          !metaGeo.horizontalScroll &&
          metaClosed &&
          delGeo.centered &&
          delGeo.fits &&
          delGeo.radius >= 20 &&
          delGeo.btnCount === 2 &&
          delGeo.btnEqual &&
          delGeo.btnBorderless &&
          delGeo.listBorderless &&
          !delGeo.horizontalScroll &&
          delClosed &&
          fileStillThere &&
          errors.length === 0,
        { metaGeo, metaClosed, delGeo, delClosed, fileStillThere, errors },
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
