/**
 * 运行时环境探测（host 半，票 #9）。
 *
 * 三级 preflight（规格 issue #1 实现决策「三级 preflight」）：
 *   L1 探解释器 → L2 探依赖（openpyxl，技能链路唯一第三方依赖）→
 *   L3 缺依赖时从包内 vendor/ 离线装 wheel（--no-index，无网络可装）。
 *
 * 探针实证（#9 定案依据）：「应用」链路（mapping_adjust.py）不依赖
 * openpyxl——缺依赖只影响技能的读 xlsx / 写对应表链路，面板与应用
 * 照常；缺解释器才让「应用」降级（lib/apply.js 的变更集回传）。
 * 本模块只陈述环境事实与安装指引，不做任何判定（ADR-0001）。
 *
 * 缓存：一次探测结论在同一 host 进程内复用（探测贵、结论稳定；
 * 装过 wheel 之后 L2 直接过，无需失效逻辑）。并发 check 收口成
 * 单次探测流程（同一次结论对象）。
 */

import { spawn } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** 包内 wheel 目录（package.json files 里的 vendor/）。 */
export const VENDOR_DIR_PATH = fileURLToPath(new URL('../vendor/', import.meta.url))

/** vendor 目录里必须存在的两个 wheel（技能链路唯一第三方依赖及其运行依赖，纯 py 跨平台）。 */
const VENDOR_WHEELS = ['openpyxl', 'et_xmlfile']

/**
 * 包内 wheel 是否齐备：每个依赖名在 vendor/ 里都有 `名-版本-….whl` 形态的文件。
 * @returns {boolean}
 */
export function vendorHasWheels() {
  try {
    const entries = readdirSync(VENDOR_DIR_PATH)
    return VENDOR_WHEELS.every((name) => entries.some((entry) => entry.startsWith(name + '-')))
  } catch {
    return false
  }
}

/** 解释器候选表（Windows 与 Unix 各自的常见形态；环境变量可覆盖）。 */
const INTERPRETER_CANDIDATES = ['python', 'python3', 'py']

/** 环境变量覆盖（排障用）：设了就只用这一个解释器。 */
function interpreterCandidates() {
  const override = process.env.PARSER2PLUGIN_PYTHON
  return override !== undefined && override !== '' ? [override] : INTERPRETER_CANDIDATES
}

/**
 * 起一个短命探测进程，收 stdout/stderr 全文（原样；trim 与取首行由调用侧做）。
 * 启动失败或超时 reject——挂死的候选解释器不能挂住整条探测（env.status
 * RPC 与 apply 都等它），超时杀进程按「起不来」处理。
 * PYTHONUTF8=1 与 lib/executor.js 同款编码纪律（缺省 locale 解码会读坏
 * 本地化的 pip 输出）。
 * @param {string} command - 解释器命令。
 * @param {string[]} args - CLI 参数。
 * @param {number} [timeoutMs] - 超时毫秒（缺省 10s；pip 安装等慢步骤由调用侧放宽）。
 * @returns {Promise<{stdout: string, stderr: string}>}
 */
function captureInterpreter(command, args, timeoutMs = 10_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: { ...process.env, PYTHONUTF8: '1' },
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`探测超时（${timeoutMs}ms）: ${command}`))
    }, timeoutMs)
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(new Error(error.message))
    })
    child.on('close', () => {
      clearTimeout(timer)
      resolve({ stdout, stderr })
    })
  })
}

/**
 * L1：逐候选探解释器，第一个能起动且报出版本的胜出。
 * 「py」是 Windows 启动器（不接 -3 时选默认解释器）。
 * @returns {Promise<{ok: boolean, interpreter?: string, version?: string}>}
 */
async function probeInterpreterDefault() {
  for (const candidate of interpreterCandidates()) {
    try {
      const { stdout } = await captureInterpreter(candidate, ['-c', 'import platform; print(platform.python_version())'])
      const version = stdout.trim().split('\n')[0].trim()
      if (version !== '') return { ok: true, interpreter: candidate, version }
    } catch {
      // 候选起不来（含超时）→ 试下一个
    }
  }
  return { ok: false }
}

/**
 * L2：探 openpyxl（技能链路唯一第三方依赖；探的是解释器环境整体，
 * 不区分链路——「技能功能完整」的验收以它为准）。
 * @returns {Promise<{ok: boolean, version?: string}>}
 */
async function probeDependencyDefault(interpreter) {
  try {
    const { stdout } = await captureInterpreter(interpreter, ['-c', 'import openpyxl; print(openpyxl.__version__)'])
    const version = stdout.trim().split('\n')[0].trim()
    if (version !== '') return { ok: true, version }
  } catch {
    // fallthrough
  }
  return { ok: false }
}

/**
 * L3：从包内 vendor/ 离线装 wheel（--no-index --find-links，无网络）。
 * 直装选定解释器的环境（PEP 668 受管环境会拒装——指引文案带兜底去处）。
 * @returns {Promise<{ok: boolean, reason?: string}>}
 */
