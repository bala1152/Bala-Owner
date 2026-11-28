import React from 'react';
import { Icon } from './Icon.tsx';

interface ConfirmModalProps {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  title,
  message,
  confirmLabel = 'Confirm',
  danger = true,
  onConfirm,
  onCancel,
}) => (
  <div className="mb" onClick={(e) => e.target === e.currentTarget && onCancel()}>
    <div className="md" style={{ width: 'min(440px, 100%)' }}>
      <div className="mh">
        <span>{title}</span>
        <button type="button" onClick={onCancel} aria-label="Close confirmation">
          <Icon name="x" inline />
        </button>
      </div>
      <p className="text-sm text-slate-600">{message}</p>
      <div className="acts justify-end">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className={danger ? 'btn d' : 'btn p'}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
      </div>
    </div>
  </div>
);
