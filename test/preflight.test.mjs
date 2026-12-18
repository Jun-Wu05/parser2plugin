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
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'

import { createPreflight, vendorHasWheels, VENDOR_DIR_PATH } from '../lib/preflight.js'

/**
 * 起真进程收 stdout（真机切片用；env 可追加 PYTHONPATH 等）。
 * @returns {Promise<string>} stdout 全文。
 */
function runCapture(command, args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: { ...process.env, ...env } })
    let stdout = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.on('error', reject)
    child.on('close', () => { resolve(stdout) })
  })
}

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

test('探测流程炸错（探测自身 bug）→ status error，不谎报缺解释器；缓存清除可重试', async () => {
  let attempts = 0
  const pf = createPreflight({
    probeInterpreter: async () => { attempts += 1; throw new Error('spawn 炸了') },
    probeDependency: async () => ({ ok: true }),
    installWheel: async () => ({ ok: true }),
  })
  const first = await pf.check()
  assert.equal(first.status, 'error', '探测炸错 ≠ 缺解释器——guidance 指错方向比 error 更糟')
  assert.match(first.guidance, /spawn 炸了/)
  // 炸错不缓存：下次 check 重试
  const second = await pf.check()
  assert.equal(attempts, 2)
  assert.equal(second.status, 'error')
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

// ---------------------------------------------------------------------------
// #9 验收「包内附带的依赖可在无网络环境安装成功」：--no-index 完全不碰
// PyPI（网络在不在都一样），--target 装进临时目录不动本机环境。
// ---------------------------------------------------------------------------

test('真机：包内 wheel 齐备，且可 --no-index 离线装进干净目标目录（验收第 2 条）', async () => {
  assert.equal(vendorHasWheels(), true, 'vendor/ 里必须有 openpyxl 与 et_xmlfile 的 wheel')

  const target = mkdtempSync(join(tmpdir(), 'p2p-offline-'))
  try {
    const run = await runCapture('python', ['-m', 'pip', 'install', '--no-index', '--find-links', VENDOR_DIR_PATH, '--target', target, 'openpyxl'])
    assert.ok(run.includes('Successfully installed'), `pip 未报成功: ${run}`)
    // 两个 dist 都落进目标目录（et_xmlfile 是 openpyxl 的运行依赖，必须一起解析到）
    const installed = readdirSync(target)
    assert.ok(installed.some((entry) => entry.startsWith('openpyxl')), 'openpyxl 未落目标目录')
    assert.ok(installed.some((entry) => entry.startsWith('et_xmlfile')), 'et_xmlfile 未落目标目录（离线解析依赖失败）')
    // 装出来的 openpyxl 能被 import（PYTHONPATH 指向目标目录；下限 ≥3.1 与技能要求对齐）
    const probe = await runCapture('python', ['-c', 'import openpyxl; print(openpyxl.__version__)'], { PYTHONPATH: target })
    assert.match(probe, /^3\.[1-9]/, 'openpyxl 必须 ≥3.1（技能 log-classification/guide.md 的环境要求）')
  } finally {
    rmSync(target, { recursive: true, force: true })
  }
})
