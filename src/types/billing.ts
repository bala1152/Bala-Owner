export type PrintSize = 'a4' | 'a5' | 't80';

export type JobStage =
  | 'Pending'
  | 'Designing'
  | 'Printing'
  | 'Finishing'
  | 'Completed'
  | 'Ready'
  | 'Delivered'
  | 'Cancelled';

export type QuoteStatus = 'Draft' | 'Sent' | 'Approved' | 'Rejected';

export type BillStatus = 'Completed' | 'Cancelled';

export interface InvoiceItem {
  name: string;
  width: number;
  height: number;
  qty: number;
  area: number;
  rate: number;
  amount: number;
  unit?: string;
}

export interface DiscountAdjustment {
  ts: string;
  by: string;
  amount: number;
}

export interface Invoice {
  id: string;
  no: number;
  date: string;
  ts: string;
  delivery?: string;
  customer: string;
  phone: string;
  address?: string;
  items: InvoiceItem[];
  subtotal: number;
  discount: number;
  charges: number;
  total: number;
  advance?: number;
  paid: number;
  balance: number;
  method: string;
  status?: BillStatus;
  cancelledAt?: string;
  cancelledBy?: string;
  cancelReason?: string;
  edited?: string;
  discAdj?: DiscountAdjustment[];
}

export interface Payment {
  id: string;
  date: string;
  ts: string;
  invoice: string;
  customer: string;
  amount: number;
  method: string;
  adv?: boolean;
  by?: string;
}

export interface JobOrder {
  id: string;
  customer: string;
  title: string;
  due: string;
  priority: string;
  description: string;
  status: JobStage;
  created: string;
  upd: string;
  invoice?: string;
}

export interface Quotation {
  id: string;
  date: string;
  customer: string;
  amount: number;
  description: string;
  valid: string;
  status: QuoteStatus;
}

export interface Customer {
  name: string;
  phone: string;
  address: string;
}

export interface Product {
  name: string;
  rate: number;
  unit: string;
}

export interface DesignFile {
  id: number;
  date: string;
  name: string;
  customer: string;
  job: string;
  status: QuoteStatus;
  notes: string;
  imageUrl?: string;
  publicId?: string;
  imageWidth?: number;
  imageHeight?: number;
  imageFormat?: string;
  bytes?: number;
}

export interface Purchase {
  id: number;
  date: string;
  supplier: string;
  item: string;
  qty: number;
  unit: string;
  rate: number;
  paid: number;
}

export interface StockItem {
  name: string;
  unit: string;
  qty: number;
  min: number;
}

export interface StaffLogin {
  salt: string;
  hash: string;
}

export interface StaffMember {
  id: number;
  name: string;
  role: string;
  phone: string;
  salary: number;
  joined: string;
  login?: StaffLogin;
  canEdit?: boolean;
  req?: boolean;
}

export interface Expense {
  id: number;
  date: string;
  category: string;
  description: string;
  paidto: string;
  amount: number;
  method: string;
}

export interface NotificationItem {
  id: number;
  ts: string;
  by: string;
  text: string;
  to: string;
  seen: Record<string, boolean>;
  read?: boolean;
  kind?: 'activity' | 'security' | 'salary';
  salaryKey?: string;
}

export interface TrashRemovalItem {
  idx: number;
  d: Record<string, unknown>;
}

export interface TrashEntry {
  id: number;
  ts: string;
  by: string;
  label: string;
  rem: Record<string, TrashRemovalItem[]>;
  mods?: Record<string, unknown[]>;
  next?: number;
}

export interface AppSettings {
  shop: string;
  owner: string;
  phone: string;
  whatsapp: string;
  alt: string;
  address: string;
  pin: string;
  instagram: string;
  prefix: string;
  next: number;
  terms: string;
  printSize?: PrintSize;
  upiId?: string;
  upiName?: string;
  logoUrl?: string;
  logoPublicId?: string;
}

export interface AppState {
  demo: boolean;
  settings: AppSettings;
  customers: Customer[];
  invoices: Invoice[];
  payments: Payment[];
  jobs: JobOrder[];
  quotes: Quotation[];
  expenses: Expense[];
  products: Product[];
  designs: DesignFile[];
  purchases: Purchase[];
  stock: StockItem[];
  staff: StaffMember[];
  trash: TrashEntry[];
  notifs: NotificationItem[];
}

export interface AuthRecord {
  name: string;
  salt: string;
  hash: string;
}
