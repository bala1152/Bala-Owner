import React, { useState } from 'react';
import type {
  AppSettings,
  AppState,
  DesignFile,
  JobStage,
  PrintSize,
  QuoteStatus,
  TrashEntry,
} from '../types/billing.ts';
import { STAGES, fmtD, money, sum, today } from '../utils/billing.ts';
import {
  deleteCloudinaryImage,
  formatBytes,
  getOptimizedCloudinaryUrl,
  isSafeImageUrl,
  uploadImageToCloudinary,
} from '../utils/cloudinary.ts';
import { dayOrdinal, isSalaryDueOnDate, parseYmd } from '../utils/salary.ts';
import { ASSET_IMAGES } from '../utils/storage.ts';
import { DEFAULT_UPI_CONFIG } from '../utils/upi.ts';
import { AdminSecretCard } from './AdminSecretCard.tsx';
import { Icon } from './Icon.tsx';

export type ModalRequest =
  | { type: 'customer'; idx?: number }
  | { type: 'quote' }
  | { type: 'job' }
  | { type: 'payment'; invoiceId?: string }
  | { type: 'editPayment'; paymentId: string }
  | { type: 'expense' }
  | { type: 'product'; idx?: number }
  | { type: 'design'; id?: number }
  | { type: 'purchase' }
  | { type: 'stock'; idx?: number }
  | { type: 'staff'; idx?: number }
  | { type: 'changePin' }
  | { type: 'notifications' };

interface PagesProps {
  state: AppState;
  isAdmin: boolean;
  canManageAdminSecret?: boolean;
  onGo: (page: string) => void;
  onOpenModal: (m: ModalRequest) => void;
  onViewInv: (id: string) => void;
  onPrintInv: (id: string) => void;
  onEditInv: (id: string) => void;
  onDeleteInv: (id: string) => void;
  onWaInv: (id: string) => void;
  onExportCSV: () => void;
  onBackup: () => void;
  onRestore: (state: AppState) => void;
  onWipe: () => void;
  onUpdateQuoteStatus: (id: string, status: QuoteStatus) => void;
  onQuoteToBill: (id: string) => void;
  onDeleteQuote: (id: string) => void;
  onUpdateJobStatus: (id: string, status: JobStage) => void;
  onDeleteJob: (id: string) => void;
  onDeleteCustomer: (idx: number) => void;
  onDeleteProduct: (idx: number) => void;
  onUpdateDesignStatus: (id: number, status: QuoteStatus) => void;
  onDeleteDesign: (id: number) => void;
  onDeletePurchase: (id: number) => void;
  onAdjustStock: (idx: number, delta: number) => void;
  onDeleteStock: (idx: number) => void;
  onDeletePayment: (id: string) => void;
  onDeleteExpense: (id: number) => void;
  onToggleStaffEdit: (idx: number) => void;
  onRejectStaffReq: (idx: number) => void;
  onDeleteStaff: (idx: number) => void;
  onUndoTrash: (id: number) => void;
  onPurgeTrash: (id: number) => void;
  onEmptyTrash: () => void;
  onSaveSettings: (s: AppSettings) => void;
  onToast: (msg: string) => void;
}

