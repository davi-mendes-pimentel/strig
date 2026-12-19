// Idioma da interface e dos pedidos ao Claude. O texto em português é a própria chave: `tr('Visto')` devolve "Seen" em inglês.
// Trocar de idioma reinicia o app, então textos calculados ao carregar um módulo também valem.
import EN from './en.ts';

export type Lang = 'pt' | 'en';
export const LANGS: Lang[] = ['pt', 'en'];
let current: Lang = 'pt';
export const setLang = (l: unknown) => void (current = LANGS.includes(l as Lang) ? (l as Lang) : 'pt');
export const lang = () => current;
setLang((globalThis as { strig?: { lang?: unknown } }).strig?.lang); // na janela; no processo principal, o boot.ts define
export const locale = () => (current === 'en' ? 'en-US' : 'pt-BR');

// `{nome}` no texto é trocado por vars.nome.
export function tr(text: string, vars?: Record<string, unknown>): string {
  const s = current === 'en' ? ((EN as Record<string, string>)[text] ?? text) : text;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}
