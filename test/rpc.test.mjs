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

const BASIS = { mapped: 'D:\\tmp\\产物A_映射后.json', candidates: 'D:\\tmp\\产物A_候选.json', kind: 'subrules' }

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
  const handler = createRpcHandler({ draft: createDraftService() })
  const result = await readReply(await handler.routeFetch(makeRequest({ method: 'draft.get', payload: BASIS })))
  assert.deepEqual(result, { ok: true, value: { version: 0, ops: [] } })
})

test('draft.edit / draft.get / draft.discard 全链路：操作计入草稿并回版本号', async () => {
  const handler = createRpcHandler({ draft: createDraftService() })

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
  const handler = createRpcHandler({ draft: createDraftService() })
  // 合法形状但未注册的端点名（中文名会在信封校验层被拒，测不到这个分支）
  const result = await readReply(await handler.routeFetch(makeRequest({ method: 'draft.apply', payload: {} })))
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'internal')
  assert.match(result.error.message, /draft\.apply/)
})

test('非法端点名：bad-request（信封校验层拦下，不分发）', async () => {
  const handler = createRpcHandler({ draft: createDraftService() })
  const result = await readReply(await handler.routeFetch(makeRequest({ method: '不存在的端点', payload: {} })))
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'gateway/bad-request')
  assert.match(result.error.message, /endpoint/)
})

test('处理函数抛错：折成 ok:false 错误信封（信封不炸、通道不死）', async () => {
  const handler = createRpcHandler({ draft: createDraftService() })
  const result = await readReply(await handler.routeFetch(makeRequest({
    method: 'draft.edit',
    payload: { basis: null, op: { subrule: 'r1', field: 'f', action: 'clear' } },
  })))
  assert.equal(result.ok, false)
  assert.match(result.error.message, /basis/)
})

test('信封校验：非 POST 拒 405、坏 JSON 拒 400、缺 payload 拒 bad-request', async () => {
  const handler = createRpcHandler({ draft: createDraftService() })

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
  const handler = createRpcHandler({ draft: createDraftService() })
  const result = await readReply(await handler.routeFetch(new Request('http://host/api/别的通道', {
    method: 'POST',
    body: JSON.stringify({ type: 'client-request', rpcId: 'r-1', payload: { method: 'draft.get', payload: BASIS } }),
  })))
  assert.equal(result.ok, false)
  assert.equal(result.error.code, 'gateway/bad-request')
})
