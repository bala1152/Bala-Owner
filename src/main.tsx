import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { ensureSupabaseReady } from './lib/supabase.ts';

const rootEl = document.getElementById('root')!;

void ensureSupabaseReady().finally(() => {
  createRoot(rootEl).render(<App />);
});
