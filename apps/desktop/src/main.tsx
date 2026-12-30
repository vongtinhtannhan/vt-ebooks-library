import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './index.css';
import { initTheme } from './services/theme';
import { useToastStore } from './stores/useToastStore';

initTheme();
// Messages appear as in-app notifications instead of blocking system dialogs.
window.alert = (message?: unknown) => {
  const text = String(message);
  const isError = /thất bại|lỗi|không|vui lòng|chưa|failed|error|please/i.test(text);
  useToastStore.getState().push(text, isError ? 'error' : 'success');
};

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
