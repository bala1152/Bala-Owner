import React, { useEffect, useState } from 'react';
import type { Customer, Invoice, InvoiceItem, Product } from '../types/billing.ts';
import { advOf, calcBillSummary, calcItemRow, money, pad, today } from '../utils/billing.ts';
import { Icon } from './Icon.tsx';

export interface BillPrefill {
  customer?: string;
  phone?: string;
  item?: Partial<InvoiceItem>;
  edit?: Invoice;
}

interface NewBillRow {
  key: number;
  name: string;
  unit: string;
  width: string;
  height: string;
  qty: string;
  rate: string;
}

interface NewBillPageProps {
  prefill: BillPrefill | null;
  customers: Customer[];
  products: Product[];
  prefix: string;
  nextNo: number;
  onSave: (payload: {
    editId: string | null;
    customer: string;
    phone: string;
    address: string;
    date: string;
    delivery: string;
    items: InvoiceItem[];
    discount: number;
    charges: number;
    paid: number;
    method: string;
    makeJob: boolean;
    printAfter: boolean;
  }) => void;
  onCancelEdit: () => void;
  onToast: (msg: string) => void;
}

let rowSeq = 1;

function makeRow(it?: Partial<InvoiceItem>): NewBillRow {
  return {
    key: rowSeq++,
    name: it?.name || '',
    unit: it?.unit || '',
    width: it?.width ? String(it.width) : '',
    height: it?.height ? String(it.height) : '',
    qty: it?.qty ? String(it.qty) : '1',
    rate: it?.rate ? String(it.rate) : '',
  };
}

