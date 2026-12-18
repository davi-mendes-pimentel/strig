// Janela da prévia: sem acesso ao Strig, com cookies próprios de cada repositório para o login durar.
import { BrowserWindow, shell } from 'electron';
import { screenUrl } from './preview.ts';
import type { Measured, OpenScreen, Opened, PrepLogin, PrepOpened } from '../shared/types.ts';
import type { Json } from './types.ts';
import { tr } from '../shared/i18n.ts';

let win: BrowserWindow | undefined, shownRepo: string | undefined;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const web = (url: string) => /^https?:\/\//.test(url);

// Roda dentro da página: acha o elemento visível pelo texto ou rótulo e clica nele.
function clickText(text: string) {
  const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const want = norm(text);
  const all = [...document.querySelectorAll<HTMLInputElement>('button, a, summary, label, select, input, [role], [onclick], [tabindex]')].filter((e) => e.checkVisibility?.({ visibilityProperty: true }) && !e.disabled);
  const names = (e: HTMLInputElement) => [e.innerText, e.getAttribute('aria-label'), e.title, e.placeholder, /^(submit|button)$/.test(e.type) ? e.value : ''].map(norm);
  const exact = all.filter((e) => names(e).includes(want));
  // sem texto igual, o menor elemento que o contém
  const e = exact.at(-1) ?? all.filter((x) => names(x).some((n) => n.includes(want))).sort((a, b) => norm(a.innerText).length - norm(b.innerText).length)[0];
  if (!e) return false;
  e.scrollIntoView({ block: 'center' });
  const at = e.getBoundingClientRect();
  const init = { bubbles: true, cancelable: true, composed: true, button: 0, clientX: at.x + at.width / 2, clientY: at.y + at.height / 2 };
  for (const [Type, name] of [[PointerEvent, 'pointerdown'], [MouseEvent, 'mousedown'], [PointerEvent, 'pointerup'], [MouseEvent, 'mouseup']] as [typeof MouseEvent, string][]) e.dispatchEvent(new Type(name, { ...init, buttons: name.endsWith('down') ? 1 : 0, ...(Type === PointerEvent && { pointerType: 'mouse', isPrimary: true, pointerId: 1 }) }));
  e.focus?.();
  e.click();
  return true;
}

function createWindow(repo: string) {
  if (win && shownRepo !== repo) win.destroy();
  if (win) return win;
  shownRepo = repo;
  const mine = (win = new BrowserWindow({ width: 1280, height: 860, autoHideMenuBar: true, backgroundColor: '#ffffff', webPreferences: { partition: `persist:preview-${encodeURIComponent(repo.toLowerCase())}`, sandbox: true, contextIsolation: true, nodeIntegration: false } }));
  const { webContents: page } = mine;
  mine.on('closed', () => {
    if (win === mine) win = undefined;
  });
  mine.on('page-title-updated', (e, title) => {
    e.preventDefault();
    mine.setTitle(tr('Prévia: {title}', { title }));
  });
  page.session.setPermissionRequestHandler((_page, _name, answer) => answer(false));
  page.session.removeAllListeners('will-download').on('will-download', (e) => e.preventDefault());
  page.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  const stay = (e: { url: string; preventDefault(): void }) => {
    if (!web(e.url)) e.preventDefault();
  };
  page.on('will-navigate', stay);
  page.on('will-redirect', stay);
  return mine;
}

// O servidor de desenvolvimento anuncia o endereço antes de responder, e a primeira página pode levar a compilar.
async function answering(url: string) {
  for (let i = 0; i < 40; i++) {
    if (await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(60_000) }).then((r) => r.body?.cancel().then(() => true) ?? true, () => false)) return;
    await sleep(500);
  }
  throw new Error(tr('Nada respondeu em {origin}.', { origin: new URL(url).origin }));
}

