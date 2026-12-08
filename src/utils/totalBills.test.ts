import assert from 'node:assert/strict';
import test from 'node:test';
import type { Customer, Invoice } from '../types/billing.ts';
import {
  computeTotalBillsSummary,
  getTotalItemCount,
  normalizePaymentMethod,
  queryTotalBills,
} from './totalBills.ts';

const NOW = new Date(2026, 11, 7, 14, 0, 0); // Monday, 2026-12-07

const SAMPLE_CUSTOMERS: Customer[] = [
  { name: 'Karur Motors', phone: '9843012345', address: 'Kulithalai Main Road' },
  { name: 'Sri Amman Stores', phone: '9788123456', address: 'Bus Stand' },
];

const SAMPLE_INVOICES: Invoice[] = [
  {
    id: 'S.No-00101',
    no: 101,
    date: '2026-12-07',
    ts: '2026-12-07T09:00:00.000Z',
    customer: 'Karur Motors',
    phone: '',
    items: [
      { name: 'Star Flex Banner', width: 10, height: 4, qty: 2, area: 80, rate: 20, amount: 1600, unit: 'Sq.ft' },
      { name: 'Designing Charges', width: 0, height: 0, qty: 1, area: 0, rate: 400, amount: 400, unit: 'Fixed' },
    ],
    subtotal: 2000,
    discount: 200,
    charges: 0,
    total: 1800,
    paid: 1800,
    balance: 0,
    method: 'UPI / GPay',
    status: 'Completed',
  },
  {
    id: 'S.No-00102',
    no: 102,
    date: '2026-12-06',
    ts: '2026-12-06T12:00:00.000Z',
    customer: 'Sri Amman Stores',
    phone: '9788123456',
    items: [
      { name: 'Visiting Cards (100 Pcs)', width: 0, height: 0, qty: 3, area: 0, rate: 250, amount: 750, unit: 'Piece' },
    ],
    subtotal: 750,
    discount: 0,
    charges: 0,
    total: 750,
    paid: 500,
    balance: 250,
    method: 'Cash',
    status: 'Completed',
  },
  {
    id: 'S.No-00103',
    no: 103,
    date: '2026-12-02',
    ts: '2026-12-02T10:00:00.000Z',
    customer: 'Annai Textiles',
    phone: '9786541230',
    items: [
      { name: 'Backlit Flex', width: 8, height: 4, qty: 1, area: 32, rate: 35, amount: 1120, unit: 'Sq.ft' },
    ],
    subtotal: 1120,
    discount: 120,
    charges: 0,
    total: 1000,
    paid: 0,
    balance: 1000,
    method: 'Card',
    status: 'Cancelled',
    cancelledAt: '2026-12-03T11:00:00.000Z',
    cancelledBy: 'Admin',
  },
  {
    id: 'S.No-00099',
    no: 99,
    date: '2026-11-20',
    ts: '2026-11-20T15:00:00.000Z',
    customer: 'Priya Bakery',
    phone: '9751663322',
    items: [
      { name: 'Sunboard Printing', width: 4, height: 3, qty: 2, area: 24, rate: 45, amount: 1080, unit: 'Sq.ft' },
    ],
    subtotal: 1080,
    discount: 0,
    charges: 0,
    total: 1080,
    paid: 1080,
    balance: 0,
    method: 'Bank Transfer',
  },
];

test('normalizePaymentMethod maps shop methods to Cash, UPI, Card, Other', () => {
  assert.equal(normalizePaymentMethod('Cash'), 'Cash');
  assert.equal(normalizePaymentMethod('UPI / GPay'), 'UPI');
  assert.equal(normalizePaymentMethod('Card'), 'Card');
  assert.equal(normalizePaymentMethod('Bank Transfer'), 'Other');
  assert.equal(normalizePaymentMethod('Multiple'), 'Other');
});

test('computeTotalBillsSummary excludes cancelled bills from counts and sales total', () => {
  const s = computeTotalBillsSummary(SAMPLE_INVOICES, NOW);
  assert.equal(s.totalCompleted, 3);
  assert.equal(s.todayBills, 1);
  assert.equal(s.thisMonthBills, 2);
  assert.equal(s.totalSalesAmount, 1800 + 750 + 1080);
});

test('queryTotalBills searches by bill number, customer, enriched mobile, product name, and date', () => {
  assert.equal(queryTotalBills(SAMPLE_INVOICES, { q: '00102', now: NOW }, SAMPLE_CUSTOMERS).total, 1);
  assert.equal(queryTotalBills(SAMPLE_INVOICES, { q: 'amman', now: NOW }, SAMPLE_CUSTOMERS).total, 1);
  assert.equal(
    queryTotalBills(SAMPLE_INVOICES, { q: '9843012345', now: NOW }, SAMPLE_CUSTOMERS).bills[0]?.id,
    'S.No-00101',
  );
  assert.equal(
    queryTotalBills(SAMPLE_INVOICES, { q: 'sunboard', now: NOW }, SAMPLE_CUSTOMERS).bills[0]?.id,
    'S.No-00099',
  );
  assert.equal(
    queryTotalBills(SAMPLE_INVOICES, { q: '2026-12-06', now: NOW }, SAMPLE_CUSTOMERS).bills[0]?.id,
    'S.No-00102',
  );
});

test('queryTotalBills supports combining date presets, payment method, status, and pagination', () => {
  assert.equal(queryTotalBills(SAMPLE_INVOICES, { datePreset: 'today', now: NOW }).total, 1);
  assert.equal(queryTotalBills(SAMPLE_INVOICES, { datePreset: 'yesterday', now: NOW }).total, 1);
  assert.equal(queryTotalBills(SAMPLE_INVOICES, { datePreset: 'month', now: NOW }).total, 3);
  assert.equal(
    queryTotalBills(SAMPLE_INVOICES, { datePreset: 'month', status: 'Completed', now: NOW }).total,
    2,
  );
  assert.equal(
    queryTotalBills(SAMPLE_INVOICES, { status: 'Cancelled', paymentMethod: 'Card', now: NOW }).total,
    1,
  );
  assert.equal(
    queryTotalBills(SAMPLE_INVOICES, {
      datePreset: 'custom',
      dateFrom: '2026-11-01',
      dateTo: '2026-11-30',
      paymentMethod: 'Other',
      now: NOW,
    }).total,
    1,
  );

  const items = getTotalItemCount(SAMPLE_INVOICES[0]);
  assert.equal(items.lines, 2);
  assert.equal(items.totalQty, 3);
});
