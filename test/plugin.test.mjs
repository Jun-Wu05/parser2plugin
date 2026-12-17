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
  assert.deepEqual(host.inject, ['tools', 'skills'], 'connection 不能进顶层 inject（headless 组合会 pending）')
  assert.equal(packageJson.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(packageJson.dsh.client.platform, 'web')
  assert.equal(packageJson.exports['./client'], './lib/client.js')
})

test('#6 RPC 通道：connection 就绪时挂上 /api/p2p 精确路由', () => {
  const { registered, ctx } = makeHostCtx()
  const fetchCalls = []
  ctx.connection = {
    fetch: {
      register(options) { fetchCalls.push(options) },
    },
  }
  host.apply(ctx)

  assert.equal(registered.length, 1, '工具注册不受通道影响')
  assert.equal(fetchCalls.length, 1)
  assert.equal(fetchCalls[0].path, '/api/p2p')
  assert.deepEqual(fetchCalls[0].methods, ['POST'])
  assert.equal(typeof fetchCalls[0].fetch, 'function')
})

test('#6 RPC 通道：ctx.get 主路径也挂上（真回退链两路都通）', () => {
  const { registered } = makeHostCtx()
  const fetchCalls = []
  const ctx = {
    // 官方 cordis 形态：服务经 ctx.get(name) 取，无直接属性
    get: (name) => (name === 'connection'
      ? { fetch: { register: (options) => { fetchCalls.push(options) } } }
      : undefined),
    tools: { register: (definition) => { registered.push(definition) } },
    skills: { registerProvider: () => () => {} },
  }
  host.apply(ctx)
  assert.equal(fetchCalls.length, 1, 'ctx.get 主路径应能挂上通道')
  assert.equal(fetchCalls[0].path, '/api/p2p')
})

test('#6 RPC 通道降级：connection 缺失/注册失败不炸插件（工具照常）', () => {
  // connection 服务整个缺失
  const bare = makeHostCtx()
  host.apply(bare.ctx)
  assert.equal(bare.registered.length, 1, '工具照常注册')

  // connection.fetch.register 抛错（重复注册之外的失败）
  const throwing = makeHostCtx()
  throwing.ctx.connection = {
    fetch: {
      register() { throw new Error('fetch registry 拒绝') },
    },
  }
  host.apply(throwing.ctx)
  assert.equal(throwing.registered.length, 1, '工具照常注册')

  // 重复注册算让位（live patch reload 场景），不算失败也不炸
  const duplicate = makeHostCtx()
  duplicate.ctx.connection = {
    fetch: {
      register() { throw new Error('path already registered') },
    },
  }
  host.apply(duplicate.ctx)
  assert.equal(duplicate.registered.length, 1)
})

