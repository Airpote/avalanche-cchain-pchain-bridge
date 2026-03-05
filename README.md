# Avalanche C-Chain ↔ P-Chain Bridge (Working Implementation)

A **fully working** Avalanche C-Chain ↔ P-Chain bridge component built with Svelte, ethers.js, and `@avalabs/avalanchejs`.

This bridge correctly handles the **two-step export → import** flow required for cross-chain transfers using the **Avalanche Core wallet** (browser extension or desktop).

## Why this exists

The official Ava Labs bridge has known issues that prevent successful cross-chain transfers. This implementation was built for [AMI Finance](https://app.ami.finance) and works reliably in production. We're sharing it publicly so the community (and Ava Labs) can reference a working implementation.

## Features

- **Bidirectional**: C-Chain → P-Chain and P-Chain → C-Chain
- **Two-step flow with state recovery**: Export + Import as separate steps, with `localStorage` persistence so users can resume if they close the tab between steps
- **UTXO polling with exponential backoff**: Automatically polls for importable UTXOs after export, with manual refresh fallback
- **Fee estimation**: Real-time gas cost estimates for both export and import transactions
- **Core wallet integration**: Reads P-Chain address, C-Chain XP-format address, and P-Chain balance directly from Core
- **Safety guards**: Warns users about pending exports, validates addresses, prevents double-export
- **Testnet aware**: Automatically detects Core testnet mode and switches API endpoints

## Architecture

This is a **Svelte component** (`BridgeApp.svelte`) extracted from the AMI Finance app. It depends on:

| Import | What it does | How to replace |
|---|---|---|
| `$app/environment` | SvelteKit's `browser` flag | `typeof window !== 'undefined'` |
| `ethers` | BigNumber/formatting utilities | Install `ethers` v6 |
| `svelte-sonner` | Toast notifications | Any toast library |
| `$lib/i18n` | i18n translation function `_()` | Identity function `(s) => s` |
| `$lib/utils` | `blockchain.getBalances()` and `blockchain.getProvider()` | Standard ethers.js provider + `eth_getBalance` |
| `$lib/stores/wallet` | Svelte store with `{ address, connected }` + `connect()` | Your own wallet store |
| `$lib/icons/Icon.svelte` | Icon component | Any icon library |
| `$lib/components/layout/Modal/Modal.svelte` | Modal dialog | Any modal component |
| `$lib/coreWallet/client` | Core wallet client factory | See `core-wallet-helpers/` for reference |
| `$lib/coreWallet/pchain` | P-Chain address/balance helpers via Core | See `core-wallet-helpers/` for reference |
| `@avalabs/avalanchejs` | `evm.EVMApi`, `pvm.PVMApi` for UTXO queries | Install `@avalabs/avalanchejs` |

## Key Implementation Details

### Export (C → P)
```ts
client.cChain.prepareExportTxn({
  destinationChain: 'P',
  exportedOutput: {
    addresses: [pChainAddress],
    amount: amountInNanoAvax  // bigint, 9 decimals
  },
  fromAddress: evmAddress
});
```

### Export (P → C)
```ts
client.pChain.prepareExportTxn({
  exportedOutputs: [{
    addresses: [cChainXPAddress],  // C- prefixed address
    amount: amountInNanoAvax
  }],
  destinationChain: 'C'
});
```

### Import (to P-Chain)
```ts
client.pChain.prepareImportTxn({
  sourceChain: 'C',
  importedOutput: {
    addresses: [pChainAddress]
  }
});
```

### Import (to C-Chain)
```ts
client.cChain.prepareImportTxn({
  sourceChain: 'P',
  toAddress: evmAddress
});
```

### UTXO Polling
After export, importable UTXOs need time to appear. We poll using:
- `pvm.PVMApi.getUTXOs({ addresses, sourceChain: 'C' })` for C→P
- `evm.EVMApi.getUTXOs({ addresses, sourceChain: 'P' })` for P→C

With exponential backoff (2s → 5s intervals, 20 attempts max).

## Setup

```bash
npm install ethers @avalabs/avalanchejs
```

Drop `BridgeApp.svelte` into your Svelte/SvelteKit project and wire up the imports listed above.

## License

MIT — Use it, fix it, ship it.

## Credits

Built by the [AMI Finance](https://app.ami.finance) team.
