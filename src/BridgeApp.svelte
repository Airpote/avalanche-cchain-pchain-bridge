<script lang="ts">
	import { browser } from '$app/environment';
	import { onMount } from 'svelte';
	import { ethers } from 'ethers';
	import { toast } from 'svelte-sonner';
	import { _ } from '$lib/i18n';
	import utils from '$lib/utils';
	import { wallet } from '$lib/stores/wallet';
	import Icon from '$lib/icons/Icon.svelte';
	import Modal from '$lib/components/layout/Modal/Modal.svelte';
	import { createCoreWalletClient, getCoreEthereumChain, isCoreWalletAvailable } from '$lib/coreWallet/client';
	import { getCChainXPAddressFromCore, getPChainAddressFromCore, getPChainBalanceNAvax, getPChainTxFeeNAvax } from '$lib/coreWallet/pchain';
	import { evm, pvm, type Utxo, type TransferOutput } from '@avalabs/avalanchejs';

	const C_CHAIN_ID = 43114;
	const CORE_GUIDE_URL =
		'https://support.core.app/hc/en-us/articles/13040475775639-How-to-transfer-funds-between-chains';
	const BRIDGE_GAS_LIMIT = 250000n;
	const AVAX_API_BASE_MAINNET = 'https://api.avax.network';
	const AVAX_API_BASE_FUJI = 'https://api.avax-test.network';

	let amount: string | number = '';
	let destinationChain: 'p' | 'c' = 'p';
	let destinationAddress = '';
	let memo = '';
	let cChainBalance = 0;
	let pChainBalance = 0;
	let exportFeeEstimate = 0;
	let importFeeEstimate = 0;
	let isLoadingBalance = false;
	let isEstimatingFees = false;
	let lastWalletAddress: string | undefined;
	let step: 'export' | 'import' = 'export';
	let corePChainAddress: string | null = null;
	let coreCChainXPAddress: string | null = null;
	let coreClientReady = false;
	let exportTxId: string | null = null;
	let importTxId: string | null = null;
	let importableAvax = 0;
	let isCheckingImportable = false;
	let isExporting = false;
	let isImporting = false;
	let isCoreTestnet = false;
	let isGuideOpen = false;
	let pollingExhausted = false;
	let isManuallyRefreshingUtxos = false;

	// Storage key for persisting pending exports
	const PENDING_EXPORT_KEY = 'bridge_pending_export';

	const sourceChainLabel = () => (destinationChain === 'p' ? 'C-Chain' : 'P-Chain');
	const destinationChainLabel = () => (destinationChain === 'p' ? 'P-Chain' : 'C-Chain');
	const isCToP = () => destinationChain === 'p';

	const refreshBalance = async () => {
		if (!$wallet.address) {
			cChainBalance = 0;
			return;
		}
		isLoadingBalance = true;
		try {
			const [rawBalance] = await utils.blockchain.getBalances([
				$wallet.address as string
			], null, C_CHAIN_ID);
			cChainBalance = Number(ethers.formatUnits(rawBalance ?? '0', 18));
		} catch (error) {
			console.error('[BridgeApp] Failed to read balance', error);
			toast.error(_('Unable to fetch C-Chain balance. Try again in a few seconds.'));
		} finally {
			isLoadingBalance = false;
		}
	};

	const ensureCoreClient = async () => {
		if (!browser) return null;
		if (!isCoreWalletAvailable()) {
			coreClientReady = false;
			return null;
		}
		await ensureWalletConnected();
		if (!$wallet.address) {
			coreClientReady = false;
			return null;
		}
		const account = $wallet.address as `0x${string}`;
		const client = await createCoreWalletClient(account);
		coreClientReady = Boolean(client);
		const chainInfo = await getCoreEthereumChain();
		isCoreTestnet = Boolean(chainInfo?.isTestnet);
		return client;
	};

	const normalizeAmountString = (value: string | number): string => {
		if (typeof value === 'number') return String(value);
		return (value ?? '').trim().replace(/,/g, '.');
	};

	const refreshPChainAddressAndBalance = async () => {
		const client = await ensureCoreClient();
		if (!client) return;

		try {
			corePChainAddress = await getPChainAddressFromCore(client);
		} catch (error) {
			console.warn('[BridgeApp] Failed to read P-chain address from Core', error);
			corePChainAddress = null;
		}

		try {
			coreCChainXPAddress = await getCChainXPAddressFromCore(client);
		} catch (error) {
			console.warn('[BridgeApp] Failed to read C-chain XP address from Core', error);
			coreCChainXPAddress = null;
		}

		// Auto-fill destination P-chain address when bridging to P.
		if (destinationChain === 'p' && corePChainAddress && !destinationAddress.trim()) {
			destinationAddress = corePChainAddress;
		}

		if (corePChainAddress) {
			try {
				const nAvax = await getPChainBalanceNAvax(client, corePChainAddress);
				pChainBalance = Number(ethers.formatUnits(nAvax, 9));
			} catch (error) {
				console.warn('[BridgeApp] Failed to read P-chain balance', error);
				pChainBalance = 0;
			}
		}
	};

	const estimateFees = async () => {
		isEstimatingFees = true;
		try {
			const provider = utils.blockchain.getProvider(C_CHAIN_ID);
			const feeData = await provider.getFeeData();
			const gasPrice = feeData.maxFeePerGas ?? feeData.gasPrice;
			if (gasPrice) {
				const weiCost = gasPrice * BRIDGE_GAS_LIMIT;
				exportFeeEstimate = Number(ethers.formatEther(weiCost));
			}
			const client = await ensureCoreClient();
			if (client) {
				const txFeeNAvax = await getPChainTxFeeNAvax(client);
				importFeeEstimate = Number(ethers.formatUnits(txFeeNAvax, 9));
			}
		} catch (error) {
			console.warn('[BridgeApp] Failed to estimate fees', error);
			// Reasonable fallbacks: import is ~0.001, export varies with gas.
			if (!exportFeeEstimate) exportFeeEstimate = 0.0005;
			if (!importFeeEstimate) importFeeEstimate = 0.001;
		} finally {
			isEstimatingFees = false;
		}
	};

	const ensureWalletConnected = async () => {
		if (!$wallet.connected) {
			await wallet.connect();
		}
	};

	const sanitizeAmount = (value: string | number): number => {
		if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
		if (!value?.length) return 0;
		const normalized = value.replace(/,/g, '.');
		const parsed = Number(normalized);
		return Number.isNaN(parsed) ? 0 : parsed;
	};

	const amountValue = () => sanitizeAmount(amount);
	const totalFeeEstimate = () => (exportFeeEstimate ?? 0) + (importFeeEstimate ?? 0);
	const amountNAvax = (): bigint => {
		const normalized = normalizeAmountString(amount);
		if (!normalized.length) return 0n;
		try {
			return ethers.parseUnits(normalized, 9);
		} catch {
			return 0n;
		}
	};

	const isValidPChainAddress = (value: string) => value?.trim().startsWith('P-');
	const isValidCChainXPAddress = (value: string) => value?.trim().startsWith('C-');

	const fetchImportable = async (): Promise<number> => {
		const apiBase = isCoreTestnet ? AVAX_API_BASE_FUJI : AVAX_API_BASE_MAINNET;
		try {
			if (destinationChain === 'p') {
				if (!corePChainAddress) return 0;
				const pvmApi = new pvm.PVMApi(apiBase);
				const res = await pvmApi.getUTXOs({
					addresses: [corePChainAddress],
					sourceChain: 'C'
				});
				const utxos = (res.utxos ?? []) as Utxo<TransferOutput>[];
				return utxos.reduce((sum, utxo) => sum + Number(utxo.output.amt.value()) / 1_000_000_000, 0);
			}

			// destinationChain === 'c' => P→C importable UTXOs live on C-chain (EVM API) with sourceChain P.
			if (!coreCChainXPAddress) return 0;
			const evmApi = new evm.EVMApi(apiBase);
			const res = await evmApi.getUTXOs({
				addresses: [coreCChainXPAddress],
				sourceChain: 'P'
			});
			const utxos = (res.utxos ?? []) as Utxo<TransferOutput>[];
			return utxos.reduce((sum, utxo) => sum + Number(utxo.output.amt.value()) / 1_000_000_000, 0);
		} catch (error) {
			console.warn('[BridgeApp] Failed to fetch importable UTXOs', error);
			return 0;
		}
	};

	const pollImportable = async () => {
		isCheckingImportable = true;
		pollingExhausted = false;
		try {
			for (let i = 0; i < 20; i++) {
				const available = await fetchImportable();
				importableAvax = available;
				if (available > 0) return;
				// Exponential backoff: 2s, 3s, 4s, 5s, then 5s intervals
				const delay = Math.min(2000 + i * 1000, 5000);
				await new Promise((r) => setTimeout(r, delay));
			}
			// If we reach here, polling finished without finding UTXOs
			pollingExhausted = true;
		} finally {
			isCheckingImportable = false;
		}
	};

	const manualRefreshUtxos = async () => {
		isManuallyRefreshingUtxos = true;
		try {
			const available = await fetchImportable();
			importableAvax = available;
			if (available > 0) {
				pollingExhausted = false;
				toast.success(_('Importable UTXOs found!'));
			} else {
				toast.info(_('No importable UTXOs found yet. The export may still be processing.'));
			}
		} catch (error) {
			console.error('[BridgeApp] Manual UTXO refresh failed', error);
			toast.error(_('Failed to check for importable UTXOs.'));
		} finally {
			isManuallyRefreshingUtxos = false;
		}
	};

	// Persist export state to localStorage
	const savePendingExport = (txId: string, dest: 'p' | 'c') => {
		if (!browser) return;
		const data = {
			txId,
			destinationChain: dest,
			timestamp: Date.now(),
			walletAddress: $wallet.address
		};
		localStorage.setItem(PENDING_EXPORT_KEY, JSON.stringify(data));
	};

	const loadPendingExport = () => {
		if (!browser) return null;
		try {
			const stored = localStorage.getItem(PENDING_EXPORT_KEY);
			if (!stored) return null;
			const data = JSON.parse(stored);
			// Only restore if same wallet and not too old (< 1 hour)
			const oneHour = 60 * 60 * 1000;
			if (data.walletAddress === $wallet.address && Date.now() - data.timestamp < oneHour) {
				return data;
			}
			// Clear stale data
			localStorage.removeItem(PENDING_EXPORT_KEY);
			return null;
		} catch {
			return null;
		}
	};

	const clearPendingExport = () => {
		if (!browser) return;
		localStorage.removeItem(PENDING_EXPORT_KEY);
	};

	const handleExport = async () => {
		// Check if there's already a pending export
		const pendingExport = loadPendingExport();
		if (pendingExport && pendingExport.txId) {
			const confirmExport = browser && window.confirm(
				_('You have a pending export that may not be imported yet. Exporting again could result in stuck funds. Are you sure you want to continue?')
			);
			if (!confirmExport) return;
		}

		if (amountValue() <= 0) {
			toast.error(_('Enter the AVAX amount you want to bridge.'));
			return;
		}
		const amountNanoAvax = amountNAvax();
		if (amountNanoAvax <= 0n) {
			toast.error(_('Enter the AVAX amount you want to bridge.'));
			return;
		}
		await ensureWalletConnected();
		const client = await ensureCoreClient();
		if (!client) {
			toast.error(_('Avalanche Core wallet is required to export.'));
			return;
		}
		await refreshPChainAddressAndBalance();
		if (destinationChain === 'p') {
			if (!corePChainAddress || !isValidPChainAddress(corePChainAddress)) {
				toast.error(_('Unable to fetch your P-Chain address from Core.'));
				return;
			}
			if (!isValidPChainAddress(destinationAddress)) {
				toast.error(_('Add a valid P-Chain address (starts with \'P-\').'));
				return;
			}
		} else {
			if (!coreCChainXPAddress || !isValidCChainXPAddress(coreCChainXPAddress)) {
				toast.error(_('Unable to fetch your C-Chain address from Core.'));
				return;
			}
		}

		isExporting = true;
		try {
			if (destinationChain === 'p') {
				// C → P export
				const txnRequest = await (client as any).cChain.prepareExportTxn({
					destinationChain: 'P',
					exportedOutput: {
						addresses: [destinationAddress.trim()],
						amount: amountNanoAvax
					},
					fromAddress: ($wallet.address as string) as `0x${string}`
				});
				const txnResponse = await (client as any).sendXPTransaction(txnRequest);
				const txHash = String(txnResponse?.txHash ?? '');
				const chainAlias = txnResponse?.chainAlias;
				if (txHash && chainAlias) {
					await (client as any).waitForTxn({ txHash, chainAlias });
				}
				exportTxId = txHash;
			} else {
				// P → C export
				const txnRequest = await (client as any).pChain.prepareExportTxn({
					exportedOutputs: [
						{
							addresses: [coreCChainXPAddress],
							amount: amountNanoAvax
						}
					],
					destinationChain: 'C'
				});
				const txnResponse = await (client as any).sendXPTransaction(txnRequest);
				const txHash = String(txnResponse?.txHash ?? '');
				const chainAlias = txnResponse?.chainAlias;
				if (txHash && chainAlias) {
					await (client as any).waitForTxn({ txHash, chainAlias });
				}
				exportTxId = txHash;
			}
			toast.success(_('Export transaction submitted.'));
			// Save pending export state for recovery if page is refreshed
			if (exportTxId) {
				savePendingExport(exportTxId, destinationChain);
			}
			step = 'import';
			pollingExhausted = false;
			await pollImportable();
			await refreshPChainAddressAndBalance();
			await refreshBalance();
		} catch (error: any) {
			console.error('[BridgeApp] Export failed', error);
			toast.error(`${_('Export failed')}: ${error?.message ?? String(error)}`);
		} finally {
			isExporting = false;
		}
	};

	const handleImport = async () => {
		await ensureWalletConnected();
		const client = await ensureCoreClient();
		if (!client) {
			toast.error(_('Avalanche Core wallet is required to import.'));
			return;
		}
		await refreshPChainAddressAndBalance();
		if (destinationChain === 'p') {
			if (!corePChainAddress || !isValidPChainAddress(corePChainAddress)) {
				toast.error(_('Unable to fetch your P-Chain address from Core.'));
				return;
			}
		} else {
			if (!$wallet.address) {
				toast.error(_('Connect a wallet first.'));
				return;
			}
		}

		isImporting = true;
		try {
			const txnRequest =
				destinationChain === 'p'
					? await (client as any).pChain.prepareImportTxn({
						sourceChain: 'C',
						importedOutput: {
							addresses: [corePChainAddress]
						}
					})
					: await (client as any).cChain.prepareImportTxn({
						sourceChain: 'P',
						toAddress: ($wallet.address as string) as `0x${string}`
					});
			const txnResponse = await (client as any).sendXPTransaction(txnRequest);
			const txHash = String(txnResponse?.txHash ?? '');
			const chainAlias = txnResponse?.chainAlias;
			if (txHash && chainAlias) {
				await (client as any).waitForTxn({ txHash, chainAlias });
			}
			importTxId = txHash;
			toast.success(_('Import transaction submitted.'));
			// Clear the pending export state as the bridge is complete
			clearPendingExport();
			await refreshPChainAddressAndBalance();
			await refreshBalance();
			importableAvax = 0;
			pollingExhausted = false;
		} catch (error: any) {
			console.error('[BridgeApp] Import failed', error);
			toast.error(`${_('Import failed')}: ${error?.message ?? String(error)}`);
		} finally {
			isImporting = false;
		}
	};

	const openBridgeGuide = () => {
		isGuideOpen = true;
	};

	const setMaxAmount = () => {
		const buffer = destinationChain === 'p' ? (exportFeeEstimate ?? 0) : (importFeeEstimate ?? 0);
		const safety = 0.0001;
		const available = destinationChain === 'p' ? cChainBalance : pChainBalance;
		const max = Math.max(available - buffer - safety, 0);
		amount = max.toFixed(6);
	};

	onMount(() => {
		void estimateFees();
		void refreshPChainAddressAndBalance();
		if ($wallet.address) {
			lastWalletAddress = $wallet.address;
			void refreshBalance();
			
			// Check for pending export that needs import
			const pendingExport = loadPendingExport();
			if (pendingExport) {
				exportTxId = pendingExport.txId;
				destinationChain = pendingExport.destinationChain;
				step = 'import';
				toast.info(_('Resuming pending bridge operation. Checking for importable UTXOs...'));
				void pollImportable();
			}
		}
	});

	$: if ($wallet.address && $wallet.address !== lastWalletAddress) {
		lastWalletAddress = $wallet.address;
		void refreshBalance();
		void refreshPChainAddressAndBalance();
	}

	$: if ($wallet.connected) {
		// Ensure Core address/balances refresh after connect even if address is unchanged.
		void refreshPChainAddressAndBalance();
	}

	const resetFlow = () => {
		step = 'export';
		exportTxId = null;
		importTxId = null;
		importableAvax = 0;
		isCheckingImportable = false;
		isExporting = false;
		isImporting = false;
		pollingExhausted = false;
		clearPendingExport();
		// Auto-fill destination P address for C→P direction.
		if (destinationChain === 'p' && corePChainAddress) {
			destinationAddress = corePChainAddress;
		}
	};

	$: if (!$wallet.address && lastWalletAddress) {
		lastWalletAddress = undefined;
		cChainBalance = 0;
		pChainBalance = 0;
		corePChainAddress = null;
		coreClientReady = false;
		exportTxId = null;
		importTxId = null;
		importableAvax = 0;
	}

	const formatAvax = (value: number, fractionDigits = 4) =>
		Number(value).toLocaleString('en-US', {
			maximumFractionDigits: fractionDigits,
			minimumFractionDigits: Math.min(2, fractionDigits)
		});

	const formatFee = (value: number) => {
		if (!value) return '0';
		if (value > 0 && value < 0.000001) return '<0.000001';
		return Number(value).toLocaleString('en-US', {
			maximumFractionDigits: 6,
			minimumFractionDigits: 0
		});
	};

	const canImport = () => $wallet.connected;
