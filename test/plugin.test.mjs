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
  // #13 描述准确性：工具描述必须写准 UI 形态（右栏页签/胶囊/模态三入口 +
  // 降级形态）——agent 对确认表位置的回报以此为准，缺失即回归「描述漂移」
  const description = registered[0].description
  for (const keyword of ['右侧边栏', '页签', '胶囊', '模态', '工具行摘要卡片']) {
    assert.ok(description.includes(keyword), `工具描述应提到「${keyword}」（#13 描述准确性）`)
  }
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
  // #13 起卡片组件带 hooks（跃迁探测）。快速层把组件当普通函数调用——没有
  // 渲染器，hooks 只需「能被调用而不炸」：useRef 每次给新盒子（快速层本就
  // 不跨调用保状态），useEffect 记下而不执行（跃迁的真实链路由 e2e 把守），
  // useSyncExternalStore 直读快照（订阅生效性由 e2e 的真实渲染把守）。
  useRef(initial) { return { current: initial } },
  useEffect() {},
  useSyncExternalStore(_subscribe, getSnapshot) { return getSnapshot() },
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

  // 注入键：工具视图 + 输入区胶囊（#13）+ 宽面板停靠区 + 全局面板层（#8 替换确认卡；细节另有专测）
  assert.deepEqual(state.injectedKeys.sort(), ['conversation.input.dock', 'shell.overlay', 'shell.overlay', 'tool.call.toolview'])
  const toolview = state.registrations.find((row) => row.options.name === 'tool.call.toolview')
  assert.ok(toolview, 'toolview 注册应在')
  assert.deepEqual(
    { name: toolview.options.name, key: toolview.options.key },
    { name: 'tool.call.toolview', key: host.TOOL_NAME },
  )
  // #13：inject 供 sessionId（会话级表记忆的键）——官方 0.2.2 线由 ui-session
  // 标准件送达，0.1.2 线与 e2e bench 靠这一路补。形状钉死：喂 sessionId 吐回。
  assert.equal(typeof toolview.options.inject, 'function', 'toolview 注册应带 inject')
  assert.deepEqual(toolview.options.inject('s-fast'), { sessionId: 's-fast' })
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

  // 展开按钮：点击后表模型进入待展示状态（模态宽面板的数据源）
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

