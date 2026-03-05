/**
 * Core Wallet Client Helper — Reference Implementation
 *
 * These are the interfaces and helper functions needed to interact with
 * the Avalanche Core browser extension for P-Chain operations.
 *
 * In your own project, you would implement these based on Core's
 * wallet_watchAsset / avalanche_* JSON-RPC methods.
 */

import type { WalletClient } from 'viem';

// ─── Types ───────────────────────────────────────────────────────────

export interface CoreEthereumChainInfo {
	chainId: number;
	isTestnet: boolean;
}

// ─── Client Factory ──────────────────────────────────────────────────

/**
 * Check if the Core wallet extension is injected into the page.
 */
export function isCoreWalletAvailable(): boolean {
	if (typeof window === 'undefined') return false;
	// Core injects `window.avalanche` alongside `window.ethereum`
	return Boolean((window as any).avalanche);
}

/**
 * Create a viem WalletClient wired to the Core extension provider.
 * The returned client exposes `.cChain` and `.pChain` namespaces
 * for preparing cross-chain transactions, plus `.sendXPTransaction()`
 * and `.waitForTxn()`.
 *
 * Implementation depends on your viem/Core integration.
 */
export async function createCoreWalletClient(
	account: `0x${string}`
): Promise<WalletClient | null> {
	// Example: use viem's createWalletClient with a custom transport
	// that talks to window.avalanche
	//
	// const client = createWalletClient({
	//   account,
	//   chain: avalancheMainnet,
	//   transport: custom(window.avalanche)
	// });
	// return client;
	throw new Error('Implement createCoreWalletClient for your project');
}

/**
 * Query Core for the currently connected Ethereum chain info.
 */
export async function getCoreEthereumChain(): Promise<CoreEthereumChainInfo | null> {
	// Example: call `eth_chainId` via Core provider and map to known chains
	throw new Error('Implement getCoreEthereumChain for your project');
}