export const NewBillPage: React.FC<NewBillPageProps> = ({
  prefill,
  customers,
  products,
  prefix,
  nextNo,
  onSave,
  onCancelEdit,
  onToast,
}) => {
  const ed = prefill?.edit || null;
  const isEdit = Boolean(ed);

  const [customer, setCustomer] = useState(prefill?.customer || ed?.customer || '');
  const [phone, setPhone] = useState(prefill?.phone || ed?.phone || '');
  const [date, setDate] = useState(ed?.date || today());
  const [delivery, setDelivery] = useState(ed?.delivery || '');
  const [address, setAddress] = useState(ed?.address || '');
  const [rows, setRows] = useState<NewBillRow[]>(() => {
    if (ed && ed.items.length > 0) return ed.items.map(makeRow);
    return [makeRow(prefill?.item)];
  });
  const [discount, setDiscount] = useState(ed ? String(ed.discount) : '0');
  const [charges, setCharges] = useState(ed ? String(ed.charges) : '0');
  const [method, setMethod] = useState(ed?.method || 'UPI / GPay');
  const [paid, setPaid] = useState(ed ? String(advOf(ed)) : '0');
  const [makeJob, setMakeJob] = useState(!isEdit);

  useEffect(() => {
    const e = prefill?.edit || null;
    setCustomer(prefill?.customer || e?.customer || '');
    setPhone(prefill?.phone || e?.phone || '');
    setDate(e?.date || today());
    setDelivery(e?.delivery || '');
    setAddress(e?.address || '');
    setRows(e && e.items.length > 0 ? e.items.map(makeRow) : [makeRow(prefill?.item)]);
    setDiscount(e ? String(e.discount) : '0');
    setCharges(e ? String(e.charges) : '0');
    setMethod(e?.method || 'UPI / GPay');
    setPaid(e ? String(advOf(e)) : '0');
    setMakeJob(!e);
  }, [prefill]);

  const computedRows = rows.map((r) => ({
    row: r,
    calc: calcItemRow({
      unit: r.unit || 'Sq.ft',
      width: r.width,
      height: r.height,
      qty: r.qty,
      rate: r.rate,
    }),
  }));

  const summary = calcBillSummary(
    computedRows.map((x) => x.calc),
    Number(discount) || 0,
    Number(charges) || 0,
    Number(paid) || 0,
  );

  const handleCustomerChange = (val: string) => {
    setCustomer(val);
    const match = customers.find((c) => c.name.toLowerCase() === val.toLowerCase());
    if (match) {
      setPhone(match.phone || '');
      setAddress(match.address || '');
    }
  };

  const handleRowNameChange = (idx: number, val: string) => {
    const prod = products.find((p) => p.name.toLowerCase() === val.toLowerCase());
    setRows((prev) =>
      prev.map((r, i) => {
        if (i !== idx) return r;
        if (prod) {
          return { ...r, name: val, rate: String(prod.rate), unit: prod.unit };
        }
        return { ...r, name: val };
      }),
    );
  };

  const updateRowField = (idx: number, field: keyof NewBillRow, val: string) => {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, [field]: val } : r)));
  };

  const handleSave = (printAfter: boolean) => {
    const items: InvoiceItem[] = [];
    computedRows.forEach(({ row, calc }) => {
      if (row.name.trim() || calc.rate) {
        items.push({
          name: row.name.trim() || 'Service',
          width: calc.width,
          height: calc.height,
          qty: calc.qty,
          area: calc.area,
          rate: calc.rate,
          amount: calc.amount,
          unit: calc.unit,
        });
      }
    });
    if (!items.length) {
      onToast('Add at least one bill item');
      return;
    }

    onSave({
      editId: ed ? ed.id : null,
      customer: customer.trim() || 'Walk-in Customer',
      phone,
      address,
      date: date || today(),
      delivery,
      items,
      discount: summary.d,
      charges: summary.ch,
      paid: summary.paid,
      method,
      makeJob,
      printAfter,
    });
  };

  const handleClear = () => {
    if (isEdit) {
      onCancelEdit();
      return;
    }
    setCustomer('');
    setPhone('');
    setDate(today());
    setDelivery('');
    setAddress('');
    setRows([makeRow()]);
    setDiscount('0');
    setCharges('0');
    setMethod('UPI / GPay');
    setPaid('0');
    setMakeJob(true);
  };

  return (
    <>
      <div className="sh">
        <div>
          <h2>{isEdit ? `Edit Invoice ${ed?.id}` : 'Create Invoice'}</h2>
          <p>
            {isEdit
              ? 'Admin edit · changes update totals, payments and print bill'
              : 'Non-GST billing · width × height auto-calculates in sq.ft'}
          </p>
        </div>
      </div>

      <div className="bl">
        <div className="card">
          <div className="fg">
            <div className="f">
              <label htmlFor="bcust">Customer Name</label>
              <input
                id="bcust"
                list="clist"
                placeholder="Customer / walk-in"
                value={customer}
                onChange={(e) => handleCustomerChange(e.target.value)}
              />
            </div>
            <div className="f">
              <label htmlFor="bphone">Mobile Number</label>
              <input
                id="bphone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </div>
            <div className="f">
              <label htmlFor="bdate">Invoice Date</label>
              <input
                id="bdate"
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
            <div className="f">
              <label htmlFor="bdel">Delivery Date</label>
              <input
                id="bdel"
                type="date"
                value={delivery}
                onChange={(e) => setDelivery(e.target.value)}
              />
            </div>
            <div className="f full">
              <label htmlFor="baddr">Customer Address (optional)</label>
              <input
                id="baddr"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
            </div>
          </div>

          <datalist id="clist">
            {customers.map((c) => (
              <option key={c.name} value={c.name} />
            ))}
          </datalist>
          <datalist id="plist">
            {products.map((p) => (
              <option key={p.name} value={p.name} />
            ))}
          </datalist>

          <div className="ct" style={{ marginTop: 20 }}>
            Items &amp; Dimensions
          </div>
          <div className="ir ihead">
            <span>Item</span>
            <span>Width (ft)</span>
            <span>Height (ft)</span>
            <span>Qty</span>
            <span>Rate</span>
            <span>Amount</span>
            <span />
          </div>

          <div id="items">
            {computedRows.map(({ row, calc }, idx) => {
              const fixed = Boolean(row.unit && row.unit !== 'Sq.ft');
              return (
                <div className="ir" key={row.key}>
                  <input
                    className="iname"
                    list="plist"
                    aria-label={`Item ${idx + 1} name`}
                    placeholder="Item / service"
                    value={row.name}
                    onChange={(e) => handleRowNameChange(idx, e.target.value)}
                  />
                  <input
                    className="w"
                    type="number"
                    step=".01"
                    aria-label={`Item ${idx + 1} width`}
                    placeholder="Width ft"
                    disabled={fixed}
                    value={row.width}
                    onChange={(e) => updateRowField(idx, 'width', e.target.value)}
                  />
                  <input
                    className="h"
                    type="number"
                    step=".01"
                    aria-label={`Item ${idx + 1} height`}
                    placeholder="Height ft"
                    disabled={fixed}
                    value={row.height}
                    onChange={(e) => updateRowField(idx, 'height', e.target.value)}
                  />
                  <input
                    className="q"
                    type="number"
                    min="1"
                    aria-label={`Item ${idx + 1} quantity`}
                    value={row.qty}
                    onChange={(e) => updateRowField(idx, 'qty', e.target.value)}
                  />
                  <input
                    className="rt"
                    type="number"
                    step=".01"
                    aria-label={`Item ${idx + 1} rate`}
                    placeholder="Rate"
                    value={row.rate}
                    onChange={(e) => updateRowField(idx, 'rate', e.target.value)}
                  />
                  <input
                    className="amt"
                    readOnly
                    aria-label={`Item ${idx + 1} amount`}
                    value={money(calc.amount)}
                  />
                  <button
                    type="button"
                    className="btn d s"
                    aria-label={`Remove item ${idx + 1}`}
                    onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                  >
                    <Icon name="x" inline className="o" />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="acts">
            <button
              type="button"
              className="btn"
              onClick={() => setRows((prev) => [...prev, makeRow()])}
            >
              <Icon name="plus" inline /> Add Item
            </button>
          </div>

          <div className="fg" style={{ marginTop: 18 }}>
            <div className="f">
              <label htmlFor="discount">Discount (₹)</label>
              <input
                id="discount"
                type="number"
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
              />
            </div>
            <div className="f">
              <label htmlFor="charges">Additional Charges (₹)</label>
              <input
                id="charges"
                type="number"
                value={charges}
                onChange={(e) => setCharges(e.target.value)}
              />
            </div>
            <div className="f">
              <label htmlFor="pm">Payment Method</label>
              <select id="pm" value={method} onChange={(e) => setMethod(e.target.value)}>
                {['UPI / GPay', 'Cash', 'Bank Transfer', 'Card', 'Multiple'].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </div>
            <div className="f">
              <label htmlFor="paid">Advance Payment (₹)</label>
              <input
                id="paid"
                type="number"
                value={paid}
                onChange={(e) => setPaid(e.target.value)}
              />
            </div>
          </div>

          {!isEdit && (
            <label className="mt-3.5 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={makeJob}
                onChange={(e) => setMakeJob(e.target.checked)}
              />
              Also create a Job Order for this bill
            </label>
          )}
        </div>

        <div className="card" style={{ alignSelf: 'start', position: 'sticky', top: 84 }}>
          <div className="ct">
            Bill Summary <i>{isEdit ? ed?.id : `${prefix}-${pad(nextNo)}`}</i>
          </div>
          <div className="tot">
            <span>Area Total</span>
            <b>{summary.area.toFixed(2)} sq.ft</b>
          </div>
          <div className="tot">
            <span>Subtotal</span>
            <b>{money(summary.sub)}</b>
          </div>
          <div className="tot">
            <span>Discount</span>
            <b>- {money(summary.d)}</b>
          </div>
          <div className="tot">
            <span>Additional Charges</span>
            <b>{money(summary.ch)}</b>
          </div>
          <div className="tot g">
            <span>Grand Total</span>
            <b>{money(summary.tot)}</b>
          </div>
          <div className="tot">
            <span>Advance Paid</span>
            <b>{money(summary.paid)}</b>
          </div>
          <div className="tot">
            <span>Balance</span>
            <b style={{ color: summary.bal > 0 ? '#d6204a' : '#14873f' }}>
              {money(summary.bal)}
            </b>
          </div>

          {summary.bal > 0 && (
            <div className="mt-3 rounded-lg border border-orange-200 bg-orange-50 px-3 py-2 text-xs text-orange-800">
              Sakthi digital UPI QR for <b>{money(summary.bal)}</b> will appear automatically on
              this Balance Due bill.
            </div>
          )}

          <div className="acts">
            <button type="button" className="btn p" onClick={() => handleSave(false)}>
              {isEdit ? 'Update Invoice' : 'Save Invoice'}
            </button>
            <button type="button" className="btn" onClick={() => handleSave(true)}>
              {isEdit ? 'Update & Print' : 'Save & Print'}
            </button>
            <button type="button" className="btn" onClick={handleClear}>
              {isEdit ? 'Cancel' : 'Clear'}
            </button>
          </div>
        </div>
      </div>
    </>
  );
};
