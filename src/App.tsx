import type { Session, User } from '@supabase/supabase-js';
import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { AuthOverlay, shouldClearUnrememberedSession } from './components/AuthOverlay.tsx';
import { ConfirmModal } from './components/ConfirmModal.tsx';
import { type ChartPeriod, OrderStatusCard, SalesOverviewCard } from './components/DashboardCharts.tsx';
import { Icon, type IconName } from './components/Icon.tsx';
import type { BillPrefill } from './components/NewBillPage.tsx';
import { NotificationDropdown } from './components/NotificationDropdown.tsx';
import type { ModalRequest } from './components/ShopPages.tsx';
import { isSupabaseConfigured, supabase } from './lib/supabase.ts';

const ActionModals = lazy(() =>
  import('./components/ActionModals.tsx').then((m) => ({ default: m.ActionModals })),
);
const BillViewModal = lazy(() =>
  import('./components/BillViewModal.tsx').then((m) => ({ default: m.BillViewModal })),
);
const NewBillPage = lazy(() =>
  import('./components/NewBillPage.tsx').then((m) => ({ default: m.NewBillPage })),
);
const PrintPreviewModal = lazy(() =>
  import('./components/PrintPreviewModal.tsx').then((m) => ({ default: m.PrintPreviewModal })),
);
const RegistrationRequestsPage = lazy(() =>
  import('./components/RegistrationRequestsPage.tsx').then((m) => ({
    default: m.RegistrationRequestsPage,
  })),
);
const SecondaryPages = lazy(() =>
  import('./components/ShopPages.tsx').then((m) => ({ default: m.SecondaryPages })),
);
const TotalBillsPage = lazy(() =>
  import('./components/TotalBillsPage.tsx').then((m) => ({ default: m.TotalBillsPage })),
);
const UpiPayModal = lazy(() =>
  import('./components/UpiPayModal.tsx').then((m) => ({ default: m.UpiPayModal })),
);

const CLOUD_SYNCED_UID_KEY = 'sakthi_cloud_synced_uid';
const AUTH_ME_TIMEOUT_MS = 12_000;
const WORKSPACE_TIMEOUT_MS = 15_000;
const SESSION_BOOT_TIMEOUT_MS = 8_000;

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  timeoutMessage: string,
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new Error(timeoutMessage);
    }
    throw new Error('Network error: Unable to reach the server. Check your connection and try again.');
  } finally {
    window.clearTimeout(timer);
  }
}
import type { AppNotification, UserProfile } from './types/auth.ts';
import type {
  AppSettings,
  AppState,
  Customer,
  DesignFile,
  Expense,
  Invoice,
  InvoiceItem,
  JobOrder,
  JobStage,
  PrintSize,
  Product,
  Purchase,
  Quotation,
  QuoteStatus,
  StaffMember,
  StockItem,
} from './types/billing.ts';
import {
  advOf,
  applyInvoicePayment,
  istatus,
  money,
  nid,
  pad,
  periodRange,
  rangeStats,
  sum,
  today,
} from './utils/billing.ts';
import { deleteCloudinaryImage, getOptimizedCloudinaryUrl } from './utils/cloudinary.ts';
import { evaluateAccessGate, isApprovedManagerProfile } from './utils/rbac.ts';
import { syncStaffSalaryNotifications } from './utils/salary.ts';
import {
  ASSET_IMAGES,
  STORAGE_KEY,
  createEmptyState,
  createTrashEntry,
  getAuth,
  getSessionUser,
  isSessionActive,
  loadState,
  restoreTrashEntry,
  saveAuth,
  saveState,
  setSessionActive,
  setSessionUser,
  snapTrash,
} from './utils/storage.ts';

interface NavSubItem {
  id: string;
  label: string;
}

interface NavGroup {
  id: string;
  label: string;
  icon: IconName;
  sub?: NavSubItem[];
}

const NAV: NavGroup[] = [
  { id: 'dashboard', label: 'Dashboard', icon: 'dash' },
  {
    id: 'bill',
    label: 'Billing / Invoice',
    icon: 'bill',
    sub: [
      { id: 'newbill', label: 'New Bill' },
      { id: 'invoices', label: 'Invoice History' },
    ],
  },
  { id: 'totalbills', label: 'Total Bills', icon: 'bill' },
  { id: 'quotations', label: 'Quotations', icon: 'quote' },
  { id: 'jobs', label: 'Job Orders', icon: 'job' },
  { id: 'customers', label: 'Customers', icon: 'cust' },
  {
    id: 'prod',
    label: 'Products & Services',
    icon: 'prod',
    sub: [{ id: 'products', label: 'Products & Rates' }],
  },
  { id: 'designfiles', label: 'Design Files', icon: 'file' },
  {
    id: 'stk',
    label: 'Purchases & Stock',
    icon: 'stock',
    sub: [
      { id: 'purchases', label: 'Purchases' },
      { id: 'stock', label: 'Stock' },
    ],
  },
  { id: 'payments', label: 'Payments & Dues', icon: 'rupee' },
  { id: 'expenses', label: 'Expenses', icon: 'exp' },
  { id: 'delivery', label: 'Delivery', icon: 'del' },
  {
    id: 'rep',
    label: 'Reports & Analytics',
    icon: 'rep',
    sub: [
      { id: 'reports', label: 'Sales & Profit Report' },
      { id: 'dues', label: 'Outstanding Report' },
    ],
  },
  { id: 'registrations', label: 'Registration Requests', icon: 'shield' },
  { id: 'staff', label: 'Add Staff', icon: 'staff' },
  { id: 'trash', label: 'Recycle Bin', icon: 'trash' },
  { id: 'settings', label: 'Settings', icon: 'set' },
];

const ADMIN_PAGES = ['registrations', 'staff', 'settings', 'trash'];
const REPORT_PAGES = ['reports', 'dues'];
const LOGIN_CHANNEL_KEY = 'sakthi_login_channel';
const STAFF_CODE_NAME_KEY = 'sakthi_staff_code_name';

function isOtpOnlyAccessToken(accessToken?: string): boolean {
  if (!accessToken) return false;
  try {
    const parts = accessToken.split('.');
    if (parts.length !== 3) return false;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const payload = JSON.parse(window.atob(padded)) as { amr?: Array<{ method?: string }> };
    if (!Array.isArray(payload.amr) || payload.amr.length === 0) return false;
    const methods = payload.amr.map((m) => String(m?.method || '').toLowerCase());
    return methods.includes('otp') && !methods.includes('password');
  } catch {
    return false;
  }
}

const PAGE_TO_PATH: Record<string, string> = {
  dashboard: '/',
  newbill: '/new-bill',
  invoices: '/invoices',
  totalbills: '/total-bills',
  quotations: '/quotations',
  jobs: '/jobs',
  customers: '/customers',
  products: '/products',
  designfiles: '/design-files',
  purchases: '/purchases',
  stock: '/stock',
  payments: '/payments',
  expenses: '/expenses',
  reports: '/reports',
  dues: '/dues',
  registrations: '/registrations',
  staff: '/staff',
  trash: '/trash',
  settings: '/settings',
};

const PATH_TO_PAGE: Record<string, string> = Object.fromEntries(
  Object.entries(PAGE_TO_PATH).map(([pageId, routePath]) => [routePath, pageId]),
);

function resolveInitialPage(): string {
  try {
    const cleanPath = window.location.pathname.replace(/\/+$/, '') || '/';
    return PATH_TO_PAGE[cleanPath] || 'dashboard';
  } catch {
    return 'dashboard';
  }
}

function isAutostartMode(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('autostart') === '1';
  } catch {
    return false;
  }
}

