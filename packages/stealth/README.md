# @ckb-ccc/stealth

**Private receiving for CKB apps built on CCC.** A recipient shares one reusable identifier. Every payment to it lands on a fresh one-time lock that only the recipient can find and spend, so payments can't be linked to the identifier or to each other on chain.

> **Status:** experimental, testnet only, unaudited. This package lives on the `feat/stealth` branch of a fork of [CCC](https://github.com/ckb-devrel/ccc). It is not an official CCC release.
>
> **Proof it works:** [recorded testnet funding, scan, spend and change](docs/testnet-lifecycle.md)

## Contents

1. [How it works](#how-it-works)
2. [What it hides and what it doesn't](#what-it-hides-and-what-it-doesnt)
3. [Requirements](#requirements)
4. [Quick start: build and test](#quick-start-build-and-test)
5. [Try a real stealth payment on testnet](#try-a-real-stealth-payment-on-testnet)
6. [Using the package in your app](#using-the-package-in-your-app)
7. [Optional pay-only address resolver](#optional-pay-only-address-resolver)
8. [API reference](#api-reference)
9. [Errors you may see](#errors-you-may-see)
10. [Limits, privacy and trust](#limits-privacy-and-trust)
11. [Further docs](#further-docs)

## How it works

The package uses the existing **Obscell** stealth lock on CKB testnet. It adds no new cryptography and no new on-chain script, and it does not change `@ckb-ccc/core`.

1. **The recipient makes two key pairs.** The **view key** finds payments; the **spend key** spends them. They publish one **identifier** containing both public keys and keep both secrets private.
2. **The sender derives a fresh lock.** From the identifier and a random key used only once, the sender computes a one-time lock that only the recipient can spend, and pays to it like any normal output.
3. **The recipient scans.** Using the view key, the recipient checks stealth-lock cells on chain and recognises the ones that belong to them. Everything needed is inside the lock itself, so a payment is found the same way whoever built the transaction.
4. **The recipient spends.** Using the spend key, the recipient derives each cell's one-time key, signs, and sends any change to another fresh one-time lock.

On chain, each stealth output looks like this:

| Lock field | Contents |
|---|---|
| Code hash | Obscell stealth lock (testnet, `type` hash type) |
| Args (53 bytes) | Sender's one-time public key (33 bytes) + hash of the recipient's one-time key (20 bytes) |
| Witness when spent | 65-byte signature by the one-time key |

A plain stealth cell needs **at least 94 CKB** of capacity, because its lock is larger than a standard one.

## What it hides and what it doesn't

**Hidden:** the link between payments and the recipient's reusable identifier, and between different payments to the same recipient.

**Still public:** amounts, the sender's inputs, timing, the one-time public key in each lock, and the transaction graph. Observers can still follow a payment into its later spend and change. This is not a mixer and not confidential transactions.

## Requirements

- **Node.js 22 or later**, and **pnpm**. The repo pins its pnpm version; `corepack enable` installs it for you.
- **Testnet CKB** to try a real payment. Get it from the [Nervos testnet faucet](https://faucet.nervos.org).
- **Throwaway keys only.** Never use keys that hold real funds.

## Quick start: build and test

From a fresh clone of the fork:

```sh
git clone https://github.com/willy264/ccc
cd ccc
git checkout feat/stealth
corepack enable
pnpm install --frozen-lockfile
pnpm --filter "@ckb-ccc/stealth..." run build
pnpm --filter @ckb-ccc/stealth run test:ci
```

The tests run offline. Two extra tests talk to live testnet and are skipped unless you switch them on (see [Further docs](#further-docs)).

## Try a real stealth payment on testnet

The repo includes a script that runs the whole cycle: derive an address, wait for funding, scan, spend to fresh change, and scan again. Run these from the repository root after the build step above.

**1. Create throwaway recipient keys.** Run this twice and keep both outputs:

```sh
node -e "console.log('0x'+require('crypto').randomBytes(32).toString('hex'))"
```

Create a file named `.env` in the repository root:

```
STEALTH_VIEW_SECRET=0x<first value>
STEALTH_SPEND_SECRET=0x<second value>
```

Git ignores `.env`, so these keys are never committed.

**2. Get a one-time stealth address:**

```sh
node --env-file=.env packages/stealth/scripts/testnet-lifecycle.mjs prepare
```

It prints a `ckt1…` address. Run it again and you get a different address for the same recipient. That is the stealth property at work.

**3. Fund it.** Send at least 200 testnet CKB to the printed address from any normal testnet wallet or the faucet. Note the funding transaction hash and the output index your payment landed in (usually `0`).

**4. Scan and spend:**

```sh
node --env-file=.env packages/stealth/scripts/testnet-lifecycle.mjs spend "0x<funding tx hash>:0"
```

The script waits for the funding to confirm, finds the payment by scanning, spends it to a fresh stealth lock owned by the same recipient, then scans again. It logs the funding outpoint, the spend hash, and `Detected change …` when it finds the change.

If it stops after broadcasting, finish with:

```sh
node --env-file=.env packages/stealth/scripts/testnet-lifecycle.mjs resume "0x<spend tx hash>:0"
```

**5. Look at the result** on the [testnet explorer](https://testnet.explorer.nervos.org). The funding output and the change output have completely different lock args, even though the same recipient owns both.

## Using the package in your app

### Install

Inside this workspace, add both packages to your app:

```sh
pnpm add "@ckb-ccc/core@workspace:*" "@ckb-ccc/stealth@workspace:*"
```

The package needs `@ckb-ccc/core` **1.23.0 or later** for its `AddressResolver` interface.

### Choose the network

Use a CCC **testnet** client whose indexer supports lock-prefix searches. The client's `ckt` prefix selects the Obscell deployment and both cell dependencies needed for spending. The Obscell repos list no mainnet deployment, and the package throws `NOT_DEPLOYED` on mainnet.

```ts
import { ccc } from "@ckb-ccc/core";

const owner = ccc.ClientPublicTestnet.open({
  urls: ["https://testnet.ckb.dev/"],
});
try {
  const client = owner.value;
  // Run the operations below with this client.
} finally {
  await owner.dispose();
}
```

### Step 1 (recipient): create keys and an identifier

The recipient creates two independent secp256k1 key pairs and keeps both secrets private. The identifier contains only the two public keys.

```ts
import { ccc } from "@ckb-ccc/core";
import { encodeStealthMetaAddress } from "@ckb-ccc/stealth";

function newSecret() {
  return ccc.hexFrom(crypto.getRandomValues(new Uint8Array(32)));
}

function createRecipient(client: ccc.Client) {
  const viewKey = newSecret();
  const spendKey = newSecret();
  const publicKeyOf = (secret: string) =>
    new ccc.SignerCkbPrivateKey(client, secret).publicKey;

  const viewPublicKey = publicKeyOf(viewKey);
  const spendPublicKey = publicKeyOf(spendKey);
  const identifier = encodeStealthMetaAddress({ viewPublicKey, spendPublicKey });

  // Share `identifier`. Store viewKey and spendKey securely.
  return { identifier, viewKey, spendKey, spendPublicKey };
}
```

The stable API uses the raw Obscell identifier: 132 hex digits (with an optional `0x`), the view public key followed by the spend public key. It carries no network marker, so always use a testnet client with it. A proposed bech32m format with a checksum and network prefix is available through the experimental resolver only. See [identifier formats](docs/identifier-spec.md).

### Step 2 (sender): pay the identifier

The sender uses any funded, connected CCC testnet signer. Each plain stealth output needs at least 94 CKB.

```ts
import { ccc } from "@ckb-ccc/core";
import { addStealthOutput } from "@ckb-ccc/stealth";

async function sendPayment(signer: ccc.Signer, recipientIdentifier: string) {
  const tx = ccc.Transaction.from({});
  addStealthOutput(
    tx,
    signer.client,
    recipientIdentifier,
    ccc.fixedPointFrom(200),
  );
  await tx.completeInputsByCapacity(signer);
  await tx.completeFeeBy(signer);
  const txHash = await signer.sendTransaction(tx);
  await signer.client.waitTransaction(txHash);
  return { txHash, index: 0n }; // The first output is the recipient's 200 CKB.
}
```

Every call derives a new one-time lock, so paying the same identifier twice produces two unlinked outputs. If you need the lock without building a transaction, use `deriveStealthPayment(client, identifier)`.

### Step 3 (recipient): scan for payments

The recipient scans with the **private view key** and the **public spend key**. The spend secret is not needed to scan. A newly committed payment can take a short time to appear in the indexer. See [scanner behaviour](docs/scanning.md).

```ts
import { ccc } from "@ckb-ccc/core";
import { scanStealthCells } from "@ckb-ccc/stealth";

async function findPayment(
  client: ccc.Client,
  viewKey: string,
  spendPublicKey: string,
  outPoint: ccc.OutPointLike,
) {
  const matches = await scanStealthCells(client, { viewKey, spendPublicKey });
  return matches.find(({ cell }) => cell.outPoint.eq(outPoint))?.cell;
}
```

`scanStealthCells` returns every live stealth cell that belongs to the recipient. To get a balance, sum the capacities of the returned cells.

### Step 4 (recipient): spend

`signStealthSpend` builds, signs and locally verifies a spend. CCC's normal signers can't do this, because the Obscell lock checks a signature over the **raw transaction hash** rather than CCC's usual signing digest.

```ts
import { ccc } from "@ckb-ccc/core";
import { signStealthSpend } from "@ckb-ccc/stealth";

async function sweepPayment(
  client: ccc.Client,
  cell: ccc.Cell,
  viewKey: string,
  spendKey: string,
) {
  const { tx } = signStealthSpend(client, {
    inputs: [cell],
    viewKey,
    spendKey,
    feeRate: 1000n, // shannons per 1,000 bytes
  });
  const txHash = await client.sendTransaction(tx);
  await client.waitTransaction(txHash);
  return { txHash, index: 0n }; // Scan this outpoint to find the fresh change.
}
```

What it does for you:

- Adds both required cell dependencies (the stealth lock and `ckb-auth`).
- Signs each stealth input with its own one-time key, in its own witness, and checks every signature before returning.
- Sends the remaining capacity, minus the fee, to a **fresh** stealth lock owned by the same recipient.

**Paying someone else from stealth funds:** pass `payment: { identifier, capacity }` (capacity in shannons). The payment goes to a fresh lock for that identifier and your change goes to a fresh lock for you.

**Stealth inputs only.** The payment and the fee are funded only from stealth cells. Mixing in normal-wallet cells would publicly link them to your stealth cells, so the helper refuses with `WRONG_LOCK`.

**Small leftovers.** If what's left can't fund a 94 CKB change cell, the leftover would go to the fee. `extraFee` reports how much above the normal fee that is. By default `maxExtraFee` equals the estimated fee for the transaction without change, so the allowance scales with size and fee rate. A larger excess throws `EXCESSIVE_FEE` before anything is signed. Either adjust the payment to leave spendable change, or pass an explicit `maxExtraFee` in shannons to accept the loss. Set it to `0n` to allow only the estimated fee.

## Optional pay-only address resolver

CCC's `AddressResolver` hook ([ckb-devrel/ccc#575](https://github.com/ckb-devrel/ccc/pull/575)) lets an app accept other identifier formats wherever it calls `Address.fromString`. The experimental resolver adds the proposed bech32m stealth identifiers (`ckts1…` on testnet), so an existing transfer screen can pay a stealth identifier without other code changes.

```ts
import { ccc } from "@ckb-ccc/core";
import {
  createStealthAddressResolver,
  encodeExperimentalStealthIdentifier,
} from "@ckb-ccc/stealth/experimental";

async function paymentLock(
  rawMetaAddress: string,
  fallback?: ccc.AddressResolver,
) {
  const identifier = encodeExperimentalStealthIdentifier(
    rawMetaAddress,
    "testnet",
  );
  const owner = ccc.ClientPublicTestnet.open({
    urls: ["https://testnet.ckb.dev/"],
    addressResolver: createStealthAddressResolver({ fallback }),
  });
  try {
    return (await ccc.Address.fromString(identifier, owner.value)).script;
  } finally {
    await owner.dispose();
  }
}
```

> **Pay-only.** Each successful stealth resolution creates a **new** lock, even for the same identifier. Use the result for one payment. **Never use resolver results for balance queries or user identity.** To get a balance, sum the cells returned by `scanStealthCells`.

Ordinary CKB addresses are parsed by CCC as before and never reach the resolver. Other names go to the optional `fallback` (for example a name resolver) when its `shouldResolve` accepts them. Invalid identifiers in the stealth namespace fail validation.

Apps keep their own accounts and identity model. Treat a stealth identifier as a payout preference, never as a login.

## API reference

**Main entry point: `@ckb-ccc/stealth`**

| Function | Used by | What it does |
|---|---|---|
| `encodeStealthMetaAddress({ viewPublicKey, spendPublicKey })` | Recipient | Build the raw identifier from two compressed public keys |
| `decodeStealthMetaAddress(identifier)` | Anyone | Validate a raw identifier and return its two public keys |
| `deriveStealthPayment(client, identifier)` | Sender | Derive a fresh one-time lock (`{ lock, ephemeralPublicKey }`) |
| `addStealthOutput(tx, client, identifier, capacity)` | Sender | Derive a lock and add it as an output, enforcing the 94 CKB minimum |
| `scanStealthCells(client, { viewKey, spendPublicKey })` | Recipient | Return the recipient's live stealth cells (`{ cell, ephemeralPublicKey, oneTimePublicKey }[]`) |
| `signStealthSpend(client, options)` | Recipient | Build, sign and verify a spend; returns `{ tx, fee, changeCapacity, extraFee }` |
| `StealthError` | Anyone | Error class; check its `code` |

`signStealthSpend` options: `inputs`, `viewKey`, `spendKey`, `feeRate` (shannons per 1,000 bytes), optional `payment: { identifier, capacity }`, optional `maxExtraFee` (shannons).

**Experimental entry point: `@ckb-ccc/stealth/experimental`**

| Function | What it does |
|---|---|
| `encodeExperimentalStealthIdentifier(metaAddress, network)` | Encode a bech32m identifier (`"testnet"` → `ckts1…`, `"mainnet"` → `ckbs1…`) |
| `decodeExperimentalStealthIdentifier(identifier, network)` | Validate and decode one |
| `createStealthAddressResolver({ fallback })` | Pay-only CCC `AddressResolver` |

## Errors you may see

All package errors are `StealthError` with a `code`:

| Code | Meaning | What to do |
|---|---|---|
| `NOT_DEPLOYED` | You used a mainnet client | Use a testnet client |
| `INSUFFICIENT_CAPACITY` | An output or change would be under 94 CKB, or inputs can't cover the spend | Send more, or spend more inputs |
| `EXCESSIVE_FEE` | A small leftover would add more than the allowed extra fee | Adjust the payment, or pass a higher `maxExtraFee` |
| `WRONG_LOCK` | An input isn't a stealth cell for this network | Spend stealth cells only |
| `UNSUPPORTED_INPUT` | An input has a type script or data | Only plain CKB stealth cells are supported |
| `MISSING_INPUTS` | No inputs were passed | Pass at least one scanned cell |
| `INVALID_FEE_RATE` / `INVALID_FEE_LIMIT` | Fee rate or `maxExtraFee` isn't a valid bigint | Use positive / non-negative bigints |
| `INVALID_IDENTIFIER_CHECKSUM` | Typo in a bech32m identifier | Check the identifier |
| `NETWORK_MISMATCH` / `INVALID_IDENTIFIER_NETWORK` | Identifier is for the other network | Use the matching network |
| `UNSUPPORTED_IDENTIFIER_VERSION` | Unknown or reserved version byte | Use a version `0x01` identifier |

## Limits, privacy and trust

- **Testnet only.** The Obscell repos list no mainnet deployment, and the package refuses mainnet.
- **Plain CKB only.** No tokens (UDT) yet; inputs must be plain stealth cells.
- **Unaudited.** That applies to this package and to the Obscell contracts it relies on.
- **Upgradeable scripts.** The deployed `stealth-lock` and `ckb-auth` are Type ID scripts that a single deployer key can upgrade. Whoever controls that key can change the code that verifies spends.
- **Scanning cost.** The lock has no view tag, so each scan checks every stealth cell on chain (one local ECDH operation each). Fine at today's volume; the cost grows with use.
- **The view key reveals incoming payments.** Anyone with the view secret and the public spend key can recognise the recipient's outputs. Only the spend key can move them.
- **Linkability that remains:** amounts, sender inputs, timing, the one-time public key in each lock, and the transaction graph are public, so a payment can be followed into its later spend and change.

## Further docs

- [Testnet lifecycle record](docs/testnet-lifecycle.md): the recorded funding, spend and change transactions
- [Identifier formats](docs/identifier-spec.md): the raw format and the proposed bech32m format
- [Scanning](docs/scanning.md): how scanning works, and how to run the live scan test (`STEALTH_LIVE_SCAN=1` plus the keys and outpoint it reads)
- [Draft CCC issue](docs/ccc-issue-draft.md): the proposal for CCC maintainers
