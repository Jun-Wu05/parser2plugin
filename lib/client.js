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

    /**
     * running 还是 settled：settled 才有 kind 字段。
     * @param block - ToolCallOwnerProps.block
     * @returns 行状态
     */
    function stateOf(block) {
      if (!('kind' in block)) return 'running'
      if (block.error !== null && block.error !== undefined && block.error.code === 'interrupted') return 'stopped'
      return block.isError ? 'error' : 'ok'
    }

    /**
     * 从结果里取出 presentationMeta 存下的那份结构化事实。
     * 校验不过就返回 null——调用方据此退回最小一行，绝不抛异常
     * （keyed 视图抛异常会让整行消失，比退化难看得多）。
     * @param block - settled 的 ToolCallBlock
     * @returns {{title:string,note:string,rowCount:number}|null}
     */
    function readMeta(block) {
      var meta = block.meta
      if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) return null
      if (typeof meta.title !== 'string') return null
      return {
        title: meta.title,
        note: typeof meta.note === 'string' ? meta.note : '',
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

    var STATE_LABEL = { running: '进行中', ok: '完成', error: '失败', stopped: '已中断' }

    /**
     * keyed slot 里的那一块面板。props 来自 ToolCallOwnerProps 加会话标准套件；
     * 这里只用到 callId / toolName / block —— 骨架版不需要会话状态。
     * @param props - ToolCallViewProps
     * @returns React 元素
     */
    function MappingReviewPanel(props) {
      var block = props.block
      var state = stateOf(block)
      var meta = state === 'running' ? null : readMeta(block)

      if (meta === null) {
        var fallbackText = state === 'running' ? '正在打开…' : textOf(block.content)
        return React.createElement(
          'div',
          { className: 'p2p-card', 'data-call-id': props.callId, 'data-state': state },
          React.createElement(
            'div',
            { className: 'p2p-head' },
            '标准字段映射表',
            React.createElement('span', { className: 'p2p-state' }, STATE_LABEL[state]),
          ),
          React.createElement('div', { className: 'p2p-note' }, fallbackText),
        )
      }

      return React.createElement(
        'div',
        { className: 'p2p-card', 'data-call-id': props.callId, 'data-state': state },
        React.createElement(
          'div',
          { className: 'p2p-head' },
          meta.title,
          React.createElement('span', { className: 'p2p-state' }, STATE_LABEL[state]),
        ),
        meta.note === '' ? null : React.createElement('div', { className: 'p2p-note' }, meta.note),
        React.createElement(
          'div',
          { className: 'p2p-foot' },
          meta.rowCount === 0 ? '骨架版：还没有映射行' : meta.rowCount + ' 行',
        ),
      )
    }

    module.exports = {
      name: 'parser2plugin-client',
      inject: ['slots'],
      apply: function (ctx) {
        injectStyle()
        // inject 等该 slot 的声明出现再注册；声明撤掉时会自动跟着撤。
        ctx.slots.inject(SLOT, function () {
          return ctx.slots.register(
            { name: SLOT, key: 'parser_mapping_review' },
            MappingReviewPanel,
          )
        })
      },
    }

    return module.exports
  },
})
