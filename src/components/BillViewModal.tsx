import React from 'react';
import type { AppSettings, Invoice, JobOrder, Payment, StaffMember } from '../types/billing.ts';
import { fmtD, money } from '../utils/billing.ts';
import { hasBalanceDue } from '../utils/upi.ts';
import { Icon } from './Icon.tsx';
import { UpiQrCard } from './UpiQrCard.tsx';

interface BillViewModalProps {
  invoice: Invoice;
  settings: AppSettings;
  payments: Payment[];
  jobs: JobOrder[];
  staff: StaffMember[];
  onClose: () => void;
  onPrint: (id: string) => void;
  onWhatsApp: (id: string) => void;
  onPayClick: (invoiceId: string, upiUri: string) => void;
  onOpenReceivePayment: (id: string) => void;
}

export const BillViewModal: React.FC<BillViewModalProps> = ({
  invoice,
  settings,
  payments,
  jobs,
  staff,
  onClose,
  onPrint,
  onWhatsApp,
  onPayClick,
  onOpenReceivePayment,
}) => {
  const ps = payments.filter((p) => p.invoice === invoice.id);
  let ai = ps.findIndex((p) => p.adv);
  if (ai < 0 && invoice.advance == null && ps.length > 0) ai = 0;
  const adv = ai >= 0 ? ps[ai] : null;
  const later = ps.filter((_, k) => k !== ai);
  const job = jobs.find((j) => j.invoice === invoice.id);
  const isCancelled = invoice.status === 'Cancelled';
  const isDue = !isCancelled && hasBalanceDue(invoice.balance);
  const paymentStatusLabel = isCancelled
    ? 'Cancelled'
    : hasBalanceDue(invoice.balance)
      ? invoice.paid > 0
        ? 'Partial / Due'
        : 'Pending'
      : 'Paid';

  const byLabel = (n?: string) => {
    if (!n) return '-';
    if (n === '@admin') return `${settings.owner} (Admin)`;
    const r =
      n === settings.owner ? 'Admin' : staff.some((s) => s.name === n) ? 'Staff' : '';
    return r ? `${n} (${r})` : n;
  };

  return (
    <div
      className="mb"
      data-testid="bill-view-modal"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="md">
        <div className="mh">
          <span className="flex items-center gap-2 flex-wrap">
            <span>Bill View – {invoice.id}</span>
            <span className={`bd ${isCancelled ? 'r' : 'g'}`}>
              {isCancelled ? 'Cancelled' : 'Completed'}
            </span>
          </span>
          <button type="button" onClick={onClose} aria-label="Close Bill View">
            <Icon name="x" inline />
          </button>
        </div>

        {isCancelled && (
          <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            <b>Bill Cancelled</b>
            {invoice.cancelledBy ? ` by ${byLabel(invoice.cancelledBy)}` : ''}
            {invoice.cancelledAt ? ` on ${fmtD(invoice.cancelledAt.slice(0, 10))}` : ''}
            {invoice.cancelReason ? ` · Reason: ${invoice.cancelReason}` : ''}
          </div>
        )}

        <div className="grid grid-cols-1 gap-x-4 gap-y-1.5 text-sm mb-3 sm:grid-cols-2">
          <div>
            <b>Customer:</b> {invoice.customer}
          </div>
          <div>
            <b>Date:</b> {fmtD(invoice.date)}
          </div>
          <div>
            <b>Mobile:</b> {invoice.phone || '-'}
          </div>
          <div>
            <b>Delivery:</b> {invoice.delivery ? fmtD(invoice.delivery) : '-'}
          </div>
          {invoice.address && (
            <div className="sm:col-span-2">
              <b>Address:</b> {invoice.address}
            </div>
          )}
          <div>
            <b>Payment Method:</b> {invoice.method || '-'}
          </div>
          <div>
            <b>Payment Status:</b>{' '}
            <span className={`bd ${isCancelled ? 'r' : isDue ? 'o' : 'g'}`}>
              {paymentStatusLabel}
            </span>
          </div>
          {job && (
            <div>
              <b>Order No:</b> {job.id}
            </div>
          )}
        </div>

        <div className="tw">
          <table>
            <thead>
              <tr>
                <th>Item</th>
                <th>Size (ft)</th>
                <th>Qty</th>
                <th>Rate</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              {invoice.items.map((x, idx) => (
                <tr key={idx}>
                  <td>{x.name}</td>
                  <td>{x.width && x.height ? `${x.width} × ${x.height}` : '—'}</td>
                  <td>{x.qty}</td>
                  <td>{money(x.rate)}</td>
                  <td>{money(x.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          {/* Dynamic Balance Due QR ONLY when active bill has balance > 0 */}
          {isDue && (
            <div className="flex justify-center sm:justify-start">
              <UpiQrCard
                invoice={invoice}
                settings={settings}
                onPayClick={onPayClick}
              />
            </div>
          )}

          <div className="flex-1">
            <div className="tot">
              <span>Subtotal</span>
              <b>{money(invoice.subtotal)}</b>
            </div>
            <div className="tot">
              <span>Discount</span>
              <b>- {money(invoice.discount)}</b>
            </div>
            <div className="tot">
              <span>Additional Charges</span>
              <b>{money(invoice.charges)}</b>
            </div>
            <div className="tot g">
              <span>Grand Total</span>
              <b>{money(invoice.total)}</b>
            </div>
          </div>
        </div>

        <div className="ct" style={{ margin: '14px 0 6px' }}>
          Payment Details
        </div>
        <div className="tw">
          <table>
            <thead>
              <tr>
                <th>Type</th>
                <th>Date</th>
                <th>Amount</th>
                <th>Method</th>
                <th>Received by</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Advance Payment</td>
                <td>{adv ? fmtD(adv.date) : '-'}</td>
                <td>
                  <b>{adv ? money(adv.amount) : '₹0'}</b>
                </td>
                <td>{adv?.method || '-'}</td>
                <td>{adv ? byLabel(adv.by) : '-'}</td>
              </tr>
              {later.map((p, k) => (
                <tr key={p.id}>
                  <td>Balance Due Received {k + 1}</td>
                  <td>{fmtD(p.date)}</td>
                  <td>
                    <b>{money(p.amount)}</b>
                  </td>
                  <td>{p.method || '-'}</td>
                  <td>{byLabel(p.by)}</td>
                </tr>
              ))}
              {(invoice.discAdj || []).map((d, idx) => (
                <tr key={idx}>
                  <td>Discount (balance edit)</td>
                  <td>{fmtD(d.ts.slice(0, 10))}</td>
                  <td>
                    <b>- {money(d.amount)}</b>
                  </td>
                  <td>-</td>
                  <td>{byLabel(d.by)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-2">
          <div className="tot">
            <span>Advance received by</span>
            <b>{adv ? byLabel(adv.by) : '-'}</b>
          </div>
          <div className="tot">
            <span>Balance received by</span>
            <b>
              {later.length
                ? [...new Set(later.map((x) => byLabel(x.by)))].join(', ')
                : '-'}
            </b>
          </div>
          <div className="tot">
            <span>Total Paid</span>
            <b>{money(invoice.paid)}</b>
          </div>
          <div className="tot">
            <span>Balance Due</span>
            <b
              style={{ color: isCancelled ? '#64748b' : isDue ? '#d6204a' : '#14873f' }}
              data-testid="bill-view-balance"
            >
              {money(invoice.balance)}
            </b>
          </div>
        </div>

        <div className="acts">
          <button type="button" className="btn" onClick={() => onWhatsApp(invoice.id)}>
            WhatsApp
          </button>
          {isDue && (
            <button
              type="button"
              className="btn"
              onClick={() => onOpenReceivePayment(invoice.id)}
            >
              <Icon name="rupee" inline /> Receive Payment
            </button>
          )}
          <button
            type="button"
            className="btn p"
            onClick={() => {
              onClose();
              onPrint(invoice.id);
            }}
          >
            <Icon name="print" inline /> Print Bill
          </button>
        </div>
      </div>
    </div>
  );
};
