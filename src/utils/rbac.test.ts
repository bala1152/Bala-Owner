import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canAccessPage,
  evaluateAccessGate,
  isApprovedManagerProfile,
  resolveInitialSignupRoleAndStatus,
  validateRegistrationInput,
} from './rbac.ts';

test('validateRegistrationInput validates required fields and password match', () => {
  const badName = validateRegistrationInput({
    fullName: 'A',
    email: 'exec@example.com',
    password: 'password123',
    confirmPassword: 'password123',
    requestedRole: 'Executive',
  });
  assert.equal(badName.valid, false);

  const badEmail = validateRegistrationInput({
    fullName: 'Ravi Kumar',
    email: 'not-an-email',
    password: 'password123',
    confirmPassword: 'password123',
    requestedRole: 'Executive',
  });
  assert.equal(badEmail.valid, false);

  const mismatch = validateRegistrationInput({
    fullName: 'Ravi Kumar',
    email: 'ravi@example.com',
    password: 'password123',
    confirmPassword: 'different',
    requestedRole: 'Executive',
  });
  assert.equal(mismatch.valid, false);

  const ok = validateRegistrationInput({
    fullName: '  Ravi Kumar  ',
    email: '  RAVI@Example.com ',
    password: 'password123',
    confirmPassword: 'password123',
    requestedRole: 'Manager',
  });
  assert.equal(ok.valid, true);
  assert.equal(ok.normalized?.email, 'ravi@example.com');
  assert.equal(ok.normalized?.fullName, 'Ravi Kumar');
  assert.equal(ok.normalized?.requestedRole, 'Manager');
});

test('resolveInitialSignupRoleAndStatus blocks self-granting Manager privileges', () => {
  const execSignup = resolveInitialSignupRoleAndStatus('Executive');
  assert.deepEqual(execSignup, {
    role: 'Executive',
    requestedRole: 'Executive',
    approvalStatus: 'Pending',
  });

  const mgrRequest = resolveInitialSignupRoleAndStatus('Manager');
  assert.deepEqual(mgrRequest, {
    role: 'Executive',
    requestedRole: 'Manager',
    approvalStatus: 'Pending',
  });
});

test('evaluateAccessGate returns exact approval restriction messages', () => {
  const pending = evaluateAccessGate({ role: 'Executive', approvalStatus: 'Pending' });
  assert.equal(pending.allowed, false);
  assert.equal(pending.message, 'Your account is waiting for Manager approval.');

  const rejected = evaluateAccessGate({ role: 'Executive', approvalStatus: 'Rejected' });
  assert.equal(rejected.allowed, false);
  assert.equal(rejected.message, 'Your registration request has been rejected.');

  const suspended = evaluateAccessGate({ role: 'Executive', approvalStatus: 'Suspended' });
  assert.equal(suspended.allowed, false);
  assert.match(suspended.message, /suspended/i);

  const approved = evaluateAccessGate({ role: 'Executive', approvalStatus: 'Approved' });
  assert.equal(approved.allowed, true);
});

test('RBAC page permissions restrict Manager-only sections from Executives', () => {
  const manager = { role: 'Manager' as const, approvalStatus: 'Approved' as const };
  const approvedExec = { role: 'Executive' as const, approvalStatus: 'Approved' as const };
  const pendingExec = { role: 'Executive' as const, approvalStatus: 'Pending' as const };

  assert.equal(isApprovedManagerProfile(manager), true);
  assert.equal(isApprovedManagerProfile(approvedExec), false);
  assert.equal(canAccessPage('registrations', manager), true);
  assert.equal(canAccessPage('settings', manager), true);
  assert.equal(canAccessPage('registrations', approvedExec), false);
  assert.equal(canAccessPage('settings', approvedExec), false);
  assert.equal(canAccessPage('staff', approvedExec), false);
  assert.equal(canAccessPage('trash', approvedExec), false);
  assert.equal(canAccessPage('dashboard', approvedExec), true);
  assert.equal(canAccessPage('totalbills', approvedExec), true);
  assert.equal(canAccessPage('newbill', approvedExec), true);
  assert.equal(canAccessPage('dashboard', pendingExec), false);
});
