import React from 'react';
import type { Invoice, JobOrder } from '../types/billing.ts';
import { dayAgo, kfmt, money, niceMax, pad, sum, today, ymd } from '../utils/billing.ts';
import { Icon } from './Icon.tsx';

export type ChartPeriod = 'Daily' | 'Weekly' | 'Monthly' | 'Yearly';

function smooth(pts: Array<[number, number]>): string {
  if (pts.length < 2) return '';
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    d += ` C${p1[0] + (p2[0] - p0[0]) / 6} ${p1[1] + (p2[1] - p0[1]) / 6},${p2[0] - (p3[0] - p1[0]) / 6} ${p2[1] - (p3[1] - p1[1]) / 6},${p2[0]} ${p2[1]}`;
  }
  return d;
}

interface SalesChartProps {
  invoices: Invoice[];
  tab: ChartPeriod;
  onTabChange: (t: ChartPeriod) => void;
}

export const SalesOverviewCard: React.FC<SalesChartProps> = ({ invoices, tab, onTabChange }) => {
  const mn = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const { d: data, e: every } = React.useMemo(() => {
    if (tab === 'Daily') {
      const hrs = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
      const nowH = new Date().getHours();
      const inv = invoices.filter((i) => i.date === today());
      let run = 0;
      const out = hrs.map((h) => {
        const v = sum(
          inv.filter((i) => {
            const x = new Date(i.ts).getHours();
            return h === 9 ? x <= 9 : x === h;
          }),
          (i) => i.total,
        );
        run += v;
        return {
          l: (h > 12 ? h - 12 : h) + (h >= 12 ? ' PM' : ' AM'),
          v: h <= Math.max(nowH, 9) ? run : null,
        };
      });
      return { d: out, e: 1 };
    }
    if (tab === 'Weekly') {
      const out: Array<{ l: string; v: number }> = [];
      for (let i = 6; i >= 0; i--) {
        const x = dayAgo(i);
        out.push({
          l: x.toLocaleDateString('en-US', { weekday: 'short' }),
          v: sum(
            invoices.filter((k) => k.date === ymd(x)),
            (k) => k.total,
          ),
        });
      }
      return { d: out, e: 1 };
    }
    if (tab === 'Monthly') {
      const out: Array<{ l: string; v: number }> = [];
      for (let i = 29; i >= 0; i--) {
        const x = dayAgo(i);
        out.push({
          l: String(x.getDate()),
          v: sum(
            invoices.filter((k) => k.date === ymd(x)),
            (k) => k.total,
          ),
        });
      }
      return { d: out, e: 3 };
    }
    const out: Array<{ l: string; v: number }> = [];
    for (let i = 11; i >= 0; i--) {
      const x = new Date();
      x.setDate(1);
      x.setMonth(x.getMonth() - i);
      const key = `${x.getFullYear()}-${pad(x.getMonth() + 1, 2)}`;
      out.push({
        l: mn[x.getMonth()],
        v: sum(
          invoices.filter((k) => k.date.startsWith(key)),
          (k) => k.total,
        ),
      });
    }
    return { d: out, e: 1 };
  }, [invoices, tab]);

  const W = 640;
  const H = 230;
  const L = 44;
  const B = 26;
  const T = 14;
  const mx = niceMax(Math.max(...data.map((d) => d.v ?? 0)));
  const pw = W - L - 24;
  const ph = H - B - T;
  const X = (i: number) => L + (data.length > 1 ? (i * pw) / (data.length - 1) : pw / 2);
  const Y = (v: number) => T + ph - (v / mx) * ph;

  const pts: Array<[number, number]> = [];
  data.forEach((d, idx) => {
    if (d.v !== null) pts.push([X(idx), Y(d.v)]);
  });

  const last = pts[pts.length - 1] || [L, Y(0)];
  const lv = [...data].reverse().find((d) => d.v !== null);
  const area = pts.length > 1 ? `${smooth(pts)} L${last[0]} ${Y(0)} L${pts[0][0]} ${Y(0)}Z` : '';
  const bx = Math.min(Math.max(last[0] - 38, L), W - 96);

  return (
    <div className="card">
      <div className="ct">
        <span>
          <span className="ic">
            <Icon name="chart" />
          </span>
          Sales Overview
        </span>
        <div className="tabs">
          {(['Daily', 'Weekly', 'Monthly', 'Yearly'] as const).map((t) => (
            <button
              type="button"
              key={t}
              className={t === tab ? 'on' : ''}
              onClick={() => onTabChange(t)}
            >
              {t}
            </button>
          ))}
        </div>
      </div>
      <div className="chart">
        <svg viewBox={`0 0 ${W} ${H}`}>
          <defs>
            <linearGradient id="af" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#ff9a2e" stopOpacity=".35" />
              <stop offset="1" stopColor="#ff9a2e" stopOpacity=".02" />
            </linearGradient>
          </defs>
          {[0, 1, 2, 3, 4, 5].map((i) => {
            const v = (mx / 5) * i;
            const y = Y(v);
            return (
              <g key={i}>
                <line
                  x1={L}
                  x2={W - 24}
                  y1={y}
                  y2={y}
                  stroke="#e8edf4"
                  strokeDasharray="3 4"
                />
                <text x={L - 8} y={y + 4} textAnchor="end" fontSize="11" fill="#6b7789">
                  {kfmt(Math.round(v))}
                </text>
              </g>
            );
          })}
          {data.map((d, i) =>
            i % every === 0 ? (
              <text key={i} x={X(i)} y={H - 6} textAnchor="middle" fontSize="11" fill="#6b7789">
                {d.l}
              </text>
            ) : null,
          )}
          {area && <path d={area} fill="url(#af)" />}
          <path
            d={smooth(pts)}
            fill="none"
            stroke="#f47b0c"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
          {data.map((d, i) =>
            d.v === null ? null : (
              <circle
                key={i}
                cx={X(i)}
                cy={Y(d.v)}
                r={pts.length < 16 ? 3.5 : 2}
                fill="#fff"
                stroke="#f47b0c"
                strokeWidth="2"
              >
                <title>
                  {d.l}: {money(d.v)}
                </title>
              </circle>
            ),
          )}
          <circle cx={last[0]} cy={last[1]} r="5.5" fill="#fff" stroke="#f47b0c" strokeWidth="2.5" />
          <g transform={`translate(${bx},${Math.max(last[1] - 34, 0)})`}>
            <rect width="88" height="24" rx="6" fill="#f47b0c" />
            <text x="44" y="16" textAnchor="middle" fontSize="12" fontWeight="700" fill="#fff">
              ₹ {(lv && lv.v ? lv.v : 0).toLocaleString('en-IN')}
            </text>
          </g>
        </svg>
      </div>
    </div>
  );
};

