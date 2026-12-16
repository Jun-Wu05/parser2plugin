window.__ModuleLoader__.load({
  id: 'parser2plugin',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports

    // React 必须走宿主的基线模块表（require 命中 platform seed），
    // 自己打包会得到第二份 React，hooks 会崩。
    var React = require('react')

    var PLUGIN_ID = 'parser2plugin'
    var CSS_ID = PLUGIN_ID + '/lib/client.js'
    var SLOT = 'tool.call.toolview'
    // 宽面板落点：对话下方可展开的停靠区（list 型，规格既定决策）。
    var DOCK_SLOT = 'conversation.composer.dock'
    // 这个 key 必须与 host 半（lib/index.js 的 TOOL_NAME）逐字一致——写错不报错、
    // 只是永不命中。两半分属不同 bundle 无法共享常量，靠 test/plugin.test.mjs 钉死。
    var TOOL_NAME = 'parser_mapping_review'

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
      '.p2p-panel{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1,transparent);color:var(--dsw-alias-label-primary)}',
      '.p2p-panel-head{display:flex;align-items:baseline;justify-content:space-between;gap:8px}',
      '.p2p-panel-head small{margin-left:8px;font-weight:400;opacity:.7}',
      '.p2p-textbtn{padding:2px 8px;font-size:12px;border:none;background:transparent;color:var(--dsw-alias-label-secondary,inherit);cursor:pointer}',
      '.p2p-textbtn:hover:not(:disabled){color:var(--dsw-alias-label-primary)}',
      '.p2p-textbtn:disabled{opacity:.4;cursor:default}',
      '.p2p-legend summary,.p2p-more summary{cursor:pointer;font-size:12px;color:var(--dsw-alias-label-secondary,inherit)}',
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
    // 表模型展示状态：卡片点「展开」→ 宽面板（conversation.composer.dock）读取。
    // 只活在 client bundle 的内存里；历史会话回放时 meta 自带完整模型（只读快
    // 照），随时可以再展开，不依赖任何 host 服务。
    var tableState = { model: null }
    var tableListeners = []

    function notifyTable() {
      for (var i = 0; i < tableListeners.length; i++) tableListeners[i]()
    }

    function openTable(model) {
      tableState.model = model
      notifyTable()
    }

    function closeTable() {
      tableState.model = null
      notifyTable()
    }

    function subscribeTable(listener) {
      tableListeners.push(listener)
      return function () {
        var index = tableListeners.indexOf(listener)
        if (index !== -1) tableListeners.splice(index, 1)
      }
    }

    function getTableSnapshot() {
      return tableState.model
    }

    /** 宽面板每页行数（#5 验收：分页浏览，字段再多也不撑爆面板）。 */
    var PAGE_SIZE = 20

    // ------------------------------------------------------------- 文案与图例

    /** 样例来源白话（与技能值画像的 source 值域一致）。 */
    var SOURCE_LABEL = { excel: '全量日志扫描', sample: '白板样本', config_preview: '配置预览' }

    /** 状态白话（两态，票 #5 定案）。 */
    var STATUS_LABEL = { mapped: '已映射', unmatched: '未匹配' }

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
        { className: 'p2p-head' },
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

      if (meta === null) {
        // meta 缺失/不合法：头部用 prop 里的工具名（面板标题的正式家在 host 半
        // 的 title，这里不重复硬编码），正文退回结果文本。
        return Card({
          callId: props.callId,
          state: state,
          title: props.toolName,
          children: [React.createElement(
            'div',
            { className: 'p2p-note' },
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
            { className: 'p2p-note' },
            textOf(block === null || block === undefined ? undefined : block.content),
          ),
          React.createElement(
            'button',
            { className: 'p2p-expand', onClick: function () { openTable(meta) } },
            '展开表格',
          ),
        ],
      })
    }

    // ------------------------------------------------------------------
    // 宽面板（conversation.composer.dock）：只读表 + 图例 + 查询控件。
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
     * 宽面板展示体（纯函数组件）。
     * @param props - {model, ui, actions}；ui 见 applyQuery，actions 见容器。
     */
    function ReviewTableBody(props) {
      var model = props.model
      var ui = props.ui || {}
      var actions = props.actions || {}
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
        return React.createElement('tr', { key: row.subrule + '|' + row.field, 'data-field': row.field },
          React.createElement('td', null,
            React.createElement('span', { className: 'p2p-mono', title: row.field }, row.field)),
          React.createElement('td', null, SampleCell(row.samples)),
          React.createElement('td', null, row.standard === '' ? '未匹配' : row.standard),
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
        header, legend, tabBar, toolbar, table, pagination)
    }

    /**
     * dock 容器：订阅 store 里的表模型，持有查询界面状态，接线回调。
     * 没有表可展示时返回 null（list 型 dock 的空占位不渲染）。
     */
    function MappingDockPanel() {
      // hooks 必须先于任何提前返回
      var model = React.useSyncExternalStore(subscribeTable, getTableSnapshot)
      var statePair = React.useState({ subrule: '', search: '', status: '', page: 1 })
      var ui = statePair[0]
      var setUi = statePair[1]
      if (model === null || !isModel(model)) return null
      return React.createElement(ReviewTableBody, {
        model: model,
        ui: ui,
        actions: {
          onSubrule: function (name) { setUi({ subrule: name, search: ui.search, status: ui.status, page: 1 }) },
          onSearch: function (value) { setUi({ subrule: ui.subrule, search: value, status: ui.status, page: 1 }) },
          onStatus: function (value) { setUi({ subrule: ui.subrule, search: ui.search, status: value, page: 1 }) },
          onPage: function (page) { setUi({ subrule: ui.subrule, search: ui.search, status: ui.status, page: page }) },
          onClose: function () { closeTable() },
        },
      })
    }

    module.exports = {
      name: 'parser2plugin-client',
      inject: ['slots'],
      apply: function (ctx) {
        injectStyle()
        // inject 等该 slot 的声明出现再注册；声明撤掉时会自动跟着撤。
        ctx.slots.inject(SLOT, function () {
          return ctx.slots.register(
            { name: SLOT, key: TOOL_NAME },
            MappingReviewPanel,
          )
        })
        // 宽面板：list 型 dock 的一个增量成员（没有表可展示时返回 null，不占位）。
        ctx.slots.inject(DOCK_SLOT, function () {
          return ctx.slots.register(
            { name: DOCK_SLOT, id: 'parser-mapping-review', order: 100 },
            MappingDockPanel,
          )
        })
      },
      // 供 node --test 的 stub 环境直接驱动（真实宿主不消费这个键）。
      // store 快照/订阅是「点展开 → 宽面板拿到表模型」的行为契约在无 DOM 环境
      // 下的最小观测点；ReviewTableBody 渲染的是面板可见文本本身。#11 的客户
      // 端测试运行时 seam 落地后，这里应收敛为真正的端到端断言。
      __testables: {
        openTable: openTable,
        closeTable: closeTable,
        getTableSnapshot: getTableSnapshot,
        subscribeTable: subscribeTable,
        isModel: isModel,
        ReviewTableBody: ReviewTableBody,
        evidenceText: evidenceText,
      },
    }

    return module.exports
  },
})