test('模态接线：shell.overlay 挂模态面板（#12 起，与替换确认卡同层）', () => {
  const { exports: clientExports } = loadClient()
  const { state, ctx } = makeClientCtx()
  clientExports.apply(ctx)

  assert.deepEqual(state.injectedKeys.sort(), ['conversation.input.dock', 'shell.overlay', 'shell.overlay', 'tool.call.toolview'])
  assert.equal(state.registrations.length, 4)
  const modal = state.registrations.find(
    (row) => row.options.name === 'shell.overlay' && row.options.id === 'parser-mapping-table-modal',
  )
  assert.ok(modal, '模态注册应在')
  assert.equal(typeof modal.component, 'function')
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

/** 假 connection 服务：记录 rpc.call 的全部参数，按脚本回放响应。
 * env.status 走独立的 envScript 队列（host 侧 preflight 的回包形状与草稿
 * 不同；#9 起 openTable 链上可能出现 env.status 调用，主队列不掺和）。 */
function makeFakeConnection(script = [], envScript = []) {
  const calls = []
  const queue = [...script]
  const envQueue = [...envScript]
  return {
    calls,
    connection: {
      rpc: {
        call: async (carrier, channel, payload) => {
          calls.push({ carrier, channel, payload })
          if (payload.method === 'env.status') {
            return envQueue.shift() ?? { ok: true, value: { status: 'unknown' } }
          }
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

// ------------------------------------------------------------ #8 替换冲突

/** #8 专用模型：双子规则——user 持有 用户ID、uid 未匹配（选中 用户ID 即冲突）；
 * 告警子规则的 src_ip/alert_user 未匹配（跨子规则镜像与同名语义用）。 */
function replaceModelFixture() {
  return {
    status: 'ok',
    title: '标准字段映射表',
    kind: 'subrules',
    basis: { mapped: 'D:\\tmp\\产物R_映射后.json', candidates: 'D:\\tmp\\产物R_候选.json', kind: 'subrules' },
    subrules: [{ name: '主机登录', fieldCount: 3 }, { name: '告警', fieldCount: 2 }],
    rows: [
      { subrule: '主机登录', field: 'src_ip', standard: '源地址', status: 'mapped', evidence: 'top_candidate', samples: [], hasValueMapping: false },
      { subrule: '主机登录', field: 'user', standard: '用户ID', status: 'mapped', evidence: 'top_candidate', samples: [], hasValueMapping: false },
      { subrule: '主机登录', field: 'uid', standard: '', status: 'unmatched', evidence: '', samples: [], hasValueMapping: false },
      { subrule: '告警', field: 'src_ip', standard: '', status: 'unmatched', evidence: '', samples: [], hasValueMapping: false },
      { subrule: '告警', field: 'alert_user', standard: '', status: 'unmatched', evidence: '', samples: [], hasValueMapping: false },
    ],
    standards: [
      { system: '源地址', fieldName: 'src_address' },
      { system: '用户ID', fieldName: 'user_id' },
      { system: '目的地址', fieldName: 'dst_address' },
    ],
    reserved: [],
    summary: { total: 5, matched: 2, unmatched: 3 },
  }
}

test('#8 占用镜像：全局 first-wins；草稿折入——清占用者即释放、草稿 set 跨子规则添占用', () => {
  const { exports } = loadClient()
  const { occupancyOf } = exports.__testables
  const model = replaceModelFixture()

  assert.deepEqual(occupancyOf(model, []), {
    源地址: { subrule: '主机登录', field: 'src_ip' },
    用户ID: { subrule: '主机登录', field: 'user' },
  })

  // 草稿清掉占用者 → 释放（镜像预判「确认后不再冲突」的依据）
  assert.equal(occupancyOf(model, [{ subrule: '主机登录', field: 'user', action: 'clear' }])['用户ID'], undefined)

  // 草稿 set 在另一子规则添占用 → 全局镜像必须看到（技能占用守卫吃整个 config）
  assert.deepEqual(
    occupancyOf(model, [
      { subrule: '主机登录', field: 'user', action: 'clear' },
      { subrule: '告警', field: 'alert_user', action: 'set', standard: '用户ID' },
    ])['用户ID'],
    { subrule: '告警', field: 'alert_user' },
  )
})

test('#8 冲突判定：占用者非本行才冲突；同名跨子规则放行（对齐技能 occupant != hit_index 只比原始字段名）', () => {
  const { exports } = loadClient()
  const { conflictOf } = exports.__testables
  const model = replaceModelFixture()

  // uid 选 用户ID：被 user 占用 → 冲突
  assert.deepEqual(conflictOf(model, [], '主机登录', 'uid', '用户ID'), { subrule: '主机登录', field: 'user' })
  // user 重设 用户ID（占用者是自己）→ 不冲突（技能语义：occupant == hit_index 放行）
  assert.equal(conflictOf(model, [], '主机登录', 'user', '用户ID'), null)
  // 同名跨子规则：告警的 src_ip 选 源地址，占用者（主机的 src_ip）与其同名 → 技能语义放行
  assert.equal(conflictOf(model, [], '告警', 'src_ip', '源地址'), null)
  // 未占用的目标 → 无冲突
  assert.equal(conflictOf(model, [], '主机登录', 'uid', '目的地址'), null)
  // 草稿折入：占用者已被草稿清除 → 释放
  assert.equal(conflictOf(model, [{ subrule: '主机登录', field: 'user', action: 'clear' }], '主机登录', 'uid', '用户ID'), null)
  // 草稿折入：占用已转移到别的行 → 冲突跟着走
  assert.deepEqual(
    conflictOf(model, [
      { subrule: '主机登录', field: 'user', action: 'clear' },
      { subrule: '告警', field: 'alert_user', action: 'set', standard: '用户ID' },
    ], '主机登录', 'uid', '用户ID'),
    { subrule: '告警', field: 'alert_user' },
  )
})

test('#8 确认流：冲突选目标 → 挂起确认（草稿零写入）；确认 → 先清占用者后设新目标两连 edit；取消 → 零写入', async () => {
  const fake = makeFakeConnection([
    { ok: true, value: { version: 0, ops: [] } }, // openTable → draft.get
    { ok: true, value: { version: 1, ops: [{ subrule: '主机登录', field: 'user', action: 'clear' }] } }, // 确认 → clear
    { ok: true, value: { version: 2, ops: [
      { subrule: '主机登录', field: 'user', action: 'clear' },
      { subrule: '主机登录', field: 'uid', action: 'set', standard: '用户ID', alias: 'user_id' },
    ] } }, // 确认 → set
  ])
  const exports = applyClientWithConnection(fake.connection)
  const model = replaceModelFixture()
  exports.__testables.openTable(model)
  await new Promise((resolve) => setTimeout(resolve, 0))

  // 冲突选目标：不进草稿，挂起确认
  const outcome = exports.__testables.pickStandard(model.basis, model, exports.__testables.getDraftSnapshot().ops,
    { subrule: '主机登录', field: 'uid' }, { system: '用户ID', fieldName: 'user_id' })
  assert.equal(outcome, 'confirm')
  assert.equal(exports.__testables.getReplaceSnapshot().status, 'pending')
  assert.equal(fake.calls.length, 1, '挂起确认期间草稿必须零写入（只有打开面板的 draft.get）')

  // 确认：两连 edit——先清占用者、后设新目标
  await exports.__testables.confirmReplace()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(fake.calls.length, 3)
  assert.deepEqual(fake.calls[1].payload, {
    method: 'draft.edit',
    payload: { basis: model.basis, op: { subrule: '主机登录', field: 'user', action: 'clear' } },
  })
  assert.deepEqual(fake.calls[2].payload, {
    method: 'draft.edit',
    payload: { basis: model.basis, op: { subrule: '主机登录', field: 'uid', action: 'set', standard: '用户ID', alias: 'user_id' } },
  })
  assert.equal(exports.__testables.getReplaceSnapshot().status, 'idle', '确认后确认卡收起')
  assert.equal(exports.__testables.getDraftSnapshot().version, 2)

  // 无冲突目标：直接进草稿（不经确认框）
  const before = fake.calls.length
  const direct = exports.__testables.pickStandard(model.basis, model, exports.__testables.getDraftSnapshot().ops,
    { subrule: '主机登录', field: 'uid' }, { system: '目的地址', fieldName: 'dst_address' })
  assert.equal(direct, 'direct')
  assert.equal(fake.calls.length, before + 1, '无冲突目标直接一次 draft.edit')
})

test('#8 确认流：取消 → 零写入、状态回 idle；换模型（openTable）重置挂起的确认', async () => {
  const fake = makeFakeConnection([{ ok: true, value: { version: 0, ops: [] } }])
  const exports = applyClientWithConnection(fake.connection)
  const model = replaceModelFixture()
  exports.__testables.openTable(model)
  await new Promise((resolve) => setTimeout(resolve, 0))

  exports.__testables.pickStandard(model.basis, model, [],
    { subrule: '主机登录', field: 'uid' }, { system: '用户ID', fieldName: 'user_id' })
  assert.equal(exports.__testables.getReplaceSnapshot().status, 'pending')

  exports.__testables.cancelReplace()
  assert.equal(exports.__testables.getReplaceSnapshot().status, 'idle')
  assert.equal(fake.calls.length, 1, '取消后草稿与产物均不变（零写入）')

  // 换模型：挂起的确认属于当时的基准，跨模型一并清
  exports.__testables.pickStandard(model.basis, model, [],
    { subrule: '主机登录', field: 'uid' }, { system: '用户ID', fieldName: 'user_id' })
  assert.equal(exports.__testables.getReplaceSnapshot().status, 'pending')
  exports.__testables.openTable(replaceModelFixture())
  assert.equal(exports.__testables.getReplaceSnapshot().status, 'idle')
})

test('#8 确认流：clear 步落空（通道错误）→ 不发 set，确认卡回挂起可重试', async () => {
  // draft.get 成功 → clear 的 draft.edit 信封错误（available=false）
  const fake = makeFakeConnection([
    { ok: true, value: { version: 0, ops: [] } },
    { ok: false, error: { code: 'internal', message: '通道打嗝' } },
  ])
  const exports = applyClientWithConnection(fake.connection)
  const model = replaceModelFixture()
  exports.__testables.openTable(model)
  await new Promise((resolve) => setTimeout(resolve, 0))

  exports.__testables.pickStandard(model.basis, model, [],
    { subrule: '主机登录', field: 'uid' }, { system: '用户ID', fieldName: 'user_id' })
  await exports.__testables.confirmReplace()
  await new Promise((resolve) => setTimeout(resolve, 0))

  // 只有 clear 发出；set 不许落成「无 clear 的 set」（占用守卫必拒、标红难懂）
  assert.equal(fake.calls.length, 2, 'clear 落空时 set 不得发出')
  assert.equal(fake.calls[1].payload.payload.op.action, 'clear')
  // 确认卡回挂起：通道恢复后重按确认即重试
  assert.equal(exports.__testables.getReplaceSnapshot().status, 'pending')
})

test('#8 确认卡：挂起时列出将变为未映射者与两步说明，确认/取消两键；idle 时渲染 null', () => {
  const { exports } = loadClient()
  const { ReplaceConfirmCard } = exports.__testables

  // idle：不占全局面板层
  assert.equal(ReplaceConfirmCard({ replace: { status: 'idle' } }), null)

  const pending = {
    status: 'pending',
    row: { subrule: '主机登录', field: 'uid' },
    option: { system: '用户ID', fieldName: 'user_id' },
    victim: { subrule: '主机登录', field: 'user' },
  }
  const calls = []
  const card = ReplaceConfirmCard({ replace: pending, actions: {
    onConfirm: () => calls.push(['confirm']),
    onCancel: () => calls.push(['cancel']),
  } })
  const text = flattenText(card)
  // 验收 1：写清「谁的归属会变成未映射」——占用者（子规则+字段名）可见
  assert.match(text, /替换确认/)
  assert.match(text, /主机登录/)
  assert.match(text, /user/)
  assert.match(text, /用户ID/)
  assert.match(text, /未映射/)
  // 两步说明可见（验收 2 的用户可读承诺）
  assert.match(text, /先清除/)
  assert.match(text, /再设/)
  findButton(card, /确认替换/).props.onClick()
  findButton(card, /取消/).props.onClick()
  assert.deepEqual(calls, [['confirm'], ['cancel']])
})

test('#8 全局面板层：确认卡挂 shell.overlay（规格「替换确认走全局面板层」），id 自成一格', () => {
  const { state } = (() => {
    const { exports } = loadClient()
    const clientState = { injectedKeys: [], registrations: [] }
    const ctx = {
      slots: {
        inject(key, callback) { clientState.injectedKeys.push(key); return callback() },
        register(options, component) { clientState.registrations.push({ options, component }) },
      },
    }
    exports.apply(ctx)
    return { state: clientState }
  })()
  assert.ok(state.injectedKeys.includes('shell.overlay'), '应在 shell.overlay 注入确认卡')
  const overlay = state.registrations.find((row) => row.options.id === 'parser-mapping-replace-confirm')
  assert.ok(overlay, '确认卡注册应在（模态条目之外自成一块）')
  assert.equal(overlay.options.name, 'shell.overlay', 'fresh id 加在浮层旁，不顶替宿主条目')
  assert.equal(typeof overlay.component, 'function')
})

test('#8 下拉不可误选：被占用的目标带「已被占用」徽标（title 点名占用者），未占用不带', () => {
  const { exports } = loadClient()
  const { ReviewTableBody } = exports.__testables
  const model = replaceModelFixture()
  const tree = ReviewTableBody({
    model,
    ui: { ...DRAFT_UI, subrule: '主机登录', editing: '主机登录|uid', editQuery: '' },
    actions: noOpActions(),
    draft: { available: true, version: 0, ops: [] },
  })
  const options = findAll(tree, (node) => node.type === 'button' && node.props.className === 'p2p-editopt')
  const bySystem = Object.fromEntries(options.map((node) => [flattenText(node).split('·')[0].trim(), node]))
  // 用户ID 被 user 占用、源地址 被 src_ip 占用 → 都带徽标与占用者点名
  assert.match(flattenText(bySystem['用户ID']), /已被占用/)
  assert.match(String(bySystem['用户ID'].props.title), /user/, 'title 必须点名占用者（谁的归属会被清）')
  assert.match(flattenText(bySystem['源地址']), /已被占用/)
  assert.match(String(bySystem['源地址'].props.title), /src_ip/)
  // 目的地址 无占用者 → 不带徽标
  assert.doesNotMatch(flattenText(bySystem['目的地址']), /已被占用/)
})

test('#8 占用镜像与技能源码形状钉死：first-wins + 非空占用门 + 占用者只比原始字段名（技能演进先红）', async () => {
  // 技能侧事实（_shared/mapping_apply.py collect_existing_occupants）：
  // - 只统计 field 非空（且 index 非空）的条目；
  // - first-wins（occupants.setdefault(key, index)）；
  // - 占用键经 catalog 归一为规范名。
  // 插件镜像的对应谓词在 lib/client.js occupancyOf/conflictOf——两侧源码
  // 形状各取一份，技能侧演进（守卫语义变化）本测试先红，镜像跟着改。
  const skill = await readFile(new URL('../skills/parser-skills/_shared/mapping_apply.py', import.meta.url), 'utf8')
  const collect = skill.slice(skill.indexOf('def collect_existing_occupants'))
  assert.match(collect, /field_value and index/, '技能侧应保留「field 与 index 双非空才占用」的门（形状变了先红）')
  assert.match(collect, /occupants\.setdefault\(key, index\)/, '技能侧应保留 first-wins 语义')

  const adjust = await readFile(new URL('../skills/parser-skills/field-mapping/scripts/mapping_adjust.py', import.meta.url), 'utf8')
  assert.match(adjust, /occupant != hit_index/, '技能侧应保留「占用者身份只比原始字段名」的判定（形状变了先红）')

  const client = await readFile(new URL('../lib/client.js', import.meta.url), 'utf8')
  // 插件镜像：非空门 + first-wins（own-property 判存）+ 同名放行（对齐 occupant != hit_index）
  assert.match(client, /standard !== '' && !Object\.prototype\.hasOwnProperty\.call\(occupants, standard\)/,
    '插件镜像应保留「生效归属非空才占用 + first-wins」的谓词')
  assert.match(client, /if \(occupant\.field === field\) return null/,
    '插件镜像应保留「占用者与目标同名即放行」的技能语义')
})

// ------------------------------------------------------------ #9 环境状态与降级

test('#9 env.status 接线：真实装配下端点可达，回 preflight 结论', async () => {
  const { ctx } = makeHostCtx()
  const fetchCalls = []
  ctx.connection = { fetch: { register(options) { fetchCalls.push(options) } } }
  host.apply(ctx)

  const routeFetch = fetchCalls[0].fetch
  const response = await routeFetch(new Request('http://host/api/p2p', {
    method: 'POST',
    body: JSON.stringify({ type: 'client-request', rpcId: 'r-1', payload: { method: 'env.status', payload: {} } }),
  }))
  const body = await response.json()
  assert.equal(body.type, 'server-response')
  assert.equal(body.result.ok, true)
  // 本机全绿（真机切片：PATH 有 python 且装了 openpyxl）
  assert.equal(body.result.value.status, 'ok')
  assert.equal(typeof body.result.value.interpreter, 'string')
})

test('#9 环境状态 chip：缺解释器红点带指引、缺依赖黄点、全绿亮明版本；unknown 不渲染', () => {
  const { exports } = loadClient()
  const { ReviewTableBody } = exports.__testables
  const model = draftModelFixture()
  const draft = { available: true, version: 0, ops: [] }

  // 缺解释器：红点 chip，title 携安装指引（hover 可见）
  const missingTree = ReviewTableBody({
    model, ui: DRAFT_UI, actions: noOpActions(), draft,
    env: { status: 'missing-interpreter', guidance: '安装 Python 3.11+ 后重启宿主即可恢复' },
  })
  const missingChip = findNode(missingTree, (node) => String(node.props?.className ?? '').includes('p2p-envchip'))
  assert.ok(missingChip, '缺解释器必须亮 chip')
  assert.match(flattenText(missingChip), /Python 缺失/)
  assert.match(String(missingChip.props.title), /安装 Python/)

  // 缺依赖：黄点 chip（应用不受影响的事实要写明）
  const depTree = ReviewTableBody({
    model, ui: DRAFT_UI, actions: noOpActions(), draft,
    env: { status: 'missing-dependency', guidance: 'pip install --no-index --find-links vendor openpyxl' },
  })
  const depChip = findNode(depTree, (node) => String(node.props?.className ?? '').includes('p2p-envchip'))
  assert.match(flattenText(depChip), /openpyxl 缺失/)
  assert.match(flattenText(depChip), /应用不受影响/)

  // 全绿：亮明解释器与依赖
  const okTree = ReviewTableBody({
    model, ui: DRAFT_UI, actions: noOpActions(), draft,
    env: { status: 'ok', interpreter: 'python', version: '3.11.7' },
  })
  const okChip = findNode(okTree, (node) => String(node.props?.className ?? '').includes('p2p-envchip'))
  assert.match(flattenText(okChip), /Python 3\.11\.7/)
  assert.match(flattenText(okChip), /openpyxl/)

  // env 缺省 / unknown：不渲染 chip（不亮不代表坏，通道不在时不吓人）
  const noEnvTree = ReviewTableBody({ model, ui: DRAFT_UI, actions: noOpActions(), draft })
  assert.equal(findNode(noEnvTree, (node) => String(node.props?.className ?? '').includes('p2p-envchip')), null)
  const unknownTree = ReviewTableBody({ model, ui: DRAFT_UI, actions: noOpActions(), draft, env: { status: 'unknown' } })
  assert.equal(findNode(unknownTree, (node) => String(node.props?.className ?? '').includes('p2p-envchip')), null)
})

test('#9 降级横幅：executor-unavailable 的命令清单可见、可复制（guidance 与命令都在）', () => {
  const { exports } = loadClient()
  const { ReviewTableBody } = exports.__testables
  const model = draftModelFixture()
  const draft = { available: true, version: 1, ops: [{ subrule: '主机登录_kv_子规则', field: 'src_ip', action: 'set', standard: '用户ID' }] }
  const commands = [
    'python "D:\\plugin\\skills\\mapping_adjust.py" --input "D:\\tmp\\产物A_映射后.json" --target "主机登录_kv_子规则" --set "src_ip=用户ID" --output "D:\\tmp\\产物A_映射后_归属调整.json"',
  ]
  const tree = ReviewTableBody({
    model, ui: DRAFT_UI, actions: noOpActions(), draft,
    apply: {
      status: 'rejected',
      code: 'executor-unavailable',
      message: '未找到可用的 Python 解释器（三级探测 L1 未通过），应用未执行',
      rows: [{ subrule: '主机登录_kv_子规则', field: 'src_ip' }],
      guidance: '安装 Python 3.11+ 后重启宿主即可恢复',
      changeset: [{ subrule: '主机登录_kv_子规则', field: 'src_ip', action: 'set', standard: '用户ID' }],
      commands,
    },
  })
  const text = flattenText(tree)
  assert.match(text, /应用被拒（executor-unavailable）/)
  assert.match(text, /改走命令行/)
  assert.match(text, /--set "src_ip=用户ID"/, '命令必须整条可见（复制的基础）')

  // 复制按钮：整块命令进剪贴板（stub 掉 navigator.clipboard；Node 21+
  // 的全局 navigator 只有 getter，用 defineProperty 覆写再还原）
  let copied = null
  const originalNavigator = globalThis.navigator
  Object.defineProperty(globalThis, 'navigator', {
    value: { clipboard: { writeText: (textToCopy) => { copied = textToCopy } } },
    configurable: true,
  })
  try {
    findButton(tree, /复制命令/).props.onClick()
    assert.equal(copied, commands.join('\n'))
  } finally {
    Object.defineProperty(globalThis, 'navigator', { get: originalNavigator === undefined ? undefined : () => originalNavigator, configurable: true })
  }
})

test('#9 降级载荷经 RPC 桥透传：apply 回包的 commands 进 apply 状态（不走通道错误）', async () => {
  const fake = makeFakeConnection([
    { ok: true, value: { version: 1, ops: [{ subrule: '主机登录_kv_子规则', field: 'src_ip', action: 'set', standard: '用户ID' }] } },
    {
      ok: true,
      value: {
        ok: false,
        code: 'executor-unavailable',
        message: '未找到可用的 Python 解释器',
        rows: [{ subrule: '主机登录_kv_子规则', field: 'src_ip' }],
        guidance: '安装 Python 3.11+ 后重启宿主即可恢复',
        changeset: [{ subrule: '主机登录_kv_子规则', field: 'src_ip', action: 'set', standard: '用户ID' }],
        commands: ['python "x" --input "y"'],
      },
    },
  ])
  const exports = applyClientWithConnection(fake.connection)
  const model = draftModelFixture()
  exports.__testables.openTable(model)
  await new Promise((resolve) => setTimeout(resolve, 0))

  await exports.__testables.applyDraft(model.basis)
  await new Promise((resolve) => setTimeout(resolve, 0))

  const snapshot = exports.__testables.getApplySnapshot()
  assert.equal(snapshot.status, 'rejected')
  assert.equal(snapshot.code, 'executor-unavailable')
  assert.deepEqual(snapshot.commands, ['python "x" --input "y"'])
  // changeset 留在 host 回包里（agent 侧消费），client 不存不渲染（死载荷）
  assert.equal(snapshot.changeset, undefined)
  // 草稿保留
  assert.equal(exports.__testables.getDraftSnapshot().version, 1)
})

test('#9 RPC 桥：refreshEnv 走 env.status 端点，结论进 store；通道不在 → unknown', async () => {
  const fake = makeFakeConnection(
    [],
    [{ ok: true, value: { status: 'missing-interpreter', guidance: '安装 Python 3.11+ 后重启宿主即可恢复' } }],
  )
  const exports = applyClientWithConnection(fake.connection)
  exports.__testables.refreshEnv()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(fake.calls[0].payload.method, 'env.status', '环境状态必须走 #9 定案的 env.status 端点')
  assert.equal(exports.__testables.getEnvSnapshot().status, 'missing-interpreter')

  // 通道不在（headless / 老宿主）：unknown，不炸
  const noConn = applyClientWithConnection(undefined)
  noConn.__testables.refreshEnv()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(noConn.__testables.getEnvSnapshot().status, 'unknown')
})

// ------------------------------------------------------------ #10 事件标注

/** #10 契约模型的事件块（22 名单 + 每子规则事件事实）。 */
function eventModelFixture() {
  const base = draftModelFixture()
  return {
    ...base,
    events: [
      { subrule: '主机登录_kv_子规则', eventName: '', eventLevel: '', pending: true, pendingReason: 'missing', prevEventName: '' },
      { subrule: '告警_json_子规则', eventName: '可疑登录', eventLevel: '提醒', pending: true, pendingReason: 'invalid', prevEventName: '可疑登录' },
    ],
    eventCatalog: {
      threat: ['网络攻击', '病毒检测', '邮件告警', '终端告警', '蜜罐告警', '其他告警'],
      nonThreat: ['登录事件', '审计事件', '会话操作', '进程操作', '用户操作', '资源监控', '邮件操作', 'dns查询', 'dns响应', '数据库操作', 'ssh连接', '认证事件', 'telnet连接', '网络连接', 'web访问', '其他日志'],
      threatLevel: '提醒',
      nonThreatLevel: '信息',
    },
    summary: { ...base.summary, eventsPending: 2 },
  }
}

test('#10 宽面板页签：字段映射/事件标注双页签，事件标注页签渲染事件表与 ⚠️ 警告', () => {
  const { exports } = loadClient()
  const { ReviewTableBody } = exports.__testables
  const model = eventModelFixture()
  const draft = { available: true, version: 0, ops: [] }

  // 字段页签（缺省）：字段表照旧 + 双页签在场
  let tree = ReviewTableBody({ model, ui: { ...DRAFT_UI }, actions: noOpActions(), draft })
  let text = flattenText(tree)
  assert.match(text, /字段映射/)
  assert.match(text, /事件标注/)
  assert.match(text, /原始字段/)

  // 事件标注页签：事件表 + 警告
  tree = ReviewTableBody({ model, ui: { ...DRAFT_UI, view: 'events' }, actions: noOpActions(), draft })
  text = flattenText(tree)
  assert.match(text, /事件标注确认表/)
  assert.match(text, /待人工确认/)
  assert.match(text, /可疑登录/)
  assert.match(text, /重新执行字段映射/)
  assert.doesNotMatch(text, /原始字段/, '事件标注页签不渲染字段表')
})

test('#10 事件标注页签：三态行——已标注/待确认（缺）/待确认（名单外原值展示）', () => {
  const { exports } = loadClient()
  const { ReviewTableBody } = exports.__testables
  const model = eventModelFixture()
  // 把告警子规则补成合法标注（已标注态）
  model.events[1] = { subrule: '告警_json_子规则', eventName: '终端告警', eventLevel: '提醒', pending: false, pendingReason: '', prevEventName: '终端告警' }
  const draft = { available: true, version: 0, ops: [] }
  const tree = ReviewTableBody({ model, ui: { ...DRAFT_UI, view: 'events' }, actions: noOpActions(), draft })
  const text = flattenText(tree)
  // 缺值行：未标注提示
  assert.match(text, /未标注/)
  // 合法行：名称 + 联动级别说明
  assert.match(text, /终端告警/)
  assert.match(text, /随事件名称联动/)
  assert.match(text, /已标注/)
})

test('#10 事件标注页签：编辑态渲染 22 分类分组下拉，级别随选中联动展示', () => {
  const { exports } = loadClient()
  const { ReviewTableBody } = exports.__testables
  const model = eventModelFixture()
  const draft = { available: true, version: 0, ops: [] }
  const tree = ReviewTableBody({
    model,
    ui: { ...DRAFT_UI, view: 'events', eventEditing: '告警_json_子规则', eventQuery: '' },
    actions: noOpActions(),
    draft,
  })
  const text = flattenText(tree)
  // 分组标签 + 组内级别注明
  assert.match(text, /威胁组/)
  assert.match(text, /非威胁组/)
  assert.match(text, /提醒/)
  assert.match(text, /信息/)
  // 22 名单成员（锚点抽样）
  assert.match(text, /网络攻击/)
  assert.match(text, /其他日志/)
  // 原值展示（名单外值的改标注场景）
  assert.match(text, /可疑登录/)
})

test('#10 事件编辑：选分类名落草稿（setEvent 经 RPC 桥），取消零写入', async () => {
  const fake = makeFakeConnection([
    { ok: true, value: { version: 0, ops: [] } },
    { ok: true, value: { version: 1, ops: [{ subrule: '告警_json_子规则', field: '事件名称', action: 'setEvent', eventName: '终端告警', prevEventName: '可疑登录' }] } },
  ])
  const exports = applyClientWithConnection(fake.connection)
  const model = eventModelFixture()
  exports.__testables.openTable(model)
  await new Promise((resolve) => setTimeout(resolve, 0))

  await exports.__testables.pickEventName(model.basis, '告警_json_子规则', '终端告警', '可疑登录')
  await new Promise((resolve) => setTimeout(resolve, 0))

  // 落草稿的调用形状：draft.edit + setEvent 操作（键=子规则）
  const editCall = fake.calls.find((call) => call.payload.method === 'draft.edit')
  assert.ok(editCall, '应有 draft.edit 调用')
  assert.deepEqual(editCall.payload.payload.op, {
    subrule: '告警_json_子规则', field: '事件名称', action: 'setEvent', eventName: '终端告警', prevEventName: '可疑登录',
  })
  // 草稿状态回填
  assert.equal(exports.__testables.getDraftSnapshot().version, 1)
})

test('#10 灰区跳转：事件名称字段的「去标注」按钮切到事件标注页签', () => {
  const { exports } = loadClient()
  const { ReviewTableBody } = exports.__testables
  const model = eventModelFixture()
  const draft = { available: true, version: 0, ops: [] }
  let viewSwitched = null
  const tree = ReviewTableBody({
    model,
    ui: { ...DRAFT_UI, subrule: '主机登录_kv_子规则' },
    actions: { ...noOpActions(), onSwitchView: (view) => { viewSwitched = view }, onGotoEvents: () => { viewSwitched = 'events' } },
    draft,
  })
  const button = findButton(tree, /去标注/)
  assert.ok(button, '灰区事件名称旁应有去标注按钮')
  button.props.onClick()
  assert.equal(viewSwitched, 'events')
})

// ------------------------------------------------------------ #13 直达与会话记忆

test('#13 会话记忆：只记合法模型，键控隔离；resetForTest 归零', () => {
  const { exports } = loadClient()
  const T = exports.__testables
  T.resetForTest()
  const model = modelFixture()
  T.rememberSessionModel('s1', model)
  T.rememberSessionModel('s2', modelFixture())
  assert.equal(T.getSessionModel('s1'), model)
  assert.notEqual(T.getSessionModel('s2'), model, '会话之间键控隔离')
  // 不合法输入一律不记：无会话 id / 非模型
  T.rememberSessionModel(undefined, model)
  T.rememberSessionModel('', model)
  T.rememberSessionModel('s3', { title: 42 })
  assert.equal(T.getSessionModel('s3'), null)
  // 越界会话读不到
  assert.equal(T.getSessionModel('s-other'), null)
  // 归零
  T.resetForTest()
  assert.equal(T.getSessionModel('s1'), null)
  assert.deepEqual(T.getSessionModelsSnapshot(), {})
})

test('#13 右栏直达：better-sidebar 优先（openTab 带会话定址），原生 openTabIn/openTab 次之，全缺返回 false 不抛', () => {
  const { exports } = loadClient()
  const T = exports.__testables
  const calls = []
  // 形态①（0.1.2 线真机）：betterSidebar 在（含 getTab 查注册表）、原生不在
  const ctxBs = { ...makeClientCtx().ctx, get: (name) => (name === 'betterSidebar'
    ? {
        openTab: (seed, scope) => { calls.push(['bs', seed, scope]) },
        getTab: (id) => (id === T.TAB_ID ? { id } : undefined),
      }
    : undefined) }
  exports.apply(ctxBs)
  assert.equal(T.revealSidebarTab('s1'), true)
  assert.deepEqual(calls, [['bs', { type: T.TAB_ID }, { sessionId: 's1' }]], 'better-sidebar openTab 带会话定址优先')

  // 形态②（0.2.x 线宿主）：better-sidebar 不在、原生 openTabIn 在
  calls.length = 0
  const ctx = { ...makeClientCtx().ctx, get: (name) => (name === 'sidebarRight'
    ? {
        openTabIn: (sid, kind, opts) => { calls.push(['in', sid, kind, opts]) },
        openTab: (kind, opts) => { calls.push(['tab', kind, opts]) },
      }
    : undefined) }
  exports.apply(ctx)
  assert.equal(T.revealSidebarTab('s1'), true)
  assert.deepEqual(calls, [['in', 's1', 'parser-mapping-review', { revealIfOpened: true }]], '原生 openTabIn 带会话定址次之')

  // openTabIn 缺失 → openTab（无会话定址），页签类型与选项不变
  calls.length = 0
  const ctx2 = { ...makeClientCtx().ctx, get: (name) => (name === 'sidebarRight'
    ? { openTab: (kind, opts) => { calls.push(['tab', kind, opts]) } }
    : undefined) }
  exports.apply(ctx2)
  assert.equal(T.revealSidebarTab('s1'), true)
  assert.deepEqual(calls, [['tab', 'parser-mapping-review', { revealIfOpened: true }]])

  // 真机回归形态（0.1.2-rc.1 实证）：ctx 没有 get，服务是直接属性——
  // 只探 get 会让 reveal 静默失败（直达断链的另一半根因）
  calls.length = 0
  const ctxProp = makeClientCtx().ctx
  ctxProp.sidebarRight = { openTabIn: (sid, kind, opts) => { calls.push(['in', sid, kind, opts]) } }
  exports.apply(ctxProp)
  assert.equal(T.revealSidebarTab('s1'), true)
  assert.deepEqual(calls, [['in', 's1', 'parser-mapping-review', { revealIfOpened: true }]], '属性形态也应直达')

  // 服务缺位 / 空对象 / 抛错：一律 false，绝不炸
  const ctx3 = { ...makeClientCtx().ctx, get: () => undefined }
  exports.apply(ctx3)
  assert.equal(T.revealSidebarTab('s1'), false)
  const ctx4 = { ...makeClientCtx().ctx, get: () => ({}) }
  exports.apply(ctx4)
  assert.equal(T.revealSidebarTab('s1'), false)
  const ctx5 = { ...makeClientCtx().ctx, get: () => ({ openTabIn: () => { throw new Error('boom') } }) }
  exports.apply(ctx5)
  assert.equal(T.revealSidebarTab('s1'), false, '宿主侧抛错按不可用降级')
})

test('#13 胶囊：会话有表时带计数在场，点击优先拉起页签；无右栏服务降级直开模态', () => {
  const { exports } = loadClient()
  const T = exports.__testables
  T.resetForTest()
  const model = modelFixture()
  model.summary = { total: 2, matched: 1, unmatched: 1, eventsPending: 2 }

  const calls = []
  const { state, ctx } = makeClientCtx()
  ctx.get = () => ({ openTabIn: (sid, kind) => { calls.push([sid, kind]) } })
  exports.apply(ctx)
  const Pill = state.registrations.find((row) => row.options.id === 'parser-mapping-dock').component
  assert.ok(Pill, '胶囊应注册进 conversation.input.dock')

  // 本会话无表 → 不占 dock 位
  assert.equal(Pill({ sessionId: 's1' }), null)
  T.rememberSessionModel('s1', model)

  // 有表 → 药丸带可操作计数
  const tree = Pill({ sessionId: 's1' })
  const text = flattenText(tree)
  assert.match(text, /映射表/)
  assert.match(text, /未匹配 1/)
  assert.match(text, /事件待确认 2/)
  // 其它会话 → 不在
  assert.equal(Pill({ sessionId: 's-other' }), null)

  // 点击 → 拉起页签（openTabIn 带会话）；拉起成功不开模态
  tree.props.onClick()
  assert.deepEqual(calls, [['s1', 'parser-mapping-review']])
  assert.equal(T.getTableSnapshot(), null, '拉起成功时不开宽表模态')

  // 降级：右栏服务缺位 → 点击直接开宽表模态（模型进待展示态）
  const { state: state2, ctx: ctx2 } = makeClientCtx()
  exports.apply(ctx2)
  const Pill2 = state2.registrations.find((row) => row.options.id === 'parser-mapping-dock').component
  Pill2({ sessionId: 's1' }).props.onClick()
  assert.equal(T.getTableSnapshot(), model, '降级形态点击开模态')
  T.resetForTest()
})

test('#13 右栏页签注册：sidebarRightTabs 就绪即注册类型（id/kind/priority/guide）+ 内容体槽；服务缺位整段跳过', () => {
  const { exports } = loadClient()
  const T = exports.__testables
  const { state, ctx } = makeClientCtx()
  const tabsCalls = []
  const disposers = []
  let effectCleanup = null
  // inject 回调收 scope（官方 ui-chat 同款）：类型注销器经 scope.effect 接
  // 生命周期，内容体槽用 scope.slots——卸载时类型与内容体一起撤。
  const scope = {
    get: (name) => (name === 'sidebarRightTabs'
      ? { register: (entry) => { tabsCalls.push(entry); return () => { disposers.push(entry.id) } } }
      : undefined),
    effect: (setup) => { effectCleanup = setup(); return () => {} },
    slots: ctx.slots,
  }
  // apply 现注册两条 inject（原生 sidebarRightTabs + betterSidebar——真机
  // 0.1.2 线的实际右栏）；这里只喂原生路，betterSidebar 路 scope.get 不给。
  const injectNames = []
  ctx.inject = (names, cb) => { injectNames.push(names[0]); cb(scope) }
  exports.apply(ctx)
  assert.ok(injectNames.includes('sidebarRightTabs'))
  assert.ok(injectNames.includes('betterSidebar'), 'better-sidebar 路也应等待（0.1.2 线真机形态）')

  // 类型条目：双定址（id=槽键 / kind=open 定址）+ builtin 档 + 引导页入口
  assert.equal(tabsCalls.length, 1)
  assert.equal(tabsCalls[0].id, T.TAB_ID)
  assert.equal(tabsCalls[0].kind, T.TAB_KIND)
  assert.equal(tabsCalls[0].priority, 'builtin')
  assert.equal(tabsCalls[0].title(), '标准字段映射表')
  assert.ok(Array.isArray(tabsCalls[0].guide) && tabsCalls[0].guide.length === 1)
  assert.equal(tabsCalls[0].guide[0].title(), '标准字段映射表')

  // 内容体槽：类型注册成功才挂（顺序守卫），keyed 按 TAB_ID 定址
  assert.ok(state.injectedKeys.includes('sidebar.right.pane.tab'))
  const pane = state.registrations.find((row) => row.options.name === 'sidebar.right.pane.tab')
  assert.ok(pane, '内容体注册应在')
  assert.equal(pane.options.key, T.TAB_ID)
  assert.deepEqual(pane.options.inject('s-fast'), { sessionId: 's-fast' })
  assert.equal(typeof pane.component, 'function')
  // 卸载时类型注销器被调用（不残留悬空页签——Spec 轴 minor 3）
  assert.equal(typeof effectCleanup, 'function', 'scope.effect 应登记注销器')
  effectCleanup()
  assert.deepEqual(disposers, [T.TAB_ID])

  // 服务缺位（scope.get 回 undefined / register 抛错）→ 不挂内容体、不炸
  const bare = makeClientCtx()
  bare.ctx.inject = (names, cb) => cb({ get: () => undefined })
  exports.apply(bare.ctx)
  assert.equal(bare.state.injectedKeys.includes('sidebar.right.pane.tab'), false)
  const throwing = makeClientCtx()
  throwing.ctx.inject = (names, cb) => cb({ get: () => ({ register: () => { throw new Error('boom') } }) })
  exports.apply(throwing.ctx)
  assert.equal(throwing.state.injectedKeys.includes('sidebar.right.pane.tab'), false)

  // 真机回归形态（0.1.2-rc.1 实证）：scope 没有 get，服务是直接属性——
  // 只探 get 会让注册静默跳过（右栏「+」引导页看不到条目的根因）
  const propOnly = makeClientCtx()
  const propTabsCalls = []
  const propScope = { sidebarRightTabs: { register: (entry) => { propTabsCalls.push(entry); return () => {} } } }
  propOnly.ctx.inject = (names, cb) => cb(propScope)
  exports.apply(propOnly.ctx)
  assert.equal(propTabsCalls.length, 1, '属性形态的 sidebarRightTabs 也应注册上')
  assert.equal(propTabsCalls[0].kind, T.TAB_KIND)
  assert.ok(propOnly.state.injectedKeys.includes('sidebar.right.pane.tab'), '内容体也应挂上')

  // 真机形态完整版（第二轮真机验证实证）：client ctx **连 inject 都没有**
  // （deck 源码「老宿主没有 ctx.inject」分支同款）→ 直连路径注册
  const noInject = makeClientCtx()
  const noInjectCalls = []
  noInject.ctx.sidebarRightTabs = { register: (entry) => { noInjectCalls.push(entry); return () => {} } }
  exports.apply(noInject.ctx)
  assert.equal(noInjectCalls.length, 1, '无 inject 宿主形态也应注册上（直连路径）')
  assert.equal(noInjectCalls[0].kind, T.TAB_KIND)
  assert.ok(noInject.state.injectedKeys.includes('sidebar.right.pane.tab'), '内容体也应挂上')

  // 真机形态终版（第三轮实证）：标准 cordis 代理 ctx——未声明 inject 的属性
  // 访问被守卫拦截并抛错（"cannot get property ... without inject"）。
  // 期望：不炸插件、按「服务不在」降级（报错进 TAB_DEBUG，轮询自然失败收场）
  const guarded = makeClientCtx()
  const guardedProxyCtx = new Proxy(guarded.ctx, {
    get(target, prop) {
      if (prop === 'sidebarRightTabs') {
        throw new Error('cannot get property "sidebarRightTabs" without inject')
      }
      return target[prop]
    },
  })
  exports.apply(guardedProxyCtx)
  assert.equal(guarded.state.injectedKeys.includes('sidebar.right.pane.tab'), false, '守卫拦截按服务不在降级')
  // reveal 同理不炸
  assert.equal(T.revealSidebarTab('s1'), false)
})

test('#13 页签内容体：读会话记忆渲染计数与「打开大表」；无表空态指路', () => {
  const { exports } = loadClient()
  const T = exports.__testables
  T.resetForTest()
  // 空态（本会话无表）
  const empty = T.MappingSidebarTab({ sessionId: 's1' })
  assert.match(flattenText(empty), /还没有确认表/)
  assert.match(flattenText(empty), /展开表格/)

  const model = modelFixture()
  model.summary = { total: 2, matched: 1, unmatched: 1, eventsPending: 2 }
  T.rememberSessionModel('s1', model)
  const tree = T.MappingSidebarTab({ sessionId: 's1' })
  const text = flattenText(tree)
  assert.match(text, /标准字段映射表/)
  assert.match(text, /共 2 个字段/)
  assert.match(text, /未匹配 1/)
  assert.match(text, /事件待确认 2/)
  // 打开大表：把模型交给宽面板模态（#12 复用，不重开工作区）
  const btn = findButton(tree, /打开大表/)
  assert.ok(btn, '应有打开大表按钮')
  btn.props.onClick()
  assert.equal(T.getTableSnapshot(), model)
  // 其它会话读不到（键控隔离）
  assert.match(flattenText(T.MappingSidebarTab({ sessionId: 's-other' })), /还没有确认表/)
  T.resetForTest()
})

test('#13 指引锚点：guide 手动调整节写准 UI 形态；配置路径流程节提到确认工具', async () => {
  const { readFile } = await import('node:fs/promises')
  const guide = await readFile(
    new URL('../skills/parser-skills/field-mapping/guide.md', import.meta.url),
    'utf8',
  )
  // 手动调整四行（#11 落的）中的第一行随 #13 扩写：UI 形态写准
  const confirmLine = guide.split('\n').find((line) => line.includes('宿主提供确认工具'))
  assert.ok(confirmLine, '手动调整节应有确认工具指引行')
  for (const keyword of ['右侧边栏', '胶囊', '模态', '勿编造']) {
    assert.ok(confirmLine.includes(keyword), `确认工具指引应提到「${keyword}」（#13 描述准确性）`)
  }
  // 配置路径流程节锚点：第 3 步收口后提到确认工具（用户已同意的规格偏离，
  // 偏离留痕在票 #13）
  const configSection = guide.slice(guide.indexOf('## 配置路径流程'))
  assert.ok(configSection.includes('parser_mapping_review'), '配置路径流程节应提到确认工具（#13 锚点）')
  assert.ok(configSection.indexOf('parser_mapping_review') < configSection.indexOf('## 手动调整'), '锚点在流程节内')
})
