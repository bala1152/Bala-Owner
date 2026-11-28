import React, { useEffect, useState } from 'react';
import type { AppSettings, Invoice } from '../types/billing.ts';
import { money } from '../utils/billing.ts';
import {
  buildUpiPaymentUri,
  DEFAULT_UPI_CONFIG,
  generateUpiQrDataUrl,
  hasBalanceDue,
} from '../utils/upi.ts';

interface UpiQrCardProps {
  invoice: Pick<Invoice, 'id' | 'balance' | 'customer'>;
  settings: AppSettings;
  variant?: 'default' | 'compact' | 'thermal';
  onPayClick?: (invoiceId: string, upiUri: string) => void;
}

export const UpiQrCard: React.FC<UpiQrCardProps> = ({
  invoice,
  settings,
  variant = 'default',
  onPayClick,
}) => {
  const [qrSrc, setQrSrc] = useState<string>('');
  const upiUri = buildUpiPaymentUri(invoice, settings);

  useEffect(() => {
    let cancelled = false;
    if (!upiUri) {
      setQrSrc('');
      return;
    }
    generateUpiQrDataUrl(upiUri, variant === 'compact' ? 180 : 220).then((url) => {
      if (!cancelled) setQrSrc(url);
    });
    return () => {
      cancelled = true;
    };
  }, [upiUri, variant]);

  // STRICT RULE: Render QR ONLY on bills with a Balance Due (balance > 0)
  if (!hasBalanceDue(invoice.balance) || !upiUri) {
    return null;
  }

  const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (onPayClick) {
      e.preventDefault();
      onPayClick(invoice.id, upiUri);
    }
  };

  return (
    <a
      href={upiUri}
      onClick={handleClick}
      className={`upi-qr-card ${variant === 'compact' ? 'compact' : ''} ${variant === 'thermal' ? 'thermal' : ''}`}
      data-testid="balance-due-upi-qr"
      data-upi-uri={upiUri}
      data-balance-amount={invoice.balance}
      aria-label={`Pay balance due ${money(invoice.balance)} for ${invoice.id} via Sakthi digital UPI`}
      title={`Click to auto-generate UPI payment of ${money(invoice.balance)}`}
    >
      <span className="upi-qr-pill">{DEFAULT_UPI_CONFIG.displayLabel}</span>
      {qrSrc ? (
        <img
          src={qrSrc}
          alt={`UPI QR for ${invoice.id} balance ${money(invoice.balance)}`}
          className="upi-qr-img"
        />
      ) : (
        <div className="upi-qr-img flex items-center justify-center bg-slate-100 text-[10px] text-slate-500">
          QR...
        </div>
      )}
      <div className="upi-qr-brand">
        <span>BHIM</span>
        <span className="upi-qr-brand-sep">|</span>
        <span>UPI</span>
      </div>
      <div className="upi-qr-amt">Pay Due: {money(invoice.balance)}</div>
      <div className="upi-qr-cta">Click / Scan to Pay</div>
    </a>
  );
};
