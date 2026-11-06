import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertBalanced, saleLines } from './index.ts';

test('balanced passes', () => { assertBalanced([{ account: '1101', debit: 5n, credit: 0n }, { account: '4101', debit: 0n, credit: 5n }]); });
test('unbalanced throws', () => {
  assert.throws(() => assertBalanced([{ account: '1101', debit: 5n, credit: 0n }, { account: '4101', debit: 0n, credit: 4n }]), /unbalanced/);
});
test('line with both sides throws', () => { assert.throws(() => assertBalanced([{ account: '1101', debit: 5n, credit: 5n }]), /one side/); });
test('negative throws', () => {
  assert.throws(() => assertBalanced([{ account: '1101', debit: -5n, credit: 0n }, { account: '4101', debit: 0n, credit: -5n }]), /negative/);
});
test('sale produces revenue + COGS pairs, skips zero cogs', () => {
  assert.deepEqual(saleLines(2000n, 1200n).map(l => l.account), ['1101', '4101', '5101', '1104']);
  assert.deepEqual(saleLines(2000n, 0n).map(l => l.account), ['1101', '4101']);
  assert.deepEqual(saleLines(0n, 0n), []);
});
