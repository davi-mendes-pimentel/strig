import type { Domain } from './types.ts';

// Mapa de domínios como texto: um por linha, "Nome: descrição".
export const formatDomains = (list: Domain[]) => list.map((d) => (d.description ? `${d.name}: ${d.description}` : d.name)).join('\n');
export const parseDomains = (text: string): Domain[] =>
  text.split('\n').filter((l) => l.trim()).map((line) => {
    const i = line.indexOf(':');
    return i < 0 ? { name: line, description: '' } : { name: line.slice(0, i), description: line.slice(i + 1) };
  });
