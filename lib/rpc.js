/**
 * RPC 通道（host 半，票 #6）。
 *
 * 第三方插件可用的 client → host 通路，完全照 deck 插件（dsh-mattpocock-skills-deck
 * lib/rpcChannel.js，#596 实测结论）的姿势：
 * - host 半 connection.fetch.register 在精确路由 /api/p2p 上挂 POST 处理器
 *   ——不注入 webServer（connection.rpc.handle 的 owner 没有 webServer，装配期炸）；
 * - client 半 ctx.get('connection').rpc.call('/api', 'p2p', {method, payload})
 *   拼出同一 URL；真正的端点名与入参装在请求体里。
 *
 * wire 信封（与 deck 同构）：
 *   请求 {type:'client-request', rpcId, payload:{method, payload}}
 *   响应 {type:'server-response', rpcId, result:{ok, value}|{ok:false, error:{code,message,details}}}
 *
 * 本模块只做信封解析与端点分发，不碰业务：草稿服务的语义全在 lib/draft.js
 * （ADR-0001：插件零判定）。注册失败的容错在 lib/index.js（通道挂不上时
 * 工具照常、面板降级只读——对齐规格「接缝不可用时降级」的边界决策）。
 */

/** 通道名（client 半 lib/client.js 的 CHANNEL 常量必须逐字同值——两半分属不同 bundle 无法共享常量，靠 test/plugin.test.mjs 钉死）。 */
export const RPC_CHANNEL = 'p2p'

/** 精确路由（connection.fetch.register 的 path）。 */
export const RPC_ROUTE = '/api/' + RPC_CHANNEL

/** 端点表（稳定字符串；新增端点先在 test/rpc.test.mjs 红后绿）。 */
export const ENDPOINTS = {
  DRAFT_GET: 'draft.get',
  DRAFT_EDIT: 'draft.edit',
  DRAFT_DISCARD: 'draft.discard',
  DRAFT_APPLY: 'draft.apply',
  ENV_STATUS: 'env.status',
}

// 请求标识的合法形状（与 DSH 连接服务的 rpcId 同规则）。
const RPC_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/
// 端点名的合法形状（点号合法，形如 draft.get 也收）。
const ENDPOINT_PATTERN = /^[A-Za-z0-9_$.-]+$/

function replyEnvelope(rpcId, result) {
  return Response.json({ type: 'server-response', rpcId, result })
}

function badRequest(rpcId, why) {
  return replyEnvelope(rpcId, { ok: false, error: { code: 'gateway/bad-request', message: why, details: {} } })
}

function failure(message) {
  return { ok: false, error: { code: 'internal', message: String(message), details: {} } }
}

/**
 * 建一个通道处理器（信封 + 端点分发）。测试直接打 routeFetch；
 * lib/index.js 把它交给 connection.fetch.register。
 *
 * @param {object} services - {draft, apply, preflight?}
 *   draft/apply 必选（#7 起）；preflight 可选（#9 三级探测——缺席时
 *   env.status 回 unknown，通道形状稳定）。
 * @returns {{routeFetch: (request: Request) => Promise<Response>}}
 */
export function createRpcHandler({ draft, apply, preflight }) {
  if (apply === undefined || typeof apply.apply !== 'function') {
    throw new Error('[parser2plugin] 应用服务不在（createRpcHandler 需要 {draft, apply}，#7 起为必选）')
  }
  const endpoints = new Map([
    [ENDPOINTS.DRAFT_GET, (payload) => draft.get(payload)],
    [ENDPOINTS.DRAFT_EDIT, (payload) => draft.edit(payload?.basis, payload?.op)],
    [ENDPOINTS.DRAFT_DISCARD, (payload) => draft.discard(payload)],
    [ENDPOINTS.DRAFT_APPLY, (payload) => apply.apply(payload)],
    // #9：三级探测结论（面板环境状态 chip 的数据源）；preflight 缺席回
    // unknown——面板据此不渲染 chip，而不是把老装配当故障。
    [ENDPOINTS.ENV_STATUS, () => preflight === undefined ? { status: 'unknown' } : preflight.check()],
  ])

  /** 一次分发：命中端点表，异常折成错误信封（信封不炸、通道不死）。 */
  const dispatch = async (endpoint, payload) => {
    const fn = endpoints.get(endpoint)
    if (fn === undefined) {
      return failure(`unknown endpoint: ${endpoint}`)
    }
    try {
      return { ok: true, value: await fn(payload) }
    } catch (error) {
      return failure((error && error.message) || error)
    }
  }

  /** 一次请求：解信封 → 校验 → 分发 → 回信封。 */
  const routeFetch = async (request) => {
    if (!request || request.method !== 'POST') return new Response('method not allowed', { status: 405 })
    let body = null
    try {
      body = await request.json()
    } catch {
      return new Response('body is not JSON', { status: 400 })
    }
    const rpcId = typeof body?.rpcId === 'string' && RPC_ID_PATTERN.test(body.rpcId) ? body.rpcId : 'invalid-request'
    const call = body?.payload
    if (call === null || typeof call !== 'object') return badRequest(rpcId, 'missing call payload')
    if (body.type !== 'client-request') return badRequest(rpcId, 'invalid client-request message')
    const endpoint = call.method
    if (typeof endpoint !== 'string' || !ENDPOINT_PATTERN.test(endpoint)) return badRequest(rpcId, 'invalid endpoint name')
    // 路径必须落在本通道上：外层 method 与请求路径相互印证。
    const pathname = String(request.url?.split('?')[0] || '')
    if (!pathname.endsWith(RPC_ROUTE)) return badRequest(rpcId, `request path is not on channel ${RPC_ROUTE}`)
    return replyEnvelope(rpcId, await dispatch(endpoint, call.payload))
  }

  return { routeFetch }
}

/**
 * 把通道挂到宿主连接服务上（lib/index.js apply 时调）。
 * 注册失败返回 {ok:false, reason}——调用方降级，不炸插件。
 * @param {object} ctx - 宿主 cordis 上下文（connection 服务）
 * @param {object} handler - createRpcHandler 的产物
 * @returns {{ok: boolean, path: string, reason?: string}}
 */
export function registerRpcRoute(ctx, handler) {
  try {
    // cordis 服务的两种取法构成真回退链：官方 ctx.get(name) 优先，取不到
    // （返回 undefined 或 ctx.get 不存在）时回退直接属性（测试桩/装配变体）。
    const connection = (typeof ctx.get === 'function' ? ctx.get('connection') : undefined)
      ?? (ctx !== null && typeof ctx === 'object' ? ctx.connection : undefined)
    const fetchRegistry = connection?.fetch
    if (fetchRegistry === undefined || typeof fetchRegistry.register !== 'function') {
      return { ok: false, path: RPC_ROUTE, reason: 'connection.fetch.register-missing' }
    }
    fetchRegistry.register({
      path: RPC_ROUTE,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: handler.routeFetch,
    })
    return { ok: true, path: RPC_ROUTE }
  } catch (error) {
    const msg = String((error && error.message) || error)
    // 注意：靠宿主错误消息子串（'already registered' / 'duplicate'）识别重复
    // 注册——对宿主措辞的脆弱依赖；宿主改文案时「让位」语义退化为普通失败
    // （面板降级只读，不炸插件，可接受）。
    const duplicate = msg.includes('already registered') || msg.includes('duplicate')
    // 重复注册（live patch reload / 回滚重放）算让位：已挂的那份继续服务。
    return { ok: duplicate, path: RPC_ROUTE, reason: duplicate ? 'fetch-route-duplicate' : 'fetch-route-throw' }
  }
}
