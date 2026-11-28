import type {
  AppState,
  AuthRecord,
  Invoice,
  JobOrder,
  JobStage,
  Payment,
  Product,
  TrashEntry,
  TrashRemovalItem,
} from '../types/billing.ts';
import { dayAgo, pad, today, ymd } from './billing.ts';
import { DEFAULT_UPI_CONFIG } from './upi.ts';

export const STORAGE_KEY = 'sakthiFlex_v2';
export const AUTH_KEY = 'sakthiFlex_auth';
export const SESSION_IN_KEY = 'sakthiIn';
export const SESSION_USER_KEY = 'sakthiUser';
export const FAILS_KEY = 'sakthiFails';

export const ASSET_IMAGES = {
  bannerBg: '/assets/shop/img_1_d93fc753.jpeg',
  sheetBottom: '/assets/shop/img_2_87ec5824.jpeg',
  sheetWatermark: '/assets/shop/img_3_644ee45a.jpeg',
  logo: '/assets/shop/img_4_44257e08.jpeg',
  promo: '/assets/shop/img_5_d955c334.jpeg',
  jobArt: '/assets/shop/img_6_923cd538.jpeg',
} as const;

const MC: Product = { name: 'Multicolour', rate: 30, unit: 'Sq.ft' };

function rng(seedVal: number) {
  let a = seedVal;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createSeedState(): AppState {
  const R = rng(7);
  const now = new Date();
  const P: Product[] = [
    { name: 'Normal Flex', rate: 15, unit: 'Sq.ft' },
    { name: 'Star Flex', rate: 20, unit: 'Sq.ft' },
    { name: 'Backlit Flex', rate: 35, unit: 'Sq.ft' },
    { name: 'Vinyl Printing', rate: 25, unit: 'Sq.ft' },
    { name: 'Sunboard Printing', rate: 45, unit: 'Sq.ft' },
    { name: 'Visiting Cards (100 Pcs)', rate: 250, unit: 'Piece' },
    { name: 'Designing Charges', rate: 250, unit: 'Fixed' },
    { name: 'Flex Stand Fixing', rate: 600, unit: 'Fixed' },
  ];
  const C: [string, string, string][] = [
    ['Karur Motors', '9843012345', 'Kulithalai Main Road'],
    ['Sri Amman Stores', '9788123456', 'Bus Stand, Kulithalai'],
    ['KLT Traders', '9942011223', 'Market Street'],
    ['Bharathi Agency', '9600147852', 'Sungagate'],
    ['Vetrivel Construction', '9894456123', 'Karur Road'],
    ['Annai Textiles', '9786541230', 'Kulithalai'],
    ['Sri Murugan Jewellers', '9790112233', 'Temple Street'],
    ['Kavin Electricals', '9884225566', 'Trichy Road'],
    ['Priya Bakery', '9751663322', 'Sungagate'],
    ['Selvam Hardware', '9962558844', 'Karur'],
  ];

  const inv: Invoice[] = [];
  const pay: Payment[] = [];

  const mk = (no: number, date: string, ts: Date, cust: string, amount: number, paid: number) => {
    const c = C.find((x) => x[0] === cust) || ['Walk-in Customer', '', ''];
    const width = Math.round((amount / 15 / 4) * 100) / 100;
    const it = [
      {
        name: 'Normal Flex',
        width,
        height: 4,
        qty: 1,
        area: width * 4,
        rate: 15,
        amount,
        unit: 'Sq.ft',
      },
    ];
    const i: Invoice = {
      id: 'S.No-' + pad(no),
      no,
      date,
      ts: ts.toISOString(),
      customer: cust,
      phone: c[1],
      address: c[2],
      items: it,
      subtotal: amount,
      discount: 0,
      charges: 0,
      total: amount,
      paid,
      balance: amount - paid,
      method: 'UPI / GPay',
    };
    inv.push(i);
    if (paid > 0) {
      pay.push({
        id: 'PAY-' + pad(pay.length + 1, 4),
        date,
        ts: i.ts,
        invoice: i.id,
        customer: cust,
        amount: paid,
        method: i.method,
        by: '@admin',
      });
    }
    return i;
  };

  for (let n = 1; n <= 147; n++) {
    let d: number;
    if (n > 91) d = Math.floor((147 - n) / 4) + 1;
    else d = 14 + Math.floor(((91 - n) / 91) * 320);
    const dt = dayAgo(d + 1);
    dt.setHours(10 + Math.floor(R() * 9), Math.floor(R() * 60));
    const amt = Math.round((800 + R() * 9000) / 50) * 50;
    const full = R() > 0.22;
    mk(n, ymd(dt), dt, C[Math.floor(R() * C.length)][0], amt, full ? amt : Math.round((amt * 0.5) / 50) * 50);
  }

  const h = (n: number) => {
    const d = new Date(now);
    d.setHours(Math.max(0, d.getHours() - n), 10);
    return d;
  };
  const yd = dayAgo(1);
  yd.setHours(11, 20);
  const yd2 = dayAgo(1);
  yd2.setHours(15, 40);

  mk(148, ymd(yd), yd, 'Vetrivel Construction', 6500, 6500);
  mk(149, ymd(yd2), yd2, 'Bharathi Agency', 8000, 4000);
  mk(150, today(), h(3), 'KLT Traders', 3750, 3750);
  mk(151, today(), h(2), 'Sri Amman Stores', 12500, 7500);
  mk(152, today(), h(1), 'Karur Motors', 5000, 5000);

  const old = inv.find((i) => i.no >= 100 && i.no <= 147 && i.total >= 4500);
  if (old) {
    old.balance = 0;
    old.paid = old.total;
    const op = pay.find((p) => p.invoice === old.id);
    if (op) {
      op.amount = old.total - 3750;
    }
    pay.push({
      id: 'PAY-' + pad(pay.length + 1, 4),
      date: today(),
      ts: h(2).toISOString(),
      invoice: old.id,
      customer: old.customer,
      amount: 3750,
      method: 'Cash',
      by: '@admin',
    });
  }

  const T = [
    'Shop Name Board',
    'Flex Banner 10x4',
    'Vinyl Sticker',
    'Visiting Cards',
    'Wedding Flex',
    'Backlit Display',
    'Sunboard Signage',
    'Brochure Design',
    'Birthday Flex',
    'Glow Sign Board',
    'Pamphlets',
    'Wall Poster',
  ];
  const cnt: Record<Exclude<JobStage, 'Cancelled'>, number> = {
    Pending: 6,
    Designing: 3,
    Printing: 3,
    Finishing: 2,
    Completed: 18,
    Ready: 10,
    Delivered: 6,
  };
  const jobs: JobOrder[] = [];
  let k = 0;
  (Object.keys(cnt) as Array<keyof typeof cnt>).forEach((st) => {
    for (let i = 0; i < cnt[st]; i++) {
      k++;
      const d = new Date();
      d.setDate(d.getDate() + Math.floor(R() * 4));
      jobs.push({
        id: 'JOB-' + pad(k, 4),
        customer: C[Math.floor(R() * C.length)][0],
        title: T[Math.floor(R() * T.length)],
        due: ymd(d),
        priority: R() > 0.8 ? 'Urgent' : 'Normal',
        description: '',
        status: st,
        created: today(),
        upd: today(),
      });
    }
  });

  const sd = (n: number) => ymd(dayAgo(n));

  return {
    demo: true,
    settings: {
      shop: 'Sakthi Digital Flex',
      owner: 'SHARUKHAN.S',
      phone: '7094949064',
      whatsapp: '7094949064',
      alt: '9626505233',
      address: 'Sunggate - Kulithalai, Karur',
      pin: '639104',
      instagram: '@sakthidigital__klt',
      prefix: 'S.No',
      next: 153,
      terms:
        'Please check the size and spelling before printing.\nCustomised printed items cannot be returned.\nGST is not charged on this bill.',
      printSize: 'a4',
      upiId: DEFAULT_UPI_CONFIG.pa,
      upiName: DEFAULT_UPI_CONFIG.pn,
    },
    customers: C.map((c) => ({ name: c[0], phone: c[1], address: c[2] })),
    invoices: inv,
    payments: pay,
    jobs,
    quotes: [
      {
        id: 'QT-0001',
        date: sd(2),
        customer: 'Annai Textiles',
        amount: 18500,
        description: 'Shop front glow sign board 12x3 ft',
        valid: ymd(dayAgo(-5)),
        status: 'Sent',
      },
      {
        id: 'QT-0002',
        date: sd(1),
        customer: 'Priya Bakery',
        amount: 6200,
        description: 'Backlit flex 6x4 + vinyl',
        valid: ymd(dayAgo(-7)),
        status: 'Draft',
      },
      {
        id: 'QT-0003',
        date: sd(4),
        customer: 'Kavin Electricals',
        amount: 9800,
        description: 'Hoarding flex 20x8 ft',
        valid: ymd(dayAgo(-2)),
        status: 'Approved',
      },
    ],
    expenses: [
      { id: 1, date: today(), category: 'Ink', description: 'Eco-solvent ink 2 Ltr', paidto: 'Ink Traders', amount: 1850, method: 'UPI / GPay' },
      { id: 2, date: sd(1), category: 'Electricity', description: 'EB bill', paidto: 'TNEB', amount: 3200, method: 'Cash' },
      { id: 3, date: sd(3), category: 'Transport', description: 'Flex roll freight', paidto: 'SRT Transport', amount: 650, method: 'Cash' },
      { id: 4, date: sd(5), category: 'Maintenance', description: 'Printer head cleaning', paidto: 'Service Engineer', amount: 1500, method: 'Cash' },
    ],
    products: [...P, MC],
    designs: [
      { id: 1, date: today(), name: 'KLT_Traders_Board_v2.cdr', customer: 'KLT Traders', job: 'JOB-0003', status: 'Approved', notes: 'Final print file' },
      { id: 2, date: sd(1), name: 'Annai_Textiles_GlowSign.ai', customer: 'Annai Textiles', job: '', status: 'Sent', notes: 'Waiting for approval on WhatsApp' },
      { id: 3, date: sd(2), name: 'PriyaBakery_Menu.psd', customer: 'Priya Bakery', job: '', status: 'Draft', notes: 'Colour change pending' },
    ],
    purchases: [
      { id: 1, date: sd(2), supplier: 'Chennai Flex Suppliers', item: 'Flex Roll 10ft', qty: 4, unit: 'Rolls', rate: 6500, paid: 26000 },
      { id: 2, date: sd(4), supplier: 'Ink Traders', item: 'Solvent Ink', qty: 6, unit: 'Ltr', rate: 1850, paid: 5000 },
      { id: 3, date: sd(7), supplier: 'Vinyl House', item: 'Vinyl Roll', qty: 3, unit: 'Rolls', rate: 3200, paid: 9600 },
    ],
    stock: [
      { name: 'Flex Roll 10ft', unit: 'Rolls', qty: 14, min: 5 },
      { name: 'Star Flex Roll', unit: 'Rolls', qty: 6, min: 4 },
      { name: 'Vinyl Roll', unit: 'Rolls', qty: 3, min: 4 },
      { name: 'Solvent Ink', unit: 'Ltr', qty: 9, min: 4 },
      { name: 'Eyelets', unit: 'Pcs', qty: 1200, min: 500 },
      { name: 'Sunboard Sheets', unit: 'Pcs', qty: 25, min: 10 },
    ],
    staff: [
      { id: 1, name: 'Murugan', role: 'Designer', phone: '9876500011', salary: 18000, joined: '2024-02-01' },
      { id: 2, name: 'Karthik', role: 'Printer Operator', phone: '9876500022', salary: 15000, joined: '2023-06-15' },
      { id: 3, name: 'Saravanan', role: 'Finishing', phone: '9876500033', salary: 12000, joined: '2024-08-10' },
      { id: 4, name: 'Divya', role: 'Billing / Reception', phone: '9876500044', salary: 11000, joined: '2025-01-05' },
    ],
    trash: [],
    notifs: [],
  };
}

export function createEmptyState(): AppState {
  const d = createSeedState();
  return {
    demo: false,
    settings: { ...d.settings, next: 1 },
    customers: [],
    invoices: [],
    payments: [],
    jobs: [],
    quotes: [],
    expenses: [],
    products: d.products,
    designs: [],
    purchases: [],
    stock: [],
    staff: [],
    trash: [],
    notifs: [],
  };
}

export function loadState(): AppState {
  let state: AppState | null = null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) state = JSON.parse(raw) as AppState;
  } catch {
    state = null;
  }
  if (!state) {
    state = createSeedState();
    saveState(state);
  }
  state.settings.next = state.settings.next || 1;
  state.settings.upiId = state.settings.upiId || DEFAULT_UPI_CONFIG.pa;
  state.settings.upiName = state.settings.upiName || DEFAULT_UPI_CONFIG.pn;
  (state.payments || []).forEach((p) => {
    if (!p.by) p.by = '@admin';
  });
  if (!Array.isArray(state.trash)) state.trash = [];
  if (!Array.isArray(state.notifs)) state.notifs = [];
  state.notifs.forEach((n) => {
    if (!n.seen) {
      n.seen = n.read ? { admin: true } : {};
      n.to = n.to || 'all';
    }
  });
  if (state.products && !state.products.some((p) => p.name.toLowerCase() === 'multicolour')) {
    state.products.push({ ...MC });
  }
  return state;
}

