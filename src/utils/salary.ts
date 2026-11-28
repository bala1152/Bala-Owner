import type { AppState, NotificationItem, StaffMember } from '../types/billing.ts';
import { fmtD, money, pad, today } from './billing.ts';

export interface ParsedYmd {
  year: number;
  month: number;
  day: number;
}

export function parseYmd(ymdStr: string | undefined): ParsedYmd | null {
  if (!ymdStr) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymdStr.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

export function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate();
}

export function dayOrdinal(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${day}th`;
  switch (day % 10) {
    case 1:
      return `${day}st`;
    case 2:
      return `${day}nd`;
    case 3:
      return `${day}rd`;
    default:
      return `${day}th`;
  }
}

export function getEffectiveSalaryDay(
  joinedYmd: string | undefined,
  targetYear: number,
  targetMonth: number,
): number | null {
  const joined = parseYmd(joinedYmd);
  if (!joined) return null;
  const maxDay = daysInMonth(targetYear, targetMonth);
  return Math.min(joined.day, maxDay);
}

export function isSalaryDueOnDate(
  staff: Pick<StaffMember, 'joined' | 'salary'>,
  targetYmd: string,
): boolean {
  if (!staff || Number(staff.salary || 0) <= 0) return false;
  const joined = parseYmd(staff.joined);
  const target = parseYmd(targetYmd);
  if (!joined || !target) return false;

  // Joining date itself is day 0; monthly salary arrives starting from subsequent months
  const joinedMonths = joined.year * 12 + joined.month;
  const targetMonths = target.year * 12 + target.month;
  if (targetMonths <= joinedMonths) return false;

  const effectiveDay = Math.min(joined.day, daysInMonth(target.year, target.month));
  return target.day === effectiveDay;
}

export function getNextSalaryDate(joinedYmd: string | undefined, fromYmd: string): string | null {
  const joined = parseYmd(joinedYmd);
  const from = parseYmd(fromYmd);
  if (!joined || !from) return null;

  const joinedMonths = joined.year * 12 + joined.month;
  let year = from.year;
  let month = from.month;

  if (year * 12 + month <= joinedMonths) {
    const nextTotal = joinedMonths + 1;
    year = Math.floor((nextTotal - 1) / 12);
    month = ((nextTotal - 1) % 12) + 1;
  } else {
    const curEff = Math.min(joined.day, daysInMonth(year, month));
    if (from.day > curEff) {
      month += 1;
      if (month > 12) {
        month = 1;
        year += 1;
      }
    }
  }

  const effDay = Math.min(joined.day, daysInMonth(year, month));
  return `${year}-${pad(month, 2)}-${pad(effDay, 2)}`;
}

export function buildSalaryNotificationKey(
  staffId: number,
  joinedYmd: string,
  targetYmd: string,
): string {
  return `salary:${staffId}:${targetYmd.slice(0, 7)}:${joinedYmd}`;
}

export function formatSalaryNotificationText(
  staff: Pick<StaffMember, 'name' | 'salary' | 'joined'>,
  targetYmd: string,
): string {
  const joined = parseYmd(staff.joined);
  const labelDay = joined ? `${dayOrdinal(joined.day)} monthly` : 'monthly';
  return `Salary Due: ${staff.name} · ${money(staff.salary)} (Joining Date: ${fmtD(staff.joined)} · ${labelDay} · ${fmtD(targetYmd)})`;
}

export function syncStaffSalaryNotifications(
  state: AppState,
  targetYmd = today(),
): { nextState: AppState; addedCount: number; dueStaffNames: string[] } {
  const existingKeys = new Set(
    (state.notifs || [])
      .map((n) => n.salaryKey)
      .filter((k): k is string => Boolean(k)),
  );

  const created: NotificationItem[] = [];
  const dueStaffNames: string[] = [];

  (state.staff || []).forEach((member, idx) => {
    if (!isSalaryDueOnDate(member, targetYmd)) return;
    const key = buildSalaryNotificationKey(member.id, member.joined, targetYmd);
    if (existingKeys.has(key)) return;
    existingKeys.add(key);
    dueStaffNames.push(member.name);
    created.push({
      id: Date.now() + idx + Math.random(),
      ts: new Date().toISOString(),
      by: 'Salary Schedule',
      text: formatSalaryNotificationText(member, targetYmd),
      to: 'admin',
      seen: {},
      kind: 'salary',
      salaryKey: key,
    });
  });

  if (created.length === 0) {
    return { nextState: state, addedCount: 0, dueStaffNames: [] };
  }

  return {
    nextState: {
      ...state,
      notifs: [...created, ...(state.notifs || [])].slice(0, 100),
    },
    addedCount: created.length,
    dueStaffNames,
  };
}
