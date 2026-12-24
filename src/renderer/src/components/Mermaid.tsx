import { Maximize2, Minus, Plus, Scan } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useSyncExternalStore } from 'react';
import { errorText } from '@/lib/format';
import { IconButton } from './ui/button';
import { tr } from '../../../shared/i18n.ts';

const query = matchMedia('(prefers-color-scheme: dark)');
const subscribe = (fn: () => void) => {
  query.addEventListener('change', fn);
  return () => query.removeEventListener('change', fn);
};
export const useDark = () => useSyncExternalStore(subscribe, () => query.matches);

let count = 0;
let queue: Promise<unknown> = Promise.resolve(); // o Mermaid tem configuração global: um desenho por vez
function render(source: string, dark: boolean) {
  const job = queue.then(async () => {
    const { default: mermaid } = await import('mermaid'); // só quem abre um diagrama paga por ele
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'neutral', flowchart: { useMaxWidth: false } });
    return (await mermaid.render(`g${++count}`, source)).svg;
  });
  queue = job.catch(() => {});
  return job;
}

// ---------- Arrastar e aproximar ----------
const PAD = 16, MIN = 0.2, MAX = 4;
const between = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));
// Fora do React: a cada movimento do mouse só muda o transform do SVG.
function panZoom(box: HTMLElement, frame: HTMLElement) {
  let svg: SVGSVGElement | null = null, w = 0, h = 0, x = 0, y = 0, k = 1, moved = false, width = 0;
  let from: { x: number; y: number; px: number; py: number } | null = null, dragged = false;
  const full = () => document.fullscreenElement === frame;
  const apply = () => svg && (svg.style.transform = `translate(${x}px, ${y}px) scale(${k})`);
  const fit = (whole = false) => {
    if (!svg || !box.clientWidth) return;
    width = box.clientWidth;
    moved = false;
    // na página, não encolhe a ponto de ficar ilegível: o que sobrar se alcança arrastando
    const wide = (width - 2 * PAD) / w, room = innerHeight * 0.7;
    k = full() ? between(Math.min(wide, (box.clientHeight - 2 * PAD) / h), MIN, 1.5) : whole ? between(Math.min(wide, (room - 2 * PAD) / h), MIN, 1) : between(wide, 0.5, 1);
    box.style.height = full() ? '' : `${Math.min(h * k + 2 * PAD, room)}px`;
    x = Math.max(PAD, (width - w * k) / 2);
    y = full() ? Math.max(PAD, (box.clientHeight - h * k) / 2) : PAD;
    apply();
  };
  const zoom = (factor: number, cx = box.clientWidth / 2, cy = box.clientHeight / 2) => {
    const next = between(k * factor, MIN, MAX);
    [x, y] = [cx - ((cx - x) * next) / k, cy - ((cy - y) * next) / k];
    k = next;
    moved = true;
    apply();
  };
  const pan = (dx: number, dy: number) => {
    [x, y, moved] = [x + dx, y + dy, true];
    apply();
  };
  const stop = new AbortController(), on = { signal: stop.signal };
  // a roda sozinha continua rolando a página
  box.addEventListener('wheel', (e) => {
    if (!e.ctrlKey && !full()) return;
    e.preventDefault();
    const at = box.getBoundingClientRect();
    zoom(Math.exp(-between(e.deltaY, -100, 100) * 0.003), e.clientX - at.x, e.clientY - at.y);
  }, { ...on, passive: false });
  box.addEventListener('pointerdown', (e) => {
    dragged = false;
    if (!e.button) from = { x: e.clientX, y: e.clientY, px: x, py: y };
  }, on);
  box.addEventListener('pointermove', (e) => {
    if (!from) return;
    const dx = e.clientX - from.x, dy = e.clientY - from.y;
    if (!dragged && Math.hypot(dx, dy) < 5) return; // um clique trêmulo ainda é clique
    if (!dragged) box.setPointerCapture(e.pointerId);
    dragged = true;
    pan(from.px + dx - x, from.py + dy - y);
  }, on);
  for (const end of ['pointerup', 'pointercancel'] as const) box.addEventListener(end, () => (from = null), on);
  box.addEventListener('keydown', (e) => {
    const act = { '+': () => zoom(1.25), '=': () => zoom(1.25), '-': () => zoom(0.8), 0: () => fit(true), ArrowLeft: () => pan(60, 0), ArrowRight: () => pan(-60, 0), ArrowUp: () => pan(0, 60), ArrowDown: () => pan(0, -60) }[e.key];
    if (!act || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    act();
  }, on);
  frame.addEventListener('fullscreenchange', () => fit(), on);
  // a aba escondida não tem largura; ao aparecer ou mudar de tamanho, enquadra de novo se a pessoa não mexeu
  const size = new ResizeObserver(() => !moved && box.clientWidth !== width && fit());
  size.observe(box);
  return {
    fit, zoom,
    wasDrag: () => dragged,
    show(next: SVGSVGElement) {
      svg = next;
      ({ width: w, height: h } = svg.viewBox.baseVal);
      fit();
    },
    destroy() {
      stop.abort();
      size.disconnect();
    },
  };
}

// ---------- Diagrama ----------
const indexOf = (target: Element) => {
  const i = /flowchart-n(\d+)-/.exec(target.closest('g.node')?.id ?? '')?.[1];
  return i === undefined ? null : Number(i);
};
// Realça um nó, as setas dele e os vizinhos; null volta tudo ao normal.
function trace(box: HTMLElement, i: number | null) {
  const near = new Set([i]);
  for (const e of box.querySelectorAll<HTMLElement>('[data-id^="L_n"]')) {
    const [, a, b] = /^L_n(\d+)_n(\d+)_/.exec(e.dataset.id!)!.map(Number);
    e.classList.toggle('near', a === i || b === i);
    if (a === i) near.add(b);
    if (b === i) near.add(a);
  }
  for (const n of box.querySelectorAll('g.node')) n.classList.toggle('near', near.has(indexOf(n)));
  box.classList.toggle('tracing', i !== null);
}

// O Mermaid mede texto, então só desenha com a aba à vista (`visible`). `children` é o detalhe do que foi escolhido, que também aparece em tela cheia.
export function Mermaid({ source, visible, onNode, selected, id, label, children }: { source: string; visible: boolean; onNode?: (index: number) => void; selected?: number; id?: string; label: string; children?: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null), ref = useRef<HTMLDivElement>(null), view = useRef<ReturnType<typeof panZoom>>(null);
  const drawn = useRef('');
  const dark = useDark();
  const select = () => ref.current?.querySelectorAll('g.node').forEach((n) => {
    n.classList.toggle('selected', indexOf(n) === selected);
    if (onNode) n.setAttribute('aria-pressed', String(indexOf(n) === selected));
  });
  useEffect(() => {
    view.current = panZoom(ref.current!, frame.current!);
    return () => view.current!.destroy();
  }, []);
  useEffect(() => {
    const key = `${dark}\n${source}`;
    if (!visible || drawn.current === key) return;
    let alive = true;
    render(source, dark).then(
      (svg) => {
        if (!alive || !ref.current) return;
        ref.current.innerHTML = svg; // SVG higienizado pelo Mermaid (securityLevel strict)
        drawn.current = key;
        if (onNode) for (const n of ref.current.querySelectorAll('g.node')) {
          n.setAttribute('tabindex', '0');
          n.setAttribute('role', 'button');
          n.setAttribute('aria-label', n.textContent!.trim());
        }
        view.current!.show(ref.current.querySelector('svg')!);
        select();
      },
      (e) => alive && ref.current && (ref.current.textContent = tr('Não foi possível desenhar o diagrama: {errorText}', { errorText: errorText(e) })));
    return () => void (alive = false);
  }, [source, visible, dark]);
  useEffect(select, [selected]);
  const choose = (target: EventTarget) => {
    const i = indexOf(target as Element);
    if (i !== null) onNode?.(i);
    return i !== null;
  };
  const point = (e: React.SyntheticEvent) => trace(ref.current!, indexOf(e.target as Element));
  const clear = () => trace(ref.current!, null);
  return (
    <div className="diagram" ref={frame}>
      <div className="diagram-tools">
        <IconButton label={tr('Afastar')} onClick={() => view.current!.zoom(0.8)}><Minus className="icon" /></IconButton>
        <IconButton label={tr('Aproximar')} title={tr('Aproximar (Ctrl e a roda do mouse)')} onClick={() => view.current!.zoom(1.25)}><Plus className="icon" /></IconButton>
        <IconButton label={tr('Enquadrar')} onClick={() => view.current!.fit(true)}><Scan className="icon" /></IconButton>
        <IconButton label={tr('Tela cheia')} run={() => (document.fullscreenElement ? document.exitFullscreen() : frame.current!.requestFullscreen())}><Maximize2 className="icon" /></IconButton>
      </div>
      <div id={id} className={`graph ${onNode ? 'choosable' : ''}`} ref={ref} role="group" aria-label={label} tabIndex={0} onPointerOver={point} onPointerLeave={clear} onFocus={point} onBlur={clear}
        onClick={(e) => !view.current!.wasDrag() && choose(e.target)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && choose(e.target) && e.preventDefault()} />
      {children}
    </div>
  );
}
