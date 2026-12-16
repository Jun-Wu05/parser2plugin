/**
 * #5 定案的工具入参：两份技能产物路径 + kind。
 * plugin 半与 mapping-review 半的测试共用同一组 fixture 路径（独立事实源）。
 */
import { fileURLToPath } from 'node:url'

export function fixtureArgs() {
  return {
    mapped: fileURLToPath(new URL('mapped-subrules.json', import.meta.url)),
    candidates: fileURLToPath(new URL('candidates.json', import.meta.url)),
    kind: 'subrules',
  }
}