interface OrderStatusDonutProps {
  jobs: JobOrder[];
}

export const OrderStatusCard: React.FC<OrderStatusDonutProps> = ({ jobs }) => {
  const tj = jobs.filter((j) => j.created === today() && j.status !== 'Cancelled');
  const countIn = (list: string[]) => tj.filter((j) => list.includes(j.status)).length;
  const parts = [
    { n: 'Pending', v: countIn(['Pending']), c: '#f47b0c' },
    { n: 'Processing', v: countIn(['Designing', 'Printing', 'Finishing']), c: '#f7b500' },
    { n: 'Completed', v: countIn(['Completed']), c: '#14b87a' },
    { n: 'Ready for Delivery', v: countIn(['Ready']), c: '#258cf2' },
    { n: 'Delivered', v: countIn(['Delivered']), c: '#a532e8' },
  ];

  const tot = sum(parts, (p) => p.v);
  const R = 54;
  const C = 2 * Math.PI * R;
  let off = 0;

  return (
    <div className="card">
      <div className="ct">
        <span>
          <span className="ic">
            <Icon name="chart" />
          </span>
          Order Status <i>(Today)</i>
        </span>
      </div>
      <div className="donutw">
        <div className="donut">
          <svg viewBox="0 0 150 150">
            {tot === 0 ? (
              <circle r={R} cx="75" cy="75" fill="none" stroke="#eef1f6" strokeWidth="22" />
            ) : (
              parts.map((p) => {
                const len = (p.v / tot) * C;
                const offset = -off;
                off += len;
                return (
                  <circle
                    key={p.n}
                    r={R}
                    cx="75"
                    cy="75"
                    fill="none"
                    stroke={p.c}
                    strokeWidth="22"
                    strokeDasharray={`${len} ${C - len}`}
                    strokeDashoffset={offset}
                    transform="rotate(-90 75 75)"
                  />
                );
              })
            )}
          </svg>
          <div>
            <b>{tot}</b>
            <small>Orders</small>
          </div>
        </div>
        <div className="leg">
          {parts.map((p) => (
            <p key={p.n}>
              <i style={{ background: p.c }} />
              {p.n}
              <b>{p.v}</b>
            </p>
          ))}
        </div>
      </div>
    </div>
  );
};