export default function App() {
  const [state, setState] = useState<AppState>(() => loadState());
  const latestStateRef = useRef<AppState>(state);
  const loadedUidRef = useRef<string | null>(null);
  const profileInFlightRef = useRef<{ uid: string; promise: Promise<void> } | null>(null);
  const workspaceInFlightRef = useRef<{ uid: string; promise: Promise<void> } | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

  const [authReady, setAuthReady] = useState(!supabase);
  const [supabaseUser, setSupabaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [appNotifications, setAppNotifications] = useState<AppNotification[]>([]);
  const [unreadNotifCount, setUnreadNotifCount] = useState(0);
  const [pendingRequestsCount, setPendingRequestsCount] = useState(0);
  const [notifDropdownOpen, setNotifDropdownOpen] = useState(false);
  const [regRealtimeTick, setRegRealtimeTick] = useState(0);
  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState(false);
  const [loginChannel, setLoginChannel] = useState<'manager' | 'admin_secret'>(() => {
    try {
      return localStorage.getItem(LOGIN_CHANNEL_KEY) === 'admin_secret'
        ? 'admin_secret'
        : 'manager';
    } catch {
      return 'manager';
    }
  });
  const [staffCodeName, setStaffCodeName] = useState<string>(() => {
    try {
      return localStorage.getItem(STAFF_CODE_NAME_KEY) || '';
    } catch {
      return '';
    }
  });
  const [authModalOpen, setAuthModalOpen] = useState(false);

  const updateLoginChannel = useCallback(
    (channel: 'manager' | 'admin_secret', staffName?: string) => {
      setLoginChannel(channel);
      const cleanName = channel === 'admin_secret' ? (staffName || '').trim() : '';
      setStaffCodeName(cleanName);
      try {
        if (channel === 'admin_secret') {
          localStorage.setItem(LOGIN_CHANNEL_KEY, 'admin_secret');
          if (cleanName) localStorage.setItem(STAFF_CODE_NAME_KEY, cleanName);
          else localStorage.removeItem(STAFF_CODE_NAME_KEY);
        } else {
          localStorage.removeItem(LOGIN_CHANNEL_KEY);
          localStorage.removeItem(STAFF_CODE_NAME_KEY);
        }
      } catch {
        // ignore storage errors
      }
    },
    [],
  );
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceError, setWorkspaceError] = useState('');
  const [workspaceLoaded, setWorkspaceLoaded] = useState(false);
  const [saveTick, setSaveTick] = useState(0);
  const [syncedTick, setSyncedTick] = useState(0);
  const [syncVersion, setSyncVersion] = useState(0);
  const saveImmediateRef = useRef(false);

  const [authRecord, setAuthRecord] = useState(() => getAuth());
  const [, setAuthenticated] = useState<boolean>(() => {
    setSessionActive(true);
    return true;
  });
  const [curUser, setCurUser] = useState<string>(() => (isAutostartMode() ? 'admin' : getSessionUser()));

  const [page, setPage] = useState<string>(() => {
    const initial = resolveInitialPage();
    if (getSessionUser() !== 'admin' && ADMIN_PAGES.includes(initial)) {
      return 'dashboard';
    }
    return initial;
  });
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [searchQ, setSearchQ] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);

  const [salesTab, setSalesTab] = useState<ChartPeriod>('Daily');
  const [statOpen, setStatOpen] = useState(false);
  const [statTab, setStatTab] = useState<ChartPeriod>('Daily');

  const [prefill, setPrefill] = useState<BillPrefill | null>(null);
  const editReturnPageRef = useRef<'invoices' | 'totalbills' | 'payments'>('invoices');
  const [viewInvId, setViewInvId] = useState<string | null>(null);
  const [viewInvSnapshot, setViewInvSnapshot] = useState<Invoice | null>(null);
  const [printInvId, setPrintInvId] = useState<string | null>(null);
  const [printInvSnapshot, setPrintInvSnapshot] = useState<Invoice | null>(null);
  const [printOptions, setPrintOptions] = useState<{ autoPrint?: boolean; pdfMode?: boolean }>({});
  const [upiPayInvId, setUpiPayInvId] = useState<string | null>(null);
  const [actionModal, setActionModal] = useState<ModalRequest | null>(null);
  const [confirmDlg, setConfirmDlg] = useState<{
    title: string;
    message: string;
    confirmLabel?: string;
    danger?: boolean;
    onConfirm: () => void;
  } | null>(null);

  const [toastState, setToastState] = useState<{
    text: string;
    undoLabel?: string;
    onUndo?: () => void;
  } | null>(null);

  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((text: string, undoLabel?: string, onUndo?: () => void) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToastState({ text, undoLabel, onUndo });
    toastTimerRef.current = window.setTimeout(
      () => setToastState(null),
      undoLabel ? 9000 : 2600,
    );
  }, []);

  const commitState = useCallback((updater: (prev: AppState) => AppState) => {
    const prev = latestStateRef.current;
    const next = updater(prev);
    if (next === prev) return;
    latestStateRef.current = next;
    saveState(next);
    setState(next);
    if (loadedUidRef.current) {
      setSaveTick((t) => t + 1);
    }
  }, []);

  const loadCloudWorkspace = useCallback(async (session: Session) => {
    const uid = session.user.id;
    if (workspaceInFlightRef.current?.uid === uid) {
      return workspaceInFlightRef.current.promise;
    }

    const run = (async () => {
      const startedAt = Date.now();
      setWorkspaceLoading(true);
      setWorkspaceError('');
      try {
        let alreadySyncedForUser = false;
        try {
          alreadySyncedForUser = localStorage.getItem(CLOUD_SYNCED_UID_KEY) === uid;
        } catch {
          alreadySyncedForUser = false;
        }

        let localMigrationSeed: AppState | null = null;
        if (!alreadySyncedForUser) {
          try {
            if (localStorage.getItem(STORAGE_KEY)) {
              const cached = loadState();
              if (!cached.demo || cached.invoices.length > 0 || cached.customers.length > 0) {
                localMigrationSeed = cached;
              }
            }
          } catch {
            localMigrationSeed = null;
          }
        }

        const resp = await fetchWithTimeout(
          '/api/workspace',
          {
            method: localMigrationSeed ? 'POST' : 'GET',
            cache: 'no-store',
            headers: {
              ...(localMigrationSeed ? { 'Content-Type': 'application/json' } : {}),
              Authorization: `Bearer ${session.access_token}`,
            },
            ...(localMigrationSeed
              ? { body: JSON.stringify({ workspace: localMigrationSeed }) }
              : {}),
          },
          WORKSPACE_TIMEOUT_MS,
          'Workspace loading timed out. Your Supabase database may be waking up — click Retry.',
        );
        const payload = (await resp.json().catch(() => ({}))) as {
          workspace?: AppState;
          error?: string;
        };
        if (!resp.ok || !payload.workspace) {
          console.warn(`[workspace] failed status=${resp.status} ms=${Date.now() - startedAt}`);
          throw new Error(
            resp.status === 504 || resp.status === 503
              ? payload.error ||
                  'Database service is temporarily slow or restarting. Please wait a moment and click Retry.'
              : payload.error || 'Unable to load your workspace. Please try again.',
          );
        }

        console.info(`[workspace] loaded ms=${Date.now() - startedAt}`);
        const synced = syncStaffSalaryNotifications(payload.workspace, today());
        const finalState = synced.nextState;
        saveState(finalState);
        try {
          localStorage.setItem(CLOUD_SYNCED_UID_KEY, uid);
        } catch {
          // ignore storage quota errors
        }
        latestStateRef.current = finalState;
        loadedUidRef.current = uid;
        setState(finalState);
        setWorkspaceLoaded(true);

        const localPinAuth = getAuth();
        if (isAutostartMode() || !localPinAuth || isSessionActive()) {
          if (!localPinAuth || isAutostartMode()) {
            setSessionUser('admin');
            setSessionActive(true);
          }
          setCurUser(localPinAuth && !isAutostartMode() ? getSessionUser() : 'admin');
          setAuthRecord(localPinAuth);
          setAuthenticated(true);
          setAuthModalOpen(false);
        } else {
          setAuthRecord(localPinAuth);
          setAuthenticated(false);
        }

        if (synced.addedCount > 0) {
          setSaveTick((t) => t + 1);
        }
      } catch (error) {
        loadedUidRef.current = null;
        setWorkspaceLoaded(false);
        setWorkspaceError(
          error instanceof Error ? error.message : 'Unable to load your workspace. Please try again.',
        );
      } finally {
        setWorkspaceLoading(false);
        if (workspaceInFlightRef.current?.uid === uid) {
          workspaceInFlightRef.current = null;
        }
      }
    })();

    workspaceInFlightRef.current = { uid, promise: run };
    return run;
  }, []);

  const loadUserProfileAndGate = useCallback(
    async (session: Session, opts?: { loadWorkspaceIfAllowed?: boolean; force?: boolean }) => {
      const uid = session.user.id;
      if (!opts?.force && profileInFlightRef.current?.uid === uid) {
        return profileInFlightRef.current.promise;
      }

      const run = (async () => {
        const startedAt = Date.now();
        setProfileLoading(true);
        setProfileError('');
        try {
          const shouldLoadWorkspace =
            opts?.loadWorkspaceIfAllowed !== false && loadedUidRef.current !== uid;

          // If this user has already synced before on this browser, fetch workspace in parallel with /api/auth/me
          let canSpeculativelyLoadWorkspace = false;
          if (shouldLoadWorkspace) {
            try {
              canSpeculativelyLoadWorkspace = localStorage.getItem(CLOUD_SYNCED_UID_KEY) === uid;
            } catch {
              canSpeculativelyLoadWorkspace = false;
            }
          }

          const workspacePromise = canSpeculativelyLoadWorkspace
            ? loadCloudWorkspace(session).catch(() => undefined)
            : null;

          const callAuthMe = async (accessToken: string) =>
            fetchWithTimeout(
              '/api/auth/me',
              {
                cache: 'no-store',
                headers: {
                  Authorization: `Bearer ${accessToken}`,
                },
              },
              AUTH_ME_TIMEOUT_MS,
              'Account verification timed out. Supabase may be waking up or temporarily unreachable — click Retry.',
            );

          let activeSession = session;
          let resp = await callAuthMe(activeSession.access_token);

          // On genuine 401 (expired token), attempt one silent refresh before signing out
          if (resp.status === 401 && supabase) {
            console.warn('[auth] /api/auth/me returned 401; attempting session refresh');
            const refreshed = await Promise.race([
              supabase.auth.refreshSession(),
              new Promise<{ data: { session: null }; error: Error }>((resolve) =>
                window.setTimeout(
                  () => resolve({ data: { session: null }, error: new Error('refresh_timeout') }),
                  6_000,
                ),
              ),
            ]).catch(() => ({ data: { session: null }, error: new Error('refresh_failed') }));

            if (refreshed.data?.session) {
              activeSession = refreshed.data.session;
              resp = await callAuthMe(activeSession.access_token);
            } else {
              await supabase.auth.signOut().catch(() => undefined);
              showToast('Your session expired. Please sign in again.');
              return;
            }
          }

          if (resp.status === 401 && supabase) {
            await supabase.auth.signOut().catch(() => undefined);
            showToast('Your session expired. Please sign in again.');
            return;
          }

          const payload = (await resp.json().catch(() => ({}))) as {
            profile?: UserProfile;
            accessAllowed?: boolean;
            unreadNotifications?: number;
            pendingRequestsCount?: number;
            notifications?: AppNotification[];
            error?: string;
          };

          if (!resp.ok || !payload.profile) {
            console.warn(`[auth] /api/auth/me failed status=${resp.status} ms=${Date.now() - startedAt}`);
            if (resp.status === 504 || resp.status === 503) {
              throw new Error(
                payload.error ||
                  'Supabase authentication/database is temporarily slow or unavailable. Please wait a moment and click Retry.',
              );
            }
            throw new Error(
              payload.error || 'Account profile could not be verified. Please click Retry.',
            );
          }

          console.info(
            `[auth] verified role=${payload.profile.role} status=${payload.profile.approvalStatus} ms=${Date.now() - startedAt}`,
          );

          setUserProfile(payload.profile);
          setAppNotifications(Array.isArray(payload.notifications) ? payload.notifications : []);
          setUnreadNotifCount(Number(payload.unreadNotifications) || 0);
          setPendingRequestsCount(Number(payload.pendingRequestsCount) || 0);

          if (payload.profile.role !== 'Manager') {
            setPage((cur) => (ADMIN_PAGES.includes(cur) ? 'dashboard' : cur));
          }

          if (payload.accessAllowed && shouldLoadWorkspace) {
            if (workspacePromise && activeSession === session) {
              await workspacePromise;
            } else if (loadedUidRef.current !== uid) {
              await loadCloudWorkspace(activeSession);
            }
          } else if (!payload.accessAllowed) {
            loadedUidRef.current = null;
            setWorkspaceLoaded(false);
            setWorkspaceError('');
          }
        } catch (error) {
          console.warn(
            `[auth] verification error ms=${Date.now() - startedAt}:`,
            error instanceof Error ? error.message : 'unknown',
          );
          setProfileError(
            error instanceof Error
              ? error.message
              : 'Unable to verify your account status. Please click Retry.',
          );
        } finally {
          setProfileLoading(false);
          if (profileInFlightRef.current?.uid === uid) {
            profileInFlightRef.current = null;
          }
        }
      })();

      profileInFlightRef.current = { uid, promise: run };
      return run;
    },
    [loadCloudWorkspace, showToast],
  );

  const refreshNotifications = useCallback(async () => {
    if (!supabase) return;
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;
    try {
      const resp = await fetch('/api/notifications', {
        cache: 'no-store',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!resp.ok) return;
      const payload = (await resp.json().catch(() => ({}))) as {
        notifications?: AppNotification[];
        unreadCount?: number;
      };
      if (Array.isArray(payload.notifications)) {
        setAppNotifications(payload.notifications);
        setUnreadNotifCount(Number(payload.unreadCount) || 0);
      }
    } catch {
      // ignore transient network errors
    }
  }, []);

  const handleMarkNotificationRead = useCallback(async (id: string) => {
    setAppNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    setUnreadNotifCount((c) => Math.max(0, c - 1));
    if (!supabase) return;
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;
    await fetch('/api/notifications', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ id }),
    }).catch(() => undefined);
  }, []);

  const handleMarkAllNotificationsRead = useCallback(async () => {
    setAppNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
    setUnreadNotifCount(0);
    if (!supabase) return;
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;
    await fetch('/api/notifications', {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ markAll: true }),
    }).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!supabase) {
      setAuthReady(true);
      return;
    }

    let mounted = true;
    const client = supabase;

    const applySession = (session: Session | null, event?: string) => {
      if (!mounted) return;
      setAuthReady(true);
      if (event === 'PASSWORD_RECOVERY') {
        setPasswordRecoveryMode(true);
      }
      setSupabaseUser(session?.user ?? null);
      if (!session?.user) {
        loadedUidRef.current = null;
        setLoginChannel('manager');
        setStaffCodeName('');
        try {
          localStorage.removeItem(LOGIN_CHANNEL_KEY);
          localStorage.removeItem(STAFF_CODE_NAME_KEY);
        } catch {
          // ignore
        }
        setUserProfile(null);
        setProfileLoading(false);
        setProfileError('');
        setAppNotifications([]);
        setUnreadNotifCount(0);
        setPendingRequestsCount(0);
        setWorkspaceLoaded(false);
        setWorkspaceLoading(false);
        setWorkspaceError('');
        return;
      }
      if (isOtpOnlyAccessToken(session.access_token)) {
        setLoginChannel('admin_secret');
        try {
          localStorage.setItem(LOGIN_CHANNEL_KEY, 'admin_secret');
        } catch {
          // ignore
        }
      }
      if (event === 'TOKEN_REFRESHED' && loadedUidRef.current === session.user.id) {
        return;
      }
      void loadUserProfileAndGate(session, { loadWorkspaceIfAllowed: true });
    };

    const bootAuth = async () => {
      try {
        if (shouldClearUnrememberedSession()) {
          await Promise.race([
            client.auth.signOut().catch(() => undefined),
            new Promise((resolve) => window.setTimeout(resolve, 4_000)),
          ]);
        }
        const sessionRes = await Promise.race([
          client.auth.getSession(),
          new Promise<{ data: { session: null } }>((resolve) =>
            window.setTimeout(() => {
              console.warn('[auth] getSession timed out during boot');
              resolve({ data: { session: null } });
            }, SESSION_BOOT_TIMEOUT_MS),
          ),
        ]);
        applySession(sessionRes.data.session ?? null, 'BOOT');
      } catch (err) {
        console.warn('[auth] bootAuth error:', err instanceof Error ? err.message : 'unknown');
        applySession(null, 'BOOT');
      }
    };

    void bootAuth();

    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((event, session) => {
      if (event === 'INITIAL_SESSION') return;
      applySession(session ?? null, event);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [loadUserProfileAndGate]);

  // Real-time Supabase subscriptions for notifications & account approval updates
  const supabaseUserId = supabaseUser?.id ?? null;
  const isApprovedMgr = isApprovedManagerProfile(userProfile);

  useEffect(() => {
    if (!supabase || !supabaseUserId) return;
    const client = supabase;
    const uid = supabaseUserId;
    let mgrRefreshTimer: number | null = null;

    const channel = client
      .channel(`rbac-realtime-${uid}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'app_notifications',
          filter: `recipient_id=eq.${uid}`,
        },
        (payload) => {
          void refreshNotifications();
          const row = payload.new as Record<string, unknown> | undefined;
          if (row?.title) {
            showToast(String(row.title));
          }
          if (row?.notification_type === 'registration_request') {
            setRegRealtimeTick((t) => t + 1);
            setPendingRequestsCount((c) => c + 1);
          }
        },
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'profiles',
          filter: `id=eq.${uid}`,
        },
        () => {
          void client.auth.getSession().then(({ data }) => {
            if (data.session) {
              void loadUserProfileAndGate(data.session, {
                loadWorkspaceIfAllowed: true,
                force: true,
              });
            }
          });
        },
      );

    if (isApprovedMgr) {
      channel.on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'profiles',
        },
        () => {
          setRegRealtimeTick((t) => t + 1);
          if (mgrRefreshTimer) window.clearTimeout(mgrRefreshTimer);
          mgrRefreshTimer = window.setTimeout(() => {
            void client.auth.getSession().then(({ data }) => {
              if (data.session) {
                void loadUserProfileAndGate(data.session, {
                  loadWorkspaceIfAllowed: false,
                  force: true,
                });
              }
            });
          }, 350);
        },
      );
    }

    channel.subscribe();
    return () => {
      if (mgrRefreshTimer) window.clearTimeout(mgrRefreshTimer);
      void client.removeChannel(channel);
    };
  }, [loadUserProfileAndGate, refreshNotifications, showToast, supabaseUserId, isApprovedMgr]);

  useEffect(() => {
    if (saveTick === 0 || !loadedUidRef.current || !supabase) return;
    const uid = loadedUidRef.current;
    const targetTick = saveTick;
    const delayMs = saveImmediateRef.current ? 0 : 700;
    saveImmediateRef.current = false;
    const timer = window.setTimeout(() => {
      const snapshot = latestStateRef.current;
      saveQueueRef.current = saveQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          if (!supabase) return;
          const { data } = await supabase.auth.getSession();
          const session = data.session;
          if (!session || session.user.id !== uid) return;
          const resp = await fetch('/api/workspace', {
            method: 'PUT',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({ workspace: snapshot }),
          });
          if (!resp.ok) {
            const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
            throw new Error(errBody.error || 'Unable to sync your changes.');
          }
          setSyncedTick((prev) => Math.max(prev, targetTick));
          setSyncVersion((v) => v + 1);
        })
        .catch((err) => {
          console.error('Workspace sync failed:', err);
          setSyncedTick((prev) => Math.max(prev, targetTick));
          showToast(err instanceof Error ? err.message : 'Unable to sync your changes.');
        });
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [saveTick, showToast]);

  const isStaffCodeOnly = loginChannel === 'admin_secret';
  const isApprovedSession = !isSupabaseConfigured
    ? true
    : Boolean(supabaseUser && userProfile && evaluateAccessGate(userProfile).allowed);
  const isManager = isStaffCodeOnly
    ? false
    : isSupabaseConfigured
      ? isApprovedManagerProfile(userProfile) && curUser === 'admin'
      : curUser === 'admin';
  const isAdmin = isManager;
  const meStaff =
    isAdmin || isStaffCodeOnly
      ? null
      : state.staff.find((s) => String(s.id) === curUser) || null;
  const canEditCustomers = isStaffCodeOnly
    ? false
    : isAdmin || (userProfile ? userProfile.permissions.canEditCustomers : Boolean(meStaff?.canEdit));
  const canEditProducts = isStaffCodeOnly
    ? false
    : isAdmin || (userProfile ? userProfile.permissions.canEditProducts : Boolean(meStaff?.canEdit));
  const canCancelBills = isStaffCodeOnly
    ? false
    : isAdmin || (userProfile ? userProfile.permissions.canCancelBills : Boolean(meStaff?.canEdit));
  const canEdit = isStaffCodeOnly
    ? false
    : isAdmin || Boolean(meStaff?.canEdit) || canCancelBills;
  const who = isStaffCodeOnly
    ? staffCodeName || 'Staff'
    : userProfile
      ? userProfile.fullName
      : isAdmin
        ? state.settings.owner || 'Admin'
        : meStaff?.name || 'Staff';

  const appendNotification = useCallback(
    (baseState: AppState, text: string, to = 'all', byOverride?: string): AppState => {
      const seen: Record<string, boolean> = {};
      if (!byOverride) seen[curUser] = true;
      const nextNotifs = [
        {
          id: Date.now() + Math.random(),
          ts: new Date().toISOString(),
          by: byOverride || who,
          text,
          to,
          seen,
        },
        ...(baseState.notifs || []),
      ].slice(0, 100);
      return { ...baseState, notifs: nextNotifs };
    },
    [curUser, who],
  );

  const handleUndoTrash = useCallback(
    (entryId: number) => {
      if (!isAdmin) {
        showToast('Admin only');
        return;
      }
      commitState((prev) => {
        const entry = (prev.trash || []).find((x) => x.id === entryId);
        if (!entry) return prev;
        return restoreTrashEntry(prev, entry);
      });
      showToast('Restored');
    },
    [commitState, isAdmin, showToast],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPrintInvId(null);
        setPrintInvSnapshot(null);
        setPrintOptions({});
        setUpiPayInvId(null);
        setViewInvId(null);
        setViewInvSnapshot(null);
        setActionModal(null);
        setConfirmDlg(null);
      }
      if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'z' &&
        isAdmin &&
        !/INPUT|TEXTAREA|SELECT/.test((document.activeElement as HTMLElement)?.tagName || '')
      ) {
        if (state.trash && state.trash.length > 0) {
          e.preventDefault();
          handleUndoTrash(state.trash[0].id);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleUndoTrash, isAdmin, state.trash]);

  useEffect(() => {
    const syncSalary = () => {
      commitState((prev) => syncStaffSalaryNotifications(prev, today()).nextState);
    };
    syncSalary();
    const timer = window.setInterval(syncSalary, 60_000);
    window.addEventListener('focus', syncSalary);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', syncSalary);
    };
  }, [commitState, workspaceLoaded]);

  useEffect(() => {
    if (!isManager && REPORT_PAGES.includes(page)) {
      setPage('dashboard');
      try {
        window.history.replaceState({ page: 'dashboard' }, '', '/');
      } catch {
        // ignore history API errors
      }
    }
  }, [isManager, page]);

  const go = useCallback(
    (p: string) => {
      if (!isManager && REPORT_PAGES.includes(p)) {
        showToast('Reports & Analytics is Manager only');
        return;
      }
      if (!isAdmin && !isStaffCodeOnly && ADMIN_PAGES.includes(p)) {
        showToast('Admin only');
        return;
      }
      if (p !== 'newbill') setPrefill(null);
      setPage(p);
      setSidebarOpen(false);
      const nextPath = PAGE_TO_PATH[p] || '/';
      try {
        const curPath = window.location.pathname.replace(/\/+$/, '') || '/';
        if (curPath !== nextPath) {
          window.history.pushState({ page: p }, '', nextPath + window.location.search);
        }
      } catch {
        // ignore history API errors
      }
      window.scrollTo(0, 0);
    },
    [isAdmin, isManager, isStaffCodeOnly, showToast],
  );

  useEffect(() => {
    const onPopState = () => {
      const target = resolveInitialPage();
      if (
        (!isManager && REPORT_PAGES.includes(target)) ||
        (!isAdmin && !isStaffCodeOnly && ADMIN_PAGES.includes(target))
      ) {
        setPage('dashboard');
      } else {
        setPage(target);
      }
      setSidebarOpen(false);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [isAdmin, isManager, isStaffCodeOnly]);

  const handleLogout = async () => {
    setStatOpen(false);
    setStatTab('Daily');
    setNotifDropdownOpen(false);
    setSessionUser(null);
    setSessionActive(false);
    setAuthenticated(false);
    setPasswordRecoveryMode(false);
    updateLoginChannel('manager');
    setAuthRecord(getAuth());
    setUserProfile(null);
    setAppNotifications([]);
    setUnreadNotifCount(0);
    setPendingRequestsCount(0);
    loadedUidRef.current = null;
    setWorkspaceLoaded(false);
    try {
      if (supabase) {
        await supabase.auth.signOut();
      }
    } catch {
      // ignore sign-out errors
    }
  };

  const withTrashDelete = (
    label: string,
    mutator: (draft: AppState) => AppState,
    toastMsg: string,
    includeNext = false,
  ) => {
    if (!isAdmin) {
      showToast('Admin only');
      return;
    }
    let createdEntryId: number | null = null;
    commitState((prev) => {
      const snap = snapTrash(prev);
      const nextAfter = mutator(prev);
      const entry = createTrashEntry(
        snap,
        nextAfter,
        label,
        who,
        includeNext ? prev.settings.next : undefined,
      );
      if (entry) {
        createdEntryId = entry.id;
        return {
          ...nextAfter,
          trash: [entry, ...(nextAfter.trash || [])].slice(0, 60),
        };
      }
      return nextAfter;
    });
    if (createdEntryId !== null) {
      const undoId = createdEntryId;
      showToast(toastMsg, 'Undo', () => handleUndoTrash(undoId));
    } else {
      showToast(toastMsg);
    }
  };

  const handleRecordPayment = (
    invoiceId: string,
    amount: number,
    method: string,
    extraDiscount: number,
  ) => {
    const target = state.invoices.find((x) => x.id === invoiceId);
    if (!target) {
      showToast('Select an invoice');
      return;
    }
    const res = applyInvoicePayment(target, amount, extraDiscount);
    if (res.appliedAmount <= 0 && res.appliedDiscount <= 0) {
      showToast('Enter a valid amount');
      return;
    }
    commitState((prev) => {
      const nextInvoices = prev.invoices.map((inv) => {
        if (inv.id !== invoiceId) return inv;
        const discAdj =
          res.appliedDiscount > 0
            ? [
                ...(inv.discAdj || []),
                { ts: new Date().toISOString(), by: who, amount: res.appliedDiscount },
              ]
            : inv.discAdj;
        return {
          ...inv,
          discount: (inv.discount || 0) + res.appliedDiscount,
          total: res.newTotal,
          paid: res.newPaid,
          balance: res.newBalance,
          discAdj,
        };
      });
      const nextPayments =
        res.appliedAmount > 0
          ? [
              ...prev.payments,
              {
                id: nid(prev.payments, 'PAY'),
                date: today(),
                ts: new Date().toISOString(),
                invoice: target.id,
                customer: target.customer,
                amount: res.appliedAmount,
                method,
                by: who,
              },
            ]
          : prev.payments;

      const msg = `${who}${isAdmin ? ' (Admin)' : ''} ${
        res.appliedAmount > 0 ? `received ${money(res.appliedAmount)} (${method})` : 'gave discount'
      } from ${target.customer} · ${target.id}${
        res.appliedDiscount > 0 ? ` · Discount ${money(res.appliedDiscount)}` : ''
      } · Balance now ${money(res.newBalance)}`;

      return appendNotification(
        { ...prev, invoices: nextInvoices, payments: nextPayments },
        msg,
      );
    });

    showToast(
      `Recorded${res.appliedAmount > 0 ? `: ${money(res.appliedAmount)}` : ''}${
        res.appliedDiscount > 0 ? ` · discount ${money(res.appliedDiscount)}` : ''
      }`,
    );
  };

  const handleSaveBill = (payload: {
    editId: string | null;
    customer: string;
    phone: string;
    address: string;
    date: string;
    delivery: string;
    items: InvoiceItem[];
    discount: number;
    charges: number;
    paid: number;
    method: string;
    makeJob: boolean;
    printAfter: boolean;
  }) => {
    if (payload.editId && !isAdmin) {
      showToast('Admin only');
      return;
    }
    const subtotal = sum(payload.items, (it) => it.amount);
    const total = Math.max(0, subtotal - payload.discount + payload.charges);
    let savedId = '';

    saveImmediateRef.current = true;
    const fallbackEditInv = prefill?.edit || null;

    commitState((prev) => {
      let nextState = { ...prev };
      const existingCustIdx =
        payload.customer !== 'Walk-in Customer'
          ? prev.customers.findIndex(
              (c) => c.name.toLowerCase() === payload.customer.toLowerCase(),
            )
          : -1;
      const ensureCust =
        payload.customer === 'Walk-in Customer'
          ? prev.customers
          : existingCustIdx === -1
            ? [
                ...prev.customers,
                { name: payload.customer, phone: payload.phone, address: payload.address },
              ]
            : prev.customers.map((c, idx) =>
                idx === existingCustIdx
                  ? {
                      ...c,
                      phone: payload.phone.trim() || c.phone,
                      address: payload.address.trim() || c.address,
                    }
                  : c,
              );

      if (payload.editId) {
        const foundInState = prev.invoices.find((x) => x.id === payload.editId);
        const existing =
          foundInState ||
          (fallbackEditInv && fallbackEditInv.id === payload.editId ? fallbackEditInv : null);
        if (!existing) return prev;
        savedId = existing.id;

        const later = Math.max(0, existing.paid - advOf(existing));
        const adv = Math.min(Math.max(0, payload.paid), total);
        const totalPaid = Math.min(adv + later, total);
        const nextBalance = Math.max(0, total - totalPaid);
        const updatedInvoice: Invoice = {
          ...existing,
          date: payload.date,
          delivery: payload.delivery || undefined,
          customer: payload.customer,
          phone: payload.phone,
          address: payload.address || undefined,
          items: payload.items,
          subtotal,
          discount: payload.discount,
          charges: payload.charges,
          total,
          advance: adv,
          paid: totalPaid,
          balance: nextBalance,
          method: payload.method,
          edited: new Date().toISOString(),
        };

        const nextInvoices = foundInState
          ? prev.invoices.map((inv) => (inv.id === payload.editId ? updatedInvoice : inv))
          : [...prev.invoices, updatedInvoice];

        // Update linked payment records by ID (fixes stale object reference mismatch after .map)
        const mine = prev.payments.filter((x) => x.invoice === existing.id);
        const advPayment = mine.find((x) => x.adv) || (mine.length === 1 ? mine[0] : undefined);
        const advPaymentId = advPayment?.id ?? null;

        let nextPayments = prev.payments.map((x) =>
          x.invoice === existing.id ? { ...x, customer: payload.customer } : x,
        );
        if (adv > 0) {
          if (advPaymentId) {
            nextPayments = nextPayments.map((x) =>
              x.id === advPaymentId
                ? {
                    ...x,
                    date: payload.date,
                    customer: payload.customer,
                    amount: adv,
                    method: payload.method,
                    adv: true,
                  }
                : x,
            );
          } else {
            nextPayments.push({
              id: nid(nextPayments, 'PAY'),
              date: payload.date,
              ts: new Date().toISOString(),
              invoice: existing.id,
              customer: payload.customer,
              amount: adv,
              method: payload.method,
              adv: true,
              by: who,
            });
          }
        } else if (advPaymentId && (advPayment?.adv || mine.length === 1)) {
          nextPayments = nextPayments.filter((x) => x.id !== advPaymentId);
        }

        // Update linked job orders (customer, item title summary, due date)
        const nextJobTitle =
          payload.items.length > 0
            ? payload.items[0].name +
              (payload.items.length > 1 ? ` +${payload.items.length - 1}` : '')
            : '';
        const linkedJobIds = new Set<string>();
        const nextJobs = prev.jobs.map((j) => {
          if (j.invoice !== existing.id) return j;
          linkedJobIds.add(j.id);
          return {
            ...j,
            customer: payload.customer,
            title: nextJobTitle || j.title,
            due: payload.delivery || j.due,
            upd: today(),
          };
        });

        // Update linked design files customer name if tied to a linked job order
        const nextDesigns =
          linkedJobIds.size > 0
            ? prev.designs.map((d) =>
                linkedJobIds.has(d.job) ? { ...d, customer: payload.customer } : d,
              )
            : prev.designs;

        nextState = {
          ...nextState,
          customers: ensureCust,
          invoices: nextInvoices,
          payments: nextPayments,
          jobs: nextJobs,
          designs: nextDesigns,
        };

        nextState = appendNotification(
          nextState,
          `${who} (Manager) edited bill ${existing.id} for ${payload.customer} · Total ${money(
            total,
          )} · Paid ${money(totalPaid)} · Balance ${money(nextBalance)}`,
        );

        return nextState;
      }

      const no = prev.settings.next;
      savedId = `${prev.settings.prefix}-${pad(no)}`;
      const adv = Math.min(payload.paid, total);
      const bal = total - adv;
      const newInv: Invoice = {
        id: savedId,
        no,
        date: payload.date,
        ts: new Date().toISOString(),
        delivery: payload.delivery,
        customer: payload.customer,
        phone: payload.phone,
        address: payload.address,
        items: payload.items,
        subtotal,
        discount: payload.discount,
        charges: payload.charges,
        total,
        advance: adv,
        paid: adv,
        balance: bal,
        method: payload.method,
        status: 'Completed',
      };

      const nextPayments = [...prev.payments];
      if (adv > 0) {
        nextPayments.push({
          id: nid(nextPayments, 'PAY'),
          date: payload.date,
          ts: new Date().toISOString(),
          invoice: newInv.id,
          customer: newInv.customer,
          amount: adv,
          method: newInv.method,
          adv: true,
          by: who,
        });
      }

      const nextJobs = [...prev.jobs];
      if (payload.makeJob) {
        nextJobs.push({
          id: nid(nextJobs, 'JOB'),
          customer: payload.customer,
          title:
            payload.items[0].name +
            (payload.items.length > 1 ? ` +${payload.items.length - 1}` : ''),
          due: payload.delivery,
          priority: 'Normal',
          description: `Invoice ${newInv.id}`,
          status: 'Pending',
          created: today(),
          upd: today(),
          invoice: newInv.id,
        });
      }

      nextState = {
        ...prev,
        settings: { ...prev.settings, next: no + 1 },
        customers: ensureCust,
        invoices: [...prev.invoices, newInv],
        payments: nextPayments,
        jobs: nextJobs,
      };

      if (adv > 0) {
        nextState = appendNotification(
          nextState,
          `${who}${isAdmin ? ' (Admin)' : ''} received advance ${money(adv)} (${
            newInv.method
          }) – new bill ${newInv.id} for ${payload.customer} · Total ${money(total)} · Balance ${money(
            bal,
          )}`,
        );
      }

      return nextState;
    });

    const returnTarget = payload.editId ? editReturnPageRef.current : 'invoices';
    editReturnPageRef.current = 'invoices';
    setViewInvSnapshot((snap) => (snap && snap.id === savedId ? null : snap));
    setPrintInvSnapshot((snap) => (snap && snap.id === savedId ? null : snap));
    setPrefill(null);
    go(returnTarget);
    showToast(`${payload.editId ? 'Bill updated everywhere' : 'Invoice saved'}: ${savedId}`);
    if (payload.printAfter) {
      setTimeout(() => {
        setPrintInvSnapshot(null);
        setPrintOptions({});
        setPrintInvId(savedId);
      }, 100);
    }
  };

  const handleCancelBill = useCallback(
    async (invoiceId: string, reason?: string): Promise<boolean> => {
      if (!canCancelBills) {
        showToast('Manager or Cancel-Bill permission required to cancel bills');
        return false;
      }
      const cancelledAt = new Date().toISOString();

      if (supabaseUser && supabase) {
        try {
          const { data } = await supabase.auth.getSession();
          const token = data.session?.access_token;
          if (!token) {
            showToast('Session expired. Please sign in again.');
            return false;
          }
          const resp = await fetch('/api/bills', {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              invoiceCode: invoiceId,
              cancelledBy: who,
              reason,
            }),
          });
          const body = (await resp.json().catch(() => ({}))) as { error?: string };
          if (!resp.ok) {
            showToast(body.error || 'Unable to cancel bill in Supabase.');
            return false;
          }
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Unable to cancel bill.');
          return false;
        }
      }

      commitState((prev) => {
        const nextInvoices = prev.invoices.map((inv) =>
          inv.id === invoiceId
            ? {
                ...inv,
                status: 'Cancelled' as const,
                cancelledAt,
                cancelledBy: who,
                cancelReason: reason,
              }
            : inv,
        );
        return appendNotification(
          { ...prev, invoices: nextInvoices },
          `${who}${isAdmin ? ' (Admin)' : ''} cancelled bill ${invoiceId}${
            reason ? ` · Reason: ${reason}` : ''
          }`,
        );
      });
      setSyncVersion((v) => v + 1);
      showToast(`Bill ${invoiceId} marked as Cancelled`);
      return true;
    },
    [appendNotification, canCancelBills, commitState, isAdmin, showToast, supabaseUser, who],
  );

  const openWaLink = (inv: Invoice) => {
    const m = `${state.settings.shop}\nInvoice ${inv.id} (${inv.date})\nTotal: ${money(
      inv.total,
    )}\nAdvance: ${money(advOf(inv))}${
      inv.paid > advOf(inv) ? `\nReceived later: ${money(inv.paid - advOf(inv))}` : ''
    }\nBalance: ${money(inv.balance)}\nThank you!`;
    const ph = (inv.phone || '').replace(/\D/g, '');
    const href = `https://wa.me/${ph ? '91' + ph.slice(-10) : ''}?text=${encodeURIComponent(m)}`;
    const a = document.createElement('a');
    a.href = href;
    a.target = '_blank';
    a.rel = 'noreferrer';
    a.click();
  };

  const exportCSV = () => {
    const rows = [
      ['Invoice', 'Date', 'Customer', 'Phone', 'Subtotal', 'Discount', 'Charges', 'Total', 'Advance', 'Paid', 'Balance'],
      ...state.invoices.map((x) => [
        x.id,
        x.date,
        x.customer,
        x.phone,
        x.subtotal,
        x.discount,
        x.charges,
        x.total,
        advOf(x),
        x.paid,
        x.balance,
      ]),
    ];
    const csv = rows
      .map((r) => r.map((v) => `"${String(v ?? '').replaceAll('"', '""')}"`).join(','))
      .join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'sakthi-invoices.csv';
    a.click();
  };

  const downloadBackup = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }));
    a.download = `sakthi-backup-${today()}.json`;
    a.click();
  };

  // Alerts count
  const alertsCount = (() => {
    let count = 0;
    if (isAdmin) count += state.staff.filter((s) => s.req && !s.canEdit).length;
    count += Math.min(3, state.invoices.filter((i) => i.balance > 0).length);
    count += Math.min(
      3,
      state.jobs.filter((j) => j.due && j.due <= today() && !['Delivered', 'Cancelled'].includes(j.status)).length,
    );
    count += state.stock.filter((s) => s.qty <= s.min).length;
    count += (state.notifs || []).filter((n) => (n.to !== 'admin' || isAdmin) && !n.seen?.[curUser]).length;
    return Math.min(99, count);
  })();

  // Global search results
  const searchResults = (() => {
    const q = searchQ.trim().toLowerCase();
    if (q.length < 2) return [];
    const res: Array<{ title: string; sub: string; page: string }> = [];
    state.invoices.forEach((i) => {
      if ((i.id + i.customer + (i.phone || '')).toLowerCase().includes(q)) {
        res.push({ title: `${i.id} · ${i.customer}`, sub: `Invoice ${money(i.total)}`, page: 'invoices' });
      }
    });
    state.customers.forEach((c) => {
      if ((c.name + (c.phone || '')).toLowerCase().includes(q)) {
        res.push({ title: c.name, sub: `Customer ${c.phone || ''}`, page: 'customers' });
      }
    });
    state.jobs.forEach((j) => {
      if ((j.id + j.customer + j.title).toLowerCase().includes(q)) {
        res.push({ title: `${j.id} · ${j.title}`, sub: `Job · ${j.status}`, page: 'jobs' });
      }
    });
    state.quotes.forEach((x) => {
      if ((x.id + x.customer + (x.description || '')).toLowerCase().includes(q)) {
        res.push({ title: `${x.id} · ${x.customer}`, sub: `Quotation ${money(x.amount)}`, page: 'quotations' });
      }
    });
    return res.slice(0, 12);
  })();

  const viewInvoiceObj = viewInvId
    ? state.invoices.find((i) => i.id === viewInvId) || viewInvSnapshot
    : null;
  const printInvoiceObj = printInvId
    ? state.invoices.find((i) => i.id === printInvId) || printInvSnapshot
    : null;
  const upiInvoiceObj = upiPayInvId ? state.invoices.find((i) => i.id === upiPayInvId) || null : null;

  const hr = new Date().getHours();
  const greeting = hr < 12 ? 'Morning' : hr < 17 ? 'Afternoon' : 'Evening';
  const statRng = periodRange(statTab);
  const curStatVals = statOpen && isAdmin ? rangeStats(state, statRng.a, statRng.b) : null;
  const prevStatVals = statOpen && isAdmin ? rangeStats(state, statRng.pa, statRng.pb) : null;

  const pctBadge = (a?: number, b?: number) => {
    if (!statOpen || !isAdmin || a === undefined || b === undefined) {
      return (
        <span className="tag nu">
          <Icon name="padlock" inline /> Hidden
        </span>
      );
    }
    if (!b) {
      return a ? (
        <span className="tag up">
          <Icon name="up" inline /> new
        </span>
      ) : (
        <span className="tag nu">—</span>
      );
    }
    const p = ((a - b) / b) * 100;
    return (
      <span className={`tag ${p >= 0 ? 'up' : 'dn'}`}>
        <Icon name={p >= 0 ? 'up' : 'down'} inline /> {p >= 0 ? '+' : ''}
        {p.toFixed(1)}%
      </span>
    );
  };

  const recentInvoices = [...state.invoices].sort((a, b) => b.no - a.no).slice(0, 5);
  const trk: Array<[JobStage, IconName, string]> = [
    ['Designing', 'pen', '#9333ea'],
    ['Printing', 'print', '#1684e8'],
    ['Finishing', 'cut', '#f59e0b'],
    ['Ready', 'box', '#16a34a'],
    ['Delivered', 'check', '#10a75b'],
  ];
  const openCount = (st: JobStage) =>
    state.jobs.filter((j) => j.status === st && (st !== 'Delivered' || j.upd === today())).length;

  const shopLogo =
    getOptimizedCloudinaryUrl(state.settings.logoUrl, { width: 420, crop: 'limit' }) ||
    ASSET_IMAGES.logo;

  const mustShowAuthGate =
    isSupabaseConfigured &&
    (!authReady ||
      !supabaseUser ||
      !isApprovedSession ||
      passwordRecoveryMode ||
      workspaceLoading ||
      (Boolean(workspaceError) && !workspaceLoaded));

  if (mustShowAuthGate) {
    return (
      <AuthOverlay
        authReady={authReady}
        supabaseUser={supabaseUser}
        userProfile={userProfile}
        profileLoading={profileLoading}
        profileError={profileError}
        passwordRecoveryMode={passwordRecoveryMode}
        workspaceLoading={workspaceLoading}
        workspaceError={workspaceError}
        authRecord={authRecord}
        defaultOwnerName={state.settings.owner}
        logoUrl={state.settings.logoUrl}
        staff={state.staff}
        onPasswordRecoveryDone={() => {
          setPasswordRecoveryMode(false);
          setAuthModalOpen(false);
          showToast('Password updated successfully');
        }}
        onLoginChannelChange={updateLoginChannel}
        onRefreshProfile={() => {
          if (supabase) {
            void supabase.auth.getSession().then(({ data }) => {
              if (data.session) {
                void loadUserProfileAndGate(data.session, {
                  loadWorkspaceIfAllowed: true,
                  force: true,
                });
              } else {
                setSupabaseUser(null);
                setProfileError('');
              }
            });
          }
        }}
        onRetryWorkspace={() => {
          if (supabase) {
            void supabase.auth.getSession().then(({ data }) => {
              if (data.session) void loadCloudWorkspace(data.session);
            });
          }
        }}
        onSupabaseSignOut={() => {
          void handleLogout();
        }}
        onSuccess={(userKey, ownerName) => {
          if (ownerName) {
            commitState((prev) => ({
              ...prev,
              settings: { ...prev.settings, owner: ownerName },
            }));
          }
          setCurUser(userKey);
          setAuthRecord(getAuth());
          setAuthenticated(true);
          setPage('dashboard');
        }}
        onFailLog={(txt) => {
          commitState((prev) => appendNotification(prev, txt, 'admin', 'Security'));
        }}
        onWipeReset={() => {
          saveAuth(null);
          localStorage.clear();
          sessionStorage.clear();
          const fresh = createEmptyState();
          saveState(fresh);
          latestStateRef.current = fresh;
          setState(fresh);
          setAuthRecord(null);
          setAuthenticated(false);
        }}
      />
    );
  }

  return (
    <>
      <div className="app">
        <aside className={`side ${sidebarOpen ? 'show' : ''}`} id="side">
          <div className="logo">
            <img src={shopLogo} alt={state.settings.shop || 'Sakthi Digital Flex'} />
          </div>
          <nav className="nav" aria-label="Primary navigation">
            {NAV.filter((n) => {
              if (n.id === 'rep' && !isManager) return false;
              return isAdmin || isStaffCodeOnly || !ADMIN_PAGES.includes(n.id);
            }).map((n) => {
              const isSelected = n.id === page || Boolean(n.sub?.some((s) => s.id === page));
              if (!n.sub) {
                return (
                  <button
                    type="button"
                    key={n.id}
                    className={`nb ${isSelected ? 'on' : ''}`}
                    onClick={() => go(n.id)}
                  >
                    <Icon name={n.icon} />
                    <span className="flex-1 text-left">{n.label}</span>
                    {n.id === 'registrations' && pendingRequestsCount > 0 && (
                      <span
                        data-testid="sidebar-pending-badge"
                        className="ml-auto inline-flex min-w-[20px] items-center justify-center rounded-full bg-orange-500 px-1.5 py-0.5 text-[10px] font-bold text-white"
                      >
                        {pendingRequestsCount}
                      </span>
                    )}
                  </button>
                );
              }
              const isExpanded = openGroup === n.id || isSelected;
              return (
                <React.Fragment key={n.id}>
                  <button
                    type="button"
                    className={`nb ${isSelected && !isExpanded ? 'on' : ''}`}
                    onClick={() => setOpenGroup(openGroup === n.id ? null : n.id)}
                  >
                    <Icon name={n.icon} />
                    {n.label}
                    <Icon name="chev" className="chev" />
                  </button>
                  <div className={`sub ${isExpanded ? 'open' : ''}`}>
                    {n.sub.map((s) => (
                      <button
                        type="button"
                        key={s.id}
                        className={s.id === page ? 'on' : ''}
                        onClick={() => go(s.id)}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </React.Fragment>
              );
            })}
          </nav>
          <div className="promo">
            <img src={ASSET_IMAGES.promo} alt="Sakthi Digital Flex Print Services" loading="lazy" />
          </div>
        </aside>

        <main className="main">
          <header className="top">
            <button
              type="button"
              className="burger"
              aria-label="Toggle navigation menu"
              onClick={() => setSidebarOpen((v) => !v)}
            >
              <svg viewBox="0 0 24 24">
                <path d="M3 6h18M3 12h18M3 18h18" />
              </svg>
            </button>

            <div className="search">
              <svg viewBox="0 0 24 24">
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-4-4" />
              </svg>
              <input
                id="gs"
                placeholder="Search Invoice, Customer, Job, Quotation..."
                autoComplete="off"
                value={searchQ}
                onChange={(e) => {
                  setSearchQ(e.target.value);
                  setSearchOpen(e.target.value.trim().length >= 2);
                }}
                onFocus={() => setSearchOpen(searchQ.trim().length >= 2)}
                onBlur={() => setTimeout(() => setSearchOpen(false), 180)}
              />
              {searchOpen && searchQ.trim().length >= 2 && (
                <div className="sres">
                  {searchResults.length ? (
                    searchResults.map((x, idx) => (
                      <button
                        type="button"
                        key={idx}
                        onClick={() => {
                          setSearchOpen(false);
                          setSearchQ('');
                          go(x.page);
                        }}
                      >
                        {x.title}
                        <br />
                        <small>{x.sub}</small>
                      </button>
                    ))
                  ) : (
                    <div className="px-3.5 py-2.5 text-sm text-slate-500">No results</div>
                  )}
                </div>
              )}
            </div>

            <div className="tr">
              <a
                className="wa"
                href={`https://wa.me/91${(state.settings.whatsapp || '').replace(/\D/g, '')}`}
                target="_blank"
                rel="noreferrer"
                title="WhatsApp"
                aria-label="Open WhatsApp"
              >
                <svg viewBox="0 0 24 24">
                  <path d="M12 2a10 10 0 0 0-8.6 15L2 22l5.2-1.4A10 10 0 1 0 12 2zm5.4 14.2c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.3-.7-2.8-1.1-4.6-4-4.7-4.2-.1-.2-1.1-1.5-1.1-2.8s.7-2 1-2.3c.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.8 2c.1.2.1.3 0 .5l-.4.5c-.1.2-.3.3-.1.6.7 1.2 1.6 2 2.8 2.6.3.1.4.1.6-.1l.8-1c.2-.2.4-.2.6-.1l1.9.9c.3.1.5.2.5.3.1.2.1.8-.1 1.3z" />
                </svg>
              </a>

              <div className="relative">
                <button
                  type="button"
                  className="bell"
                  aria-label="Notifications"
                  data-testid="header-bell-button"
                  onClick={() => {
                    if (isSupabaseConfigured && supabaseUser) {
                      setNotifDropdownOpen((v) => !v);
                    } else {
                      commitState((prev) => ({
                        ...prev,
                        notifs: (prev.notifs || []).map((n) => ({
                          ...n,
                          seen: { ...(n.seen || {}), [curUser]: true },
                        })),
                      }));
                      setActionModal({ type: 'notifications' });
                    }
                  }}
                >
                  <Icon name="bell" />
                  <b>{Math.min(99, unreadNotifCount + alertsCount)}</b>
                </button>
                <NotificationDropdown
                  open={notifDropdownOpen}
                  notifications={appNotifications}
                  unreadCount={unreadNotifCount}
                  legacyAlertsCount={alertsCount}
                  isManager={isManager}
                  onClose={() => setNotifDropdownOpen(false)}
                  onMarkRead={(id) => void handleMarkNotificationRead(id)}
                  onMarkAllRead={() => void handleMarkAllNotificationsRead()}
                  onOpenRegistrations={() => go('registrations')}
                  onOpenLegacyAlerts={() => {
                    commitState((prev) => ({
                      ...prev,
                      notifs: (prev.notifs || []).map((n) => ({
                        ...n,
                        seen: { ...(n.seen || {}), [curUser]: true },
                      })),
                    }));
                    setActionModal({ type: 'notifications' });
                  }}
                />
              </div>

              <div className="user">
                <div className="av">
                  <Icon name="user" />
                </div>
                <div>
                  <b>
                    {isStaffCodeOnly
                      ? staffCodeName || 'Staff'
                      : userProfile
                        ? userProfile.fullName
                        : meStaff
                          ? meStaff.name
                          : state.settings.owner}
                  </b>
                  <small>
                    {isStaffCodeOnly
                      ? 'Admin Login (Staff)'
                      : userProfile
                        ? userProfile.role === 'Manager'
                          ? 'Manager (Admin)'
                          : 'Executive (Approved)'
                        : meStaff
                          ? `Staff · ${meStaff.canEdit ? 'Edit access' : 'Billing only'}`
                          : 'Owner (Admin)'}
                  </small>
                </div>
              </div>

              {meStaff && !meStaff.canEdit && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    if (meStaff.req) return;
                    commitState((prev) => ({
                      ...prev,
                      staff: prev.staff.map((s) =>
                        s.id === meStaff.id ? { ...s, req: true } : s,
                      ),
                    }));
                    showToast('Request sent to admin');
                  }}
                >
                  <Icon name={meStaff.req ? 'hourglass' : 'padlock'} inline />{' '}
                  {meStaff.req ? 'Request sent' : 'Request Edit'}
                </button>
              )}

              {supabaseUser ? (
                <button type="button" className="btn lo" onClick={() => void handleLogout()} title="Logout">
                  <Icon name="logout" />
                  <span>Logout</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="btn p s"
                  onClick={() => setAuthModalOpen(true)}
                  title="Sign in for cloud sync"
                >
                  <Icon name="user" inline />
                  <span>Sign In</span>
                </button>
              )}
            </div>
          </header>

          <div className="cont">
            {page === 'dashboard' && (
              <>
                {state.demo && (
                  <div className="demo">
                    <span>
                      <Icon name="info" inline /> Demo data loaded so you can see how everything
                      works. Start with your own shop data when ready.
                    </span>
                    <button
                      type="button"
                      className="btn p s"
                      onClick={() =>
                        setConfirmDlg({
                          title: 'Clear Demo Data?',
                          message:
                            'Remove all demo data and start fresh? Your product rates and settings are kept.',
                          confirmLabel: 'Clear Demo',
                          onConfirm: () => {
                            withTrashDelete(
                              'Cleared demo data',
                              (prev) => {
                                const empty = createEmptyState();
                                return {
                                  ...empty,
                                  settings: { ...prev.settings, next: 1 },
                                  products: prev.products,
                                };
                              },
                              'Demo data cleared – ready for your real bills',
                              true,
                            );
                            setConfirmDlg(null);
                          },
                        })
                      }
                    >
                      Clear demo &amp; start fresh
                    </button>
                  </div>
                )}

                <div className="banner">
                  <div className="bimg" />
                  <div className="bt">
                    <h1>
                      Good {greeting}, {state.settings.owner}
                    </h1>
                    <p>Welcome to {state.settings.shop} Management System</p>
                    <div className="chips">
                      <span>
                        <Icon name="calendar" inline /> Today :{' '}
                        {new Date().toLocaleDateString('en-IN', {
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </span>
                      <span>
                        <Icon name="clock" inline /> 24x7 Service
                      </span>
                      <span>
                        <Icon name="maps" inline /> {state.settings.address} - {state.settings.pin}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="stbar">
                  {!isAdmin ? (
                    <small>
                      <Icon name="shield" inline /> Sales, collection, pending &amp; profit are
                      visible to Admin only
                    </small>
                  ) : !statOpen ? (
                    <>
                      <small>
                        Figures are hidden · Daily / Weekly / Monthly / Yearly available to Admin
                      </small>
                      <button
                        type="button"
                        className="btn s p"
                        onClick={() => setStatOpen(true)}
                      >
                        <Icon name="show" inline /> Show (Admin)
                      </button>
                    </>
                  ) : (
                    <>
                      <small>Compared with {statRng.vs}</small>
                      <div className="tabs">
                        {(['Daily', 'Weekly', 'Monthly', 'Yearly'] as const).map((t) => (
                          <button
                            type="button"
                            key={t}
                            className={t === statTab ? 'on' : ''}
                            onClick={() => setStatTab(t)}
                          >
                            {t}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        className="btn s"
                        onClick={() => {
                          setStatOpen(false);
                          setStatTab('Daily');
                        }}
                      >
                        <Icon name="hidden" inline /> Hide
                      </button>
                    </>
                  )}
                </div>

                <div className="stats">
                  <div className="card stat">
                    <div className="si c1">
                      <Icon name="rep" />
                    </div>
                    <div>
                      <small>{statRng.pre} Sales</small>
                      <strong>{curStatVals ? money(curStatVals.sales) : '₹ ••••••'}</strong>
                      {pctBadge(curStatVals?.sales, prevStatVals?.sales)}
                    </div>
                  </div>
                  <div className="card stat">
                    <div className="si c2">
                      <Icon name="rupee" />
                    </div>
                    <div>
                      <small>{statRng.pre} Collection</small>
                      <strong>{curStatVals ? money(curStatVals.col) : '₹ ••••••'}</strong>
                      {pctBadge(curStatVals?.col, prevStatVals?.col)}
                    </div>
                  </div>
                  <div className="card stat">
                    <div className="si c3">
                      <Icon name="clock" />
                    </div>
                    <div>
                      <small>{statRng.pre} Pending</small>
                      <strong>{curStatVals ? money(curStatVals.pend) : '₹ ••••••'}</strong>
                      {pctBadge(curStatVals?.pend, prevStatVals?.pend)}
                    </div>
                  </div>
                  <div className="card stat">
                    <div className="si c4">
                      <Icon name="bag" />
                    </div>
                    <div>
                      <small>{statRng.pre} Orders</small>
                      <strong>{curStatVals ? curStatVals.orders : '•••'}</strong>
                      {pctBadge(curStatVals?.orders, prevStatVals?.orders)}
                    </div>
                  </div>
                  <div className="card stat">
                    <div className="si c5">
                      <Icon name="coin" />
                    </div>
                    <div>
                      <small>{statRng.pre} Profit</small>
                      <strong>{curStatVals ? money(curStatVals.profit) : '₹ ••••••'}</strong>
                      {pctBadge(curStatVals?.profit, prevStatVals?.profit)}
                    </div>
                  </div>
                </div>

                <div className="row3">
                  <SalesOverviewCard
                    invoices={state.invoices}
                    tab={salesTab}
                    onTabChange={setSalesTab}
                  />
                  <OrderStatusCard jobs={state.jobs} />
                  <div className="card">
                    <div className="ct">
                      <span>
                        <span className="ic">
                          <Icon name="action" />
                        </span>
                        Quick Actions
                      </span>
                    </div>
                    <div className="qa">
                      <button type="button" onClick={() => go('newbill')}>
                        <Icon name="bill" />+ New Bill
                      </button>
                      <button type="button" onClick={() => setActionModal({ type: 'quote' })}>
                        <Icon name="quote" />+ Quotation
                      </button>
                      <button type="button" onClick={() => setActionModal({ type: 'job' })}>
                        <Icon name="job" />+ Job Order
                      </button>
                      <button type="button" onClick={() => setActionModal({ type: 'customer' })}>
                        <Icon name="cust" />+ Add Customer
                      </button>
                      <button type="button" onClick={() => setActionModal({ type: 'expense' })}>
                        <Icon name="exp" />+ Add Expense
                      </button>
                      <button type="button" onClick={() => setActionModal({ type: 'payment' })}>
                        <Icon name="rupee" />
                        Receive Payment
                      </button>
                    </div>
                  </div>
                </div>

                <div className="row2">
                  <div className="card">
                    <div className="ct">
                      <span>
                        <span className="ic">
                          <Icon name="bill" />
                        </span>
                        Recent Invoices
                      </span>
                      <button type="button" className="va" onClick={() => go('invoices')}>
                        View All <Icon name="arrow" inline />
                      </button>
                    </div>
                    {!recentInvoices.length ? (
                      <div className="empty">No invoices yet.</div>
                    ) : (
                      <div className="tw">
                        <table>
                          <thead>
                            <tr>
                              <th>S.No</th>
                              <th>Invoice No</th>
                              <th>Customer Name</th>
                              <th>Amount</th>
                              <th>Paid</th>
                              <th>Balance</th>
                              <th>Status</th>
                              <th />
                            </tr>
                          </thead>
                          <tbody>
                            {recentInvoices.map((i, k) => (
                              <tr key={i.id}>
                                <td>{k + 1}</td>
                                <td>
                                  <button
                                    type="button"
                                    className="va"
                                    title="Open print bill"
                                    onClick={() => setPrintInvId(i.id)}
                                  >
                                    {i.id}
                                  </button>
                                </td>
                                <td>{i.customer}</td>
                                <td>{money(i.total)}</td>
                                <td>{money(i.paid)}</td>
                                <td>{money(i.balance)}</td>
                                <td>
                                  <span className={`bd ${istatus(i) === 'Paid' ? 'g' : 'o'}`}>
                                    {istatus(i) === 'Paid' && <Icon name="check" inline />}
                                    {istatus(i)}
                                  </span>
                                </td>
                                <td>
                                  <div className="flex gap-1">
                                    <button
                                      type="button"
                                      className="btn s"
                                      aria-label={`View invoice ${i.id}`}
                                      onClick={() => setViewInvId(i.id)}
                                    >
                                      <Icon name="show" inline className="o" />
                                    </button>
                                    {isAdmin && (
                                      <button
                                        type="button"
                                        className="btn s d"
                                        aria-label={`Delete invoice ${i.id}`}
                                        onClick={() =>
                                          setConfirmDlg({
                                            title: 'Delete Invoice?',
                                            message: `Delete invoice ${i.id}?`,
                                            confirmLabel: 'Delete',
                                            onConfirm: () => {
                                              withTrashDelete(
                                                'Invoice',
                                                (prev) => ({
                                                  ...prev,
                                                  invoices: prev.invoices.filter((x) => x.id !== i.id),
                                                  payments: prev.payments.filter(
                                                    (p) => p.invoice !== i.id,
                                                  ),
                                                }),
                                                'Invoice deleted',
                                              );
                                              setConfirmDlg(null);
                                            },
                                          })
                                        }
                                      >
                                        <Icon name="trash" inline className="o" />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div className="card">
                    <div className="ct">
                      <span>
                        <span className="ic">
                          <Icon name="stock" />
                        </span>
                        Job Order Tracking
                      </span>
                      <button type="button" className="va" onClick={() => go('jobs')}>
                        View All <Icon name="arrow" inline />
                      </button>
                    </div>
                    <div className="trk">
                      {trk.map(([stage, icon, color], idx) => (
                        <React.Fragment key={stage}>
                          <div className="ts" onClick={() => go('jobs')}>
                            <Icon name={icon} strokeColor={color} />
                            <b>{openCount(stage)}</b>
                            <small>{stage}</small>
                          </div>
                          {idx < trk.length - 1 && <span className="ar">›</span>}
                        </React.Fragment>
                      ))}
                    </div>
                    <div className="tart">
                      <img src={ASSET_IMAGES.jobArt} alt="Print Workshop Overview" />
                    </div>
                  </div>
                </div>
              </>
            )}

            <Suspense
              fallback={
                <div className="card" style={{ padding: '24px', textAlign: 'center', color: 'var(--mut)' }}>
                  Loading...
                </div>
              }
            >
            {page === 'newbill' && (
              <NewBillPage
                prefill={prefill}
                customers={state.customers}
                products={state.products}
                prefix={state.settings.prefix}
                nextNo={state.settings.next}
                onSave={handleSaveBill}
                onCancelEdit={() => {
                  const returnTarget = editReturnPageRef.current;
                  editReturnPageRef.current = 'invoices';
                  setPrefill(null);
                  go(returnTarget);
                }}
                onToast={(msg) => showToast(msg)}
              />
            )}

            {page === 'totalbills' && (
              <TotalBillsPage
                invoices={state.invoices}
                customers={state.customers}
                supabaseUser={supabaseUser}
                syncVersion={syncVersion}
                hasPendingSync={saveTick > syncedTick}
                canCancel={canCancelBills}
                canEdit={isManager}
                onNewBill={() => {
                  editReturnPageRef.current = 'invoices';
                  go('newbill');
                }}
                onViewBill={(inv) => {
                  setViewInvSnapshot(inv);
                  setViewInvId(inv.id);
                }}
                onEditBill={(inv) => {
                  if (!isManager) {
                    showToast('Only Manager can edit bills');
                    return;
                  }
                  if (inv.status === 'Cancelled') {
                    showToast('Cancelled bills cannot be edited');
                    return;
                  }
                  const target = state.invoices.find((x) => x.id === inv.id) || inv;
                  editReturnPageRef.current = 'totalbills';
                  setPrefill({ customer: target.customer, phone: target.phone, edit: target });
                  go('newbill');
                }}
                onPrintBill={(inv) => {
                  setPrintInvSnapshot(inv);
                  setPrintOptions({});
                  setPrintInvId(inv.id);
                }}
                onDownloadPdf={(inv) => {
                  setPrintInvSnapshot(inv);
                  setPrintOptions({ pdfMode: true });
                  setPrintInvId(inv.id);
                }}
                onReprintBill={(inv) => {
                  setPrintInvSnapshot(inv);
                  setPrintOptions({ autoPrint: true });
                  setPrintInvId(inv.id);
                }}
                onCancelBill={handleCancelBill}
                onOpenSignIn={() => setAuthModalOpen(true)}
                onToast={(msg) => showToast(msg)}
              />
            )}

            {page === 'registrations' && isManager && supabaseUser && (
              <RegistrationRequestsPage
                currentUserId={supabaseUser.id}
                realtimeTick={regRealtimeTick}
                onCountsChange={(pending) => setPendingRequestsCount(pending)}
                onToast={(msg) => showToast(msg)}
              />
            )}

            {page === 'registrations' && isStaffCodeOnly && (
              <div className="card">
                <div className="ct">Registration Requests</div>
                <p className="mut text-xs">
                  Signed in via Staff Code. Only <b>Manager Login</b> (email &amp; password) can
                  view and approve employee registration requests.
                </p>
              </div>
            )}

            {page !== 'dashboard' &&
              page !== 'newbill' &&
              page !== 'totalbills' &&
              page !== 'registrations' &&
              (isManager || !REPORT_PAGES.includes(page)) && (
              <SecondaryPages
                page={page}
                state={state}
                isAdmin={isAdmin}
                canManageAdminSecret={isManager && !isStaffCodeOnly}
                onGo={go}
                onOpenModal={(m) => {
                  if (m.type === 'customer' && m.idx != null && !canEditCustomers) {
                    showToast('Customer edit permission required – ask your Manager');
                    return;
                  }
                  if (m.type === 'product' && m.idx != null && !canEditProducts) {
                    showToast('Product edit permission required – ask your Manager');
                    return;
                  }
                  if (m.type === 'stock' && m.idx != null && !canEdit) {
                    showToast('Edit access needs Manager approval');
                    return;
                  }
                  if (
                    (m.type === 'staff' || m.type === 'changePin' || m.type === 'editPayment') &&
                    !isAdmin
                  ) {
                    showToast('Manager only');
                    return;
                  }
                  setActionModal(m);
                }}
                onViewInv={(id) => setViewInvId(id)}
                onPrintInv={(id) => setPrintInvId(id)}
                onEditInv={(id) => {
                  if (!isAdmin) return showToast('Manager only');
                  const inv = state.invoices.find((x) => x.id === id);
                  if (!inv) return;
                  editReturnPageRef.current = page === 'payments' ? 'payments' : 'invoices';
                  setPrefill({ customer: inv.customer, phone: inv.phone, edit: inv });
                  go('newbill');
                }}
                onDeleteInv={(id) =>
                  setConfirmDlg({
                    title: 'Delete Invoice?',
                    message: `Delete invoice ${id}?`,
                    confirmLabel: 'Delete',
                    onConfirm: () => {
                      withTrashDelete(
                        'Invoice',
                        (prev) => ({
                          ...prev,
                          invoices: prev.invoices.filter((x) => x.id !== id),
                          payments: prev.payments.filter((p) => p.invoice !== id),
                        }),
                        'Invoice deleted',
                      );
                      setConfirmDlg(null);
                    },
                  })
                }
                onWaInv={(id) => {
                  const inv = state.invoices.find((x) => x.id === id);
                  if (inv) openWaLink(inv);
                }}
                onExportCSV={exportCSV}
                onBackup={downloadBackup}
                onRestore={(restored) => {
                  commitState(() => restored);
                  showToast('Backup restored');
                }}
                onWipe={() =>
                  setConfirmDlg({
                    title: 'Delete ALL Data?',
                    message: 'Delete ALL data? Export a backup first.',
                    confirmLabel: 'Clear All',
                    onConfirm: () => {
                      withTrashDelete(
                        'Cleared all data',
                        (prev) => {
                          const empty = createEmptyState();
                          return { ...empty, settings: { ...prev.settings, next: 1 } };
                        },
                        'All data cleared',
                        true,
                      );
                      setConfirmDlg(null);
                    },
                  })
                }
                onUpdateQuoteStatus={(id, status) =>
                  commitState((prev) => ({
                    ...prev,
                    quotes: prev.quotes.map((q) => (q.id === id ? { ...q, status } : q)),
                  }))
                }
                onQuoteToBill={(id) => {
                  const q = state.quotes.find((x) => x.id === id);
                  if (!q) return;
                  const c = state.customers.find((x) => x.name === q.customer);
                  setPrefill({
                    customer: q.customer,
                    phone: c?.phone || '',
                    item: { name: q.description, qty: 1, rate: q.amount, unit: 'Fixed' },
                  });
                  go('newbill');
                }}
                onDeleteQuote={(id) =>
                  withTrashDelete(
                    'Quotation',
                    (prev) => ({ ...prev, quotes: prev.quotes.filter((q) => q.id !== id) }),
                    'Quotation deleted',
                  )
                }
                onUpdateJobStatus={(id, status) => {
                  commitState((prev) => ({
                    ...prev,
                    jobs: prev.jobs.map((j) =>
                      j.id === id ? { ...j, status, upd: today() } : j,
                    ),
                  }));
                  showToast(`Status → ${status}`);
                }}
                onDeleteJob={(id) =>
                  setConfirmDlg({
                    title: 'Delete Job?',
                    message: `Delete job ${id}?`,
                    confirmLabel: 'Delete',
                    onConfirm: () => {
                      withTrashDelete(
                        'Job',
                        (prev) => ({ ...prev, jobs: prev.jobs.filter((j) => j.id !== id) }),
                        'Job deleted',
                      );
                      setConfirmDlg(null);
                    },
                  })
                }
                onDeleteCustomer={(idx) =>
                  setConfirmDlg({
                    title: 'Delete Customer?',
                    message: 'Delete this customer? Their invoices stay.',
                    confirmLabel: 'Delete',
                    onConfirm: () => {
                      withTrashDelete(
                        'Customer',
                        (prev) => ({
                          ...prev,
                          customers: prev.customers.filter((_, k) => k !== idx),
                        }),
                        'Customer deleted',
                      );
                      setConfirmDlg(null);
                    },
                  })
                }
                onDeleteProduct={(idx) =>
                  setConfirmDlg({
                    title: 'Delete Product?',
                    message: 'Delete this product?',
                    confirmLabel: 'Delete',
                    onConfirm: () => {
                      withTrashDelete(
                        'Product',
                        (prev) => ({
                          ...prev,
                          products: prev.products.filter((_, k) => k !== idx),
                        }),
                        'Product deleted',
                      );
                      setConfirmDlg(null);
                    },
                  })
                }
                onUpdateDesignStatus={(id, status) =>
                  commitState((prev) => ({
                    ...prev,
                    designs: prev.designs.map((d) => (d.id === id ? { ...d, status } : d)),
                  }))
                }
                onDeleteDesign={(id) =>
                  withTrashDelete(
                    'Design',
                    (prev) => ({ ...prev, designs: prev.designs.filter((d) => d.id !== id) }),
                    'Design deleted',
                  )
                }
                onDeletePurchase={(id) =>
                  withTrashDelete(
                    'Purchase',
                    (prev) => ({
                      ...prev,
                      purchases: prev.purchases.filter((p) => p.id !== id),
                    }),
                    'Purchase deleted',
                  )
                }
                onAdjustStock={(idx, delta) => {
                  if (!canEdit) {
                    showToast('Edit access needs admin approval – tap "Request Edit"');
                    return;
                  }
                  commitState((prev) => ({
                    ...prev,
                    stock: prev.stock.map((s, k) =>
                      k === idx ? { ...s, qty: Math.max(0, s.qty + delta) } : s,
                    ),
                  }));
                }}
                onDeleteStock={(idx) =>
                  setConfirmDlg({
                    title: 'Delete Stock Item?',
                    message: 'Delete item?',
                    confirmLabel: 'Delete',
                    onConfirm: () => {
                      withTrashDelete(
                        'Stock',
                        (prev) => ({ ...prev, stock: prev.stock.filter((_, k) => k !== idx) }),
                        'Stock item deleted',
                      );
                      setConfirmDlg(null);
                    },
                  })
                }
                onDeletePayment={(id) => {
                  const p = state.payments.find((x) => x.id === id);
                  if (!p) return;
                  setConfirmDlg({
                    title: 'Delete Payment?',
                    message: `Delete payment ${id} (${money(p.amount)})?`,
                    confirmLabel: 'Delete',
                    onConfirm: () => {
                      withTrashDelete(
                        'Payment',
                        (prev) => ({
                          ...prev,
                          payments: prev.payments.filter((x) => x.id !== id),
                          invoices: prev.invoices.map((inv) => {
                            if (inv.id !== p.invoice) return inv;
                            const nextPaid = Math.max(0, inv.paid - p.amount);
                            return {
                              ...inv,
                              paid: nextPaid,
                              balance: Math.max(0, inv.total - nextPaid),
                            };
                          }),
                        }),
                        'Payment deleted',
                      );
                      setConfirmDlg(null);
                    },
                  });
                }}
                onDeleteExpense={(id) =>
                  withTrashDelete(
                    'Expense',
                    (prev) => ({ ...prev, expenses: prev.expenses.filter((e) => e.id !== id) }),
                    'Expense deleted',
                  )
                }
                onToggleStaffEdit={(idx) => {
                  const s = state.staff[idx];
                  if (!s) return;
                  commitState((prev) => ({
                    ...prev,
                    staff: prev.staff.map((m, k) =>
                      k === idx ? { ...m, canEdit: !m.canEdit, req: false } : m,
                    ),
                  }));
                  showToast(
                    !s.canEdit
                      ? `Edit access approved for ${s.name}`
                      : `Edit access removed for ${s.name}`,
                  );
                }}
                onRejectStaffReq={(idx) => {
                  commitState((prev) => ({
                    ...prev,
                    staff: prev.staff.map((m, k) => (k === idx ? { ...m, req: false } : m)),
                  }));
                  showToast('Request rejected');
                }}
                onDeleteStaff={(idx) =>
                  setConfirmDlg({
                    title: 'Remove Staff Member?',
                    message: 'Remove staff member?',
                    confirmLabel: 'Remove',
                    onConfirm: () => {
                      withTrashDelete(
                        'Staff',
                        (prev) => ({ ...prev, staff: prev.staff.filter((_, k) => k !== idx) }),
                        'Staff removed',
                      );
                      setConfirmDlg(null);
                    },
                  })
                }
                onUndoTrash={handleUndoTrash}
                onPurgeTrash={(id) =>
                  setConfirmDlg({
                    title: 'Delete Forever?',
                    message: 'Delete forever? This cannot be undone.',
                    confirmLabel: 'Delete Forever',
                    onConfirm: () => {
                      const entry = (state.trash || []).find((x) => x.id === id);
                      const designPublicIds = (entry?.rem?.designs || [])
                        .map((item) => String(item.d?.publicId || ''))
                        .filter(Boolean);
                      designPublicIds.forEach((pid) => {
                        void deleteCloudinaryImage(pid);
                      });
                      commitState((prev) => ({
                        ...prev,
                        trash: (prev.trash || []).filter((x) => x.id !== id),
                      }));
                      setConfirmDlg(null);
                    },
                  })
                }
                onEmptyTrash={() =>
                  setConfirmDlg({
                    title: 'Empty Recycle Bin?',
                    message: 'Empty the Recycle Bin? Cannot be undone.',
                    confirmLabel: 'Empty Bin',
                    onConfirm: () => {
                      (state.trash || []).forEach((entry) => {
                        (entry.rem?.designs || []).forEach((item) => {
                          const pid = String(item.d?.publicId || '');
                          if (pid) void deleteCloudinaryImage(pid);
                        });
                      });
                      commitState((prev) => ({ ...prev, trash: [] }));
                      setConfirmDlg(null);
                    },
                  })
                }
                onSaveSettings={(newSettings: AppSettings) => {
                  commitState((prev) => ({ ...prev, settings: newSettings }));
                  showToast('Settings saved');
                }}
                onToast={(msg) => showToast(msg)}
              />
            )}
            </Suspense>
          </div>
        </main>
      </div>

      <Suspense fallback={null}>
      {/* Bill View Modal */}
      {viewInvoiceObj && (
        <BillViewModal
          invoice={viewInvoiceObj}
          settings={state.settings}
          payments={state.payments}
          jobs={state.jobs}
          staff={state.staff}
          onClose={() => {
            setViewInvId(null);
            setViewInvSnapshot(null);
          }}
          onPrint={(id) => {
            setPrintInvSnapshot(viewInvoiceObj.id === id ? viewInvoiceObj : null);
            setPrintOptions({});
            setPrintInvId(id);
          }}
          onWhatsApp={(id) => {
            const inv = state.invoices.find((x) => x.id === id) || viewInvoiceObj;
            if (inv) openWaLink(inv);
          }}
          onPayClick={(invoiceId) => setUpiPayInvId(invoiceId)}
          onOpenReceivePayment={(id) => {
            setViewInvId(null);
            setViewInvSnapshot(null);
            setActionModal({ type: 'payment', invoiceId: id });
          }}
        />
      )}

      {/* Print Preview Modal */}
      {printInvoiceObj && (
        <PrintPreviewModal
          key={`${printInvoiceObj.id}-${printOptions.autoPrint ? 'ap' : ''}-${printOptions.pdfMode ? 'pdf' : ''}`}
          invoice={printInvoiceObj}
          settings={state.settings}
          jobs={state.jobs}
          printSize={(state.settings.printSize as PrintSize) || 'a4'}
          autoPrint={Boolean(printOptions.autoPrint)}
          pdfMode={Boolean(printOptions.pdfMode)}
          onChangeSize={(sz) =>
            commitState((prev) => ({
              ...prev,
              settings: { ...prev.settings, printSize: sz },
            }))
          }
          onWhatsApp={(id) => {
            const inv = state.invoices.find((x) => x.id === id) || printInvoiceObj;
            if (inv) openWaLink(inv);
          }}
          onClose={() => {
            setPrintInvId(null);
            setPrintInvSnapshot(null);
            setPrintOptions({});
          }}
          onPayClick={(invoiceId) => setUpiPayInvId(invoiceId)}
          onToast={(msg) => showToast(msg)}
        />
      )}

      {/* Auto-Generated Balance Due UPI Payment Modal */}
      {upiInvoiceObj && upiInvoiceObj.balance > 0 && (
        <UpiPayModal
          invoice={upiInvoiceObj}
          settings={state.settings}
          onClose={() => setUpiPayInvId(null)}
          onRecordPayment={handleRecordPayment}
          onToast={(msg) => showToast(msg)}
        />
      )}

      {/* Action Modals */}
      {actionModal && (
        <ActionModals
          modal={actionModal}
          state={state}
          curUser={curUser}
          isAdmin={isAdmin}
          onClose={() => setActionModal(null)}
          onToast={(msg) => showToast(msg)}
          onSaveCustomer={(c: Customer, idx?: number) => {
            commitState((prev) => {
              if (idx == null) {
                return { ...prev, customers: [...prev.customers, c] };
              }
              const oldName = prev.customers[idx]?.name;
              const nextCustomers = prev.customers.map((x, k) => (k === idx ? c : x));
              const nextInvoices = oldName
                ? prev.invoices.map((inv) =>
                    inv.customer === oldName ? { ...inv, customer: c.name } : inv,
                  )
                : prev.invoices;
              return { ...prev, customers: nextCustomers, invoices: nextInvoices };
            });
            setActionModal(null);
            showToast('Customer saved');
          }}
          onSaveQuote={(q: Omit<Quotation, 'id' | 'date' | 'status'>) => {
            commitState((prev) => ({
              ...prev,
              quotes: [
                ...prev.quotes,
                { id: nid(prev.quotes, 'QT'), date: today(), status: 'Draft', ...q },
              ],
            }));
            setActionModal(null);
            go('quotations');
            showToast('Quotation saved');
          }}
          onSaveJob={(j: Omit<JobOrder, 'id' | 'status' | 'created' | 'upd'>) => {
            commitState((prev) => ({
              ...prev,
              jobs: [
                ...prev.jobs,
                {
                  id: nid(prev.jobs, 'JOB'),
                  status: 'Pending',
                  created: today(),
                  upd: today(),
                  ...j,
                },
              ],
            }));
            setActionModal(null);
            go('jobs');
            showToast('Job order created');
          }}
          onRecordPayment={handleRecordPayment}
          onUpdatePayment={(paymentId, updates) => {
            if (!isAdmin) {
              showToast('Only Manager can edit payments');
              return;
            }
            let affectedInvoiceId = '';
            saveImmediateRef.current = true;
            commitState((prev) => {
              const targetPay = prev.payments.find((p) => p.id === paymentId);
              if (!targetPay) return prev;
              affectedInvoiceId = targetPay.invoice;

              const linkedInv = prev.invoices.find((i) => i.id === targetPay.invoice);
              const otherPaid = prev.payments
                .filter((p) => p.invoice === targetPay.invoice && p.id !== paymentId)
                .reduce((acc, p) => acc + (Number(p.amount) || 0), 0);
              const safeAmount = linkedInv
                ? Math.min(Math.max(0, updates.amount), Math.max(0, linkedInv.total - otherPaid))
                : Math.max(0, updates.amount);

              const nextPayments = prev.payments.map((p) =>
                p.id === paymentId
                  ? {
                      ...p,
                      date: updates.date,
                      amount: safeAmount,
                      method: updates.method,
                      by: updates.by || p.by,
                    }
                  : p,
              );

              const nextInvoices = prev.invoices.map((inv) => {
                if (inv.id !== targetPay.invoice) return inv;
                const invPays = nextPayments.filter((p) => p.invoice === inv.id);
                const newPaid = Math.min(
                  invPays.reduce((acc, p) => acc + (Number(p.amount) || 0), 0),
                  inv.total,
                );
                const advPay = invPays.find((p) => p.adv);
                return {
                  ...inv,
                  advance: targetPay.adv
                    ? safeAmount
                    : advPay
                      ? advPay.amount
                      : inv.advance,
                  paid: newPaid,
                  balance: Math.max(0, inv.total - newPaid),
                  method: targetPay.adv ? updates.method : inv.method,
                  edited: new Date().toISOString(),
                };
              });

              return appendNotification(
                {
                  ...prev,
                  payments: nextPayments,
                  invoices: nextInvoices,
                },
                `${who} (Manager) edited payment ${paymentId} (${targetPay.invoice}) · ${money(
                  safeAmount,
                )} (${updates.method})`,
              );
            });

            if (affectedInvoiceId) {
              setViewInvSnapshot((snap) => (snap && snap.id === affectedInvoiceId ? null : snap));
              setPrintInvSnapshot((snap) => (snap && snap.id === affectedInvoiceId ? null : snap));
            }
            setActionModal(null);
            showToast(`Payment ${paymentId} updated everywhere`);
          }}
          onPayClick={(invoiceId) => {
            setActionModal(null);
            setUpiPayInvId(invoiceId);
          }}
          onSaveExpense={(e: Omit<Expense, 'id'>) => {
            commitState((prev) => ({
              ...prev,
              expenses: [...prev.expenses, { id: Date.now(), ...e }],
            }));
            setActionModal(null);
            showToast('Expense saved');
          }}
          onSaveProduct={(p: Product, idx?: number) => {
            commitState((prev) => ({
              ...prev,
              products:
                idx == null
                  ? [...prev.products, p]
                  : prev.products.map((x, k) => (k === idx ? p : x)),
            }));
            setActionModal(null);
          }}
          onSaveDesign={(d: Omit<DesignFile, 'id' | 'date'>, editId?: number) => {
            commitState((prev) => ({
              ...prev,
              designs:
                editId != null
                  ? prev.designs.map((item) =>
                      item.id === editId ? { ...item, ...d } : item,
                    )
                  : [...prev.designs, { id: Date.now(), date: today(), ...d }],
            }));
            setActionModal(null);
            showToast(editId != null ? 'Design updated' : 'Design saved');
          }}
          onSavePurchase={(p: Omit<Purchase, 'id'>) => {
            commitState((prev) => {
              const idx = prev.stock.findIndex(
                (s) => s.name.toLowerCase() === p.item.toLowerCase(),
              );
              const nextStock =
                idx >= 0
                  ? prev.stock.map((s, k) =>
                      k === idx ? { ...s, qty: s.qty + p.qty } : s,
                    )
                  : [...prev.stock, { name: p.item, unit: p.unit, qty: p.qty, min: 0 }];
              return {
                ...prev,
                purchases: [...prev.purchases, { id: Date.now(), ...p }],
                stock: nextStock,
              };
            });
            setActionModal(null);
            showToast('Purchase saved, stock updated');
          }}
          onSaveStock={(s: StockItem, idx?: number) => {
            commitState((prev) => ({
              ...prev,
              stock:
                idx == null
                  ? [...prev.stock, s]
                  : prev.stock.map((x, k) => (k === idx ? s : x)),
            }));
            setActionModal(null);
          }}
          onSaveStaff={(s: StaffMember, idx?: number) => {
            let addedSalaryNames: string[] = [];
            commitState((prev) => {
              const nextStaff =
                idx == null
                  ? [...prev.staff, s]
                  : prev.staff.map((x, k) => (k === idx ? s : x));
              const synced = syncStaffSalaryNotifications({ ...prev, staff: nextStaff }, today());
              addedSalaryNames = synced.dueStaffNames;
              return synced.nextState;
            });
            setActionModal(null);
            if (addedSalaryNames.length > 0 && isAdmin) {
              showToast(`Monthly salary due today: ${addedSalaryNames.join(', ')}`);
            } else {
              showToast('Staff saved');
            }
          }}
        />
      )}
      </Suspense>

      {/* Confirmation Modal */}
      {confirmDlg && (
        <ConfirmModal
          title={confirmDlg.title}
          message={confirmDlg.message}
          confirmLabel={confirmDlg.confirmLabel}
          danger={confirmDlg.danger}
          onConfirm={confirmDlg.onConfirm}
          onCancel={() => setConfirmDlg(null)}
        />
      )}

      {/* Auth Modal */}
      {authModalOpen && (
        <AuthOverlay
          authReady={authReady}
          supabaseUser={supabaseUser}
          userProfile={userProfile}
          profileLoading={profileLoading}
          profileError={profileError}
          passwordRecoveryMode={passwordRecoveryMode}
          workspaceLoading={workspaceLoading}
          workspaceError={workspaceError}
          authRecord={authRecord}
          defaultOwnerName={state.settings.owner}
          logoUrl={state.settings.logoUrl}
          staff={state.staff}
          onClose={() => {
            setAuthModalOpen(false);
            setWorkspaceError('');
          }}
          onPasswordRecoveryDone={() => {
            setPasswordRecoveryMode(false);
            setAuthModalOpen(false);
            showToast('Password updated successfully');
          }}
          onLoginChannelChange={updateLoginChannel}
          onRefreshProfile={() => {
            if (supabase) {
              void supabase.auth.getSession().then(({ data }) => {
                if (data.session) {
                  void loadUserProfileAndGate(data.session, {
                    loadWorkspaceIfAllowed: true,
                    force: true,
                  });
                } else {
                  setSupabaseUser(null);
                  setProfileError('');
                }
              });
            }
          }}
          onRetryWorkspace={() => {
            if (supabase) {
              void supabase.auth.getSession().then(({ data }) => {
                if (data.session) void loadCloudWorkspace(data.session);
              });
            }
          }}
          onSupabaseSignOut={() => {
            void handleLogout();
          }}
          onSuccess={(userKey, ownerName) => {
            if (ownerName) {
              commitState((prev) => ({
                ...prev,
                settings: { ...prev.settings, owner: ownerName },
              }));
            }
            setCurUser(userKey);
            setAuthRecord(getAuth());
            setAuthenticated(true);
            setPage('dashboard');
          }}
          onFailLog={(txt) => {
            commitState((prev) => appendNotification(prev, txt, 'admin', 'Security'));
          }}
          onWipeReset={() => {
            saveAuth(null);
            localStorage.clear();
            sessionStorage.clear();
            const fresh = createEmptyState();
            saveState(fresh);
            latestStateRef.current = fresh;
            setState(fresh);
            setAuthRecord(null);
            if (supabaseUser) {
              setSessionUser('admin');
              setSessionActive(true);
              setAuthenticated(true);
              setSaveTick((t) => t + 1);
            } else {
              setAuthenticated(false);
            }
          }}
        />
      )}

      {/* Toast Notification */}
      {toastState && (
        <div className="toast" role="status" aria-live="polite">
          <span>{toastState.text}</span>
          {toastState.undoLabel && toastState.onUndo && (
            <button
              type="button"
              className="btn s"
              style={{
                padding: '4px 12px',
                background: '#f47b0c',
                color: '#fff',
                border: 0,
              }}
              onClick={() => {
                toastState.onUndo?.();
                setToastState(null);
              }}
            >
              <Icon name="undo" inline /> {toastState.undoLabel}
            </button>
          )}
        </div>
      )}
    </>
  );
}
