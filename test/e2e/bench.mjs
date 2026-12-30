/**
 * e2e 测试台（票 #11 的 seam 本体）。
 *
 * 形态照官方先例（ui-tool 的 toolview 槽测试，规格 Testing Decisions 点名的
 * 参照）：SlotTestRuntime（真实 Cordis Context + 真实 SlotRegistry + 真实
 * React 渲染，jsdom），挂真实 ui-conversation / ui-chat / ui-tool 三包；
 * 会话事件流喂 tool/result（meta = 表模型）。在官方 bench 之上叠加本插件两半：
 * - host 半经真实 apply 挂在同一 ctx（tools/skills 服务给测试桩收下注册）；
 * - connection 服务是测试桥：rpc.call 直通 host 半挂出的 /api/p2p routeFetch
 *   （Request 进 / Response 出，信封解析、路径校验、端点分发全真，传输进程内）；
 * - client 半是 lib/client.js 的 __ModuleLoader__ 工厂产物，factory 喂真实
 *   React（与运行时同一份模块实例），mount 上同一 ctx。
 * 除 tools/skills 注册表、connection 传输层与五个轻量服务桩
 * （configForms/uiWorkspace/sidebarRight/sidebarRightTabs/fileDrag）外全部
 * 真实；技能脚本（python）由 apply 服务按真实链路执行。
 */