test('#7 应用接线：draft.apply 端点经真实装配可达（空草稿短路，不碰解释器）', async () => {
  const { ctx } = makeHostCtx()
  const fetchCalls = []
  ctx.connection = { fetch: { register(options) { fetchCalls.push(options) } } }
  host.apply(ctx)

  const routeFetch = fetchCalls[0].fetch
  const basis = { mapped: 'D:\\tmp\\产物A_映射后.json', candidates: 'D:\\tmp\\产物A_候选.json', kind: 'subrules' }
  const response = await routeFetch(new Request('http://host/api/p2p', {
    method: 'POST',
    body: JSON.stringify({ type: 'client-request', rpcId: 'r-1', payload: { method: 'draft.apply', payload: basis } }),
  }))
  const body = await response.json()
  assert.equal(body.type, 'server-response')
  assert.equal(body.result.ok, true, '信封层 ok：空草稿是业务结果')
  assert.equal(body.result.value.ok, false)
  assert.equal(body.result.value.code, 'draft-empty')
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

// ------------------------------------------------------------ #6 行级编辑

/** #6 契约的可编辑表模型（client 半测试的独立事实源）。 */
function draftModelFixture() {
  return {
    status: 'ok',
    title: '标准字段映射表',
    kind: 'subrules',
    basis: { mapped: 'D:\\tmp\\产物A_映射后.json', candidates: 'D:\\tmp\\产物A_候选.json', kind: 'subrules' },
    subrules: [{ name: '主机登录_kv_子规则', fieldCount: 3 }],
    rows: [
      { subrule: '主机登录_kv_子规则', field: 'src_ip', standard: '源地址', status: 'mapped', evidence: 'top_candidate', samples: [], hasValueMapping: false },
      { subrule: '主机登录_kv_子规则', field: 'user_agent', standard: '', status: 'unmatched', evidence: '', samples: [], hasValueMapping: false },
      { subrule: '主机登录_kv_子规则', field: 'proto', standard: '协议', status: 'mapped', evidence: 'existing', samples: [], hasValueMapping: true },
    ],
    standards: [
      { system: '源地址', fieldName: 'src_address' },
      { system: '目的地址', fieldName: 'dst_address' },
      { system: '用户ID', fieldName: 'user_id' },
      { system: '协议', fieldName: 'protocol' },
    ],
    reserved: [
      { subrule: '主机登录_kv_子规则', fields: [
        { name: '事件名称', value: '暴力破解' },
        { name: '事件级别', value: '提醒' },
        { name: '日志类型', value: '主机登录' },
        { name: '威胁类型', value: '' },
      ] },
    ],
    summary: { total: 3, matched: 2, unmatched: 1 },
  }
}

const DRAFT_UI = { subrule: '', search: '', status: '', page: 1, editing: null, editQuery: '' }

/** 带 draft 渲染宽面板。 */
function draftPanelText(model, ui, draft, actions) {
  const { exports } = loadClient()
  const tree = exports.__testables.ReviewTableBody({ model, ui, actions: actions ?? noOpActions(), draft })
  return flattenText(tree)
}

test('#6 草稿状态行：版本与已改行数可见，可丢弃', () => {
  const model = draftModelFixture()
  const draft = {
    available: true,
    version: 3,
    ops: [
      { subrule: '主机登录_kv_子规则', field: 'src_ip', action: 'set', standard: '用户ID', alias: 'user_id' },
      { subrule: '主机登录_kv_子规则', field: 'user_agent', action: 'set', standard: '源地址', alias: 'src_address' },
    ],
  }
  const text = draftPanelText(model, DRAFT_UI, draft)
  assert.match(text, /草稿 v3/)
  assert.match(text, /已改 2 项/)
  assert.match(text, /丢弃草稿/)

  // 无操作：丢弃按钮禁用（无可丢）
  const { exports } = loadClient()
  const emptyTree = exports.__testables.ReviewTableBody({
    model, ui: DRAFT_UI, actions: noOpActions(), draft: { available: true, version: 0, ops: [] },
  })
  const discardBtn = findButton(emptyTree, /丢弃草稿/)
  assert.ok(discardBtn)
  assert.equal(discardBtn.props.disabled, true)
})

test('#6 草稿操作改写显示：改判行显示草稿值，清除行显示未匹配（草稿标记）', () => {
  const model = draftModelFixture()
  const draft = {
    available: true,
    version: 2,
    ops: [
      { subrule: '主机登录_kv_子规则', field: 'src_ip', action: 'clear' },
    ],
  }
  const tree = loadClient().exports.__testables.ReviewTableBody({ model, ui: DRAFT_UI, actions: noOpActions(), draft })
  const text = flattenText(tree)
  // src_ip 被清除 → 显示未匹配并带草稿标记
  assert.match(text, /src_ip[\s\S]*?未匹配[\s\S]*?草稿/)

  // 改回原值的操作（effective = 模型原值）不计入已改
  const ops2 = [{ subrule: '主机登录_kv_子规则', field: 'src_ip', action: 'set', standard: '源地址', alias: 'src_address' }]
  assert.equal(loadClient().exports.__testables.changedCount(model, ops2), 0)
  assert.equal(loadClient().exports.__testables.changedCount(model, draft.ops), 1)
})

test('#6 置顶灰区：四字段按序给值给原因，跟子规则页签联动', () => {
  const model = draftModelFixture()
  // 选定子规则页签：灰区展开给该子规则的值
  const text = draftPanelText(model, { ...DRAFT_UI, subrule: '主机登录_kv_子规则' }, { available: true, version: 0, ops: [] })
  // 四字段名 + 值 + 不可调整原因
  for (const name of ['事件名称', '事件级别', '日志类型', '威胁类型']) assert.match(text, new RegExp(name))
  assert.match(text, /暴力破解/)
  assert.match(text, /提醒/)
  assert.match(text, /主机登录/)
  assert.match(text, /未标注/) // 威胁类型无值
  assert.match(text, /不可调整|专属链路/)
  // 「未标注」字段也显示专属链路原因（定案：各自给原因）
  const threatPart = text.slice(text.indexOf('威胁类型'), text.indexOf('威胁类型') + 120)
  assert.match(threatPart, /威胁类型链路持有/)

  // 顺序：事件名称 在 事件级别 在 日志类型 在 威胁类型 之前
  const order = ['事件名称', '事件级别', '日志类型', '威胁类型'].map((n) => text.indexOf(n))
  assert.ok(order[0] < order[1] && order[1] < order[2] && order[2] < order[3], `灰区固定顺序，实际位置 ${order}`)

  // 「全部」页签：灰区收起为一行说明
  const all = draftPanelText(model, DRAFT_UI, { available: true, version: 0, ops: [] })
  assert.match(all, /专属链路字段（事件名称\/事件级别\/日志类型\/威胁类型）不参与改判与清除/)
})

test('#6 下拉检索：中英文名互通（matchStandard 两列都匹配）', () => {
  const { exports } = loadClient()
  const { matchStandard } = exports.__testables
  const standards = draftModelFixture().standards
  // 中文系统名命中
  assert.equal(matchStandard({ system: '源地址', fieldName: 'src_address' }, '源'), true)
  // 英文字段名命中（大小写不敏感）
  assert.equal(matchStandard({ system: '源地址', fieldName: 'src_address' }, 'SRC_'), true)
  assert.equal(matchStandard({ system: '源地址', fieldName: 'src_address' }, 'dst'), false)
  // 空查询全匹配
  assert.equal(matchStandard({ system: '协议', fieldName: 'protocol' }, ''), true)
})

test('#6 行内编辑：下拉打开时按查询过滤出选项，点选/清除经 actions 上抛', () => {
  const { exports } = loadClient()
  const { ReviewTableBody } = exports.__testables
  const model = draftModelFixture()
  const calls = []
  const actions = {
    ...noOpActions(),
    onEditRow: (rowKey) => calls.push(['open', rowKey]),
    onEditQuery: (q) => calls.push(['query', q]),
    onPickStandard: (row, option) => calls.push(['pick', row.field, option.system, option.fieldName]),
    onClearRow: (row) => calls.push(['clear', row.field]),
  }
  const draft = { available: true, version: 0, ops: [] }

  // 非编辑态：已映射行有改判/清除，未匹配行只有改判（无清除）——
  // 未匹配行无可清归属，技能 clear 会整单拒绝（mapping_not_found）
  const idleTree = ReviewTableBody({ model, ui: DRAFT_UI, actions, draft })
  const idleRows = viewRowsOf(idleTree)
  const srcRow = idleRows.find((row) => flattenText(row).includes('src_ip'))
  assert.ok(findButton(srcRow, /^清除$/), '已映射行（src_ip）应有清除按钮')
  const unmatchedRow = idleRows.find((row) => flattenText(row).includes('user_agent'))
  assert.equal(findButton(unmatchedRow, /^清除$/), null, '未匹配行（user_agent）不应有清除按钮')

  // 已映射行清除直接上抛
  findButton(srcRow, /^清除$/).props.onClick()

  // 带值映射行：改判按钮 disabled 并在 title 指路（供能性镜像，裁决在技能）
  const protoRow = idleRows.find((row) => flattenText(row).includes('proto'))
  const protoEdit = findButton(protoRow, /^改判$/)
  assert.ok(protoEdit, 'proto 行应有改判按钮')
  assert.equal(protoEdit.props.disabled, true, '带值映射行的改判按钮应禁用')
  assert.match(protoEdit.props.title, /先取消值映射/)
  assert.notEqual(findButton(protoRow, /^清除$/), null, '带值映射行的清除仍可用（技能 clear 不拒）')

  // 编辑态：下拉打开 + 查询 src_：只剩 源地址（dst_address 不含）
  const tree = ReviewTableBody({
    model, ui: { ...DRAFT_UI, editing: '主机登录_kv_子规则|src_ip', editQuery: 'src_' },
    actions, draft,
  })
  const text = flattenText(tree)
  assert.match(text, /源地址/)
  assert.doesNotMatch(text, /目的地址/)
  assert.doesNotMatch(text, /用户ID/)

  // 选项点选上抛
  const pick = findButton(tree, /src_address/)
  assert.ok(pick, '选项应有英文名可见')
  pick.props.onClick()
  assert.deepEqual(calls.filter((c) => c[0] !== 'open' && c[0] !== 'query'), [
    ['clear', 'src_ip'],
    ['pick', 'src_ip', '源地址', 'src_address'],
  ])
})

/** 表格里的全部 <tr> 行（跳过表头）。 */
function viewRowsOf(tree) {
  return findAll(tree, (node) => node.type === 'tr' && findAll(node, (child) => child.type === 'td').length > 0)
}

test('#6 带值映射的行：改判禁用并指路，清除仍可用', () => {
  const { exports } = loadClient()
  const { ReviewTableBody } = exports.__testables
  const model = draftModelFixture()
  const tree = ReviewTableBody({
    model, ui: { ...DRAFT_UI, editing: '主机登录_kv_子规则|proto', editQuery: '' },
    actions: noOpActions(), draft: { available: true, version: 0, ops: [] },
  })
  // 编辑态下带值映射行：不渲染检索输入，只指路（供能性镜像）
  const inputs = findAll(tree, (node) => node.type === 'input')
  assert.equal(inputs.filter((node) => node.props?.['data-edit-field'] === 'proto').length, 0)
  const text = flattenText(tree)
  assert.match(text, /已带值映射[\s\S]*?先取消值映射/)
  // 清除按钮仍在（技能 clear 不拒带值映射行）
  const protoRow = findNode(tree, (node) => node.type === 'tr' && flattenText(node).includes('proto'))
  assert.ok(protoRow)
  assert.match(flattenText(protoRow), /清除/)
})

test('#6 草稿服务不可用：面板降级只读，给出提示，不渲染编辑控件', () => {
  const model = draftModelFixture()
  const text = draftPanelText(model, DRAFT_UI, { available: false, version: 0, ops: [] })
  assert.match(text, /草稿服务不可用/)
  // 只读形态与 #5 一致：纯文本标准字段列
  assert.match(text, /源地址/)

  // draft 缺省（历史模型/旧会话回放）同样是只读形态
  const legacy = draftPanelText(model, DRAFT_UI, undefined)
  assert.match(legacy, /源地址/)
})

// -------------------------------------------------- #6 RPC 桥（client → host）

/** 假 connection 服务：记录 rpc.call 的全部参数，按脚本回放响应。 */
function makeFakeConnection(script = []) {
  const calls = []
  const queue = [...script]
  return {
    calls,
    connection: {
      rpc: {
        call: async (carrier, channel, payload) => {
          calls.push({ carrier, channel, payload })
          const reply = queue.shift() ?? { ok: true, value: { version: 0, ops: [] } }
          return reply
        },
      },
    },
  }
}

function applyClientWithConnection(connection) {
  const { exports } = loadClient()
  const state = { injectedKeys: [], registrations: [] }
  const ctx = {
    slots: {
      inject(key, callback) { state.injectedKeys.push(key); return callback() },
      register(options, component) { state.registrations.push({ options, component }) },
    },
    get: (name) => (name === 'connection' ? connection : undefined),
  }
  exports.apply(ctx)
  return exports
}

test('#6 RPC 桥：打开面板即 draft.get，编辑/丢弃走对应端点（通道名与信封钉死）', async () => {
  const fake = makeFakeConnection([
    { ok: true, value: { version: 2, ops: [{ subrule: 'r', field: 'f', action: 'clear' }] } },
    { ok: true, value: { version: 3, ops: [] } },
    { ok: true, value: { version: 0, ops: [] } },
  ])
  const exports = applyClientWithConnection(fake.connection)
  const model = draftModelFixture()

  // 打开面板 → 载体 '/api'、通道 'p2p'、端点 draft.get、payload 是 basis
  exports.__testables.openTable(model)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(fake.calls.length, 1)
  assert.deepEqual(
    [fake.calls[0].carrier, fake.calls[0].channel],
    ['/api', 'p2p'],
    'client 半的通道名必须与 host 半 lib/rpc.js 的 RPC_ROUTE 同源',
  )
  assert.deepEqual(fake.calls[0].payload, { method: 'draft.get', payload: model.basis })
  assert.equal(exports.__testables.getDraftSnapshot().version, 2)

  // 编辑 → draft.edit，op 完整上抛
  await exports.__testables.editDraftOp(model.basis, { subrule: 'r2', field: 'src_ip', action: 'set', standard: '源地址', alias: 'src_address' })
  assert.equal(fake.calls.length, 2)
  assert.deepEqual(fake.calls[1].payload, {
    method: 'draft.edit',
    payload: { basis: model.basis, op: { subrule: 'r2', field: 'src_ip', action: 'set', standard: '源地址', alias: 'src_address' } },
  })
  assert.equal(exports.__testables.getDraftSnapshot().version, 3)

  // 丢弃 → draft.discard
  await exports.__testables.discardDraft(model.basis)
  assert.equal(fake.calls.length, 3)
  assert.deepEqual(fake.calls[2].payload, { method: 'draft.discard', payload: model.basis })
})

test('#6 RPC 桥降级：connection 缺失或调用失败 → available=false，不炸', async () => {
  const exports = applyClientWithConnection(undefined)
  const model = draftModelFixture()
  exports.__testables.openTable(model)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(exports.__testables.getDraftSnapshot().available, false)

  // 调用失败的降级：ok:false 信封 → available=false + 错误文案
  const failing = makeFakeConnection([{ ok: false, error: { code: 'internal', message: 'unknown endpoint' } }])
  const exports2 = applyClientWithConnection(failing.connection)
  exports2.__testables.openTable(model)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(exports2.__testables.getDraftSnapshot().available, false)
})

// ------------------------------------------------------------ #7 应用（client 半）

test('#7 应用按钮：有改动可用，无改动/应用中禁用，点击经 actions 上抛', () => {
  const { exports } = loadClient()
  const { ReviewTableBody } = exports.__testables
  const model = draftModelFixture()
  const calls = []
  const actions = { ...noOpActions(), onApply: () => calls.push(['apply']) }
  const draft = {
    available: true,
    version: 2,
    ops: [{ subrule: '主机登录_kv_子规则', field: 'src_ip', action: 'clear' }],
  }

  const tree = ReviewTableBody({ model, ui: DRAFT_UI, actions, draft, apply: { status: 'idle' } })
  const btn = findButton(tree, /应用草稿/)
  assert.ok(btn, '草稿状态行应有「应用草稿」按钮')
  assert.equal(btn.props.disabled, false)
  btn.props.onClick()
  assert.deepEqual(calls, [['apply']])

  // 无改动：禁用（无可应用）
  const emptyTree = ReviewTableBody({
    model, ui: DRAFT_UI, actions, draft: { available: true, version: 0, ops: [] }, apply: { status: 'idle' },
  })
  assert.equal(findButton(emptyTree, /应用草稿/).props.disabled, true)

  // 应用中：按钮变「应用中…」并禁用（防重复提交）
  const applyingTree = ReviewTableBody({ model, ui: DRAFT_UI, actions, draft, apply: { status: 'applying' } })
  const applyingBtn = findButton(applyingTree, /应用中/)
  assert.ok(applyingBtn, '应用中应有可见状态')
  assert.equal(applyingBtn.props.disabled, true)
})

test('#7 成功卡片：两个产物路径可见 + 旧产物不变提示，可关闭', () => {
  const { exports } = loadClient()
  const { ReviewTableBody } = exports.__testables
  const model = draftModelFixture()
  const calls = []
  const actions = { ...noOpActions(), onDismissApply: () => calls.push(['dismiss']) }
  const apply = {
    status: 'success',
    output: 'D:\\tmp\\产物A_映射后_归属调整.json',
    export: 'D:\\tmp\\归属调整配置_20261217_1200.txt',
  }
  const text = flattenText(ReviewTableBody({
    model, ui: DRAFT_UI, actions,
    draft: { available: true, version: 0, ops: [] },
    apply,
  }))
  assert.match(text, /已生成正式产物/)
  assert.match(text, /产物A_映射后_归属调整\.json/)
  assert.match(text, /归属调整配置_20261217_1200\.txt/)
  assert.match(text, /旧产物不变/)

  findButton(ReviewTableBody({ model, ui: DRAFT_UI, actions, draft: { available: true, version: 0, ops: [] }, apply }), /知道了/).props.onClick()
  assert.deepEqual(calls, [['dismiss']])
})

test('#7 拒绝标红：错误码/原因/去处可见，被拒行标红（其余行不标），可清除标红', () => {
  const { exports } = loadClient()
  const { ReviewTableBody } = exports.__testables
  const model = draftModelFixture()
  const calls = []
  const actions = { ...noOpActions(), onDismissApply: () => calls.push(['dismiss']) }
  const draft = {
    available: true,
    version: 1,
    ops: [{ subrule: '主机登录_kv_子规则', field: 'src_ip', action: 'set', standard: '用户ID', alias: 'user_id' }],
  }
  const apply = {
    status: 'rejected',
    code: 'mapping_target_occupied',
    message: '标准字段「用户ID」已被原始字段「other」占用',
    rows: [{ subrule: '主机登录_kv_子规则', field: 'src_ip' }],
    guidance: '先单独清除占用者的标注、或更换目标',
  }
  const tree = ReviewTableBody({ model, ui: DRAFT_UI, actions, draft, apply })
  const text = flattenText(tree)
  assert.match(text, /应用被拒/)
  assert.match(text, /mapping_target_occupied/)
  assert.match(text, /已被原始字段「other」占用/)
  assert.match(text, /先单独清除占用者/)

  // 被拒行标红；未涉及的行不标
  const rows = viewRowsOf(tree)
  const srcRow = rows.find((row) => flattenText(row).includes('src_ip'))
  const otherRow = rows.find((row) => flattenText(row).includes('user_agent'))
  assert.match(srcRow.props.className, /p2p-row-rejected/)
  assert.ok(!/p2p-row-rejected/.test(otherRow.props.className ?? ''), '未涉及行不应标红')

  // 清除标红（草稿保留，用户改一处再试）
  findButton(tree, /清除标红/).props.onClick()
  assert.deepEqual(calls, [['dismiss']])
})

test('#7 RPC 桥：应用走 draft.apply 端点，成功后回读草稿（v0 空）', async () => {
  const fake = makeFakeConnection([
    { ok: true, value: { version: 1, ops: [{ subrule: '主机登录_kv_子规则', field: 'src_ip', action: 'clear' }] } },
    { ok: true, value: { ok: true, output: 'D:\\tmp\\产物A_映射后_归属调整.json', export: 'D:\\tmp\\归属调整配置_20261217_1200.txt', sets: [], clears: [] } },
    { ok: true, value: { version: 0, ops: [] } },
  ])
  const exports = applyClientWithConnection(fake.connection)
  const model = draftModelFixture()
  exports.__testables.openTable(model)
  await new Promise((resolve) => setTimeout(resolve, 0))

  await exports.__testables.applyDraft(model.basis)
  await new Promise((resolve) => setTimeout(resolve, 0))

  assert.equal(fake.calls[1].payload.method, 'draft.apply')
  assert.deepEqual(fake.calls[1].payload.payload, model.basis)
  assert.equal(exports.__testables.getApplySnapshot().status, 'success')
  // 成功后 host 已丢弃草稿——client 回读刷新到 v0
  assert.deepEqual(exports.__testables.getDraftSnapshot(), { available: true, version: 0, ops: [], error: '' })
})

test('#7 RPC 桥：拒绝回包进 apply 状态（标红行原样保留），草稿不动', async () => {
  const fake = makeFakeConnection([
    { ok: true, value: { version: 1, ops: [{ subrule: '主机登录_kv_子规则', field: 'src_ip', action: 'clear' }] } },
    { ok: true, value: { ok: false, code: 'mapping_not_found', message: '目标字段「src_ip」没有可清除的归属映射标注', rows: [{ subrule: '主机登录_kv_子规则', field: 'src_ip' }], guidance: '目标行本无可清' } },
  ])
  const exports = applyClientWithConnection(fake.connection)
  const model = draftModelFixture()
  exports.__testables.openTable(model)
  await new Promise((resolve) => setTimeout(resolve, 0))

  await exports.__testables.applyDraft(model.basis)
  await new Promise((resolve) => setTimeout(resolve, 0))

  const snapshot = exports.__testables.getApplySnapshot()
  assert.equal(snapshot.status, 'rejected')
  assert.equal(snapshot.code, 'mapping_not_found')
  assert.deepEqual(snapshot.rows, [{ subrule: '主机登录_kv_子规则', field: 'src_ip' }])
  // 草稿保留：版本与操作原样
  assert.equal(exports.__testables.getDraftSnapshot().version, 1)
})

test('#7 apply 状态：通道不在 → 错误态不炸；换模型（openTable）重置', async () => {
  const exports = applyClientWithConnection(undefined)
  const model = draftModelFixture()
  exports.__testables.openTable(model)
  await new Promise((resolve) => setTimeout(resolve, 0))

  await exports.__testables.applyDraft(model.basis)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(exports.__testables.getApplySnapshot().status, 'error')

  // 换模型：apply 状态归位 idle（应用结果属于当时的基准，跨模型无意义）
  exports.__testables.openTable(draftModelFixture())
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(exports.__testables.getApplySnapshot().status, 'idle')
})

test('#7 竞态守卫：应用成功的迟到回读不覆盖换模型后的面板草稿', async () => {
  const modelA = draftModelFixture()
  const modelB = { ...draftModelFixture(), basis: { mapped: 'D:\\tmp\\产物B_映射后.json', candidates: 'D:\\tmp\\产物B_候选.json', kind: 'subrules' } }
  const calls = []
  let release = null
  const queue = [
    { ok: true, value: { version: 1, ops: [{ subrule: '主机登录_kv_子规则', field: 'src_ip', action: 'clear' }] } }, // A 打开 → draft.get
    { ok: true, value: { ok: true, output: 'D:\\tmp\\产物A_归属调整.json', export: 'D:\\tmp\\e.txt', sets: [], clears: [] } }, // A 应用
    { ok: true, value: { version: 2, ops: [] } }, // B 打开 → draft.get
  ]
  const fake = {
    calls,
    connection: {
      rpc: {
        call: async (carrier, channel, payload) => {
          calls.push(payload)
          // A 应用成功后的回读（第 3 次调用）挂起，等测试手动放行——模拟脚本执行期间用户换了表
          if (calls.length === 3) {
            return new Promise((resolve) => { release = resolve })
          }
          return queue.shift()
        },
      },
    },
  }
  const exports = applyClientWithConnection(fake.connection)

  exports.__testables.openTable(modelA)
  await new Promise((resolve) => setTimeout(resolve, 0))
  await exports.__testables.applyDraft(modelA.basis) // 第 2 次调用完成；第 3 次（回读）挂起中
  exports.__testables.openTable(modelB) // 用户换表：B 的 draft.get 立即回包 v2
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(exports.__testables.getDraftSnapshot().version, 2, '换表后面板应显示 B 的草稿 v2')

  // A 的迟到回读放行（v9）：必须被守卫丢弃，不得覆盖 B 的草稿状态
  release({ ok: true, value: { version: 9, ops: [] } })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(exports.__testables.getDraftSnapshot().version, 2, '旧基准的迟到回包必须被丢弃')
})
