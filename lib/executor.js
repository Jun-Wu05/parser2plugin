/**
 * 命令执行接缝（host 半，票 #7）。
 *
 * 跨脚本族设计（规格「事件标注增补」的硬要求）：脚本定位与执行不写死为
 * 映射专用——调用方给相对 skills/parser-skills 的脚本路径与参数，本模块
 * 只负责「定位随包脚本 → 起解释器 → 收 stdout → 折成 {code, payload}」。
 * #10 的事件标注链路（field-adjust 的删除/添加脚本）复用同一接缝；
 * #9 的 preflight（探解释器/探依赖/离线装 wheel）在它之上做降级。
 *
 * 技能脚本的稳定契约：stdout JSON（status:'error' 时 {code, message}，
 * 成功时 status:'success' + 产物路径与明细），退出码非零即拒绝。
 * 本模块不解释业务含义（ADR-0001：判定在脚本）。
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { SKILLS_DIR_PATH } from './skills.js'

/**
 * 把相对技能基目录的脚本路径解析为随包真实路径。
 * 基目录锚点与技能提供方共享（lib/skills.js 的 SKILLS_DIR_PATH，单一来源）。
 * @param {string} relative - 形如 'field-mapping/scripts/mapping_adjust.py'
 * @returns {string} 绝对路径
 */
export function bundledSkillPath(relative) {
  return join(SKILLS_DIR_PATH, relative)
}

/** 缺省解释器（#9 的 preflight 会在此之上做探测与配置）。 */
const DEFAULT_INTERPRETER = 'python'

/** 单次脚本执行的超时（毫秒）——挂死不让宿主跟着挂。 */
const DEFAULT_TIMEOUT_MS = 30_000

/**
 * 执行一个随包技能脚本，收 stdout JSON。
 *
 * @param {object} options
 * @param {string} options.script - 相对技能基目录的脚本路径
 * @param {string[]} options.args - CLI 参数（业务语义由调用方组装）
 * @param {string} [options.interpreter] - 解释器命令（缺省 python）
 * @param {number} [options.timeoutMs] - 超时毫秒（缺省 30s，超时杀进程并 reject）
 * @returns {Promise<{code: number, payload: object|null, stderr: string}>}
 *   code=退出码；payload=stdout 解析出的 JSON（解析失败为 null）；stderr 原样带回（诊断用）。
 *   解释器不存在/启动失败/超时 → reject（调用方决定降级姿势，#9）。
 */
export function runSkillScript({ script, args, interpreter = DEFAULT_INTERPRETER, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const scriptPath = bundledSkillPath(script)
  if (!existsSync(scriptPath)) {
    return Promise.reject(new Error(`[parser2plugin] 随包技能脚本不存在: ${script}`))
  }
  return new Promise((resolve, reject) => {
    // PYTHONUTF8=1：Windows 管道下 Python 缺省用 locale 编码（cp936），
    // 技能脚本 stdout 是 UTF-8 JSON（ensure_ascii=False 的中文字段名），必须钉死。
    const child = spawn(interpreter, [scriptPath, ...(args ?? [])], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONUTF8: '1' },
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`[parser2plugin] 脚本执行超时（${timeoutMs}ms）: ${script}`))
    }, timeoutMs)
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(new Error(`[parser2plugin] 脚本无法启动（解释器: ${interpreter}）: ${error.message}`))
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      let payload = null
      try {
        payload = JSON.parse(stdout)
      } catch {
        payload = null
      }
      resolve({ code: code ?? -1, payload, stderr: stderr.trim() })
    })
  })
}
