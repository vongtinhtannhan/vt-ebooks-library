import { X } from 'lucide-react';
import { useToastStore } from '../stores/useToastStore';

export function Toaster() {
  const { toasts, dismiss } = useToastStore();
  return (
    <div aria-live="polite" className="fixed bottom-4 right-4 z-[100] flex w-80 flex-col gap-2">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role={toast.type === 'error' ? 'alert' : 'status'}
          className={`flex items-start gap-2 rounded-xl border p-3 text-xs shadow-xl ${
            toast.type === 'error'
              ? 'border-red-800 bg-red-950 text-red-200'
              : 'border-emerald-800 bg-emerald-950 text-emerald-200'
          }`}
        >
          <span className="flex-1 whitespace-pre-wrap break-words">{toast.message}</span>
          {toast.action && (
            <button onClick={() => { toast.action?.run(); dismiss(toast.id); }} className="shrink-0 cursor-pointer font-semibold underline">
              {toast.action.label}
            </button>
          )}
          <button onClick={() => dismiss(toast.id)} aria-label="Đóng" className="cursor-pointer">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
