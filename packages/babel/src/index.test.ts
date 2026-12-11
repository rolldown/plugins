import { assert, describe, expect, test } from 'vitest'
import babelPlugin from './index.ts'
import * as babel from './babelCompat.ts'
import { rolldown, type OutputChunk } from 'rolldown'
import { build as viteBuild, createBuilder, createServer, type Rollup } from 'vite'
import { code, include } from 'rolldown/filter'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { collectOptimizeDepsInclude, type PluginOptions } from './options.ts'
import type { RolldownBabelPreset } from './rolldownPreset.ts'
import { stripVTControlCharacters } from 'node:util'

test('plugin works', async () => {
  const result = await build('foo.js', 'export const result = foo', {
    plugins: [identifierReplaceBabelPlugin('foo', true)],
  })
  expect(result.code).toContain('const result = true')
})

test('input source maps do not change the generated source map', async () => {
  const originalCode = '\n\n\n\nexport const answer = 42\n'
  const inputMap = {
    version: 3,
    file: 'foo.js',
    names: [],
    sources: ['original.js'],
    sourcesContent: [originalCode],
    mappings: 'AAIA',
  }
  const inlineMap = Buffer.from(JSON.stringify(inputMap)).toString('base64')
  const code = 'export const answer = 42\n'
  const codeWithInputMap = [
    code,
    `//# sourceMappingURL=data:application/json;base64,${inlineMap}`,
  ].join('\n')
  const options: PluginOptions = { plugins: [() => ({ visitor: {} })] }
  const outputOptions = { sourcemap: true, sourcemapExcludeSources: true }

  const [withInputMap, withoutInputMap] = await Promise.all([
    build('foo.js', codeWithInputMap, options, outputOptions),
    build('foo.js', code, options, outputOptions),
  ])

  assert(withInputMap.map)
  assert(withoutInputMap.map)
  expect(withInputMap.map.toString()).toBe(withoutInputMap.map.toString())
})

test('presets option applies preset transformations', async () => {
  const myPreset = (): babel.InputOptions => ({
    plugins: [identifierReplaceBabelPlugin('foo', true)],
  })
  const result = await build('foo.js', 'export const result = foo', {
    presets: [myPreset],
  })
  expect(result.code).toContain('const result = true')
})

test('overrides option merges additional transformations', async () => {
  const result = await build('foo.js', 'export const result = foo', {
    overrides: [
      {
        plugins: [identifierReplaceBabelPlugin('foo', true)],
      },
    ],
  })
  expect(result.code).toContain('const result = true')
})

describe('filter', () => {
  const plugins = [identifierReplaceBabelPlugin('foo', true)]
  const filter = [include(code('needs-babel'))]

  test('expressions select the files in a rolldown build', async () => {
    const matched = await build('a.js', '// needs-babel\nexport const result = foo', {
      plugins,
      filter,
    })
    expect(matched.code).toContain('const result = true')

    const skipped = await build('b.js', 'export const result = foo', { plugins, filter })
    expect(skipped.code).toContain('const result = foo')
  })

  test('expressions select the files in vite dev', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'plugin-babel-filter-'))
    await fs.writeFile(path.join(root, 'a.js'), '// needs-babel\nexport const result = foo')
    await fs.writeFile(path.join(root, 'b.js'), 'export const result = foo')
    const server = await createServer({
      configFile: false,
      root,
      logLevel: 'silent',
      server: { middlewareMode: true, ws: false },
      optimizeDeps: { noDiscovery: true },
      plugins: [babelPlugin({ plugins, filter })],
    })
    try {
      expect((await server.transformRequest('/a.js'))?.code).toContain('const result = true')
      expect((await server.transformRequest('/b.js'))?.code).toContain('const result = foo')
    } finally {
      await server.close()
      await fs.rm(root, { recursive: true, force: true })
    }
  })

  test('throws when combined with include or exclude', async () => {
    await expect(build('a.js', '', { filter, include: /\.js$/ })).rejects.toThrow(
      '`filter` replaces `include` and `exclude`',
    )
    await expect(build('a.js', '', { filter, exclude: /\.ts$/ })).rejects.toThrow(
      '`filter` replaces `include` and `exclude`',
    )
  })

  test('babel transforms files outside the default include', async () => {
    const result = await build('foo.js.custom', 'export const result = foo', {
      plugins,
      filter: { id: /\.custom$/ },
    })
    expect(result.code).toContain('const result = true')
  })
})

