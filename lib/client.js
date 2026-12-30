window.__ModuleLoader__.load({
  id: 'parser2plugin',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports

    // React 必须走宿主的基线模块表（require 命中 platform seed），
    // 自己打包会得到第二份 React，hooks 会崩。
    var React = require('react')

    // ---------------------------------------------------------------------
    // ADR-0001 边界说明（#6 起，#8/#10 增补）：本文件存在五处技能规则的
    // 「供能性镜像」——下拉滤掉专属链路字段、排除索引行不进表、带值映射
    // 行禁用改判按钮、占用目标预判弹替换确认框（occupancyOf/conflictOf）、
    // 事件下拉只列 22 名单（名单本身来自 host 半读技能单一事实源，插件
    // 不复制绑定表）。它们是 UI 层的即时反馈（省得用户白点一次收到报错），
    // 不是裁决：技能 mapping_adjust.py / add_fields.py 的守卫链仍是唯一
    // 裁决，镜像与技能源码的一致性由 test/mapping-review.test.mjs /
    // test/event-catalog.test.mjs / test/plugin.test.mjs 的钉死测试把守
    // （技能侧演进会先红）。裁决权从未离开技能。
    // ---------------------------------------------------------------------

    var PLUGIN_ID = 'parser2plugin'
    var CSS_ID = PLUGIN_ID + '/lib/client.js'
    var SLOT = 'tool.call.toolview'
    // #12：宽面板落在全局面板层（shell.overlay）的模态——点展开置顶弹出，
    // 与替换确认卡同层；背景点击忽略，Esc 渐进关闭。
    // 这个 key 必须与 host 半（lib/index.js 的 TOOL_NAME）逐字一致——写错不报错、
    // 只是永不命中。两半分属不同 bundle 无法共享常量，靠 test/plugin.test.mjs 钉死。
    var TOOL_NAME = 'parser_mapping_review'

    // #6 RPC 桥的通道名：必须与 host 半（lib/rpc.js 的 RPC_ROUTE='/api/p2p'）
    // 同源——carrier '/api' + channel 'p2p' 拼出的请求路径即宿主精确路由。
    // 两半无法共享常量，靠 test/plugin.test.mjs 钉死（deck 同款接线）。
    var RPC_CARRIER = '/api'
    var RPC_CHANNEL = 'p2p'

    // #13 原生右栏页签类型（sidebarRightTabs.register 的 kind，openTabIn/openTab
    // 用它定址）。带插件前缀防撞名；与 host 半无共享常量需求（host 不参与直达）。
    var TAB_KIND = 'parser-mapping-review'
    // 右栏内容体槽的键（sidebar.right.pane.tab 的 entryKey）与登记表 id：deck
    // 同款双定址——id 是登记表身份，kind 是 open 调用定址，两者一一对应。
    var TAB_ID = 'parser2plugin:mapping-review'

    /**
     * 自注入样式。属性名必须照宿主的约定写（data-plugin 供 HMR 认领与清理，
     * data-plugin-css 供去重），否则插件重载后旧样式会留在页面里。
     */
    var CSS = [
      '.p2p-card{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2,transparent)}',
      '.p2p-card[data-state="error"]{border-color:var(--dsw-alias-border-danger,var(--dsw-alias-border-l1))}',
      '.p2p-head{display:flex;align-items:baseline;gap:8px;color:var(--dsw-alias-label-primary);font-weight:600}',
      '.p2p-state{font-size:12px;font-weight:400;opacity:.7}',
      '.p2p-note{color:var(--dsw-alias-label-secondary,inherit);font-size:13px;white-space:pre-wrap}',
      '.p2p-foot{font-size:12px;opacity:.6}',
      '.p2p-expand{align-self:flex-start;padding:4px 10px;font-size:12px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2,transparent);color:var(--dsw-alias-label-primary);cursor:pointer}',
      '.p2p-expand:hover{background:var(--dsw-alias-bg-layer-3,transparent)}',
      // #13 输入区胶囊（conversation.input.dock）：折叠范围外的常驻入口，药丸形
      '.p2p-dock-pill{display:inline-flex;align-items:center;padding:3px 10px;font-size:12px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;background:var(--dsw-alias-bg-layer-2,transparent);color:var(--dsw-alias-label-secondary,inherit);cursor:pointer}',
      '.p2p-dock-pill:hover{color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-label-primary)}',
      // #13 右栏页签内容体：常驻卡（只读计数 + 打开大表）
      '.p2p-side-card{display:flex;flex-direction:column;gap:8px;padding:10px 12px;font-size:13px;color:var(--dsw-alias-label-primary,inherit)}',
      '.p2p-side-counts{color:var(--dsw-alias-label-secondary,inherit);font-size:12px}',
      '.p2p-side-empty{padding:10px 12px;font-size:13px;color:var(--dsw-alias-label-secondary,inherit);display:flex;flex-direction:column;gap:6px}',
      '.p2p-panel{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1,transparent);color:var(--dsw-alias-label-primary)}',
      // #12 模态壳：遮罩 + 居中对话框（背景点击忽略——防误触丢焦点；滚动在 body）
      '.p2p-modal-backdrop{position:fixed;inset:0;z-index:1000;background:var(--dsw-alias-bg-mask,rgba(0,0,0,.45));display:flex;align-items:center;justify-content:center;padding:24px}',
      '.p2p-modal{display:flex;flex-direction:column;width:min(960px,94vw);max-height:86vh;background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-layer-1,transparent));border:1px solid var(--dsw-alias-border-l1);border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,.25);overflow:hidden}',
      '.p2p-modal-body{overflow:auto;padding:12px}',
      '.p2p-panel-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px}',
      '.p2p-panel-head small{margin-left:8px;font-weight:400;opacity:.7}',
      '.p2p-textbtn{padding:2px 8px;font-size:12px;border:none;background:transparent;color:var(--dsw-alias-label-secondary,inherit);cursor:pointer}',
      '.p2p-textbtn:hover:not(:disabled){color:var(--dsw-alias-label-primary)}',
      '.p2p-textbtn:disabled{opacity:.4;cursor:default}',
      '.p2p-legend summary,.p2p-more summary,.p2p-reserved summary{cursor:pointer;font-size:12px;color:var(--dsw-alias-label-secondary,inherit)}',
      '.p2p-legend ul{margin:6px 0 0;padding-left:18px;font-size:12px;opacity:.85}',
      '.p2p-tabs{display:flex;flex-wrap:wrap;gap:4px}',
      '.p2p-tab{padding:3px 10px;font-size:12px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;background:transparent;color:var(--dsw-alias-label-secondary,inherit);cursor:pointer}',
      '.p2p-tab[aria-selected="true"]{border-color:var(--dsw-alias-label-primary);color:var(--dsw-alias-label-primary)}',
      '.p2p-toolbar{display:flex;gap:8px;align-items:center}',
      '.p2p-search{flex:0 1 260px;padding:4px 8px;font-size:12px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2,transparent);color:var(--dsw-alias-label-primary)}',
      '.p2p-select{padding:4px 8px;font-size:12px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-2,transparent);color:var(--dsw-alias-label-primary)}',
      '.p2p-table-region{overflow-x:auto}',
      '.p2p-table{width:100%;border-collapse:collapse;font-size:12px}',
      '.p2p-table th,.p2p-table td{padding:5px 8px;text-align:left;border-bottom:1px solid var(--dsw-alias-border-l1);vertical-align:top}',
      '.p2p-table th{font-weight:600;opacity:.75;white-space:nowrap}',
      '.p2p-mono{font-family:var(--dsw-alias-font-mono,monospace)}',
      '.p2p-samples{margin:0;padding-left:16px}',
      '.p2p-samples li{max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.p2p-more ol{margin:4px 0 0;padding-left:18px}',
      '.p2p-more small{opacity:.6;margin-left:4px}',
      '.p2p-evidence{opacity:.85}',
      '.p2p-badge{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11px}',
      '.p2p-badge-mapped{background:var(--dsw-alias-bg-positive,transparent);color:var(--dsw-alias-label-positive,inherit)}',
      '.p2p-badge-unmatched{background:var(--dsw-alias-bg-warning,transparent);color:var(--dsw-alias-label-warning,inherit)}',
      '.p2p-hint{font-size:12px;opacity:.6}',
      '.p2p-pagination{display:flex;justify-content:space-between;font-size:12px;opacity:.8}',
      // #6：草稿状态行 / 置顶灰区 / 行内编辑
      '.p2p-draft-bar{display:flex;align-items:baseline;gap:10px;font-size:12px;color:var(--dsw-alias-label-secondary,inherit)}',
      '.p2p-draft-bar strong{color:var(--dsw-alias-label-primary);font-weight:600}',
      '.p2p-draft-chip{display:inline-block;padding:0 6px;border-radius:6px;font-size:11px;background:var(--dsw-alias-bg-accent,rgba(127,127,127,.15));color:var(--dsw-alias-label-primary,inherit)}',
      '.p2p-reserved{border:1px dashed var(--dsw-alias-border-l1);border-radius:8px;padding:6px 10px}',
      '.p2p-reserved summary{list-style:none}',
      '.p2p-reserved-grid{display:flex;flex-wrap:wrap;gap:4px 18px;margin-top:6px;font-size:12px;opacity:.75}',
      '.p2p-reserved-grid span{white-space:nowrap}',
      '.p2p-reserved-grid .p2p-reserved-name{font-weight:600}',
      '.p2p-reserved-why{font-size:11px;opacity:.6;margin-top:4px}',
      '.p2p-editbox{display:flex;flex-direction:column;gap:2px;min-width:180px}',
      '.p2p-editinput{padding:3px 6px;font-size:12px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-bg-layer-2,transparent);color:var(--dsw-alias-label-primary)}',
      '.p2p-editopts{max-height:180px;overflow-y:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-bg-layer-2,transparent)}',
      '.p2p-editopt{display:block;width:100%;padding:3px 8px;font-size:12px;border:none;background:transparent;color:var(--dsw-alias-label-primary);cursor:pointer;text-align:left}',
      '.p2p-editopt:hover{background:var(--dsw-alias-bg-layer-3,transparent)}',
      '.p2p-cellbtn{padding:1px 6px;font-size:11px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary,inherit);cursor:pointer}',
      '.p2p-cellbtn:hover:not(:disabled){color:var(--dsw-alias-label-primary)}',
      '.p2p-cellbtn:disabled{opacity:.35;cursor:default}',
      '.p2p-row-dirty{background:var(--dsw-alias-bg-accent,rgba(127,127,127,.08))}',
      '.p2p-warn{font-size:11px;color:var(--dsw-alias-label-warning,inherit)}',
      // #7：应用按钮态 / 成功卡片 / 拒绝标红
      '.p2p-apply-ok{border:1px solid var(--dsw-alias-border-positive,var(--dsw-alias-border-l1));border-radius:8px;padding:6px 10px;font-size:12px;display:flex;flex-direction:column;gap:3px}',
      '.p2p-apply-ok strong{color:var(--dsw-alias-label-positive,inherit)}',
      '.p2p-apply-reject{border:1px solid var(--dsw-alias-border-danger,var(--dsw-alias-border-l1));border-radius:8px;padding:6px 10px;font-size:12px;display:flex;flex-direction:column;gap:3px}',
      '.p2p-apply-reject strong{color:var(--dsw-alias-label-danger,inherit)}',
      '.p2p-path{font-family:var(--dsw-alias-font-mono,monospace);word-break:break-all}',
      '.p2p-row-rejected{background:var(--dsw-alias-bg-negative,rgba(255,80,80,.08))}',
      // #8：下拉占用徽标 / 全局面板层替换确认卡
      '.p2p-occ{margin-left:auto;padding:0 6px;border-radius:999px;font-size:11px;background:var(--dsw-alias-bg-negative,rgba(255,80,80,.12));color:var(--dsw-alias-label-danger,inherit);white-space:nowrap}',
      '.p2p-editopt{display:flex;align-items:center;gap:6px}',
      '.p2p-replace-card{pointer-events:auto;max-width:360px;margin:12px auto 0;border:1px solid var(--dsw-alias-border-danger,var(--dsw-alias-border-l1));border-radius:12px;padding:12px 14px;font-size:12.5px;background:var(--dsw-alias-bg-layer-1,#fff);color:var(--dsw-alias-label-primary);box-shadow:0 8px 30px rgba(0,0,0,.15);display:flex;flex-direction:column;gap:6px}',
      '.p2p-replace-card strong{color:var(--dsw-alias-label-danger,inherit)}',
      '.p2p-replace-victim{display:flex;justify-content:space-between;gap:10px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:4px 9px;background:var(--dsw-alias-bg-layer-2,transparent)}',
      '.p2p-replace-hint{font-size:11px;opacity:.65}',
      '.p2p-replace-actions{display:flex;justify-content:flex-end;gap:10px}',
      '.p2p-replace-confirm{padding:3px 12px;font-size:12px;border:1px solid var(--dsw-alias-border-danger,var(--dsw-alias-border-l1));border-radius:8px;background:var(--dsw-alias-bg-negative,transparent);color:var(--dsw-alias-label-danger,inherit);cursor:pointer}',
      // #9：环境状态 chip / 降级命令清单
      '.p2p-envchip{display:inline-flex;align-items:center;gap:5px;margin-left:auto;padding:1px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;font-size:11px;background:var(--dsw-alias-bg-layer-2,transparent);color:var(--dsw-alias-label-secondary,inherit);white-space:nowrap;cursor:help}',
      '.p2p-envchip::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-label-positive,inherit)}',
      '.p2p-envchip-warn{border-color:var(--dsw-alias-border-warning,var(--dsw-alias-border-l1));color:var(--dsw-alias-label-warning,inherit)}',
      '.p2p-envchip-warn::before{background:var(--dsw-alias-label-warning,inherit)}',
      '.p2p-envchip-bad{border-color:var(--dsw-alias-border-danger,var(--dsw-alias-border-l1));color:var(--dsw-alias-label-danger,inherit)}',
      '.p2p-envchip-bad::before{background:var(--dsw-alias-label-danger,inherit)}',
      '.p2p-fallback{border:1px dashed var(--dsw-alias-border-l1);border-radius:8px;padding:6px 10px;background:var(--dsw-alias-bg-layer-2,transparent);display:flex;flex-direction:column;gap:4px}',
      '.p2p-fallback-head{font-size:11.5px;color:var(--dsw-alias-label-secondary,inherit)}',
      '.p2p-fallback-cmds{display:flex;flex-direction:column;gap:3px}',
      '.p2p-fallback-actions{display:flex;justify-content:flex-end}',
      // #10：事件标注页签 / 事件标注确认表 / 22 分类分组下拉 / 覆盖警告
      '.p2p-viewtabs{display:flex;gap:4px;margin-bottom:2px}',
      '.p2p-viewtab{padding:3px 14px;font-size:12px;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;background:transparent;color:var(--dsw-alias-label-secondary,inherit);cursor:pointer}',
      '.p2p-viewtab[aria-selected="true"]{border-color:var(--dsw-alias-label-primary);color:var(--dsw-alias-label-primary);font-weight:600}',
      '.p2p-eventwarn{border:1px dashed var(--dsw-alias-border-warning,var(--dsw-alias-border-l1));border-radius:8px;padding:6px 10px;font-size:12px;color:var(--dsw-alias-label-warning,inherit)}',
      '.p2p-badge-pending{background:var(--dsw-alias-bg-warning,transparent);color:var(--dsw-alias-label-warning,inherit)}',
      '.p2p-event-invalid{color:var(--dsw-alias-label-danger,inherit)}',
      '.p2p-event-level-hint{font-size:11px;opacity:.6}',
      '.p2p-event-group{font-size:11px;color:var(--dsw-alias-label-secondary,inherit);padding:4px 10px 2px;background:var(--dsw-alias-bg-layer-3,transparent);position:sticky;top:0}',
      '.p2p-eventopt{display:flex;width:100%;padding:3px 10px;font-size:12px;border:none;background:transparent;cursor:pointer;text-align:left;gap:8px;color:var(--dsw-alias-label-primary)}',
      '.p2p-eventopt:hover{background:var(--dsw-alias-bg-layer-3,transparent)}',
      '.p2p-eventopt .lv{margin-left:auto;font-size:11px;color:var(--dsw-alias-label-secondary,inherit)}',
      '.p2p-annoval{font-weight:600}',
      '.p2p-goto-event{margin-left:8px}',
    ].join('')

    function injectStyle() {
      if (typeof document === 'undefined' || document === null) return
      if (document.querySelector('style[data-plugin-css="' + CSS_ID + '"]') !== null) return
      var tag = document.createElement('style')
      tag.dataset.plugin = PLUGIN_ID
      tag.dataset.pluginCss = CSS_ID
      tag.textContent = CSS
      document.head.appendChild(tag)
    }

    var STATE_LABEL = { running: '进行中', ok: '完成', error: '失败', stopped: '已中断' }

    // ------------------------------------------------------------------
    // 监听 store 工厂：本文件的八份同形 store（table/editing/draft/apply/replace/
    // env/eventEditing/sessionModels）收敛于此——状态 + 订阅 + 通知一套原语，
    // 各店只留差异面（set 的形状与业务函数）。快照引用稳定：set 之前 get 返
    // 回同一对象，useSyncExternalStore 的 Object.is 语义不被打破。
    function makeStore(initial) {
      var state = initial
      var listeners = []
      function notify() {
        for (var i = 0; i < listeners.length; i++) listeners[i]()
      }
      return {
        get: function () { return state },
        /** 整体替换状态并通知（调用方构造完整快照；局部合并用 setMerge）。 */
        set: function (next) { state = next; notify() },
        /** 局部合并（浅拷贝 + patch）并通知——编辑态这类多字段 store 用。 */
        setMerge: function (patch) { state = Object.assign({}, state, patch); notify() },
        subscribe: function (listener) {
          listeners.push(listener)
          return function () {
            var index = listeners.indexOf(listener)
            if (index !== -1) listeners.splice(index, 1)
          }
        },
      }
    }

    // ------------------------------------------------------------------
    // 表模型展示状态：卡片点「展开」→ 模态（shell.overlay，#12）读取。
    // 只活在 client bundle 的内存里；历史会话回放时 meta 自带完整模型（只读快
    // 照），随时可以再展开，不依赖任何 host 服务。
    var tableStore = makeStore({ model: null })

    function openTable(model) {
      tableStore.set({ model: model })
      // 换模型（另一份产物的表/回放快照）不残留上一份的编辑态——编辑态
      // 属于行身份（子规则|字段），跨模型无意义。事件编辑态、应用结果、
      // 挂起的替换确认同样属于当时的模型/基准，跨模型一并清。
      editingStore.set({ editing: null, editQuery: '' })
      eventEditingStore.set({ eventEditing: null, eventQuery: '' })
      applyStore.set(APPLY_IDLE)
      replaceStore.set(REPLACE_IDLE)
      // #6：打开面板即向 host 半要草稿（服务不在/失败 → available=false 降级只读）
      refreshDraft(model)
    }

    function closeTable() {
      tableStore.set({ model: null })
    }

    function subscribeTable(listener) {
      return tableStore.subscribe(listener)
    }

    function getTableSnapshot() {
      return tableStore.get().model
    }

    // ------------------------------------------------------------------
    // #6 行内编辑态（哪行打开、检索词）：模块级 store——openTable 换模型时
    // 由 openTable 重置（编辑态属于行身份，跨模型无意义）。
    var editingStore = makeStore({ editing: null, editQuery: '' })

    function subscribeEditing(listener) {
      return editingStore.subscribe(listener)
    }

    function getEditingSnapshot() {
      return editingStore.get()
    }

    function setEditing(patch) {
      editingStore.setMerge(patch)
    }

    // ------------------------------------------------------------------
    // #6 草稿状态（client 半）：版本号 + 操作集 + 可用性。
    // available=false = host 通道不在（未挂上/调用失败）→ 面板只读降级。
    var NO_DRAFT = { available: false, version: 0, ops: [], error: '' }
    var draftStore = makeStore(NO_DRAFT)

    function subscribeDraft(listener) {
      return draftStore.subscribe(listener)
    }

    function getDraftSnapshot() {
      return draftStore.get()
    }

    /**
     * client → host 的 RPC 桥（deck 同款接线）：conn.rpc.call('/api','p2p',
     * {method, payload})。返回 Promise<result>；connection 不在时回 null
     * （调用方降级，绝不炸视图）。
     */
    var rpcCtx = null
    function rpcCall(method, payload) {
      // 服务取用走 serviceOf 回退链（部分宿主形态没有 ctx.get——回退直接属性）。
      var conn = serviceOf(rpcCtx, 'connection')
      if (conn === undefined || conn === null || conn.rpc === undefined || typeof conn.rpc.call !== 'function') {
        return Promise.resolve(null)
      }
      try {
        return conn.rpc.call(RPC_CARRIER, RPC_CHANNEL, { method: method, payload: payload })
      } catch (error) {
        return Promise.resolve(null)
      }
    }

    function adoptDraftReply(reply) {
      if (reply !== null && typeof reply === 'object' && reply.ok) {
        var value = reply.value
        draftStore.set({
          available: true,
          version: value && typeof value.version === 'number' ? value.version : 0,
          ops: Array.isArray(value && value.ops) ? value.ops : [],
          error: '',
        })
      } else {
        var message = reply !== null && typeof reply === 'object' && reply.error && reply.error.message
          ? String(reply.error.message)
          : ''
        draftStore.set({ available: false, version: 0, ops: [], error: message })
      }
    }

    /**
     * 迟到回包守卫：回包所属的基准已不是当前打开的表 → 丢弃，不采纳。
     * 脚本执行以秒计，期间用户可能已切换表格（openTable）——旧基准的
     * draft.get/edit 回包若照常采纳会覆盖新表的草稿状态（竞态）。
     */
    function isCurrentBasis(basis) {
      var model = tableStore.get().model
      return model !== null && model !== undefined && model.basis !== undefined
        && basis !== null && basis !== undefined
        && String(model.basis.mapped) === String(basis.mapped)
    }

    // ------------------------------------------------------------------
    // #13 会话级表记忆：sessionId → 本会话最近一张确认表的模型。右栏页签与
    // 输入区胶囊都从这一份读；只活 client bundle 内存。写入只发生在「实时
    // 跃迁」（组件先见过运行态、结果才到达）或用户主动点入口时——回放历史
    // 不写入，直达不靠回放触发（故事 23）。
    var sessionModelsStore = makeStore({})

    function rememberSessionModel(sessionId, model) {
      if (typeof sessionId !== 'string' || sessionId === '' || !isModel(model)) return
      var next = Object.assign({}, sessionModelsStore.get())
      next[sessionId] = model
      sessionModelsStore.set(next)
    }

    function getSessionModel(sessionId) {
      return sessionModelsStore.get()[sessionId] || null
    }

    function subscribeSessionModels(listener) {
      return sessionModelsStore.subscribe(listener)
    }

    function getSessionModelsSnapshot() {
      return sessionModelsStore.get()
    }

    /**
     * 测试支持：把模块级 store 全部归零。client bundle 是文件级单例，模块级
     * store 会跨 bench 存活——e2e 每个测试台起点调用一次，保证各 bench 密封
     * （不留上一场的表模型/草稿/挂起确认/会话记忆/环境状态）。真实宿主不消费。
     */
    function resetForTest() {
      tableStore.set({ model: null })
      editingStore.set({ editing: null, editQuery: '' })
      eventEditingStore.set({ eventEditing: null, eventQuery: '' })
      draftStore.set(NO_DRAFT)
      applyStore.set(APPLY_IDLE)
      replaceStore.set(REPLACE_IDLE)
      sessionModelsStore.set({})
      envStore.set(ENV_UNKNOWN)
    }

    // ------------------------------------------------------------------
    // #13 排障观测点（F12 控制台输入 __P2P_TAB__ 看注册走到哪一步——诊断用，
    // 不是产品功能；serviceOf 的守卫异常也记在这里）。先于 serviceOf 定义。
    var TAB_DEBUG = (typeof window !== 'undefined' && window !== null)
      ? (window.__P2P_TAB__ = window.__P2P_TAB__ || { attempts: 0, registered: false, via: '', hasInject: 'unknown', lastReveal: '', rootHit: false, bsAttempts: 0, bsRegistered: false, bsVia: '' })
      : null

    /**
     * 服务取用安全链（真机三轮磨出来的形态谱）：
     * ① ctx.get——cordis 合法读通道（无需 inject 声明，deck 真机先例）；
     * ② ctx.root.get——root isolate 域直读（reflect 的 provide 登记在
     *    ctx.root[symbols.isolate]；我们的插件 fiber 可能被宿主放在不含
     *    右栏服务的隔离域里，本地 get 拿不到而 root 域能——attempts 11 次
     *    全空的真机日志实证）；
     * ③ 属性访问——只有声明过 inject 的 scope 才合法，未声明被 cordis
     *    代理守卫拦截抛错（"cannot get property ... without inject"）；
     *    全部 try/catch 按服务不在降级，绝不炸插件。
     * @param ctx - Cordis 上下文（inject 的 scope 或插件 ctx）
     * @param name - 服务名
     * @returns 服务或 undefined
     */
    function serviceOf(ctx, name) {
      if (ctx === undefined || ctx === null) return undefined
      if (typeof ctx.get === 'function') {
        try {
          var viaGet = ctx.get(name)
          if (viaGet !== undefined && viaGet !== null) return viaGet
        } catch (error) {
          if (TAB_DEBUG) TAB_DEBUG.getError = String(error)
        }
      }
      var root = undefined
      try { root = ctx.root } catch (e) { root = undefined }
      if (root !== undefined && root !== null && root !== ctx && typeof root.get === 'function') {
        try {
          var viaRoot = root.get(name)
          if (viaRoot !== undefined && viaRoot !== null) {
            if (TAB_DEBUG) TAB_DEBUG.rootHit = true
            return viaRoot
          }
        } catch (error) {
          if (TAB_DEBUG) TAB_DEBUG.rootError = String(error)
        }
      }
      try {
        return ctx[name]
      } catch (error) {
        if (TAB_DEBUG) TAB_DEBUG.propError = String(error)
        return undefined
      }
    }

    /**
     * #13 拉起原生右栏页签：优先 openTabIn（带会话定址，0.1.2 宿主线），
     * 回退 openTab（双线共有）；服务缺位/方法缺失/调用抛错一律返回 false，
     * 由调用方决定降级（如直接开宽表模态）。能力探测不判版本——多版本兼容
     * 的唯一姿势（定案见票 #13 评论）。
     * @param sessionId - 会话 id（缺省时仍尝试无会话定址的 openTab）
     * @returns {boolean} 是否成功拉起
     */
    function revealSidebarTab(sessionId) {
      // ① better-sidebar（0.1.2 线真机的实际右栏）：openTab 按 single 去重
      //    聚焦，scope 定址到会话。type-only open 不自动展开面板（better-sidebar
      //    源码语义）——面板收起时 tab 仍创建/聚焦进该会话状态、badge 亮计数，
      //    用户开面板即见。tab 类型未注册时 openTab 会造出空 tab——先查注册表。
      var bs = serviceOf(rpcCtx, 'betterSidebar')
      if (bs !== undefined && bs !== null) {
        var bsOpenTab = undefined
        try { bsOpenTab = bs.openTab } catch (e) { bsOpenTab = undefined }
        if (typeof bsOpenTab === 'function') {
          var typeRegistered = true
          try {
            if (typeof bs.getTab === 'function') typeRegistered = bs.getTab(TAB_ID) !== undefined
          } catch (e) { /* getTab 不在按已注册处理 */ }
          if (typeRegistered) {
            try {
              bsOpenTab.call(bs,
                { type: TAB_ID },
                typeof sessionId === 'string' && sessionId !== '' ? { sessionId: sessionId } : undefined)
              if (TAB_DEBUG) TAB_DEBUG.lastReveal = 'betterSidebar'
              return true
            } catch (error) {
              if (TAB_DEBUG) TAB_DEBUG.lastReveal = 'bs-error: ' + error
            }
          }
        }
      }
      // ② 原生 sidebarRight（0.2.x 线宿主）：openTabIn 优先（带会话定址），
      //    回退 openTab；服务缺位/方法缺失/调用抛错一律返回 false，由调用方
      //    决定降级（如直接开宽表模态）。能力探测不判版本。
      var api = serviceOf(rpcCtx, 'sidebarRight')
      if (api === undefined || api === null) {
        if (TAB_DEBUG) TAB_DEBUG.lastReveal = 'no-service'
        return false
      }
      // 方法探测也走安全链（服务可能是代理对象——直接读不存在的属性
      // 同样会触发 cordis 守卫，整段包住按「不可用」降级）。
      var openTabIn = undefined
      var openTab = undefined
      try { openTabIn = api.openTabIn } catch (e) { openTabIn = undefined }
      try { openTab = api.openTab } catch (e) { openTab = undefined }
      try {
        if (typeof sessionId === 'string' && sessionId !== '' && typeof openTabIn === 'function') {
          api.openTabIn(sessionId, TAB_KIND, { revealIfOpened: true })
          if (TAB_DEBUG) TAB_DEBUG.lastReveal = 'openTabIn'
          return true
        }
        if (typeof openTab === 'function') {
          api.openTab(TAB_KIND, { revealIfOpened: true })
          if (TAB_DEBUG) TAB_DEBUG.lastReveal = 'openTab'
          return true
        }
      } catch (error) {
        if (TAB_DEBUG) TAB_DEBUG.lastReveal = 'error: ' + error
        return false
      }
      if (TAB_DEBUG) TAB_DEBUG.lastReveal = 'no-open-method'
      return false
    }

    // ------------------------------------------------------------------
    // #13 右栏页签注册体：三条路到服务（ctx.inject / 立即试 / 轮询兜底），
    // 一条注册体，once 守卫防双注册（三条路可能竞速）。TAB_DEBUG 见上方定义。
    var sidebarTabRegistered = false

    /**
     * 注册体（inject 回调与轮询兜底共用）：服务取用走 serviceOf 回退链
     * （真机 0.1.2-rc.1 的 client ctx 没有 get——属性形态，rpcCall 同款坑）；
     * 类型注册成功才挂内容体槽（deck 同款顺序守卫）；注销器接 owner 的
     * effect 生命周期（卸载/HMR 不残留悬空页签）。
     * @param target - 首选上下文（inject 的 scope 或插件 ctx）
     * @param fallbackCtx - 兜底上下文（插件 ctx）
     * @param via - 诊断标记：哪条路触发的（inject/direct/poll）
     * @returns {boolean} 是否注册成功（含 once 守卫短路）
     */
    function registerSidebarTabOnce(target, fallbackCtx, via) {
      if (sidebarTabRegistered) return true
      var tabs = serviceOf(target, 'sidebarRightTabs') || serviceOf(fallbackCtx, 'sidebarRightTabs')
      if (TAB_DEBUG) {
        TAB_DEBUG.attempts += 1
        if (via !== undefined) TAB_DEBUG.via = via
      }
      if (!(tabs && typeof tabs.register === 'function')) return false
      var icon = function () { return React.createElement('span', { 'aria-hidden': 'true' }, '\uD83D\uDCCB') }
      var entry = {
        id: TAB_ID,
        kind: TAB_KIND,
        title: function () { return '标准字段映射表' },
        icon: icon,
        priority: 'builtin',
        // 右栏「+」引导页里的入口：用户关掉页签后能自己加回来。
        guide: [{ order: 70, title: function () { return '标准字段映射表' }, icon: icon }],
      }
      var dispose = null
      try {
        dispose = tabs.register(entry)
      } catch (error) {
        if (TAB_DEBUG) TAB_DEBUG.error = String(error)
        return false
      }
      sidebarTabRegistered = true
      if (TAB_DEBUG) TAB_DEBUG.registered = true
      var owner = target || fallbackCtx
      if (typeof owner.effect === 'function') {
        owner.effect(function () {
          return function () {
            sidebarTabRegistered = false
            if (TAB_DEBUG) TAB_DEBUG.registered = false
            if (typeof dispose === 'function') dispose()
          }
        })
      }
      var slots = owner.slots || (fallbackCtx !== undefined && fallbackCtx !== null ? fallbackCtx.slots : undefined)
      if (!(slots && typeof slots.inject === 'function' && typeof slots.register === 'function')) {
        if (TAB_DEBUG) TAB_DEBUG.slots = 'missing'
        return true
      }
      slots.inject('sidebar.right.pane.tab', function () {
        return slots.register(
          { name: 'sidebar.right.pane.tab', key: TAB_ID, inject: function (sessionId) { return { sessionId: sessionId } } },
          MappingSidebarTab,
        )
      })
      return true
    }

    // ------------------------------------------------------------------
    // #13 better-sidebar 注册体（0.1.2 线真机的实际右栏）：dsh-better-sidebar
    // 以 ctx.provide('betterSidebar', service) 开放 registerTab/openTab/badge
    // （28+ 生态插件同款契约，TabDescriptor 见其 src/client/service.ts）。
    // 原生 sidebarRightTabs 是 0.2.x 线宿主才有的服务（真机 0.1.2-alpha.2
    // checkout 全量 grep 零命中、packages/client/ui-sidebar-right 为空目录、
    // root isolate 无登记——三证闭环；deck/univer 的原生注册路径在本机
    // 同样是死的）。两路并存，能力探测谁在谁活。
    var betterTabRegistered = false

    /**
     * better-sidebar 注册体（inject 回调与轮询兜底共用）：registerTab 的
     * 注销器接 owner 的 effect 生命周期；component 复用 MappingSidebarTab
     * （scope.sessionId → 会话级表记忆键控）；badge 亮待处理计数
     * （未匹配 + 事件待确认，v0.12+ 特性，本机 0.18 支持）。
     * @returns {boolean} 是否注册成功（含 once 守卫短路）
     */
    function registerBetterSidebarTabOnce(target, fallbackCtx, via) {
      if (betterTabRegistered) return true
      var service = serviceOf(target, 'betterSidebar') || serviceOf(fallbackCtx, 'betterSidebar')
      if (TAB_DEBUG) {
        TAB_DEBUG.bsAttempts = (TAB_DEBUG.bsAttempts || 0) + 1
        if (via !== undefined) TAB_DEBUG.bsVia = via
      }
      if (!(service && typeof service.registerTab === 'function')) return false
      var dispose = null
      try {
        dispose = service.registerTab({
          id: TAB_ID,
          title: '标准字段映射表',
          icon: function () { return React.createElement('span', { 'aria-hidden': 'true' }, '\uD83D\uDCCB') },
          // 「+」菜单里的排序（升序，缺省 100）；不 hidden——用户可从
          // better-sidebar 的 + 菜单手动打开（原生 guide 条目的等价物）
          order: 70,
          // 单实例：openTab 聚焦已开的同类型 tab，不重复开
          single: true,
          // tab 条徽标：待处理计数（未匹配 + 事件待确认），无表或零隐藏
          badge: function (_bsCtx, scope) {
            var sid = scope === null || scope === undefined ? undefined : scope.sessionId
            var model = typeof sid === 'string' ? getSessionModel(sid) : null
            if (!isModel(model)) return null
            var summary = model.summary === null || typeof model.summary !== 'object' ? {} : model.summary
            var count = (typeof summary.unmatched === 'number' ? summary.unmatched : 0)
              + (typeof summary.eventsPending === 'number' ? summary.eventsPending : 0)
            return count > 0 ? count : null
          },
          component: function (props) {
            var scope = props === null || props === undefined ? undefined : props.scope
            return React.createElement(MappingSidebarTab, {
              sessionId: scope === null || scope === undefined ? undefined : scope.sessionId,
            })
          },
        })
      } catch (error) {
        if (TAB_DEBUG) TAB_DEBUG.bsError = String(error)
        return false
      }
      betterTabRegistered = true
      if (TAB_DEBUG) TAB_DEBUG.bsRegistered = true
      var owner = target || fallbackCtx
      if (typeof owner.effect === 'function') {
        owner.effect(function () {
          return function () {
            betterTabRegistered = false
            if (TAB_DEBUG) TAB_DEBUG.bsRegistered = false
            if (typeof dispose === 'function') dispose()
          }
        })
      }
      return true
    }

    /** 打开面板/丢弃后的草稿读取。 */
    function refreshDraft(model) {
      if (model === null || model.basis === undefined) {
        // 旧模型（#5 时代的回放快照）没有 basis——只读形态，不发 RPC。
        draftStore.set(NO_DRAFT)
        return
      }
      refreshDraftByBasis(model.basis)
    }

    /** 按基准回读草稿（#7 应用成功后 host 已丢弃草稿，回读刷新到 v0）。 */
    function refreshDraftByBasis(basis) {
      rpcCall('draft.get', basis).then(function (reply) {
        if (!isCurrentBasis(basis)) return
        adoptDraftReply(reply)
      }, function () {
        if (!isCurrentBasis(basis)) return
        draftStore.set({ available: false, version: 0, ops: [], error: '通道调用失败' })
      })
    }

    /** 行级编辑入口：一次 set / clear 上抛，回填版本（迟到守卫同上）。 */
    function editDraftOp(basis, op) {
      return rpcCall('draft.edit', { basis: basis, op: op }).then(function (reply) {
        if (!isCurrentBasis(basis)) return
        adoptDraftReply(reply)
      }, function () {
        if (!isCurrentBasis(basis)) return
        draftStore.set({ available: false, version: 0, ops: [], error: '通道调用失败' })
      })
    }

    /** 丢弃整份草稿（成功后 adoptDraftReply 注水 v0 空草稿，面板保持打开）。 */
    function discardDraft(basis) {
      return rpcCall('draft.discard', basis).then(function (reply) {
        if (!isCurrentBasis(basis)) return
        adoptDraftReply(reply)
      }, function () {
        if (!isCurrentBasis(basis)) return
        draftStore.set({ available: false, version: 0, ops: [], error: '通道调用失败' })
      })
    }

    // ------------------------------------------------------------------
    // #7 应用状态（client 半）：idle → applying → success | rejected | error。
    // 成功 = 新正式产物路径（host 已丢弃草稿，回读刷新）；拒绝 = host 的
    // 行级标红与去处文案原样呈现（草稿保留）；error = 通道故障。
    var APPLY_IDLE = { status: 'idle' }
    var applyStore = makeStore(APPLY_IDLE)

    function subscribeApply(listener) {
      return applyStore.subscribe(listener)
    }

    function getApplySnapshot() {
      return applyStore.get()
    }

    /** 关闭成功卡片 / 清除标红（草稿不动，用户改一处再试）。 */
    function resetApply() {
      applyStore.set(APPLY_IDLE)
    }

    function adoptApplyReply(basis, reply) {
      if (reply !== null && typeof reply === 'object' && reply.ok) {
        var value = reply.value
        if (value !== null && typeof value === 'object' && value.ok) {
          applyStore.set({ status: 'success', output: value.output, export: value.export, events: Array.isArray(value.events) ? value.events : undefined })
          // host 成功后已丢弃草稿——回读刷新（v0 空）
          refreshDraftByBasis(basis)
        } else {
          // 拒绝是业务结果：行级标红与去处文案原样进状态（草稿在 host 侧保留）；
          // #9 降级载荷的 commands 一并透传——executor-unavailable 时横幅渲染
          // 命令清单供复制（changeset 留在 host 回包里，client 不存不渲染）。
          applyStore.set({
            status: 'rejected',
            code: value && value.code,
            message: value && value.message,
            rows: value && Array.isArray(value.rows) ? value.rows : [],
            guidance: value && value.guidance,
            commands: value && Array.isArray(value.commands) ? value.commands : undefined,
          })
        }
      } else {
        var message = reply !== null && typeof reply === 'object' && reply.error && reply.error.message
          ? String(reply.error.message)
          : ''
        applyStore.set({ status: 'error', message: message })
      }
    }

    /** 应用入口：draft.apply 端点；applying 期间防重复提交。 */
    function applyDraft(basis) {
      if (applyStore.get().status === 'applying') return Promise.resolve()
      applyStore.set({ status: 'applying' })
      return rpcCall('draft.apply', basis).then(function (reply) {
        adoptApplyReply(basis, reply)
      }, function () {
        applyStore.set({ status: 'error', message: '通道调用失败' })
      })
    }

    // ------------------------------------------------------------------
    // #9 环境状态（client 半）：host 三级探测的结论（经 env.status 端点）。
    // unknown = 未探测/通道不在（headless、老宿主）——面板不亮 chip，
    // 不把「拿不到结论」当故障吓人。探测结论属于 host 进程，不随模型换。
    var ENV_UNKNOWN = { status: 'unknown' }
    var envStore = makeStore(ENV_UNKNOWN)

    function subscribeEnv(listener) {
      return envStore.subscribe(listener)
    }

    function getEnvSnapshot() {
      return envStore.get()
    }

    function adoptEnvReply(reply) {
      if (reply !== null && typeof reply === 'object' && reply.ok
        && reply.value !== null && typeof reply.value === 'object' && typeof reply.value.status === 'string') {
        envStore.set(reply.value)
      } else {
        envStore.set(ENV_UNKNOWN)
      }
    }

    /** 拉取探测结论（dock 挂载时调一次；host 侧有进程缓存，成本是一次 RPC）。 */
    function refreshEnv() {
      rpcCall('env.status', {}).then(adoptEnvReply, function () {
        // 通道调用失败（reject）与回包不可采纳同构：unknown，不炸视图
        envStore.set(ENV_UNKNOWN)
      })
    }

    /**
     * #9 环境状态 chip：探测结论的常驻呈现（挂在草稿栏右端）。
     * - ok：亮明解释器版本与 openpyxl 在位（wheelInstalled 时注明随包装上）；
     * - missing-dependency：黄点，写明「应用不受影响」（#9 探针实证），
     *   title 带离线安装指引（hover 可见）；
     * - missing-interpreter：红点，写明「应用将降级」，title 带安装指引；
     * - 其余（unknown/未探测）：不渲染。
     */
    function EnvChip(env) {
      if (env === null || env === undefined || typeof env !== 'object') return null
      if (env.status === 'ok') {
        return React.createElement('span', { className: 'p2p-envchip' },
          'Python ' + (env.version || '?') + ' · openpyxl 在位' + (env.wheelInstalled ? '（已随包离线装上）' : ''))
      }
      if (env.status === 'missing-dependency') {
        return React.createElement('span', { className: 'p2p-envchip p2p-envchip-warn', title: env.guidance || '' },
          'openpyxl 缺失 · 应用不受影响')
      }
      if (env.status === 'missing-interpreter') {
        return React.createElement('span', { className: 'p2p-envchip p2p-envchip-bad', title: env.guidance || '' },
          'Python 缺失 · 应用将降级')
      }
      return null
    }

    /** 复制文本到剪贴板（navigator 不在/被拒时不炸视图，静默放弃）。 */
    function copyText(text) {
      try {
        if (typeof navigator !== 'undefined' && navigator !== null
          && navigator.clipboard !== undefined && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard.writeText(text)
        }
      } catch (error) {
        // 复制失败不炸视图
      }
    }

    // ------------------------------------------------------------------
    // #8 替换确认状态（client 半）：idle | pending（占用者待用户裁决）。
    // pending 时确认卡挂全局面板层（shell.overlay），草稿零写入——
    // 确认才落 clear(占用者)+set(新目标) 两条操作，取消什么都不动。
    var REPLACE_IDLE = { status: 'idle' }
    var replaceStore = makeStore(REPLACE_IDLE)

    function subscribeReplace(listener) {
      return replaceStore.subscribe(listener)
    }

    function getReplaceSnapshot() {
      return replaceStore.get()
    }

    /**
     * 选目标入口（#8，行内编辑点选的裁决门）：目标被占用 → 挂起确认
     * （占用镜像预判，真裁决仍在技能）；无冲突 → 直接进草稿。
     * 挂起期间新的选目标会顶替上一个 pending——最新意图优先，且挂起态
     * 始终零写入（被顶替的裁决从未落过草稿，无数据可丢）。
     * @returns {'confirm'|'direct'}
     */
    function pickStandard(basis, model, ops, row, option) {
      var standard = String(option.system)
      var victim = conflictOf(model, ops, row.subrule, row.field, standard)
      if (victim !== null) {
        replaceStore.set({
          status: 'pending',
          basis: basis,
          row: { subrule: row.subrule, field: row.field },
          option: { system: standard, fieldName: option.fieldName },
          victim: victim,
        })
        return 'confirm'
      }
      editDraftOp(basis, { subrule: row.subrule, field: row.field, action: 'set', standard: standard, alias: option.fieldName })
      return 'direct'
    }

    /**
     * 确认替换：清占用者 + 设新目标两连 draft.edit（先清后设——两步在
     * 应用时由 host 两段式编排落地，用户只点这一次）。
     * 失败守卫：clear 步落空（通道不在/信封错误 → 草稿 available=false）
     * 时**不发 set**，确认卡回挂起态——宁可少落一步，也不落成「无 clear
     * 的 set」（占用守卫必拒、标红难懂）；通道恢复后重按确认即重试。
     */
    function confirmReplace() {
      if (replaceStore.get().status !== 'pending') return Promise.resolve()
      var pending = replaceStore.get()
      replaceStore.set(REPLACE_IDLE)
      var basis = pending.basis
      return editDraftOp(basis, {
        subrule: pending.victim.subrule,
        field: pending.victim.field,
        action: 'clear',
      }).then(function () {
        if (getDraftSnapshot().available !== true) {
          replaceStore.set(pending)
          return null
        }
        return editDraftOp(basis, {
          subrule: pending.row.subrule,
          field: pending.row.field,
          action: 'set',
          standard: pending.option.system,
          alias: pending.option.fieldName,
        })
      })
    }

    /** 取消：只关确认卡，零写入（草稿与产物均不变）。 */
    function cancelReplace() {
      replaceStore.set(REPLACE_IDLE)
    }

    // ------------------------------------------------------------------
    // #10 事件标注编辑态（哪条子规则在下拉编辑、检索词）：模块级 store，
    // openTable 换模型时重置（与 editingStore 同姿势）。
    var eventEditingStore = makeStore({ eventEditing: null, eventQuery: '' })

    function subscribeEventEditing(listener) {
      return eventEditingStore.subscribe(listener)
    }

    function getEventEditingSnapshot() {
      return eventEditingStore.get()
    }

    function setEventEditing(patch) {
      eventEditingStore.setMerge(patch)
    }

    /**
     * #10 选事件分类名：一条 setEvent 上抛（前后值随操作带给 host——
     * 应用结果的前后值展示依据）。零判定：名字合法性由技能 add_fields
     * 的 invalid_event_name 守卫裁决（下拉只列模型自带的 22 名单，
     * 名单来自技能单一事实源，插件不复制绑定表）。
     */
    function pickEventName(basis, subrule, eventName, prevEventName) {
      setEventEditing({ eventEditing: null, eventQuery: '' })
      var op = { subrule: subrule, field: '事件名称', action: 'setEvent', eventName: eventName }
      if (typeof prevEventName === 'string' && prevEventName !== '') op.prevEventName = prevEventName
      return editDraftOp(basis, op)
    }

    /** #10 事件草稿操作对某子规则的生效事件名（无操作 = 模型原值）。 */
    function effectiveEventName(model, ops, subrule) {
      var list = Array.isArray(ops) ? ops : []
      for (var i = 0; i < list.length; i++) {
        var op = list[i]
        if (op !== null && typeof op === 'object' && op.action === 'setEvent' && op.subrule === subrule) {
          return String(op.eventName)
        }
      }
      var events = model !== null && typeof model === 'object' && Array.isArray(model.events) ? model.events : []
      for (var j = 0; j < events.length; j++) {
        if (events[j] !== null && typeof events[j] === 'object' && events[j].subrule === subrule) {
          return String(events[j].eventName == null ? '' : events[j].eventName)
        }
      }
      return ''
    }

    /**
     * #10 级别联动查表（展示用）：从模型自带的技能单一事实源数据派生——
     * 名单与级别常量全部来自 host 半读 event_binding.py 的结果，client
     * 不复制绑定表（钉死测试把守）。名单外 undefined（非法值的裁决在技能）。
     */
    function eventLevelOf(model, name) {
      var catalog = model !== null && typeof model === 'object' && model.eventCatalog !== null && typeof model.eventCatalog === 'object'
        ? model.eventCatalog
        : null
      if (catalog === null || typeof name !== 'string') return undefined
      if (catalog.threat && catalog.threat.indexOf(name) !== -1) return catalog.threatLevel
      if (catalog.nonThreat && catalog.nonThreat.indexOf(name) !== -1) return catalog.nonThreatLevel
      return undefined
    }

    /** #10 事件草稿的已改计数（生效值 ≠ 模型原值的子规则数）。 */
    function eventChangedCount(model, ops) {
      var count = 0
      var list = Array.isArray(ops) ? ops : []
      var events = model !== null && typeof model === 'object' && Array.isArray(model.events) ? model.events : []
      var seen = {}
      for (var i = 0; i < list.length; i++) {
        var op = list[i]
        if (op === null || typeof op !== 'object' || op.action !== 'setEvent') continue
        if (seen[op.subrule]) continue
        seen[op.subrule] = true
        var original = ''
        for (var j = 0; j < events.length; j++) {
          if (events[j] !== null && typeof events[j] === 'object' && events[j].subrule === op.subrule) {
            original = String(events[j].eventName == null ? '' : events[j].eventName)
            break
          }
        }
        if (String(op.eventName) !== original) count++
      }
      return count
    }

    /** 宽面板每页行数（#5 验收：分页浏览，字段再多也不撑爆面板）。 */
    var PAGE_SIZE = 20

    // ------------------------------------------------------------- 文案与图例

    /** 样例来源白话（与技能值画像的 source 值域一致）。 */
    var SOURCE_LABEL = { excel: '全量日志扫描', sample: '白板样本', config_preview: '配置预览' }

    /** 状态白话（两态，票 #5 定案）。 */
    var STATUS_LABEL = { mapped: '已映射', unmatched: '未匹配' }

    /**
     * 灰区字段的不可调整原因（与技能 _BLACKLIST_HINTS 的指引语义一致，纯展示）。
     * 威胁类型的措辞经用户裁决 2026-12-17：「作为映射目标时」由链路持有——
     * threat_type 作为原始字段行的归属可手工清除（技能明文允许，重跑链路恢复）。
     */
    var RESERVED_WHY = {
      '事件名称': '由事件标注链路持有（级别自动联动），请用字段调整的添加字段修改',
      '事件级别': '随事件名称自动联动写入，不能单独调整',
      '日志类型': '由日志分类链路持有（路由键）',
      '威胁类型': '作为映射目标时由威胁类型链路持有',
    }

    /** 依据白话（五档出处，文案与图例和用户逐条确认过）。 */
    function evidenceText(evidence) {
      if (typeof evidence !== 'string' || evidence === '') return ''
      if (evidence === 'auto_rule') return '固定规则自动匹配'
      if (evidence === 'top_candidate') return '与最佳候选一致'
      if (evidence === 'existing') return '沿用原有映射'
      if (evidence.indexOf('candidate:') === 0) {
        return '模型选定候选第 ' + evidence.slice('candidate:'.length) + ' 名'
      }
      return ''
    }

    /** 图例条目：[标签, 一句解释]。用户不需要预先懂概念，看不懂就点开说明。 */
    var EVIDENCE_LEGEND = [
      ['固定规则自动匹配', '字段类型固定（如 HTTP 请求方法），由脚本规则直接判定，未经过模型。'],
      ['与最佳候选一致', '模型选择了脚本打分第一的候选，且为精确匹配。'],
      ['模型选定候选第 N 名', '模型参考字段实际数据后没有选名字最像的候选，建议人工核对。'],
      ['沿用原有映射', '本轮映射之前就已映射，本轮未改动。'],
      ['未匹配', '没有找到合适的标准字段。'],
    ]

    /**
     * #6 标准字段下拉的检索匹配：中英文名互通（系统属性名称 / 字段名称
     * 两列都查），大小写不敏感。纯字符串包含，不做同义词桥接（那是技能
     * standard_catalog 的事）。
     */
    function matchStandard(option, query) {
      var q = String(query == null ? '' : query).trim().toLowerCase()
      if (q === '') return true
      return String(option.system).toLowerCase().indexOf(q) !== -1
        || String(option.fieldName).toLowerCase().indexOf(q) !== -1
    }

    /**
     * #6 已改行数：草稿操作对照表模型的「生效值 ≠ 原值」计数。
     * 改回原值的操作（如清除一行本来就未匹配的字段）不计——它是技能
     * 应用语义下的幂等 no-op。判定只做显示计数，不做裁决。
     */
    function changedCount(model, ops) {
      var count = 0
      var list = Array.isArray(ops) ? ops : []
      for (var i = 0; i < list.length; i++) {
        var op = list[i]
        if (op === null || typeof op !== 'object') continue
        var row = null
        for (var j = 0; j < model.rows.length; j++) {
          if (model.rows[j].subrule === op.subrule && model.rows[j].field === op.field) { row = model.rows[j]; break }
        }
        if (row === null) continue
        var effective = op.action === 'set' ? String(op.standard) : ''
        if (effective !== String(row.standard == null ? '' : row.standard)) count++
      }
      return count
    }

    /** 草稿操作对某行的生效标准字段（无操作 = 模型原值）。 */
    function effectiveStandard(model, ops, subrule, field) {
      var list = Array.isArray(ops) ? ops : []
      for (var i = 0; i < list.length; i++) {
        var op = list[i]
        if (op !== null && typeof op === 'object' && op.subrule === subrule && op.field === field) {
          return op.action === 'set' ? String(op.standard) : ''
        }
      }
      for (var j = 0; j < model.rows.length; j++) {
        if (model.rows[j].subrule === subrule && model.rows[j].field === field) {
          return String(model.rows[j].standard == null ? '' : model.rows[j].standard)
        }
      }
      return ''
    }

    /**
     * #8 占用镜像（供能性镜像，ADR-0001 边界内）：当前状态下谁占着哪个标准
     * 字段——遍历表模型全部行（跨子规则，技能 collect_existing_occupants 吃
     * 整个 config 的镜像）、按 effectiveStandard 折入草稿操作、first-wins
     * 建 {标准名 → 占用行}。
     * 边界（有意接受，声明）：镜像按行展示的标准名比对——表模型行的
     * standard 是 displayNames 归一后的中文规范名，插件通路产生的 set 也
     * 全部来自下拉的 system 列（中文），两侧同源故一致；技能侧「占用键经
     * 目录归一、英文别名互通」的超集能力不在通路内（草稿里不会出现英文
     * 标准名）。镜像与技能语义的一致性由 test/plugin.test.mjs 的行为测试
     * 与源码形状钉死把守（技能侧演进先红）。
     * @returns {Object.<string, {subrule: string, field: string}>}
     */
    function occupancyOf(model, ops) {
      var occupants = {}
      var rows = model !== null && typeof model === 'object' && Array.isArray(model.rows) ? model.rows : []
      var list = Array.isArray(ops) ? ops : []
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i]
        var standard = effectiveStandard(model, list, row.subrule, row.field)
        if (standard !== '' && !Object.prototype.hasOwnProperty.call(occupants, standard)) {
          occupants[standard] = { subrule: row.subrule, field: row.field }
        }
      }
      return occupants
    }

    /**
     * #8 冲突判定：行（子规则|字段）想判给某标准字段时，谁会挡路。
     * 对齐技能 mapping_adjust 的 `occupant != hit_index`——占用者身份只比
     * **原始字段名字符串**：同名跨子规则不算冲突（技能放行），占用者就是
     * 本行自己（重设同值）也不算（幂等）。
     * @returns {{subrule: string, field: string}|null} 占用行；无冲突为 null
     */
    function conflictOf(model, ops, subrule, field, standard) {
      var occupant = occupancyOf(model, ops)[String(standard)]
      if (occupant === undefined) return null
      if (occupant.field === field) return null
      return occupant
    }

    /**
     * 只读查询：模型 + 界面状态 → 当前应见的行与分页事实。
     * 纯函数（同一输入永远同一输出），宽面板的渲染与测试都走它。
     * @param model - 表模型（presentationMeta 同体）
     * @param ui - {subrule, search, status, page}；subrule '' = 全部子规则
     * @returns {{rows: object[], total: number, pages: number, page: number}}
     */
    function applyQuery(model, ui) {
      var state = ui || {}
      var rows = model.rows.slice()
      if (state.subrule) {
        rows = rows.filter(function (row) { return row.subrule === state.subrule })
      }
      if (state.status) {
        rows = rows.filter(function (row) { return row.status === state.status })
      }
      var query = String(state.search == null ? '' : state.search).trim().toLowerCase()
      if (query !== '') {
        rows = rows.filter(function (row) {
          // 搜索覆盖三处可见文本：行身份（原始字段名）、当前标准字段、样例值
          if (String(row.field).toLowerCase().indexOf(query) !== -1) return true
          if (String(row.standard == null ? '' : row.standard).toLowerCase().indexOf(query) !== -1) return true
          var samples = Array.isArray(row.samples) ? row.samples : []
          for (var i = 0; i < samples.length; i++) {
            if (samples[i] !== null && typeof samples[i].value === 'string'
              && samples[i].value.toLowerCase().indexOf(query) !== -1) return true
          }
          return false
        })
      }
      var total = rows.length
      var pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
      var page = Math.min(Math.max(1, Number(state.page) || 1), pages)
      return {
        rows: rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
        total: total,
        pages: pages,
        page: page,
      }
    }

    /**
     * presentationMeta 是否是 #5 契约的表模型。校验不过返回 false——调用方
     * 退回最小一行，绝不抛异常（keyed 视图抛异常会让整行消失）。
     */
    function isModel(meta) {
      if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) return false
      if (typeof meta.title !== 'string' || meta.title === '') return false
      if (!Array.isArray(meta.rows) || !Array.isArray(meta.subrules)) return false
      if (meta.summary === null || typeof meta.summary !== 'object' || Array.isArray(meta.summary)) return false
      return true
    }

    /**
     * 卡片骨架（标题行 + 状态徽标 + 任意内容块），两个渲染分支共用。
     * state 为 null 表示连状态都判断不了（block 缺失/畸形），此时不显示徽标。
     */
    function Card(options) {
      var children = [React.createElement(
        'div',
        { className: 'p2p-head', key: 'head' },
        options.title,
        options.state === null
          ? null
          : React.createElement('span', { className: 'p2p-state' }, STATE_LABEL[options.state]),
      )]
      for (var i = 0; i < options.children.length; i++) children.push(options.children[i])
      return React.createElement(
        'div',
        {
          className: 'p2p-card',
          'data-call-id': options.callId,
          'data-state': options.state === null ? undefined : options.state,
        },
        children,
      )
    }

    /**
     * running 还是 settled：settled 才有 kind 字段。block 缺失/畸形返回 null，
     * 由调用方走最小兜底——keyed 视图抛异常会让整行消失，比退化难看得多。
     * @param block - ToolCallOwnerProps.block
     * @returns {('running'|'ok'|'error'|'stopped'|null)} 行状态
     */
    function stateOf(block) {
      if (block === null || typeof block !== 'object') return null
      if (!('kind' in block)) return 'running'
      if (block.error !== null && block.error !== undefined && block.error.code === 'interrupted') return 'stopped'
      return block.isError ? 'error' : 'ok'
    }

    /** 结果里的纯文本，用于校验失败时的最小兜底展示。 */
    function textOf(content) {
      if (!Array.isArray(content)) return ''
      var out = []
      for (var i = 0; i < content.length; i++) {
        var item = content[i]
        if (item !== null && typeof item === 'object' && item.type === 'text' && typeof item.text === 'string') {
          out.push(item.text)
        }
      }
      return out.join('\n')
    }

    /**
     * keyed slot 里的摘要卡片。settled 且 meta 是表模型时：标题 + host render
     * 的摘要行（前 5 行映射 + 未匹配数，单一来源在 host 半）+「展开表格」按钮
     * （把模型交给宽面板）；否则退回最小一行。
     * @param props - ToolCallViewProps
     * @returns React 元素
     */
    function MappingReviewPanel(props) {
      var state = stateOf(props.block)
      var block = props.block
      var meta = state === 'running' || state === null
        ? null
        : (block !== null && block !== undefined && isModel(block.meta) ? block.meta : null)

      // #13 直达跃迁探测：实时产出 = 本组件先经历过非 result 阶段（运行中的
      // 轮次永不折叠，工具行必然已挂载）；回放历史 = 挂载即 result，无跃迁。
      // ref 而非 state——观测本身不触发渲染，副作用收敛在 effect。
      var sawLiveRunRef = React.useRef(false)
      var revealedRef = React.useRef(false)
      React.useEffect(function () {
        if (props.phase !== 'result') sawLiveRunRef.current = true
      }, [props.phase])
      React.useEffect(function () {
        if (props.phase !== 'result' || revealedRef.current) return
        revealedRef.current = true
        if (!sawLiveRunRef.current || meta === null) return
        // 新鲜产出：记入会话级记忆并拉起右栏页签（拉不起也不弹模态——
        // 常驻入口胶囊与卡片按钮都在，直达降级为被动可达）。
        rememberSessionModel(props.sessionId, meta)
        revealSidebarTab(props.sessionId)
      }, [props.phase, meta, props.sessionId])

      if (meta === null) {
        // meta 缺失/不合法：头部用 prop 里的工具名（面板标题的正式家在 host 半
        // 的 title，这里不重复硬编码），正文退回结果文本。
        return Card({
          callId: props.callId,
          state: state,
          title: props.toolName,
          children: [React.createElement(
            'div',
            { className: 'p2p-note', key: 'note' },
            state === 'running'
              ? '正在打开…'
              : textOf(block === null || block === undefined ? undefined : block.content),
          )],
        })
      }

      return Card({
        callId: props.callId,
        state: state,
        title: meta.title,
        children: [
          React.createElement(
            'div',
            { className: 'p2p-note', key: 'note' },
            textOf(block === null || block === undefined ? undefined : block.content),
          ),
          React.createElement(
            'button',
            {
              className: 'p2p-expand',
              key: 'expand',
              title: '直接打开宽表模态（卡片对历史回放同样可用——不依赖本会话记忆）',
              onClick: function () { openTable(meta) },
            },
            '展开表格',
          ),
        ],
      })
    }

    /**
     * #13 输入区胶囊（conversation.input.dock，会话作用域 list）：本会话有
     * 确认表时常驻输入框上方——宿主三层折叠埋不掉的唯一被动入口。展示可
     * 操作计数（未匹配 / 事件待确认）；点击拉起右栏页签，宿主没有右栏服务
     * （老宿主/降级形态）时退化为直接开宽表模态。回放历史不写会话记忆 →
     * 胶囊不在场（不亮不弹，故事 23 的被动面）。
     * @param props - {sessionId}（inject / ui-session 标准件两路其一）
     * @returns React 元素；本会话无表时 null（不占 dock 位）
     */
    function MappingDockPill(props) {
      var sessionId = props === null || props === undefined ? undefined : props.sessionId
      var models = React.useSyncExternalStore(subscribeSessionModels, getSessionModelsSnapshot)
      var model = typeof sessionId === 'string' ? models[sessionId] : null
      if (!isModel(model)) return null
      var summary = model.summary === null || typeof model.summary !== 'object' ? {} : model.summary
      var bits = ['映射表']
      if (typeof summary.unmatched === 'number' && summary.unmatched > 0) bits.push('未匹配 ' + summary.unmatched)
      if (typeof summary.eventsPending === 'number' && summary.eventsPending > 0) bits.push('事件待确认 ' + summary.eventsPending)
      return React.createElement(
        'button',
        {
          className: 'p2p-dock-pill',
          type: 'button',
          title: '标准字段映射表（' + (model.title || '') + '）——点击在右侧边栏打开',
          onClick: function () {
            if (!revealSidebarTab(sessionId)) openTable(model)
          },
        },
        bits.join(' · '),
      )
    }

    /**
     * #13 右栏页签内容体（sidebar.right.pane.tab，keyed 按 TAB_ID）：本会话
     * 确认表的常驻卡——产物标题 + 汇总计数 +「打开大表」（进 #12 宽表模态做
     * 改判/事件标注/应用）。本会话无表时空态指路（产出到达即自动出现）。
     * 只读记忆（会话级表记忆），不做编辑——编辑工作区在宽表模态。
     * @param props - {sessionId}（inject / ui-session 标准件两路其一）
     * @returns React 元素
     */
    function MappingSidebarTab(props) {
      var sessionId = props === null || props === undefined ? undefined : props.sessionId
      var models = React.useSyncExternalStore(subscribeSessionModels, getSessionModelsSnapshot)
      var model = typeof sessionId === 'string' ? models[sessionId] : null
      if (!isModel(model)) {
        return React.createElement(
          'div',
          { className: 'p2p-side-empty' },
          React.createElement('div', null, '本会话还没有确认表。'),
          React.createElement(
            'div',
            { className: 'p2p-hint' },
            '映射收口后自动出现；历史会话可在工具行卡片点「展开表格」。',
          ),
        )
      }
      var summary = model.summary === null || typeof model.summary !== 'object' ? {} : model.summary
      var bits = ['共 ' + (typeof summary.total === 'number' ? summary.total : '—') + ' 个字段']
      if (typeof summary.unmatched === 'number' && summary.unmatched > 0) bits.push('未匹配 ' + summary.unmatched)
      if (typeof summary.eventsPending === 'number' && summary.eventsPending > 0) bits.push('事件待确认 ' + summary.eventsPending)
      return React.createElement(
        'div',
        { className: 'p2p-side-card' },
        React.createElement('div', { className: 'p2p-head' }, model.title),
        React.createElement('div', { className: 'p2p-side-counts' }, bits.join(' · ')),
        React.createElement(
          'button',
          { className: 'p2p-expand', type: 'button', onClick: function () { openTable(model) } },
          '打开大表',
        ),
      )
    }

    // ------------------------------------------------------------------
    // 宽面板（shell.overlay 模态，#12）：只读表 + 图例 + 查询控件 + #6 编辑。
    // 展示体 ReviewTableBody 是纯函数组件（同一 props 同一棵树），交互回调
    // 全部经 actions 上抛；带 hooks 的容器只做状态接线。
    // ------------------------------------------------------------------

    /** 样例单元格：前 3 条直列，其余进 <details>（带计数与来源白话）。 */
    function SampleCell(samples) {
      var list = Array.isArray(samples) ? samples : []
      if (list.length === 0) {
        return React.createElement('span', { className: 'p2p-hint' }, '无非空样例')
      }
      var children = [
        React.createElement.apply(React, ['ul', { className: 'p2p-samples' }].concat(
          list.slice(0, 3).map(function (sample, index) {
            return React.createElement('li', { key: index, title: sample.value },
              sample.value,
              React.createElement('small', null,
                sample.count + ' 次 · ' + (SOURCE_LABEL[sample.source] || sample.source)),
            )
          }),
        )),
      ]
      if (list.length > 3) {
        children.push(
          React.createElement('details', { className: 'p2p-more' },
            React.createElement('summary', null, '查看更多样例'),
            React.createElement.apply(React, ['ol', null].concat(
              list.slice(3).map(function (sample, index) {
                return React.createElement('li', { key: index },
                  React.createElement('span', { className: 'p2p-mono' }, sample.value),
                  React.createElement('small', null,
                    sample.count + ' 次 · ' + (SOURCE_LABEL[sample.source] || sample.source)),
                )
              }),
            )),
          ),
        )
      }
      return React.createElement.apply(React, ['div', null].concat(children))
    }

    /**
     * #6 置顶灰区：四个专属链路持有的标准字段，按用户裁决的固定顺序
     * （事件名称/事件级别/日志类型/威胁类型）置灰展示并给原因。
     * 跟随子规则页签（值按子规则）；「全部」页签收起为一行说明。
     */
    function ReservedRegion(props) {
      var reserved = Array.isArray(props.model.reserved) ? props.model.reserved : []
      var entry = null
      for (var i = 0; i < reserved.length; i++) {
        if (reserved[i] !== null && reserved[i].subrule === props.subrule) { entry = reserved[i]; break }
      }
      if (entry === null) {
        // 「全部」页签或该子规则无数据：收起为一行说明
        return React.createElement('details', { className: 'p2p-reserved' },
          React.createElement('summary', null,
            '专属链路字段（事件名称/事件级别/日志类型/威胁类型）不参与改判与清除'),
        )
      }
      var fields = Array.isArray(entry.fields) ? entry.fields : []
      // #10：事件名称旁的「去标注」跳转（用户裁决：灰区保持只读，改走
      // 事件标注页签——两边语义都不破）
      var gotoEvent = typeof props.onGotoEvents === 'function' && fields.some(function (f) { return f !== null && typeof f === 'object' && f.name === '事件名称' })
        ? React.createElement('span', null,
            React.createElement('button', {
              className: 'p2p-cellbtn p2p-goto-event',
              onClick: props.onGotoEvents,
            }, '去标注'))
        : null
      return React.createElement('details', { className: 'p2p-reserved', open: true },
        React.createElement('summary', null, '专属链路字段（不可调整）', gotoEvent),
        React.createElement.apply(React, ['div', { className: 'p2p-reserved-grid' }].concat(
          fields.map(function (field) {
            // 原因常显（定案：各自给专属链路原因）；「未标注」只描述值，
            // 不豁免原因——用户要知道这类字段归哪条链路管。
            return React.createElement('span', { key: field.name },
              React.createElement('span', { className: 'p2p-reserved-name' }, field.name),
              '：',
              field.value === '' ? '未标注' : field.value,
              RESERVED_WHY[field.name]
                ? React.createElement('span', { className: 'p2p-hint' }, '（' + RESERVED_WHY[field.name] + '）')
                : null,
            )
          }),
        )),
      )
    }

    /** #6：草稿可用守卫（五处共用）。 */
    function hasDraft(draft) {
      return draft !== undefined && draft !== null && draft.available === true
    }

    /**
     * #6 行内编辑单元格：下拉检索（中英文名互通）+ 选项点选 + 清除按钮。
     * 带值映射的行改判按钮禁用并指路（技能 set 拒绝——UI 供能性镜像，
     * 裁决仍在技能，见 lib/client.js 头注释）；清除不拒（技能契约）。
     * 清除按钮只给已映射（或草稿已判给目标）的行——未匹配行无可清归属，
     * 技能 clear 会以 mapping_not_found 整单拒绝（见 mapping_schema.md §6）。
     */
    function StandardCell(props) {
      var row = props.row
      var draft = props.draft
      var actions = props.actions
      var rowKey = row.subrule + '|' + row.field

      // 只读形态：#5 的纯文本（草稿服务不可用 / draft 缺省）
      if (!hasDraft(draft)) {
        return React.createElement('span', null, row.standard === '' ? '未匹配' : row.standard)
      }

      var effective = effectiveStandard(props.model, draft.ops, row.subrule, row.field)
      var dirty = effective !== String(row.standard == null ? '' : row.standard)

      if (props.editing === rowKey) {
        if (row.hasValueMapping) {
          // 技能契约：带值映射的行 set 被拒（invalid_input），不渲染检索输入，
          // 只给指路文案与清除（clear 不拒带值映射行）
          return React.createElement('div', { className: 'p2p-editbox' },
            React.createElement('span', { className: 'p2p-warn' },
              '已带值映射：请先取消值映射（枚举子模块）再改判'),
            React.createElement('span', null,
              React.createElement('button', {
                className: 'p2p-cellbtn',
                title: '清除归属映射（值映射保留）',
                onClick: function () { actions.onClearRow(row) },
              }, '清除'),
              React.createElement('button', {
                className: 'p2p-cellbtn',
                onClick: function () { actions.onEditRow(null) },
              }, '收起')))
        }
        // 编辑态：检索输入 + 过滤后的选项列表
        var standards = Array.isArray(props.model.standards) ? props.model.standards : []
        var options = standards.filter(function (option) { return matchStandard(option, props.editQuery) })
        // #8：占用镜像建一次，下拉逐项复用（逐项重建是 O(选项×行) 的浪费）。
        var occupants = occupancyOf(props.model, draft.ops)
        var box = [
          React.createElement('input', {
            key: 'q',
            className: 'p2p-editinput',
            'data-edit-field': row.field,
            value: props.editQuery == null ? '' : props.editQuery,
            placeholder: '检索标准字段（中英文）',
            autoFocus: true,
            onChange: function (event) { actions.onEditQuery(event.target.value) },
            onKeyDown: function (event) {
              // #12：Esc 关编辑行并阻断冒泡——不让同一次按键再级联关掉模态
              if (event.key === 'Escape') { event.stopPropagation(); actions.onEditRow(null) }
            },
          }),
        ]
        box.push(React.createElement.apply(React, ['div', { className: 'p2p-editopts', key: 'opts' }].concat(
          options.slice(0, 30).map(function (option) {
            // #8 不可误选（供能性镜像）：被别的行占用的目标带徽标与占用者
            // 点名——用户看得见后果才点得下去；点选后仍经确认框裁决。
            // 同名放行（occupant.field === row.field）与 conflictOf 同语义。
            var victim = occupants[String(option.system)] !== undefined && occupants[String(option.system)].field !== row.field
              ? occupants[String(option.system)]
              : null
            var title = victim !== null
              ? option.system + '（' + option.fieldName + '）已被 ' + victim.subrule + ' 的 ' + victim.field + ' 占用；点选将确认替换'
              : option.system + '（' + option.fieldName + '）'
            return React.createElement('button', {
              key: option.system,
              className: 'p2p-editopt',
              title: title,
              onClick: function () { actions.onPickStandard(row, option) },
            },
            React.createElement('span', null, option.system, ' · ', React.createElement('span', { className: 'p2p-mono' }, option.fieldName)),
            victim !== null ? React.createElement('span', { className: 'p2p-occ' }, '已被占用') : null)
          }),
        )))
        return React.createElement('div', { className: 'p2p-editbox' }, box)
      }

      // 展示态：当前生效值（草稿标记）+ 点开编辑 + 清除（仅已映射行）
      var clearable = effective !== '' || row.status === 'mapped'
      return React.createElement('div', { className: 'p2p-editbox' },
        React.createElement('span', null,
          effective === '' ? '未匹配' : effective,
          dirty ? React.createElement('span', { className: 'p2p-draft-chip' }, '草稿') : null),
        React.createElement('span', null,
          React.createElement('button', {
            className: 'p2p-cellbtn',
            disabled: row.hasValueMapping,
            title: row.hasValueMapping ? '已带值映射：请先取消值映射（枚举子模块）再改判' : '改判为其他标准字段',
            onClick: function () { actions.onEditRow(rowKey) },
          }, '改判'),
          clearable ? React.createElement('button', {
            className: 'p2p-cellbtn',
            title: '清除归属映射（值映射保留）',
            onClick: function () { actions.onClearRow(row) },
          }, '清除') : null),
      )
    }

    /**
     * #11 覆盖警告横幅（故事 22/35）：重跑字段映射（重跑收口）会重判归属
     * 映射与事件标注，覆盖面板里的草稿改动——字段改判/清除与事件补判
     * 一视同仁。字段页签与事件标注页签共用同一份横幅（同一份草稿的
     * 两个视图，警告不因页签切换消失）。
     */
    function rerunWarnBanner() {
      return React.createElement('div', { className: 'p2p-eventwarn' },
        '⚠️ 重新执行字段映射（重跑收口）会重新判定归属映射与事件标注，覆盖这里的草稿改动（含补判）——重跑前请先应用草稿，或先把当前产物导出留底。')
    }

    /**
     * #10 事件标注确认表（纯函数组件）：每条子规则一行——事件名称 +
     * 联动级别（只展示）+ 状态（已标注/待人工确认）+ 操作（改标注/补判）。
     * 编辑态：22 分类分组下拉（威胁组/非威胁组，组名注明联动级别），
     * 选中即 pickEventName 落草稿（setEvent）；级别不提供任何单独编辑入口
     * （规格硬约束）。置顶 ⚠️：重跑字段映射会覆盖草稿改动（故事 22/35）。
     * @param props - {model, ui, actions, draft, apply, env, applyBanner}；ui 额外键 eventEditing/eventQuery。
     */
    function EventTableBody(props) {
      var model = props.model
      var ui = props.ui || {}
      var actions = props.actions || {}
      var draft = props.draft
      var apply = props.apply
      var events = Array.isArray(model.events) ? model.events : []
      var catalog = model.eventCatalog !== null && typeof model.eventCatalog === 'object' ? model.eventCatalog : { threat: [], nonThreat: [], threatLevel: '', nonThreatLevel: '' }
      // 级别联动查表走模型自带的技能单一事实源数据（client 不复制绑定表）
      var levelOf = function (name) { return eventLevelOf(model, name) }

      var pending = events.filter(function (row) { return row.pending }).length
      var header = React.createElement('div', { className: 'p2p-panel-head' },
        React.createElement('strong', null, '事件标注确认表',
          React.createElement('small', null,
            '共 ' + events.length + ' 条子规则 · 已标注 ' + (events.length - pending) + ' · 待人工确认 ' + pending)),
        React.createElement('button', { className: 'p2p-textbtn', onClick: function () { actions.onClose() } }, '收起'),
      )

      // 置顶覆盖警告（故事 22/35：重跑字段映射会重判归属与事件标注，覆盖
      // 这里的草稿改动——字段改判/清除与事件补判一视同仁，两个页签同文案）。
      var warn = rerunWarnBanner()

      // 草稿状态行（与字段页签同形：版本 + 已改 + 丢弃 + 应用——共用同一份草稿）
      var editable = hasDraft(draft) && model.basis !== undefined
      var eventChanged = hasDraft(draft) ? eventChangedCount(model, draft.ops) : 0
      var fieldChanged = hasDraft(draft) ? changedCount(model, draft.ops) : 0
      var changed = fieldChanged + eventChanged
      var applying = apply !== undefined && apply !== null && apply.status === 'applying'
      var draftBar = hasDraft(draft)
        ? React.createElement('div', { className: 'p2p-draft-bar' },
            React.createElement('span', null, '草稿 ', React.createElement('strong', null, 'v' + draft.version)),
            React.createElement('span', null, '已改 ' + changed + ' 项（未生成正式产物）'),
            React.createElement('button', {
              className: 'p2p-textbtn',
              disabled: draft.ops.length === 0,
              onClick: function () { actions.onDiscard() },
            }, '丢弃草稿'),
            React.createElement('button', {
              className: 'p2p-textbtn',
              disabled: changed === 0 || applying,
              title: changed === 0 ? '草稿没有生效改动，无可应用' : '把草稿（字段改动 + 事件标注改动）交给技能脚本落盘成新的正式产物',
              onClick: function () { actions.onApply() },
            }, applying ? '应用中…' : '应用草稿'),
            EnvChip(props.env),
          )
        : (draft !== undefined && draft !== null && model.basis !== undefined
          ? React.createElement('div', { className: 'p2p-draft-bar' }, '草稿服务不可用，表格以只读模式展示')
          : null)

      var tableRows = events.map(function (row) {
        var effective = hasDraft(draft) ? effectiveEventName(model, draft.ops, row.subrule) : String(row.eventName == null ? '' : row.eventName)
        var dirty = hasDraft(draft) && effective !== String(row.eventName == null ? '' : row.eventName)
        var rejected = apply !== undefined && apply !== null && apply.status === 'rejected'
          && Array.isArray(apply.rows)
          && apply.rows.some(function (item) {
            return item !== null && typeof item === 'object' && item.subrule === row.subrule && item.field === '事件名称'
          })
        var rowClass = [dirty ? 'p2p-row-dirty' : '', rejected ? 'p2p-row-rejected' : '']
          .filter(function (part) { return part !== '' }).join(' ')

        var nameCell = null
        if (ui.eventEditing === row.subrule) {
          // 编辑态：检索 + 22 分类分组下拉（名单来自模型自带的技能单一事实源）
          var query = String(ui.eventQuery == null ? '' : ui.eventQuery).trim().toLowerCase()
          var matchName = function (name) { return query === '' || name.toLowerCase().indexOf(query) !== -1 }
          // 分组标签的级别值从技能单一事实源数据派生（catalog 常量），
          // 不写字面量——技能侧改级别时这里跟着走
          var groups = [
            { label: '威胁组（事件级别：' + (catalog.threatLevel || '—') + '）', names: (catalog.threat || []).filter(matchName), level: catalog.threatLevel },
            { label: '非威胁组（事件级别：' + (catalog.nonThreatLevel || '—') + '）', names: (catalog.nonThreat || []).filter(matchName), level: catalog.nonThreatLevel },
          ]
          var opts = []
          if (row.pending && row.pendingReason === 'invalid') {
            opts.push(React.createElement('div', { key: 'prev', className: 'p2p-hint' },
              '原值：', React.createElement('span', { className: 'p2p-event-invalid' }, row.eventName), '（不在 22 个固定分类内）'))
          }
          if (row.pending && row.pendingReason === 'missing') {
            opts.push(React.createElement('div', { key: 'missing', className: 'p2p-hint' }, '未标注（判定失败、宁缺勿错未写入）——补判后落「先删绑定对、再重新标注」两步'))
          }
          for (var g = 0; g < groups.length; g++) {
            if (groups[g].names.length === 0) continue
            opts.push(React.createElement('div', { key: 'g' + g, className: 'p2p-event-group' }, groups[g].label))
            for (var n = 0; n < groups[g].names.length; n++) {
              opts.push(React.createElement('button', {
                key: groups[g].names[n],
                className: 'p2p-eventopt',
                onClick: function (name) { return function () { actions.onPickEvent(row.subrule, name, row.eventName) } }(groups[g].names[n]),
              },
              React.createElement('span', null, groups[g].names[n]),
              React.createElement('span', { className: 'lv' }, levelOf(groups[g].names[n]) || '')))
            }
          }
          nameCell = React.createElement('div', { className: 'p2p-editbox' },
            React.createElement('input', {
              className: 'p2p-editinput',
              'data-edit-event': row.subrule,
              value: ui.eventQuery == null ? '' : ui.eventQuery,
              placeholder: '搜索 22 个固定分类名',
              autoFocus: true,
              onChange: function (event) { actions.onEventQuery(event.target.value) },
              onKeyDown: function (event) {
                // #12：Esc 关事件编辑行并阻断冒泡——不级联关掉模态
                if (event.key === 'Escape') { event.stopPropagation(); actions.onEventEditRow(null) }
              },
            }),
            React.createElement('div', { className: 'p2p-editopts' }, opts))
        } else {
          // 展示态：生效值（草稿 chip）+ 补判/改标注按钮（只读形态纯文本）；
          // 呈现状态直读 host 算好的 pendingReason（单一事实源，不重推）。
          // invalid 的红色原值只在「尚无生效草稿」时展示——补判落草稿后
          // 生效值接管（级别列已联动，名字列不能还挂在旧值上）。
          var nameDisplay = row.pending && row.pendingReason === 'missing'
            ? React.createElement('span', { className: 'p2p-hint' }, '未标注（判定失败，宁缺勿错未写入）')
            : (row.pending && row.pendingReason === 'invalid' && !dirty
              ? React.createElement('span', { className: 'p2p-event-invalid' }, row.eventName, React.createElement('span', { className: 'p2p-hint' }, '（不在 22 个固定分类内）'))
              : React.createElement('span', { className: 'p2p-annoval' }, effective))
          nameCell = editable
            ? React.createElement('div', { className: 'p2p-editbox' },
                React.createElement('span', null,
                  nameDisplay,
                  dirty ? React.createElement('span', { className: 'p2p-draft-chip' }, '草稿') : null),
                React.createElement('span', null,
                  React.createElement('button', {
                    className: 'p2p-cellbtn',
                    onClick: function () { actions.onEventEditRow(row.subrule) },
                  }, row.eventName === '' ? '补判' : '改标注')))
            : nameDisplay
        }

        // 级别列：只展示联动结果（不可点选——规格硬约束）
        var levelDisplay = effective === '' ? '—' : (levelOf(effective) || row.eventLevel || '—')
        var levelCell = React.createElement('span', null,
          React.createElement('strong', null, levelDisplay),
          effective !== '' ? React.createElement('span', { className: 'p2p-event-level-hint' }, '（随事件名称联动）') : null)

        // 状态列：草稿生效值与模型原值分开陈述（pending 描述模型原值）
        var statusCell = dirty
          ? React.createElement('span', { className: 'p2p-badge p2p-badge-mapped' }, '草稿已改')
          : (row.pending
            ? React.createElement('span', { className: 'p2p-badge p2p-badge-pending' }, '待人工确认')
            : React.createElement('span', { className: 'p2p-badge p2p-badge-mapped' }, '已标注'))

        return React.createElement('tr', {
          key: row.subrule,
          'data-subrule': row.subrule,
          className: rowClass === '' ? undefined : rowClass,
        },
          React.createElement('td', null, React.createElement('span', { className: 'p2p-mono', title: row.subrule }, row.subrule)),
          React.createElement('td', null, nameCell),
          React.createElement('td', null, levelCell),
          React.createElement('td', null, statusCell),
          React.createElement('td', null,
            React.createElement('span', { className: 'p2p-hint' },
              '修改自动落成两步（先删绑定对、再重新标注），级别随之联动')),
        )
      })

      return React.createElement('div', { className: 'p2p-panel', 'data-kind': model.kind, 'data-view': 'events' },
        header, draftBar, props.applyBanner, warn,
        React.createElement('table', { className: 'p2p-table' },
          React.createElement('thead', null,
            React.createElement('tr', null,
              React.createElement('th', { scope: 'col' }, '子规则'),
              React.createElement('th', { scope: 'col' }, '事件名称'),
              React.createElement('th', { scope: 'col' }, '事件级别（联动）'),
              React.createElement('th', { scope: 'col' }, '状态'),
              React.createElement('th', { scope: 'col' }, '说明'))),
          React.createElement.apply(React, ['tbody', null].concat(tableRows)),
        ),
        events.length === 0
          ? React.createElement('p', { className: 'p2p-hint' }, '该产物没有子规则事件数据。')
          : null,
      )
    }

    /**
     * 宽面板展示体（纯函数组件）。
     * @param props - {model, ui, actions, draft, apply}；ui 见 applyQuery，actions 见容器，
     *   draft = {available, version, ops}（缺省即只读形态），
     *   apply = {status: idle|applying|success|rejected|error, ...}（#7 应用结果，缺省即无）。
     *   env = {status: ok|missing-interpreter|missing-dependency|unknown, ...}（#9 探测结论，缺省不亮 chip）。
     */
    function ReviewTableBody(props) {
      var model = props.model
      var ui = props.ui || {}
      var actions = props.actions || {}
      var draft = props.draft
      var apply = props.apply
      var env = props.env

      // #10 双页签：字段映射（既有表格）/ 事件标注（独立视图）。模型不带
      // events/eventCatalog 块（#6/#7 时代的回放快照）时只渲染字段页签，
      // 不炸不猜。
      var hasEvents = Array.isArray(model.events)
        && model.eventCatalog !== null && typeof model.eventCatalog === 'object'
      var viewTabs = hasEvents
        ? React.createElement('div', { className: 'p2p-viewtabs', role: 'tablist', 'aria-label': '视图' },
            React.createElement('button', {
              className: 'p2p-viewtab',
              role: 'tab',
              'aria-selected': ui.view !== 'events',
              onClick: function () { actions.onSwitchView('fields') },
            }, '字段映射'),
            React.createElement('button', {
              className: 'p2p-viewtab',
              role: 'tab',
              'aria-selected': ui.view === 'events',
              onClick: function () { actions.onSwitchView('events') },
            }, '事件标注'))
        : null
      // #7 应用结果横幅：成功卡片（两个产物路径）或拒绝面板（错误码+原因+去处）。
      // 计算先于事件页签早退——两个页签共用同一份横幅（同一份草稿、同一次应用）。
      var applyBanner = null
      if (apply !== undefined && apply !== null) {
        if (apply.status === 'success') {
          // #10：事件标注改动的结果行（前后值 + 自动两步说明，故事 34）
          var eventLines = (Array.isArray(apply.events) && apply.events.length > 0)
            ? apply.events.map(function (item, index) {
                return React.createElement('span', { key: 'ev' + index, className: 'p2p-hint' },
                  '事件标注：' + item.subrule + ' 「' + (item.prevEventName || '未标注') + '」→「' + item.eventName
                  + '」（级别 ' + (eventLevelOf(model, item.eventName) || '—')
                  + '，自动两步：先删绑定对、再重新标注）')
              })
            : []
          applyBanner = React.createElement('div', { className: 'p2p-apply-ok' },
            React.createElement('strong', null, '已生成正式产物（旧产物不变）'),
            React.createElement('span', { className: 'p2p-path' }, apply.output),
            React.createElement('span', { className: 'p2p-path' }, apply.export),
            eventLines,
            React.createElement('span', null,
              React.createElement('button', {
                className: 'p2p-textbtn',
                onClick: function () { actions.onDismissApply() },
              }, '知道了')),
          )
        } else if (apply.status === 'rejected' || apply.status === 'error') {
          // #9 降级命令清单：executor-unavailable 时 host 回传的逐条 CLI 命令
          // （与正常应用同一编排）——整条可见 + 一键复制，用户贴回对话让
          // agent 代跑、或自己在终端按序执行（技能独立可用）。
          var fallback = Array.isArray(apply.commands) && apply.commands.length > 0
            ? React.createElement('div', { className: 'p2p-fallback' },
                React.createElement('span', { className: 'p2p-fallback-head' },
                  '可复制以下命令改走命令行（按序执行；中间产物 链式_*.json 用后可删）：'),
                React.createElement.apply(React, ['div', { className: 'p2p-fallback-cmds' }].concat(
                  apply.commands.map(function (command, index) {
                    return React.createElement('div', { key: 'cmd' + index, className: 'p2p-path' }, command)
                  }),
                )),
                React.createElement('span', { className: 'p2p-fallback-actions' },
                  React.createElement('button', {
                    className: 'p2p-textbtn',
                    onClick: function () { copyText(apply.commands.join('\n')) },
                  }, '复制命令')),
              )
            : null
          applyBanner = React.createElement('div', { className: 'p2p-apply-reject', 'data-code': apply.code },
            React.createElement('strong', null,
              apply.status === 'rejected'
                ? '应用被拒（' + apply.code + '）：' + (apply.message || '')
                : '应用未执行：' + (apply.message || '通道调用失败')),
            apply.guidance
              ? React.createElement('span', { className: 'p2p-hint' }, apply.guidance)
              : null,
            fallback,
            React.createElement('span', null,
              React.createElement('button', {
                className: 'p2p-textbtn',
                onClick: function () { actions.onDismissApply() },
              }, apply.status === 'rejected' ? '清除标红' : '知道了')),
          )
        }
      }

      // 事件页签早退（宽面板双页签；横幅在两个页签都渲染）
      if (hasEvents && ui.view === 'events') {
        return React.createElement('div', { className: 'p2p-panel', 'data-kind': model.kind },
          viewTabs,
          EventTableBody({ model: model, ui: ui, actions: actions, draft: draft, apply: apply, env: env, applyBanner: applyBanner }))
      }

      var view = applyQuery(model, ui)

      var tabs = [{ name: '', label: '全部' }].concat(
        (Array.isArray(model.subrules) ? model.subrules : []).map(function (subrule) {
          return { name: subrule.name, label: subrule.name + '（' + subrule.fieldCount + '）' }
        }),
      )

      var header = React.createElement('div', { className: 'p2p-panel-head' },
        React.createElement('strong', null, model.title,
          React.createElement('small', null,
            '共 ' + model.summary.total + ' 个字段 · 已映射 ' + model.summary.matched
            + ' · 未匹配 ' + model.summary.unmatched)),
        React.createElement('button', { className: 'p2p-textbtn', onClick: function () { actions.onClose() } }, '收起'),
      )

      // #6 草稿状态行：版本 + 已改行数 + 丢弃 + #7 应用；服务不在 → 只读提示。
      // 只读提示只在「本模型带 basis（#6 契约模型）且服务不可用」时出现——
      // #5 时代的回放快照（无 basis）本来就是只读形态，不渲染提示。
      // #10：已改计数并入事件标注改动（同一份草稿、同一个应用按钮）。
      var applying = apply !== undefined && apply !== null && apply.status === 'applying'
      var totalChanged = hasDraft(draft)
        ? changedCount(model, draft.ops) + eventChangedCount(model, draft.ops)
        : 0
      var draftBar = hasDraft(draft)
        ? React.createElement('div', { className: 'p2p-draft-bar' },
            React.createElement('span', null, '草稿 ', React.createElement('strong', null, 'v' + draft.version)),
            React.createElement('span', null, '已改 ' + totalChanged + ' 项（未生成正式产物）'),
            React.createElement('button', {
              className: 'p2p-textbtn',
              disabled: draft.ops.length === 0,
              onClick: function () { actions.onDiscard() },
            }, '丢弃草稿'),
            React.createElement('button', {
              className: 'p2p-textbtn',
              disabled: totalChanged === 0 || applying,
              title: totalChanged === 0 ? '草稿没有生效改动，无可应用' : '把草稿（字段改动 + 事件标注改动）交给技能脚本落盘成新的正式产物',
              onClick: function () { actions.onApply() },
            }, applying ? '应用中…' : '应用草稿'),
            // #9 环境状态 chip（margin-left:auto 靠右；unknown 不渲染）
            EnvChip(env),
          )
        : (draft !== undefined && draft !== null && model.basis !== undefined
          ? React.createElement('div', { className: 'p2p-draft-bar' }, '草稿服务不可用，表格以只读模式展示')
          : null)

      // #6 置顶灰区（跟随子规则页签；「全部」收起）——直接调用，与 #5 测试
      // 约定的「纯函数组件直接调用」一致；#10 事件名称旁挂「去标注」跳转
      var reserved = ReservedRegion({
        model: model,
        subrule: ui.subrule || '',
        onGotoEvents: actions.onGotoEvents,
      })

      var legend = React.createElement('details', { className: 'p2p-legend' },
        React.createElement('summary', null, '说明'),
        React.createElement('ul', null, EVIDENCE_LEGEND.map(function (item) {
          return React.createElement('li', { key: item[0] },
            React.createElement('strong', null, item[0]), '：', item[1])
        })),
      )

      var tabBar = React.createElement.apply(React, ['div', { className: 'p2p-tabs', role: 'tablist', 'aria-label': '子规则' }].concat(
        tabs.map(function (tab) {
          return React.createElement('button', {
            key: tab.name,
            role: 'tab',
            className: 'p2p-tab',
            'aria-selected': ui.subrule === tab.name,
            onClick: function () { actions.onSubrule(tab.name) },
          }, tab.label)
        }),
      ))

      var toolbar = React.createElement('div', { className: 'p2p-toolbar' },
        React.createElement('input', {
          type: 'search',
          className: 'p2p-search',
          'aria-label': '搜索字段、标准字段或样例',
          placeholder: '搜索字段、标准字段或样例',
          maxLength: 200,
          value: ui.search == null ? '' : ui.search,
          onChange: function (event) { actions.onSearch(event.target.value) },
        }),
        React.createElement.apply(React, ['select', {
          'aria-label': '状态筛选',
          className: 'p2p-select',
          value: ui.status == null ? '' : ui.status,
          onChange: function (event) { actions.onStatus(event.target.value) },
        }].concat(
          [{ value: '', label: '全部状态' }].concat(
            Object.keys(STATUS_LABEL).map(function (code) {
              return { value: code, label: STATUS_LABEL[code] }
            }),
          ).map(function (option) {
            return React.createElement('option', { key: option.value, value: option.value }, option.label)
          }),
        )),
      )

      var tableRows = view.rows.map(function (row) {
        // 跨子规则同名字段（如 src_ip 出现在多条子规则）会撞 key——行由 (子规则, 原始字段名) 共同定位
        var rowKey = row.subrule + '|' + row.field
        var dirty = hasDraft(draft)
          && effectiveStandard(model, draft.ops, row.subrule, row.field)
            !== String(row.standard == null ? '' : row.standard)
        // #7：被拒行标红（host 的行级标红结果原样呈现）
        var rejected = apply !== undefined && apply !== null && apply.status === 'rejected'
          && Array.isArray(apply.rows)
          && apply.rows.some(function (item) {
            return item !== null && typeof item === 'object' && item.subrule === row.subrule && item.field === row.field
          })
        var rowClass = [dirty ? 'p2p-row-dirty' : '', rejected ? 'p2p-row-rejected' : '']
          .filter(function (part) { return part !== '' }).join(' ')
        return React.createElement('tr', {
          key: rowKey,
          'data-field': row.field,
          className: rowClass === '' ? undefined : rowClass,
        },
          React.createElement('td', null,
            React.createElement('span', { className: 'p2p-mono', title: row.field }, row.field)),
          React.createElement('td', null, SampleCell(row.samples)),
          React.createElement('td', null, StandardCell({
            model: model,
            row: row,
            draft: draft,
            actions: actions,
            editing: ui.editing == null ? null : ui.editing,
            editQuery: ui.editQuery,
          })),
          React.createElement('td', null,
            React.createElement('span', { className: 'p2p-evidence' },
              evidenceText(row.evidence) || '—')),
          React.createElement('td', null,
            React.createElement('span', { className: 'p2p-badge p2p-badge-' + row.status },
              STATUS_LABEL[row.status] || row.status)),
        )
      })

      var table = React.createElement('div', { className: 'p2p-table-region' },
        React.createElement('table', { className: 'p2p-table' },
          React.createElement('thead', null,
            React.createElement('tr', null,
              React.createElement('th', { scope: 'col' }, '原始字段'),
              React.createElement('th', { scope: 'col' }, '数据样例'),
              React.createElement('th', { scope: 'col' }, '当前标准字段'),
              React.createElement('th', { scope: 'col' }, '匹配依据'),
              React.createElement('th', { scope: 'col' }, '状态'),
            ),
          ),
          React.createElement.apply(React, ['tbody', null].concat(tableRows)),
        ),
        view.rows.length === 0
          ? React.createElement('p', { className: 'p2p-hint' }, '没有符合条件的字段。')
          : null,
      )

      var pagination = React.createElement('div', { className: 'p2p-pagination' },
        React.createElement('span', null, '共 ' + view.total + ' 个字段 · 第 ' + view.page + ' / ' + view.pages + ' 页'),
        React.createElement('span', null,
          React.createElement('button', {
            className: 'p2p-textbtn',
            disabled: view.page <= 1,
            onClick: function () { actions.onPage(view.page - 1) },
          }, '上一页'),
          React.createElement('button', {
            className: 'p2p-textbtn',
            disabled: view.page >= view.pages,
            onClick: function () { actions.onPage(view.page + 1) },
          }, '下一页'),
        ),
      )

      return React.createElement('div', { className: 'p2p-panel', 'data-kind': model.kind },
        viewTabs, rerunWarnBanner(), header, draftBar, applyBanner, reserved, legend, tabBar, toolbar, table, pagination)
    }

    /**
     * #8 替换确认卡（纯函数组件）：挂起时列出「谁的归属会变成未映射」与
     * 两步说明，确认/取消两键；idle 渲染 null（不占全局面板层）。
     * @param props - {replace: 快照, actions: {onConfirm, onCancel}}
     */
    function ReplaceConfirmCard(props) {
      var replace = props && props.replace
      var actions = (props && props.actions) || {}
      if (replace === null || typeof replace !== 'object' || replace.status !== 'pending') return null
      var victim = replace.victim
      return React.createElement('div', { className: 'p2p-replace-card', 'data-replace': 'confirm' },
        React.createElement('strong', null, '替换确认：「' + replace.option.system + '」已被占用'),
        React.createElement('span', null,
          '将 ', React.createElement('span', { className: 'p2p-mono' }, replace.row.field), ' 判给「' + replace.option.system
          + '」，以下原始字段的归属会先被清除（变为未映射）：'),
        React.createElement('div', { className: 'p2p-replace-victim' },
          React.createElement('span', null,
            React.createElement('span', { className: 'p2p-mono' }, victim.field),
            '（子规则 ' + victim.subrule + '）'),
          React.createElement('span', { className: 'p2p-mono' }, '当前：' + replace.option.system)),
        React.createElement('span', { className: 'p2p-replace-hint' },
          '确认后自动执行两步（先清除占用者、再设新目标）并进入草稿；点「应用草稿」时落盘。取消则草稿与产物均不变。'),
        React.createElement('div', { className: 'p2p-replace-actions' },
          React.createElement('button', {
            className: 'p2p-textbtn',
            onClick: function () { if (actions.onCancel) actions.onCancel() },
          }, '取消（草稿不变）'),
          React.createElement('button', {
            className: 'p2p-replace-confirm',
            onClick: function () { if (actions.onConfirm) actions.onConfirm() },
          }, '确认替换')),
      )
    }

    /** 确认卡的宿主挂载形态：订阅替换状态，接线确认/取消。 */
    function ReplaceConfirmOverlay() {
      var replace = React.useSyncExternalStore(subscribeReplace, getReplaceSnapshot)
      return React.createElement(ReplaceConfirmCard, {
        replace: replace,
        actions: { onConfirm: confirmReplace, onCancel: cancelReplace },
      })
    }

    /**
     * 模态容器（#12：点展开置顶弹出，替代对话下方停靠面板）：订阅 store 里的
     * 表模型、草稿状态与行内编辑态，持有查询界面状态，接线回调。没有表可展示
     * 时返回 null（overlay 条目空占位不渲染）。背景点击忽略（防误触丢焦点）；
     * Esc 渐进关闭——行内编辑打开时先让编辑行自己的 Esc 处理关编辑行，再按
     * 才关模态。关闭只收起视图：草稿在 host 服务按基准键控保留，重开展开
     * 即拿回同一版本（跨刷新恢复契约）。
     */
    function TableModalPanel() {
      // hooks 必须先于任何提前返回
      var model = React.useSyncExternalStore(subscribeTable, getTableSnapshot)
      var draft = React.useSyncExternalStore(subscribeDraft, getDraftSnapshot)
      var editing = React.useSyncExternalStore(subscribeEditing, getEditingSnapshot)
      var apply = React.useSyncExternalStore(subscribeApply, getApplySnapshot)
      // #9：面板挂载即拉一次探测结论（host 有进程缓存，成本是一次 RPC）。
      React.useEffect(function () { refreshEnv() }, [])
      // #12：Esc 渐进关闭（挂在 document 上——焦点在不在面板内都成立）
      React.useEffect(function () {
        var handler = function (event) {
          if (event.key !== 'Escape') return
          var editingRow = editingStore.get().editing
          var editingEvent = eventEditingStore.get().eventEditing
          if (editingRow !== null && editingRow !== undefined) return
          if (editingEvent !== null && editingEvent !== undefined) return
          closeTable()
        }
        document.addEventListener('keydown', handler)
        return function () { document.removeEventListener('keydown', handler) }
      }, [])
      var env = React.useSyncExternalStore(subscribeEnv, getEnvSnapshot)
      var eventEditing = React.useSyncExternalStore(subscribeEventEditing, getEventEditingSnapshot)
      var statePair = React.useState({ subrule: '', search: '', status: '', page: 1, view: 'fields' })
      var ui = statePair[0]
      var setUi = statePair[1]
      if (model === null || !isModel(model)) return null

      var withPage = function (patch) { setUi(Object.assign({}, ui, patch, { page: patch.page !== undefined ? patch.page : (patch.subrule !== undefined || patch.search !== undefined || patch.status !== undefined ? 1 : ui.page) })) }
      var basis = model.basis
      var editable = hasDraft(draft) && basis !== undefined
      // 查询态（useState）与编辑态（模块级 store，openTable 重置）合并成
      // ReviewTableBody 的 ui —— 编辑态模块级化是 openTable 换模型清残留的手段。
      var uiFull = Object.assign({}, ui, editing, eventEditing)

      var tableBody = React.createElement(ReviewTableBody, {
        model: model,
        ui: uiFull,
        draft: draft,
        apply: apply,
        env: env,
        actions: {
          onSubrule: function (name) { withPage({ subrule: name }) },
          onSearch: function (value) { withPage({ search: value }) },
          onStatus: function (value) { withPage({ status: value }) },
          onPage: function (page) { setUi(Object.assign({}, ui, { page: page })) },
          onClose: function () { closeTable() },
          // #10：视图页签 / 事件编辑 / 事件选名
          onSwitchView: function (view) { withPage({ view: view }) },
          onGotoEvents: function () { withPage({ view: 'events' }) },
          onEventEditRow: function (subrule) { setEventEditing({ eventEditing: subrule, eventQuery: '' }) },
          onEventQuery: function (value) { setEventEditing({ eventQuery: value }) },
          onPickEvent: function (subrule, eventName, prevEventName) {
            if (editable) pickEventName(basis, subrule, eventName, prevEventName)
          },
          onEditRow: function (rowKey) { setEditing({ editing: rowKey, editQuery: '' }) },
          onEditQuery: function (value) { setEditing({ editQuery: value }) },
          onPickStandard: function (row, option) {
            setEditing({ editing: null, editQuery: '' })
            if (editable) pickStandard(basis, model, draft.ops, row, option)
          },
          onClearRow: function (row) {
            if (editable) editDraftOp(basis, { subrule: row.subrule, field: row.field, action: 'clear' })
          },
          onDiscard: function () {
            if (editable) discardDraft(basis)
          },
          onApply: function () {
            if (editable) applyDraft(basis)
          },
          onDismissApply: function () { resetApply() },
        },
      })
      // #12 模态壳：遮罩 + 居中对话框；背景点击无处理（忽略，防误触丢焦点），
      // 关闭走面板头「收起」或 Esc。ReviewTableBody 的 .p2p-panel 原样进壳。
      return React.createElement('div', { className: 'p2p-modal-backdrop' },
        React.createElement('div', { className: 'p2p-modal', role: 'dialog', 'aria-label': model.title },
          React.createElement('div', { className: 'p2p-modal-body' }, tableBody)),
      )
    }

    module.exports = {
      name: 'parser2plugin-client',
      inject: ['slots'],
      apply: function (ctx) {
        rpcCtx = ctx
        injectStyle()
        // inject 等该 slot 的声明出现再注册；声明撤掉时会自动跟着撤。
        // #13 inject 供 sessionId（会话级记忆键）：官方 0.2.2 线由 ui-session
        // 的标准件送达，0.1.2 线与 e2e bench（不挂 ui-session）靠这里补——
        // 两路同值，谁在都行（deck 同款姿势）。
        ctx.slots.inject(SLOT, function () {
          return ctx.slots.register(
            { name: SLOT, key: TOOL_NAME, inject: function (sessionId) { return { sessionId: sessionId } } },
            MappingReviewPanel,
          )
        })
        // #13 输入区胶囊（conversation.input.dock，会话作用域 list）：本会话有
        // 确认表时常驻输入框上方——折叠埋不掉的被动入口（deck 同款 seat）。
        ctx.slots.inject('conversation.input.dock', function () {
          return ctx.slots.register(
            { name: 'conversation.input.dock', id: 'parser-mapping-dock', order: 10, inject: function (sessionId) { return { sessionId: sessionId } } },
            MappingDockPill,
          )
        })
        // #13 原生右栏页签注册：三条路到服务，一条注册体（once 守卫防竞速双注册）。
        // ① ctx.inject 等服务出现（0.2.2 线宿主的标准等待姿势）
        // ② 立即试一次（服务已在位的宿主形态）
        // ③ 轮询兜底：真机 0.1.2-rc.1 的 client ctx **没有 ctx.inject**（deck
        //    源码「老宿主没有 ctx.inject」分支同款形态）——①整段静默跳过就是
        //    右栏「+」引导页无条目的根因（真机第二轮验证发现）。每秒一次、
        //    最多 10 次；unref 不阻塞 Node 事件循环退出（快速层频繁 apply）。
        // 注册体挂 owner 的 effect 生命周期（卸载/HMR 不残留悬空页签）；
        // 排障：F12 控制台输入 __P2P_TAB__ 看 attempts/registered/via/hasInject。
        sidebarTabRegistered = false
        if (typeof ctx.inject === 'function') {
          if (TAB_DEBUG) TAB_DEBUG.hasInject = 'yes'
          ctx.inject(['sidebarRightTabs'], function (scope) {
            registerSidebarTabOnce(scope, ctx, 'inject')
          })
        } else if (TAB_DEBUG) {
          TAB_DEBUG.hasInject = 'no'
        }
        if (!registerSidebarTabOnce(ctx, ctx, 'direct')) {
          var tabPollTries = 0
          var tabPollTimer = setInterval(function () {
            tabPollTries += 1
            if (registerSidebarTabOnce(ctx, ctx, 'poll') || tabPollTries >= 10) clearInterval(tabPollTimer)
          }, 1000)
          if (typeof tabPollTimer.unref === 'function') tabPollTimer.unref()
        }
        // #13 better-sidebar 注册（0.1.2 线真机的实际右栏）：服务由
        // dsh-better-sidebar 真实 provide（与原生 sidebarRightTabs 的死等不同，
        // ctx.inject 回调会醒）。三路同款：inject / 直连 / 轮询兜底。
        // 0.2.x 线宿主未装 better-sidebar 时三路自然全空，原生路接管。
        betterTabRegistered = false
        if (typeof ctx.inject === 'function') {
          ctx.inject(['betterSidebar'], function (scope) {
            registerBetterSidebarTabOnce(scope, ctx, 'inject')
          })
        }
        if (!registerBetterSidebarTabOnce(ctx, ctx, 'direct')) {
          var bsPollTries = 0
          var bsPollTimer = setInterval(function () {
            bsPollTries += 1
            if (registerBetterSidebarTabOnce(ctx, ctx, 'poll') || bsPollTries >= 10) clearInterval(bsPollTimer)
          }, 1000)
          if (typeof bsPollTimer.unref === 'function') bsPollTimer.unref()
        }
        // #12 模态宽面板：全局面板层（shell.overlay）的置顶对话框（点展开
        // 弹出；没有表可展示时返回 null，不占位）。
        ctx.slots.inject('shell.overlay', function () {
          return ctx.slots.register(
            { name: 'shell.overlay', id: 'parser-mapping-table-modal', order: 101 },
            TableModalPanel,
          )
        })
        // #8 替换确认卡：全局面板层（规格「替换确认走全局面板层」）。
        // 该层 click-through、条目自开指针事件——非阻塞确认卡（idle 时
        // 渲染 null，不占位、不顶替宿主既有条目）。
        ctx.slots.inject('shell.overlay', function () {
          return ctx.slots.register(
            { name: 'shell.overlay', id: 'parser-mapping-replace-confirm', order: 100 },
            ReplaceConfirmOverlay,
          )
        })
      },
      // 供 node --test 的 stub 环境直接驱动（真实宿主不消费这个键）。
      // store 快照/订阅是「点展开 → 宽面板拿到表模型」的行为契约在无 DOM 环境
      // 下的最小观测点；ReviewTableBody 渲染的是面板可见文本本身。真正的端到
      // 端断言（真实 slot 机制 + 真实 React 渲染 + 真实脚本落盘）住在
      // test/e2e/（#11 seam：SlotTestRuntime + 官方三包挂载），这里的观测点
      // 是它的快速单元层。
      __testables: {
        openTable: openTable,
        closeTable: closeTable,
        getTableSnapshot: getTableSnapshot,
        subscribeTable: subscribeTable,
        isModel: isModel,
        ReviewTableBody: ReviewTableBody,
        evidenceText: evidenceText,
        matchStandard: matchStandard,
        changedCount: changedCount,
        editDraftOp: editDraftOp,
        discardDraft: discardDraft,
        getDraftSnapshot: getDraftSnapshot,
        subscribeDraft: subscribeDraft,
        applyDraft: applyDraft,
        resetApply: resetApply,
        getApplySnapshot: getApplySnapshot,
        subscribeApply: subscribeApply,
        // #8：占用镜像 / 替换确认流 / 确认卡
        occupancyOf: occupancyOf,
        conflictOf: conflictOf,
        pickStandard: pickStandard,
        confirmReplace: confirmReplace,
        cancelReplace: cancelReplace,
        getReplaceSnapshot: getReplaceSnapshot,
        subscribeReplace: subscribeReplace,
        ReplaceConfirmCard: ReplaceConfirmCard,
        // #9：环境状态 / 降级命令复制
        refreshEnv: refreshEnv,
        getEnvSnapshot: getEnvSnapshot,
        subscribeEnv: subscribeEnv,
        EnvChip: EnvChip,
        copyText: copyText,
        // #10：事件标注编辑 / 事件标注页签 / 事件选名
        setEventEditing: setEventEditing,
        getEventEditingSnapshot: getEventEditingSnapshot,
        subscribeEventEditing: subscribeEventEditing,
        pickEventName: pickEventName,
        effectiveEventName: effectiveEventName,
        eventChangedCount: eventChangedCount,
        eventLevelOf: eventLevelOf,
        EventTableBody: EventTableBody,
        // #13：会话级表记忆 / 右栏直达 / 常量
        TAB_KIND: TAB_KIND,
        rememberSessionModel: rememberSessionModel,
        getSessionModel: getSessionModel,
        subscribeSessionModels: subscribeSessionModels,
        getSessionModelsSnapshot: getSessionModelsSnapshot,
        revealSidebarTab: revealSidebarTab,
        resetForTest: resetForTest,
        MappingDockPill: MappingDockPill,
        MappingSidebarTab: MappingSidebarTab,
        TAB_ID: TAB_ID,
      },
    }

    return module.exports
  },
})
