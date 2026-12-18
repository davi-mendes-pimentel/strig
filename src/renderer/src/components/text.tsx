// Peças de texto usadas em todas as telas.
import { ChevronRight, LoaderCircle, type LucideIcon } from 'lucide-react';
import { memo, type ReactNode, useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import type { Commit } from '../../../shared/types.ts';
import type { Mark } from '@/lib/diff';
import { ago } from '@/lib/format';
import { highlight } from '@/lib/highlight';
import { goTo, useApp } from '@/lib/store';
import { Button } from './ui/button';
import { tr } from '../../../shared/i18n.ts';

// Texto do modelo ou do usuário com `código` em destaque, sem interpretar HTML.
export const Rich = ({ text }: { text: string }) => String(text).split(/(`[^`\n]+`)/).filter(Boolean).map((p, i) => (/^`[^`]+`$/.test(p) ? <code key={i}>{p.slice(1, -1)}</code> : p));
const Bold = ({ text }: { text: string }) => text.split(/(\*\*[^*\n]+\*\*)/).filter(Boolean).map((x, i) => (/^\*\*.+\*\*$/.test(x) ? <strong key={i}><Rich text={x.slice(2, -2)} /></strong> : <Rich key={i} text={x} />));

// Markdown simples das respostas do Claude: parágrafos, listas, títulos e blocos de código. Nada vira HTML.
interface Block { tag: 'pre' | 'h3' | 'p' | 'ol' | 'ul'; items: string[] }
export function blocksOf(text: string) {
  const blocks: Block[] = [];
  for (const part of String(text).split(/(^```[^\n]*\n[^]*?^```[ \t]*$)/m)) {
    const code = /^```[^\n]*\n([^]*?)\n?^```/m.exec(part);
    if (code) {
      blocks.push({ tag: 'pre', items: [code[1]] });
      continue;
    }
    for (const p of part.split(/\n{2,}/).filter((x) => x.trim())) {
      let last: Block | undefined; // um parágrafo novo não continua a lista anterior
      for (const l of p.trim().split('\n')) {
        const [, mark, item] = /^\s*([-*]|\d+\.)\s+(.*)/.exec(l) ?? [];
        const heading = /^#{1,6}\s+(.*)/.exec(l);
        const tag = heading ? 'h3' : mark ? (/\d/.test(mark) ? 'ol' : 'ul') : 'p';
        const content = heading?.[1] ?? item ?? l;
        if (last?.tag === tag && tag !== 'h3') last.items.push(content);
        else blocks.push((last = { tag, items: [content] }));
      }
    }
  }
  return blocks;
}
export const Prose = ({ text }: { text: string }) => blocksOf(text).map(({ tag: Tag, items }, i) =>
  Tag === 'pre' ? <pre key={i} className="signature">{items[0]}</pre>
    : Tag === 'p' || Tag === 'h3' ? <Tag key={i}><Bold text={items.join(' ')} /></Tag>
      : <Tag key={i}>{items.map((t, j) => <li key={j}><Bold text={t} /></li>)}</Tag>);

// HTML já renderizado pelo provedor do código; setHTML remove scripts e atributos perigosos.
export function RemoteHtml({ html }: { html: string }) {
  const ref = useCallback((node: HTMLDivElement | null) => void (node as unknown as { setHTML(html: string): void } | null)?.setHTML(html), [html]);
  return <div className="markdown" ref={ref} />;
}

// ---------- Código ----------
// Destaque de palavras pela Highlight API, que não mexe no HTML do realce de sintaxe.
const marks = { add: new Highlight(), del: new Highlight(), note: new Highlight() };
marks.note.priority = 1;
CSS.highlights.set('word-add', marks.add);
CSS.highlights.set('word-del', marks.del);
CSS.highlights.set('note', marks.note);
const found = new Highlight();
found.priority = 2;
CSS.highlights.set('found', found);
export function markFound(row?: Element | null, text?: string, start = 0, size = 0) {
  found.clear();
  const node = row && [...row.querySelectorAll('.code-text')].find((n) => n.textContent === text);
  const range = node && rangeIn(node, start, start + size);
  if (range) found.add(range);
}
function rangeIn(node: Node, start: number, end: number) {
  let from: [Node, number] | undefined;
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  let pos = 0;
  for (let t; (t = walker.nextNode() as Text | null); pos += t.length) {
    if (!from && start < pos + t.length) from = [t, start - pos];
    // estático: um Range comum se perde quando os arquivos são reordenados na página
    if (from && end <= pos + t.length) return new StaticRange({ startContainer: from[0], startOffset: from[1], endContainer: t, endOffset: end - pos });
  }
}
// ponytail: realce linha a linha; comentários e strings de várias linhas podem sair sem cor
export const CodeText = memo(function CodeText({ text, language, mark, notes }: { text: string; language?: string | null; mark?: Mark; notes?: Mark[] }) {
  const ref = useRef<HTMLSpanElement>(null);
  const html = useMemo(() => (text.length < 1000 ? highlight(text, language) : null), [text, language]);
  useLayoutEffect(() => {
    const added = [mark, ...(notes ?? [])].flatMap((m) => {
      const range = m && m.end > m.start && rangeIn(ref.current!, m.start, m.end);
      return range ? [{ range, set: marks[m.type] }] : [];
    });
    for (const { range, set } of added) set.add(range);
    return () => added.forEach(({ range, set }) => set.delete(range));
  }, [html, mark, notes]);
  return html === null ? <span ref={ref} className="code-text">{text}</span> : <span ref={ref} className="code-text" dangerouslySetInnerHTML={{ __html: html }} />;
});
export const CodeBlock = ({ text, language, className = '' }: { text: string; language?: string | null; className?: string }) => (
  <pre className={`merge-code ${className}`}>
    {text ? text.replace(/\r?\n$/, '').split(/\r?\n/).map((l, i) => <div key={i}><CodeText text={l || ' '} language={language} /></div>) : <span className="muted">{tr('(nada)')}</span>}
  </pre>
);

// ---------- Peças ----------
export const Empty = ({ icon: Icon, text, children }: { icon: LucideIcon; text: string; children?: ReactNode }) => <div className="empty"><Icon className="icon" /><p>{text}</p>{children}</div>;
export const Loading = ({ text, children }: { text: string; children?: ReactNode }) => <div className="empty" role="status"><LoaderCircle className="icon spin" /><p>{text}</p>{children}</div>;
export const Chevron = () => <ChevronRight className="icon chevron" />;
// Aviso com ícone à esquerda. `text` é para uma frase só: tem a margem de um parágrafo.
export const Banner = ({ icon: Icon, info, text, children }: { icon: LucideIcon; info?: boolean; text?: boolean; children: ReactNode }) => {
  const [Box, Inner] = text ? (['p', 'span'] as const) : (['div', 'div'] as const);
  return <Box className={`banner ${info ? 'info' : ''}`}><Icon className="icon" /><Inner>{children}</Inner></Box>;
};
export const CommitList = ({ commits }: { commits: Commit[] }) => (
  <ul className="commits">
    {commits.slice(0, 15).map((c) => <li key={c.sha}><code>{c.sha.slice(0, 7)}</code> {c.title} <span className="muted">{c.author}, {ago(c.date)}</span></li>)}
    {commits.length > 15 && <li className="muted">{tr('e mais')}{' '}{commits.length - 15}</li>}
  </ul>
);
// Caminho de um arquivo: leva ao diff se ele faz parte da PR.
export function FileLink({ path, line, title }: { path: string; line?: number | null; title?: string }) {
  const known = useApp((s) => !!s.pr?.files.some((f) => f.path === path));
  const text = line ? `${path}:${line}` : path;
  return known ? <Button variant="link" className="path" title={title} onClick={() => goTo(path, line)}>{text}</Button> : <span className="path">{text}</span>;
}
