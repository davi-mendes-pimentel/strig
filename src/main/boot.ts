// Importado primeiro pelo index: define o idioma antes de os outros módulos montarem textos ao carregar.
import { app, ipcMain } from 'electron';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lang, setLang } from '../shared/i18n.ts';

try {
  setLang(JSON.parse(readFileSync(join(app.getPath('userData'), 'prefs.json'), 'utf8')).lang);
} catch {
  // sem preferências: português
}
ipcMain.on('lang', (e) => void (e.returnValue = lang()));
