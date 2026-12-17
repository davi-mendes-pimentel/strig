// Cartão do símbolo clicado ou do trecho selecionado.
import { Eye, Globe, History, ListTodo, Locate, MessageCircleQuestionMark, Sparkles, StickyNote, TextSearch } from 'lucide-react';
import type { Inspection } from '../../../shared/types.ts';
import { plural } from '@/lib/format';
import { highlight, languageOf } from '@/lib/highlight';
import { goToDefinition, newTodo, openChat, push, setSeen, type SymbolCard as Card, useApp } from '@/lib/store';
import { CodeText, Rich } from './text';
import { Chip } from './ui/badge';
import { Button } from './ui/button';
import { PointPopover } from './ui/popover';

// Markdown do servidor: blocos de código viram assinatura; o resto, texto simples.
const Hover = ({ text }: { text: string }) => text.split(/(```[^]*?```)/).filter((p) => p.trim()).map((p, i) => {
  const [, lang, code] = /^```(\w*)\n([^]*?)\n?```$/.exec(p) ?? [];
  if (code == null) return <div key={i} className="hover-text muted"><Rich text={p.trim().replace(/\[([^\]\n]+)\]\([^)\s]+\)/g, '$1').replace(/\*(@\w+)\*/g, '$1')} /></div>;
  const html = highlight(code, lang);
  return html === null ? <pre key={i} className="signature">{code}</pre> : <pre key={i} className="signature" dangerouslySetInnerHTML={{ __html: html }} />;
});

const fileName = (d: Inspection['definitions'][number]) => d.label ?? d.path ?? d.external ?? '';
function about({ definitions: [at, ...rest], here }: Inspection) {
  if (!at) return 'Definição não encontrada.';
  if (here) return 'Esta é a definição.';
  return rest.length ? plural(rest.length + 1, 'definição possível', 'definições possíveis') : `Definido em ${fileName(at)}:${at.line}`;
}
function Found({ found, card }: { found: Inspection; card: Card }) {
  const [at] = found.definitions, { loc } = card;
  return <>
    {found.hover ? <Hover text={found.hover} /> : at && <pre className="signature"><CodeText text={at.text.trim()} language={languageOf(fileName(at))} /></pre>}
    <p className="muted">{about(found)}{at && found.guessed ? ' (por texto)' : ''}</p>
    {found.problem && <p className="muted">{found.problem} Usando a busca por texto.</p>}
    <div className="row mt-2">
      {at && !found.here && <Button onClick={() => goToDefinition(found, loc)}><Locate className="icon" />Ir para a definição</Button>}
      <Button onClick={() => push({ kind: 'references', loc })}><TextSearch className="icon" />Ver usos</Button>
      <Actions card={card} />
    </div>
  </>;
}
const codeOf = ({ loc, code }: Card) => ({ path: loc.path!, start: loc.start ?? loc.line, end: loc.end ?? loc.line, side: loc.side ?? 'RIGHT' as const, code });
function SeenButton({ picked }: { picked: NonNullable<Card['picked']> }) {
  const range = useApp((s) => s.range);
  return <Button disabled={!!range} title={range ? 'Só com "Todas as mudanças" à mostra' : 'Recolhe estas linhas até elas mudarem (v)'} onClick={() => setSeen(picked, true)}><Eye className="icon" />Marcar como visto</Button>;
}
const Actions = ({ card, card: { loc, code, picked } }: { card: Card }) => <>
  {picked && <SeenButton picked={picked} />}
  {!loc.external && <Button title="Fica só nesta máquina, presa a este trecho" onClick={() => newTodo(codeOf(card), true)}><StickyNote className="icon" />Anotar</Button>}
  <Button title="Usa o modelo escolhido na aba Análise" onClick={() => push({ kind: 'explanation', loc })}><Sparkles className="icon" />Explicar com o Claude</Button>
  <Button title="Você confere o que será pesquisado antes de sair algo para a web" onClick={() => push({ kind: 'topic', loc })}><Globe className="icon" />Pesquisar abordagem</Button>
  {/* Perguntar e ver o histórico valem para o código da PR; bibliotecas não têm nem um nem outro. */}
  {!loc.external && <>
    <Button onClick={() => openChat({ path: loc.path!, start: loc.start ?? loc.line, end: loc.end ?? loc.line, code })}><MessageCircleQuestionMark className="icon" />Perguntar</Button>
    <Button title="Quem escreveu estas linhas, quando e por quê" onClick={() => push({ kind: 'history', loc })}><History className="icon" />Histórico</Button>
    <Button title="Fica só nesta máquina: não vai para o repositório nem para a PR" onClick={() => newTodo(codeOf(card))}><ListTodo className="icon" />TODO</Button>
  </>}
</>;

export function SymbolCard() {
  const card = useApp((s) => s.symbol);
  if (!card) return null;
  const { loc, x, y } = card;
  return (
    <PointPopover key={`${x},${y}`} id="symbol" aria-label="Símbolo" x={x} y={y} onClose={() => useApp.setState({ symbol: null })}>
      {card.selection ? <div className="row"><Actions card={card} /></div> : <>
        <div className="comment-head"><code>{loc.word}</code>{loc.side === 'LEFT' && <Chip>Versão antiga</Chip>}</div>
        {card.found ? <Found found={card.found} card={card} /> : <p className="muted">{card.error ?? 'Consultando o código…'}</p>}
      </>}
    </PointPopover>
  );
}