export const SecondaryPages: React.FC<PagesProps & { page: string }> = ({
  page,
  state,
  isAdmin,
  canManageAdminSecret = true,
  onGo,
  onOpenModal,
  onViewInv,
  onPrintInv,
  onEditInv,
  onDeleteInv,
  onWaInv,
  onExportCSV,
  onBackup,
  onRestore,
  onWipe,
  onUpdateQuoteStatus,
  onQuoteToBill,
  onDeleteQuote,
  onUpdateJobStatus,
  onDeleteJob,
  onDeleteCustomer,
  onDeleteProduct,
  onUpdateDesignStatus,
  onDeleteDesign,
  onDeletePurchase,
  onAdjustStock,
  onDeleteStock,
  onDeletePayment,
  onDeleteExpense,
  onToggleStaffEdit,
  onRejectStaffReq,
  onDeleteStaff,
  onUndoTrash,
  onPurgeTrash,
  onEmptyTrash,
  onSaveSettings,
  onToast,
}) => {
  const [invQ, setInvQ] = useState('');
  const [custQ, setCustQ] = useState('');
  const [jobF, setJobF] = useState<string>('All');
  const [previewDesign, setPreviewDesign] = useState<DesignFile | null>(null);
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoUploadErr, setLogoUploadErr] = useState('');
  const [staffCodeFormOpen, setStaffCodeFormOpen] = useState(false);
  const [settingsForm, setSettingsForm] = useState<AppSettings>(() => ({
    ...state.settings,
    upiId: state.settings.upiId || DEFAULT_UPI_CONFIG.pa,
    upiName: state.settings.upiName || DEFAULT_UPI_CONFIG.pn,
  }));

  React.useEffect(() => {
    setSettingsForm({
      ...state.settings,
      upiId: state.settings.upiId || DEFAULT_UPI_CONFIG.pa,
      upiName: state.settings.upiName || DEFAULT_UPI_CONFIG.pn,
    });
  }, [state.settings]);

  const badge = (s: string) => {
    const map: Record<string, string> = {
      Paid: 'g',
      Pending: 'o',
      Partial: 'o',
      Delivered: 'g',
      Ready: 'b',
      Completed: 'g',
      Designing: 'p',
      Printing: 'b',
      Finishing: 'o',
      Cancelled: 'r',
      Draft: 'n',
      Approved: 'g',
      Sent: 'b',
      Rejected: 'r',
    };
    return (
      <span className={`bd ${map[s] || 'n'}`}>
        {(s === 'Paid' || s === 'Delivered') && <Icon name="check" inline />}
        {s}
      </span>
    );
  };

  if (page === 'invoices') {
    const q = invQ.toLowerCase();
    const list = [...state.invoices]
      .sort((a, b) => b.no - a.no)
      .filter((i) => !q || (i.id + i.customer + (i.phone || '')).toLowerCase().includes(q))
      .slice(0, 200);

    return (
      <>
        <div className="sh">
          <div>
            <h2>Invoice History</h2>
            <p>All saved non-GST invoices</p>
          </div>
          <div className="acts" style={{ margin: 0 }}>
            <input
              className="btn"
              style={{ minWidth: 210 }}
              placeholder="Search invoice / customer"
              value={invQ}
              onChange={(e) => setInvQ(e.target.value)}
            />
            <button type="button" className="btn" onClick={onExportCSV}>
              <Icon name="download" inline /> Export CSV
            </button>
            <button type="button" className="btn p" onClick={() => onGo('newbill')}>
              <Icon name="plus" inline /> New Bill
            </button>
          </div>
        </div>
        <div className="card">
          {!list.length ? (
            <div className="empty">No invoices yet.</div>
          ) : (
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Date</th>
                    <th>Customer</th>
                    <th>Total</th>
                    <th>Advance</th>
                    <th>Paid</th>
                    <th>Balance</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.map((i) => (
                    <tr key={i.id}>
                      <td>
                        <b>{i.id}</b>
                      </td>
                      <td>{fmtD(i.date)}</td>
                      <td>{i.customer}</td>
                      <td>{money(i.total)}</td>
                      <td>{i.advance != null ? money(i.advance) : '–'}</td>
                      <td>{money(i.paid)}</td>
                      <td>{money(i.balance)}</td>
                      <td>{badge(i.balance <= 0 ? 'Paid' : 'Pending')}</td>
                      <td>
                        <div className="flex flex-wrap gap-1">
                          <button type="button" className="btn s" onClick={() => onPrintInv(i.id)}>
                            Print
                          </button>
                          <button type="button" className="btn s" onClick={() => onWaInv(i.id)}>
                            WhatsApp
                          </button>
                          {i.balance > 0 && (
                            <button
                              type="button"
                              className="btn s"
                              onClick={() => onOpenModal({ type: 'payment', invoiceId: i.id })}
                            >
                              Receive
                            </button>
                          )}
                          <button type="button" className="btn s" onClick={() => onViewInv(i.id)}>
                            <Icon name="show" inline /> View
                          </button>
                          {isAdmin && (
                            <button type="button" className="btn s" onClick={() => onEditInv(i.id)}>
                              <Icon name="edit" inline /> Edit
                            </button>
                          )}
                          {isAdmin && (
                            <button type="button" className="btn s d" onClick={() => onDeleteInv(i.id)}>
                              Delete
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </>
    );
  }

  if (page === 'customers') {
    const q = custQ.toLowerCase();
    const rows = state.customers
      .map((c, idx) => ({ c, idx }))
      .filter((x) => !q || (x.c.name + (x.c.phone || '')).toLowerCase().includes(q));

    return (
      <>
        <div className="sh">
          <div>
            <h2>Customers</h2>
            <p>Customer database and purchase history</p>
          </div>
          <div className="acts" style={{ margin: 0 }}>
            <input
              className="btn"
              style={{ minWidth: 220 }}
              placeholder="Search name / mobile"
              value={custQ}
              onChange={(e) => setCustQ(e.target.value)}
            />
            <button type="button" className="btn p" onClick={() => onOpenModal({ type: 'customer' })}>
              <Icon name="plus" inline /> Add Customer
            </button>
          </div>
        </div>
        <div className="card">
          {!rows.length ? (
            <div className="empty">No records yet.</div>
          ) : (
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Mobile</th>
                    <th>Address</th>
                    <th>Bills</th>
                    <th>Total Purchase</th>
                    <th>Balance Due</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ c, idx }) => {
                    const inv = state.invoices.filter((k) => k.customer === c.name);
                    return (
                      <tr key={c.name + idx}>
                        <td>{c.name}</td>
                        <td>{c.phone || '-'}</td>
                        <td>{c.address || '-'}</td>
                        <td>{inv.length}</td>
                        <td>{money(sum(inv, (k) => k.total))}</td>
                        <td>{money(sum(inv, (k) => k.balance))}</td>
                        <td>
                          <div className="flex gap-1">
                            <button
                              type="button"
                              className="btn s"
                              onClick={() => onOpenModal({ type: 'customer', idx })}
                            >
                              Edit
                            </button>
                            {isAdmin && (
                              <button
                                type="button"
                                className="btn s d"
                                onClick={() => onDeleteCustomer(idx)}
                              >
                                Delete
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </>
    );
  }

  if (page === 'quotations') {
    const list = [...state.quotes].reverse();
    return (
      <>
        <div className="sh">
          <div>
            <h2>Quotations</h2>
            <p>Prepare estimates and convert approved quotes into bills</p>
          </div>
          <button type="button" className="btn p" onClick={() => onOpenModal({ type: 'quote' })}>
            <Icon name="plus" inline /> New Quotation
          </button>
        </div>
        <div className="card">
          {!list.length ? (
            <div className="empty">No quotations yet.</div>
          ) : (
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>Quote No.</th>
                    <th>Date</th>
                    <th>Customer</th>
                    <th>Details</th>
                    <th>Amount</th>
                    <th>Valid Till</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.map((q) => (
                    <tr key={q.id}>
                      <td>{q.id}</td>
                      <td>{fmtD(q.date)}</td>
                      <td>{q.customer}</td>
                      <td>{q.description}</td>
                      <td>{money(q.amount)}</td>
                      <td>{fmtD(q.valid)}</td>
                      <td>
                        <select
                          aria-label={`Status for ${q.id}`}
                          value={q.status}
                          onChange={(e) => onUpdateQuoteStatus(q.id, e.target.value as QuoteStatus)}
                        >
                          {(['Draft', 'Sent', 'Approved', 'Rejected'] as const).map((s) => (
                            <option key={s}>{s}</option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <div className="flex gap-1">
                          <button type="button" className="btn s" onClick={() => onQuoteToBill(q.id)}>
                            Convert to Bill
                          </button>
                          {isAdmin && (
                            <button
                              type="button"
                              className="btn s d"
                              aria-label={`Delete ${q.id}`}
                              onClick={() => onDeleteQuote(q.id)}
                            >
                              <Icon name="trash" inline className="o" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </>
    );
  }

  if (page === 'jobs') {
    const list = state.jobs
      .filter((j) => jobF === 'All' || j.status === jobF)
      .slice()
      .reverse()
      .slice(0, 150);

    return (
      <>
        <div className="sh">
          <div>
            <h2>Job Orders</h2>
            <p>Pending → Designing → Printing → Finishing → Completed → Ready → Delivered</p>
          </div>
          <div className="acts" style={{ margin: 0 }}>
            <select
              aria-label="Filter job orders"
              className="btn"
              value={jobF}
              onChange={(e) => setJobF(e.target.value)}
            >
              {['All', ...STAGES].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <button type="button" className="btn p" onClick={() => onOpenModal({ type: 'job' })}>
              <Icon name="plus" inline /> New Job
            </button>
          </div>
        </div>
        <div className="card">
          {!list.length ? (
            <div className="empty">No job orders found.</div>
          ) : (
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>Job ID</th>
                    <th>Customer</th>
                    <th>Job</th>
                    <th>Due</th>
                    <th>Priority</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.map((j) => (
                    <tr key={j.id}>
                      <td>{j.id}</td>
                      <td>{j.customer}</td>
                      <td>{j.title}</td>
                      <td>{fmtD(j.due)}</td>
                      <td>{j.priority === 'Urgent' ? <span className="bd r">Urgent</span> : j.priority}</td>
                      <td>
                        <select
                          aria-label={`Status for ${j.id}`}
                          value={j.status}
                          onChange={(e) => onUpdateJobStatus(j.id, e.target.value as JobStage)}
                        >
                          {STAGES.map((s) => (
                            <option key={s}>{s}</option>
                          ))}
                        </select>
                      </td>
                      <td>
                        {isAdmin && (
                          <button
                            type="button"
                            className="btn s d"
                            aria-label={`Delete ${j.id}`}
                            onClick={() => onDeleteJob(j.id)}
                          >
                            <Icon name="trash" inline className="o" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </>
    );
  }

  if (page === 'payments') {
    const due = state.invoices
      .filter((i) => i.balance > 0 && i.status !== 'Cancelled')
      .sort((a, b) => b.no - a.no);
    const m = today().slice(0, 7);
    const recentPay = [...state.payments].reverse().slice(0, 40);

    return (
      <>
        <div className="sh">
          <div>
            <h2>Payments &amp; Dues</h2>
            <p>Outstanding balances and payment receipts</p>
          </div>
          <button type="button" className="btn p" onClick={() => onOpenModal({ type: 'payment' })}>
            <Icon name="plus" inline /> Receive Payment
          </button>
        </div>

        <div className="k3">
          <div className="card">
            <small className="mut">Total Outstanding</small>
            <h2 className="my-1 text-xl font-bold">{money(sum(due, (i) => i.balance))}</h2>
          </div>
          <div className="card">
            <small className="mut">Collected Today</small>
            <h2 className="my-1 text-xl font-bold">
              {money(sum(state.payments.filter((p) => p.date === today()), (p) => p.amount))}
            </h2>
          </div>
          <div className="card">
            <small className="mut">Collected This Month</small>
            <h2 className="my-1 text-xl font-bold">
              {money(sum(state.payments.filter((p) => p.date.startsWith(m)), (p) => p.amount))}
            </h2>
          </div>
          <div className="card">
            <small className="mut">Customers with Dues</small>
            <h2 className="my-1 text-xl font-bold">{new Set(due.map((i) => i.customer)).size}</h2>
          </div>
        </div>

        <div className="card" style={{ marginBottom: 14 }}>
          <div className="ct">Pending Dues</div>
          {!due.length ? (
            <div className="empty">No pending dues</div>
          ) : (
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Date</th>
                    <th>Customer</th>
                    <th>Total</th>
                    <th>Paid</th>
                    <th>Balance</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {due.slice(0, 100).map((i) => (
                    <tr key={i.id}>
                      <td>
                        <button type="button" className="va" onClick={() => onViewInv(i.id)}>
                          {i.id}
                        </button>
                      </td>
                      <td>{fmtD(i.date)}</td>
                      <td>{i.customer}</td>
                      <td>{money(i.total)}</td>
                      <td>{money(i.paid)}</td>
                      <td>
                        <b style={{ color: '#d6204a' }}>{money(i.balance)}</b>
                      </td>
                      <td>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            className="btn s p"
                            onClick={() => onOpenModal({ type: 'payment', invoiceId: i.id })}
                          >
                            Receive
                          </button>
                          <button type="button" className="btn s" onClick={() => onPrintInv(i.id)}>
                            Bill / QR
                          </button>
                          {isAdmin && (
                            <button
                              type="button"
                              className="btn s"
                              title="Edit Bill (Manager only)"
                              onClick={() => onEditInv(i.id)}
                            >
                              <Icon name="edit" inline /> Edit
                            </button>
                          )}
                          {isAdmin && (
                            <button
                              type="button"
                              className="btn s d"
                              aria-label={`Delete ${i.id}`}
                              onClick={() => onDeleteInv(i.id)}
                            >
                              <Icon name="trash" inline className="o" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card">
          <div className="ct">Recent Payments</div>
          {!recentPay.length ? (
            <div className="empty">No payments yet.</div>
          ) : (
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>Receipt</th>
                    <th>Date</th>
                    <th>Invoice</th>
                    <th>Customer</th>
                    <th>Amount</th>
                    <th>Method</th>
                    <th>Received by</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {recentPay.map((p) => (
                    <tr key={p.id}>
                      <td>{p.id}</td>
                      <td>{fmtD(p.date)}</td>
                      <td>{p.invoice}</td>
                      <td>{p.customer}</td>
                      <td>{money(p.amount)}</td>
                      <td>{p.method}</td>
                      <td>{p.by === '@admin' ? state.settings.owner : p.by || '-'}</td>
                      <td>
                        {isAdmin && (
                          <div className="flex gap-1">
                            <button
                              type="button"
                              className="btn s"
                              title="Edit Payment (Manager only)"
                              onClick={() => onOpenModal({ type: 'editPayment', paymentId: p.id })}
                            >
                              <Icon name="edit" inline /> Edit
                            </button>
                            <button
                              type="button"
                              className="btn s d"
                              aria-label={`Delete ${p.id}`}
                              onClick={() => onDeletePayment(p.id)}
                            >
                              <Icon name="trash" inline className="o" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </>
    );
  }

  if (page === 'expenses') {
    const m = today().slice(0, 7);
    const list = [...state.expenses].sort((a, b) => b.date.localeCompare(a.date));
    return (
      <>
        <div className="sh">
          <div>
            <h2>Expenses</h2>
            <p>Track shop operating costs</p>
          </div>
          <button type="button" className="btn p" onClick={() => onOpenModal({ type: 'expense' })}>
            <Icon name="plus" inline /> Add Expense
          </button>
        </div>
        <div className="k3">
          <div className="card">
            <small className="mut">Today</small>
            <h2 className="my-1 text-xl font-bold">
              {money(sum(state.expenses.filter((e) => e.date === today()), (e) => e.amount))}
            </h2>
          </div>
          <div className="card">
            <small className="mut">This Month</small>
            <h2 className="my-1 text-xl font-bold">
              {money(sum(state.expenses.filter((e) => e.date.startsWith(m)), (e) => e.amount))}
            </h2>
          </div>
          <div className="card">
            <small className="mut">All Time</small>
            <h2 className="my-1 text-xl font-bold">{money(sum(state.expenses, (e) => e.amount))}</h2>
          </div>
        </div>
        <div className="card">
          {!list.length ? (
            <div className="empty">No expenses recorded.</div>
          ) : (
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Category</th>
                    <th>Description</th>
                    <th>Paid To</th>
                    <th>Amount</th>
                    <th>Method</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.map((e) => (
                    <tr key={e.id}>
                      <td>{fmtD(e.date)}</td>
                      <td>{e.category}</td>
                      <td>{e.description}</td>
                      <td>{e.paidto || '-'}</td>
                      <td>{money(e.amount)}</td>
                      <td>{e.method}</td>
                      <td>
                        {isAdmin && (
                          <button
                            type="button"
                            className="btn s d"
                            aria-label={`Delete expense ${e.id}`}
                            onClick={() => onDeleteExpense(e.id)}
                          >
                            <Icon name="trash" inline className="o" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </>
    );
  }

  if (page === 'products') {
    return (
      <>
        <div className="sh">
          <div>
            <h2>Products &amp; Rates</h2>
            <p>Printing products and service rates used while billing</p>
          </div>
          <button type="button" className="btn p" onClick={() => onOpenModal({ type: 'product' })}>
            <Icon name="plus" inline /> Add Product
          </button>
        </div>
        <div className="card">
          <div className="tw">
            <table>
              <thead>
                <tr>
                  <th>Product / Service</th>
                  <th>Unit</th>
                  <th>Default Rate</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {state.products.map((p, idx) => (
                  <tr key={p.name + idx}>
                    <td>{p.name}</td>
                    <td>{p.unit}</td>
                    <td>{money(p.rate)}</td>
                    <td>
                      <div className="flex gap-1">
                        <button
                          type="button"
                          className="btn s"
                          onClick={() => onOpenModal({ type: 'product', idx })}
                        >
                          Edit
                        </button>
                        {isAdmin && (
                          <button
                            type="button"
                            className="btn s d"
                            aria-label={`Delete ${p.name}`}
                            onClick={() => onDeleteProduct(idx)}
                          >
                            <Icon name="trash" inline className="o" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </>
    );
  }

  if (page === 'designfiles') {
    const list = [...state.designs].reverse();
    const activePreview = previewDesign
      ? state.designs.find((x) => x.id === previewDesign.id) || previewDesign
      : null;

    return (
      <>
        <div className="sh">
          <div>
            <h2>Design Files</h2>
            <p>Upload customer artwork via Cloudinary, track versions &amp; approvals</p>
          </div>
          <button type="button" className="btn p" onClick={() => onOpenModal({ type: 'design' })}>
            <Icon name="plus" inline /> Add Design
          </button>
        </div>
        <div className="card">
          {!list.length ? (
            <div className="empty">No design files recorded.</div>
          ) : (
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>Artwork</th>
                    <th>Date</th>
                    <th>File Name</th>
                    <th>Customer</th>
                    <th>Job</th>
                    <th>Status</th>
                    <th>Notes</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.map((d) => {
                    const thumbUrl = d.imageUrl
                      ? getOptimizedCloudinaryUrl(d.imageUrl, {
                          width: 140,
                          height: 100,
                          crop: 'fill',
                        })
                      : '';
                    return (
                      <tr key={d.id}>
                        <td>
                          {thumbUrl ? (
                            <button
                              type="button"
                              className="design-thumb-btn"
                              title="Preview artwork"
                              onClick={() => setPreviewDesign(d)}
                            >
                              <img src={thumbUrl} alt={d.name} loading="lazy" />
                            </button>
                          ) : (
                            <span className="bd n">File ref</span>
                          )}
                        </td>
                        <td>{fmtD(d.date)}</td>
                        <td>
                          <b>{d.name}</b>
                        </td>
                        <td>{d.customer}</td>
                        <td>{d.job || '-'}</td>
                        <td>
                          <select
                            aria-label={`Status for ${d.name}`}
                            value={d.status}
                            onChange={(e) => onUpdateDesignStatus(d.id, e.target.value as QuoteStatus)}
                          >
                            {(['Draft', 'Sent', 'Approved', 'Rejected'] as const).map((s) => (
                              <option key={s}>{s}</option>
                            ))}
                          </select>
                        </td>
                        <td>{d.notes}</td>
                        <td>
                          <div className="flex flex-wrap gap-1">
                            {thumbUrl && (
                              <button
                                type="button"
                                className="btn s"
                                onClick={() => setPreviewDesign(d)}
                              >
                                <Icon name="show" inline /> View
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn s"
                              onClick={() => onOpenModal({ type: 'design', id: d.id })}
                            >
                              <Icon name="edit" inline /> Edit
                            </button>
                            {isAdmin && (
                              <button
                                type="button"
                                className="btn s d"
                                aria-label={`Delete ${d.name}`}
                                onClick={() => onDeleteDesign(d.id)}
                              >
                                <Icon name="trash" inline className="o" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <p className="mut mt-2 text-xs">
          Tip: Upload artwork images directly (JPG, PNG, WebP, GIF up to 10 MB) for fast Cloudinary CDN previews, or save local CDR/AI/PSD filenames.
        </p>

        {activePreview && activePreview.imageUrl && isSafeImageUrl(activePreview.imageUrl) && (
          <div
            className="mb"
            onClick={(e) => e.target === e.currentTarget && setPreviewDesign(null)}
          >
            <div className="md" style={{ width: 'min(860px, 100%)' }}>
              <div className="mh">
                <span>Artwork Preview – {activePreview.name}</span>
                <button
                  type="button"
                  onClick={() => setPreviewDesign(null)}
                  aria-label="Close artwork preview"
                >
                  <Icon name="x" inline />
                </button>
              </div>
              <div className="design-lightbox-img">
                <img
                  src={
                    getOptimizedCloudinaryUrl(activePreview.imageUrl, {
                      width: 1200,
                      crop: 'limit',
                    }) || activePreview.imageUrl
                  }
                  alt={activePreview.name}
                />
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <div>
                  <b>{activePreview.customer || 'General'}</b>
                  {activePreview.job ? ` · ${activePreview.job}` : ''}
                  {activePreview.imageWidth && activePreview.imageHeight
                    ? ` · ${activePreview.imageWidth} × ${activePreview.imageHeight}px`
                    : ''}
                  {activePreview.imageFormat ? ` · ${activePreview.imageFormat.toUpperCase()}` : ''}
                  {activePreview.bytes ? ` · ${formatBytes(activePreview.bytes)}` : ''}
                </div>
                <div className="flex flex-wrap gap-2">
                  <a
                    href={activePreview.imageUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="btn s"
                  >
                    Open Original
                  </a>
                  <button
                    type="button"
                    className="btn s p"
                    onClick={() => {
                      const targetId = activePreview.id;
                      setPreviewDesign(null);
                      onOpenModal({ type: 'design', id: targetId });
                    }}
                  >
                    <Icon name="edit" inline /> Replace / Edit
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  if (page === 'purchases') {
    const list = [...state.purchases].reverse();
    return (
      <>
        <div className="sh">
          <div>
            <h2>Purchases</h2>
            <p>Material purchases from suppliers (updates stock automatically)</p>
          </div>
          <button type="button" className="btn p" onClick={() => onOpenModal({ type: 'purchase' })}>
            <Icon name="plus" inline /> Add Purchase
          </button>
        </div>
        <div className="card">
          {!list.length ? (
            <div className="empty">No purchases yet.</div>
          ) : (
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Supplier</th>
                    <th>Item</th>
                    <th>Qty</th>
                    <th>Rate</th>
                    <th>Amount</th>
                    <th>Paid</th>
                    <th>Due</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.map((p) => (
                    <tr key={p.id}>
                      <td>{fmtD(p.date)}</td>
                      <td>{p.supplier}</td>
                      <td>{p.item}</td>
                      <td>
                        {p.qty} {p.unit}
                      </td>
                      <td>{money(p.rate)}</td>
                      <td>{money(p.qty * p.rate)}</td>
                      <td>{money(p.paid)}</td>
                      <td>{money(p.qty * p.rate - p.paid)}</td>
                      <td>
                        {isAdmin && (
                          <button
                            type="button"
                            className="btn s d"
                            aria-label={`Delete purchase ${p.id}`}
                            onClick={() => onDeletePurchase(p.id)}
                          >
                            <Icon name="trash" inline className="o" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </>
    );
  }

  if (page === 'stock') {
    return (
      <>
        <div className="sh">
          <div>
            <h2>Stock</h2>
            <p>Current material stock (low stock alerts show on the bell)</p>
          </div>
          <button type="button" className="btn p" onClick={() => onOpenModal({ type: 'stock' })}>
            <Icon name="plus" inline /> Add Stock Item
          </button>
        </div>
        <div className="card">
          {!state.stock.length ? (
            <div className="empty">No stock items.</div>
          ) : (
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>Item</th>
                    <th>Unit</th>
                    <th>In Stock</th>
                    <th>Min Level</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {state.stock.map((s, idx) => (
                    <tr key={s.name + idx}>
                      <td>
                        <b>{s.name}</b>
                      </td>
                      <td>{s.unit}</td>
                      <td>{s.qty}</td>
                      <td>{s.min}</td>
                      <td>
                        {s.qty <= s.min ? (
                          <span className="bd r">Low stock</span>
                        ) : (
                          <span className="bd g">OK</span>
                        )}
                      </td>
                      <td>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            className="btn s"
                            onClick={() => onAdjustStock(idx, -1)}
                          >
                            −
                          </button>
                          <button
                            type="button"
                            className="btn s"
                            onClick={() => onAdjustStock(idx, 1)}
                          >
                            +
                          </button>
                          <button
                            type="button"
                            className="btn s"
                            onClick={() => onOpenModal({ type: 'stock', idx })}
                          >
                            Edit
                          </button>
                          {isAdmin && (
                            <button
                              type="button"
                              className="btn s d"
                              aria-label={`Delete ${s.name}`}
                              onClick={() => onDeleteStock(idx)}
                            >
                              <Icon name="trash" inline className="o" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </>
    );
  }

  if (page === 'delivery') {
    const rd = state.jobs.filter((j) => ['Ready', 'Completed'].includes(j.status));
    const od = state.jobs.filter((j) => j.status === 'Delivered' && j.upd === today());

    return (
      <>
        <div className="sh">
          <div>
            <h2>Delivery</h2>
            <p>Jobs waiting for pickup / delivery</p>
          </div>
        </div>
        <div className="k3">
          <div className="card">
            <small className="mut">Ready for delivery</small>
            <h2 className="my-1 text-xl font-bold">
              {state.jobs.filter((j) => j.status === 'Ready').length}
            </h2>
          </div>
          <div className="card">
            <small className="mut">Completed (to pack)</small>
            <h2 className="my-1 text-xl font-bold">
              {state.jobs.filter((j) => j.status === 'Completed').length}
            </h2>
          </div>
          <div className="card">
            <small className="mut">Delivered today</small>
            <h2 className="my-1 text-xl font-bold">{od.length}</h2>
          </div>
        </div>
        <div className="card">
          {!rd.length ? (
            <div className="empty">Nothing waiting for delivery.</div>
          ) : (
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>Job ID</th>
                    <th>Customer</th>
                    <th>Job</th>
                    <th>Due</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rd.map((j) => {
                    const c = state.customers.find((x) => x.name === j.customer);
                    const waUrl = c?.phone
                      ? `https://wa.me/91${c.phone.replace(/\D/g, '').slice(-10)}?text=${encodeURIComponent(
                          `Your order (${j.title}) is ready at ${state.settings.shop}.`,
                        )}`
                      : '';
                    return (
                      <tr key={j.id}>
                        <td>{j.id}</td>
                        <td>{j.customer}</td>
                        <td>{j.title}</td>
                        <td>{fmtD(j.due)}</td>
                        <td>{badge(j.status)}</td>
                        <td>
                          <div className="flex flex-wrap gap-1">
                            {j.status === 'Completed' && (
                              <button
                                type="button"
                                className="btn s"
                                onClick={() => onUpdateJobStatus(j.id, 'Ready')}
                              >
                                Mark Ready
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn s p"
                              onClick={() => onUpdateJobStatus(j.id, 'Delivered')}
                            >
                              Mark Delivered
                            </button>
                            {waUrl && (
                              <a
                                href={waUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="btn s"
                              >
                                Notify
                              </a>
                            )}
                            {isAdmin && (
                              <button
                                type="button"
                                className="btn s d"
                                aria-label={`Delete ${j.id}`}
                                onClick={() => onDeleteJob(j.id)}
                              >
                                <Icon name="trash" inline className="o" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </>
    );
  }

  if (page === 'reports') {
    const sales = sum(state.invoices, (i) => i.total);
    const col = sum(state.payments, (p) => p.amount);
    const due = sum(state.invoices, (i) => i.balance);
    const ex = sum(state.expenses, (e) => e.amount);
    const pu = sum(state.purchases, (p) => p.paid);
    const ms: Record<string, number> = {};
    state.invoices.forEach((i) => {
      const k = i.date.slice(0, 7);
      ms[k] = (ms[k] || 0) + i.total;
    });
    const keys = Object.keys(ms).sort().reverse().slice(0, 12);

    return (
      <>
        <div className="sh">
          <div>
            <h2>Reports &amp; Analytics</h2>
            <p>Summary from your saved records</p>
          </div>
          <div className="acts" style={{ margin: 0 }}>
            <button type="button" className="btn" onClick={onExportCSV}>
              <Icon name="download" inline /> Invoices CSV
            </button>
            <button type="button" className="btn" onClick={onBackup}>
              <Icon name="download" inline /> Full Backup
            </button>
          </div>
        </div>
        <div className="k3">
          <div className="card">
            <small className="mut">Total Sales</small>
            <h2 className="my-1 text-xl font-bold">{money(sales)}</h2>
          </div>
          <div className="card">
            <small className="mut">Total Collection</small>
            <h2 className="my-1 text-xl font-bold">{money(col)}</h2>
          </div>
          <div className="card">
            <small className="mut">Outstanding</small>
            <h2 className="my-1 text-xl font-bold">{money(due)}</h2>
          </div>
          <div className="card">
            <small className="mut">Expenses + Purchases</small>
            <h2 className="my-1 text-xl font-bold">{money(ex + pu)}</h2>
          </div>
        </div>
        <div className="row2">
          <div className="card">
            <div className="ct">Monthly Sales</div>
            {!keys.length ? (
              <div className="empty">No data.</div>
            ) : (
              <div className="tw">
                <table>
                  <thead>
                    <tr>
                      <th>Month</th>
                      <th>Invoices</th>
                      <th>Sales</th>
                    </tr>
                  </thead>
                  <tbody>
                    {keys.map((k) => (
                      <tr key={k}>
                        <td>{k}</td>
                        <td>{state.invoices.filter((i) => i.date.startsWith(k)).length}</td>
                        <td>{money(ms[k])}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <div className="card">
            <div className="ct">Profit &amp; Loss (indicative)</div>
            <div className="tot">
              <span>Sales</span>
              <b>{money(sales)}</b>
            </div>
            <div className="tot">
              <span>Expenses</span>
              <b>- {money(ex)}</b>
            </div>
            <div className="tot">
              <span>Material purchases paid</span>
              <b>- {money(pu)}</b>
            </div>
            <div className="tot g">
              <span>Net</span>
              <b style={{ color: sales - ex - pu >= 0 ? '#14873f' : '#d6204a' }}>
                {money(sales - ex - pu)}
              </b>
            </div>
          </div>
        </div>
      </>
    );
  }

  if (page === 'dues') {
    const m: Record<string, { n: number; b: number }> = {};
    state.invoices
      .filter((i) => i.balance > 0)
      .forEach((i) => {
        m[i.customer] = m[i.customer] || { n: 0, b: 0 };
        m[i.customer].n++;
        m[i.customer].b += i.balance;
      });
    const rows = Object.entries(m).sort((a, b) => b[1].b - a[1].b);
    return (
      <>
        <div className="sh">
          <div>
            <h2>Outstanding Report</h2>
            <p>Customer-wise pending balance</p>
          </div>
        </div>
        <div className="card">
          {!rows.length ? (
            <div className="empty">No outstanding balance</div>
          ) : (
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Pending Bills</th>
                    <th>Balance Due</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(([cust, val]) => (
                    <tr key={cust}>
                      <td>{cust}</td>
                      <td>{val.n}</td>
                      <td>
                        <b>{money(val.b)}</b>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </>
    );
  }

  if (page === 'staff') {
    const pend = state.staff.filter((s) => s.req && !s.canEdit).length;
    return (
      <>
        <div className="sh">
          <div>
            <h2>Staff Management</h2>
            <p>Team members, login &amp; edit access</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {canManageAdminSecret && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setStaffCodeFormOpen(true);
                  window.setTimeout(() => {
                    document
                      .getElementById('staff-login-codes-card')
                      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }, 40);
                }}
              >
                <Icon name="plus" inline /> Create Staff Code
              </button>
            )}
            <button type="button" className="btn p" onClick={() => onOpenModal({ type: 'staff' })}>
              <Icon name="plus" inline /> Add Staff
            </button>
          </div>
        </div>
        <div className="k3">
          <div className="card">
            <small className="mut">Team size</small>
            <h2 className="my-1 text-xl font-bold">{state.staff.length}</h2>
          </div>
          <div className="card">
            <small className="mut">Monthly salary total</small>
            <h2 className="my-1 text-xl font-bold">{money(sum(state.staff, (s) => s.salary))}</h2>
          </div>
          <div className="card">
            <small className="mut">Edit requests pending</small>
            <h2 className="my-1 text-xl font-bold">{pend}</h2>
          </div>
        </div>
        <div className="card">
          <p className="mut mb-2.5 text-[13px]">
            Staff can log in and make bills / print / receive payments. Edit &amp; Delete options stay{' '}
            <b>locked</b> until you approve them below.
          </p>
          {!state.staff.length ? (
            <div className="empty">No staff added.</div>
          ) : (
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Role</th>
                    <th>Mobile</th>
                    <th>Salary</th>
                    <th>Joining / Salary Date</th>
                    <th>Login</th>
                    <th>Edit Access</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {state.staff.map((s, idx) => {
                    const parsedJoin = parseYmd(s.joined);
                    const dueToday = isSalaryDueOnDate(s, today());
                    return (
                    <tr key={s.id}>
                      <td>
                        <b>{s.name}</b>
                      </td>
                      <td>{s.role}</td>
                      <td>{s.phone}</td>
                      <td>{money(s.salary)}</td>
                      <td>
                        <div>{fmtD(s.joined)}</div>
                        {parsedJoin && (
                          <small className="mut">
                            {dayOrdinal(parsedJoin.day)} monthly
                            {dueToday && (
                              <span className="bd o ml-1.5">Salary Due Today</span>
                            )}
                          </small>
                        )}
                      </td>
                      <td>
                        {s.login ? (
                          <span className="bd g">
                            <Icon name="check" inline /> PIN set
                          </span>
                        ) : (
                          <span className="bd n">No login</span>
                        )}
                      </td>
                      <td>
                        {s.canEdit ? (
                          <div className="flex items-center gap-1">
                            <span className="bd g">
                              <Icon name="unlock" inline /> Allowed
                            </span>
                            <button type="button" className="btn s" onClick={() => onToggleStaffEdit(idx)}>
                              Revoke
                            </button>
                          </div>
                        ) : s.req ? (
                          <div className="flex items-center gap-1">
                            <span className="bd o">
                              <Icon name="hourglass" inline /> Requested
                            </span>
                            <button
                              type="button"
                              className="btn s p"
                              onClick={() => onToggleStaffEdit(idx)}
                            >
                              Approve
                            </button>
                            <button type="button" className="btn s" onClick={() => onRejectStaffReq(idx)}>
                              Reject
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1">
                            <span className="bd n">
                              <Icon name="padlock" inline /> Locked
                            </span>
                            <button type="button" className="btn s" onClick={() => onToggleStaffEdit(idx)}>
                              Allow
                            </button>
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            className="btn s"
                            onClick={() => onOpenModal({ type: 'staff', idx })}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="btn s d"
                            aria-label={`Delete ${s.name}`}
                            onClick={() => onDeleteStaff(idx)}
                          >
                            <Icon name="trash" inline className="o" />
                          </button>
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
        {isAdmin && (
          <AdminSecretCard
            canManage={canManageAdminSecret}
            staffList={state.staff.map((s) => ({ id: String(s.id), name: s.name, role: s.role }))}
            onToast={onToast}
            formOpen={staffCodeFormOpen}
            onFormOpenChange={setStaffCodeFormOpen}
          />
        )}
      </>
    );
  }

  if (page === 'trash') {
    const T = state.trash || [];
    const trashDesc = (e: TrashEntry) =>
      Object.keys(e.rem)
        .map((k) =>
          e.rem[k]
            .map((r) => String(r.d.id || r.d.name || r.d.title || r.d.customer || k))
            .slice(0, 3)
            .join(', '),
        )
        .join(' · ');

    return (
      <>
        <div className="sh">
          <div>
            <h2>Recycle Bin</h2>
            <p>Deleted items stay here · restore any mistake with Undo (Ctrl+Z for last delete)</p>
          </div>
          {T.length > 0 && (
            <button type="button" className="btn d" onClick={onEmptyTrash}>
              Empty Recycle Bin
            </button>
          )}
        </div>
        <div className="card">
          {!T.length ? (
            <div className="empty">Recycle Bin is empty.</div>
          ) : (
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>Deleted</th>
                    <th>Type</th>
                    <th>Details</th>
                    <th>By</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {T.map((e) => (
                    <tr key={e.id}>
                      <td>{fmtD(e.ts.slice(0, 10))}</td>
                      <td>
                        <b>{e.label}</b>
                      </td>
                      <td>{trashDesc(e)}</td>
                      <td>{e.by}</td>
                      <td>
                        <div className="flex gap-1">
                          <button type="button" className="btn s p" onClick={() => onUndoTrash(e.id)}>
                            <Icon name="undo" inline /> Restore
                          </button>
                          <button type="button" className="btn s d" onClick={() => onPurgeTrash(e.id)}>
                            Delete Forever
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </>
    );
  }

  if (page === 'settings') {
    const fields: Array<[keyof AppSettings, string, string]> = [
      ['shop', 'Shop Name', 'text'],
      ['owner', 'Owner Name', 'text'],
      ['phone', 'Mobile', 'text'],
      ['whatsapp', 'WhatsApp', 'text'],
      ['alt', 'Alternate Mobile', 'text'],
      ['address', 'Address', 'text'],
      ['pin', 'PIN Code', 'text'],
      ['instagram', 'Instagram', 'text'],
      ['prefix', 'Invoice Prefix', 'text'],
      ['next', 'Next Invoice Number', 'number'],
      ['upiId', 'UPI ID (VPA for Balance Due QR)', 'text'],
      ['upiName', 'UPI Pay Name', 'text'],
    ];

    const handleFileImport = (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result)) as AppState;
          onRestore(parsed);
        } catch {
          onToast('Invalid backup file');
        }
      };
      reader.readAsText(file);
    };

    return (
      <>
        <div className="sh">
          <div>
            <h2>Settings</h2>
            <p>Business profile &amp; UPI QR configuration used on invoices</p>
          </div>
        </div>
        <div className="card">
          <div className="fg">
            {fields.map(([key, label, type]) => (
              <div className="f" key={key}>
                <label htmlFor={`set_${key}`}>{label}</label>
                <input
                  id={`set_${key}`}
                  type={type}
                  value={String(settingsForm[key] ?? '')}
                  onChange={(e) =>
                    setSettingsForm((prev) => ({
                      ...prev,
                      [key]: key === 'next' ? Number(e.target.value) || 1 : e.target.value,
                    }))
                  }
                />
              </div>
            ))}
            <div className="f">
              <label htmlFor="set_printSize">Default Print Size</label>
              <select
                id="set_printSize"
                value={settingsForm.printSize || 'a4'}
                onChange={(e) =>
                  setSettingsForm((prev) => ({ ...prev, printSize: e.target.value as PrintSize }))
                }
              >
                <option value="a4">A4 Paper</option>
                <option value="a5">A5 Paper</option>
                <option value="t80">Thermal 80mm</option>
              </select>
            </div>
            <div className="f full">
              <label htmlFor="set_logo">Shop Logo (Cloudinary · Sidebar &amp; Printed Bills)</label>
              <div className="design-upload-box">
                <div className="design-upload-preview">
                  <img
                    src={
                      getOptimizedCloudinaryUrl(settingsForm.logoUrl, {
                        width: 320,
                        crop: 'limit',
                      }) || ASSET_IMAGES.logo
                    }
                    alt={settingsForm.shop}
                  />
                  <div className="design-upload-meta">
                    <div>
                      <b>{settingsForm.logoUrl ? 'Custom Cloudinary Logo' : 'Default Shop Logo'}</b>
                      <small className="mut block">
                        Shown on login screen, sidebar, and A4/A5 printed invoices
                      </small>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <label className="btn s cursor-pointer">
                        {logoUploading ? 'Uploading...' : settingsForm.logoUrl ? 'Replace Logo' : 'Upload Logo'}
                        <input
                          id="set_logo"
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif"
                          className="hidden"
                          disabled={logoUploading}
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            if (!file) return;
                            setLogoUploadErr('');
                            setLogoUploading(true);
                            try {
                              const uploaded = await uploadImageToCloudinary(file, 'branding');
                              const oldTempId =
                                settingsForm.logoPublicId &&
                                settingsForm.logoPublicId !== state.settings.logoPublicId
                                  ? settingsForm.logoPublicId
                                  : '';
                              if (oldTempId) void deleteCloudinaryImage(oldTempId);
                              setSettingsForm((prev) => ({
                                ...prev,
                                logoUrl: uploaded.secureUrl,
                                logoPublicId: uploaded.publicId,
                              }));
                              onToast('Logo uploaded — click Save Settings to apply');
                            } catch (err) {
                              setLogoUploadErr(
                                err instanceof Error ? err.message : 'Logo upload failed.',
                              );
                            } finally {
                              setLogoUploading(false);
                            }
                          }}
                        />
                      </label>
                      {settingsForm.logoUrl && (
                        <button
                          type="button"
                          className="btn s d"
                          disabled={logoUploading}
                          onClick={() => {
                            if (
                              settingsForm.logoPublicId &&
                              settingsForm.logoPublicId !== state.settings.logoPublicId
                            ) {
                              void deleteCloudinaryImage(settingsForm.logoPublicId);
                            }
                            setSettingsForm((prev) => ({
                              ...prev,
                              logoUrl: undefined,
                              logoPublicId: undefined,
                            }));
                            onToast('Default logo selected — click Save Settings to apply');
                          }}
                        >
                          Reset Default
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                {logoUploadErr && (
                  <div className="aerr" style={{ textAlign: 'left', margin: '6px 0 0' }}>
                    {logoUploadErr}
                  </div>
                )}
              </div>
            </div>
            <div className="f full">
              <label htmlFor="set_terms">Terms &amp; Conditions</label>
              <textarea
                id="set_terms"
                rows={3}
                value={settingsForm.terms}
                onChange={(e) => setSettingsForm((prev) => ({ ...prev, terms: e.target.value }))}
              />
            </div>
          </div>

          <div className="acts">
            <button
              type="button"
              className="btn p"
              disabled={logoUploading}
              onClick={() => {
                if (
                  state.settings.logoPublicId &&
                  state.settings.logoPublicId !== settingsForm.logoPublicId
                ) {
                  void deleteCloudinaryImage(state.settings.logoPublicId);
                }
                onSaveSettings(settingsForm);
              }}
            >
              Save Settings
            </button>
            <button type="button" className="btn" onClick={() => onOpenModal({ type: 'changePin' })}>
              Change PIN
            </button>
            <button type="button" className="btn" onClick={onBackup}>
              Export Backup
            </button>
            <label className="btn cursor-pointer">
              Import Backup
              <input type="file" accept=".json" className="hidden" onChange={handleFileImport} />
            </label>
            <button type="button" className="btn d" onClick={onWipe}>
              Clear All Data
            </button>
          </div>
        </div>
        <p className="mut mt-2 text-xs">
          Data is stored in this browser on this device. Export a backup regularly.
        </p>
      </>
    );
  }

  return null;
};
