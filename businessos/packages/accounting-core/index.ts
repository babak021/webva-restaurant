export type Line = { account: string; debit: bigint; credit: bigint };

export function assertBalanced(lines: Line[]): void {
  let d = 0n, c = 0n;
  for (const l of lines) {
    if (l.debit < 0n || l.credit < 0n) throw new Error(`negative amount on ${l.account}`);
    if ((l.debit === 0n) === (l.credit === 0n)) throw new Error(`line ${l.account} must have exactly one side`);
    d += l.debit; c += l.credit;
  }
  if (d !== c) throw new Error(`unbalanced: debit ${d} != credit ${c}`);
}

// Accounts seeded in 002 migration: 1101 cash, 1104 inventory, 4101 sales revenue, 5101 COGS.
export function saleLines(total: bigint, cogs: bigint): Line[] {
  const lines: Line[] = [
    { account: '1101', debit: total, credit: 0n }, { account: '4101', debit: 0n, credit: total },
    { account: '5101', debit: cogs, credit: 0n }, { account: '1104', debit: 0n, credit: cogs },
  ].filter(l => l.debit !== 0n || l.credit !== 0n);
  assertBalanced(lines);
  return lines;
}
