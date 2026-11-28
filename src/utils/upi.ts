import QRCode from 'qrcode';
import type { AppSettings, Invoice } from '../types/billing.ts';

/**
 * Decoded directly from the Sakthi digital BHIM | UPI QR code:
 * upi://pay?pa=Q271923301@ybl&pn=PhonePeMerchant&mc=0000&mode=02&purpose=00
 */
export const DEFAULT_UPI_CONFIG = {
  pa: 'Q271923301@ybl',
  pn: 'PhonePeMerchant',
  displayLabel: 'Sakthi digital',
  mc: '0000',
  mode: '02',
  purpose: '00',
  cu: 'INR',
} as const;

export function hasBalanceDue(balance: number | undefined | null): boolean {
  return Number(balance || 0) > 0;
}

export function formatUpiAmount(balance: number): string {
  const rounded = Math.max(0, Math.round(Number(balance || 0) * 100) / 100);
  return rounded.toFixed(2);
}

/**
 * Generates a dynamic UPI payment URI for a Balance Due invoice.
 * Returns null if balance <= 0 so Paid bills never generate or render a payment QR.
 */
export function buildUpiPaymentUri(
  invoice: Pick<Invoice, 'id' | 'balance' | 'customer'>,
  settings?: Partial<Pick<AppSettings, 'upiId' | 'upiName' | 'shop'>>,
): string | null {
  if (!hasBalanceDue(invoice.balance)) {
    return null;
  }

  const pa = (settings?.upiId || DEFAULT_UPI_CONFIG.pa).trim();
  const pn = (settings?.upiName || DEFAULT_UPI_CONFIG.pn).trim();
  const amount = formatUpiAmount(invoice.balance);
  const note = `Balance Due ${invoice.id}`;

  const params = new URLSearchParams();
  params.set('pa', pa);
  params.set('pn', pn);
  params.set('mc', DEFAULT_UPI_CONFIG.mc);
  params.set('mode', DEFAULT_UPI_CONFIG.mode);
  params.set('purpose', DEFAULT_UPI_CONFIG.purpose);
  params.set('am', amount);
  params.set('cu', DEFAULT_UPI_CONFIG.cu);
  params.set('tn', note);

  return `upi://pay?${params.toString()}`;
}

export async function generateUpiQrDataUrl(upiUri: string, width = 220): Promise<string> {
  return QRCode.toDataURL(upiUri, {
    width,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#000000',
      light: '#ffffff',
    },
  });
}

export async function generateUpiQrSvg(upiUri: string): Promise<string> {
  return QRCode.toString(upiUri, {
    type: 'svg',
    margin: 1,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#000000',
      light: '#ffffff',
    },
  });
}