async function installWheelDefault(interpreter) {
  if (!vendorHasWheels()) {
    return { ok: false, reason: `包内 vendor/ 缺少 wheel: ${VENDOR_WHEELS.join('、')}` }
  }
  try {
    const { stdout, stderr } = await captureInterpreter(
      interpreter,
      ['-m', 'pip', 'install', '--no-index', '--find-links', VENDOR_DIR_PATH, 'openpyxl'],
      60_000,
    )
    if (stdout.includes('Successfully installed') || stdout.includes('already satisfied')) {
      return { ok: true }
    }
    // 失败必须带上 pip 的真实输出尾部（受管环境拒绝、磁盘满……的线索都在里面）
    const clue = `${stdout}\n${stderr}`.trim().split('\n').slice(-3).join(' ⏎ ')
    return { ok: false, reason: `pip 安装未报成功: ${clue || '无输出'}` }
  } catch (error) {
    return { ok: false, reason: `pip 不可用: ${error.message}` }
  }
}

/** 缺解释器指引：一句可直接执行的安装命令 + 一句去向说明。 */
const INTERPRETER_GUIDANCE = '未找到可用的 Python 解释器（已试 python / python3 / py）。安装 Python 3.11+ 后重启宿主即可恢复：Windows 可执行 winget install Python.Python.3.11，macOS/Linux 用系统包管理器装 python3。装好前标准字段映射表仍可浏览与攒草稿，「应用草稿」会降级为回传命令清单（技能可独立走命令行）。'

/** 缺依赖指引：点明依赖 + 离线装法（包内 wheel）+ 受管环境兜底 + 在线兜底。 */
function dependencyGuidance(vendorDir) {
  return `Python 环境缺 openpyxl（技能读日志/写对应表链路需要；面板与「应用草稿」不受影响）。离线安装：${interpreterCandidates()[0]} -m pip install --no-index --find-links "${vendorDir}" openpyxl（wheel 随插件携带，无需网络）。受管环境（PEP 668，如 Debian 系统 Python）pip 会拒装：追加 --break-system-packages 或改在 venv 里装。有网络时也可直接 pip install openpyxl。`
}

/**
 * 造 preflight 服务。
 *
 * @param {object} [deps] - 依赖注入（测试注桩；缺省真实 spawn）：
 *   probeInterpreter() → {ok, interpreter?, version?}
 *   probeDependency(interpreter) → {ok, version?}
 *   installWheel(interpreter) → {ok, reason?}
 * @returns {{check: Function}} check() → 结论（同进程缓存）。
 */
export function createPreflight(deps = {}) {
  const probeInterpreter = deps.probeInterpreter ?? probeInterpreterDefault
  const probeDependency = deps.probeDependency ?? probeDependencyDefault
  const installWheel = deps.installWheel ?? installWheelDefault

  /** 缓存的探测流程（并发 check 收口成同一次）。 */
  let pending = null

  const runOnce = async () => {
    const interpreter = await probeInterpreter()
    if (!interpreter.ok) {
      return { status: 'missing-interpreter', guidance: INTERPRETER_GUIDANCE }
    }
    const dependency = await probeDependency(interpreter.interpreter)
    if (dependency.ok) {
      return { status: 'ok', interpreter: interpreter.interpreter, version: interpreter.version }
    }
    const wheel = await installWheel(interpreter.interpreter)
    if (!wheel.ok) {
      return {
        status: 'missing-dependency',
        interpreter: interpreter.interpreter,
        guidance: dependencyGuidance(VENDOR_DIR_PATH) + `（本次自动安装未成功：${wheel.reason ?? '未知原因'}）`,
      }
    }
    // 装完复探一次确认（装上才算数，不自欺）
    const confirm = await probeDependency(interpreter.interpreter)
    if (confirm.ok) {
      return { status: 'ok', interpreter: interpreter.interpreter, version: interpreter.version, wheelInstalled: true }
    }
    return {
      status: 'missing-dependency',
      interpreter: interpreter.interpreter,
      guidance: dependencyGuidance(VENDOR_DIR_PATH) + '（安装后复探仍未通过，请人工核查）',
    }
  }

  return {
    /** 探测结论（同进程缓存；并发调用收口成单次探测）。 */
    async check() {
      if (pending === null) {
        pending = runOnce().catch((error) => {
          // 探测流程意外炸掉（探测自身的 bug，不是 L1 的「缺解释器」结论）
          // ——不谎报 missing-interpreter（指引会指错方向），按 error 报；
          // 清缓存让下次可重试。apply 对 error 态照常试执行（探测炸不挡
          // 正常通路），EnvChip 对 error 态不渲染。
          pending = null
          return { status: 'error', guidance: `探测过程出错: ${error.message}` }
        })
      }
      return pending
    },
  }
}
