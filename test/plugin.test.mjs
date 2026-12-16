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
import { fileURLToPath } from 'node:url'

import * as host from '../lib/index.js'
import { fixtureArgs } from './fixtures/mapping/args.mjs'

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

/** #5 定案的工具入参：两份技能产物路径 + kind（共享 helper，与 mapping-review 测试同源）。 */

test('execute 回的规范值与 output.schema 对得上，缺参/坏参大声报错', async () => {
  const { registered, ctx } = makeHostCtx()
  host.apply(ctx)
  const tool = registered[0]
  const schema = tool.output.schema

  const value = await tool.execute(fixtureArgs())
  assert.deepEqual(Object.keys(value).sort(), Object.keys(schema.properties).sort(), '不得多字段也不得少字段')
  for (const key of schema.required) {
    assert.ok(key in value, `缺必填字段 ${key}`)
  }
  assert.equal(typeof value.status, 'string')
  assert.equal(typeof value.title, 'string')
  assert.ok(Array.isArray(value.rows))
  assert.ok(Array.isArray(value.subrules))
  assert.ok(value.summary && typeof value.summary.total === 'number')

  // 缺参/坏参：大声失败，不静默猜
  await assert.rejects(() => tool.execute({}), /mapped/)
  await assert.rejects(() => tool.execute({ mapped: 'x.json', candidates: 'y.json' }), /kind/)
  await assert.rejects(() => tool.execute({ ...fixtureArgs(), kind: '别的' }), /kind/)
  await assert.rejects(() => tool.execute({ ...fixtureArgs(), mapped: fileURLToPath(new URL('fixtures/mapping/不存在.json', import.meta.url)) }), /读不到/)
})

