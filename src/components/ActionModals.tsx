import React, { useState } from 'react';
import type {
  AppState,
  Customer,
  DesignFile,
  Expense,
  JobOrder,
  Product,
  Purchase,
  Quotation,
  QuoteStatus,
  StaffMember,
  StockItem,
} from '../types/billing.ts';
import { fmtD, money, today } from '../utils/billing.ts';
import {
  deleteCloudinaryImage,
  formatBytes,
  getOptimizedCloudinaryUrl,
  uploadImageToCloudinary,
} from '../utils/cloudinary.ts';
import { dayOrdinal, parseYmd } from '../utils/salary.ts';
import { getAuth, hashPin, saveAuth } from '../utils/storage.ts';
import { Icon } from './Icon.tsx';
import type { ModalRequest } from './ShopPages.tsx';
import { UpiQrCard } from './UpiQrCard.tsx';

interface ActionModalsProps {
  modal: ModalRequest;
  state: AppState;
  curUser: string;
  isAdmin: boolean;
  onClose: () => void;
  onToast: (msg: string) => void;
  onSaveCustomer: (c: Customer, idx?: number) => void;
  onSaveQuote: (q: Omit<Quotation, 'id' | 'date' | 'status'>) => void;
  onSaveJob: (j: Omit<JobOrder, 'id' | 'status' | 'created' | 'upd'>) => void;
  onRecordPayment: (invoiceId: string, amount: number, method: string, extraDiscount: number) => void;
  onUpdatePayment?: (
    paymentId: string,
    updates: { date: string; amount: number; method: string; by?: string },
  ) => void;
  onPayClick: (invoiceId: string, upiUri: string) => void;
  onSaveExpense: (e: Omit<Expense, 'id'>) => void;
  onSaveProduct: (p: Product, idx?: number) => void;
  onSaveDesign: (d: Omit<DesignFile, 'id' | 'date'>, editId?: number) => void;
  onSavePurchase: (p: Omit<Purchase, 'id'>) => void;
  onSaveStock: (s: StockItem, idx?: number) => void;
  onSaveStaff: (s: StaffMember, idx?: number) => void;
}

