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

    /**
     * 从结果里取出 presentationMeta 存下的那份结构化事实。
     * 校验不过就返回 null——调用方据此退回最小一行，绝不抛异常
     * （keyed 视图抛异常会让整行消失，比退化难看得多）。
     * @param block - settled 的 ToolCallBlock
     * @returns {{title:string,note:string,status:string,rowCount:number}|null}
     */
    function readMeta(block) {
      var meta = block.meta
      if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) return null
      if (typeof meta.title !== 'string') return null
      return {
        title: meta.title,
        note: typeof meta.note === 'string' ? meta.note : '',
        status: typeof meta.status === 'string' ? meta.status : '',
        rowCount: typeof meta.rowCount === 'number' ? meta.rowCount : 0,
      }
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
     * keyed slot 里的那一块面板。props 来自 ToolCallOwnerProps 加会话标准套件；
     * 这里只用到 callId / toolName / block —— 骨架版不需要会话状态。
     * @param props - ToolCallViewProps
     * @returns React 元素
     */
    function MappingReviewPanel(props) {
      var state = stateOf(props.block)
      var meta = state === 'running' || state === null ? null : readMeta(props.block)

      if (meta === null) {
        // meta 缺失/不合法：头部用 prop 里的工具名（面板标题的正式家在 host 半
        // reviewValue 的 title，这里不重复硬编码），正文退回结果文本。
        return Card({
          callId: props.callId,
          state: state,
          title: props.toolName,
          children: [React.createElement(
            'div',
            { className: 'p2p-note' },
            state === 'running'
              ? '正在打开…'
              : textOf(props.block === null || props.block === undefined ? undefined : props.block.content),
          )],
        })
      }

      var foot = (meta.status === '' ? '' : 'status=' + meta.status + ' · ')
        + (meta.rowCount === 0 ? '骨架版：还没有映射行' : String(meta.rowCount) + ' 行')
      return Card({
        callId: props.callId,
        state: state,
        title: meta.title,
        children: [
          meta.note === '' ? null : React.createElement('div', { className: 'p2p-note' }, meta.note),
          React.createElement('div', { className: 'p2p-foot' }, foot),
        ],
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
      },
    }

    return module.exports
  },
})