test('render 产出模型可见摘要，presentationMeta 与表模型同体', async () => {
  const { registered, ctx } = makeHostCtx()
  host.apply(ctx)
  const tool = registered[0]
  const args = fixtureArgs()
  const value = await tool.execute(args)

  const rendered = tool.output.render(args, value)
  assert.ok(Array.isArray(rendered))
  assert.equal(rendered[0].type, 'text')
  assert.match(rendered[0].text, /标准字段映射表/)
  assert.match(rendered[0].text, /未匹配 2/)

  // 宽面板吃的结构化事实就是表模型本身（历史会话回放只靠这一份）
  const meta = tool.output.presentationMeta(args, value)
  assert.deepEqual(meta, value)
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

// 真实宿主只执行一次工厂；这里同样缓存，保证卡片/面板/store 是同一份闭包实例。
const clientModule = { value: null }

function loadClient() {
  assert.equal(loads.length, 1, 'client bundle 应当只登记一次工厂')
  if (clientModule.value === null) {
    const registration = loads[0]
    clientModule.value = { registration, exports: registration.factory(fakeRequire) }
  }
  return clientModule.value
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

  // 注入键：工具视图 + 宽面板停靠区（dock 细节另有专测）
  assert.deepEqual(state.injectedKeys.sort(), ['conversation.composer.dock', 'tool.call.toolview'])
  const toolview = state.registrations.find((row) => row.options.name === 'tool.call.toolview')
  assert.ok(toolview, 'toolview 注册应在')
  assert.deepEqual(toolview.options, {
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

/** #5 契约的最小表模型（client 半测试的独立事实源）。 */
function modelFixture() {
  return {
    status: 'ok',
    title: '标准字段映射表',
    kind: 'subrules',
    subrules: [{ name: '主机登录_kv_子规则', fieldCount: 2 }],
    rows: [
      { subrule: '主机登录_kv_子规则', field: 'src_ip', standard: '源地址', status: 'mapped', evidence: 'top_candidate', samples: [{ value: '1.2.3.4', count: 4, source: 'excel' }] },
      { subrule: '主机登录_kv_子规则', field: 'user_agent', standard: '', status: 'unmatched', evidence: '', samples: [] },
    ],
    summary: { total: 2, matched: 1, unmatched: 1 },
  }
}

test('摘要卡片：显示摘要行（前 5 行 + 未匹配数），点展开把表模型交给宽面板', () => {
  const { exports: clientExports } = loadClient()
  const Panel = panel()
  const model = modelFixture()
  const tree = Panel({
    callId: 'c1',
    toolName: host.TOOL_NAME,
    block: {
      kind: 'tool-result',
      callId: 'c1',
      content: [{ type: 'text', text: '标准字段映射表：src_ip→源地址；共 2 行，已映射 1、未匹配 1' }],
      isError: false,
      meta: model,
    },
  })
  const text = flattenText(tree)
  assert.match(text, /标准字段映射表/)
  assert.match(text, /未匹配 1/)
  assert.match(text, /src_ip→源地址/)
  assert.equal(tree.props['data-state'], 'ok')

  // 展开按钮：点击后表模型进入待展示状态（dock 宽面板的数据源）
  const button = findButton(tree, /展开/)
  assert.ok(button, '应有展开按钮')
  button.props.onClick()
  assert.equal(clientExports.__testables.getTableSnapshot(), model)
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

// ---------------------------------------------------------------- #5 宽面板

/** 构造 45 行的大表模型：子规则 A 24 行 / B 21 行，状态交替，f03 带样例 needle。 */
function bigModelFixture() {
  const rows = []
  for (let i = 1; i <= 45; i++) {
    const id = `f${String(i).padStart(2, '0')}`
    const subrule = i <= 24 ? '子规则A' : '子规则B'
    rows.push({
      subrule,
      field: id,
      standard: i % 2 === 0 ? '源地址' : '',
      status: i % 2 === 0 ? 'matched' : 'unmatched',
      evidence: i % 2 === 0 ? 'top_candidate' : '',
      samples: i === 3 ? [{ value: 'needle', count: 9, source: 'excel' }] : [],
    })
  }
  return {
    status: 'ok',
    title: '标准字段映射表',
    kind: 'subrules',
    subrules: [
      { name: '子规则A', fieldCount: 24 },
      { name: '子规则B', fieldCount: 21 },
    ],
    rows,
    summary: { total: 45, matched: 22, unmatched: 23 },
  }
}

const EMPTY_UI = { subrule: '', search: '', status: '', page: 1 }

/** 宽面板给定查询状态后渲染，返回可见文本（面板上看得见什么，只断言这个）。 */
function panelText(model, ui) {
  const { exports } = loadClient()
  const tree = exports.__testables.ReviewTableBody({ model, ui, actions: noOpActions() })
  return flattenText(tree)
}

test('宽面板查询：子规则切换、搜索（字段名/标准字段/样例）、状态筛选、分页夹取', () => {
  const model = bigModelFixture()

  // 全部：45 行 → 3 页，第一页 20 行（f01 起头）
  let text = panelText(model, EMPTY_UI)
  assert.match(text, /共 45 个字段 · 第 1 \/ 3 页/)
  assert.match(text, /f01/)
  assert.match(text, /f20/)
  assert.doesNotMatch(text, /f21/)
  assert.doesNotMatch(text, /没有符合条件的字段/)

  // 越界页码夹取到最后一页（f41 起，5 行）
  text = panelText(model, { ...EMPTY_UI, page: 99 })
  assert.match(text, /第 3 \/ 3 页/)
  assert.match(text, /f41/)
  assert.match(text, /f45/)
  assert.doesNotMatch(text, /f40/)

  // 子规则切换
  text = panelText(model, { ...EMPTY_UI, subrule: '子规则B' })
  assert.match(text, /共 21 个字段/)
  assert.match(text, /f25/)
  assert.doesNotMatch(text, /f24/)

  // 状态筛选：只盯需要人处理的行
  text = panelText(model, { ...EMPTY_UI, status: 'unmatched' })
  assert.match(text, /共 23 个字段/)
  assert.match(text, /f01/)
  assert.doesNotMatch(text, /f02/)

  // 搜索命中字段名（f1 → f10..f19；f01 是两位补零，不含子串 f1）
  text = panelText(model, { ...EMPTY_UI, search: 'f1' })
  assert.match(text, /共 10 个字段 · 第 1 \/ 1 页/)
  assert.match(text, /f10/)
  assert.doesNotMatch(text, /f01/)

  // 搜索命中当前标准字段列（搜「源地址」找出所有判给它的行）
  text = panelText(model, { ...EMPTY_UI, search: '源地址' })
  assert.match(text, /共 22 个字段/)

  // 搜索命中样例文本
  text = panelText(model, { ...EMPTY_UI, search: 'needle' })
  assert.match(text, /共 1 个字段/)
  assert.match(text, /f03/)

  // 组合：结果为空时有空态提示、页码夹回 1
  text = panelText(model, { subrule: '子规则B', search: 'f01', status: '', page: 2 })
  assert.match(text, /第 1 \/ 1 页/)
  assert.match(text, /没有符合条件的字段/)
})

test('宽面板：五列表头、行内容、依据白话、图例、子规则页签一次渲染齐', () => {
  const { exports } = loadClient()
  const { ReviewTableBody } = exports.__testables
  const tree = ReviewTableBody({ model: modelFixture(), ui: EMPTY_UI, actions: noOpActions() })
  const text = flattenText(tree)

  // 五列
  for (const head of ['原始字段', '数据样例', '当前标准字段', '匹配依据', '状态']) {
    assert.match(text, new RegExp(head))
  }
  // 行内容：行身份、展示名、依据白话、未匹配
  assert.match(text, /src_ip/)
  assert.match(text, /源地址/)
  assert.match(text, /与最佳候选一致/)
  assert.match(text, /未匹配/)
  // 图例（白话 + 原因说明）
  assert.match(text, /固定规则自动匹配/)
  assert.match(text, /建议人工核对/)
  assert.match(text, /沿用原有映射/)
  // 子规则页签
  assert.match(text, /全部/)
  assert.match(text, /主机登录_kv_子规则/)
})

test('宽面板：样例前 3 条直列带计数与来源，更多样例进 details', () => {
  const { exports } = loadClient()
  const { ReviewTableBody } = exports.__testables
  const model = modelFixture()
  model.rows[0].samples = [
    { value: 'v1', count: 9, source: 'excel' },
    { value: 'v2', count: 8, source: 'excel' },
    { value: 'v3', count: 7, source: 'sample' },
    { value: 'v4', count: 6, source: 'config_preview' },
    { value: 'v5', count: 5, source: 'excel' },
  ]
  const tree = ReviewTableBody({ model, ui: EMPTY_UI, actions: noOpActions() })
  const text = flattenText(tree)

  // 前 3 条直列：值 + 计数 + 来源白话（验收改判后的「带计数」）
  for (const value of ['v1', 'v2', 'v3']) assert.match(text, new RegExp(value))
  assert.match(text, /9 次/)
  assert.match(text, /7 次/)
  assert.match(text, /白板样本/)
  // 展开入口与后 2 条
  assert.match(text, /查看更多样例/)
  assert.match(text, /v4/)
  assert.match(text, /v5/)
  assert.match(text, /全量日志扫描/)
  assert.match(text, /配置预览/)
})

test('宽面板：控件回调接线——页签/搜索/筛选/翻页/关闭', () => {
  const { exports } = loadClient()
  const { ReviewTableBody } = exports.__testables
  const calls = []
  const actions = {
    onSubrule: (value) => calls.push(['subrule', value]),
    onSearch: (value) => calls.push(['search', value]),
    onStatus: (value) => calls.push(['status', value]),
    onPage: (value) => calls.push(['page', value]),
    onClose: () => calls.push(['close']),
  }
  const tree = ReviewTableBody({ model: bigModelFixture(), ui: { ...EMPTY_UI, page: 2 }, actions })
  const text = flattenText(tree)
  assert.match(text, /第 2 \/ 3 页/)
  assert.match(text, /共 45 个字段/)

  // 子规则页签
  const tabs = findAll(tree, (node) => node.type === 'button' && /子规则A/.test(flattenText(node)))
  assert.ok(tabs.length > 0)
  tabs[0].props.onClick()
  // 搜索输入
  const input = findNode(tree, (node) => node.type === 'input')
  assert.ok(input)
  input.props.onChange({ target: { value: 'f1' } })
  // 状态筛选
  const select = findNode(tree, (node) => node.type === 'select' && /全部状态/.test(flattenText(node)))
  assert.ok(select)
  select.props.onChange({ target: { value: 'unmatched' } })
  // 翻页
  findButton(tree, /下一页/).props.onClick()
  findButton(tree, /上一页/).props.onClick()
  // 关闭
  findButton(tree, /收起/).props.onClick()

  assert.deepEqual(calls, [
    ['subrule', '子规则A'],
    ['search', 'f1'],
    ['status', 'unmatched'],
    ['page', 3],
    ['page', 1],
    ['close'],
  ])
})

test('dock 接线：conversation.composer.dock 挂 list 型面板', () => {
  const { exports: clientExports } = loadClient()
  const { state, ctx } = makeClientCtx()
  clientExports.apply(ctx)

  assert.deepEqual(state.injectedKeys.sort(), ['conversation.composer.dock', 'tool.call.toolview'])
  assert.equal(state.registrations.length, 2)
  const dock = state.registrations.find(
    (row) => row.options.name === 'conversation.composer.dock',
  )
  assert.ok(dock, 'dock 注册应在')
  assert.equal(dock.options.id, 'parser-mapping-review')
  assert.equal(typeof dock.component, 'function')
})

/** 空回调集。 */
function noOpActions() {
  return {
    onSubrule() {},
    onSearch() {},
    onStatus() {},
    onPage() {},
    onClose() {},
  }
}

/** 深度优先收集满足谓词的全部节点。 */
function findAll(node, predicate, found = []) {
  if (node === null || node === undefined || typeof node !== 'object') return found
  if (predicate(node)) found.push(node)
  const children = node.children
  if (Array.isArray(children)) {
    for (const child of children) findAll(child, predicate, found)
  } else if (children !== undefined) {
    findAll(children, predicate, found)
  }
  return found
}

/** 深度优先找第一个满足谓词的节点。 */
function findNode(node, predicate) {
  return findAll(node, predicate)[0] ?? null
}

/** 找文案匹配正则的（第一个）按钮。 */
function findButton(node, pattern) {
  return findNode(node, (item) => item.type === 'button' && pattern.test(flattenText(item)))
}
