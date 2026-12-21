// e2e 测试台的 ModuleLoader（浏览器 bundle 约定，见 DSH 官方
// apps/web/tests/assembled-boot.ts 的 bootInjections 注入形态）：
// dsh 的 client bundle（如 ui-renderer/lib/client.js）执行时经
// window.__ModuleLoader__.load({id, factory}) 登记；真实宿主里 loader 由
// 宿主注入并在 create() 时建成模块系统。测试台只需要其中一小块——
// 让「执行 bundle 代码 → 拿到模块导出」可用：这里收下 registration、
// 用 node 的 createRequire 解析 factory 里的 require 依赖并执行 factory。

import { createRequire } from 'node:module'

const require_ = createRequire(import.meta.url)

/** 已收的登记（id → registration），测试按 id 查取。 */
export const registrations = new Map()

/** 执行一个登记的 factory，返回其模块导出（require 语义经 node 解析）。 */
export function materialize(id) {
  const registration = registrations.get(id)
  if (registration === undefined) throw new Error(`ModuleLoader: 未登记 ${id}`)
  return registration.factory(require_)
}

// jsdom 环境下挂 window.__ModuleLoader__（queue 模式即可——测试台不走
// 完整 boot 协议，bundle 代码在 import 时执行、登记进 map）。
window.__ModuleLoader__ = {
  mode: 'queue',
  pendingQueue: [],
  load(registration) { registrations.set(registration.id, registration) },
  create() { throw new Error('e2e 测试台不实现完整 boot 协议（create）') },
}