// Roda dentro da página: o que passa da largura e o que o navegador registrou ao carregar.
async function measurePage() {
  let shift = 0, blocked = 0;
  // `buffered` entrega o que aconteceu antes de perguntarmos
  const watch = (type: string, add: (e: { value: number; duration: number }) => void) => new PerformanceObserver((l) => (l.getEntries() as unknown as { value: number; duration: number }[]).forEach(add)).observe({ type, buffered: true });
  watch('layout-shift', (e) => (shift += e.value));
  watch('longtask', (e) => (blocked += e.duration - 50)); // até 50 ms ninguém percebe
  await new Promise((r) => setTimeout(r, 1200));
  return { shift: Math.round(shift * 1000) / 1000, blocked: Math.round(blocked) };
}
function measureWidth() {
  const root = document.documentElement, view = root.clientWidth;
  const hides = (e: Element) => getComputedStyle(e).overflowX !== 'visible';
  const boxed = (e: Element) => {
    for (let p = e.parentElement; p && p !== document.body && p !== root; p = p.parentElement) if (hides(p)) return true;
    return false;
  };
  // com a rolagem desligada na página, o excesso costuma ser proposital, como um menu fora da tela
  const locked = ['hidden', 'clip'].some((v) => [root, document.body].some((e) => getComputedStyle(e).overflowX === v));
  const overflow = locked ? 0 : Math.max(0, root.scrollWidth - view);
  const past = (e: Element) => e.getBoundingClientRect().right + scrollX > view + 1;
  const wide = overflow > 1 ? [...document.body.querySelectorAll('*')].filter((e) => past(e) && getComputedStyle(e).position !== 'fixed' && e.checkVisibility() && ![...e.children].some(past) && !boxed(e)) : [];
  const name = (e: Element) => e.tagName.toLowerCase() + (e.id ? `#${e.id}` : '') + [...e.classList].slice(0, 3).map((c) => `.${c}`).join('');
  return { overflow: overflow > 1 ? overflow : 0, culprits: [...new Set(wide.map(name))].slice(0, 5), noViewport: !document.querySelector('meta[name=viewport]') };
}

let turn = 0;
type Visit = Omit<OpenScreen, 'width'> & { repo: string };
const pathOf = (u: URL) => u.origin + u.pathname.replace(/\/$/, '');

// Abre a rota na largura pedida (0 é a da janela). `current` diz se ninguém pediu outra tela nesse meio-tempo.
async function visit({ repo, base, route }: Visit, width: number, mine: number) {
  const url = screenUrl(base, route);
  await answering(url);
  const w = createWindow(repo), page = w.webContents;
  w.show();
  // antes de carregar: a página decide o layout pela largura que encontra; enableDeviceEmulation se perde na navegação
  if (!page.getURL()) await page.loadURL('about:blank'); // sem página, o comando nunca responde
  if (!page.debugger.isAttached()) page.debugger.attach();
  if (width) await page.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width, height: 0, deviceScaleFactor: 0, mobile: width < 600 });
  else await page.debugger.sendCommand('Emulation.clearDeviceMetricsOverride');
  await page.loadURL(url).catch((e) => {
    if (e.code !== 'ERR_ABORTED') throw new Error(tr('A página não abriu: {v0}.', { v0: e.code ?? e.message })); // ERR_ABORTED: a própria página navegou
  });
  return { url, page, current: () => !w.isDestroyed() && mine === turn };
}
type Visited = Awaited<ReturnType<typeof visit>>;

// Clica em ordem. Devolve o texto que não foi encontrado.
async function press({ url, page, current }: Visited, clicks: string[]): Promise<string | null> {
  const { origin } = new URL(url);
  for (const text of clicks.slice(0, 10)) {
    let found = false;
    for (let i = 0; i < 32 && !found; i++) {
      if (!current()) return null;
      // nunca clica fora do site pedido
      found = new URL(page.getURL()).origin === origin && (await page.executeJavaScript(`(${clickText})(${JSON.stringify(String(text))})`).catch(() => false));
      if (!found) await sleep(250);
    }
    if (!found) return text;
    await sleep(300); // a animação de abrir
  }
  return null;
}

// width: largura simulada em pixels, ou 0 para a da janela. Devolve { url, moved, missed }.
export async function openScreen({ clicks = [], width = 0, ...where }: OpenScreen & { repo: string }): Promise<Opened> {
  const at = await visit({ ...where, clicks }, width, ++turn);
  const missed = await press(at, clicks);
  if (!at.current()) return { url: at.url, moved: false, missed: null };
  const now = new URL(at.page.getURL());
  return { url: now.href, moved: !clicks.length || missed ? pathOf(now) !== pathOf(new URL(at.url)) : false, missed };
}