import { mkdtempSync, cpSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

import { vi } from 'vitest'
import React from 'react'
import { SlotTestRuntime, stubConfigForm, contextMenuHook } from '@deepseek-ai/dsh-client-test-runtime'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { apply as applyConversation, inject as injectConversation } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { apply as applyChat, inject as injectChat } from '@deepseek-ai/dsh-client-ui-chat/client'
import { apply as applyTool, inject as injectTool } from '@deepseek-ai/dsh-client-ui-tool/client'

// host 半与 client bundle 都是纯 Node 可加载的 ESM（host 半的 import.meta.url
// 是 file 协议语义 + spawn python；client bundle 只碰 window/document）。用
// createRequire 的 require(esm) 原生加载：vite 的转换管线会把 import.meta.url
// 改写成非 file 协议（fileURLToPath 当场炸），而动态 import(file://) 也会被
// vite 拦截——require 是唯一全程原生的通道。仓库根锚点用 process.cwd()
// （vitest 的 include/配置路径本就以 cwd 为根，import.meta.url 在 vite 管线
// 里不可靠）。
const repoRoot = process.cwd()
const requireNative = createRequire('file://' + repoRoot + '/')
const host = requireNative(join(repoRoot, 'lib', 'index.js'))

import './module-loader.setup.mjs' // 副作用：window.__ModuleLoader__
import { registrations } from './module-loader.setup.mjs'
// client bundle 原生加载：执行 window.__ModuleLoader__.load(...) 登记
// （loader 已由 setup 挂好，这里的导入顺序在它之后）。
requireNative(join(repoRoot, 'lib', 'client.js'))

const SID = 's-e2e'

/** client bundle 的插件形态（工厂产物，文件内单例——模块级 store 是它的形态）。 */
let clientPluginMemo = null
function loadClientPlugin() {
  if (clientPluginMemo === null) {
    const registration = registrations.get('parser2plugin')
    if (registration === undefined) throw new Error('bench: client bundle 未登记（lib/client.js 未执行？）')
    clientPluginMemo = registration.factory((spec) => {
      if (spec === 'react') return React
      throw new Error(`bench: client bundle 要求了不该要的模块：${spec}`)
    })
  }
  return clientPluginMemo
}

/** 测试台根布局：main（keyed，conversation 面板的家）+ shell.overlay（替换确认卡）+ details。 */
const LAYOUT_CHILDREN = {
  main: { kind: 'keyed', scope: 'root' },
  details: { kind: 'single', scope: 'session' },
  'shell.overlay': { kind: 'list', scope: 'root' },
}

function AppRoot({ renderSlot }) {
  return React.createElement(React.Fragment, null,
    renderSlot('main', {}, { entryKey: 'conversation' }),
    renderSlot('shell.overlay', {}),
  )
}

/** 会话事件流（官方 toolSessionEvents 同构）：把 tool-result 节点投影成 chat 事件。 */
function toolSessionEvents(nodes) {
  const firstTime = nodes[0]?.callTime ?? nodes[0]?.time ?? 0
  const entries = [
    { type: 'event', event: { seq: 1, time: firstTime - 2, type: 'turn/start', data: { turn: 1 } } },
    { type: 'event', event: { seq: 2, time: firstTime - 1, type: 'step/start', data: { turn: 1, step: 1 } } },
  ]
  nodes.forEach((node, index) => {
    const callSeq = 3 + index * 2
    entries.push({
      type: 'event',
      event: {
        seq: callSeq, time: node.callTime ?? node.time - 1, type: 'tool/call',
        data: { turn: 1, step: 1, callId: node.callId, name: node.call.name, arguments: node.call.argsRaw },
      },
    })
    entries.push({
      type: 'event',
      event: {
        seq: callSeq + 1, time: node.time, type: 'tool/result',
        data: {
          turn: 1, step: 1,
          message: {
            id: `result-${node.callId}`, role: 'user',
            source: { kind: 'tool', callId: node.callId },
            // 0.2.2 wire 形状：content 是扁平块数组（isError 在 message 级），
            // 旧线的 {type:'tool-result'} 壳已去掉（rootResult 直读 message.content）。
            content: node.content.map((b) => ({ ...b })),
            isError: node.isError,
          },
          ...(node.error === undefined ? {} : { error: node.error }),
          ...(node.meta === undefined ? {} : { meta: node.meta }),
        },
        surfaceOp: 'append',
      },
    })
  })
  return entries
}

/** 把 fixture 拷进临时目录（应用会锚定原产物名落新产物，不能污染仓库 fixture）。 */
export function makeTempFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'p2p-e2e-'))
  const src = join(repoRoot, 'test', 'fixtures', 'mapping')
  cpSync(src, dir, { recursive: true })
  return {
    dir,
    args: {
      mapped: join(dir, 'mapped-subrules.json'),
      candidates: join(dir, 'candidates.json'),
      kind: 'subrules',
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}

/**
 * 45 字段的大 fixture（子规则A 24 行 / 子规则B 21 行，状态交替）——分页
 * 验收需要超过一页的数据量；形状对齐 reviewFromPaths 的最小读取面
 * （mapped：normalize 条目；candidates：fields[].candidates/value_profiles）。
 */
export function makeBigTempFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'p2p-e2e-big-'))
  const fields = []
  for (let i = 1; i <= 45; i++) {
    const field = `f${String(i).padStart(2, '0')}`
    fields.push({
      field,
      subrule: i <= 24 ? '子规则A' : '子规则B',
      mapped: i % 2 === 0,
    })
  }
  const mapped = [
    { name: '子规则A', parser: { name: 'delimitWithKeyMap', tab: '=', delimit: ' ' },
      normalize: fields.filter((f) => f.subrule === '子规则A').map((f) => ({
        index: f.field, field: f.mapped ? 'src_address' : null,
        entity: f.mapped ? '流量' : null, sim: f.mapped, core: false,
      })) },
    { name: '子规则B', parser: { name: 'json', tab: '=', delimit: ' ' },
      normalize: fields.filter((f) => f.subrule === '子规则B').map((f) => ({
        index: f.field, field: f.mapped ? 'dst_address' : null,
        entity: f.mapped ? '流量' : null, sim: f.mapped, core: false,
      })) },
  ]
  const candidates = {
    fields: fields.map((f) => ({
      field: f.field,
      enum_short_circuit: null,
      value_profiles: [{
        owner: f.subrule, source: 'sample', scanned_lines: 1, hit_lines: 1,
        empty_count: 0, distinct_count: 1, values: { v: 1 },
      }],
      candidates: [
        { name: '源地址', score: 1.0, field_name: 'src_address', by_stripped: '', object: '流量', type: 'IP', description: '', enum_whitelist: [] },
      ],
    })),
  }
  const mappedPath = join(dir, 'mapped-subrules.json')
  const candidatesPath = join(dir, 'candidates.json')
  writeFileSync(mappedPath, JSON.stringify(mapped, null, 2))
  writeFileSync(candidatesPath, JSON.stringify(candidates, null, 2))
  return {
    dir,
    args: { mapped: mappedPath, candidates: candidatesPath, kind: 'subrules' },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}

/**
 * 建一个完整测试台：挂 host 半 + 三官方包 + client 半，会话里带一条
 * parser_mapping_review 的真实工具结果（execute 跑真实 fixture）。
 * @param options - fixture：自定义 fixture（如大表分页用），缺省拷仓库 fixture；
 *   live：true 时初始事件只到 tool/call（运行中），tool/result 由返回句柄的
 *   appendResult() 后补——驱动 #13 的实时跃迁（结果到达时组件已挂载）。
 * @returns 频道句柄：{runtime, view, definition, value, fixture, sidebar,
 *   appendResult?}——sidebar 是 sidebarRight 服务桩（断言 openTabIn/openTab）。
 */
