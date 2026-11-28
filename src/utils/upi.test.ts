import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUpiPaymentUri,
  DEFAULT_UPI_CONFIG,
  formatUpiAmount,
  generateUpiQrDataUrl,
  generateUpiQrSvg,
  hasBalanceDue,
} from './upi.ts';

describe('Balance Due UPI QR generation', () => {
  it('detects balance due strictly when balance > 0', () => {
    assert.equal(hasBalanceDue(5000), true);
    assert.equal(hasBalanceDue(0.5), true);
    assert.equal(hasBalanceDue(0), false);
    assert.equal(hasBalanceDue(-10), false);
    assert.equal(hasBalanceDue(null), false);
    assert.equal(hasBalanceDue(undefined), false);
  });

  it('returns null UPI URI for Paid bills (balance <= 0)', () => {
    const paidUri = buildUpiPaymentUri({
      id: 'S.No-00152',
      customer: 'Karur Motors',
      balance: 0,
    });
    assert.equal(paidUri, null);

    const negativeUri = buildUpiPaymentUri({
      id: 'S.No-00150',
      customer: 'KLT Traders',
      balance: -1,
    });
    assert.equal(negativeUri, null);
  });

  it('generates exact UPI payment URI matching the Sakthi digital QR VPA and bill balance', () => {
    const uri = buildUpiPaymentUri({
      id: 'S.No-00151',
      customer: 'Sri Amman Stores',
      balance: 5000,
    });
    assert.ok(uri, 'Expected UPI URI for balance due invoice');
    assert.ok(uri.startsWith('upi://pay?'));

    const parsed = new URL(uri);
    assert.equal(parsed.searchParams.get('pa'), DEFAULT_UPI_CONFIG.pa);
    assert.equal(parsed.searchParams.get('pn'), DEFAULT_UPI_CONFIG.pn);
    assert.equal(parsed.searchParams.get('mc'), DEFAULT_UPI_CONFIG.mc);
    assert.equal(parsed.searchParams.get('mode'), DEFAULT_UPI_CONFIG.mode);
    assert.equal(parsed.searchParams.get('purpose'), DEFAULT_UPI_CONFIG.purpose);
    assert.equal(parsed.searchParams.get('am'), '5000.00');
    assert.equal(parsed.searchParams.get('cu'), 'INR');
    assert.equal(parsed.searchParams.get('tn'), 'Balance Due S.No-00151');
  });

  it('dynamically updates amount when partial payment reduces balance due', () => {
    const afterPartial = buildUpiPaymentUri({
      id: 'S.No-00151',
      customer: 'Sri Amman Stores',
      balance: 1850.5,
    });
    assert.ok(afterPartial);
    const parsed = new URL(afterPartial);
    assert.equal(parsed.searchParams.get('am'), formatUpiAmount(1850.5));
    assert.equal(parsed.searchParams.get('am'), '1850.50');
  });

  it('respects custom UPI settings when configured', () => {
    const customUri = buildUpiPaymentUri(
      { id: 'S.No-00149', customer: 'Bharathi Agency', balance: 4000 },
      { upiId: 'sakthi@okaxis', upiName: 'Sakthi Flex' },
    );
    assert.ok(customUri);
    const parsed = new URL(customUri);
    assert.equal(parsed.searchParams.get('pa'), 'sakthi@okaxis');
    assert.equal(parsed.searchParams.get('pn'), 'Sakthi Flex');
    assert.equal(parsed.searchParams.get('am'), '4000.00');
  });

  it('produces valid scannable QR SVG and PNG data URL from the UPI URI', async () => {
    const uri = buildUpiPaymentUri({
      id: 'S.No-00151',
      customer: 'Sri Amman Stores',
      balance: 5000,
    });
    assert.ok(uri);

    const dataUrl = await generateUpiQrDataUrl(uri, 200);
    assert.ok(dataUrl.startsWith('data:image/png;base64,'));

    const svg = await generateUpiQrSvg(uri);
    assert.ok(svg.includes('<svg'));
    assert.ok(svg.includes('<path'));
  });
});