export function saveState(state: AppState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

export async function hashPin(pin: string, salt: string): Promise<string> {
  try {
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}:${pin}`));
    return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
  } catch {
    let h = 5381;
    for (const c of `${salt}:${pin}`) h = ((h << 5) + h + c.charCodeAt(0)) | 0;
    return 'f' + h;
  }
}

export function getAuth(): AuthRecord | null {
  try {
    return JSON.parse(localStorage.getItem(AUTH_KEY) || 'null') as AuthRecord | null;
  } catch {
    return null;
  }
}

export function saveAuth(auth: AuthRecord | null): void {
  try {
    if (auth) localStorage.setItem(AUTH_KEY, JSON.stringify(auth));
    else localStorage.removeItem(AUTH_KEY);
  } catch {
    // ignore
  }
}

export function isSessionActive(): boolean {
  try {
    return sessionStorage.getItem(SESSION_IN_KEY) === '1';
  } catch {
    return false;
  }
}

export function setSessionActive(v: boolean): void {
  try {
    if (v) sessionStorage.setItem(SESSION_IN_KEY, '1');
    else sessionStorage.removeItem(SESSION_IN_KEY);
  } catch {
    // ignore
  }
}

export function getSessionUser(): string {
  try {
    return sessionStorage.getItem(SESSION_USER_KEY) || 'admin';
  } catch {
    return 'admin';
  }
}

export function setSessionUser(user: string | null): void {
  try {
    if (user) sessionStorage.setItem(SESSION_USER_KEY, user);
    else sessionStorage.removeItem(SESSION_USER_KEY);
  } catch {
    // ignore
  }
}

export function getFails(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(FAILS_KEY) || '{}') as Record<string, number>;
  } catch {
    return {};
  }
}

export function setFails(o: Record<string, number>): void {
  try {
    localStorage.setItem(FAILS_KEY, JSON.stringify(o));
  } catch {
    // ignore
  }
}

const TRK = [
  'customers',
  'invoices',
  'payments',
  'jobs',
  'quotes',
  'expenses',
  'products',
  'designs',
  'purchases',
  'stock',
  'staff',
] as const;

export type TrackedKey = (typeof TRK)[number];

export function snapTrash(state: AppState): Record<TrackedKey, string[]> {
  const o = {} as Record<TrackedKey, string[]>;
  TRK.forEach((k) => {
    o[k] = (state[k] || []).map((x) => JSON.stringify(x));
  });
  return o;
}

export function createTrashEntry(
  beforeSnap: Record<TrackedKey, string[]>,
  afterState: AppState,
  label: string,
  by: string,
  prevNext?: number,
): TrashEntry | null {
  const rem: Record<string, TrashRemovalItem[]> = {};
  const mods: Record<string, unknown[]> = {};
  let c = 0;

  TRK.forEach((k) => {
    const arr = afterState[k] || [];
    const curStr = new Set(arr.map((x) => JSON.stringify(x)));
    const a: TrashRemovalItem[] = [];
    (beforeSnap[k] || []).forEach((s, idx) => {
      if (!curStr.has(s)) {
        a.push({ idx, d: JSON.parse(s) as Record<string, unknown> });
        c++;
      }
    });
    if (a.length) rem[k] = a;
    if (arr.length && !beforeSnap[k].length) {
      mods[k] = arr.map((x) => ({ ...x }));
      c++;
    }
  });

  if (!c) return null;
  const e: TrashEntry = {
    id: Date.now() + Math.random(),
    ts: new Date().toISOString(),
    by,
    label,
    rem,
  };
  if (Object.keys(mods).length) e.mods = mods;
  if (prevNext != null) e.next = prevNext;
  return e;
}

export function restoreTrashEntry(state: AppState, entry: TrashEntry): AppState {
  const nextState: AppState = {
    ...state,
    settings: { ...state.settings },
  };
  if (entry.mods) {
    (Object.keys(entry.mods) as TrackedKey[]).forEach((k) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (nextState as any)[k] = [];
    });
  }
  (Object.keys(entry.rem) as TrackedKey[]).forEach((k) => {
    const cur = [...(nextState[k] || [])];
    [...entry.rem[k]]
      .sort((a, b) => a.idx - b.idx)
      .forEach((r) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        cur.splice(Math.min(r.idx, cur.length), 0, r.d as any);
      });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (nextState as any)[k] = cur;
  });
  if (entry.next != null) {
    nextState.settings.next = entry.next;
  }
  nextState.trash = (nextState.trash || []).filter((x) => x.id !== entry.id);
  return nextState;
}
