import { fileURLToPath } from 'node:url'
import { createServer, runnerImport } from 'vite'

// Node cannot load the TypeScript source of the plugin directly, so Vite loads it.
const {
  module: { default: babelPlugin },
} = await runnerImport(fileURLToPath(new URL('../index.ts', import.meta.url)), {
  configFile: false,
  logLevel: 'silent',
})

const server = await createServer({
  root: fileURLToPath(new URL('.', import.meta.url)),
  configFile: false,
  logLevel: 'silent',
  server: { middlewareMode: true, ws: false },
  plugins: [
    babelPlugin({
      parallel: 1,
      plugins: [
        [
          fileURLToPath(new URL('./identifier-replace-plugin.mjs', import.meta.url)),
          { name: 'foo', value: true },
        ],
      ],
    }),
  ],
})

const result = await server.transformRequest('/dev-server-entry.js')
console.log(result.code.includes('const result = true'))
await server.close()
