import test from 'node:test';
import assert from 'node:assert/strict';
import type { AppState } from '../types/billing.ts';
import {
  dayOrdinal,
  formatSalaryNotificationText,
  getNextSalaryDate,
  isSalaryDueOnDate,
  syncStaffSalaryNotifications,
} from './salary.ts';
import { createEmptyState } from './storage.ts';

test('Staff monthly salary schedule from joining date', async (t) => {
  await t.test('matches exact day in subsequent months and skips joining day itself', () => {
    const member = { joined: '2026-10-28', salary: 18000 };
    assert.equal(isSalaryDueOnDate(member, '2026-10-28'), false);
    assert.equal(isSalaryDueOnDate(member, '2026-11-27'), false);
    assert.equal(isSalaryDueOnDate(member, '2026-11-28'), true);
    assert.equal(isSalaryDueOnDate(member, '2026-12-28'), true);
  });

  await t.test('clamps month-end joining dates (31st) to shorter months like Feb and Apr', () => {
    const member = { joined: '2024-01-31', salary: 15000 };
    // Leap year Feb 2024 -> 29th
    assert.equal(isSalaryDueOnDate(member, '2024-02-28'), false);
    assert.equal(isSalaryDueOnDate(member, '2024-02-29'), true);
    // Non-leap year Feb 2025 -> 28th
    assert.equal(isSalaryDueOnDate(member, '2025-02-28'), true);
    // April -> 30th
    assert.equal(isSalaryDueOnDate(member, '2025-04-30'), true);
  });

  await t.test('skips staff with zero salary or missing joining date', () => {
    assert.equal(isSalaryDueOnDate({ joined: '2025-01-28', salary: 0 }, '2026-11-28'), false);
    assert.equal(isSalaryDueOnDate({ joined: '', salary: 12000 }, '2026-11-28'), false);
  });

  await t.test('computes next salary date accurately', () => {
    assert.equal(getNextSalaryDate('2026-11-28', '2026-11-28'), '2026-12-28');
    assert.equal(getNextSalaryDate('2025-10-28', '2026-11-28'), '2026-11-28');
    assert.equal(getNextSalaryDate('2025-10-15', '2026-11-28'), '2026-12-15');
    assert.equal(dayOrdinal(1), '1st');
    assert.equal(dayOrdinal(2), '2nd');
    assert.equal(dayOrdinal(3), '3rd');
    assert.equal(dayOrdinal(11), '11th');
    assert.equal(dayOrdinal(28), '28th');
  });

  await t.test('creates admin-only notifications with staff name & salary without duplicates', () => {
    const base: AppState = {
      ...createEmptyState(),
      staff: [
        { id: 101, name: 'Arjun', role: 'Designer', phone: '9999999999', salary: 22500, joined: '2025-05-28' },
        { id: 102, name: 'Bala', role: 'Printer', phone: '8888888888', salary: 14000, joined: '2025-05-10' },
      ],
    };

    const first = syncStaffSalaryNotifications(base, '2026-11-28');
    assert.equal(first.addedCount, 1);
    assert.deepEqual(first.dueStaffNames, ['Arjun']);
    assert.equal(first.nextState.notifs.length, 1);

    const notif = first.nextState.notifs[0];
    assert.equal(notif.to, 'admin');
    assert.equal(notif.kind, 'salary');
    assert.ok(notif.text.includes('Arjun'));
    assert.ok(notif.text.includes('₹22,500'));
    assert.equal(
      notif.text,
      formatSalaryNotificationText(base.staff[0], '2026-11-28'),
    );

    // Running again on the same day does not duplicate the alert
    const second = syncStaffSalaryNotifications(first.nextState, '2026-11-28');
    assert.equal(second.addedCount, 0);
    assert.equal(second.nextState.notifs.length, 1);
  });
});
