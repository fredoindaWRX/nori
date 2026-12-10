# Stock monitor tool family

`stock-tools.mjs` connects Nori's existing desktop chat loop to the companion local AgentTrade Lab service. The live local-chat factory and standalone agent-tools factory register the family for the `stocks` intent. Calls retain the existing union registry and Neuralese boundary.

## Host configuration

```text
NORI_STOCK_URL=http://127.0.0.1:3000
NORI_STOCK_MODE=monitor
NORI_STOCK_TOKEN=<server-issued monitoring token>
```

The service is supplied separately and requires PostgreSQL plus its authenticated local setup. Nori's token must match the service's `NORI_STOCK_MONITOR_TOKEN`. Do not give the model the owner's `LOCAL_AGENT_TOKEN`.

Monitoring mode is the default. It exposes quote/series, watchlist, paper portfolio, price alerts, configuration reads and monitoring cycles without orders. `paper` mode adds `stock_place_paper_trade` and permits execution requests, using a separately issued `NORI_STOCK_PAPER_TOKEN`. The companion service still requires owner-enabled autonomy and applies shared transaction limits. Host mode, credentials and server settings cannot be changed by model arguments.

The adapter accepts only an HTTP literal `127.0.0.1` origin and refuses redirects. It uses Node built-ins and the existing Nori model; no extra LLM or MCP server is needed.

## Data contract

The companion service must return `{ tool, ok, data?, error?, context }`. Successful results must match the requested tool and this context:

```json
{"marketData":"simulated","execution":"paper","account":"demo-paper"}
```

The initial account is demonstration data. All prices are synthetic and all orders are paper ledger entries. Live-market/news questions should use Nori's appropriate research route; this workbench is not a real brokerage adapter.

Results remain JSON object strings and fit the Neuralese response budget. Portfolio projections and sampled series disclose their counts/truncation. Rejected-order receipts retain order IDs when the service provides them.

No mutation is retried automatically. A timeout or malformed reply after submission returns outcome `unknown`, so Nori must reconcile account, alert or run state before attempting the action again. Generated request IDs do not claim persistent idempotency.

## Verification

From the repository root:

```sh
node --experimental-vm-modules --test apps/desktop/tests/stock-tools.test.mjs apps/desktop/tests/stock-native-integration.test.mjs apps/desktop/tests/stock-packaging.test.mjs apps/desktop/tests/tool-intent-source.test.mjs
```

The native integration fixture loads the actual factory modules, stubs unrelated families, and exercises the real stock adapter, registry and Neuralese boundary. The companion service also includes a disposable PostgreSQL plus real HTTP fixture using this adapter. Neither test substitutes for an installed Windows Nori conversation or Windows package validation.

## Remaining deployment work

Creating an alert saves it; it does not start an unattended routine or push a notification. Background operation must be connected through the existing owner-granted routine scheduler and notification channels. This patch starts no background task and connects no real-money account.
