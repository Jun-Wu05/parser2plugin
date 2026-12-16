/**
 * #3 的端到端 seam：工具定义与工具视图两半必须对得上。
 *
 * 这条 seam 是"调用工具 → 面板出现"的最小可验证形状，不需要浏览器：
 * 1. host 半注册出 `parser_mapping_review`，execute 回规范值，presentationMeta 把它
 *    压成面板能吃的结构化事实；
 * 2. client 半在 `tool.call.toolview` 里用**同一个**工具名定址，组件只吃那份事实；
 * 3. 两半的工具名必须逐字相等——写错的话宿主不报错、只是永不命中，所以这里钉死。
 *
 * 为什么零依赖（node --test 而不是 vitest）：#3 只打通路，构建工具链归 #4 与 #9。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

import * as host from '../lib/index.js'

const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

// ---------------------------------------------------------------- host 半

/** 假宿主：把工具注册与技能提供方注册都收下来。 */
function makeHostCtx() {
  const registered = []
  const providers = []
  return {
    registered,
    providers,
    ctx: {
      tools: { register: (definition) => { registered.push(definition) } },
      skills: { registerProvider: (create) => { providers.push(create({})); return () => {} } },
    },
  }
}

test('包声明与插件身份一致', () => {
  assert.equal(host.name, packageJson.name)
  assert.deepEqual(host.inject, ['tools', 'skills'])
  assert.equal(packageJson.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(packageJson.dsh.client.platform, 'web')
  assert.equal(packageJson.exports['./client'], './lib/client.js')
})

test('apply 注册出唯一一个工具，名字是 parser_mapping_review', () => {
  const { registered, ctx } = makeHostCtx()
  host.apply(ctx)

  assert.equal(registered.length, 1)
  assert.equal(registered[0].name, host.TOOL_NAME)
  assert.equal(host.TOOL_NAME, 'parser_mapping_review')
  assert.equal(typeof registered[0].description, 'string')
  assert.ok(registered[0].description.length > 0)
})

test('工具服务缺失时大声失败，不静默跳过', () => {
  assert.throws(() => host.apply({}), /工具服务不在/)
  assert.throws(() => host.apply(undefined), /工具服务不在/)
})

test('execute 回的规范值与 output.schema 对得上', async () => {
  const { registered, ctx } = makeHostCtx()
  host.apply(ctx)
  const tool = registered[0]
  const schema = tool.output.schema

  for (const args of [{ note: '张三的样例' }, {}, null]) {
    const value = await tool.execute(args)
    assert.deepEqual(Object.keys(value).sort(), Object.keys(schema.properties).sort(), '不得多字段也不得少字段')
    for (const key of schema.required) {
      assert.ok(key in value, `缺必填字段 ${key}`)
    }
    assert.equal(typeof value.status, 'string')
    assert.equal(typeof value.title, 'string')
    assert.equal(typeof value.note, 'string')
    assert.ok(Array.isArray(value.rows))
  }

  const withNote = await tool.execute({ note: '张三的样例' })
  assert.equal(withNote.note, '张三的样例')

  const noNote = await tool.execute({})
  assert.equal(noNote.note, '', '缺 note 时应当是空串，不是 undefined 也不是字符串 "undefined"')
})

test('render 产出模型可见文本，presentationMeta 产出面板吃的结构化事实', async () => {
  const { registered, ctx } = makeHostCtx()
  host.apply(ctx)
  const tool = registered[0]
  const args = { note: '张三的样例' }
  const value = await tool.execute(args)

  const rendered = tool.output.render(args, value)
  assert.ok(Array.isArray(rendered))
  assert.equal(rendered[0].type, 'text')
  assert.match(rendered[0].text, /张三的样例/)

  const meta = tool.output.presentationMeta(args, value)
  assert.deepEqual(meta, { status: 'placeholder', title: '标准字段映射表', note: '张三的样例', rowCount: 0 })
})

// -------------------------------------------------------------- client 半

// client bundle 执行时只登记工厂；这里接住它。
const loads = []
globalThis.window = { __ModuleLoader__: { load: (registration) => { loads.push(registration) } } }
await import('../lib/client.js')

const ReactStub = {
  createElement(type, props, ...children) {
    return { type, props: props ?? {}, children: children.flat() }
  },
}

/** 只认 react；别的 require 都是构建期的 externals 漂移，应当当场炸。 */
function fakeRequire(specifier) {
  if (specifier === 'react') return ReactStub
  throw new Error(`client bundle 要求了不该要的模块：${specifier}`)
}

/** 把 stub 树里的文本压平，方便断言"面板上看得见什么"。 */
function flattenText(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(flattenText).join('')
  return flattenText(node.children)
}

/** 假 client 上下文：记下 inject 的键与 register 的每一次注册。 */
function makeClientCtx() {
  const state = { injectedKeys: [], registrations: [] }
  const ctx = {
    slots: {
      inject(key, callback) {
        state.injectedKeys.push(key)
        return callback()
      },
      register(options, component) {
        state.registrations.push({ options, component })
        return () => {}
      },
    },
  }
  return { state, ctx }
}

function loadClient() {
  assert.equal(loads.length, 1, 'client bundle 应当只登记一次工厂')
  const registration = loads[0]
  return { registration, exports: registration.factory(fakeRequire) }
}

test('client bundle 以自己的包名登记工厂', () => {
  const { registration } = loadClient()
  assert.equal(registration.id, packageJson.name, 'ModuleLoader 的 id 必须逐字等于 package.json 的 name')
})

test('client 半在 tool.call.toolview 里用同一个工具名定址', () => {
  const { exports: clientExports } = loadClient()
  assert.deepEqual(clientExports.inject, ['slots'])

  const { state, ctx } = makeClientCtx()
  clientExports.apply(ctx)

  assert.deepEqual(state.injectedKeys, ['tool.call.toolview'])
  assert.equal(state.registrations.length, 1)
  assert.deepEqual(state.registrations[0].options, {
    name: 'tool.call.toolview',
    key: host.TOOL_NAME,
  })
})

/** 拿注册出来的那个组件。 */
function panel() {
  const { exports: clientExports } = loadClient()
  const { state, ctx } = makeClientCtx()
  clientExports.apply(ctx)
  return state.registrations[0].component
}

test('面板渲染出 presentationMeta 里的事实（含 status）', () => {
  const Panel = panel()
  const tree = Panel({
    callId: 'c1',
    toolName: host.TOOL_NAME,
    block: {
      kind: 'tool-result',
      callId: 'c1',
      content: [],
      isError: false,
      meta: { status: 'placeholder', title: '标准字段映射表', note: '张三的样例', rowCount: 0 },
    },
  })
  const text = flattenText(tree)
  assert.match(text, /标准字段映射表/)
  assert.match(text, /张三的样例/)
  assert.match(text, /骨架版/)
  assert.match(text, /status=placeholder/)
  assert.equal(tree.props['data-state'], 'ok')
})

test('运行中（还没有 kind）显示进行中', () => {
  const Panel = panel()
  const tree = Panel({
    callId: 'c2',
    toolName: host.TOOL_NAME,
    block: { callId: 'c2', name: host.TOOL_NAME, argsRaw: '{}', turn: 1, step: 1, time: 0, subCalls: [] },
  })
  const text = flattenText(tree)
  assert.match(text, /进行中/)
  assert.match(text, /正在打开/)
  assert.equal(tree.props['data-state'], 'running')
})

test('meta 不合法时退回最小一行，绝不抛异常', () => {
  const Panel = panel()
  for (const meta of [undefined, null, 'con', [], { title: 42 }]) {
    const tree = Panel({
      callId: 'c3',
      toolName: host.TOOL_NAME,
      block: {
        kind: 'tool-result',
        callId: 'c3',
        content: [{ type: 'text', text: '服务端给的一句话' }],
        isError: false,
        meta,
      },
    })
    const text = flattenText(tree)
    assert.match(text, /服务端给的一句话/)
    assert.equal(tree.props['data-state'], 'ok')
  }
})

test('block 缺失或畸形时头部退回工具名，不抛异常', () => {
  const Panel = panel()
  for (const block of [null, undefined, 'x', 42]) {
    const tree = Panel({ callId: 'c6', toolName: host.TOOL_NAME, block })
    assert.equal(tree.props['data-state'], undefined, '连状态都判断不了时不显示徽标')
    assert.match(flattenText(tree), new RegExp(host.TOOL_NAME))
  }
})

test('失败与被中断各自有状态，不再冒充成功', () => {
  const Panel = panel()
  const failed = Panel({
    callId: 'c4',
    toolName: host.TOOL_NAME,
    block: {
      kind: 'tool-result',
      callId: 'c4',
      content: [{ type: 'text', text: '炸了' }],
      isError: true,
      error: { name: 'ToolCallError', code: 'internal' },
    },
  })
  assert.equal(failed.props['data-state'], 'error')
  assert.match(flattenText(failed), /失败/)

  const stopped = Panel({
    callId: 'c5',
    toolName: host.TOOL_NAME,
    block: {
      kind: 'tool-result',
      callId: 'c5',
      content: [],
      isError: true,
      error: { name: 'ToolCallError', code: 'interrupted' },
    },
  })
  assert.equal(stopped.props['data-state'], 'stopped')
  assert.match(flattenText(stopped), /已中断/)
})
