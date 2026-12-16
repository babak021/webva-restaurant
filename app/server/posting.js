// Auto-postings from operations. All no-ops when the accounting module is effectively off, so sales never depend on accounting.
const { post } = require('./ledger');
const { isEffective } = require('./modules');
const on = (db) => isEffective(db, 'accounting');

function sale(db, invoiceId, payments, cogs, userId, discount = 0, vat = 0) {
  if (!on(db)) return;
  const sum = (m) => payments.filter((p) => p.method === m).reduce((s, p) => s + p.amount, 0);
  const cash = sum('cash'), card = sum('card') + sum('online'), total = cash + card + discount; // card POS and online gateway both settle into the bank account
  const lines = [];
  if (cash) lines.push({ account: '1101', debit: cash });
  if (card) lines.push({ account: '1102', debit: card });
  if (discount) lines.push({ account: '4102', debit: discount });
  lines.push({ account: '4101', credit: total - vat });
  if (vat > 0) lines.push({ account: '2103', credit: vat }); // inclusive VAT: revenue split, voucher stays balanced
  post(db, { description: `فروش فاکتور ${invoiceId}`, lines, source: 'sale', ref: `invoice:${invoiceId}`, key: `sale:${invoiceId}`, userId, force: true });
  if (cogs > 0) post(db, { description: `بهای تمام‌شده فاکتور ${invoiceId}`, source: 'cogs', ref: `invoice:${invoiceId}`, key: `cogs:${invoiceId}`, userId, force: true,
    lines: [{ account: '5101', debit: cogs }, { account: '1104', credit: cogs }] });
}
function purchase(db, purchaseId, supplierId, payment, total, userId) {
  if (!on(db) || total <= 0) return;
  post(db, { description: `خرید ${purchaseId}`, source: 'purchase', ref: `purchase:${purchaseId}`, key: `purchase:${purchaseId}`, userId, force: true,
    lines: [{ account: '1104', debit: total }, payment === 'cash' ? { account: '1101', credit: total } : { account: '2101', credit: total, detail: `supplier:${supplierId}` }] });
}
function waste(db, itemId, value, reason, userId) {
  if (!on(db) || value <= 0) return;
  post(db, { description: `ضایعات: ${reason}`, source: 'waste', ref: `item:${itemId}`, userId, force: true,
    lines: [{ account: '6102', debit: value }, { account: '1104', credit: value }] });
}
function stocktake(db, stocktakeId, shortage, surplus, userId) {
  if (!on(db)) return;
  const lines = [];
  if (shortage > 0) lines.push({ account: '6103', debit: shortage }, { account: '1104', credit: shortage });
  if (surplus > 0) lines.push({ account: '1104', debit: surplus }, { account: '4103', credit: surplus });
  if (lines.length) post(db, { description: `انبارگردانی ${stocktakeId}`, source: 'stocktake', ref: `stocktake:${stocktakeId}`, key: `stocktake:${stocktakeId}`, userId, force: true, lines });
}
function opening(db, itemId, value, userId) {
  if (!on(db) || value <= 0) return;
  post(db, { description: `موجودی اولیه کالا ${itemId}`, source: 'opening', ref: `item:${itemId}`, key: `opening:${itemId}`, userId, force: true,
    lines: [{ account: '1104', debit: value }, { account: '3101', credit: value }] });
}
function membership(db, cardId, customerId, method, price, userId) {
  if (!on(db)) return;
  post(db, { description: `فروش کارت عضویت ${cardId} به مشتری ${customerId}`, source: 'membership', userId, force: true,
    lines: [{ account: method === 'cash' ? '1101' : '1102', debit: price }, { account: '4104', credit: price }] });
}
module.exports = { opening, membership, sale, purchase, waste, stocktake };
