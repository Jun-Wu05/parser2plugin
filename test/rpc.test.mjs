/**
 * #6 切片 2：RPC 通道（lib/rpc.js）的公开面。
 *
 * seam（票 #6 定案评论）：第三方插件 Remote 通路照 deck 先例——
 * host 半 connection.fetch.register 在 /api/p2p 挂精确路由（不需要
 * webServer 注入），client 半 conn.rpc.call('/api','p2p',{method,payload})。
 * wire 信封（与 deck rpcChannel 同构，#596 的实测结论）：
 *   请求 {type:'client-request', rpcId, payload:{method, payload}}
 *   响应 {type:'server-response', rpcId, result:{ok, value|error}}
 *
 * 本文件用真 Request 对象打 routeFetch——这是「client → host」这条
 * seam 在无浏览器环境下最小而真实的观测点（信封、端点分发、错误面）。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { RPC_ROUTE, createRpcHandler } from '../lib/rpc.js'
import { createDraftService } from '../lib/draft.js'
import { createApplyService } from '../lib/apply.js'

const BASIS = { mapped: 'D:\\tmp\\产物A_映射后.json', candidates: 'D:\\tmp\\产物A_候选.json', kind: 'subrules' }

/** 造一个带应用服务的完整 handler（#7 起 apply 是通道的第三个服务）。 */
function makeHandler(runAdjust) {
  const draft = createDraftService()
  const apply = createApplyService({ draft, runAdjust })
  return { draft, handler: createRpcHandler({ draft, apply }) }
}

/** 按真实 client 形状造请求（conn.rpc.call 载体）。 */
function makeRequest(call) {
  return new Request('http://host' + RPC_ROUTE, {
    method: 'POST',
    body: JSON.stringify({ type: 'client-request', rpcId: 'r-1', payload: call }),
  })
}

/** 解响应信封。 */
async function readReply(response) {
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.type, 'server-response')
  assert.equal(body.rpcId, 'r-1')
  return body.result
}

test('通道路由是定案值 /api/p2p（两半字面量的钉死在 plugin.test 的桥接断言）', () => {
  assert.equal(RPC_ROUTE, '/api/p2p')
})

test('draft.get：未知基准 → v0 空草稿（ok 信封）', async () => {
  const { handler } = makeHandler()
  const result = await readReply(await handler.routeFetch(makeRequest({ method: 'draft.get', payload: BASIS })))
  assert.deepEqual(result, { ok: true, value: { version: 0, ops: [] } })
})

test('draft.edit / draft.get / draft.discard 全链路：操作计入草稿并回版本号', async () => {
  const { handler } = makeHandler()

  const edited = await readReply(await handler.routeFetch(makeRequest({
    method: 'draft.edit',
    payload: { basis: BASIS, op: { subrule: 'r1', field: 'src_ip', action: 'set', standard: '源地址', alias: 'src_address' } },
  })))
  assert.deepEqual(edited, {
    ok: true,
    value: {
      version: 1,
      ops: [{ subrule: 'r1', field: 'src_ip', action: 'set', standard: '源地址', alias: 'src_address' }],
    },
  })

  // get 回读同一版本
  const got = await readReply(await handler.routeFetch(makeRequest({ method: 'draft.get', payload: BASIS })))
  assert.deepEqual(got.value.version, 1)

  // discard 清空
  const discarded = await readReply(await handler.routeFetch(makeRequest({ method: 'draft.discard', payload: BASIS })))
  assert.deepEqual(discarded.value, { version: 0, ops: [] })
})

test('未知端点：ok:false + internal 错误信封（不是 404 不是异常）', async () => {
  const { handler } = makeHandler()
  // 合法形状但未注册的端点名（中文名会在信封校验层被拒，测不到这个分支）
  const result = await readReply(await handler.routeFetch(makeRequest({ method: 'draft.nope', payload: {} })))
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'internal')
  assert.match(result.error.message, /draft\.nope/)
})

test('非法端点名：bad-request（信封校验层拦下，不分发）', async () => {
  const { handler } = makeHandler()
  const result = await readReply(await handler.routeFetch(makeRequest({ method: '不存在的端点', payload: {} })))
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'gateway/bad-request')
  assert.match(result.error.message, /endpoint/)
})

test('处理函数抛错：折成 ok:false 错误信封（信封不炸、通道不死）', async () => {
  const { handler } = makeHandler()
  const result = await readReply(await handler.routeFetch(makeRequest({
    method: 'draft.edit',
    payload: { basis: null, op: { subrule: 'r1', field: 'f', action: 'clear' } },
  })))
  assert.equal(result.ok, false)
  assert.match(result.error.message, /basis/)
})

