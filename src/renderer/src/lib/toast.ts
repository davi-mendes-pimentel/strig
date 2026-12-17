import { create } from 'zustand';

interface Toast { id: number; message: string; error: boolean }
export const useToasts = create<Toast[]>(() => []);
let last = 0;
export const closeToast = (id: number) => useToasts.setState((list) => list.filter((t) => t.id !== id), true);
export function toast(message?: string, error = false) {
  if (!message) return;
  const id = ++last;
  useToasts.setState((list) => [...list, { id, message, error }], true);
  if (!error) setTimeout(closeToast, 6000, id); // erros ficam até a pessoa fechar
}
// Para promessas que ninguém espera.
export const report = (e: unknown) => toast((e as Error).message, true);
