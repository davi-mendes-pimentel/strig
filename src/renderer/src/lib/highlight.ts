import hljs from 'highlight.js/lib/common';

export const languageOf = (path: string) => {
  const ext = path.split(/[./]/).pop()!.toLowerCase();
  return hljs.getLanguage(ext) ? ext : null;
};
// O highlight.js escapa o código: o HTML só tem os <span> das cores. null quando não há o que colorir.
export const highlight = (text: string, language: string | null | undefined) =>
  language && hljs.getLanguage(language) ? hljs.highlight(text, { language, ignoreIllegals: true }).value : null;