test('信封校验：非 POST 拒 405、坏 JSON 拒 400、缺 payload 拒 bad-request', async () => {
  const { handler } = makeHandler()

  const get = await handler.routeFetch(new Request('http://host' + RPC_ROUTE, { method: 'GET' }))
  assert.equal(get.status, 405)

  const badJson = await handler.routeFetch(new Request('http://host' + RPC_ROUTE, {
    method: 'POST', body: '不是 JSON',
  }))
  assert.equal(badJson.status, 400)

  const noPayload = await readReply(await handler.routeFetch(new Request('http://host' + RPC_ROUTE, {
    method: 'POST', body: JSON.stringify({ type: 'client-request', rpcId: 'r-1' }),
  })))
  assert.equal(noPayload.ok, false)
  assert.equal(noPayload.error.code, 'gateway/bad-request')
  assert.match(noPayload.error.message, /payload/)
})

test('路径校验：不在本通道上的请求拒 bad-request（防路由错挂）', async () => {
  const { handler } = makeHandler()
  const result = await readReply(await handler.routeFetch(new Request('http://host/api/别的通道', {
    method: 'POST',
    body: JSON.stringify({ type: 'client-request', rpcId: 'r-1', payload: { method: 'draft.get', payload: BASIS } }),
  })))
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'gateway/bad-request')
})

// ---------- draft.apply（#7）：应用走按钮通道，结果装在信封 value 里 ----------

test('draft.apply：成功——应用结果原样回信封 value（ok:true 双层）', async () => {
  const { handler } = makeHandler(async () => ({
    code: 0,
    payload: { status: 'success', output: 'D:\\tmp\\产物A_映射后_归属调整.json', export: 'D:\\tmp\\归属调整配置_20261217_1200.txt', sets: [], clears: [] },
  }))
  // 先攒一条草稿再应用
  await readReply(await handler.routeFetch(makeRequest({
    method: 'draft.edit',
    payload: { basis: BASIS, op: { subrule: 'r1', field: 'src_ip', action: 'set', standard: '源地址' } },
  })))
  const result = await readReply(await handler.routeFetch(makeRequest({ method: 'draft.apply', payload: BASIS })))
  assert.deepEqual(result, {
    ok: true,
    value: {
      ok: true,
      output: 'D:\\tmp\\产物A_映射后_归属调整.json',
      export: 'D:\\tmp\\归属调整配置_20261217_1200.txt',
      sets: [],
      clears: [],
    },
  })
})

test('draft.apply：脚本拒绝——拒绝结果也是正常回包（value.ok:false + 行级标红），不是传输错误', async () => {
  const { handler } = makeHandler(async () => ({
    code: 1,
    payload: { status: 'error', code: 'mapping_not_found', message: '目标字段「src_ip」没有可清除的归属映射标注（field 为空）' },
    stderr: '',
  }))
  await readReply(await handler.routeFetch(makeRequest({
    method: 'draft.edit',
    payload: { basis: BASIS, op: { subrule: 'r1', field: 'src_ip', action: 'clear' } },
  })))
  const result = await readReply(await handler.routeFetch(makeRequest({ method: 'draft.apply', payload: BASIS })))
  assert.equal(result.ok, true, '信封层 ok：拒绝是业务结果不是通道故障')
  assert.equal(result.value.ok, false)
  assert.equal(result.value.code, 'mapping_not_found')
  assert.deepEqual(result.value.rows, [{ subrule: 'r1', field: 'src_ip' }])
})

test('draft.apply：坏基准折成 ok:false 错误信封（信封不炸）', async () => {
  const { handler } = makeHandler(async () => ({ code: 0, payload: { status: 'success', output: 'x', export: 'y', sets: [], clears: [] } }))
  const result = await readReply(await handler.routeFetch(makeRequest({ method: 'draft.apply', payload: { mapped: '', candidates: 'x', kind: 'subrules' } })))
  assert.equal(result.ok, false)
  assert.match(result.error.message, /mapped/)
})

// ---------- env.status（#9）：三级探测结论的面板通道 ----------
//
// 面板环境状态 chip（#9）经此端点拿 preflight 结论：缺解释器/缺依赖的
// 安装指引、探测选中的解释器。preflight 是可选服务——缺席时端点回
// unknown（通道形状稳定，老装配不炸）。

test('env.status：回传 preflight 结论原样（status/guidance 透传）', async () => {
  const draft = createDraftService()
  const apply = createApplyService({ draft, runAdjust: async () => ({ code: 0, payload: { status: 'success' }, stderr: '' }) })
  const handler = createRpcHandler({
    draft,
    apply,
    preflight: { check: async () => ({ status: 'missing-interpreter', guidance: '安装 Python 3.11+ 后重启宿主' }) },
  })
  const result = await readReply(await handler.routeFetch(makeRequest({ method: 'env.status', payload: {} })))
  assert.deepEqual(result, {
    ok: true,
    value: { status: 'missing-interpreter', guidance: '安装 Python 3.11+ 后重启宿主' },
  })
})

test('env.status：preflight 缺席（老装配）→ status unknown，不是通道错误', async () => {
  const { handler } = makeHandler()
  const result = await readReply(await handler.routeFetch(makeRequest({ method: 'env.status', payload: {} })))
  assert.equal(result.ok, true)
  assert.equal(result.value.status, 'unknown')
})
