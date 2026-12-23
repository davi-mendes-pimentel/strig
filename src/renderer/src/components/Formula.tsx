// Fórmulas em LaTeX que o Claude tira do código.
import { useEffect, useState } from 'react';
import { cleanTex } from '../../../shared/graph.ts';

// Só quem abre uma fórmula paga pelo KaTeX. Sem `trust`, ele não aceita links, imagens nem HTML do modelo.
const load = () => Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([m]) => m.default);

// Uma fórmula que o KaTeX não entende aparece como foi escrita.
export function Formula({ tex }: { tex: string }) {
  const [html, setHtml] = useState<string>();
  const source = cleanTex(tex);
  useEffect(() => {
    let alive = true;
    load().then((katex) => katex.renderToString(source, { displayMode: true, strict: 'ignore' })).then((x) => alive && setHtml(x), () => alive && setHtml(undefined));
    return () => void (alive = false);
  }, [source]);
  return html ? <div className="formula" tabIndex={0} dangerouslySetInnerHTML={{ __html: html }} /> : <pre className="formula">{source}</pre>;
}