test('comments false strips comments from output', async () => {
  const result = await build('foo.js', '/* strip-me */\nexport const result = 42', {
    comments: false,
  })
  expect(result.code).not.toContain('strip-me')
})

test('shouldPrintComment selectively filters comments', async () => {
  const result = await build(
    'foo.js',
    '/* @license MIT */\n/* internal-note */\nexport const result = 42',
    {
      shouldPrintComment: (comment: string) => comment.includes('@license'),
    },
  )
  expect(result.code).not.toContain('internal-note')
})

test('compact option is forwarded to babel', async () => {
  let receivedCompact: any
  const checkPlugin: babel.PluginItem = (): babel.PluginObject => ({
    visitor: {
      Program(_path, state) {
        receivedCompact = state.file.opts.compact
      },
    },
  })
  await build('foo.js', 'export const result = 42', {
    compact: true,
    plugins: [checkPlugin],
  })
  expect(receivedCompact).toBe(true)
})

test('retainLines option is forwarded to babel', async () => {
  let receivedRetainLines: any
  const checkPlugin: babel.PluginItem = (): babel.PluginObject => ({
    visitor: {
      Program(_path, state) {
        receivedRetainLines = state.file.opts.retainLines
      },
    },
  })
  await build('foo.js', 'export const result = 42', {
    retainLines: true,
    plugins: [checkPlugin],
  })
  expect(receivedRetainLines).toBe(true)
})

test('assumptions are accessible from plugins', async () => {
  let receivedAssumption: boolean | undefined
  const checkPlugin: babel.PluginItem = (api: any): babel.PluginObject => {
    receivedAssumption = api.assumption('setPublicClassFields')
    return { visitor: {} }
  }
  const result = await build('foo.js', 'export const result = 42', {
    assumptions: { setPublicClassFields: true },
    plugins: [checkPlugin],
  })
  expect(receivedAssumption).toBe(true)
  expect(result.code).toContain('const result = 42')
})

test('auxiliaryCommentBefore is forwarded to babel', async () => {
  let receivedValue: string | null | undefined
  const checkPlugin: babel.PluginItem = (): babel.PluginObject => ({
    visitor: {
      Program(_path, state) {
        receivedValue = state.file.opts.auxiliaryCommentBefore
      },
    },
  })
  await build('foo.js', 'export const result = 42', {
    auxiliaryCommentBefore: 'AUX_BEFORE',
    plugins: [checkPlugin],
  })
  expect(receivedValue).toBe('AUX_BEFORE')
})

test('auxiliaryCommentAfter is forwarded to babel', async () => {
  let receivedValue: string | null | undefined
  const checkPlugin: babel.PluginItem = (): babel.PluginObject => ({
    visitor: {
      Program(_path, state) {
        receivedValue = state.file.opts.auxiliaryCommentAfter
      },
    },
  })
  await build('foo.js', 'export const result = 42', {
    auxiliaryCommentAfter: 'AUX_AFTER',
    plugins: [checkPlugin],
  })
  expect(receivedValue).toBe('AUX_AFTER')
})

test('exclude skips transformation for matching files', async () => {
  const result = await build('foo.js', 'export const result = foo', {
    exclude: [/\.js$/],
    plugins: [identifierReplaceBabelPlugin('foo', true)],
  })
  expect(result.code).not.toContain('const result = true')
})

