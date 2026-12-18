import { tr } from './i18n.ts';
// Declarações reconhecidas pelo texto de uma linha, sem servidor de linguagem.
export const DECLARATION = /^(\s*)(?:(?:export|default|declare|public|private|protected|internal|static|async|abstract|final|readonly|inline|pub(?:\([^)]*\))?|extern|unsafe|override|open|data|sealed)\s+)*(function\*?|class|interface|type|enum|const|let|var|def|fn|func|struct|trait|module|namespace|object|record|#\s*define)\s+(?:\([^)]*\)\s*)?[*&]?([\p{L}_$][\p{L}\p{N}_$]*)/u;
export const WORDS: Record<string, string> = { function: tr('função'), 'function*': tr('função'), def: tr('função'), fn: tr('função'), func: tr('função'), class: tr('classe'), interface: 'interface', type: tr('tipo'), enum: 'enum', const: tr('constante'), let: tr('variável'), var: tr('variável'), struct: 'struct', trait: 'trait' };
// O servidor de TypeScript chama "type" de classe; a palavra da declaração é mais precisa.
export const declaredKind = (text: string): string | undefined => WORDS[DECLARATION.exec(text)?.[2] ?? ''];
export const declaredName = (text: string) => DECLARATION.exec(text)?.[3] ?? null;

// Método de classe, que não tem palavra própria: "async salvar(x) {", "public int total(int a) {".
const METHOD = /^\s+(?:[\w<>[\],.?]+\s+){0,5}?(?!(?:if|for|while|switch|catch|with|return|function)\b)([\p{L}_$][\p{L}\p{N}_$]*)\s*\([^;]*\)\s*(?::[^=]+|throws [^{]+)?\{\s*$/u;
export function symbolOf(text: string): { name: string; kind: string } | null {
  const name = declaredName(text);
  if (name) return { name, kind: declaredKind(text) ?? tr('símbolo') };
  const method = !/^\s*(?:return|new|else|await|throw|yield)\b/.test(text) && METHOD.exec(text)?.[1];
  return method ? { name: method, kind: tr('método') } : null;
}
