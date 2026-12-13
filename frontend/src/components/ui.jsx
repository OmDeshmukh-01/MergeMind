import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

const ToastContext = createContext(null);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const dismiss = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback((type, message) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => dismiss(id), 4500);
  }, [dismiss]);

  return (
    <ToastContext.Provider value={{ notify }}>
      {children}
      <div
        aria-live="polite"
        className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            className={`pointer-events-auto flex items-start gap-3 rounded-xl border px-4 py-3 text-sm transition-all ${
              t.type === 'error'
                ? 'bg-[#111111] text-white border-[#111111]'
                : 'bg-white text-[#111111] border-[#E5E5E5] shadow-sm'
            }`}
          >
            {t.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-white" />
            ) : t.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#111111]" />
            ) : (
              <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#6B7280]" />
            )}
            <span className="flex-1 text-xs leading-relaxed">{t.message}</span>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              aria-label="Dismiss notification"
              className="opacity-70 hover:opacity-100"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) return { notify: () => {} };
  return ctx;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  loading = false,
  onConfirm,
  onCancel,
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape' && !loading) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, loading, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-white border border-[#E5E5E5] p-6">
        <h3 id="confirm-dialog-title" className="text-base font-semibold text-[#111111] mb-2">
          {title}
        </h3>
        <p className="text-sm text-[#6B7280] leading-relaxed mb-6">{description}</p>
        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            disabled={loading}
            onClick={onCancel}
            className="px-4 py-2 rounded-lg border border-[#E5E5E5] bg-white text-sm font-medium text-[#111111] hover:bg-[#F8F8F8] transition-colors"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onConfirm}
            className="px-4 py-2 rounded-lg bg-[#111111] text-white text-sm font-medium hover:bg-black/85 disabled:opacity-50 transition-colors"
          >
            {loading ? 'Processing...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-14 px-6 rounded-xl border border-[#E5E5E5] bg-[#F8F8F8]">
      {Icon && (
        <div className="w-11 h-11 rounded-xl bg-white border border-[#E5E5E5] flex items-center justify-center mb-4">
          <Icon className="w-5 h-5 text-[#111111]" />
        </div>
      )}
      <h3 className="text-sm font-semibold text-[#111111] mb-1">{title}</h3>
      <p className="text-xs text-[#6B7280] max-w-sm mb-5 leading-relaxed">{description}</p>
      {action}
    </div>
  );
}

export function SkeletonTable({ rows = 4 }) {
  return (
    <div className="rounded-xl border border-[#E5E5E5] bg-white overflow-hidden">
      <div className="h-10 bg-[#F8F8F8] border-b border-[#E5E5E5]" />
      <div className="divide-y divide-[#E5E5E5]">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="p-4 flex items-center justify-between gap-4 animate-pulse">
            <div className="flex items-center gap-3 flex-1">
              <div className="w-8 h-8 rounded-full bg-[#F8F8F8] border border-[#E5E5E5]" />
              <div className="space-y-2 flex-1 max-w-md">
                <div className="h-3 bg-[#F8F8F8] rounded w-3/4" />
                <div className="h-2.5 bg-[#F8F8F8] rounded w-1/3" />
              </div>
            </div>
            <div className="h-6 w-20 bg-[#F8F8F8] rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}