test('exclude allows transformation for non-matching files', async () => {
  const result = await build('foo.js', 'export const result = foo', {
    exclude: [/\.ts$/],
    plugins: [identifierReplaceBabelPlugin('foo', true)],
  })
  expect(result.code).toContain('const result = true')
})

test('default exclude skips rolldown virtual runtime module', async () => {
  const seenIds: string[] = []
  const trackingPlugin: babel.PluginItem = (): babel.PluginObject => ({
    visitor: {
      Program(_p, state) {
        seenIds.push(state.file.opts.filename ?? '<unknown>')
      },
    },
  })

  // A CJS dep forces rolldown to emit its `\0rolldown/runtime.js` helper
  // region (for `__toESM` / `__commonJSMin`) into the chunk.
  const files: Record<string, string> = {
    'entry.js': `import dep from './dep.js'\nexport const result = dep.value`,
    'dep.js': `module.exports = { value: 42 }`,
  }
  const bundle = await rolldown({
    input: 'entry.js',
    plugins: [
      {
        name: 'virtual',
        resolveId(id) {
          if (id in files) return id
          if (id === './dep.js') return 'dep.js'
        },
        load(id) {
          if (id in files) return files[id]
        },
      },
      babelPlugin({ plugins: [trackingPlugin] }),
    ],
  })
  const { output } = await bundle.generate()
  const chunk = output.find((o) => o.type === 'chunk')
  assert(chunk, 'expected a chunk in output')

  // Sanity: rolldown must have actually emitted its runtime region, otherwise
  // the assertion below would be vacuous.
  expect(chunk.code).toContain('rolldown/runtime.js')

  expect(seenIds).not.toContainEqual(expect.stringMatching(/rolldown[/\\]runtime\.js/))
})

test('include activates config only for matching files', async () => {
  const result = await build('foo.js', 'export const result = foo', {
    include: [/\.js$/],
    plugins: [identifierReplaceBabelPlugin('foo', true)],
  })
  expect(result.code).toContain('const result = true')
})

test('include skips transformation for non-matching files', async () => {
  const result = await build('foo.js', 'export const result = foo', {
    include: [/\.ts$/],
    plugins: [identifierReplaceBabelPlugin('foo', true)],
  })
  expect(result.code).not.toContain('const result = true')
})

test('cwd option sets working directory for babel', async () => {
  const customCwd = path.resolve(import.meta.dirname, 'custom-cwd')
  let receivedCwd: string | null | undefined
  const checkPlugin: babel.PluginItem = (): babel.PluginObject => ({
    visitor: {
      Program(_path, state) {
        receivedCwd = state.file.opts.cwd
      },
    },
  })
  await build('foo.js', 'export const result = 42', {
    cwd: customCwd,
    plugins: [checkPlugin],
  })
  expect(receivedCwd).toBe(customCwd)
})

test('targets option is forwarded to babel', async () => {
  let receivedTargets: babel.InputOptions['targets']
  const checkPlugin: babel.PluginItem = (): babel.PluginObject => ({
    visitor: {
      Program(_path, state) {
        receivedTargets = state.file.opts.targets
      },
    },
  })
  await build('foo.js', 'export const result = 42', {
    targets: { chrome: '100' },
    plugins: [checkPlugin],
  })
  expect(receivedTargets).toMatchObject({ chrome: '100.0.0' })
})

test('parserOpts are forwarded to babel parser', async () => {
  let receivedParserOpts: babel.InputOptions['parserOpts']
  const checkPlugin: babel.PluginItem = (): babel.PluginObject => ({
    visitor: {
      Program(_path, state) {
        receivedParserOpts = state.file.opts.parserOpts
      },
    },
  })
  await build('foo.js', 'export const result = 42', {
    parserOpts: { strictMode: true },
    plugins: [checkPlugin],
  })
  expect(receivedParserOpts).toMatchObject({ strictMode: true })
})

test('generatorOpts controls code generation', async () => {
  const result = await build('foo.js', '/* gen-comment */\nexport const result = 42', {
    generatorOpts: {
      comments: false,
    },
  })
  expect(result.code).not.toContain('gen-comment')
})