export async function createBench(options = {}) {
  const { fixture: presetFixture, live, sidebarRight: sidebarRightOverride, sidebarRightTabs: sidebarRightTabsOverride, betterSidebar: betterSidebarOverride } = options
  const runtime = await SlotTestRuntime.create()

  // —— contextMenu root prop（官方 contextMenuHook 助手；真包还要 shortcuts
  // 服务，这里只喂触发器绑定，未 stub 的激活大声失败）——
  runtime.slots.provideRoot({ props: { useContextMenu: contextMenuHook() } })
  // jsdom 没有 document.fonts（InputBar 的 observeControlRow 挂 loadingdone）。
  if (document.fonts === undefined || document.fonts === null) {
    Object.defineProperty(document, 'fonts', {
      value: { addEventListener() {}, removeEventListener() {} },
      configurable: true,
    })
  }

  // —— remote 命名空间（runtime 自带 TestRemote）：文件路径点击的归宿 ——
  runtime.remote.provideNamespaces({
    session: { openWorkspacePath: vi.fn(async () => ({ ok: true, value: { opened: true } })) },
  })

  // —— 服务桩面（0.2.2 线 ui-conversation / ui-chat 的 inject 需要）——
  const locale = new LocaleRuntime(runtime.ctx)
  runtime.ctx.provide('locale', locale)
  runtime.slots.installLocale(locale)
  runtime.ctx.provide('configForms', {
    get: () => stubConfigForm().scope,
    // ui-conversation 订阅 developerTools.enabled 刷新视图列表（0.2.2 线）。
    developerTools: { enabled: { getSnapshot: () => false, subscribe: () => () => {} } },
  })
  runtime.ctx.provide('uiWorkspace', { openSession: vi.fn() })
  // #13：sidebarRight 桩带 openTabIn（0.1.2 宿主线）与 openTab（双线共有），
  // 插件的直达逻辑按能力探测择优——断言面就是这两个 mock。可传
  // sidebarRight: {} 模拟「服务在但无 open 方法」的降级形态；传
  // sidebarRight: null 模拟 0.1.2-alpha.2 真机（原生右栏服务不存在，
  // better-sidebar 是实际右栏）。
  const sidebarRight = sidebarRightOverride === null ? null : (sidebarRightOverride ?? { openResource: vi.fn(), openTab: vi.fn(), openTabIn: vi.fn() })
  if (sidebarRight !== null) runtime.ctx.provide('sidebarRight', sidebarRight)
  // #13：sidebarRightTabs 注册表桩（真宿主里由右栏壳层提供）——插件的
  // ctx.inject(['sidebarRightTabs']) 等到它即注册页签类型。传
  // sidebarRightTabs: null 模拟 0.1.2-alpha.2 真机（无此服务，原生路空收场）。
  const sidebarTabs = sidebarRightTabsOverride === null ? null : (sidebarRightTabsOverride ?? { register: vi.fn(() => () => {}), get: vi.fn(), subscribe: vi.fn(() => () => {}) })
  if (sidebarTabs !== null) runtime.ctx.provide('sidebarRightTabs', sidebarTabs)
  // #13：betterSidebar 桩（0.1.2 线真机的实际右栏——dsh-better-sidebar 以
  // ctx.provide('betterSidebar') 开放服务；契约照其 src/client/service.ts：
  // registerTab/getTab/openTab(seed, scope)）。默认提供；传 betterSidebar: null
  // 模拟「宿主未装 better-sidebar」（0.2.x 线形态，原生路接管）。
  const betterTabs = new Map()
  const betterSidebar = betterSidebarOverride === null ? null : (betterSidebarOverride ?? {
    version: '0.18.0-alpha.0',
    features: ['badge', 'tabLifecycle', 'updateTab', 'openFile', 'targetedOpen', 'stateSubscription', 'tabMeta', 'pluginSettings'],
    registerTab: vi.fn((descriptor) => { betterTabs.set(descriptor.id, descriptor); return () => { betterTabs.delete(descriptor.id) } }),
    getTab: vi.fn((id) => betterTabs.get(id)),
    getTabs: vi.fn(() => [...betterTabs.values()]),
    isTabEnabled: vi.fn(() => true),
    openTab: vi.fn(),
    closeTab: vi.fn(),
    subscribe: vi.fn(() => () => {}),
    getSnapshot: vi.fn(() => ({})),
    subscribeState: vi.fn(() => () => {}),
  })
  if (betterSidebar !== null) runtime.ctx.provide('betterSidebar', betterSidebar)
  runtime.ctx.provide('fileDrag', { actions: {} })

  // —— host 半接线：tools/skills 测试桩 + connection 桥 ——
  const registeredTools = []
  runtime.ctx.provide('tools', { register: (definition) => { registeredTools.push(definition) } })
  runtime.ctx.provide('skills', { registerProvider: () => () => {} })
  let routeFetch = null
  let rpcSeq = 0
  runtime.ctx.provide('connection', {
    // ui-chat 的 chat flow 读 connection.state（断连时降级提示）——测试台恒在线。
    state: { getSnapshot: () => 'connected', subscribe: () => () => {} },
    fetch: {
      register(options) {
        if (options.path === '/api/p2p') routeFetch = options.fetch
        return () => {}
      },
    },
    rpc: {
      async call(carrier, channel, call) {
        if (routeFetch === null) throw new Error('bench: /api/p2p 路由尚未挂上（host 半没跑？）')
        const request = new Request(`http://e2e${carrier}/${channel}`, {
          method: 'POST',
          body: JSON.stringify({ type: 'client-request', rpcId: `r-${++rpcSeq}`, payload: call }),
        })
        const response = await routeFetch(request)
        const body = await response.json()
        return body.result
      },
    },
  })

  // host 半（真实 apply：工具注册、技能提供方、/api/p2p 路由、草稿与应用服务）。
  await runtime.mount(host)
  const definition = registeredTools[0]
  if (definition === undefined) throw new Error('bench: host 半没注册出工具')

  // 真实执行工具（读 fixture 组装表模型）→ 组装会话事件。
  const fixture = presetFixture ?? makeTempFixture()
  const value = await definition.execute(fixture.args)
  const rendered = definition.output.render(fixture.args, value)
  const node = {
    kind: 'tool-result', seq: 3, time: 3_000, callId: 'c1',
    call: { name: definition.name, argsRaw: JSON.stringify(fixture.args) },
    callTime: 2_500,
    content: rendered, isError: false, subCalls: [],
    meta: value,
  }

  await runtime.sessions.add({
    id: SID,
    summary: { title: 'S', displayTitle: 'S' },
    // live 模式：初始窗口去掉 tool/result（组件以 running 阶段挂载），
    // result 事件由 appendResult 后补——与真机「结果实时到达」同构。
    events: live
      ? toolSessionEvents([node]).filter((entry) => entry.event.type !== 'tool/result')
      : toolSessionEvents([node]),
    session: {
      loadOlder: vi.fn(),
      prompt: vi.fn(async () => ({ ok: true, value: { accepted: true } })),
    },
  })
  // mainView 保留 → ui-session 的 publishMain 把它定为当前会话（会话面从
  // hero 空态进入 active，session-maybe 槽解析到它）。
  const mainRef = runtime.sessions.retain(SID, { source: 'mainView' })
  await runtime.root.declare(LAYOUT_CHILDREN, AppRoot)

  // 三官方包（真实 slot 声明与消费：conversation 声明 composer.dock，tool 消费
  // tool.call.toolview 的 keyed 注册）。
  await runtime.mount({ inject: [...injectConversation], apply: applyConversation })
  await runtime.mount({ inject: [...injectChat], apply: applyChat })
  await runtime.mount({ inject: [...injectTool], apply: applyTool })

  // client 半（真实工厂产物 mount 上同一 ctx）。模块级 store 跨 bench 存活，
  // 每个台起点归零——各 bench 密封，不继承上一场的表模型/草稿/挂起确认。
  const clientPlugin = loadClientPlugin()
  clientPlugin.__testables.resetForTest()
  await runtime.mount({ name: clientPlugin.name, inject: clientPlugin.inject, apply: clientPlugin.apply })

  const view = runtime.renderRoot()
  return {
    runtime, view, definition, value, fixture,
    sidebar: sidebarRight,
    sidebarTabs,
    betterSidebar,
    ...(live
      ? { appendResult: async () => {
          const resultEntry = toolSessionEvents([node]).find((entry) => entry.event.type === 'tool/result')
          await runtime.sessions.appendEvent(SID, resultEntry)
          await runtime.flush()
        } }
      : {}),
  }
}
