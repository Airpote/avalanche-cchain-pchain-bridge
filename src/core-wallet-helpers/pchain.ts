/**
 * P-Chain Address & Balance Helpers — Reference Implementation
 *
 * These functions use the Core wallet client to read P-Chain addresses
 * and balances. They rely on Core's custom JSON-RPC namespace.
 */

import type { WalletClient } from 'viem';

/**
 * Get the user's P-Chain address (e.g. "P-avax1...") from the Core wallet.
 *
 * Core exposes this via the `avalanche_getAddressesInRange` or similar RPC.
 */
export async function getPChainAddressFromCore(
	client: WalletClient
): Promise<string> {
	// Example: const addresses = await client.request({ method: 'avalanche_getAddressesInRange', params: [...] });
	// return addresses.pChain[0];
	throw new Error('Implement getPChainAddressFromCore for your project');
}

/**
 * Get the user's C-Chain address in XP-format (e.g. "C-avax1...").
 * This is needed for P→C exports where the destination is the C-Chain
 * but addressed in the XP address format.
 */
export async function getCChainXPAddressFromCore(
	client: WalletClient
): Promise<string> {
	throw new Error('Implement getCChainXPAddressFromCore for your project');
}

/**
 * Get the P-Chain balance in nanoAVAX (1 AVAX = 1_000_000_000 nanoAVAX).
 */
export async function getPChainBalanceNAvax(
	client: WalletClient,
	pChainAddress: string
): Promise<bigint> {
	// Example: call platform.getBalance via the Avalanche API
	// const res = await fetch(`${apiBase}/ext/bc/P`, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', method: 'platform.getBalance', params: { addresses: [pChainAddress] }, id: 1 }) });
	// return BigInt(res.result.balance);
	throw new Error('Implement getPChainBalanceNAvax for your project');
}

/**
 * Get the current P-Chain transaction fee in nanoAVAX.
 */
export async function getPChainTxFeeNAvax(
	client: WalletClient
): Promise<bigint> {
	// Example: call platform.getMinStake or use a known constant (typically 1_000_000 nanoAVAX = 0.001 AVAX)
	return 1_000_000n; // 0.001 AVAX — adjust based on network
}