test('wrapPluginVisitorMethod wraps visitor calls', async () => {
  let wrapCalled = false
  const result = await build('foo.js', 'export const result = foo', {
    plugins: [identifierReplaceBabelPlugin('foo', true)],
    wrapPluginVisitorMethod(_pluginAlias, _visitorType, callback) {
      return function (this: any, p, state) {
        wrapCalled = true
        return callback.call(this, p, state)
      }
    },
  })
  expect(wrapCalled).toBe(true)
  expect(result.code).toContain('const result = true')
})

describe('configResolved hook', () => {
  test('filters out presets whose configResolvedHook returns false', async () => {
    let transformCalled = false
    const removedPreset: RolldownBabelPreset = {
      preset: (): babel.InputOptions => ({
        plugins: [
          (): babel.PluginObject => ({
            visitor: {
              Program() {
                transformCalled = true
              },
            },
          }),
        ],
      }),
      rolldown: { configResolvedHook: () => false },
    }
    await buildWithVite('foo.js', 'export const result = 42', {
      presets: [removedPreset],
    })
    expect(transformCalled).toBe(false)
  })

  test('keeps presets whose configResolvedHook returns true', async () => {
    let transformCalled = false
    const keptPreset: RolldownBabelPreset = {
      preset: (): babel.InputOptions => ({
        plugins: [
          (): babel.PluginObject => ({
            visitor: {
              Program() {
                transformCalled = true
              },
            },
          }),
        ],
      }),
      rolldown: { configResolvedHook: () => true },
    }
    await buildWithVite('foo.js', 'export const result = 42', {
      presets: [keptPreset],
    })
    expect(transformCalled).toBe(true)
  })

  test('configResolvedHook receives the resolved config', async () => {
    let receivedCommand: string | undefined
    const preset: RolldownBabelPreset = {
      preset: (): babel.InputOptions => ({
        plugins: [identifierReplaceBabelPlugin('foo', true)],
      }),
      rolldown: {
        configResolvedHook(config) {
          receivedCommand = config.command
          return true
        },
      },
    }
    await buildWithVite('foo.js', 'export const result = foo', {
      presets: [preset],
    })
    expect(receivedCommand).toBe('build')
  })
})

describe('applyToEnvironment hook', () => {
  test('filters out presets whose applyToEnvironmentHook returns false', async () => {
    let transformCalled = false
    const removedPreset: RolldownBabelPreset = {
      preset: (): babel.InputOptions => ({
        plugins: [
          (): babel.PluginObject => ({
            visitor: {
              Program() {
                transformCalled = true
              },
            },
          }),
        ],
      }),
      rolldown: { applyToEnvironmentHook: () => false },
    }
    await buildWithVite('foo.js', 'export const result = 42', {
      presets: [removedPreset],
    })
    expect(transformCalled).toBe(false)
  })

  test('keeps presets whose applyToEnvironmentHook returns true', async () => {
    let transformCalled = false
    const keptPreset: RolldownBabelPreset = {
      preset: (): babel.InputOptions => ({
        plugins: [
          (): babel.PluginObject => ({
            visitor: {
              Program() {
                transformCalled = true
              },
            },
          }),
        ],
      }),
      rolldown: { applyToEnvironmentHook: () => true },
    }
    await buildWithVite('foo.js', 'export const result = 42', {
      presets: [keptPreset],
    })
    expect(transformCalled).toBe(true)
  })

  test('filters by environment name', async () => {
    const ssrOnlyPreset: RolldownBabelPreset = {
      preset: (): babel.InputOptions => ({
        plugins: [identifierReplaceBabelPlugin('foo', true)],
      }),
      rolldown: {
        applyToEnvironmentHook: (env) => env.name === 'ssr',
      },
    }
    const result = await buildWithVite('foo.js', 'export const result = foo', {
      presets: [ssrOnlyPreset],
    })
    // preset is SSR-only, so it should NOT transform in the client environment
    expect(result.code).not.toContain('const result = true')
  })
})

