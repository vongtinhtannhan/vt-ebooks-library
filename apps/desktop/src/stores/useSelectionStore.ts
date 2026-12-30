import { create } from 'zustand';
import type { BookWithDetails } from '../types';

interface SelectionState {
  selected: Record<string, BookWithDetails>;
  toggle: (book: BookWithDetails) => void;
  clear: () => void;
}

export const useSelectionStore = create<SelectionState>((set) => ({
  selected: {},
  toggle: (book) => set((state) => {
    const selected = { ...state.selected };
    if (selected[book.book.id]) delete selected[book.book.id];
    else selected[book.book.id] = book;
    return { selected };
  }),
  clear: () => set({ selected: {} }),
}));
