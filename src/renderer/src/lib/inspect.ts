// Descobre, pelo ponto clicado no código, qual símbolo ou trecho a pessoa quer inspecionar.
import type { Loc, Side } from '../../../shared/types.ts';
import { inspect, useApp } from './store';

const rowOf = (node: Node | null) => (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>('td.code, .src-line') ?? null;
// As linhas levam o lado e o número; o arquivo está no elemento em volta.
function locOf(row: HTMLElement | null): (Loc & { side: Side }) | null {
  const file = row?.closest<HTMLElement>('[data-path], [data-external]')?.dataset;
  if (!row?.dataset.line || !file) return null;
  return { path: file.path, external: file.external, side: row.dataset.side as Side, line: Number(row.dataset.line) };
}
// Um duplo clique seleciona a palavra; isso ainda é inspecionar um símbolo.
const hasSelection = () => /[^\p{L}\p{N}_$]/u.test(getSelection()!.toString().trim());

export function inspectClick(e: React.MouseEvent) {
  const target = e.target as Element;
  if (useApp.getState().pr?.unavailable) return;
  if (hasSelection()) return offerSelection(e);
  const row = rowOf(target), loc = locOf(row);
  if (!row || !loc || !target.closest('.code-text')) return;
  const caret = document.caretPositionFromPoint(e.clientX, e.clientY);
  const text = row.querySelector('.code-text')!;
  if (!caret || !text.contains(caret.offsetNode)) return;
  const before = new window.Range();
  before.setStart(text, 0);
  before.setEnd(caret.offsetNode, caret.offset);
  const column = before.toString().length;
  const found = [...text.textContent!.matchAll(/[\p{L}\p{N}_$]+/gu)].find((m) => column >= m.index && column <= m.index + m[0].length);
  if (!found || /^\d/.test(found[0])) return;
  inspect({ ...loc, word: found[0], column: found.index }, e.clientX, e.clientY, e.ctrlKey || e.metaKey, text.textContent!);
}

// O que a seleção pega de uma linha. Arrastar até o começo da linha seguinte não a inclui.
function partOf(line: Element, picked: Range) {
  const range = new window.Range();
  range.selectNodeContents(line);
  if (picked.compareBoundaryPoints(window.Range.START_TO_START, range) > 0) range.setStart(picked.startContainer, picked.startOffset);
  if (picked.compareBoundaryPoints(window.Range.END_TO_END, range) < 0) range.setEnd(picked.endContainer, picked.endOffset);
  return range.toString();
}
function offerSelection(e: React.MouseEvent) {
  if ((e.target as Element).closest('button')) return;
  const selection = getSelection()!, range = selection.getRangeAt(0), first = rowOf(selection.anchorNode);
  const box = first?.closest<HTMLElement>('[data-path], [data-external]');
  if (!first || !box?.contains(range.commonAncestorContainer)) return;
  // lado a lado, a seleção do navegador traz as duas colunas: vale aquela em que a pessoa começou
  const column = first.closest('.split') && (first as HTMLTableCellElement).cellIndex;
  const rows = [...box.querySelectorAll<HTMLElement>('td.code, .src-line')].filter((row) => {
    const text = row.querySelector('.code-text');
    return text && range.intersectsNode(text) && (column === null || (row as HTMLTableCellElement).cellIndex === column) && (partOf(text, range) || !text.textContent);
  });
  const lines = rows.flatMap((row) => ({ row, loc: locOf(row) })).filter((l) => l.loc);
  if (!lines.length) return;
  // de uma linha removida até uma adicionada: o trecho é o da versão nova, e o "visto" pega as duas
  const sides = [lines[0].loc!.side, lines.at(-1)!.loc!.side], side = sides[0] === sides[1] ? sides[0] : 'RIGHT';
  const own = lines.filter((l) => l.loc!.side === side), numbers = own.map((l) => l.loc!.line);
  const start = Math.min(...numbers), end = Math.max(...numbers);
  const code = (rows.length > 1 ? own.map((l) => l.row.querySelector('.code-text')!.textContent).join('\n') : partOf(rows[0].querySelector('.code-text')!, range)).slice(0, 20_000);
  if (!code.trim()) return;
  const numbersOf = (name: 'left' | 'right') => rows.flatMap((r) => Number(r.closest('tr')?.dataset[name]) || []);
  const key = box.dataset.key, picked = key ? { key, old: numbersOf('left'), new: numbersOf('right') } : undefined;
  useApp.setState({ symbol: { loc: { ...own[0].loc!, line: start, start, end, code }, x: e.clientX, y: e.clientY, code, selection: true, picked } });
}
