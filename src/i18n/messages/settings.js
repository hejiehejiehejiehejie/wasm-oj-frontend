/**
 * 设置视图（含编辑器偏好、快捷键、应用与插件）与各偏好选项名的文案。
 *
 * 这些 key 大多被 `EditorSettingsPanel.vue` 的数据表（EDITOR_GROUPS / APPEARANCE_ROWS /
 * SECTIONS）引用。**表里存的是 key，不是算好的字符串** —— 那几张表在 `<script setup>`
 * 顶层构造，只求值一次，写死字符串就会在切语言时不跟着变（见 i18n/index.js 的调用纪律）。
 *
 * 文案术语（改文案前先看这里，不要用同义词）：
 * - 用例 / test case：设置页不用「样例」「测试用例」「测试样例」。
 * - 侧边栏 / sidebar：不用「侧栏」。
 * - 本机 / this device：不用「这台设备」「当前设备」。
 * - 评测（功能）/ judge，运行（动作）/ run：不用「判题」。
 */
export default {
  'zh-CN': {
    settings: {
      ariaLabel: '设置',
      navAriaLabel: '设置分类',

      /** 菜单（下拉）里的分类，同时也是右侧每一组的标题 */
      section: {
        workspace: '工作区',
        appearance: '外观',
        editor: '编辑器',
        templates: '模板',
        shortcuts: '快捷键',
        judge: '评测',
        runtime: '编译器',
        extension: '浏览器插件',
        cloud: '云端同步',
        app: '应用',
        help: '帮助',
      },

      /** 齿轮下拉菜单（一级行 / 二级子菜单）自己要的那几条。
       *  各项标签尽量复用上面各处现成的 label —— 主题、字号、自动保存这些与设置面板里
       *  是同一句话，改一处两边都跟着变，不维护第二份。 */
      menu: {
        openSettings: '打开设置面板…',
        sections: '设置分类',
        /* 菜单里那一行**不复用** section.cloud（2026-10-11 用户定的）：同一个功能在下拉里
           读作「同步设置」，进了设置面板那一栏仍叫「云端同步」——两处刻意不同名，别顺手统一 */
        cloudSync: '同步设置',
        /* 同理：下拉里那个用户名框的占位文字也不复用 cloud.handlePlaceholder
           （2026-10-11 用户定的，只改下拉里那一个） */
        cloudHandlePlaceholder: '如：he-jie（CFID）',
        decrease: '减小',
        increase: '增大',
        /* 下面四条是**条件行**（见 services/settingsMenu.js 的 `when`）：
           「安装为应用」的判据就是 canInstall；插件那四条按**两种状态 × 这台机器的路**二选一 ——
           没探到扩展叫「安装 / 下载」，探到旧版两颗统一叫「更新」（2026-10-12 用户要求把安装与
           更新分开；2026-10-20 再要求旧版那对与「下载」也分得开，Firefox 走 AMO、Chromium 走 zip
           的区别只在动作，不落在词上）。 */
        installApp: '安装为应用',
        installExtension: '安装浏览器插件',
        updateExtension: '更新浏览器插件',
        downloadExtension: '下载浏览器插件',
        /* 反馈（2026-11-23 从组件菜单挪进来）：动作行，点开的是 FeedbackDialog */
        feedback: '反馈',
        /* 窄屏 Bottom Sheet 的抬头与关闭钮（2026-12-10）。桌面下拉不用这两条：
           那边没有抬头、也没有 ×（Esc / 点外面就收）。 */
        sheetTitle: '快捷设置',
        sheetClose: '关闭',
        /* 窄屏 Sheet 顶栏右侧那颗「全部设置 ›」（2026-12-11 Step 2.6）：它取代了原先
           钉在 Sheet 底部的那一整行入口 —— 同一件事不该在一张浮层里说两遍。 */
        sheetAll: '全部设置',
        /* 结构 1 第三排左块的短标签（2026-12-12）：行内只放得下两个字，
           aria-label 仍用 sheet 里「界面缩放」的完整名称。 */
        sheetScale: '缩放',
      },

      /**
       * 反馈弹窗（FeedbackDialog）的文案。入口是菜单里那一行「反馈」，
       * 所以归在 settings 域；两个落点都是站外链接，文案只描述去处。
       */
      feedback: {
        title: '反馈',
        desc: '遇到问题或有建议？可以在 GitHub 提 Issue，也可以到留言板留言。',
        issue: 'GitHub Issue',
        board: '留言板',
      },

      /** 模板：新建文件时按语言填入的初始正文（状态在 services/fileTemplates.js） */
      templates: {
        groupBasics: '基础设置',
        groupLanguages: '语言模板',
        enable: {
          label: '启用模板',
          hint: '新建文件时按语言自动填充初始模板，关闭后保持空白',
        },
        hint: '新建 .{ext} 文件时的初始文本',
        lang: {
          cpp: 'C++',
          python: 'Python 3',
          markdown: 'Markdown',
        },
        restore: {
          label: '恢复默认',
          title: '恢复该语言的内置模板',
        },
      },

      /** 工作区（仅桌面端）：在当前文件里打开/切换「本机文件夹」 */
      workspace: {
        note: '虚拟工作区保存在浏览器存储中，本机文件夹直接读写磁盘；切换后页面将自动重载',
        current: '当前工作区',
        modeVirtual: '虚拟工作区',
        modeFolder: '本机文件夹',
        rootLabel: '文件夹路径',
        flow: '打开文件夹',
        note2: '选择本机目录作为工作区（自动忽略隐藏文件与 node_modules）',
        choose: '选择文件夹',
        chooseTitle: '选择本机目录作为工作区，之后界面会重载',
        switching: '正在切换…',
        chooseFailed: '打开文件夹失败：{message}',
        back: '切回虚拟工作区',
        backTitle: '回到浏览器里的虚拟工作区，之后界面会重载',
        backHint: '不会删除本机目录中的任何文件，可随时切回',
      },

      appearance: {
        groupInterface: '界面',
        theme: { label: '主题' },
        ambient: {
          label: '背景微光',
          hint: '按当前深色主题单独保存',
          followTheme: '跟随主题',
          chroma: '彩度',
          chromaLow: '低',
          chromaMedium: '中',
          chromaHigh: '高',
          reset: '恢复默认',
          presetIndigo: '靛蓝',
          presetCobalt: '钴蓝',
          presetViolet: '暮紫',
          presetEmerald: '松翠',
          presetRose: '酒红',
          presetAmber: '琥珀',
        },
        fontSize: { label: '字号', hint: '代码字号，单位 px；范围 8–32' },
        uiScale: {
          label: '界面缩放',
          hint: '整体缩放界面，编辑器同步缩放',
        },
        panelPosition: {
          label: '侧边栏位置',
          hint: '将侧边栏停靠在编辑区左侧或右侧',
        },
        caseView: {
          label: '用例视图',
          hint: '以卡片列表展开全部用例，或以标签页逐条查看',
        },
        fullscreenStatusBar: {
          label: '全屏状态栏',
          hint: 'PWA 全屏模式下在顶部显示时间与电量',
        },
        locale: {
          label: '界面语言',
          hint: '界面与帮助文档语言，不影响评测',
        },
      },

      /** 数值型（与开关型）选项的文案模板 */
      value: {
        times: '{n} 倍',
        spaces: '{n} 空格',
        on: '开启',
        off: '关闭',
      },

      editor: {
        groupFont: '字体',
        groupEdit: '编辑',
        groupCursor: '光标与高亮',
        groupView: '视图',
        groupImage: '代码图片',
        groupHover: '悬停提示',
        groupPerformance: '性能',
        groupTouchSmartKeys: '触屏智能推荐',

        fontFamily: { label: '字体', hint: '代码编辑器使用的等宽字体' },
        lineHeightRatio: { label: '行高', hint: '行间距相对字号的倍数' },
        fontLigatures: {
          label: '字体连写',
          hint: '将 =>、!= 等运算符组合渲染为连字（内置字体均支持）',
        },
        autoSave: {
          label: '自动保存',
          hint: '停止输入约 1 秒、切换文件或窗口失焦时自动保存；关闭后需手动保存',
        },
        tabSize: { label: '缩进宽度', hint: '制表符显示宽度与自动缩进空格数' },
        insertSpaces: { label: 'Tab 插入空格' },
        wordWrap: {
          label: '自动换行',
          hint: '超长代码自动折行，避免横向滚动',
          // 只在窄屏出现（见 EditorSettingsPanel 的 narrowHintKey）：窄屏题解强制换行，
          // 让用户知道「开关看着是关的、实际在换行」不是坏了
          hintNarrow: '窄屏下题解强制换行，这一档只对代码文件生效',
        },
        wordWrapColumn: {
          label: '换行列宽',
          hint: '「按列宽换行」模式下触发折行的列数',
        },
        bracketPairColorization: { label: '括号配色' },
        indentGuides: { label: '缩进参考线' },
        bracketGuides: { label: '括号引导线', hint: '在光标所在的括号对之间绘制连线' },
        stickyScroll: {
          label: '粘性滚动',
          hint: '滚动时将当前函数或类固定在编辑器顶部',
        },
        scrollBeyondLastLine: {
          label: '滚过最后一行',
          hint: '允许在文件末行下方继续留白滚动',
        },
        smoothScrolling: { label: '平滑滚动' },
        cursorStyle: { label: '光标样式' },
        cursorBlinking: { label: '光标闪烁方式' },
        cursorSmoothCaretAnimation: {
          label: '光标平滑移动',
          hint: '输入时光标移动启用平滑过渡动画',
        },
        renderLineHighlight: { label: '当前行高亮' },
        renderWhitespace: { label: '显示空白字符' },
        lineNumbers: {
          label: '行号',
          hint: '「仅 Markdown 隐藏」仅在题解（.md）中生效',
        },
        minimap: { label: '代码缩略图', hint: '在编辑器右侧显示代码微缩导航' },
        padding: { label: '内边距' },
        scrollbarSize: { label: '滚动条粗细' },
        statusBar: {
          label: '底部状态栏',
          hint: '显示文件名、光标位置与语言；.md 中始终隐藏',
        },
        lowPower: {
          label: '低配模式',
          hint: '将后台语法检查延迟从 0.3 秒调至 1.2 秒以降低 CPU 占用，不影响评测',
        },
        hover: {
          label: '函数悬停提示',
          hint: '鼠标悬停在函数名上时显示签名与文档注释（触屏不触发）',
        },
        semanticHover: {
          label: '语义分析',
          hint: '调用站内 clang 推导真实类型，支持容器成员、结构体字段与重载；首次需下载约 30MB 工具链，单次悬停约 0.2–1 秒，常驻约 23MiB 内存（闲置 5 分钟自动释放）',
        },
        codeImageQuality: {
          label: '导出质量',
          hint: '控制导出渲染倍率，越高越清晰、体积越大',
        },
        codeImageDots: {
          label: '窗口栏圆点',
          hint: '在导出卡片左上角显示 macOS 风格窗口圆点',
        },
        codeImageLineNumbers: {
          label: '显示行号',
          hint: '在导出卡片代码左侧显示行号',
        },
        codeImageAsk: {
          label: '导出后询问',
          hint: '选择复制或保存；关闭后执行「默认动作」',
        },
        codeImageAction: {
          label: '默认动作',
          hint: '不询问时执行的导出动作',
        },
        smartKeysCorpus: {
          label: '个性化符号语料',
          hintEmpty: '尚未沉淀个人语料，当前使用通用语法规则与当前文件符号；保存工作区代码会自动学习，也可手动导入历史代码。',
          hintStats: '已从 {files} 份代码学习 {tokens} 条符号上下文（仅本地保存统计权重，不保留源码原文）。',
          importBtn: '导入代码',
          importTitle: '选择本地 .cpp / .py 文件批量学习你的符号习惯（不写入工作区、不上传）',
          rescanBtn: '扫描工作区',
          rescanTitle: '立即扫描当前工作区已有代码更新个人符号统计',
          resetBtn: '重置',
          resetTitle: '清空全部个人符号统计，恢复通用默认推荐',
          imported: '已从 {learned} 份新代码补充 {tokens} 条符号上下文',
          importedNone: '未发现新的可学习代码（已自动跳过过短、非 C++/Python 或重复内容）',
          rescanned: '工作区扫描完成，新增学习 {learned} 份代码',
          rescannedNone: '工作区代码均已学习过，暂无新增',
          resetDone: '已清空个人符号语料，恢复通用推荐',
        },
      },

      /** 偏好选项的取值名（下拉里的那一项） */
      option: {
        themeDark: '深色',
        themeLight: '浅色',
        themeMidnight: '午夜蓝',
        themeOled: '纯黑',
        themePaper: '暖白纸张',
        themeLeaf: '护眼豆绿',
        themeDusk: '紫夜',
        themeForest: '深林墨绿',
        themeContrast: '高对比',
        themeMist: '雾蓝',
        fontDefault: '默认',
        fontJetBrains: 'JetBrains Mono（内置）',
        fontFiraCode: 'Fira Code（内置）',
        fontCascadia: 'Cascadia Code（内置）',
        wrapOff: '不换行',
        wrapOn: '按视口换行',
        wrapColumn: '按列宽换行',
        lnOn: '显示',
        lnOff: '隐藏',
        lnMarkdown: '仅 Markdown 隐藏（默认）',
        cursorLine: '竖线',
        cursorBlock: '方块',
        cursorUnderline: '下划线',
        blinkSmooth: '平滑',
        blinkBlink: '闪烁',
        blinkPhase: '呼吸',
        blinkExpand: '展开',
        blinkSolid: '常亮',
        wsNone: '不显示',
        wsSelection: '仅选中行（默认）',
        wsTrailing: '行尾空白',
        wsBoundary: '词边界',
        wsAll: '全部',
        lhAll: '行与行号（默认）',
        lhLine: '仅行背景',
        lhGutter: '仅行号',
        lhNone: '不突出',
        padCompact: '紧凑',
        padNormal: '标准（默认）',
        sbThin: '细',
        sbNormal: '标准（默认）',
        sbThick: '粗',
        sideLeft: '左侧',
        sideRight: '右侧',
        /* 用例栏的两种列表面孔（2026-11-19）：选项名只说「长什么样」，
           不说「点一下会变成什么」—— 这颗段钮显示的是**当前档**，与侧边栏位置同一读法 */
        caseViewList: '卡片流',
        caseViewTabs: '分项标签',
        qualityMedium: '中',
        qualityHigh: '高',
        qualityUltra: '极致',
        imageCopy: '复制',
        imageSave: '保存',
      },

      shortcut: {
        groupPreset: '快捷键方案',
        preset: {
          label: '键位风格',
          hint: '控制主修饰键（⌘ / Ctrl）与文件树打开、重命名、删除快捷键；当前生效：{active}',
          auto: '跟随系统',
          macos: 'macOS（访达风格）',
          windows: 'Windows / 通用',
          activeMacos: 'macOS',
          activeWindows: 'Windows / 通用',
        },
        groupBindings: '快捷键绑定',
        /** 动作名（用 in SHORTCUT_ACTIONS） */
        run: { label: '运行全部用例', hint: '焦点位于编辑器内同样生效' },
        submitSolution: {
          label: '提交到 Codeforces',
          hint: '提交当前文件至所属比赛（需安装浏览器插件并关联题目）',
        },
        togglePanel: { label: '显示 / 隐藏侧边栏' },
        switchPanel: { label: '切换侧边栏面板', hint: '资源管理器 ↔ 用例' },
        toggleLayout: { label: '侧边栏左右对调' },
        splitEditor: {
          label: '分屏',
          hint: '拆分当前窗格（最多四格）；焦点窗格为空时再次按下收起',
        },
        newCase: { label: '新增用例' },
        newFile: {
          label: '新建文件',
          hint: '在资源管理器当前选中位置就地新建文件',
        },
        findFile: {
          label: '查找文件',
          hint: '打开资源管理器搜索框，支持按文件名或题目链接检索',
        },
        openSettings: { label: '打开 / 收起设置' },
        exportImage: {
          label: '生成图片',
          hint: '导出选中代码为 PNG（无选区则导出全文；.md 按题解排版）',
        },
        renameNode: {
          label: '重命名',
          hint: '需聚焦资源管理器（macOS 亦支持 F2）',
        },
        deleteNode: {
          label: '删除',
          hint: '需聚焦资源管理器，支持批量删除选区（Delete 键同样可用）',
        },
        selectAllNodes: {
          label: '全选',
          hint: '选中当前目录及子目录全部条目；需聚焦资源管理器',
        },

        restore: { label: '恢复默认', title: '恢复默认快捷键' },

        /** 整组的说明 */
        note: '点击右侧录制框并按下组合键即可改绑；Delete 清除，Esc 取消，冲突组合将自动拦截。',

        /** 固定键位徽标的悬浮提示（那三条固定动作已不在本列表展示，徽标分支保留待用） */
        fixedKey: '固定键位，不可改绑',

        /** 录制框自身的状态文案 */
        recorder: {
          placeholder: '按下组合键…',
          unbound: '未绑定',
          clear: '清除绑定',
          hint: '按 Esc 取消，按 Delete 清除绑定',
          idle: '点一下开始录制',
          tip: 'Esc 取消，Delete 清除绑定',
        },

        /** 录制时的冲突提示 */
        reserved: '浏览器占用了这个组合，网页无法拦截',
        needModifier: '至少带一个 Ctrl / ⌘ / Alt，否则打字时会误触发',
        alreadyBound: '已绑定到「{name}」',
      },

      judge: {
        groupRules: '运行与判定',
        timeLimit: { label: '运行时限', hint: '单条用例运行限时，不计编译耗时' },
        memoryLimit: { label: '内存上限', hint: '程序运行内存上限，超出判定为 MLE' },
        /**
         * 输出比对方式（2026-11-09 加）。hint 把三档口径一句话讲完 —— 下拉里的名字
         * （逐行比对 / 忽略空白 / 严格逐字符）只够分辨，说不清「到底放过什么」。
         * 题目信息里显式指定过的优先，这一点也要写出来，否则用户改不动某个题目时会当成 bug。
         */
        checker: {
          label: '输出比对',
          hint: '逐行比对忽略行尾空格，忽略空白按词比对，严格模式逐字符匹配（单题配置优先）',
        },
        celebration: { label: '通过动画', hint: '全部用例通过时在用例栏播放庆祝动画' },
        /** 差异染色（2026-11-09 加）：只关显示，不改判定 —— 关掉后两个框里一个字都不染 */
        diffHighlights: {
          label: '差异高亮',
          hint: '高亮显示实际输出与期望输出的差异字符',
        },
        crossCheck: {
          label: '未优化重跑',
          hint: '额外以 -O0 编译重跑比对输出以排查未定义行为（增加编译与内存开销）',
        },
        engines: '评测引擎',
      },

      app: {
        basics: '基础设置',
        install: {
          label: '安装到设备',
          title: '安装到设备',
          /**
           * 三个状态词就是这一栏的**引擎判据**那部分文案 —— 只看一条：**网页侧能不能靠这个引擎
           * 一键装**（`useInstallPrompt.js` 的 `INSTALL_API_SUPPORTED` —— 属性检测
           * `'onbeforeinstallprompt' in window`，**再扣掉三星 Internet 那一档假阳性**，
           * 2026-10-14 加，见 HANDOFF 坑 55）。**状态词本身不按浏览器型号分岔**（三星那条例外
           * 收在 `useInstallPrompt.js` 里，不在这一层）。
           *
           * 按钮亮不亮是另一回事（看 `canInstall`），状态词不替它解释 ——
           * 原来那样解释会同时错两处：既把「不支持」和「此刻还不能装」混成一句，
           * 又得靠猜浏览器来补救。
           *
           * ⚠️ 但**「没有 API」不等于「这台机器装不了」**，下面 `noApi*` 那几条就是给它补的
           * 出路说明（2026-10-12 用户改口：三条真实的安装路都要给引导）。分岔只决定
           * 「说明写哪句」，**不许回头去改状态词与按钮**。
           */
          statusAvailable: '当前浏览器支持',
          statusUnsupported: '当前浏览器不支持',
          statusInstalled: '已安装',
          /**
           * 灰按钮的唯一解释（面板那边叫 `installUnavailable`）：引擎有这套 API、此刻也没装，
           * 却拿不到一键安装的入口。**不是错误，是浏览器的正常状态** —— 安装事件只由浏览器
           * 在自己认为「没装」时派发一次，站点既不能问也不能催。中间夹着 `<code>chrome://apps</code>`，
           * 所以拆成前后两半（与插件快捷键那条同一套写法）。2026-10-12 用户报障：装过一次、
           * 把应用删了，按钮就一直是灰的 —— 因为从 Finder 删图标不算卸载。
           */
          blockedPrefix:
            '一键安装入口当前不可用。常见原因：装过又删掉（删图标不算卸载），或取消过安装弹窗。打开',
          blockedSuffix: '，右键移除该应用，再刷新本页。',
          copyApps: '复制地址',
          copied: '已复制',
          copyAppsTitle:
            '复制 chrome://apps —— 网页无法跳转，需粘贴到地址栏打开',
          /**
           * 「引擎没有安装 API，但这个浏览器自己装得上」的出路说明（面板那边叫
           * `installNoApiHint`）。**整句写**：这里没有要强调的地址或键名，拆两半只会更长。
           *
           * 事实来源是 MDN 的兼容表：`beforeinstallprompt` 在 **Firefox（桌面 + 安卓）与
           * Safari（桌面 + iOS）全部不支持** —— 所以这几家都落「当前浏览器不支持」，可它们
           * 自己的菜单里确实有安装入口。桌面 Firefox 那句只提 **Windows 143+**（地址栏那个
           * 「网络应用」图标由 Firefox 自己提供，与 manifest 无关），macOS / Linux 上真没有
           * 这条路，别写成「Firefox 都能装」。
           */
          noApiFirefoxAndroid:
            'Firefox 没有一键安装接口，可用右上角 ⋮ →「安装」；只有「添加到主屏幕」时，那是普通快捷方式，也能用。',
          noApiFirefoxWindows:
            '桌面版 Firefox 无法按清单装成应用；Windows 上 Firefox 143+ 可点地址栏的「网络应用」图标。',
          noApiFirefoxOther:
            '桌面版 Firefox 无法按清单装成应用，也没有其它安装入口（macOS / Linux）。',
          noApiIos:
            'iOS 上的浏览器都没有一键安装接口：用「分享」→「添加到主屏幕」。',
          noApiSafariDesktop:
            '桌面版 Safari 无法按清单安装：用「文件」→「添加到程序坞」。',
          /**
           * 三星 Internet（2026-10-14 加）。它**不是**「引擎没实现这个事件」那一类 —— 属性检测
           * 在它是假阳性（`onbeforeinstallprompt` 在、事件却不派发，见 `useInstallPrompt.js` 的
           * `MANUAL_INSTALL_BROWSER`）。两条路都写上：地址栏那个「＋」徽标是安装口径（manifest
           * 请求独立窗口时才有），菜单那条永远在、是退路。
           */
          noApiSamsung:
            '三星浏览器没有一键安装接口：点地址栏的「＋」→「主屏幕」（需站点请求独立窗口），或用菜单 ›「添加页面到」›「主屏幕」。',
          noApiGeneric:
            '这个浏览器没有一键安装接口，请用浏览器菜单安装。',
          /** 引导动作的全名：齿轮菜单那一行与按钮 title 用它（按钮面上写的是下面那个短词；
              通知正文见 services/installGuides.js） */
          guide: '安装引导',
          /** 安装按钮左边那颗幽灵按钮：同一件事，只留一个词的按钮标签（title 用上面那条） */
          guideButton: '查看引导',
        },
        installAction: '安装',
        installedAction: '已安装',
      },

      extension: {
        groupInstall: '安装与更新',
        groupNote:
          '能把 OJ 的单题或整场比赛抓进本站与本地工具，也能自动帮你完成 Codeforces 账号核对、报名比赛开 VP、提交题目与获取榜单。',
        /**
         * 安装引导按浏览器只给一条；认不出时给 `hintChromium` 那条通用步骤 ——
         * **fail-open 是刻意的**：猜错的代价是用户看不到入口，比多给一条路糟得多。
         * 移动端单独两句：那边能装的东西与桌面完全不是一回事。
         */
        hintFirefox: '点击「Firefox 版」前往附加组件商店安装，完成后返回本页即可自动检测',
        hintEdge:
          '下载并解压 zip → 打开 edge://extensions → 开启「开发人员模式」→ 点击「加载解压缩的扩展」并选择解压目录',
        hintChrome:
          '下载并解压 zip → 打开 chrome://extensions → 开启「开发者模式」→ 点击「加载已解压的扩展程序」并选择解压目录',
        hintChromium:
          '下载并解压 zip → 打开扩展管理页 → 开启「开发者模式」→ 点击「加载已解压的扩展程序」并选择解压目录',
        hintMobileUnsupported:
          '移动端仅支持安卓 Firefox 安装此插件',
        /** Safari（含 iOS 上所有浏览器）：唯一「一条路都没有」的一档，别给按钮 */
        hintUnsupported:
          '当前浏览器不支持安装插件；桌面端请使用 Chrome、Edge 或 Firefox，移动端仅支持安卓 Firefox',
        /** 上面那句里夹着一个 <code>chrome://extensions/shortcuts</code>，拆成前后两半 */
        shortcutsManagedPrefix: '插件快捷键由浏览器统一管理，请复制',
        shortcutsManagedSuffix: '并粘贴至地址栏打开修改',
        /** Firefox 的快捷键不在 chrome://extensions/shortcuts（那个地址在 Firefox 上不存在） */
        shortcutsManagedSuffixFx:
          '并粘贴至地址栏打开，在右上角齿轮 ›「管理扩展快捷键」中修改',
        /** 下载 / 更新那一行右端那颗无边框刷新按钮：当场重探一次插件（版本、快捷键都在快照里） */
        recheckTitle: '重新检测插件',
        download: {
          label: '下载插件',
          firefox: 'Firefox 版',
          firefoxTitle: '前往 Firefox 附加组件商店安装',
          edge: 'Edge 版',
          edgeTitle: '前往 Edge 加载项商店安装',
        },
        /** 装了旧版时，这一行的标题换成它（说明同时换成 updateHint*，按钮照旧） */
        update: {
          label: '更新插件',
        },
        /** 下载那一行标题后面的版本号：标的是这个网站提供的安装包版本 */
        downloadVersion: '最新版本 v{version}',
        /** 装上的是旧版时那一行警告：只说版本对不上，怎么换新由上面那一行（带按钮）负责 */
        updateAvailable: '你装的是 v{current}，本站最新是 v{latest}。',
        updateHintManual: '重新下载安装包、替换旧目录，再在扩展管理页点刷新。',
        updateHintFirefox: 'Firefox 会自动更新，也可在附加组件管理器里手动检查。',
        destinations: '投递目标',
        destinationsNote:
          '控制插件解析题目后的投递去向，可同时开启',
        destinationWebPage: '发送到本网站',
        destinationWebPageHint: '推送到本站标签页并自动创建题目文件',
        destinationLocalTools: '发送到本地工具',
        destinationLocalToolsHint: '推送至 VS Code CPH、CP Editor 等本地工具',
        configSaveFailed: '保存失败：未收到插件回执，请确认插件已启用后重试',
        commandShortcuts: '插件快捷键',
        shortcutUnset: '未设置',
        /**
         * 键位为空**不是故障**，是 Chrome 的常态：它只在**安装插件那一刻**按 manifest 的
         * suggested_key 绑一次，那一刻键位被别的扩展占着（或用户清掉过）就再也不自动绑，
         * 插件读回来就是空串。光摆一个「未设置」会让人以为站点读不到 ——
         * 必须说清「为什么没有」和「去哪儿绑」。（2026-10-12）
         */
        shortcutUnassignedNote:
          '浏览器未给此命令分配键位：Chrome 只在安装时绑定一次建议键位，被占用或清除后不再自动绑。复制上方地址，在设置页给「激活该扩展程序」绑一个空闲键，回来刷新页面即可看到。',
        /** 插件一条命令都没报上来（重探没救回来时，多半是插件版本过旧） */
        shortcutEmptyNote:
          '没读到插件上报的快捷键。切到别的分类再回来、或刷新页面会重新检测；仍为空多半是插件版本过旧，请按上方那一行更新。',
        shortcutsPage: '快捷键设置页',
        shortcutsHint: '复制后在地址栏粘贴打开',
        shortcutsCopiedHint: '已复制，粘贴到地址栏回车即可',
        shortcutsTitle: '复制 chrome://extensions/shortcuts',
        shortcutsTitleFx: '复制 about:addons',
        copyUrl: '复制地址',
        copied: '已复制',
        /** 插件内部命令 id → 中文名（扩展只暴露 _execute_action 这类内部 id） */
        commandParsePage: '解析当前页面题目',
      },

      cloud: {
        groupAccount: '账号',
        groupDevice: '本机设备',
        groupNote:
          '把本机偏好（编辑器、快捷键、界面、评测引擎等）存到云端；题目文件、用例与评测服务器地址不会上传。',
        handle: {
          label: 'Codeforces 用户名',
          hint: '绑定后可双向同步本机偏好，或直接导入公开配置',
        },
        handlePlaceholder: '例如 he-jie',
        login: '登录',
        loginTitle:
          '在本机登录该用户名；不会改动云端配置',
        /**
         * 「导入」与「登录」并排在同一行，但两件事完全不同：导入是**取一份公开的云端配置**
         * （GET /api/config/<handle> 本来就不需要鉴权），取完也不把本机绑到那个用户名上；
         * 登录则要证明你是主人、且会建立绑定。标题里必须把「不需要验证」说出来，
         * 否则没人会知道还有这么一条不用取码的路。
         */
        import: '导入',
        importTitle: '只取回云端配置，无需验证；本机设置会被覆盖并重新加载',
        loginNoCloud: '已登录。云端暂无该用户名的配置 —— 点「上传本机设置」保存当前设置',
        loggedIn: '已登录。点「下载到本机」取回云端配置',
        codeIntro: '云端已有该账号配置，此步仅验证身份，不会修改云端内容。',
        codeIntroUpload:
          '首次写入需验证身份；通过后本机将保存设备令牌，后续上传无需重复验证。',
        codeLabel: '验证码',
        /* 时效那半句（「10 分钟内有效」）交给倒计时那一行说，这里只留频率限制 —— 两处都在说
           「10 分钟」，排在同一行会读成重复（2026-10-19 排版收口） */
        codeHint: '同一用户名 10 分钟最多申请 5 次',
        /**
         * 倒计时与过期提示（2026-10-19 加）。`{time}` 是客户端的 mm:ss，不是服务端给的 ——
         * 起点是「收到码的那一刻」，见 cloudSession 的 codeDeadline。
         */
        codeCountdown: '剩余 {time}',
        codeExpired: '已过期，请重新取码',
        refreshCode: '重新取码',
        copyCode: '复制',
        copyCodeTitle: '把这枚验证码复制到剪贴板',
        copied: '已复制',
        /**
         * 「代填」只在装了扩展、且扩展能力清单里有 fill-code 时出现（见 useCompanionBridge
         * 的 canFillCode）。文案里必须点明它**不碰凭据** —— 用户装的是一个抓题插件，
         * 忽然被它代填个人资料，得有一句话说清它凭什么能做、又不拿走什么。
         */
        fillCode: '在 Codeforces 上自动填写',
        fillCodeTitle:
          '由已装扩展打开 Codeforces 的 Social 页，把验证码填入 Last name 并保存。扩展不会读取或上传你的 Codeforces 凭据。',
        fillCodeBusy: '正在填写…',
        fillCodeNote: '没装扩展也能用：按下面两步手动填写',
        fillCodeDone: '已填好，回到这里点下面的按钮完成验证',
        /**
         * 链路那两版（2026-10-20 加）：只在扩展具备 `fill-saved` 能力、且这一轮是登录时用
         * （见 cloudSession 的 fillCodeChained）。按钮确实多做了一件事，就得在字面上说出来 ——
         * 否则「点一下自动填写，结果顺手把我登录了」会像个意外。
         */
        fillCodeChain: '在 Codeforces 上自动填写并登录',
        fillCodeChainTitle:
          '由已装扩展打开 Codeforces 的 Social 页，把验证码填入 Last name 并保存，然后关闭该页并在本页完成验证与登录。扩展不会读取或上传你的 Codeforces 凭据。',
        fillCodeChainBusy: '正在填写并验证…',
        /**
         * 取码相里那行提示的另外三种形态（第四种是默认的 fillCodeNote，即「不知道」）。
         * 只在**装了带 cf-check 能力的扩展**、且它报回了明确结论时才出现。
         * 措辞别写成断言：扩展报的是它在浏览器里看到的事实，不是服务端确认过的身份
         * （见 cloudSession 的 cfStatus）——所以这里说的是「这个浏览器」，不是「你」。
         */
        cfHintMatch: '已确认此浏览器登录的是 {handle}，可直接填写',
        cfHintMismatch: '此浏览器登录的不是「{handle}」，请切换账号后再点',
        cfHintNotLoggedIn: '此浏览器未登录 Codeforces，请先登录',
        fillNotLoggedIn: '此浏览器未登录 Codeforces，请先登录再试',
        fillMismatch: '此浏览器登录的不是「{handle}」，请切换账号后重试',
        fillNoTab: '无法打开 Codeforces 设置页，请手动打开一次后重试',
        fillPage: '无法识别 Codeforces 页面（可能已改版），请手动填写',
        fillTimeout: '扩展无响应，请确认已启用后重试',
        fillUnsupported: '扩展版本过旧，不支持自动填写，请手动填写',
        fillFailed: '自动填写失败，请手动填写',
        codeSteps: '下一步：',
        codeStep1: '把验证码填入 {link}的 Last name 字段（Settings › Social）并保存',
        codeStep1Link: 'Codeforces 个人资料',
        codeStep2: '回到这里点「验证并登录」，云端会读取 Codeforces 上的 Last name 确认身份',
        codeStep2Upload: '回到这里点「验证并上传」，云端会读取 Codeforces 上的 Last name 确认身份',
        verifyLogin: '验证并登录',
        verifyUpload: '验证并上传',
        cancel: '取消',
        boundTag: '已绑定',
        updatedAt: '云端最近更新：{time}',
        neverUpdated: '本机还没往云端存过',
        download: '下载到本机',
        downloadTitle: '用云端配置覆盖本机设置并重新加载',
        upload: '上传本机设置',
        uploadTitle:
          '用本机设置覆盖云端。已有设备令牌时直接写入，令牌失效才需重新取码',
        unbind: '解绑',
        unbindTitle: '解绑本机',
        unbindConfirmTitle: '解绑本机？',
        unbindConfirmDesc:
          '断开本机与「{handle}」的关联；云端配置保留，可随时重新绑定',
        applyConfirmTitle: '套用云端配置？',
        applyConfirmDesc:
          '本机设置将被「{handle}」的云端配置替换，随后页面重新加载。',
        applyConfirm: '套用',
        applyNoCloud: '云端还没有「{handle}」的配置',
        applyMissingTitle: '这个用户名还没有保存过配置',
        applyMissingDesc: '云端没有「{handle}」的配置，已返回首页。',
        applyMissingOk: '知道了',
        saved: '已保存到云端',
        downloaded: '已应用云端配置，正在重新加载…',
        emptyProfile: '云端配置里没有可用的设置',
        noCloudConfig: '云端暂无该用户名的配置，请先在本机「验证并上传」一次',
        errorHandle: '请先填写 Codeforces 用户名',
        errorNetwork: '请求没有发出去，请检查网络后重试',
        errorBadBody: '接口返回 HTTP {status}，但内容格式不对（请求可能未到达本站 /api）',
        tokenExpired: '设备令牌已失效，请重新取码验证',
        publicUrlLabel: '公开取回地址',
        copyUrl: '复制地址',
        copyUrlTitle: '复制公开取回地址，无需登录即可在别处取回这份配置',
        publicNotice:
          '上传后的配置公开只读，访问 /<cfid> 即可免登录取回；仅同步主题、快捷键等偏好，不含代码与评测地址。',
      },

      help: {
        guideLink: '完整使用指南',
        replayTestsGuide: '重看评测岛交互式引导',
        /** 帮助栏置顶的站点提示。末尾那句后面紧跟留言板地址 ——
            地址本身不翻译，直接写在 HelpPanel 的模板里 */
        notice:
          '网站仍在测试中，名字也还没起好。bug 反馈、功能建议、取名或闲聊，欢迎留言：',
      },
    },
  },

  en: {
    settings: {
      ariaLabel: 'Settings',
      navAriaLabel: 'Settings categories',

      section: {
        workspace: 'Workspace',
        appearance: 'Appearance',
        editor: 'Editor',
        templates: 'Templates',
        shortcuts: 'Shortcuts',
        judge: 'Judge',
        runtime: 'Compiler',
        extension: 'Browser extension',
        cloud: 'Cloud sync',
        app: 'App',
        help: 'Help',
      },

      /** Gear dropdown menu (top level + submenus). Labels reuse the existing rows
       *  above wherever possible — theme, font size and auto save are the same sentence
       *  as in the settings panel, so there is no second copy to keep in sync. */
      menu: {
        openSettings: 'Open settings…',
        sections: 'Settings sections',
        /* Deliberately NOT reusing section.cloud (decided 2026-10-11): in the dropdown the row
           reads "Sync settings", while the panel section stays "Cloud sync" — do not unify. */
        cloudSync: 'Sync settings',
        /* Same story for the handle box's placeholder: the dropdown has its own copy
           (decided 2026-10-11 — only the one in the dropdown was changed). */
        cloudHandlePlaceholder: 'he-jie (CF ID)',
        decrease: 'Decrease',
        increase: 'Increase',
        /* Four conditional rows (see `when` in services/settingsMenu.js): the install-as-app one is
           gated on canInstall, while the extension ones cover two states on this machine's route —
           nothing detected reads "install / download", an outdated install reads "update" on both
           routes (2026-10-12: keep install and update apart; 2026-10-20: keep update and download
           apart too — AMO vs zip differs only in the action, not in the wording). */
        installApp: 'Install as an app',
        installExtension: 'Install the extension',
        updateExtension: 'Update the extension',
        downloadExtension: 'Download the extension',
        feedback: 'Feedback',
        sheetTitle: 'Quick settings',
        sheetClose: 'Close',
        sheetAll: 'All settings',
        sheetScale: 'Scale',
      },

      /** Copy for FeedbackDialog — opened from the "Feedback" row above. */
      feedback: {
        title: 'Feedback',
        desc: 'Found a problem or have a suggestion? Open an issue on GitHub, or leave a note on the message board.',
        issue: 'GitHub Issue',
        board: 'Message Board',
      },

      /** 模板：新建文件时按语言填入的初始正文（状态在 services/fileTemplates.js） */
      templates: {
        groupBasics: 'Basics',
        groupLanguages: 'Language templates',
        enable: {
          label: 'Enable templates',
          hint: 'Automatically fill new files with the matching language template; when off, new files start empty',
        },
        hint: 'Initial text for a new .{ext} file',
        lang: {
          cpp: 'C++',
          python: 'Python 3',
          markdown: 'Markdown',
        },
        restore: {
          label: 'Restore default',
          title: 'Restore the built-in template for this language',
        },
      },

      /** Workspace (desktop only): open / switch a local folder as the current workspace */
      workspace: {
        note: 'Virtual workspace lives in browser storage; local folder reads and writes disk directly. Switching reloads the app',
        current: 'Current workspace',
        modeVirtual: 'Virtual workspace',
        modeFolder: 'Local folder',
        rootLabel: 'Folder path',
        flow: 'Open a folder',
        note2: 'Open a local directory as the workspace (ignores hidden files and node_modules)',
        choose: 'Choose folder',
        chooseTitle: 'Pick a local folder as the workspace; the interface reloads afterwards',
        switching: 'Switching…',
        chooseFailed: 'Could not open the folder: {message}',
        back: 'Back to virtual workspace',
        backTitle: 'Return to the virtual workspace in the browser; the interface reloads afterwards',
        backHint: 'Files in your local folder remain untouched and can be reopened anytime',
      },

      appearance: {
        groupInterface: 'Interface',
        theme: { label: 'Theme' },
        ambient: {
          label: 'Ambient glow',
          hint: 'Saved per dark theme',
          followTheme: 'Follow theme',
          chroma: 'Chroma',
          chromaLow: 'Low',
          chromaMedium: 'Medium',
          chromaHigh: 'High',
          reset: 'Reset',
          presetIndigo: 'Indigo',
          presetCobalt: 'Cobalt',
          presetViolet: 'Violet',
          presetEmerald: 'Emerald',
          presetRose: 'Rose',
          presetAmber: 'Amber',
        },
        fontSize: { label: 'Font size', hint: 'Code font size in px (8–32)' },
        uiScale: {
          label: 'Interface scale',
          hint: 'Scale the whole interface, including the editor',
        },
        panelPosition: {
          label: 'Sidebar position',
          hint: 'Dock the sidebar to the left or right of the editor',
        },
        caseView: {
          label: 'Test case view',
          hint: 'Show all test cases as a scrollable list or one at a time in tabs',
        },
        fullscreenStatusBar: {
          label: 'Fullscreen status bar',
          hint: 'Show time and battery at the top in fullscreen PWA mode',
        },
        locale: {
          label: 'Interface language',
          hint: 'Language for the interface and help; does not affect judging',
        },
      },

      value: {
        times: '{n}×',
        spaces: '{n} spaces',
        on: 'On',
        off: 'Off',
      },

      editor: {
        groupFont: 'Font',
        groupEdit: 'Editing',
        groupCursor: 'Cursor & highlighting',
        groupView: 'View',
        groupImage: 'Code image',
        groupHover: 'Hover',
        groupPerformance: 'Performance',
        groupTouchSmartKeys: 'Touch smart keys',

        fontFamily: { label: 'Font family', hint: 'Monospace font used by the code editor' },
        lineHeightRatio: { label: 'Line height', hint: 'Line spacing as a multiple of the font size' },
        fontLigatures: {
          label: 'Font ligatures',
          hint: 'Render operator combinations such as => and != as ligatures (supported by bundled fonts)',
        },
        autoSave: {
          label: 'Auto save',
          hint: 'Save ~1s after typing stops, on file switch, or when the window loses focus',
        },
        tabSize: {
          label: 'Indent width',
          hint: 'Display width of a tab and number of spaces per indent level',
        },
        insertSpaces: { label: 'Tab inserts spaces' },
        wordWrap: {
          label: 'Word wrap',
          hint: 'Wrap long lines instead of scrolling sideways',
          hintNarrow: 'Markdown always wraps on narrow screens; this choice only applies to code files',
        },
        wordWrapColumn: {
          label: 'Wrap column',
          hint: 'Column at which lines wrap when “Wrap at column” is active',
        },
        bracketPairColorization: { label: 'Bracket pair colouring' },
        indentGuides: { label: 'Indent guides' },
        bracketGuides: {
          label: 'Bracket guides',
          hint: 'Draw a line between the bracket pair at the cursor',
        },
        stickyScroll: {
          label: 'Sticky scroll',
          hint: 'Pin the enclosing function or class to the top while scrolling',
        },
        scrollBeyondLastLine: {
          label: 'Scroll past last line',
          hint: 'Allow scrolling past the last line of a file',
        },
        smoothScrolling: { label: 'Smooth scrolling' },
        cursorStyle: { label: 'Cursor style' },
        cursorBlinking: { label: 'Cursor blinking' },
        cursorSmoothCaretAnimation: {
          label: 'Smooth caret animation',
          hint: 'Smoothly animate cursor movement while typing',
        },
        renderLineHighlight: { label: 'Highlight current line' },
        renderWhitespace: { label: 'Show whitespace' },
        lineNumbers: {
          label: 'Line numbers',
          hint: '“Hidden in Markdown” applies to editorials (.md) only.',
        },
        minimap: {
          label: 'Minimap',
          hint: 'Show a scaled-down code overview on the right edge',
        },
        padding: { label: 'Padding' },
        scrollbarSize: { label: 'Scrollbar width' },
        statusBar: {
          label: 'Bottom status bar',
          hint: 'Shows file name, cursor position and language; always hidden in .md.',
        },
        lowPower: {
          label: 'Low-spec mode',
          hint: 'Delay background syntax checks from 0.3s to 1.2s to save CPU; judging is unaffected',
        },
        hover: {
          label: 'Function hover',
          hint: 'Show signature and doc comments when hovering a function name (desktop pointer only)',
        },
        semanticHover: {
          label: 'Semantic analysis',
          hint: 'Use built-in clang to resolve real types, members, struct fields and overloads (~30MB one-time download, 0.2–1s per hover, ~23MiB RAM released after 5m idle)',
        },
        codeImageQuality: {
          label: 'Export quality',
          hint: 'Render scale for exported images — higher is sharper and larger',
        },
        codeImageDots: {
          label: 'Window dots',
          hint: 'Show macOS-style window dots in the top-left corner',
        },
        codeImageLineNumbers: {
          label: 'Line numbers',
          hint: 'Show line numbers along the left side of the exported code',
        },
        codeImageAsk: {
          label: 'Ask after export',
          hint: 'Choose copy or save; when off, uses “Default action”.',
        },
        codeImageAction: {
          label: 'Default action',
          hint: 'Action used when the prompt is off.',
        },
        smartKeysCorpus: {
          label: 'Personal symbol corpus',
          hintEmpty: 'No personal corpus yet — using built-in syntax priors and live file symbols. Saving workspace files learns automatically, or import past code below.',
          hintStats: 'Learned {tokens} symbol contexts from {files} files (local statistics only; source code is never stored).',
          importBtn: 'Import code',
          importTitle: 'Select local .cpp / .py files to learn your symbol habits (not added to workspace or uploaded)',
          rescanBtn: 'Scan workspace',
          rescanTitle: 'Scan existing workspace files now to update personal symbol statistics',
          resetBtn: 'Reset',
          resetTitle: 'Clear all personal symbol statistics and restore built-in defaults',
          imported: 'Learned {tokens} symbol contexts from {learned} new files',
          importedNone: 'No new learnable code found (short, unsupported, or duplicate files skipped)',
          rescanned: 'Workspace scan complete: learned {learned} new files',
          rescannedNone: 'All workspace code is already up to date',
          resetDone: 'Personal symbol corpus cleared',
        },
      },

      option: {
        themeDark: 'Dark',
        themeLight: 'Light',
        themeMidnight: 'Midnight Blue',
        themeOled: 'Pure Black',
        themePaper: 'Warm Paper',
        themeLeaf: 'Eye-care Green',
        themeDusk: 'Violet Night',
        themeForest: 'Forest Green',
        themeContrast: 'High Contrast',
        themeMist: 'Mist Blue',
        fontDefault: 'Default',
        fontJetBrains: 'JetBrains Mono (bundled)',
        fontFiraCode: 'Fira Code (bundled)',
        fontCascadia: 'Cascadia Code (bundled)',
        wrapOff: 'Off',
        wrapOn: 'Wrap at viewport',
        wrapColumn: 'Wrap at column',
        lnOn: 'Shown',
        lnOff: 'Hidden',
        lnMarkdown: 'Hidden in Markdown (default)',
        cursorLine: 'Line',
        cursorBlock: 'Block',
        cursorUnderline: 'Underline',
        blinkSmooth: 'Smooth',
        blinkBlink: 'Blink',
        blinkPhase: 'Phase',
        blinkExpand: 'Expand',
        blinkSolid: 'Solid',
        wsNone: 'None',
        wsSelection: 'Selection only (default)',
        wsTrailing: 'Trailing',
        wsBoundary: 'Boundary',
        wsAll: 'All',
        lhAll: 'Line and gutter (default)',
        lhLine: 'Line only',
        lhGutter: 'Gutter only',
        lhNone: 'None',
        padCompact: 'Compact',
        padNormal: 'Normal (default)',
        sbThin: 'Thin',
        sbNormal: 'Normal (default)',
        sbThick: 'Thick',
        sideLeft: 'Left',
        sideRight: 'Right',
        caseViewList: 'Card list',
        caseViewTabs: 'Tabs',
        qualityMedium: 'Medium',
        qualityHigh: 'High',
        qualityUltra: 'Ultra',
        imageCopy: 'Copy',
        imageSave: 'Save',
      },

      shortcut: {
        groupPreset: 'Keymap preset',
        preset: {
          label: 'Keymap style',
          hint: 'Controls primary modifier (⌘ / Ctrl) and file-tree open, rename, and delete keys; active: {active}',
          auto: 'Follow system',
          macos: 'macOS (Finder style)',
          windows: 'Windows / Generic',
          activeMacos: 'macOS',
          activeWindows: 'Windows / Generic',
        },
        groupBindings: 'Keybindings',
        run: { label: 'Run all test cases', hint: 'Works while focus is in the editor' },
        submitSolution: {
          label: 'Submit to Codeforces',
          hint: 'Submit the current file to its contest (requires the browser extension and a linked problem)',
        },
        togglePanel: { label: 'Show / hide the sidebar' },
        switchPanel: { label: 'Switch sidebar panel', hint: 'Explorer ↔ Test cases' },
        toggleLayout: { label: 'Swap sidebar side' },
        splitEditor: {
          label: 'Split editor',
          hint: 'Split the active pane (up to 4); press again on an empty pane to close it',
        },
        newCase: { label: 'Add a test case' },
        newFile: {
          label: 'New file',
          hint: 'Create a new file inline at the current explorer selection',
        },
        findFile: {
          label: 'Find file',
          hint: 'Focus the explorer search box to filter by file name or problem URL',
        },
        openSettings: { label: 'Open / close settings' },
        exportImage: {
          label: 'Export image',
          hint: 'Export the selection as PNG (or the whole file when empty; .md uses editorial layout)',
        },
        renameNode: {
          label: 'Rename',
          hint: 'Requires focus in the explorer (F2 also works on macOS)',
        },
        deleteNode: {
          label: 'Delete',
          hint: 'Requires focus in the explorer; deletes the entire selection (Delete also works)',
        },
        selectAllNodes: {
          label: 'Select all',
          hint: 'Selects all items in the current folder and subfolders; requires focus in the explorer',
        },

        restore: {
          label: 'Restore defaults',
          title: 'Restore default shortcuts',
        },

        note: 'Click a binding field and press a key combination to rebind. Press Delete to clear or Esc to cancel; conflicting bindings are rejected.',

        /** 固定键位徽标的悬浮提示（那三条固定动作已不在本列表展示，徽标分支保留待用） */
        fixedKey: 'Fixed shortcut — cannot be rebound',

        recorder: {
          placeholder: 'Press a key combination…',
          unbound: 'Not bound',
          clear: 'Clear the binding',
          hint: 'Press Esc to cancel, Delete to clear the binding',
          idle: 'Click to start recording',
          tip: 'Esc to cancel, Delete to clear',
        },

        reserved: 'The browser uses this combination; the page cannot intercept it',
        needModifier: 'Include at least one of Ctrl / ⌘ / Alt, or it will fire while typing',
        alreadyBound: 'Already bound to “{name}”',
      },

      judge: {
        groupRules: 'Execution & verdict',
        timeLimit: { label: 'Time limit', hint: 'Per-case execution limit, excluding compilation' },
        memoryLimit: { label: 'Memory limit', hint: 'Memory cap during execution; exceeding it reports MLE' },
        /** 同 zh-CN：输出比对方式，三档口径写在 hint 里，并说明按题覆盖优先 */
        checker: {
          label: 'Output check',
          hint:
            'Line-by-line ignores trailing spaces; ignore whitespace compares tokens; strict matches every character (problem setting takes precedence)',
        },
        celebration: { label: 'Pass animation', hint: 'Play a celebration effect when all test cases pass' },
        diffHighlights: {
          label: 'Highlight differences',
          hint: 'Highlight characters that differ between actual and expected output',
        },
        crossCheck: {
          label: 'Re-run without optimization',
          hint: 'Recompile at -O0 and compare outputs to catch undefined behavior (adds compile and memory overhead)',
        },
        engines: 'Judge engine',
      },

      app: {
        basics: 'Basics',
        install: {
          label: 'Install on this device',
          title: 'Install on this device',
          /**
           * These three status words are the **engine criterion** half of this row. One
           * criterion only: can the web side use this engine to install in one click
           * (`INSTALL_API_SUPPORTED` in `useInstallPrompt.js` — the
           * `'onbeforeinstallprompt' in window` property probe, **minus the Samsung Internet
           * false positive**, added 2026-10-14; see HANDOFF pitfall 55). The status words
           * themselves are not keyed off the browser model — that one exception lives inside
           * `useInstallPrompt.js`, not at this layer.
           *
           * Whether the button lights up is a separate question (`canInstall`); the
           * status word does not try to explain it — that used to be wrong twice over,
           * conflating “unsupported” with “not installable right now”, and needing a
           * browser guess to patch it up.
           *
           * ⚠️ But “no API” does not mean “cannot be installed on this machine”: the
           * `noApi*` strings below carry that other half (user decision, 2026-10-12).
           * The branch only picks which sentence to show — it must never feed back into
           * the status word or the button.
           */
          statusAvailable: 'Supported by this browser',
          statusUnsupported: 'Not supported by this browser',
          statusInstalled: 'Installed',
          /**
           * The only explanation for the greyed-out button (`installUnavailable` in the panel):
           * the engine has the API, nothing is installed, yet there is no one-click entry.
           * Not an error — a normal browser state: the install event is dispatched once, by the
           * browser, only while it believes the app is not installed. A `<code>chrome://apps</code>`
           * sits in the middle, hence the two halves.
           */
          blockedPrefix:
            'One-click install is unavailable. Common causes: the app was installed and then deleted (removing the icon is not an uninstall), or the install prompt was dismissed. Open',
          blockedSuffix:
            ', remove that app (right-click → Remove), then reload this page.',
          copyApps: 'Copy address',
          copied: 'Copied',
          copyAppsTitle:
            'Copy chrome://apps — pages cannot navigate there, so paste it into the address bar',
          /**
           * Where to go when the engine has no install API but the browser can still install
           * (`installNoApiHint` in the panel). Written as one sentence: no address or key name
           * needs emphasis here, so splitting it would only make it longer.
           *
           * Per MDN's compatibility tables `beforeinstallprompt` is unsupported in **Firefox
           * (desktop and Android) and Safari (desktop and iOS)** — all of them land on “not
           * supported by this browser”, yet each has its own install entry in the browser menu.
           * Desktop Firefox only gets the **Windows 143+** mention: that address-bar “web app”
           * icon is Firefox's own feature and is unrelated to the manifest; macOS and Linux
           * genuinely have no such route, so do not write “Firefox can install it”.
           */
          noApiFirefoxAndroid:
            'Firefox has no one-click install API, but its ⋮ → “Install” works; “Add to Home screen” is a plain shortcut and works too.',
          noApiFirefoxWindows:
            'Desktop Firefox cannot install from a manifest; on Windows, Firefox 143+ offers the “web app” icon in the address bar.',
          noApiFirefoxOther:
            'Desktop Firefox cannot install from a manifest and offers no other entry (macOS / Linux).',
          noApiIos: 'No iOS browser has a one-click install API: use Share → “Add to Home Screen”.',
          noApiSafariDesktop: 'Desktop Safari cannot install from a manifest: use File → “Add to Dock”.',
          /**
           * Samsung Internet (added 2026-10-14). It is *not* the “engine never implemented the
           * event” case — the property probe is a false positive there (the event handler exists,
           * the event is not dispatched; see `MANUAL_INSTALL_BROWSER` in `useInstallPrompt.js`).
           * Both routes are named: the “+” badge is the install-flavoured one (shown while the
           * manifest asks for a standalone window), the menu entry always exists and is the fallback.
           */
          noApiSamsung:
            'Samsung Internet has no one-click install API: tap “+” by the address bar → “Home screen” (shown when the site asks for a standalone window), or use menu › “Add page to” › “Home screen”.',
          noApiGeneric:
            'This browser has no one-click install API — use its own menu to install.',
          /** Full name of the guide action: used by the gear-menu row and the button title
              (the button face shows the short word below; notification copy: services/installGuides.js) */
          guide: 'Install guide',
          /** Ghost button left of Install: same action, one-word label (title reuses the line above) */
          guideButton: 'Show guide',
        },
        installAction: 'Install',
        installedAction: 'Installed',
      },

      extension: {
        groupInstall: 'Installation',
        groupNote:
          'Pulls a single problem or a whole contest from an OJ into this site and into local tools, ' +
          'and handles Codeforces account checks, registration, virtual participation, submissions ' +
          'and standings for you.',
        /**
         * One path per browser; `hintChromium` is the fail-open fallback when the
         * browser cannot be told apart. Mobile gets its own two lines, because what
         * can be installed there is a completely different story.
         */
        hintFirefox:
          'Click “Firefox version” to install from Add-ons; return here afterwards to auto-detect',
        hintEdge:
          'Download and unzip → open edge://extensions → enable “Developer mode” → click “Load unpacked” and select the folder',
        hintChrome:
          'Download and unzip → open chrome://extensions → enable “Developer mode” → click “Load unpacked” and select the folder',
        hintChromium:
          'Download and unzip → open the extensions page → enable “Developer mode” → click “Load unpacked” and select the folder',
        hintMobileUnsupported:
          'On mobile, only Firefox for Android supports installing this extension',
        /** Safari (and every browser on iOS): the one bucket with no path at all — no buttons */
        hintUnsupported:
          'This browser cannot install the extension; use Chrome, Edge or Firefox on desktop, or Firefox on Android',
        shortcutsManagedPrefix:
          'Managed by the browser — copy',
        shortcutsManagedSuffix:
          'and paste it into the address bar to edit',
        /** Firefox has no chrome://extensions/shortcuts — its shortcuts live in the Add-ons Manager */
        shortcutsManagedSuffixFx:
          'and paste it into the address bar, then open Gear › “Manage Extension Shortcuts”',
        /** Borderless refresh at the right of the download / update row — re-reads the board (version + shortcuts) */
        recheckTitle: 'Check for the extension again',
        download: {
          label: 'Download the extension',
          firefox: 'Firefox version',
          firefoxTitle: 'Install from Firefox Add-ons',
          edge: 'Edge version',
          edgeTitle: 'Install from Edge Add-ons',
        },
        /** Title of that row when the installed build is older (paired with updateHint*) */
        update: {
          label: 'Update the extension',
        },
        /** Version of the package this site ships */
        downloadVersion: 'Latest v{version}',
        /** Shown when the installed version is older: the version pair only — how to swap it lives in the row above, which carries the button */
        updateAvailable: 'You have v{current}; this site ships v{latest}.',
        updateHintManual: 'Download the archive again, replace the old folder, then refresh the extension manager page.',
        updateHintFirefox: 'Firefox updates it automatically; you can also check in the add-ons manager.',
        destinations: 'Delivery targets',
        destinationsNote:
          'Choose where parsed problems are delivered; both targets can be enabled together',
        destinationWebPage: 'Send to this website',
        destinationWebPageHint: 'Push to an open tab of this site and save as a problem file',
        destinationLocalTools: 'Send to local tools',
        destinationLocalToolsHint: 'Push to local receivers such as CPH for VS Code or CP Editor',
        configSaveFailed: 'Could not save: no reply from the extension. Check that it is enabled and retry.',
        commandShortcuts: 'Extension shortcuts',
        shortcutUnset: 'Not set',
        /** An empty key is not a bug: Chrome only binds suggested_key at install time and skips it on conflict */
        shortcutUnassignedNote:
          'The browser assigned no key: Chrome binds the suggested shortcut once at install time and skips it on conflict. Copy the address above, bind a free key to “Activate the extension”, then reload this page to see it.',
        /** The extension reported no commands at all (usually an outdated build) */
        shortcutEmptyNote:
          'No shortcuts came back from the extension. Switching sections or reloading re-checks; if it stays empty the build is usually outdated — update it with the row above.',
        shortcutsPage: 'Shortcut settings page',
        shortcutsHint: 'Copy it, then paste it into the address bar',
        shortcutsCopiedHint: 'Copied — paste it into the address bar and press Enter',
        shortcutsTitle: 'Copy chrome://extensions/shortcuts',
        shortcutsTitleFx: 'Copy about:addons',
        copyUrl: 'Copy URL',
        copied: 'Copied',
        commandParsePage: 'Parse the problem on this page',
      },

      cloud: {
        groupAccount: 'Account',
        groupDevice: 'This device',
        groupNote:
          'Store preferences (editor, shortcuts, interface, judge engine…) in the cloud; problem files, test cases and judge server addresses are never uploaded.',
        handle: {
          label: 'Codeforces handle',
          hint: 'Bind your handle to sync preferences, or import a public config directly',
        },
        handlePlaceholder: 'e.g. he-jie',
        login: 'Sign in',
        loginTitle:
          'Sign in with this handle on this device; the cloud copy is left untouched',
        /** 见 zh-CN 那侧的说明：与「登录」并排，但只取一份公开配置、不建立绑定 */
        import: 'Import',
        importTitle:
          'Pulls the cloud settings onto this device — no verification; local settings are overwritten and the page reloads',
        loginNoCloud:
          'Signed in. No cloud copy for this handle yet — use “Upload local settings” to store the current setup',
        loggedIn: 'Signed in. Use “Download to this device” to pull the cloud copy',
        codeIntro:
          'A cloud config already exists for this handle. This step only verifies ownership and won’t modify it.',
        codeIntroUpload:
          'Verification is required before writing. Once verified, this device keeps a token for future uploads.',
        codeLabel: 'Verification code',
        /* See the zh-CN side: the validity clause now lives in the countdown line */
        codeHint: 'At most 5 codes per handle every 10 minutes',
        /** 见 zh-CN 那侧的说明：`{time}` 是客户端 mm:ss 倒计时 */
        codeCountdown: '{time} left',
        codeExpired: 'Expired — get a new code',
        refreshCode: 'Get a new code',
        copyCode: 'Copy',
        copyCodeTitle: 'Copy this verification code to the clipboard',
        copied: 'Copied',
        /** 见 zh-CN 那侧的说明：只在扩展具备 fill-code 能力时出现 */
        fillCode: 'Fill it in on Codeforces',
        fillCodeTitle:
          'The extension opens your Codeforces Social page, fills this code into Last name and saves it. It never reads or uploads your Codeforces credentials.',
        fillCodeBusy: 'Filling…',
        fillCodeNote: 'No extension? Follow the two steps below and fill it in by hand',
        fillCodeDone: 'Filled in — come back and press the button below to finish',
        /** 见 zh-CN 那侧的说明：只有扩展具备 fill-saved 能力、且这一轮是登录时用 */
        fillCodeChain: 'Fill it in on Codeforces and sign in',
        fillCodeChainTitle:
          'The extension opens your Codeforces Social page, fills this code into Last name and saves it, then closes that tab; verification and sign-in finish here. It never reads or uploads your Codeforces credentials.',
        fillCodeChainBusy: 'Filling in and verifying…',
        /** 见 zh-CN 那侧的说明：措辞指着「这个浏览器」，不指人 */
        cfHintMatch: 'Confirmed — this browser is signed in as {handle}; one click fills it in',
        cfHintMismatch:
          'This browser is signed in as someone other than “{handle}” — switch accounts, then click',
        cfHintNotLoggedIn: 'This browser is not signed in to Codeforces — sign in first',
        fillNotLoggedIn: 'This browser is not signed in to Codeforces — sign in and retry',
        fillMismatch:
          'This browser is signed in as someone other than “{handle}” — switch accounts and retry',
        fillNoTab: 'Could not open the Codeforces settings page — open it once by hand and retry',
        fillPage: 'Could not recognise the Codeforces page (it may have changed) — fill it in by hand',
        fillTimeout: 'The extension did not respond — check that it is enabled and retry',
        fillUnsupported: 'The extension is too old for auto-fill — fill it in by hand',
        fillFailed: 'Auto-fill failed — fill it in by hand',
        codeSteps: 'Next:',
        codeStep1:
          'Put the code into the Last name field of your {link} (Settings › Social) and save',
        codeStep1Link: 'Codeforces profile',
        codeStep2:
          'Come back and press “Verify and sign in” — the cloud reads your Last name to confirm identity',
        codeStep2Upload:
          'Come back and press “Verify and upload” — the cloud reads your Last name to confirm identity',
        verifyLogin: 'Verify and sign in',
        verifyUpload: 'Verify and upload',
        cancel: 'Cancel',
        boundTag: 'Bound',
        updatedAt: 'Last updated in the cloud: {time}',
        neverUpdated: 'This device has not saved to the cloud yet',
        download: 'Download to this device',
        downloadTitle: 'Overwrite local settings with the cloud copy and reload',
        upload: 'Upload local settings',
        uploadTitle:
          'Overwrite the cloud copy with local settings. A stored device token writes directly; an expired one asks for a new code',
        unbind: 'Unbind',
        unbindTitle: 'Unbind this device',
        unbindConfirmTitle: 'Unbind this device?',
        unbindConfirmDesc:
          'Disconnects this device from “{handle}”; your cloud copy stays intact and you can rebind anytime',
        applyConfirmTitle: 'Apply cloud settings?',
        applyConfirmDesc:
          'Local settings will be replaced by the cloud copy for “{handle}”, then the page reloads.',
        applyConfirm: 'Apply',
        applyNoCloud: 'The cloud has no copy for “{handle}”',
        applyMissingTitle: 'This handle has not saved any settings',
        applyMissingDesc:
          'The cloud has no copy for “{handle}”. Returned to the home page.',
        applyMissingOk: 'Got it',
        saved: 'Saved to the cloud',
        downloaded: 'Cloud settings applied — reloading…',
        emptyProfile: 'The cloud copy contains no usable settings',
        noCloudConfig: 'No cloud copy for this handle yet — use “Verify and upload” on this device first',
        errorHandle: 'Enter your Codeforces handle first',
        errorNetwork: 'The request did not go through. Check your network and retry.',
        errorBadBody:
          'The endpoint answered HTTP {status} but the body was not the expected JSON (the request may not have reached this site’s /api)',
        tokenExpired: 'The device token is no longer valid — request a new code',
        publicUrlLabel: 'Public fetch URL',
        copyUrl: 'Copy URL',
        copyUrlTitle: 'Copy the public fetch URL to retrieve this config elsewhere without signing in',
        publicNotice:
          'Uploaded configs are public and read-only at /<handle>. Syncs preferences only — no code, test cases, or judge URLs.',
      },

      help: {
        guideLink: 'Full user guide',
        replayTestsGuide: 'Replay the interactive tests island tour',
        /** 同 zh-CN：末尾紧跟留言板地址，那条链接在 HelpPanel 的模板里 */
        notice:
          'Still in testing, and not even named yet. Bug reports, feature requests, naming ideas or chat are all welcome here:',
      },
    },
  },
}
