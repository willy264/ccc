import { ccc } from "@ckb-ccc/core";
import {
  encodeStealthMetaAddress,
  stealthScriptInfoForPrefix,
  type FixturePayment,
} from "@ckb-ccc/stealth";

// Public, deterministic fixture keys. Never send funds to these addresses.
const viewPublicKey =
  "0x0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
const spendPublicKey =
  "0x02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5";
export const demoIdentity = {
  viewKey: `0x${"0".repeat(63)}1`,
  spendKey: `0x${"0".repeat(63)}2`,
  viewPublicKey,
  spendPublicKey,
  metaAddress: encodeStealthMetaAddress({ viewPublicKey, spendPublicKey }),
} as const;
export const demoNetwork = { addressPrefix: "ckt" };
export const unrelatedViewKey = `0x${"0".repeat(63)}4` as const;
export const normalLock = ccc.Script.from({
  codeHash:
    "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8",
  hashType: "type",
  args: ccc.hashCkb(demoIdentity.spendPublicKey).slice(0, 42),
});
export const normalAddress = ccc.Address.from({
  script: normalLock,
  prefix: demoNetwork.addressPrefix,
}).toString();

// Frozen public Obscell vector for view scalar 1, spend scalar 2, and ephemeral scalar 3.
const fixtureLock = ccc.Script.from({
  ...stealthScriptInfoForPrefix(demoNetwork.addressPrefix).stealthLock,
  args: "0x02f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9247033d9ac6d3dc6f4b7b828589f2ff3c3632928",
});
export const incomingFixtures: readonly FixturePayment[] = [
  {
    id: "fixture-incoming-01",
    source: "SIMULATED",
    lock: fixtureLock,
    capacity: ccc.fixedPointFrom(200),
    outputData: "0x",
  },
  {
    id: "fixture-unrelated-02",
    source: "SIMULATED",
    lock: ccc.Script.from({
      ...fixtureLock,
      args: `${fixtureLock.args.slice(0, -2)}00`,
    }),
    capacity: ccc.fixedPointFrom(200),
    outputData: "0x",
  },
];
