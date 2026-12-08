import React, { useCallback, useEffect, useRef } from 'react';
import type { AppSettings, Invoice, JobOrder, PrintSize } from '../types/billing.ts';
import { advOf, fmtD, inWords, money } from '../utils/billing.ts';
import { getOptimizedCloudinaryUrl } from '../utils/cloudinary.ts';
import { ASSET_IMAGES } from '../utils/storage.ts';
import { hasBalanceDue } from '../utils/upi.ts';
import { Icon } from './Icon.tsx';
import { UpiQrCard } from './UpiQrCard.tsx';

interface PrintPreviewModalProps {
  invoice: Invoice;
  settings: AppSettings;
  jobs: JobOrder[];
  printSize: PrintSize;
  autoPrint?: boolean;
  pdfMode?: boolean;
  onChangeSize: (sz: PrintSize) => void;
  onWhatsApp: (id: string) => void;
  onClose: () => void;
  onPayClick: (invoiceId: string, upiUri: string) => void;
  onToast?: (msg: string) => void;
}

export const PrintPreviewModal: React.FC<PrintPreviewModalProps> = ({
  invoice,
  settings,
  jobs,
  printSize,
  autoPrint = false,
  pdfMode = false,
  onChangeSize,
  onWhatsApp,
  onClose,
  onPayClick,
  onToast,
}) => {
  const isCancelled = invoice.status === 'Cancelled';
  const paid = !hasBalanceDue(invoice.balance);
  const job = jobs.find((j) => j.invoice === invoice.id);
  const dash = '—';
  const ad = String(settings.address || '').replace(/ - /g, ' – ');
  const shopLogo =
    getOptimizedCloudinaryUrl(settings.logoUrl, { width: 420, crop: 'limit' }) || ASSET_IMAGES.logo;
  const didAutoPrintRef = useRef(false);

  const triggerPrint = useCallback(
    (asPdf = false) => {
      const prevTitle = document.title;
      document.title = `Invoice-${invoice.id}`;
      if (asPdf) {
        onToast?.(`Choose "Save as PDF" in the print dialog to download Invoice-${invoice.id}.pdf`);
      }
      const restoreTitle = () => {
        document.title = prevTitle;
        window.removeEventListener('afterprint', restoreTitle);
      };
      window.addEventListener('afterprint', restoreTitle);
      window.setTimeout(() => {
        window.print();
        window.setTimeout(restoreTitle, 1500);
      }, 60);
    },
    [invoice.id, onToast],
  );

  useEffect(() => {
    if ((!autoPrint && !pdfMode) || didAutoPrintRef.current) return;
    didAutoPrintRef.current = true;
    const timer = window.setTimeout(() => {
      triggerPrint(pdfMode);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [autoPrint, pdfMode, triggerPrint]);

  const pageCss = `@page{size:${printSize === 'a4' ? 'A4' : printSize === 'a5' ? 'A5' : '80mm auto'};margin:${printSize === 't80' ? '2mm' : '0'}}`;

  if (printSize === 't80') {
    return (
      <div id="pv" data-testid="print-preview-modal">
        <style>{pageCss}</style>
        <div className="pvbar">
          <h3>Print Preview – {invoice.id}</h3>
          <select
            aria-label="Print Paper Size"
            className="btn"
            value={printSize}
            onChange={(e) => onChangeSize(e.target.value as PrintSize)}
          >
            <option value="a4">A4 Paper</option>
            <option value="a5">A5 Paper</option>
            <option value="t80">Thermal 80mm</option>
          </select>
          <button type="button" className="btn" onClick={() => onWhatsApp(invoice.id)}>
            WhatsApp
          </button>
          <button type="button" className="btn" onClick={() => triggerPrint(true)}>
            <Icon name="download" inline /> Download PDF
          </button>
          <button type="button" className="btn p" onClick={() => triggerPrint(false)}>
            <Icon name="print" inline /> Print
          </button>
          <button type="button" className="btn" onClick={onClose}>
            <Icon name="x" inline /> Close
          </button>
        </div>

        <div className="pvwrap">
          <div id="pvsheet">
            <div className="sheet t80" data-testid="print-sheet">
              <div className="c">
                <b style={{ fontSize: 15 }}>{settings.shop.toUpperCase()}</b>
                <br />
                {settings.address} - {settings.pin}
                <br />
                Ph: {settings.phone}
              </div>
              <hr />
              <div className="row">
                <span>{invoice.id}</span>
                <span>{fmtD(invoice.date)}</span>
              </div>
              <div>
                Customer: {invoice.customer}
                {invoice.phone ? ` (${invoice.phone})` : ''}
              </div>
              <hr />
              {invoice.items.map((x, idx) => (
                <React.Fragment key={idx}>
                  <div>
                    <b>{x.name}</b>
                  </div>
                  <div className="row">
                    <span>
                      {x.width && x.height ? `${x.width}x${x.height}ft ` : ''}x{x.qty} @{x.rate}
                    </span>
                    <span>{money(x.amount)}</span>
                  </div>
                </React.Fragment>
              ))}
              <hr />
              <div className="row">
                <span>Subtotal</span>
                <span>{money(invoice.subtotal)}</span>
              </div>
              {invoice.discount > 0 && (
                <div className="row">
                  <span>Discount</span>
                  <span>-{money(invoice.discount)}</span>
                </div>
              )}
              {invoice.charges > 0 && (
                <div className="row">
                  <span>Charges</span>
                  <span>{money(invoice.charges)}</span>
                </div>
              )}
              <div className="row" style={{ fontSize: 14 }}>
                <b>TOTAL</b>
                <b>{money(invoice.total)}</b>
              </div>
              <div className="row">
                <span>Advance Paid</span>
                <span>{money(advOf(invoice))}</span>
              </div>
              {invoice.paid > advOf(invoice) && (
                <div className="row">
                  <span>Received later</span>
                  <span>{money(invoice.paid - advOf(invoice))}</span>
                </div>
              )}
              <div className="row">
                <b>Balance</b>
                <b>{money(invoice.balance)}</b>
              </div>

              {isCancelled && (
                <div className="c" style={{ margin: '6px 0', fontWeight: 700, color: '#c41e3a' }}>
                  *** CANCELLED BILL ***
                </div>
              )}

              {/* Dynamic UPI QR ONLY on active Balance Due bills */}
              {!isCancelled && !paid && (
                <UpiQrCard
                  invoice={invoice}
                  settings={settings}
                  variant="thermal"
                  onPayClick={onPayClick}
                />
              )}

              <hr />
              <div className="c">
                <b>Thank you! Visit again</b>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const n = invoice.items.length;
  const L = 9;
  const dn = n > 6 ? ' dn' : '';
  const cuts: Array<[number, number]> = [];
  if (n <= L) {
    cuts.push([0, n]);
  } else {
    let st = 0;
    while (n - st > L) {
      const t = Math.min(16, Math.max(n - st - 3, 1));
      cuts.push([st, st + t]);
      st += t;
    }
    cuts.push([st, n]);
  }

  return (
    <div id="pv" data-testid="print-preview-modal">
      <style>{pageCss}</style>
      <div className="pvbar">
        <h3>Print Preview – {invoice.id}</h3>
        <select
          aria-label="Print Paper Size"
          className="btn"
          value={printSize}
          onChange={(e) => onChangeSize(e.target.value as PrintSize)}
        >
          <option value="a4">A4 Paper</option>
          <option value="a5">A5 Paper</option>
          <option value="t80">Thermal 80mm</option>
        </select>
        <button type="button" className="btn" onClick={() => onWhatsApp(invoice.id)}>
          WhatsApp
        </button>
        <button type="button" className="btn" onClick={() => triggerPrint(true)}>
          <Icon name="download" inline /> Download PDF
        </button>
        <button type="button" className="btn p" onClick={() => triggerPrint(false)}>
          <Icon name="print" inline /> Print
        </button>
        <button type="button" className="btn" onClick={onClose}>
          <Icon name="x" inline /> Close
        </button>
      </div>

      <div className="pvwrap">
        <div id="pvsheet">
          {cuts.map(([start, end], pi) => {
            const isLast = pi === cuts.length - 1;
            const isMulti = cuts.length > 1;
            return (
              <div key={pi} className={`sheet ${printSize}${dn}`} data-testid="print-sheet">
                <div className="hd">
                  <img src={shopLogo} alt={settings.shop} />
                  <div className="ad">
                    <b>{ad} – {settings.pin}</b>
                    <br />
                    Ph: {settings.phone}
                    {settings.alt ? `, ${settings.alt}` : ''}
                    {settings.instagram ? (
                      <>
                        <br />
                        Insta: {settings.instagram}
                      </>
                    ) : null}
                  </div>
                </div>

                <div className="ttl">
                  INVOICE{pi > 0 ? <small>{invoice.id} (continued)</small> : null}
                </div>

                {pi === 0 && (
                  <div className="meta">
                    <div>
                      <h4>Bill To</h4>
                      <b>Customer Name:</b> {invoice.customer}
                      <br />
                      {invoice.phone ? (
                        <>
                          <b>Mobile:</b> {invoice.phone}
                          <br />
                        </>
                      ) : null}
                      {invoice.address ? (
                        <>
                          <b>Address:</b> {invoice.address}
                        </>
                      ) : null}
                    </div>
                    <div>
                      <h4>Invoice Details</h4>
                      <b>Invoice No:</b> {invoice.id}
                      <br />
                      <b>Date:</b> {fmtD(invoice.date)}
                      <br />
                      {invoice.delivery ? (
                        <>
                          <b>Delivery Date:</b> {fmtD(invoice.delivery)}
                          <br />
                        </>
                      ) : null}
                      {job ? (
                        <>
                          <b>Order No:</b> {job.id}
                        </>
                      ) : null}
                    </div>
                  </div>
                )}

                <table className="itb">
                  <thead>
                    <tr>
                      <th className="c">S.No</th>
                      <th>Item Description</th>
                      <th className="c">Size (ft)</th>
                      <th className="c">Qty</th>
                      <th className="c">Sq.ft</th>
                      <th className="r">Rate</th>
                      <th className="r">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoice.items.slice(start, end).map((x, k) => (
                      <tr key={start + k}>
                        <td className="c">{start + k + 1}</td>
                        <td>{x.name}</td>
                        <td className="c">{x.width && x.height ? `${x.width} × ${x.height}` : dash}</td>
                        <td className="c">{x.qty}</td>
                        <td className="c">{x.area ? +x.area.toFixed(2) : dash}</td>
                        <td className="r">{money(x.rate)}</td>
                        <td className="r">{money(x.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {isLast ? (
                  <>
                    <div className="mid">
                      <div className="words">
                        <i>Amount in Words:</i>
                        <b>{inWords(invoice.total)} Rupees Only</b>
                        <span className={`stamp ${!isCancelled && paid ? '' : 'due'}`}>
                          {isCancelled ? 'CANCELLED' : paid ? 'PAID' : 'BALANCE DUE'}
                        </span>
                      </div>
                      <div className="tt">
                        <div>
                          <span>Subtotal:</span>
                          <span>{money(invoice.subtotal)}</span>
                        </div>
                        <div>
                          <span>Discount:</span>
                          <span>– {money(invoice.discount)}</span>
                        </div>
                        <div>
                          <span>Additional Charges:</span>
                          <span>{money(invoice.charges)}</span>
                        </div>
                        <div className="g">
                          <span>Grand Total:</span>
                          <span>{money(invoice.total)}</span>
                        </div>
                        <div>
                          <span>Advance Paid:</span>
                          <span>{money(advOf(invoice))}</span>
                        </div>
                        {invoice.paid > advOf(invoice) && (
                          <div>
                            <span>Received Later:</span>
                            <span>{money(invoice.paid - advOf(invoice))}</span>
                          </div>
                        )}
                        <div>
                          <span>Balance Due:</span>
                          <span>{money(invoice.balance)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="ft">
                      {/* Sakthi digital UPI QR shown ONLY on active Balance Due bills (left side) */}
                      {!isCancelled && !paid && (
                        <UpiQrCard
                          invoice={invoice}
                          settings={settings}
                          variant="compact"
                          onPayClick={onPayClick}
                        />
                      )}
                      <div className="sg">Authorized Signature</div>
                    </div>

                    <div className="ty">
                      <i>!!Thank You for Your Business!!</i>
                      <svg viewBox="0 0 340 14" preserveAspectRatio="none">
                        <path d="M0 12Q170-5 340 9Q170 3 0 12Z" fill="#f47b0c" />
                      </svg>
                    </div>
                  </>
                ) : (
                  <div className="cont">Continued on next page →</div>
                )}

                {isMulti && (
                  <span className="pgn">
                    Page {pi + 1} of {cuts.length}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
