import { contextBridge, ipcRenderer } from 'electron';
import { CALLS, EVENTS } from '../shared/api.ts';

const call = (channel: string) => async (...args: unknown[]) => {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (!res.ok) throw new Error(res.error);
  return res.value;
};

contextBridge.exposeInMainWorld('strig', {
  ...Object.fromEntries(CALLS.map((name) => [name, call(name)])),
  on(event: string, fn: (...args: unknown[]) => void) {
    if (!(EVENTS as string[]).includes(event)) throw new Error('Evento desconhecido.');
    const listener = (_e: unknown, ...args: unknown[]) => fn(...args);
    ipcRenderer.on(event, listener);
    return () => void ipcRenderer.off(event, listener);
  },
});