</script>

<div class="bridge-app box flex-col gap-6">
	{#if !$wallet.connected}
		<div class="preview-banner">
			<strong>{_('Preview mode')}</strong>
			<p>
				{_('Connect a wallet to execute blockchain actions. Browsing is fully available while disconnected.')}
			</p>
		</div>
	{/if}
	<div class="bridge-header">
		<div>
			<p class="title">{_('Bridge AVAX')}</p>
			<p class="subtitle">{_(`Export from ${sourceChainLabel()} then import to ${destinationChainLabel()}`)}</p>
		</div>
		<button class="button button-sm" on:click={refreshBalance} disabled={isLoadingBalance}>
			<Icon icon="hugeicons/reload" class={isLoadingBalance ? 'animate-spin' : ''} />
			<span>{_('Refresh')}</span>
		</button>
	</div>

	<div class="tabs tabs-boxed w-fit">
		<button
			type="button"
			class="tab {step === 'export' ? 'tab-active' : ''}"
			on:click={() => (step = 'export')}
		>
			{_('Export')}
		</button>
		<button
			type="button"
			class="tab {step === 'import' ? 'tab-active' : ''}"
			on:click={() => (step = 'import')}
		>
			{_('Import')}
		</button>
	</div>

	<div class="metrics">
		<div class="metric">
			<p>{_('Available on C-Chain')}</p>
			<strong>{formatAvax(cChainBalance)} AVAX</strong>
		</div>
		<div class="metric">
			<p>{_('Estimated total fees')}</p>
			<strong>
				{#if isEstimatingFees}
					<span class="loading loading-dots loading-sm"></span>
				{:else}
					~{formatFee(totalFeeEstimate())} AVAX
				{/if}
			</strong>
		</div>
		<div class="metric">
			<p>{_('P-Chain AVAX balance')}</p>
			<strong>{formatAvax(pChainBalance)} AVAX</strong>
		</div>
	</div>

	<div class="form-grid">
		<label class="form-control">
			<span class="label-text">{_('Amount (AVAX)')}</span>
			<div class="flex gap-2">
				<input type="number" min="0" step="0.000001" class="input flex-1" bind:value={amount} placeholder="100" />
				<button type="button" class="button" on:click={setMaxAmount} disabled={!$wallet.connected}>
					{_('MAX')}
				</button>
			</div>
		</label>
		<label class="form-control">
			<span class="label-text">{_('Destination chain')}</span>
			<select
				class="select select-bordered"
				bind:value={destinationChain}
				on:change={() => resetFlow()}
			>
				<option value="p">{_('Avalanche P-Chain')}</option>
				<option value="c">{_('Avalanche C-Chain')}</option>
			</select>
		</label>
		{#if destinationChain === 'p'}
			<label class="form-control">
				<span class="label-text">{_('Destination P-Chain address')}</span>
				<input
					type="text"
					class="input"
					bind:value={destinationAddress}
					list="pchain-suggestions"
					placeholder="P-avax1..."
				/>
				<datalist id="pchain-suggestions">
					{#if corePChainAddress}
						<option value={corePChainAddress}></option>
					{/if}
				</datalist>
			</label>
		{/if}
		<label class="form-control">
			<span class="label-text">
				{_('Memo (optional)')}
				<small>{_('Helpful for bookkeeping — persisted inside Core')}</small>
			</span>
			<input type="text" class="input" bind:value={memo} placeholder={_('Validator top-up batch #12')} />
		</label>
	</div>

	{#if !isCoreWalletAvailable()}
		<div class="preview-banner">
			<strong>{_('Core wallet required')}</strong>
			<p>
				{_('This bridge requires Avalanche Core (extension or desktop). Install Core and connect it so we can trigger the Export and Import transactions directly.')}
			</p>
		</div>
	{/if}

	<ul class="helper-list">
		<li>
			<span>
				{_('Avalanche Core wallet (extension or desktop) is required to access a P-Chain address. Install Core before bridging so you can sign the transfer and see your P-Chain balance.')}
			</span>
		</li>
		<li>
			<span>{_(`This transfer requires 2 transactions: export (${sourceChainLabel()}) then import (${destinationChainLabel()}).`)}</span>
		</li>
		<li>
			<span>
				{_('Bridging can take a few minutes. The P-Chain balance updates once the transaction finalizes.')}
			</span>
		</li>
		<li>
			<span>{_('Keep a small AVAX buffer on C-Chain so validator fees can be covered.')} </span>
		</li>
	</ul>

	<div class="actions">
		{#if !$wallet.connected}
			<button class="button button-success" on:click={() => wallet.connect()}>
				{_('Connect wallet')}
			</button>
		{:else if step === 'export'}
			<button class="button button-success" disabled={isExporting} on:click={handleExport}>
				{#if isExporting}
					<span class="flex items-center gap-2">
						<span class="loading loading-spinner loading-sm"></span>
						{_(`Exporting from ${sourceChainLabel()}...`)}
					</span>
				{:else}
					{_(`Export from ${sourceChainLabel()}`)}
				{/if}
			</button>
			{#if destinationChain === 'p'}
				<button class="button" type="button" on:click={() => (destinationAddress = corePChainAddress ?? destinationAddress)} disabled={!corePChainAddress}>
					{_('Use Core P-Chain address')}
				</button>
			{/if}
		{:else}
			<button class="button button-success" disabled={!canImport() || isImporting || (importableAvax <= 0 && !pollingExhausted)} on:click={handleImport}>
				{#if isImporting}
					<span class="flex items-center gap-2">
						<span class="loading loading-spinner loading-sm"></span>
						{_(`Importing to ${destinationChainLabel()}...`)}
					</span>
				{:else}
					{_(`Import to ${destinationChainLabel()}`)}
				{/if}
			</button>
			<button 
				class="button" 
				type="button" 
				on:click={manualRefreshUtxos} 
				disabled={isManuallyRefreshingUtxos || isCheckingImportable}
			>
				{#if isManuallyRefreshingUtxos}
					<span class="loading loading-spinner loading-sm"></span>
				{:else}
					<Icon icon="hugeicons/reload" />
				{/if}
				<span>{_('Check for UTXOs')}</span>
			</button>
			<button class="button" type="button" on:click={() => (step = 'export')}>
				{_('Back to export')}
			</button>
		{/if}
		<button class="button" on:click={openBridgeGuide}>{_('Bridge guide')}</button>
	</div>

	{#if step === 'import'}
		<div class="import-status">
			{#if isCheckingImportable}
				<div class="status-row">
					<span class="loading loading-dots loading-sm"></span>
					<span>{_('Waiting for export to finalize...')}</span>
				</div>
			{:else if importableAvax > 0}
				<div class="status-row status-success">
					<Icon icon="hugeicons/check" class="text-success" />
					<span>{formatFee(importableAvax)} AVAX {_(`available to import to ${destinationChainLabel()}`)}</span>
				</div>
			{:else if pollingExhausted}
				<div class="status-row status-warning">
					<Icon icon="hugeicons/alert-02" class="text-warning" />
					<span>{_('Export may still be processing. Click "Check for UTXOs" to manually check, or wait a few more minutes.')}</span>
				</div>
				{#if exportTxId}
					<div class="text-xs text-base-content/50 mt-2">
						{_('Export TX')}: {exportTxId.slice(0, 16)}...
					</div>
				{/if}
			{:else}
				<div class="status-row">
					<Icon icon="hugeicons/time" class="text-base-content/50" />
					<span>{_('No importable funds detected yet.')}</span>
				</div>
			{/if}
		</div>
	{/if}

	<Modal icon="hugeicons/book-open-01" title={_('Bridge guide')} bind:isOpen={isGuideOpen}>
		<div class="text-sm flex flex-col gap-4">
			<div class="rounded-xl bg-base-200 p-4">
				<p class="font-semibold mb-2">{_('How it works')}</p>
				<ol class="list-decimal pl-5 flex flex-col gap-1">
					<li>{_('Choose your amount and destination chain (P or C).')}</li>
					<li>{_('Click Export and approve the export transaction in Core Wallet.')}</li>
					<li>{_('After export finalizes, click Import and approve the import transaction in Core Wallet.')}</li>
				</ol>
			</div>
			<div class="rounded-xl bg-base-200 p-4">
				<p class="font-semibold mb-2">{_('FAQ')}</p>
				<div class="flex flex-col gap-3">
					<div>
						<p class="font-medium">{_('Why are there 2 transactions?')}</p>
						<p class="text-base-content/70">
							{_('Cross-chain transfers between C-Chain and P-Chain require an export step and an import step.')}
						</p>
					</div>
					<div>
						<p class="font-medium">{_('Can I add the bridge to my workflow automation?')}</p>
						<p class="text-base-content/70">
							{_('Yes — this component can be integrated into automated workflows for tasks like validator node top-ups.')}
						</p>
					</div>
				</div>
			</div>
		</div>
	</Modal>
</div>

<style lang="postcss">
	.bridge-app {
		@apply bg-base-100 p-6 rounded-2xl border border-base-200;
	}

	.preview-banner {
		@apply rounded-xl border border-dashed border-base-300 bg-base-200/70 p-4 flex flex-col gap-1 text-sm;
		strong {
			@apply text-xs uppercase tracking-wide text-primary;
		}
	}

	.bridge-header {
		@apply flex items-center justify-between gap-4 flex-wrap;

		.title {
			@apply text-2xl font-semibold;
		}

		.subtitle {
			@apply text-base-content/70;
		}
	}

	.metrics {
		@apply grid gap-4 sm:grid-cols-3;

		.metric {
			@apply rounded-xl bg-base-200 p-4 flex flex-col gap-2;
			strong {
				@apply text-xl;
			}
		}
	}

	.form-grid {
		@apply grid gap-4 md:grid-cols-2;
	}

	.helper-list {
		@apply flex flex-col gap-3 p-4 rounded-xl bg-base-200 text-sm;

		li {
			@apply flex items-start gap-3;
			span {
				@apply flex-1;
			}
		}
	}

	.actions {
		@apply flex flex-wrap gap-3;
	}

	.import-status {
		@apply p-4 rounded-xl bg-base-200 text-sm;
	}

	.status-row {
		@apply flex items-center gap-2;
	}

	.status-success {
		@apply text-success;
	}

	.status-warning {
		@apply text-warning;
	}
</style>