describe('configResolvedHook and applyToEnvironmentHook compose', () => {
  test('preset passing configResolvedHook can still be filtered by applyToEnvironmentHook', async () => {
    let transformCalled = false
    const preset: RolldownBabelPreset = {
      preset: (): babel.InputOptions => ({
        plugins: [
          (): babel.PluginObject => ({
            visitor: {
              Program() {
                transformCalled = true
              },
            },
          }),
        ],
      }),
      rolldown: {
        configResolvedHook: () => true,
        applyToEnvironmentHook: (env) => env.name === 'ssr',
      },
    }
    await buildWithVite('foo.js', 'export const result = 42', {
      presets: [preset],
    })
    // passes configResolved but fails applyToEnvironment for client
    expect(transformCalled).toBe(false)
  })

  test('preset removed by configResolvedHook is not seen by applyToEnvironmentHook', async () => {
    let applyToEnvCalled = false
    const preset: RolldownBabelPreset = {
      preset: (): babel.InputOptions => ({
        plugins: [identifierReplaceBabelPlugin('foo', true)],
      }),
      rolldown: {
        configResolvedHook: () => false,
        applyToEnvironmentHook: () => {
          applyToEnvCalled = true
          return true
        },
      },
    }
    const result = await buildWithVite('foo.js', 'export const result = foo', {
      presets: [preset],
    })
    expect(result.code).not.toContain('const result = true')
    expect(applyToEnvCalled).toBe(false)
  })
})

describe('per-environment state isolation', () => {
  test('each environment gets its own presets with shared plugins', async () => {
    const clientOnlyPreset: RolldownBabelPreset = {
      preset: (): babel.InputOptions => ({
        plugins: [identifierReplaceBabelPlugin('CLIENT_MARKER', true)],
      }),
      rolldown: {
        applyToEnvironmentHook: (env) => env.name === 'client',
      },
    }

    const ssrOnlyPreset: RolldownBabelPreset = {
      preset: (): babel.InputOptions => ({
        plugins: [identifierReplaceBabelPlugin('SSR_MARKER', true)],
      }),
      rolldown: {
        applyToEnvironmentHook: (env) => env.name === 'ssr',
      },
    }

    const filename = 'foo.js'
    const virtualId = `\0virtual:${filename}`
    const code = 'console.log(CLIENT_MARKER, SSR_MARKER)'

    const builder = await createBuilder({
      configFile: false,
      logLevel: 'silent',
      plugins: [
        {
          name: 'virtual',
          resolveId(id) {
            if (id === filename) return virtualId
          },
          load(id) {
            if (id === virtualId) return code
          },
        },
        babelPlugin({
          presets: [clientOnlyPreset, ssrOnlyPreset],
        }),
      ],
      environments: {
        client: {},
        ssr: {},
      },
      builder: {
        sharedPlugins: true,
      },
      build: {
        write: false,
        minify: false,
        rollupOptions: { input: filename, treeshake: false },
      },
    })

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const clientOutput = (await builder.build(builder.environments.client)) as Rollup.RolldownOutput
    const clientChunk = clientOutput.output.find((o) => o.type === 'chunk')
    assert(clientChunk, 'expected a chunk in client output')
    // client preset replaces CLIENT_MARKER → true, leaves SSR_MARKER alone
    expect(clientChunk.code).not.toContain('CLIENT_MARKER')
    expect(clientChunk.code).toContain('SSR_MARKER')

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    const ssrOutput = (await builder.build(builder.environments.ssr)) as Rollup.RolldownOutput
    const ssrChunk = ssrOutput.output.find((o) => o.type === 'chunk')
    assert(ssrChunk, 'expected a chunk in ssr output')
    // ssr preset replaces SSR_MARKER → true, leaves CLIENT_MARKER alone
    expect(ssrChunk.code).toContain('CLIENT_MARKER')
    expect(ssrChunk.code).not.toContain('SSR_MARKER')
  })

  test('environment with no matching presets is skipped entirely', async () => {
    let ssrTransformCalled = false
    const clientOnlyPreset: RolldownBabelPreset = {
      preset: (): babel.InputOptions => ({
        plugins: [
          (): babel.PluginObject => ({
            visitor: {
              Program() {
                ssrTransformCalled = true
              },
            },
          }),
        ],
      }),
      rolldown: {
        applyToEnvironmentHook: (env) => env.name === 'client',
      },
    }

    const filename = 'foo.js'
    const virtualId = `\0virtual:${filename}`

    const builder = await createBuilder({
      configFile: false,
      logLevel: 'silent',
      plugins: [
        {
          name: 'virtual',
          resolveId(id) {
            if (id === filename) return virtualId
          },
          load(id) {
            if (id === virtualId) return 'export const result = 42'
          },
        },
        babelPlugin({
          presets: [clientOnlyPreset],
        }),
      ],
      environments: {
        client: {},
        ssr: {},
      },
      builder: {
        sharedPlugins: true,
      },
      build: {
        write: false,
        minify: false,
        rollupOptions: { input: filename, treeshake: false },
      },
    })

    // Build SSR first — the client-only preset should not run
    ssrTransformCalled = false
    await builder.build(builder.environments.ssr)
    expect(ssrTransformCalled).toBe(false)

    // Build client — the preset should run
    ssrTransformCalled = false
    await builder.build(builder.environments.client)
    expect(ssrTransformCalled).toBe(true)
  })
})

