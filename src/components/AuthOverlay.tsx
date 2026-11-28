import React, { useState } from 'react';
import type { AuthRecord, StaffMember } from '../types/billing.ts';
import {
  ASSET_IMAGES,
  getFails,
  hashPin,
  saveAuth,
  setFails,
  setSessionActive,
  setSessionUser,
} from '../utils/storage.ts';

interface AuthOverlayProps {
  authRecord: AuthRecord | null;
  defaultOwnerName: string;
  staff: StaffMember[];
  onSuccess: (userKey: string, ownerName?: string) => void;
  onFailLog: (text: string) => void;
  onWipeReset: () => void;
}

export const AuthOverlay: React.FC<AuthOverlayProps> = ({
  authRecord,
  defaultOwnerName,
  staff,
  onSuccess,
  onFailLog,
  onWipeReset,
}) => {
  const isSetup = !authRecord;
  const [ownerName, setOwnerName] = useState(defaultOwnerName);
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [userChoice, setUserChoice] = useState('admin');
  const [err, setErr] = useState('');
  const [failsCount, setFailsCount] = useState(0);
  const [lockUntil, setLockUntil] = useState(0);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [resetWord, setResetWord] = useState('');

  const loginStaff = staff.filter((s) => s.login);

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    const nm = ownerName.trim();
    if (!nm) return setErr('Enter your name');
    if (!/^\d{4,6}$/.test(pin)) return setErr('PIN must be 4 to 6 digits');
    if (pin !== confirmPin) return setErr('PINs do not match');

    const salt = Math.random().toString(36).slice(2);
    const hash = await hashPin(pin, salt);
    saveAuth({ name: nm, salt, hash });
    setSessionUser('admin');
    setSessionActive(true);
    onSuccess('admin', nm);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (Date.now() < lockUntil) {
      return setErr(`Too many attempts. Wait ${Math.ceil((lockUntil - Date.now()) / 1000)}s`);
    }
    if (!authRecord) return;

    let ok = false;
    if (userChoice === 'admin') {
      ok = (await hashPin(pin, authRecord.salt)) === authRecord.hash;
    } else {
      const idx = Number(userChoice);
      const s = staff[idx];
      ok = !!(s && s.login && (await hashPin(pin, s.login.salt)) === s.login.hash);
    }

    if (ok) {
      setFailsCount(0);
      if (userChoice !== 'admin') {
        const idx = Number(userChoice);
        const s = staff[idx];
        const f = getFails();
        if (s) delete f[s.id];
        setFails(f);
        setSessionUser(String(s.id));
        setSessionActive(true);
        onSuccess(String(s.id));
      } else {
        setSessionUser('admin');
        setSessionActive(true);
        onSuccess('admin');
      }
      return;
    }

    const nextFails = failsCount + 1;
    setFailsCount(nextFails);
    if (userChoice !== 'admin') {
      const idx = Number(userChoice);
      const s = staff[idx];
      if (s) {
        const f = getFails();
        f[s.id] = (f[s.id] || 0) + 1;
        setFails(f);
        if (f[s.id] >= 3) {
          onFailLog(`${s.name} entered wrong password ${f[s.id]} times`);
        }
      }
    }
    if (nextFails >= 5) {
      setLockUntil(Date.now() + 30000);
      setErr('Too many wrong PINs. Wait 30s');
    } else {
      setErr(`Wrong PIN (${5 - nextFails} tries left)`);
    }
  };

  if (showResetConfirm) {
    return (
      <div id="auth">
        <div className="ac">
          <img src={ASSET_IMAGES.logo} alt="Sakthi Digital Flex" />
          <h2>Reset App &amp; Erase Data</h2>
          <p>This erases ALL data on this device. Type DELETE to continue.</p>
          <div className="f">
            <label htmlFor="reset-word">Confirmation</label>
            <input
              id="reset-word"
              className="nm"
              value={resetWord}
              onChange={(e) => setResetWord(e.target.value)}
              placeholder="Type DELETE"
            />
          </div>
          <div className="aerr">{err}</div>
          <div className="acts">
            <button
              type="button"
              className="btn"
              onClick={() => {
                setShowResetConfirm(false);
                setResetWord('');
                setErr('');
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn d"
              onClick={() => {
                if (resetWord !== 'DELETE') {
                  setErr('Please type DELETE in uppercase');
                  return;
                }
                onWipeReset();
              }}
            >
              Erase &amp; Reset PIN
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div id="auth" data-testid="auth-overlay">
      <div className="ac">
        <img src={ASSET_IMAGES.logo} alt="Sakthi Digital Flex" />
        {isSetup ? (
          <form onSubmit={handleSetup}>
            <h2>Welcome! Set up your login</h2>
            <p>First time only · keeps your bills &amp; rates private</p>
            <div className="f">
              <label htmlFor="a_n">Your Name</label>
              <input
                id="a_n"
                className="nm"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
              />
            </div>
            <div className="f">
              <label htmlFor="a_p">Create PIN (4–6 digits)</label>
              <input
                id="a_p"
                type="password"
                inputMode="numeric"
                maxLength={6}
                placeholder="••••"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
              />
            </div>
            <div className="f">
              <label htmlFor="a_c">Confirm PIN</label>
              <input
                id="a_c"
                type="password"
                inputMode="numeric"
                maxLength={6}
                placeholder="••••"
                value={confirmPin}
                onChange={(e) => setConfirmPin(e.target.value)}
              />
            </div>
            <div className="aerr">{err}</div>
            <button type="submit" className="btn p">
              Save &amp; Open App
            </button>
          </form>
        ) : (
          <form onSubmit={handleLogin}>
            <h2>{authRecord.name}</h2>
            <p>Enter PIN to open Sakthi Digital Flex</p>
            {loginStaff.length > 0 && (
              <div className="f">
                <label htmlFor="a_u">Login as</label>
                <select
                  id="a_u"
                  value={userChoice}
                  onChange={(e) => setUserChoice(e.target.value)}
                >
                  <option value="admin">{authRecord.name} (Admin)</option>
                  {staff.map((s, idx) =>
                    s.login ? (
                      <option key={s.id} value={String(idx)}>
                        {s.name} ({s.role})
                      </option>
                    ) : null,
                  )}
                </select>
              </div>
            )}
            <div className="f">
              <label htmlFor="a_p">PIN</label>
              <input
                id="a_p"
                type="password"
                inputMode="numeric"
                maxLength={6}
                placeholder="••••"
                autoFocus
                value={pin}
                onChange={(e) => setPin(e.target.value)}
              />
            </div>
            <div className="aerr">{err}</div>
            <button type="submit" className="btn p">
              Unlock
            </button>
            <div className="mt-3">
              <button
                type="button"
                className="linkbtn"
                onClick={() => {
                  setErr('');
                  setShowResetConfirm(true);
                }}
              >
                Forgot PIN?
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