export const ActionModals: React.FC<ActionModalsProps> = ({
  modal,
  state,
  curUser,
  isAdmin,
  onClose,
  onToast,
  onSaveCustomer,
  onSaveQuote,
  onSaveJob,
  onRecordPayment,
  onUpdatePayment,
  onPayClick,
  onSaveExpense,
  onSaveProduct,
  onSaveDesign,
  onSavePurchase,
  onSaveStock,
  onSaveStaff,
}) => {
  const dueInvoices = state.invoices.filter((i) => i.balance > 0);
  const initialDueInv =
    (modal.type === 'payment' && dueInvoices.find((i) => i.id === modal.invoiceId)) || dueInvoices[0];

  const existingCust = modal.type === 'customer' && modal.idx != null ? state.customers[modal.idx] : undefined;
  const existingProd = modal.type === 'product' && modal.idx != null ? state.products[modal.idx] : undefined;
  const existingStock = modal.type === 'stock' && modal.idx != null ? state.stock[modal.idx] : undefined;
  const existingStaff = modal.type === 'staff' && modal.idx != null ? state.staff[modal.idx] : undefined;

  const [custName, setCustName] = useState(existingCust?.name || '');
  const [custPhone, setCustPhone] = useState(existingCust?.phone || '');
  const [custAddr, setCustAddr] = useState(existingCust?.address || '');

  const [qCust, setQCust] = useState('');
  const [qAmt, setQAmt] = useState('');
  const [qDesc, setQDesc] = useState('');
  const [qValid, setQValid] = useState('');

  const [jCust, setJCust] = useState('');
  const [jTitle, setJTitle] = useState('');
  const [jDue, setJDue] = useState('');
  const [jPrio, setJPrio] = useState('Normal');
  const [jNotes, setJNotes] = useState('');

  const existingPay =
    modal.type === 'editPayment'
      ? state.payments.find((p) => p.id === modal.paymentId)
      : undefined;

  const [payInvId, setPayInvId] = useState(initialDueInv?.id || '');
  const [payDisc, setPayDisc] = useState('0');
  const [payAmt, setPayAmt] = useState(String(initialDueInv?.balance || 0));
  const [payMethod, setPayMethod] = useState('UPI / GPay');

  const [editPayDate, setEditPayDate] = useState(existingPay?.date || today());
  const [editPayAmt, setEditPayAmt] = useState(
    existingPay != null ? String(existingPay.amount) : '',
  );
  const [editPayMethod, setEditPayMethod] = useState(existingPay?.method || 'UPI / GPay');
  const [editPayBy, setEditPayBy] = useState(existingPay?.by || '');

  const [expDate, setExpDate] = useState(today());
  const [expCat, setExpCat] = useState('Shop Rent');
  const [expAmt, setExpAmt] = useState('');
  const [expPaidTo, setExpPaidTo] = useState('');
  const [expMethod, setExpMethod] = useState('Cash');
  const [expDesc, setExpDesc] = useState('');

  const [pName, setPName] = useState(existingProd?.name || '');
  const [pUnit, setPUnit] = useState(existingProd?.unit || 'Sq.ft');
  const [pRate, setPRate] = useState(existingProd?.rate != null ? String(existingProd.rate) : '');

  const existingDesign =
    modal.type === 'design' && modal.id != null
      ? state.designs.find((x) => x.id === modal.id)
      : undefined;

  const [dName, setDName] = useState(existingDesign?.name || '');
  const [dCust, setDCust] = useState(existingDesign?.customer || '');
  const [dJob, setDJob] = useState(existingDesign?.job || '');
  const [dStat, setDStat] = useState<QuoteStatus>(existingDesign?.status || 'Draft');
  const [dNotes, setDNotes] = useState(existingDesign?.notes || '');
  const [dImageUrl, setDImageUrl] = useState(existingDesign?.imageUrl || '');
  const [dPublicId, setDPublicId] = useState(existingDesign?.publicId || '');
  const [dWidth, setDWidth] = useState(existingDesign?.imageWidth || 0);
  const [dHeight, setDHeight] = useState(existingDesign?.imageHeight || 0);
  const [dFormat, setDFormat] = useState(existingDesign?.imageFormat || '');
  const [dBytes, setDBytes] = useState(existingDesign?.bytes || 0);
  const [dUploading, setDUploading] = useState(false);
  const [dUploadErr, setDUploadErr] = useState('');
  const [dUploadOk, setDUploadOk] = useState('');

  const [uDate, setUDate] = useState(today());
  const [uSupp, setUSupp] = useState('');
  const [uItem, setUItem] = useState('');
  const [uUnit, setUUnit] = useState('Pcs');
  const [uQty, setUQty] = useState('');
  const [uRate, setURate] = useState('');
  const [uPaid, setUPaid] = useState('');

  const [kName, setKName] = useState(existingStock?.name || '');
  const [kUnit, setKUnit] = useState(existingStock?.unit || 'Pcs');
  const [kQty, setKQty] = useState(existingStock?.qty != null ? String(existingStock.qty) : '');
  const [kMin, setKMin] = useState(existingStock?.min != null ? String(existingStock.min) : '');

  const [sName, setSName] = useState(existingStaff?.name || '');
  const [sRole, setSRole] = useState(existingStaff?.role || '');
  const [sPhone, setSPhone] = useState(existingStaff?.phone || '');
  const [sSalary, setSSalary] = useState(existingStaff?.salary != null ? String(existingStaff.salary) : '');
  const [sJoined, setSJoined] = useState(existingStaff?.joined || today());
  const [sPin, setSPin] = useState('');
  const [sCanEdit, setSCanEdit] = useState(Boolean(existingStaff?.canEdit));
  const [sErr, setSErr] = useState('');

  const [cp0, setCp0] = useState('');
  const [cp1, setCp1] = useState('');
  const [cp2, setCp2] = useState('');
  const [cpErr, setCpErr] = useState('');

  const titleMap: Record<ModalRequest['type'], string> = {
    customer: modal.type === 'customer' && modal.idx != null ? 'Edit Customer' : 'Add Customer',
    quote: 'New Quotation',
    job: 'New Job Order',
    payment: 'Receive Payment',
    editPayment: 'Edit Payment Receipt',
    expense: 'Add Expense',
    product: modal.type === 'product' && modal.idx != null ? 'Edit Product' : 'Add Product / Service',
    design: modal.type === 'design' && modal.id != null ? 'Edit / Replace Design File' : 'Add Design File',
    purchase: 'Add Purchase',
    stock: modal.type === 'stock' && modal.idx != null ? 'Edit Stock Item' : 'Add Stock Item',
    staff: modal.type === 'staff' && modal.idx != null ? 'Edit Staff' : 'Add Staff',
    changePin: 'Change PIN',
    notifications: 'Notifications',
  };

  const selectedDueInv = state.invoices.find((i) => i.id === payInvId) || initialDueInv;

  return (
    <div className="mb" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="md">
        <div className="mh">
          <span>{titleMap[modal.type]}</span>
          <button type="button" onClick={onClose} aria-label="Close modal">
            <Icon name="x" inline />
          </button>
        </div>

        {modal.type === 'customer' && (
          <>
            <div className="fg">
              <div className="f">
                <label htmlFor="cn">Name *</label>
                <input id="cn" value={custName} onChange={(e) => setCustName(e.target.value)} />
              </div>
              <div className="f">
                <label htmlFor="cp">Mobile</label>
                <input id="cp" value={custPhone} onChange={(e) => setCustPhone(e.target.value)} />
              </div>
              <div className="f full">
                <label htmlFor="ca">Address</label>
                <input id="ca" value={custAddr} onChange={(e) => setCustAddr(e.target.value)} />
              </div>
            </div>
            <div className="acts">
              <button
                type="button"
                className="btn p"
                onClick={() => {
                  if (!custName.trim()) return onToast('Customer name required');
                  onSaveCustomer(
                    { name: custName.trim(), phone: custPhone, address: custAddr },
                    modal.idx,
                  );
                }}
              >
                Save Customer
              </button>
            </div>
          </>
        )}

        {modal.type === 'quote' && (
          <>
            <div className="fg">
              <div className="f">
                <label htmlFor="qc">Customer</label>
                <input id="qc" list="clist2" value={qCust} onChange={(e) => setQCust(e.target.value)} />
                <datalist id="clist2">
                  {state.customers.map((c) => (
                    <option key={c.name} value={c.name} />
                  ))}
                </datalist>
              </div>
              <div className="f">
                <label htmlFor="qa">Amount (₹)</label>
                <input id="qa" type="number" value={qAmt} onChange={(e) => setQAmt(e.target.value)} />
              </div>
              <div className="f full">
                <label htmlFor="qd">Description</label>
                <input id="qd" value={qDesc} onChange={(e) => setQDesc(e.target.value)} />
              </div>
              <div className="f">
                <label htmlFor="qv">Valid Until</label>
                <input id="qv" type="date" value={qValid} onChange={(e) => setQValid(e.target.value)} />
              </div>
            </div>
            <div className="acts">
              <button
                type="button"
                className="btn p"
                onClick={() =>
                  onSaveQuote({
                    customer: qCust,
                    amount: Number(qAmt) || 0,
                    description: qDesc,
                    valid: qValid,
                  })
                }
              >
                Save Quotation
              </button>
            </div>
          </>
        )}

        {modal.type === 'job' && (
          <>
            <div className="fg">
              <div className="f">
                <label htmlFor="jc">Customer</label>
                <input id="jc" list="clist3" value={jCust} onChange={(e) => setJCust(e.target.value)} />
                <datalist id="clist3">
                  {state.customers.map((c) => (
                    <option key={c.name} value={c.name} />
                  ))}
                </datalist>
              </div>
              <div className="f">
                <label htmlFor="jt">Job Title</label>
                <input id="jt" value={jTitle} onChange={(e) => setJTitle(e.target.value)} />
              </div>
              <div className="f">
                <label htmlFor="jd">Delivery Date</label>
                <input id="jd" type="date" value={jDue} onChange={(e) => setJDue(e.target.value)} />
              </div>
              <div className="f">
                <label htmlFor="jp">Priority</label>
                <select id="jp" value={jPrio} onChange={(e) => setJPrio(e.target.value)}>
                  {['Normal', 'Urgent', 'High'].map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
              </div>
              <div className="f full">
                <label htmlFor="jn">Instructions</label>
                <textarea id="jn" value={jNotes} onChange={(e) => setJNotes(e.target.value)} />
              </div>
            </div>
            <div className="acts">
              <button
                type="button"
                className="btn p"
                onClick={() =>
                  onSaveJob({
                    customer: jCust,
                    title: jTitle || 'Job',
                    due: jDue,
                    priority: jPrio,
                    description: jNotes,
                  })
                }
              >
                Create Job
              </button>
            </div>
          </>
        )}

        {modal.type === 'payment' && (
          <>
            {!dueInvoices.length ? (
              <div className="empty">No pending dues</div>
            ) : (
              <>
                <div className="fg">
                  <div className="f full">
                    <label htmlFor="pi">Invoice</label>
                    <select
                      id="pi"
                      value={selectedDueInv?.id || ''}
                      onChange={(e) => {
                        const next = state.invoices.find((x) => x.id === e.target.value);
                        setPayInvId(e.target.value);
                        setPayDisc('0');
                        setPayAmt(String(next?.balance || 0));
                      }}
                    >
                      {dueInvoices.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.id} · {i.customer} · Due {money(i.balance)}
                        </option>
                      ))}
                    </select>
                  </div>

                  {isAdmin && selectedDueInv && (
                    <div
                      className="f full"
                      style={{
                        background: '#fff7ef',
                        border: '1px dashed #f47b0c',
                        borderRadius: 10,
                        padding: '10px 12px',
                      }}
                    >
                      <label htmlFor="pdisc" style={{ color: '#c25e00' }}>
                        <Icon name="edit" inline /> Edit bill – Discount only
                      </label>
                      <input
                        id="pdisc"
                        type="number"
                        min={0}
                        value={payDisc}
                        onChange={(e) => {
                          const v = e.target.value;
                          setPayDisc(v);
                          const dd = Math.min(Math.max(0, Number(v) || 0), selectedDueInv.balance);
                          setPayAmt(String(selectedDueInv.balance - dd));
                        }}
                        placeholder="Extra discount (₹)"
                      />
                      <small className="mut">
                        Balance due: {money(selectedDueInv.balance)}
                        {Number(payDisc) > 0
                          ? ` → after discount ${money(
                              Math.max(
                                0,
                                selectedDueInv.balance -
                                  Math.min(Number(payDisc) || 0, selectedDueInv.balance),
                              ),
                            )}`
                          : ''}
                      </small>
                    </div>
                  )}

                  <div className="f">
                    <label htmlFor="pa2">Amount Received (₹)</label>
                    <input
                      id="pa2"
                      type="number"
                      value={payAmt}
                      onChange={(e) => setPayAmt(e.target.value)}
                    />
                  </div>
                  <div className="f">
                    <label htmlFor="pm2">Method</label>
                    <select
                      id="pm2"
                      value={payMethod}
                      onChange={(e) => setPayMethod(e.target.value)}
                    >
                      {['UPI / GPay', 'Cash', 'Bank Transfer', 'Card'].map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </select>
                  </div>
                </div>

                {selectedDueInv && selectedDueInv.balance > 0 && (
                  <div className="mt-3 flex justify-center">
                    <UpiQrCard
                      invoice={{
                        id: selectedDueInv.id,
                        customer: selectedDueInv.customer,
                        balance: Math.max(0, Number(payAmt) || selectedDueInv.balance),
                      }}
                      settings={state.settings}
                      variant="compact"
                      onPayClick={onPayClick}
                    />
                  </div>
                )}

                <div className="acts">
                  <button
                    type="button"
                    className="btn p"
                    onClick={() => {
                      if (!selectedDueInv) return;
                      const d = isAdmin
                        ? Math.min(Math.max(0, Number(payDisc) || 0), selectedDueInv.balance)
                        : 0;
                      const a = Math.min(
                        Math.max(0, Number(payAmt) || 0),
                        selectedDueInv.balance - d,
                      );
                      if (a <= 0 && d <= 0) return onToast('Enter a valid amount');
                      onRecordPayment(selectedDueInv.id, a, payMethod, d);
                      onClose();
                    }}
                  >
                    Record Payment
                  </button>
                </div>
              </>
            )}
          </>
        )}

        {modal.type === 'editPayment' && (() => {
          if (!isAdmin || !existingPay) {
            return <div className="empty">Manager access required to edit payments.</div>;
          }
          const linkedInv = state.invoices.find((i) => i.id === existingPay.invoice);
          const otherPaid = state.payments
            .filter((p) => p.invoice === existingPay.invoice && p.id !== existingPay.id)
            .reduce((acc, p) => acc + (Number(p.amount) || 0), 0);
          const maxAllowed = linkedInv ? Math.max(0, linkedInv.total - otherPaid) : undefined;
          const parsedAmt = Math.max(0, Number(editPayAmt) || 0);
          const projectedPaid = linkedInv
            ? Math.min(otherPaid + parsedAmt, linkedInv.total)
            : otherPaid + parsedAmt;
          const projectedBal = linkedInv ? Math.max(0, linkedInv.total - projectedPaid) : 0;

          return (
            <>
              <div className="mb-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                <div>
                  <b>Receipt:</b> {existingPay.id} · <b>Invoice:</b> {existingPay.invoice}
                  {existingPay.adv ? ' (Advance)' : ''}
                </div>
                <div className="mt-0.5">
                  <b>Customer:</b> {existingPay.customer}
                  {linkedInv ? ` · Bill Total: ${money(linkedInv.total)}` : ''}
                </div>
              </div>
              <div className="fg">
                <div className="f">
                  <label htmlFor="ep_date">Payment Date *</label>
                  <input
                    id="ep_date"
                    type="date"
                    value={editPayDate}
                    onChange={(e) => setEditPayDate(e.target.value)}
                  />
                </div>
                <div className="f">
                  <label htmlFor="ep_amt">
                    Amount (₹) *{maxAllowed != null ? ` (max ${money(maxAllowed)})` : ''}
                  </label>
                  <input
                    id="ep_amt"
                    type="number"
                    min={0}
                    max={maxAllowed}
                    value={editPayAmt}
                    onChange={(e) => setEditPayAmt(e.target.value)}
                  />
                </div>
                <div className="f">
                  <label htmlFor="ep_method">Payment Method</label>
                  <select
                    id="ep_method"
                    value={editPayMethod}
                    onChange={(e) => setEditPayMethod(e.target.value)}
                  >
                    {['UPI / GPay', 'Cash', 'Bank Transfer', 'Card', 'Other'].map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="f">
                  <label htmlFor="ep_by">Received By</label>
                  <input
                    id="ep_by"
                    value={editPayBy === '@admin' ? state.settings.owner : editPayBy}
                    onChange={(e) => setEditPayBy(e.target.value)}
                    placeholder="Receiver name"
                  />
                </div>
              </div>
              {linkedInv && (
                <small className="mut block mt-2">
                  Updated invoice paid: <b>{money(projectedPaid)}</b> · Remaining balance:{' '}
                  <b>{money(projectedBal)}</b>
                </small>
              )}
              <div className="acts">
                <button
                  type="button"
                  className="btn p"
                  onClick={() => {
                    if (!editPayDate) return onToast('Payment date is required');
                    if (parsedAmt <= 0) return onToast('Amount must be greater than ₹0');
                    if (maxAllowed != null && parsedAmt > maxAllowed) {
                      return onToast(`Amount cannot exceed ${money(maxAllowed)} for this bill`);
                    }
                    onUpdatePayment?.(existingPay.id, {
                      date: editPayDate,
                      amount: parsedAmt,
                      method: editPayMethod,
                      by: editPayBy.trim() || existingPay.by,
                    });
                  }}
                >
                  Save Payment Changes
                </button>
                <button type="button" className="btn" onClick={onClose}>
                  Cancel
                </button>
              </div>
            </>
          );
        })()}

        {modal.type === 'expense' && (
          <>
            <div className="fg">
              <div className="f">
                <label htmlFor="ed">Date</label>
                <input id="ed" type="date" value={expDate} onChange={(e) => setExpDate(e.target.value)} />
              </div>
              <div className="f">
                <label htmlFor="ec">Category</label>
                <select id="ec" value={expCat} onChange={(e) => setExpCat(e.target.value)}>
                  {[
                    'Shop Rent',
                    'Electricity',
                    'Salary',
                    'Material Purchase',
                    'Ink',
                    'Maintenance',
                    'Transport',
                    'Internet',
                    'Other',
                  ].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div className="f">
                <label htmlFor="ea">Amount (₹)</label>
                <input id="ea" type="number" value={expAmt} onChange={(e) => setExpAmt(e.target.value)} />
              </div>
              <div className="f">
                <label htmlFor="ep">Paid To</label>
                <input id="ep" value={expPaidTo} onChange={(e) => setExpPaidTo(e.target.value)} />
              </div>
              <div className="f">
                <label htmlFor="em">Payment Method</label>
                <select id="em" value={expMethod} onChange={(e) => setExpMethod(e.target.value)}>
                  {['Cash', 'UPI / GPay', 'Bank Transfer'].map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </div>
              <div className="f full">
                <label htmlFor="ex">Description</label>
                <textarea id="ex" value={expDesc} onChange={(e) => setExpDesc(e.target.value)} />
              </div>
            </div>
            <div className="acts">
              <button
                type="button"
                className="btn p"
                onClick={() =>
                  onSaveExpense({
                    date: expDate,
                    category: expCat,
                    amount: Number(expAmt) || 0,
                    paidto: expPaidTo,
                    method: expMethod,
                    description: expDesc,
                  })
                }
              >
                Save Expense
              </button>
            </div>
          </>
        )}

        {modal.type === 'product' && (
          <>
            <div className="fg">
              <div className="f">
                <label htmlFor="pn">Name</label>
                <input id="pn" value={pName} onChange={(e) => setPName(e.target.value)} />
              </div>
              <div className="f">
                <label htmlFor="pu">Unit</label>
                <select id="pu" value={pUnit} onChange={(e) => setPUnit(e.target.value)}>
                  {['Sq.ft', 'Piece', 'Fixed', 'Running Feet'].map((u) => (
                    <option key={u}>{u}</option>
                  ))}
                </select>
              </div>
              <div className="f">
                <label htmlFor="pr">Default Rate (₹)</label>
                <input
                  id="pr"
                  type="number"
                  value={pRate}
                  onChange={(e) => setPRate(e.target.value)}
                />
              </div>
            </div>
            <div className="acts">
              <button
                type="button"
                className="btn p"
                onClick={() => {
                  if (!pName.trim()) return onToast('Name required');
                  onSaveProduct({ name: pName.trim(), unit: pUnit, rate: Number(pRate) || 0 }, modal.idx);
                }}
              >
                Save
              </button>
            </div>
          </>
        )}

        {modal.type === 'design' && (
          <>
            <div className="fg">
              <div className="f">
                <label htmlFor="dn">File name</label>
                <input id="dn" value={dName} onChange={(e) => setDName(e.target.value)} />
              </div>
              <div className="f">
                <label htmlFor="dc">Customer</label>
                <input id="dc" list="clist_design" value={dCust} onChange={(e) => setDCust(e.target.value)} />
                <datalist id="clist_design">
                  {state.customers.map((c) => (
                    <option key={c.name} value={c.name} />
                  ))}
                </datalist>
              </div>
              <div className="f">
                <label htmlFor="dj">Job ID (optional)</label>
                <input id="dj" value={dJob} onChange={(e) => setDJob(e.target.value)} />
              </div>
              <div className="f">
                <label htmlFor="ds">Status</label>
                <select
                  id="ds"
                  value={dStat}
                  onChange={(e) => setDStat(e.target.value as QuoteStatus)}
                >
                  {(['Draft', 'Sent', 'Approved', 'Rejected'] as const).map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </div>
              <div className="f full">
                <label htmlFor="df_file">Artwork Image (Cloudinary · JPG, PNG, WebP, GIF up to 10 MB)</label>
                <div className="design-upload-box">
                  {dImageUrl ? (
                    <div className="design-upload-preview">
                      <img
                        src={getOptimizedCloudinaryUrl(dImageUrl, { width: 420, crop: 'limit' }) || dImageUrl}
                        alt={dName || 'Design preview'}
                      />
                      <div className="design-upload-meta">
                        <div>
                          <b>Uploaded Artwork</b>
                          {(dWidth > 0 || dFormat || dBytes > 0) && (
                            <small className="mut block">
                              {[
                                dWidth && dHeight ? `${dWidth} × ${dHeight}px` : '',
                                dFormat ? dFormat.toUpperCase() : '',
                                formatBytes(dBytes),
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </small>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <label className="btn s cursor-pointer">
                            {dUploading ? 'Uploading...' : 'Replace Image'}
                            <input
                              id="df_file"
                              type="file"
                              accept="image/jpeg,image/png,image/webp,image/gif"
                              className="hidden"
                              disabled={dUploading}
                              onChange={async (e) => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (!file) return;
                                setDUploadErr('');
                                setDUploadOk('');
                                setDUploading(true);
                                const prevTempPublicId =
                                  dPublicId && dPublicId !== existingDesign?.publicId ? dPublicId : '';
                                try {
                                  const uploaded = await uploadImageToCloudinary(file, 'designs');
                                  if (prevTempPublicId) {
                                    void deleteCloudinaryImage(prevTempPublicId);
                                  }
                                  if (!dName.trim()) setDName(file.name);
                                  setDImageUrl(uploaded.secureUrl);
                                  setDPublicId(uploaded.publicId);
                                  setDWidth(uploaded.width);
                                  setDHeight(uploaded.height);
                                  setDFormat(uploaded.format);
                                  setDBytes(uploaded.bytes);
                                  setDUploadOk('Artwork uploaded and optimized via Cloudinary.');
                                } catch (err) {
                                  setDUploadErr(
                                    err instanceof Error ? err.message : 'Artwork upload failed.',
                                  );
                                } finally {
                                  setDUploading(false);
                                }
                              }}
                            />
                          </label>
                          <button
                            type="button"
                            className="btn s d"
                            disabled={dUploading}
                            onClick={() => {
                              if (dPublicId && dPublicId !== existingDesign?.publicId) {
                                void deleteCloudinaryImage(dPublicId);
                              }
                              setDImageUrl('');
                              setDPublicId('');
                              setDWidth(0);
                              setDHeight(0);
                              setDFormat('');
                              setDBytes(0);
                              setDUploadOk('Image removed. Click Save to confirm.');
                              setDUploadErr('');
                            }}
                          >
                            Remove Image
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <label className="design-upload-drop">
                      <input
                        id="df_file"
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        className="hidden"
                        disabled={dUploading}
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          e.target.value = '';
                          if (!file) return;
                          setDUploadErr('');
                          setDUploadOk('');
                          setDUploading(true);
                          try {
                            const uploaded = await uploadImageToCloudinary(file, 'designs');
                            if (!dName.trim()) setDName(file.name);
                            setDImageUrl(uploaded.secureUrl);
                            setDPublicId(uploaded.publicId);
                            setDWidth(uploaded.width);
                            setDHeight(uploaded.height);
                            setDFormat(uploaded.format);
                            setDBytes(uploaded.bytes);
                            setDUploadOk('Artwork uploaded and optimized via Cloudinary.');
                          } catch (err) {
                            setDUploadErr(
                              err instanceof Error ? err.message : 'Artwork upload failed.',
                            );
                          } finally {
                            setDUploading(false);
                          }
                        }}
                      />
                      <span>
                        {dUploading
                          ? 'Uploading artwork to Cloudinary...'
                          : 'Click to upload artwork image (optional)'}
                      </span>
                      <small className="mut">
                        Signed upload · Auto-optimized delivery (f_auto, q_auto)
                      </small>
                    </label>
                  )}
                  {dUploadErr && <div className="aerr" style={{ textAlign: 'left', margin: '6px 0 0' }}>{dUploadErr}</div>}
                  {dUploadOk && <div className="text-xs font-semibold text-emerald-700 mt-1.5">{dUploadOk}</div>}
                </div>
              </div>
              <div className="f full">
                <label htmlFor="dt">Notes</label>
                <textarea id="dt" value={dNotes} onChange={(e) => setDNotes(e.target.value)} />
              </div>
            </div>
            <div className="acts">
              <button
                type="button"
                className="btn p"
                disabled={dUploading}
                onClick={() => {
                  if (!dName.trim()) return onToast('File name required');
                  const oldSavedPublicId = existingDesign?.publicId;
                  if (oldSavedPublicId && oldSavedPublicId !== dPublicId) {
                    void deleteCloudinaryImage(oldSavedPublicId);
                  }
                  onSaveDesign(
                    {
                      name: dName.trim(),
                      customer: dCust.trim(),
                      job: dJob.trim(),
                      status: dStat,
                      notes: dNotes.trim(),
                      imageUrl: dImageUrl || undefined,
                      publicId: dPublicId || undefined,
                      imageWidth: dWidth || undefined,
                      imageHeight: dHeight || undefined,
                      imageFormat: dFormat || undefined,
                      bytes: dBytes || undefined,
                    },
                    existingDesign?.id,
                  );
                }}
              >
                {dUploading ? 'Uploading...' : existingDesign ? 'Update Design' : 'Save'}
              </button>
            </div>
          </>
        )}

        {modal.type === 'purchase' && (
          <>
            <div className="fg">
              <div className="f">
                <label htmlFor="ud">Date</label>
                <input id="ud" type="date" value={uDate} onChange={(e) => setUDate(e.target.value)} />
              </div>
              <div className="f">
                <label htmlFor="us">Supplier</label>
                <input id="us" value={uSupp} onChange={(e) => setUSupp(e.target.value)} />
              </div>
              <div className="f">
                <label htmlFor="ui">Item</label>
                <input id="ui" list="sl" value={uItem} onChange={(e) => setUItem(e.target.value)} />
                <datalist id="sl">
                  {state.stock.map((s) => (
                    <option key={s.name} value={s.name} />
                  ))}
                </datalist>
              </div>
              <div className="f">
                <label htmlFor="uu">Unit (Rolls / Ltr / Pcs)</label>
                <input id="uu" value={uUnit} onChange={(e) => setUUnit(e.target.value)} />
              </div>
              <div className="f">
                <label htmlFor="uq">Quantity</label>
                <input id="uq" type="number" value={uQty} onChange={(e) => setUQty(e.target.value)} />
              </div>
              <div className="f">
                <label htmlFor="ur">Rate (₹)</label>
                <input id="ur" type="number" value={uRate} onChange={(e) => setURate(e.target.value)} />
              </div>
              <div className="f">
                <label htmlFor="up">Paid now (₹)</label>
                <input id="up" type="number" value={uPaid} onChange={(e) => setUPaid(e.target.value)} />
              </div>
            </div>
            <div className="acts">
              <button
                type="button"
                className="btn p"
                onClick={() => {
                  const qty = Number(uQty) || 0;
                  if (!uItem.trim() || !qty) return onToast('Item and quantity required');
                  onSavePurchase({
                    date: uDate,
                    supplier: uSupp,
                    item: uItem.trim(),
                    unit: uUnit,
                    qty,
                    rate: Number(uRate) || 0,
                    paid: Number(uPaid) || 0,
                  });
                }}
              >
                Save Purchase
              </button>
            </div>
          </>
        )}

        {modal.type === 'stock' && (
          <>
            <div className="fg">
              <div className="f">
                <label htmlFor="kn">Item</label>
                <input id="kn" value={kName} onChange={(e) => setKName(e.target.value)} />
              </div>
              <div className="f">
                <label htmlFor="ku">Unit</label>
                <input id="ku" value={kUnit} onChange={(e) => setKUnit(e.target.value)} />
              </div>
              <div className="f">
                <label htmlFor="kq">Quantity</label>
                <input id="kq" type="number" value={kQty} onChange={(e) => setKQty(e.target.value)} />
              </div>
              <div className="f">
                <label htmlFor="km">Minimum level</label>
                <input id="km" type="number" value={kMin} onChange={(e) => setKMin(e.target.value)} />
              </div>
            </div>
            <div className="acts">
              <button
                type="button"
                className="btn p"
                onClick={() => {
                  if (!kName.trim()) return onToast('Name required');
                  onSaveStock(
                    {
                      name: kName.trim(),
                      unit: kUnit,
                      qty: Number(kQty) || 0,
                      min: Number(kMin) || 0,
                    },
                    modal.idx,
                  );
                }}
              >
                Save
              </button>
            </div>
          </>
        )}

        {modal.type === 'staff' && (
          <>
            <div className="fg">
              <div className="f">
                <label htmlFor="sn">Name</label>
                <input id="sn" value={sName} onChange={(e) => setSName(e.target.value)} />
              </div>
              <div className="f">
                <label htmlFor="sr">Role</label>
                <input id="sr" value={sRole} onChange={(e) => setSRole(e.target.value)} />
              </div>
              <div className="f">
                <label htmlFor="sp">Mobile</label>
                <input id="sp" value={sPhone} onChange={(e) => setSPhone(e.target.value)} />
              </div>
              <div className="f">
                <label htmlFor="ss">Monthly Salary (₹)</label>
                <input
                  id="ss"
                  type="number"
                  value={sSalary}
                  onChange={(e) => setSSalary(e.target.value)}
                />
              </div>
              <div className="f">
                <label htmlFor="sj">Joining Date (Monthly Salary Date)</label>
                <input
                  id="sj"
                  type="date"
                  value={sJoined}
                  onChange={(e) => setSJoined(e.target.value)}
                />
                {parseYmd(sJoined) && (
                  <small className="mut">
                    Admin gets notified on the {dayOrdinal(parseYmd(sJoined)!.day)} of every month
                  </small>
                )}
              </div>
              <div className="f">
                <label htmlFor="sl">
                  {existingStaff?.login
                    ? 'Login PIN (leave blank to keep current)'
                    : 'Login PIN (4–6 digits, optional)'}
                </label>
                <input
                  id="sl"
                  type="password"
                  value={sPin}
                  onChange={(e) => setSPin(e.target.value)}
                />
              </div>
              <div className="f full">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    style={{ width: 'auto' }}
                    checked={sCanEdit}
                    onChange={(e) => setSCanEdit(e.target.checked)}
                  />
                  Allow Edit / Delete access (admin approval)
                </label>
              </div>
            </div>
            <div className="aerr" style={{ textAlign: 'left' }}>
              {sErr}
            </div>
            <div className="acts">
              <button
                type="button"
                className="btn p"
                onClick={async () => {
                  const nm = sName.trim();
                  if (!nm) return onToast('Name required');
                  if (
                    state.staff.some(
                      (x, k) => k !== modal.idx && x.name.toLowerCase() === nm.toLowerCase(),
                    )
                  ) {
                    return onToast('Same name already exists');
                  }
                  const updated: StaffMember = {
                    ...(existingStaff || { id: Date.now() }),
                    name: nm,
                    role: sRole,
                    phone: sPhone,
                    salary: Number(sSalary) || 0,
                    joined: sJoined,
                    canEdit: sCanEdit,
                  };
                  if (sPin) {
                    if (!/^\d{4,6}$/.test(sPin)) {
                      setSErr('Login PIN must be 4 to 6 digits');
                      return;
                    }
                    const salt = Math.random().toString(36).slice(2);
                    updated.login = { salt, hash: await hashPin(sPin, salt) };
                  }
                  if (updated.canEdit) updated.req = false;
                  onSaveStaff(updated, modal.idx);
                }}
              >
                Save
              </button>
            </div>
          </>
        )}

        {modal.type === 'changePin' && (
          <>
            <div className="fg">
              {getAuth() && (
                <div className="f full">
                  <label htmlFor="cp0">Current PIN</label>
                  <input
                    id="cp0"
                    type="password"
                    value={cp0}
                    onChange={(e) => setCp0(e.target.value)}
                  />
                </div>
              )}
              <div className="f">
                <label htmlFor="cp1">New PIN (4–6 digits)</label>
                <input
                  id="cp1"
                  type="password"
                  value={cp1}
                  onChange={(e) => setCp1(e.target.value)}
                />
              </div>
              <div className="f">
                <label htmlFor="cp2">Confirm New PIN</label>
                <input
                  id="cp2"
                  type="password"
                  value={cp2}
                  onChange={(e) => setCp2(e.target.value)}
                />
              </div>
            </div>
            <div className="aerr">{cpErr}</div>
            <div className="acts">
              <button
                type="button"
                className="btn p"
                onClick={async () => {
                  const a = getAuth();
                  if (a && (await hashPin(cp0, a.salt)) !== a.hash) {
                    setCpErr('Current PIN is wrong');
                    return;
                  }
                  if (!/^\d{4,6}$/.test(cp1)) {
                    setCpErr('New PIN must be 4 to 6 digits');
                    return;
                  }
                  if (cp1 !== cp2) {
                    setCpErr('PINs do not match');
                    return;
                  }
                  const salt = Math.random().toString(36).slice(2);
                  saveAuth({
                    name: a?.name || state.settings.owner || 'Admin',
                    salt,
                    hash: await hashPin(cp1, salt),
                  });
                  onClose();
                  onToast(a ? 'PIN updated' : 'Terminal PIN enabled');
                }}
              >
                {getAuth() ? 'Update PIN' : 'Set Terminal PIN'}
              </button>
            </div>
          </>
        )}

        {modal.type === 'notifications' && (
          <NotificationsBody state={state} curUser={curUser} isAdmin={isAdmin} />
        )}
      </div>
    </div>
  );
};

const NotificationsBody: React.FC<{ state: AppState; curUser: string; isAdmin: boolean }> = ({
  state,
  curUser,
  isAdmin,
}) => {
  const alertsBase: string[] = [];
  if (isAdmin) {
    state.staff
      .filter((s) => s.req && !s.canEdit)
      .forEach((s) => alertsBase.push(`Edit access request: ${s.name} (Staff Management → Approve)`));
  }
  state.invoices
    .filter((i) => i.balance > 0)
    .slice(-3)
    .forEach((i) => alertsBase.push(`Payment due: ${i.id} ${i.customer} – ${money(i.balance)}`));
  state.jobs
    .filter((j) => j.due && j.due <= today() && !['Delivered', 'Cancelled'].includes(j.status))
    .slice(0, 3)
    .forEach((j) => alertsBase.push(`Job due: ${j.id} ${j.title}`));
  state.stock
    .filter((s) => s.qty <= s.min)
    .forEach((s) => alertsBase.push(`Low stock: ${s.name} (${s.qty} ${s.unit})`));

  const allNotifs = (state.notifs || [])
    .filter((n) => n.to !== 'admin' || isAdmin)
    .slice(0, 30);
  const salaryNotifs = isAdmin
    ? allNotifs.filter((n) => n.kind === 'salary' || Boolean(n.salaryKey))
    : [];
  const otherNotifs = allNotifs.filter((n) => n.kind !== 'salary' && !n.salaryKey);

  const fmtTime = (ts: string) =>
    `${fmtD(ts.slice(0, 10))} ${new Date(ts).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    })}`;

  if (!allNotifs.length && !alertsBase.length) {
    return (
      <div className="empty">
        <Icon name="okc" inline /> All clear
      </div>
    );
  }

  return (
    <>
      {salaryNotifs.length > 0 && (
        <>
          <div className="ct" style={{ margin: '0 0 6px' }}>
            Monthly Salary Alerts (Admin)
          </div>
          {salaryNotifs.map((n) => (
            <p
              key={n.id}
              data-testid="salary-admin-notif"
              style={{
                padding: '9px 10px',
                borderRadius: 10,
                background: '#fff7ed',
                border: '1px solid #fed7aa',
                margin: '0 0 8px',
                fontWeight: n.seen?.[curUser] ? 500 : 700,
              }}
            >
              {!n.seen?.[curUser] && <i className="ndot" />}
              <Icon name="rupee" inline className="ni2" /> {n.text}
              <br />
              <small className="mut">{fmtTime(n.ts)}</small>
            </p>
          ))}
        </>
      )}
      {otherNotifs.length > 0 && (
        <>
          <div className="ct" style={{ margin: salaryNotifs.length ? '14px 0 6px' : '0 0 6px' }}>
            Staff activity
          </div>
          {otherNotifs.map((n) => (
            <p
              key={n.id}
              style={{
                padding: '8px 0',
                borderBottom: '1px solid #eee',
                margin: 0,
                fontWeight: n.seen?.[curUser] ? 400 : 600,
              }}
            >
              {!n.seen?.[curUser] && <i className="ndot" />}
              <Icon
                name={/wrong password/.test(n.text) ? 'warn' : 'bell'}
                inline
                className="ni2"
              />{' '}
              {n.text.replace(/^⚠\s*/, '')}
              <br />
              <small className="mut">{fmtTime(n.ts)}</small>
            </p>
          ))}
        </>
      )}
      {alertsBase.length > 0 && (
        <>
          <div className="ct" style={{ margin: '14px 0 6px' }}>
            Alerts
          </div>
          {alertsBase.map((a, idx) => (
            <p key={idx} style={{ padding: '8px 0', borderBottom: '1px solid #eee', margin: 0 }}>
              {a}
            </p>
          ))}
        </>
      )}
    </>
  );
};