test('jsx file with query string is parsed with jsx plugin', async () => {
  const result = await build('foo.jsx?query', 'export const result = <div>{__FOO__}</div>', {
    plugins: [identifierReplaceBabelPlugin('__FOO__', true)],
  })
  expect(result.code).toContain('jsx("div"')
})

test('ts file with query string is parsed with typescript plugin', async () => {
  const result = await build('foo.ts?query', 'export const result: number = __FOO__', {
    plugins: [identifierReplaceBabelPlugin('__FOO__', true)],
  })
  expect(result.code).toContain('const result = true')
})

test('tsx file with query string is parsed with typescript and jsx plugins', async () => {
  const result = await build(
    'foo.tsx?query',
    'export const result: JSX.Element = <div>{__FOO__}</div>',
    {
      plugins: [identifierReplaceBabelPlugin('__FOO__', true)],
    },
  )
  expect(result.code).toContain('jsx("div"')
})

test('babel syntax error produces enhanced error message', async () => {
  const err = await build('foo.js', 'export const = ;', {
    plugins: [identifierReplaceBabelPlugin('foo', true)],
  }).catch((e) => e)
  const normalized = stripVTControlCharacters(err.message)
    .replace(/\r\n/g, '\n')
    .replace(/(?:[A-Z]:)?[\\/][^\s:]+[\\/](?=foo\.js)/gi, '<cwd>/')
    .replace(/\n {4,}at .+/g, '')
    .replace(/\nCaused by:\n[\s\S]*$/, '')
    .trim()
  expect(normalized).toMatchInlineSnapshot(`
    "Build failed with 1 error:

    [plugin @rolldown/plugin-babel] foo.js:1:13
    RolldownError: [BabelError] <cwd>/foo.js: Unexpected token (1:13)

    > 1 | export const = ;
        |              ^"
  `)
})

