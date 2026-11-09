import { useEffect, useRef, type ReactNode } from 'react';

export function Spinner({ size = 24, label = 'Loading' }: { size?: number; label?: string }) {
  return (
    <span className="spinner" style={{ width: size, height: size }} role="status" aria-label={label}>
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function LoadingBlock({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="loading-block">
      <Spinner size={32} label={label} />
      <p>{label}…</p>
    </div>
  );
}

export function ErrorBanner({ message, onDismiss }: { message: string; onDismiss?: () => void }) {
  if (!message) return null;
  return (
    <div className="alert alert-error" role="alert">
      <span>{message}</span>
      {onDismiss && (
        <button className="alert-close" aria-label="Dismiss error" onClick={onDismiss}>
          ×
        </button>
      )}
    </div>
  );
}

export function SuccessBanner({ message, onDismiss }: { message: string; onDismiss?: () => void }) {
  if (!message) return null;
  return (
    <div className="alert alert-success" role="status">
      <span>{message}</span>
      {onDismiss && (
        <button className="alert-close" aria-label="Dismiss message" onClick={onDismiss}>
          ×
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <h3>{title}</h3>
      {hint && <p>{hint}</p>}
      {action}
    </div>
  );
}

export function Badge({ kind, children }: { kind: string; children?: ReactNode }) {
  return <span className={`badge badge-${kind}`}>{children ?? kind}</span>;
}

export function statusBadge(status: string | null | undefined) {
  if (!status) return <Badge kind="muted">unexecuted</Badge>;
  const map: Record<string, string> = {
    pass: 'success',
    fail: 'danger',
    blocked: 'warning',
    not_run: 'muted',
    open: 'danger',
    in_progress: 'info',
    resolved: 'success',
    closed: 'muted',
    rejected: 'muted'
  };
  return <Badge kind={map[status] ?? 'muted'}>{status.replace('_', ' ')}</Badge>;
}

export function priorityBadge(priority: string) {
  const map: Record<string, string> = { critical: 'danger', high: 'warning', medium: 'info', low: 'muted' };
  return <Badge kind={map[priority] ?? 'muted'}>{priority}</Badge>;
}

export function severityBadge(severity: string) {
  const map: Record<string, string> = {
    blocker: 'danger',
    critical: 'danger',
    high: 'warning',
    major: 'warning',
    medium: 'info',
    minor: 'info',
    low: 'muted',
    trivial: 'muted'
  };
  return <Badge kind={map[severity] ?? 'muted'}>{severity}</Badge>;
}

export function Modal({
  title,
  onClose,
  children,
  wide = false
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const focusable = ref.current?.querySelector<HTMLElement>('input, select, textarea, button');
    focusable?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previous?.focus?.();
    };
  }, [onClose]);

  return (
    <div className="modal-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="btn btn-ghost btn-sm" aria-label="Close dialog" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel = 'Confirm',
  danger = true,
  busy = false,
  onConfirm,
  onCancel
}: {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal title={title} onClose={onCancel}>
      <p className="confirm-message">{message}</p>
      <div className="form-actions">
        <button className="btn btn-ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={onConfirm} disabled={busy}>
          {busy ? 'Working…' : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  error,
  required,
  children
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`field ${error ? 'field-error' : ''}`}>
      <label htmlFor={htmlFor}>
        {label}
        {required && <span className="req" aria-hidden="true"> *</span>}
      </label>
      {children}
      {hint && !error && <small className="hint">{hint}</small>}
      {error && <small className="error-text">{error}</small>}
    </div>
  );
}

export function Pagination({
  meta,
  onChange
}: {
  meta: { page: number; totalPages: number; total: number; pageSize: number };
  onChange: (page: number) => void;
}) {
  if (meta.total === 0) return null;
  return (
    <div className="pagination">
      <button className="btn btn-ghost btn-sm" disabled={meta.page <= 1} onClick={() => onChange(meta.page - 1)}>
        ← Previous
      </button>
      <span className="page-info">
        Page {meta.page} of {meta.totalPages} · {meta.total} records
      </span>
      <button className="btn btn-ghost btn-sm" disabled={meta.page >= meta.totalPages} onClick={() => onChange(meta.page + 1)}>
        Next →
      </button>
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  tone = 'default'
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  tone?: 'default' | 'success' | 'danger' | 'warning' | 'info';
}) {
  return (
    <div className={`stat-card tone-${tone}`}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {hint && <span className="stat-hint">{hint}</span>}
    </div>
  );
}
