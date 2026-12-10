import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { createStockTools } from '../bridge/stock-tools.mjs'
import { composeToolUnion } from '../bridge/tool-registry.mjs'
import { callThroughNeuralese } from '../bridge/neuralese-project-tools.mjs'
import { chooseToolIntent } from '../bridge/tool-intent.mjs'

// Load the complete production modules. Only unrelated imports are inert;
// stock transport, union registry and Neuralese codec are real source modules.
async function loadFactory(filename, stockFactory) {
  const source = await readFile(new URL(`../bridge/${filename}`, import.meta.url), 'utf8')
  const context = vm.createContext({ process: { env: {} }, Buffer, URL, AbortSignal, AbortController, structuredClone, console })
  const empty = () => ({ definitions: [], call() { assert.fail('unrelated tool dispatched') } })
  const values = {
    createStockTools: stockFactory, composeToolUnion,
    createResearchTools: empty, createPersonalFilesTools: empty, createPcInfoTools: empty,
    createNoriProjectTools: empty, installationPaths: () => ({ noriRoot: 'C:/fixture' }),
    localEndpoint: (_key, value, fallback) => value || fallback,
    promisify: () => () => assert.fail('child process dispatched'),
    nativeService: { nativeRuntimeMode: () => 'gpt-oss' },
  }
  const imports = new Map()
  for (const match of source.matchAll(/^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/gm)) {
    const clause = match[1].trim()
    const names = clause.startsWith('{') ? clause.slice(1, -1).split(',').map(raw => {
      const [exported, local = exported] = raw.trim().split(/\s+as\s+/)
      return [exported, local]
    }) : [['default', clause]]
    imports.set(match[2], names)
  }
  const module = new vm.SourceTextModule(source, { context, identifier: filename })
  await module.link(spec => {
    const names = imports.get(spec)
    assert.ok(names, `Unexpected production dependency: ${spec}`)
    return new vm.SyntheticModule(names.map(([name]) => name), function () {
      for (const [exported, local] of names) this.setExport(exported,
        values[local] ?? (() => { throw Error(`Unconfigured unrelated import: ${local}`) }))
    }, { context })
  })
  await module.evaluate()
  return module.namespace
}

if (!vm.SourceTextModule) {
  test('native stock integration executes in a bounded VM child', () => {
    const environment = { ...process.env }; delete environment.NODE_TEST_CONTEXT
    const result = spawnSync(process.execPath, ['--experimental-vm-modules', '--test', fileURLToPath(import.meta.url)], {
      env: environment, encoding: 'utf8', timeout: 15000, windowsHide: true,
    })
    assert.equal(result.status, 0, result.stdout + result.stderr)
  })
} else {
test('stock intent is offered to Nori’s existing chooser and maps to stocks', async () => {
  const result = await chooseToolIntent('Check my paper portfolio', {
    environment: { NORI_GPT_OSS_ENABLED: '1' }, fetcher: async (_url, options) => {
      const request = JSON.parse(options.body)
      assert.ok(request.tools.some(item => item.function.name === 'stock_monitor'))
      return new Response(JSON.stringify({ choices: [{ finish_reason: 'tool_calls', message: {
        tool_calls: [{ function: { name: 'stock_monitor', arguments: '{"reason":"paper portfolio"}' } }],
      } }] }))
    },
  })
  assert.equal(result, 'stocks')
})

for (const filename of ['local-chat.mjs', 'agent-tools.mjs']) {
  test(`${filename} actual factory routes stocks through union and Neuralese`, async () => {
    let calls = 0
    const source = await loadFactory(filename, options => createStockTools({ ...options,
      environment: { NORI_STOCK_TOKEN: 'synthetic-credential-for-integration-000000' },
      fetcher: async (_url, request) => {
        calls++
        const body = JSON.parse(request.body)
        return new Response(JSON.stringify({ tool: body.tool, ok: true, data: { cash: 100000 },
          context: { marketData: 'simulated', execution: 'paper', account: 'demo-paper' } }))
      },
    }))
    if (filename === 'local-chat.mjs') assert.equal(source.AGENT_TOOL_INTENTS.has('stocks'), true)
    const tools = source.createAgentTools({ toolIntent: 'stocks', intentGoal: 'Read the demo paper account' })
    assert.equal(tools.ownerOf('stock_get_portfolio'), 'stocks')
    assert.equal(tools.family('stocks').definitions.length, 9)
    const result = JSON.parse(await callThroughNeuralese(tools, 'stock_get_portfolio', {}, {}, 'native_stock_1', 'Read the demo paper account'))
    assert.equal(calls, 1); assert.equal(result.ok, true); assert.equal(result.data.cash, 100000)
    assert.equal(result.context.account, 'demo-paper')
    await tools.close()
  })
}
}