test('runtimeVersion deduplicates helpers via @babel/runtime', async () => {
  const entryCode = `
import { decorated } from './dep.js'
@decorator
class Entry { method() { return decorated } }
function decorator(target) { return target }
export { Entry }
`
  const depCode = `
@decorator
class Dep { method() { return 42 } }
function decorator(target) { return target }
export const decorated = new Dep()
`

  const files: Record<string, string> = {
    'entry.js': entryCode,
    'dep.js': depCode,
  }

  const babelRuntimeVersion = (
    await import('@babel/runtime/package.json', { with: { type: 'json' } })
  ).default.version

  const bundle = await rolldown({
    input: 'entry.js',
    external: [/^@babel\/runtime/],
    plugins: [
      {
        name: 'virtual',
        resolveId(id) {
          if (id in files) return id
          if (id === './dep.js') return 'dep.js'
        },
        load(id) {
          if (id in files) return files[id]
        },
      },
      babelPlugin({
        runtimeVersion: babelRuntimeVersion,
        plugins: [['@babel/plugin-proposal-decorators', { version: '2023-11' }]],
      }),
    ],
  })
  const { output } = await bundle.generate()
  const chunk = output.find((o) => o.type === 'chunk')
  assert(chunk, 'expected a chunk in output')

  // Helpers should come from @babel/runtime, not be inlined
  expect(chunk.code).toContain('@babel/runtime')
})

describe('parallel', () => {
  const replacePluginPath = fileURLToPath(
    new URL('./fixtures/identifier-replace-plugin.mjs', import.meta.url),
  )
  const replacePresetPath = fileURLToPath(
    new URL('./fixtures/identifier-replace-preset.mjs', import.meta.url),
  )

  test('transforms files in worker threads', async () => {
    const result = await build('foo.ts', 'export const result: boolean = foo', {
      parallel: 2,
      plugins: [[replacePluginPath, { name: 'foo', value: true }]],
    })
    expect(result.code).toContain('const result = true')
  })

  test('runs babel plugins without CommonJS globals, like the main thread', async () => {
    const globalsPluginPath = fileURLToPath(
      new URL('./fixtures/commonjs-globals-plugin.mjs', import.meta.url),
    )
    const result = await build('foo.js', 'export const result = commonjsGlobals', {
      parallel: 1,
      plugins: [globalsPluginPath],
    })
    expect(result.code).toContain('"undefined,undefined,undefined,undefined"')
  })

  test('keeps rolldown preset filters and hooks in the main thread', async () => {
    const preset: RolldownBabelPreset = {
      preset: [replacePresetPath, { name: 'foo', value: true }],
      rolldown: {
        filter: { code: /foo/ },
        applyToEnvironmentHook: () => true,
      },
    }
    const result = await build('foo.js', 'export const result = foo', {
      parallel: true,
      presets: [preset],
    })
    expect(result.code).toContain('const result = true')
  })

  test('passes babel errors from the worker to rolldown', async () => {
    const err = await build('foo.js', 'export const = ;', {
      parallel: 1,
      plugins: [[replacePluginPath, { name: 'foo', value: true }]],
    }).catch((e) => e)
    const message = stripVTControlCharacters(err.message)
    expect(message).toContain('foo.js:1:13')
    expect(message).toContain('[BabelError]')
    expect(message).toContain('Unexpected token (1:13)')
  })

  test('rejects options that cannot be sent to a worker', async () => {
    await expect(
      build('foo.js', 'export const result = foo', {
        parallel: true,
        plugins: [identifierReplaceBabelPlugin('foo', true)],
      }),
    ).rejects.toThrow('"plugins" cannot be sent to a worker thread')
    await expect(
      build('foo.js', 'export const result = foo', {
        parallel: true,
        overrides: [{ presets: [{ preset: () => ({}), rolldown: {} }] }],
      }),
    ).rejects.toThrow('"overrides[0].presets[0]" cannot be sent to a worker thread')
  })

  test('rejects a worker count that is not a positive integer', async () => {
    await expect(babelPlugin({ parallel: 0 })).rejects.toThrow('positive integer')
    await expect(babelPlugin({ parallel: 1.5 })).rejects.toThrow('positive integer')
  })
})

