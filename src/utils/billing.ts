import type { AppState, Invoice, InvoiceItem } from '../types/billing.ts';

export const STAGES = [
  'Pending',
  'Designing',
  'Printing',
  'Finishing',
  'Completed',
  'Ready',
  'Delivered',
  'Cancelled',
] as const;

export function money(n: number | undefined | null): string {
  return '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

export function pad(n: number | string, l = 5): string {
  return String(n).padStart(l, '0');
}

export function ymd(d: Date | string): string {
  const dt = d instanceof Date ? d : new Date(d);
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1, 2)}-${pad(dt.getDate(), 2)}`;
}

export function today(): string {
  return ymd(new Date());
}

export function dayAgo(n: number): Date {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d;
}

export function fmtD(s: string | undefined): string {
  if (!s) return '-';
  const dt = new Date(s);
  if (Number.isNaN(dt.getTime())) return s;
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function sum<T>(arr: T[], fn: (item: T) => number): number {
  return arr.reduce((acc, item) => acc + fn(item), 0);
}

export function advOf(inv: Pick<Invoice, 'advance' | 'paid'>): number {
  return inv.advance != null ? inv.advance : inv.paid;
}

export function istatus(inv: Pick<Invoice, 'balance'>): 'Paid' | 'Pending' {
  return inv.balance <= 0 ? 'Paid' : 'Pending';
}

export function inWords(n: number): string {
  let num = Math.round(n);
  if (num === 0) return 'Zero';
  const a = [
    '',
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
    'Thirteen',
    'Fourteen',
    'Fifteen',
    'Sixteen',
    'Seventeen',
    'Eighteen',
    'Nineteen',
  ];
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (x: number) => (x < 20 ? a[x] : b[Math.floor(x / 10)] + (x % 10 ? ' ' + a[x % 10] : ''));
  const three = (x: number) =>
    (x > 99 ? a[Math.floor(x / 100)] + ' Hundred' + (x % 100 ? ' ' : '') : '') +
    (x % 100 ? two(x % 100) : '');

  let s = '';
  const cr = Math.floor(num / 1e7);
  num %= 1e7;
  const lk = Math.floor(num / 1e5);
  num %= 1e5;
  const th = Math.floor(num / 1e3);
  num %= 1e3;
  if (cr) s += three(cr) + ' Crore ';
  if (lk) s += two(lk) + ' Lakh ';
  if (th) s += two(th) + ' Thousand ';
  if (num) s += three(num);
  return s.trim();
}

export function calcItemRow(item: {
  unit?: string;
  width?: number | string;
  height?: number | string;
  qty?: number | string;
  rate?: number | string;
}): Omit<InvoiceItem, 'name'> {
  const unit = item.unit || 'Sq.ft';
  const w = Number(item.width) || 0;
  const h = Number(item.height) || 0;
  const q = Math.max(1, Number(item.qty) || 1);
  const rt = Number(item.rate) || 0;
  const area = unit === 'Sq.ft' ? w * h * q : 0;
  const amount = unit === 'Sq.ft' ? area * rt : q * rt;
  return { unit, width: w, height: h, qty: q, rate: rt, area, amount };
}

export function calcBillSummary(
  items: Pick<InvoiceItem, 'area' | 'amount'>[],
  discountInput: number,
  chargesInput: number,
  paidInput: number,
) {
  const sub = sum(items, (it) => it.amount || 0);
  const area = sum(items, (it) => it.area || 0);
  const d = Math.max(0, Number(discountInput) || 0);
  const ch = Math.max(0, Number(chargesInput) || 0);
  const tot = Math.max(0, sub - d + ch);
  const paid = Math.min(Math.max(0, Number(paidInput) || 0), tot);
  return {
    sub,
    area,
    d,
    ch,
    tot,
    paid,
    bal: Math.max(0, tot - paid),
  };
}

export function nid<T extends { id: string }>(arr: T[], pre: string): string {
  let m = 0;
  arr.forEach((x) => {
    const n = parseInt(String(x.id).split('-').pop() || '0', 10);
    if (n > m) m = n;
  });
  return `${pre}-${pad(m + 1, 4)}`;
}

export function applyInvoicePayment(
  inv: Invoice,
  amountReceived: number,
  extraDiscount = 0,
): { appliedAmount: number; appliedDiscount: number; newPaid: number; newBalance: number; newTotal: number } {
  const balance = Math.max(0, inv.balance);
  const d = Math.min(Math.max(0, extraDiscount || 0), balance);
  const a = Math.min(Math.max(0, amountReceived || 0), Math.max(0, balance - d));
  const newTotal = Math.max(0, inv.total - d);
  const newPaid = inv.paid + a;
  const newBalance = Math.max(0, balance - d - a);
  return {
    appliedAmount: a,
    appliedDiscount: d,
    newPaid,
    newBalance,
    newTotal,
  };
}

export function niceMax(m: number): number {
  if (m <= 0) return 1000;
  const p = Math.pow(10, Math.floor(Math.log10(m / 5)));
  for (const f of [1, 2, 2.5, 5, 10]) {
    if (f * p * 5 >= m) return f * p * 5;
  }
  return m;
}

export function kfmt(v: number): string {
  return v >= 1000 ? v / 1000 + 'K' : String(v);
}

export function periodRange(p: 'Daily' | 'Weekly' | 'Monthly' | 'Yearly') {
  const n = new Date();
  const t = ymd(n);
  if (p === 'Daily') {
    return { a: t, b: t, pa: ymd(dayAgo(1)), pb: ymd(dayAgo(1)), pre: "Today's", vs: 'yesterday' };
  }
  if (p === 'Weekly') {
    const off = (n.getDay() + 6) % 7;
    const a = new Date(n);
    a.setDate(n.getDate() - off);
    const pa = new Date(a);
    pa.setDate(a.getDate() - 7);
    const pb = new Date(n);
    pb.setDate(n.getDate() - 7);
    return { a: ymd(a), b: t, pa: ymd(pa), pb: ymd(pb), pre: "This Week's", vs: 'last week (same days)' };
  }
  if (p === 'Monthly') {
    const a = new Date(n.getFullYear(), n.getMonth(), 1);
    const pa = new Date(n.getFullYear(), n.getMonth() - 1, 1);
    const last = new Date(n.getFullYear(), n.getMonth(), 0).getDate();
    const pb = new Date(n.getFullYear(), n.getMonth() - 1, Math.min(n.getDate(), last));
    return { a: ymd(a), b: t, pa: ymd(pa), pb: ymd(pb), pre: "This Month's", vs: 'last month (same days)' };
  }
  const a = new Date(n.getFullYear(), 0, 1);
  const pa = new Date(n.getFullYear() - 1, 0, 1);
  const pb = new Date(n.getFullYear() - 1, n.getMonth(), n.getDate());
  return { a: ymd(a), b: t, pa: ymd(pa), pb: ymd(pb), pre: "This Year's", vs: 'last year (same days)' };
}

export function rangeStats(S: AppState, a: string, b: string) {
  const inR = (x: string) => x >= a && x <= b;
  const inv = S.invoices.filter((i) => inR(i.date) && i.status !== 'Cancelled');
  const sales = sum(inv, (i) => i.total);
  const col = sum(
    S.payments.filter((p) => inR(p.date)),
    (p) => p.amount,
  );
  const pend = sum(inv, (i) => i.balance);
  const ex =
    sum(
      S.expenses.filter((e) => inR(e.date)),
      (e) => e.amount,
    ) +
    sum(
      S.purchases.filter((e) => inR(e.date)),
      (e) => e.paid || 0,
    );
  const orders = S.jobs.filter((j) => inR(j.created)).length;
  return { sales, col, pend, orders, profit: sales - ex };
}
