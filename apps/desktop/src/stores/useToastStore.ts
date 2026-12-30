import { create } from 'zustand';

export interface ToastAction { label: string; run: () => void }
export interface Toast { id: number; message: string; type: 'success' | 'error'; action?: ToastAction }

interface ToastState {
  toasts: Toast[];
  push: (message: string, type?: Toast['type'], action?: ToastAction) => void;
  dismiss: (id: number) => void;
}

let nextId = 0;

export const useToastStore = create<ToastState>((set, get) => ({
  toasts: [],
  push: (message, type = 'success', action) => {
    const id = ++nextId;
    set((state) => ({ toasts: [...state.toasts, { id, message, type, action }] }));
    // Errors stay until dismissed so they can be read.
    if (type === 'success') setTimeout(() => get().dismiss(id), action ? 10_000 : 5000);
  },
  dismiss: (id) => set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) })),
}));
