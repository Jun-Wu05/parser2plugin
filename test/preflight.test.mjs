/**
 * #9：运行时环境探测（lib/preflight.js）的公开面。
 *
 * 三级 preflight（票 #9 + 规格 issue #1 实现决策）：
 *   L1 探解释器 → L2 探依赖（openpyxl，技能链路唯一第三方依赖）→
 *   L3 离线装 wheel（包内 vendor/，--no-index 无网络安装）。
 *
 * seam 说明：
 * - 探测动作通过依赖注入的 probe 函数进行（测试注入假桩；生产实现
 *   真实 spawn python）。这里的测试不打真解释器——真解释器行为由
 *   executor.test 的垂直切片与真机验收把守。
 * - 结果缓存：一次探测结论在同一 host 进程内复用（探测贵、结论稳定）。
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createPreflight } from '../lib/preflight.js'

/** 成功桩：解释器在、依赖在。 */
function okDeps() {
  return {
    probeInterpreter: async () => ({ ok: true, interpreter: 'python', version: '3.11.7' }),
    probeDependency: async () => ({ ok: true }),
    installWheel: async () => ({ ok: true }),
  }
}

test('全绿：解释器与依赖都在 → status ok，不触发离线安装', async () => {
  let installed = 0
  const pf = createPreflight({
    ...okDeps(),
    installWheel: async () => { installed += 1; return { ok: true } },
  })
  const result = await pf.check()
  assert.equal(result.status, 'ok')
  assert.equal(result.interpreter, 'python')
  assert.equal(installed, 0)
})

test('L1 失败：缺解释器 → status missing-interpreter，带安装指引，不探依赖', async () => {
  let dependencyProbed = 0
  const pf = createPreflight({
    probeInterpreter: async () => ({ ok: false }),
    probeDependency: async () => { dependencyProbed += 1; return { ok: true } },
    installWheel: async () => ({ ok: true }),
  })
  const result = await pf.check()
  assert.equal(result.status, 'missing-interpreter')
  assert.ok(typeof result.guidance === 'string' && result.guidance.length > 0, '缺解释器必须给安装指引')
  assert.equal(dependencyProbed, 0, 'L1 失败不继续探依赖')
})

test('L2 失败 + L3 成功：缺依赖 → 离线装 wheel → 回到 ok，备注已随包装上', async () => {
  let dependencyProbes = 0
  const pf = createPreflight({
    probeInterpreter: async () => ({ ok: true, interpreter: 'python', version: '3.11.7' }),
    probeDependency: async () => { dependencyProbes += 1; return { ok: dependencyProbes > 1 } },
    installWheel: async () => ({ ok: true }),
  })
  const result = await pf.check()
  assert.equal(result.status, 'ok')
  assert.equal(result.wheelInstalled, true, '装过 wheel 要在结果里说清')
  assert.equal(dependencyProbes, 2, '装完必须复探一次确认')
})

test('L2 失败 + L3 失败：缺依赖且装不上 → status missing-dependency，带离线安装指引', async () => {
  const pf = createPreflight({
    probeInterpreter: async () => ({ ok: true, interpreter: 'python', version: '3.11.7' }),
    probeDependency: async () => ({ ok: false }),
    installWheel: async () => ({ ok: false, reason: 'pip 不可用' }),
  })
  const result = await pf.check()
  assert.equal(result.status, 'missing-dependency')
  assert.ok(typeof result.guidance === 'string' && result.guidance.length > 0, '缺依赖必须给安装指引')
  assert.ok(result.guidance.includes('openpyxl'), '指引要点名依赖')
})

test('缓存：同一进程第二次 check 不重跑探测（装 wheel 只发生一次）', async () => {
  let interpreterProbes = 0
  let installs = 0
  const pf = createPreflight({
    probeInterpreter: async () => { interpreterProbes += 1; return { ok: true, interpreter: 'python', version: '3.11.7' } },
    probeDependency: async () => ({ ok: true }),
    installWheel: async () => { installs += 1; return { ok: true } },
  })
  const first = await pf.check()
  const second = await pf.check()
  assert.equal(first.status, 'ok')
  assert.equal(second.status, 'ok')
  assert.equal(second, first, '缓存命中回同一份结论对象')
  assert.equal(interpreterProbes, 1)
  assert.equal(installs, 0)
})

test('并发收口：同时多次 check 只触发一次探测流程', async () => {
  let started = 0
  const pf = createPreflight({
    probeInterpreter: async () => { started += 1; return { ok: true, interpreter: 'python', version: '3.11.7' } },
    probeDependency: async () => ({ ok: true }),
    installWheel: async () => ({ ok: true }),
  })
  const [a, b, c] = await Promise.all([pf.check(), pf.check(), pf.check()])
  assert.equal(started, 1)
  assert.equal(a, b)
  assert.equal(b, c)
})

// ---------------------------------------------------------------------------
// 真机切片（真实 spawn）：本机 PATH 有 python 且装了 openpyxl → 全绿。
// 这一条把「真实探测函数能驱动本机环境」钉住；缺 Python 的 CI 会跑挂，
// 属预期（README 已写明插件测试需要 PATH 上有 python）。
// ---------------------------------------------------------------------------

test('真机：默认探测函数在本机全绿（解释器 + openpyxl 都在）', async () => {
  const pf = createPreflight({}) // 缺省 = 真实 spawn
  const result = await pf.check()
  assert.equal(result.status, 'ok', JSON.stringify(result))
  assert.ok(typeof result.interpreter === 'string' && result.interpreter !== '')
  assert.ok(typeof result.version === 'string' && result.version !== '')
})