// Roda dentro da página: acha o campo pelo rótulo e digita nele de um jeito que React e afins percebem.
function fillField(label: string, value: string) {
  const norm = (s: string | null | undefined) => (s ?? '').replace(/[\s*:]+/g, ' ').trim().toLowerCase();
  const want = norm(label);
  const all = [...document.querySelectorAll<HTMLInputElement>('input, textarea')].filter((e) => e.checkVisibility() && !e.disabled && !/^(hidden|checkbox|radio|submit|button|file)$/.test(e.type));
  const names = (e: HTMLInputElement) => [...[...(e.labels ?? [])].map((l) => l.innerText), e.getAttribute('aria-label'), e.placeholder, e.name, e.id].map(norm).filter(Boolean);
  const e = all.find((x) => names(x).includes(want)) ?? all.find((x) => names(x).some((n) => n.includes(want) || want.includes(n))) ?? (/senha|password/.test(want) ? all.find((x) => x.type === 'password') : undefined);
  if (!e) return false;
  e.focus();
  Object.getOwnPropertyDescriptor(e instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(e, value);
  for (const type of ['input', 'change']) e.dispatchEvent(new Event(type, { bubbles: true }));
  return true;
}
// Entra com o login do cenário e abre a tela com os dados dele. Começa sem sessão, para não valer o login de outra pessoa.
// ponytail: login de uma página só; e-mail e senha em etapas separadas param em "não encontrei o campo"
export async function openScenario({ login, clicks, width, ...where }: OpenScreen & { repo: string; login: PrepLogin }): Promise<PrepOpened> {
  const mine = ++turn, { origin } = new URL(screenUrl(where.base, '/'));
  let code = 0;
  const onStatus = (_e: unknown, _url: string, status: number) => void (code = status);
  const seen = async (at: Visited, problem: string | null): Promise<PrepOpened> => {
    if (!at.current()) throw new Error(tr('Outra tela foi aberta no lugar desta.'));
    return { url: at.page.getURL(), problem, text: await at.page.executeJavaScript('document.body.innerText.slice(0, 3000)').catch(() => '') };
  };
  const { webContents } = createWindow(where.repo);
  webContents.on('did-navigate', onStatus);
  try {
    if (login.needed) {
      await webContents.session.clearStorageData({ origin });
      const at = await visit({ ...where, route: login.route, clicks: [] }, width, mine), start = pathOf(new URL(at.page.getURL()));
      for (const { label, value } of login.fields.slice(0, 6)) {
        let done = false;
        for (let i = 0; i < 32 && !done; i++) {
          if (!at.current()) break;
          // a senha só vai para o site pedido
          done = new URL(at.page.getURL()).origin === origin && (await at.page.executeJavaScript(`(${fillField})(${JSON.stringify(label)}, ${JSON.stringify(value)})`).catch(() => false));
          if (!done) await sleep(250);
        }
        if (!done) return await seen(at, tr('Na tela de login, não encontrei o campo "{label}".', { label }));
      }
      const missed = await press(at, [login.submit]);
      if (missed) return await seen(at, tr('Na tela de login, não encontrei o botão "{missed}".', { missed }));
      let inside = false;
      for (let i = 0; i < 40 && !inside && at.current(); i++) {
        await sleep(250);
        inside = !at.page.isLoading() && (pathOf(new URL(at.page.getURL())) !== start || !(await at.page.executeJavaScript('[...document.querySelectorAll("input[type=password]")].some((e) => e.checkVisibility())').catch(() => true)));
      }
      if (!inside) return await seen(at, tr('O login não passou.'));
      await sleep(500); // o site ainda pode estar gravando a sessão
    }
    const at = await visit({ ...where, clicks }, width, mine);
    await sleep(1000); // o desvio por falta de permissão costuma vir depois do carregamento
    const now = new URL(at.page.getURL());
    if (code >= 400) return await seen(at, tr('A página respondeu com o erro {code}.', { code }));
    if (pathOf(now) !== pathOf(new URL(at.url))) return await seen(at, tr('O site levou a {pathname} em vez da tela.', { pathname: now.pathname }));
    const missed = await press(at, clicks);
    return await seen(at, missed ? tr('A tela abriu, mas não encontrei "{missed}" para clicar.', { missed }) : null);
  } finally {
    if (!webContents.isDestroyed()) webContents.off('did-navigate', onStatus);
  }
}

const WIDTHS = [360, 768, 1280];
// Mede a mesma tela no celular, no tablet e no desktop.
export async function measureScreen(where: Visit): Promise<Measured[]> {
  const mine = ++turn, out: Measured[] = [];
  for (const width of WIDTHS) {
    const at = await visit(where, width, mine);
    const stop = () => {
      if (!at.current()) throw new Error(tr('A medição foi interrompida.'));
    };
    stop();
    // os saltos e travadas são os do carregamento; a largura, a da tela já aberta
    const loading = await at.page.executeJavaScript(`(${measurePage})()`);
    stop();
    const now = new URL(at.page.getURL()), moved = pathOf(now) === pathOf(new URL(at.url)) ? null : now.pathname;
    const missed = await press(at, where.clicks);
    stop();
    out.push({ width, ...loading, ...(await at.page.executeJavaScript(`(${measureWidth})()`)), moved, missed });
  }
  return out;
}
export const closeScreen = () => win?.destroy();
