import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { isBuiltin } from 'node:module'
import vm from 'node:vm'

const sourceRoot = new URL('../../../', import.meta.url)
const stockPath = 'apps/desktop/bridge/stock-tools.mjs'

async function productionPayloadModule() {
  const url = new URL('../scripts/native-payload-plan.mjs', import.meta.url)
  const source = await readFile(url, 'utf8')
  const context = vm.createContext({})
  const module = new vm.SourceTextModule(source, {
    context, identifier: url.href, initializeImportMeta(meta) { meta.url = url.href },
  })
  await module.link(async specifier => {
    // Evaluate the complete real payload-plan module. Unrelated model-provider
    // imports are inert so this focused check needs no model files or Windows.
    let exports
    if (specifier === './portable-model-payload.mjs') exports = {
      portableModelPayload() { assert.fail('Stock membership check must not stage model payloads') },
    }
    else if (specifier === 'node:module') exports = { createRequire: () => name => {
      assert.equal(name, '../desktop/gpt-oss-service.cjs')
      return { MODEL_RELATIVE: 'fixture/model.gguf', SERVER_RELATIVE: 'fixture/server.exe', RUNTIME_FILES: [] }
    } }
    else {
      assert.ok(['node:crypto', 'node:fs', 'node:path'].includes(specifier), `Unexpected payload-plan dependency: ${specifier}`)
      exports = await import(specifier)
    }
    return new vm.SyntheticModule(Object.keys(exports), function () {
      for (const [name, value] of Object.entries(exports)) this.setExport(name, value)
    }, { context })
  })
  await module.evaluate()
  return module.namespace
}

if (!vm.SourceTextModule) {
  test('stock packaging checks execute in a bounded VM child', () => {
    const environment = { ...process.env }; delete environment.NODE_TEST_CONTEXT
    const result = spawnSync(process.execPath, ['--experimental-vm-modules', '--test', fileURLToPath(import.meta.url)], {
      env: environment, encoding: 'utf8', timeout: 15000, windowsHide: true,
    })
    assert.equal(result.status, 0, result.stdout + result.stderr)
  })
} else {
  test('real native payload plan includes the stock module required by local-chat', async () => {
    const plan = await productionPayloadModule()
    assert.equal(plan.nativeDesktopModuleFiles.filter(path => path === stockPath).length, 1)
    assert.ok(plan.nativeDesktopModuleFiles.includes('apps/desktop/bridge/local-chat.mjs'))
    const source = await readFile(new URL('apps/desktop/bridge/local-chat.mjs', sourceRoot), 'utf8')
    const chat = new vm.SourceTextModule(source)
    assert.ok(chat.dependencySpecifiers.includes('./stock-tools.mjs'))
  })

  test('stock adapter static dependencies are built-ins or members of the real shipping list', async () => {
    const plan = await productionPayloadModule()
    const allowed = new Set(plan.nativeDesktopModuleFiles)
    const url = new URL(stockPath, sourceRoot)
    const adapter = new vm.SourceTextModule(await readFile(url, 'utf8'))
    for (const specifier of adapter.dependencySpecifiers) {
      if (isBuiltin(specifier)) continue
      assert.ok(specifier.startsWith('.'), `Unpackaged stock dependency: ${specifier}`)
      const target = new URL(specifier, url)
      assert.ok(target.href.startsWith(sourceRoot.href), 'Stock dependency escaped the project')
      const relative = target.href.slice(sourceRoot.href.length)
      assert.ok(allowed.has(relative), `Missing stock dependency in nativeDesktopModuleFiles: ${relative}`)
    }
  })
}
