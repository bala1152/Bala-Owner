import React, { useEffect, useRef } from 'react';
import type { AppNotification } from '../types/auth.ts';
import { Icon } from './Icon.tsx';

interface NotificationDropdownProps {
  open: boolean;
  notifications: AppNotification[];
  unreadCount: number;
  legacyAlertsCount: number;
  isManager: boolean;
  onClose: () => void;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onOpenRegistrations: () => void;
  onOpenLegacyAlerts: () => void;
}

function timeAgoLabel(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export const NotificationDropdown: React.FC<NotificationDropdownProps> = ({
  open,
  notifications,
  unreadCount,
  legacyAlertsCount,
  isManager,
  onClose,
  onMarkRead,
  onMarkAllRead,
  onOpenRegistrations,
  onOpenLegacyAlerts,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        const target = e.target as HTMLElement | null;
        if (target?.closest('.bell')) return;
        onClose();
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      ref={panelRef}
      data-testid="notification-dropdown"
      className="absolute right-0 top-12 z-50 w-80 sm:w-96 rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden"
    >
      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
        <div className="flex items-center gap-2">
          <b className="text-sm text-slate-800">Notifications</b>
          {unreadCount > 0 && <span className="bd o">{unreadCount} unread</span>}
        </div>
        {unreadCount > 0 && (
          <button
            type="button"
            className="text-xs font-medium text-blue-600 hover:underline border-0 bg-transparent cursor-pointer"
            onClick={onMarkAllRead}
          >
            Mark all read
          </button>
        )}
      </div>

      <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
        {notifications.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-slate-500">
            No account or approval notifications yet.
          </div>
        ) : (
          notifications.slice(0, 15).map((n) => (
            <div
              key={n.id}
              className={`px-4 py-3 text-left transition ${
                n.isRead ? 'bg-white' : 'bg-blue-50/50'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                  {!n.isRead && (
                    <span className="inline-block h-2 w-2 rounded-full bg-blue-600 shrink-0" />
                  )}
                  <span>{n.title}</span>
                </div>
                <span className="text-[10px] text-slate-400 whitespace-nowrap">
                  {timeAgoLabel(n.createdAt)}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed">{n.message}</p>
              <div className="mt-2 flex items-center gap-3">
                {isManager && n.notificationType === 'registration_request' && (
                  <button
                    type="button"
                    className="text-[11px] font-semibold text-blue-600 hover:underline border-0 bg-transparent cursor-pointer p-0"
                    onClick={() => {
                      if (!n.isRead) onMarkRead(n.id);
                      onClose();
                      onOpenRegistrations();
                    }}
                  >
                    Review Request →
                  </button>
                )}
                {!n.isRead && (
                  <button
                    type="button"
                    className="text-[11px] text-slate-500 hover:text-slate-800 border-0 bg-transparent cursor-pointer p-0"
                    onClick={() => onMarkRead(n.id)}
                  >
                    Mark as read
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50 px-4 py-2.5 text-xs">
        <button
          type="button"
          className="font-medium text-slate-700 hover:text-blue-600 border-0 bg-transparent cursor-pointer flex items-center gap-1 p-0"
          onClick={() => {
            onClose();
            onOpenLegacyAlerts();
          }}
        >
          <Icon name="bell" inline /> Shop Alerts ({legacyAlertsCount})
        </button>
        {isManager && (
          <button
            type="button"
            className="font-medium text-blue-600 hover:underline border-0 bg-transparent cursor-pointer p-0"
            onClick={() => {
              onClose();
              onOpenRegistrations();
            }}
          >
            Registration Requests
          </button>
        )}
      </div>
    </div>
  );
};
