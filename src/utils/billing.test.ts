import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyInvoicePayment,
  calcBillSummary,
  calcItemRow,
  inWords,
  istatus,
  money,
  nid,
} from './billing.ts';
import type { Invoice } from '../types/billing.ts';

describe('Billing math and invoice status', () => {
  it('calculates Sq.ft items and Fixed items accurately', () => {
    const sq = calcItemRow({ unit: 'Sq.ft', width: 10, height: 4, qty: 2, rate: 15 });
    assert.equal(sq.area, 80);
    assert.equal(sq.amount, 1200);

    const fixed = calcItemRow({ unit: 'Fixed', width: 10, height: 4, qty: 2, rate: 250 });
    assert.equal(fixed.area, 0);
    assert.equal(fixed.amount, 500);
  });

  it('computes bill summary totals, advance paid clamping, and remaining balance', () => {
    const summary = calcBillSummary(
      [
        { area: 80, amount: 1200 },
        { area: 0, amount: 300 },
      ],
      100,
      50,
      500,
    );
    assert.equal(summary.sub, 1500);
    assert.equal(summary.area, 80);
    assert.equal(summary.tot, 1450);
    assert.equal(summary.paid, 500);
    assert.equal(summary.bal, 950);

    const overpaid = calcBillSummary([{ area: 10, amount: 500 }], 0, 0, 999);
    assert.equal(overpaid.paid, 500);
    assert.equal(overpaid.bal, 0);
  });

  it('marks invoice status Paid vs Pending based on balance', () => {
    assert.equal(istatus({ balance: 0 }), 'Paid');
    assert.equal(istatus({ balance: 5000 }), 'Pending');
  });

  it('updates balance cleanly when applying partial or full payment', () => {
    const inv: Invoice = {
      id: 'S.No-00151',
      no: 151,
      date: '2026-11-28',
      ts: '2026-11-28T10:00:00.000Z',
      customer: 'Sri Amman Stores',
      phone: '9788123456',
      items: [],
      subtotal: 12500,
      discount: 0,
      charges: 0,
      total: 12500,
      paid: 7500,
      balance: 5000,
      method: 'UPI / GPay',
    };

    const partial = applyInvoicePayment(inv, 2000, 0);
    assert.equal(partial.appliedAmount, 2000);
    assert.equal(partial.newPaid, 9500);
    assert.equal(partial.newBalance, 3000);

    const full = applyInvoicePayment({ ...inv, paid: partial.newPaid, balance: partial.newBalance }, 3000, 0);
    assert.equal(full.newPaid, 12500);
    assert.equal(full.newBalance, 0);
  });

  it('formats rupees and amount in Indian words', () => {
    assert.equal(money(12500), '₹12,500');
    assert.equal(inWords(5000), 'Five Thousand');
    assert.equal(inWords(12500), 'Twelve Thousand Five Hundred');
    assert.equal(nid([{ id: 'PAY-0009' }, { id: 'PAY-0002' }], 'PAY'), 'PAY-0010');
  });
});