describe('optimizeDeps.include', () => {
  test('collectOptimizeDepsInclude merges from presets and overrides', () => {
    const topPreset: RolldownBabelPreset = {
      preset: '@babel/preset-react',
      rolldown: {
        optimizeDeps: { include: ['react'] },
      },
    }
    const overridePreset: RolldownBabelPreset = {
      preset: '@babel/preset-react',
      rolldown: {
        optimizeDeps: { include: ['react-dom'] },
      },
    }
    const result = collectOptimizeDepsInclude({
      presets: [topPreset],
      overrides: [{ presets: [overridePreset] }],
    })
    expect(result).toEqual(['react', 'react-dom'])
  })

  test('collectOptimizeDepsInclude skips plain babel presets', () => {
    const result = collectOptimizeDepsInclude({
      presets: ['@babel/preset-env'],
    })
    expect(result).toEqual([])
  })

  test('collectOptimizeDepsInclude returns empty for no optimizeDeps', () => {
    const preset: RolldownBabelPreset = {
      preset: '@babel/preset-react',
      rolldown: {},
    }
    const result = collectOptimizeDepsInclude({ presets: [preset] })
    expect(result).toEqual([])
  })

  test('config hook returns optimizeDeps.include via Vite build', async () => {
    const preset: RolldownBabelPreset = {
      preset: (): babel.InputOptions => ({ plugins: [] }),
      rolldown: {
        optimizeDeps: { include: ['react', 'react-dom'] },
      },
    }
    let receivedOptimizeDeps: any
    await viteBuild({
      configFile: false,
      logLevel: 'silent',
      plugins: [
        {
          name: 'capture-config',
          configResolved(config) {
            receivedOptimizeDeps = config.optimizeDeps
          },
        },
        babelPlugin({ presets: [preset] }),
      ],
      build: {
        write: false,
        minify: false,
        rollupOptions: { input: 'foo.js' },
      },
    }).catch(() => {})
    expect(receivedOptimizeDeps?.include).toEqual(expect.arrayContaining(['react', 'react-dom']))
  })
})

async function buildWithVite(
  filename: string,
  code: string,
  options: PluginOptions,
): Promise<Rollup.OutputChunk> {
  const virtualId = `\0virtual:${filename}`
  const result = await viteBuild({
    configFile: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'virtual',
        resolveId(id) {
          if (id === filename) return virtualId
        },
        load(id) {
          if (id === virtualId) return code
        },
      },
      babelPlugin(options),
    ],
    build: {
      write: false,
      minify: false,
      rollupOptions: { input: filename, treeshake: false },
    },
  })
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const output = (result as Rollup.RolldownOutput).output
  const chunk = output.find((o) => o.type === 'chunk')
  assert(chunk, 'expected a chunk in output')
  return chunk
}

async function build(
  filename: string,
  code: string,
  options: PluginOptions,
  {
    sourcemap,
    sourcemapExcludeSources,
  }: {
    sourcemap?: boolean
    sourcemapExcludeSources?: boolean
  } = {},
): Promise<OutputChunk> {
  const bundle = await rolldown({
    input: filename,
    external: [/^react\/jsx-runtime$/],
    plugins: [
      {
        name: 'virtual',
        resolveId(id) {
          if (id === filename) {
            return id
          }
        },
        load(id) {
          if (id === filename) {
            const ext = path.extname(id.replace(/\?.*$/, '')).slice(1)
            return {
              code,
              moduleType: extensionToModuleType(ext),
            }
          }
        },
      },
      babelPlugin(options),
    ],
  })
  const { output } = await bundle.generate({ sourcemap, sourcemapExcludeSources })
  await bundle.close()
  assert(output[0].type === 'chunk')
  return output[0]
}

function extensionToModuleType(ext: string): string | undefined {
  if (ext === 'tsx' || ext === 'jsx') {
    return ext
  }
  if (ext === 'ts' || ext === 'mts' || ext === 'cts') {
    return 'ts'
  }
  return undefined
}

function identifierReplaceBabelPlugin(name: string, value: boolean): babel.PluginItem {
  return ({ types: t }): babel.PluginObject => ({
    visitor: {
      Identifier(p) {
        if (p.node.name === name) {
          p.replaceWith(t.booleanLiteral(value))
        }
      },
    },
  })
}
