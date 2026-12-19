import { contextBridge, ipcRenderer } from 'electron';
import { CALLS, EVENTS } from '../shared/api.ts';
import { tr } from '../shared/i18n.ts';

const call = (channel: string) => async (...args: unknown[]) => {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (!res.ok) throw new Error(res.error);
  return res.value;
};

contextBridge.exposeInMainWorld('strig', {
  lang: ipcRenderer.sendSync('lang'),
  ...Object.fromEntries(CALLS.map((name) => [name, call(name)])),
  on(event: string, fn: (...args: unknown[]) => void) {
    if (!(EVENTS as string[]).includes(event)) throw new Error(tr('Evento desconhecido.'));
    const listener = (_e: unknown, ...args: unknown[]) => fn(...args);
    ipcRenderer.on(event, listener);
    return () => void ipcRenderer.off(event, listener);
  },
});
