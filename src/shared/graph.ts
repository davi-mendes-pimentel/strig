import type { Edge } from './types.ts';

// Os rótulos vêm do modelo: tudo que tem significado para o Mermaid vira entidade.
const esc = (s: string) => String(s).replace(/\s+/g, ' ').trim().replace(/[^\p{L}\p{N} .,:/_()?!+=*-]/gu, (c) => `#${c.codePointAt(0)};`);

const SHAPES: Record<string, [string, string]> = { start: ['([', '])'], end: ['([', '])'], decision: ['{', '}'], action: ['[', ']'] };

// nodes: [{ id, label, cls, kind? }], edges: [{ from, to, label }]. O nó i vira "n<i>" no SVG.
export function toMermaid(nodes: { id: string; label: string; cls: string; kind?: string }[], edges: Edge[], direction = 'TD') {
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const lines = [`flowchart ${direction}`];
  nodes.forEach((n, i) => {
    const [open, close] = SHAPES[n.kind ?? 'action'] ?? SHAPES.action;
    lines.push(`  n${i}${open}"${esc(n.label) || '?'}"${close}:::${/^\w+$/.test(n.cls) ? n.cls : 'unchanged'}`);
  });
  for (const e of edges) {
    if (!index.has(e.from) || !index.has(e.to)) continue;
    const label = esc(e.label);
    lines.push(`  n${index.get(e.from)} -->${label ? `|"${label}"|` : ''} n${index.get(e.to)}`);
  }
  return lines.join('\n');
}

// LaTeX vindo do modelo: tira os cifrões e desfaz o "\f" de "\frac" lido como caractere de controle do JSON.
export const cleanTex = (s: string) => String(s).replace(/[\f\t\b\r](?=[a-z])/g, (c) => ({ '\f': '\\f', '\t': '\\t', '\b': '\\b', '\r': '\\r' })[c]!).trim().replace(/^(\$\$?)([^]*)\1$/, '$2').trim();
