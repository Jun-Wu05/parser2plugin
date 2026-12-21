import { defineConfig } from 'vitest/config'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join, dirname } from 'node:path'

const configDir = dirname(fileURLToPath(import.meta.url)) // test/e2e
const root = dirname(dirname(configDir)) // 仓库根

/**
 * dsh 包源码解析插件（复刻官方仓 tsconfig.base.json 的 paths 语义）。
 *
 * 官方仓把 dsh-client-* 包的 /client 子路径与裸包名都指到 workspace 的
 * src 源码，vitest 走 vite 转换（paths 优先于包 exports，官方注释原话：
 * "paths must win over package exports so built lib/ never loads a second
 * module-singleton copy"）。npm 发布的包虽然带 src/，但 exports 把 /client
 * 子路径指到 lib/client.js——那是浏览器 bundle（只登记 __ModuleLoader__，
 * 无具名导出，从 node 侧 import 得到 undefined）。这里在 resolveId 阶段把
 * 命中映射的导入改指到同包 src 的 TS 源；源文件不存在时回退包 exports。
 */
const DSH_SPEC = new RegExp('^@deepseek-ai/((?:dsh-client|dsh-api)-[\\w-]+?)(?:/(.*))?$')

function dshSourceResolution() {
  return {
    name: 'p2p-dsh-src-resolution',
    enforce: 'pre',
    resolveId(source) {
      const m = DSH_SPEC.exec(source)
      if (m === null) return null
      const [, pkg, sub] = m
      const src = join(root, 'node_modules', '@deepseek-ai', pkg, 'src')
      let candidates = []
      if (sub === undefined) {
        candidates = [join(src, 'index.ts')]
      } else if (sub === 'client') {
        candidates = [join(src, 'client', 'index.ts'), join(src, 'client.ts')]
      } else if (sub.startsWith('src/')) {
        // ./src/* 子路径（包 exports 也导出它们）——按源文件命中即可，
        // .js/.ts 尾巴换 .ts/.tsx 再试。
        const base = sub.slice(0, -3)
        candidates = [join(root, 'node_modules', '@deepseek-ai', pkg, sub),
          join(src, base + '.ts'), join(src, base + '.tsx')]
      }
      for (const candidate of candidates) {
        if (existsSync(candidate)) return candidate
      }
      return null
    },
  }
}

export default defineConfig({
  plugins: [dshSourceResolution()],
  // node_modules 里的 .tsx 走 classic 转换会留 React.createElement 引用而这些
  // 文件不 import React；官方仓靠根 tsconfig 的 jsx: react-jsx，本仓没有
  // tsconfig，这里对 esbuild 显式开 automatic。
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'jsdom',
    include: ['test/e2e/*.e2e.spec.mjs'],
    setupFiles: ['test/e2e/module-loader.setup.mjs'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    pool: 'forks',
    poolOptions: {
      forks: { singleFork: true },
    },
    deps: {
      // @deepseek-ai 的 src TS 源必须经 vite 转换（node_modules 下的 TS 不许
      // 落到 Node 原生 strip-types 的禁区）。纯 JS 的 cordis 等保持外置。
      inline: [new RegExp('node_modules/@deepseek-ai/')],
    },
  },
})
