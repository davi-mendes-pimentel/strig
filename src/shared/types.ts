// Os formatos que o motor e a tela trocam entre si.

export type Level = 'low' | 'medium' | 'high';
export type Severity = Level | 'critical';
export type Side = 'LEFT' | 'RIGHT';
export type PlaceId = 'github' | 'bitbucket';

// ---------- Diff ----------
export type FileStatus = 'added' | 'removed' | 'modified' | 'renamed' | 'copied' | 'type changed';
export interface Moved { path: string; line: number; first: boolean; size: number; indentOnly: boolean }
export interface Line { type: 'ctx' | 'add' | 'del'; text: string; old?: number; new?: number; noEol?: boolean; moved?: Moved }
export interface Hunk { oldStart: number; newStart: number; section: string; lines: Line[] }
// Como sai do git.
export interface RawFile { path: string; previous?: string; status: FileStatus; binary?: boolean; additions: number; deletions: number; patch?: string }
export interface PrFile extends RawFile { hash: string; omitted: string | null; test: boolean }
export type Patched = Pick<RawFile, 'path' | 'previous' | 'status' | 'patch'>;
export interface Commit { sha: string; title: string; author: string; date: string; body?: string }

// ---------- O que está aberto ----------
// Uma PR ({ repo, number }), uma branch sem PR ({ repo, branch }) ou algo desta máquina ({ repo, branch?, local }).
export interface Target { repo: string; number?: number; branch?: string; local?: string }
export type PrStatus = 'open' | 'draft' | 'merged' | 'closed' | 'branch' | 'local';
export interface Draft { path: string; side: Side; start: number; line: number; body: string; text: string }
export interface Quote { path: string; start: number; end: number; code: string }
export interface Ref { file: string; line: number | null; why: string }
export interface Turn { question: string; about?: Quote; answer: string; refs: Ref[]; usage: Usage }
export type Question = Pick<Turn, 'question' | 'about'> & { answer?: string };
export type Choice = 'a' | 'b' | 'both' | 'custom';
export interface Decision { choice: Choice; code?: string }
export interface SavedPick { choice: Choice | 'ai'; code?: string }
export interface ConflictState { key: string; answer: Resolution | null; usage: Usage | null; picks: Record<number, SavedPick> }
// Um bloco marcado como visto: as linhas como no patch (com +, − ou espaço) e o número da primeira. Se o texto mudar, deixa de valer.
export interface SeenBlock { path: string; line: number; patch: string }
// Rascunhos e marcações da pessoa, guardados no disco por PR.
export interface PrState { drafts: Draft[]; viewed: Record<string, string>; dismissed: string[]; body: string; seen?: SeenBlock[]; tested?: Record<string, 'passed' | 'failed'>; chat?: Turn[]; conflicts?: ConflictState; related?: Record<string, string[]> } // related: branches escolhidas por pasta de projeto relacionado

export interface Pr extends Target {
  id: string;
  url?: string | null;
  title: string;
  body?: string;
  author?: string;
  status?: PrStatus;
  base: string;
  head: string;
  sha: string;
  additions: number;
  deletions: number;
  files: PrFile[];
  commits?: Commit[];
  skipped?: { path: string; why: string }[];
  dir?: string;
  guides: string[];
  saved: SavedReview | null;
  state: Partial<PrState>;
  groups?: PrGroupNote[];
  unavailable?: string; // por que só a análise salva está disponível
}
export interface NeedsClone { needsClone: string; id?: undefined }

// ---------- Análise ----------
export interface Usage { model: string; input: number; cached?: number; output: number; cost: number | null; plan?: { fiveHour: number | null; week: number | null } }
export type FindingKind = 'bug' | 'security' | 'fragile' | 'responsive' | 'fluid';
export interface Finding {
  kind?: FindingKind; // ausente nas análises antigas: é um problema comum
  label?: string;
  domain: string;
  severity: Severity;
  file: string;
  line: number | null;
  end?: number | null;
  title: string;
  detail: string;
  suggestion: string;
  key?: string;
  isNew?: boolean;
  group?: string; // id da análise em grupo de onde veio
}
// ---------- Análise em grupo ----------
// Várias PRs, de um ou mais repositórios, analisadas num contexto só. `pr` em cada apontamento é o índice em `items`.
export interface GroupItem extends Target { title: string; sha: string }
export interface GroupReview { summary: string; order: string; risk: 'low' | 'medium' | 'high'; findings: (Finding & { pr: number })[] }
export interface Group { id: string; date: string; items: GroupItem[]; review: GroupReview; usage: Usage }
// O que uma PR recebe dos grupos de que fez parte: só os apontamentos dela.
export interface PrGroupNote { id: string; date: string; count: number; summary: string; findings: Finding[]; stale: boolean }
export interface Part { file: string; start: number | null; end: number | null }
// Trecho que mudou de forma, mas faz o mesmo que antes.
export interface Chore extends Part { why: string }
export interface Share { lines: number; total: number; percent: number }
export interface Goal { id: string; title: string; problem: string; type: string; separable: boolean; parts: Part[] }
export interface Domain { name: string; description: string }
export interface ReviewDomain { id: string; name: string; responsibility: string; touched: boolean; attention: Level; changes: string; attention_reason: string; files: string[] }
export interface Edge { from: string; to: string; label: string }
export interface Flow { name: string; description: string; steps: { id: string; label: string; kind: string; change: string; file?: string; line?: number | null }[]; edges: Edge[]; formulas?: { name: string; tex: string; before: string; meaning: string; step: string }[] }
export interface Screen { name: string; route: string; clicks: string[]; look: string; files: string[] }
// `screen` é o nome de uma das telas; `width`, a largura em que conferir.
export interface LayoutReview { responsive: string; fluid: string; checks: { screen: string; width: number; look: string }[] }
export interface InfraItem { area: string; severity: Severity; title: string; detail: string; action: string; file: string; line: number | null }
export interface TestsReview { verdict: 'none' | 'weak' | 'partial' | 'good'; summary: string; approach: string; gaps: { what: string; file: string; suggestion: string }[] }
export interface ReviewUpdate { since: string; date?: string; commits: number; changes: string; resolved: Finding[] }
export interface Review {
  summary: string;
  type: string;
  risk: Severity;
  verdict: string;
  rationale: string;
  domains: ReviewDomain[];
  domain_edges: Edge[];
  findings: Finding[];
  flows: Flow[];
  // o que segue pode faltar em análises de versões anteriores
  goals?: Goal[];
  split?: { recommended: boolean; how: string };
  security?: { summary: string; surfaces: { area: string; note: string }[] };
  fragility?: { summary: string } & Partial<Share>;
  chores?: Chore[];
  choreShare?: Share;
  layout?: LayoutReview;
  screens?: Screen[];
  tests?: TestsReview;
  infra?: { summary: string; items: InfraItem[] };
  suppressed?: { title: string; file: string; lesson?: number }[];
  update?: ReviewUpdate;
}
export interface StoredReview extends Target { version?: number; sha: string; title?: string; date: string; review: Review; usage: Usage }
export interface SavedReview { sha: string; title?: string; date: string; review: Review; usage: Usage; stale: boolean }
export interface AnalysisResult { id: string; sha: string; review: Review; usage: Usage; date: string; warning?: string }
export interface SavedItem extends Target { title?: string; date: string; risk: Severity }
export interface Estimate { tokens: number; cost: number | null; fits: boolean; missing: number }
export interface ProgressStep { tool: string; on: string }

// ---------- Listas ----------
// `verdict`: a última revisão sua no servidor, e `verdictSha` o commit em que foi feita. `touched`: você já marcou arquivo ou bloco como visto, ou escreveu rascunho, aqui.
export type Verdict = 'approved' | 'changes' | 'commented';
export interface PrItem { url: string; repo: string; number: number; title: string; author: string; draft: boolean; updated: string; sha?: string; reviewed?: string | null; outdated?: boolean; verdict?: Verdict | null; verdictSha?: string; touched?: boolean; own?: boolean }
export interface PrGroup { total: number; items: PrItem[] }
export interface RepoItem { name: string; url: string; private: boolean; defaultBranch?: string; language?: string | null; pushed: string }
export interface Home { toReview: PrGroup; done: PrGroup; mine: PrGroup; repos: RepoItem[]; notes: string[] }
export interface Branches { total: number; main?: string; items: string[] }
export interface LocalItems {
  current: string | null;
  changed: number;
  unmerged: number;
  branches: { branch: string; date: string; ahead: number; unpushed: number }[];
  stashes: { sha: string; title: string; date: string }[];
}
export type LocalRepo = { repo: string; dir: string } & (({ error: string } & Partial<LocalItems>) | ({ error?: undefined } & LocalItems));

// ---------- Conversa, checks e merge ----------
export interface Comment { id: number | string; html: string; date: string; url?: string | null; author: string; state?: string }
export interface Thread { id: number | string; resolved: boolean; outdated: boolean; path: string; line: number | null; start: number | null; side: Side; comments: Comment[] }
export interface Discussion {
  html: string;
  created: string;
  isAuthor: boolean;
  decision: string | null;
  lastReview: { sha: string; date: string } | null;
  checks: string | null;
  hidden: number;
  timeline: Comment[];
  threads: Thread[];
}
export type ReviewEvent = 'COMMENT' | 'APPROVE' | 'REQUEST_CHANGES';
export type InlineComment = Pick<Draft, 'path' | 'side' | 'line' | 'body'> & { start?: number };
export interface ReviewInput { event: ReviewEvent; body: string; comments: InlineComment[] }
export interface PartialReview { sent: number; body: boolean; error: string }
export interface Check { job: string | number | null; name: string; result: 'bad' | 'pending' | 'ok'; skipped: boolean; text: string; url: string | null; notes: { path: string; line: number | null; message: string; bad?: boolean }[] }
export interface Checks { sha?: string; total: number; items: Check[] }
export interface Log { lines: string[]; focus: number; cut: number }
export interface Failure { cause: string; related: 'yes' | 'no' | 'unclear'; why: string; fix: string; refs: Ref[]; usage: Usage }
export interface MergeInfo { blocked: string | null; methods: string[]; method?: string; state: string | null; decision: string | null; notes?: string[] }
export interface MergeOptions { method: string; title?: string; message?: string }

// ---------- Mudanças e infraestrutura ----------
export interface Changes { since: string; files: PrFile[]; commits: Commit[]; approximate: boolean }
export interface CommitChanges { commit: string; files: PrFile[]; commits: Commit[]; forward: Patched[] }
export type ChangeKind = 'added' | 'removed' | 'updated';
export interface EnvChange { name: string; change: 'added' | 'removed'; places: { path: string; line: number | null }[]; documented: boolean }
export interface DepChange { name: string; file: string; kind: string; from: string | null; to: string | null; change: ChangeKind; breaking: boolean }
export interface ScriptChange { file: string; group: string; name: string; from: string | null; to: string | null; onInstall: boolean }
export type Area = 'ci' | 'database' | 'deploy' | 'build';
export interface InfraFacts { env: EnvChange[]; deps: DepChange[]; scripts: ScriptChange[]; areas: { area: Area; path: string; status: FileStatus }[]; stale: { file: string; lock: string }[]; unread: string[] }

// ---------- Conflitos ----------
export interface ConflictPart { a: string; base: string; b: string }
export interface ConflictFile {
  path: string;
  ids: number[];
  parts?: (string | ConflictPart)[];
  kept?: string; // o conteúdo do lado que não apagou o arquivo
  deletedBy: 'a' | 'b' | 'both' | null;
  generated: boolean;
  special?: boolean; // binário, link ou mudança de tipo
}
export type MergeState = 'rebase' | 'merge' | 'cherry-pick' | 'revert' | 'stash';
export interface Conflicts { kind?: 'merge' | 'work'; state?: MergeState; labels: { a: string; b: string }; total: number; key: string; files: ConflictFile[] }
export interface ResolutionItem { id: number; choice: 'a' | 'b' | 'custom'; code: string; a: string; b: string; how: string; confidence: Level; check: string }
export interface Resolution { summary: string; items: ResolutionItem[]; beyond: { file: string; line: number | null; title: string; detail: string }[] }
export type Applied =
  | { kind: 'work'; state?: MergeState; report: string; backup: string | null; files: string[] }
  | { kind: 'merge'; branch: string; sha: string; report: string; canPush: boolean; to?: string | null };

// ---------- Inspeção de código ----------
export interface Loc { path?: string; external?: string; side?: Side; line: number; column?: number; word?: string; start?: number; end?: number; code?: string }
export interface Place { path?: string; external?: string; label?: string; line: number; column?: number; changed?: boolean }
export type Spot = Place & { text: string };
export interface Inspection { hover: string | null; source: string | null; problem: string | null; guessed: boolean; here: boolean; definitions: Spot[] }
export interface References { source: string | null; total: number; items: Spot[]; othersTotal: number; others: Spot[] }
export interface Explanation { what: string; steps: string[]; importance: Level; why: string; uses: { file: string; line: number; role: string }[]; pr_effect: string; watch: string[]; usage: Usage }
export interface Topic { approach: string; here: string; topic: string; usage: Usage }
export interface Research { explanation: string; fits: string; tradeoffs: string[]; alternatives: { name: string; when: string }[]; sources: { title: string; url: string }[]; searches: string[]; usage: Usage }
export interface Use { path: string; line: number; text: string; changed?: boolean; test: boolean }
export interface ImpactSymbol { name: string; kind: string; path: string; line: number; isNew: boolean; declaration: boolean; confirmed: boolean; uses: Use[] }
export interface Impact { symbols: ImpactSymbol[]; removed: { name: string; path: string; uses: Use[] }[]; total: number }
export interface BlameCommit extends Commit { lines: number[]; inPr: boolean; url: string | null }

// ---------- Telas ----------
export interface FrontApp { cwd: string; name: string; command: string; ready: boolean; env: string[] }
export interface Preview { name: string; url: string }
export interface Apps { apps: FrontApp[]; previews: Preview[]; fork: boolean }
export interface AppState { id: string; sha: string; phase: 'copying' | 'starting' | 'running' | 'stopped'; url: string | null; log: string }
export interface OpenScreen { base: string; route: string; clicks: string[]; width: number }
export interface Opened { url: string; moved: boolean; missed: string | null }

// ---------- Correção de um apontamento ----------
// `key` identifica a proposta no motor; `canPush`: dá para enviar à branch da PR (não é código local).
// Um resultado por apontamento, na ordem pedida. Sem `patch`, nada foi corrigido.
export interface FixResult { possible: boolean; summary: string }
export interface FixProposal { key: string; results: FixResult[]; message: string; patch: string; canPush: boolean; branch: string; usage: Usage }

// ---------- Testes rodados aqui ----------
// Um projeto com testes: `all` roda todos; `pr`, só os arquivos de teste que a PR muda (null se ela não muda nenhum daqui).
export interface TestProject { cwd: string; name: string; all: string; pr: string | null; tests: number }
export interface TestRun { id: string; sha: string; cwd: string; command: string; scope: 'pr' | 'all'; phase: 'copying' | 'running' | 'done' | 'stopped'; log: string; code: number | null }

// ---------- Cenários de teste da PR ----------
export interface Scenario {
  id: string; feature: string; title: string; kind: 'main' | 'edge' | 'error' | 'permission' | 'regression'; priority: 'high' | 'medium' | 'low';
  given: string; steps: string[]; expected: string; how: 'screen' | 'api' | 'command' | 'job' | 'test' | 'other'; entry: string; covered: string; files: string[];
}
export interface Scenarios { sha: string; date: string; usage: Usage; summary: string; scenarios: Scenario[] }

// ---------- Cenário de uma tela, ou de um cenário de teste ----------
export type PrepScreen = Pick<Screen, 'name' | 'route' | 'clicks' | 'look' | 'files'> & { kind?: 'scenario' };
// `state` ausente: ainda não rodou. `undo` vazio: só consulta.
export interface PrepCommand { title: string; command: string; undo: string; writes: boolean; refused?: string; state?: 'running' | 'ok' | 'failed' | 'undone'; output?: string }
export interface PrepLogin { needed: boolean; route: string; fields: { label: string; value: string }[]; submit: string }
export interface PrepRound {
  status: 'look' | 'change' | 'ready' | 'blocked';
  message: string;
  database: string;
  rules: { rule: string; file: string; line: number | null }[];
  uses: { what: string; value: string; origin: 'existing' | 'created' | 'changed'; why: string }[];
  commands: PrepCommand[];
  login: PrepLogin;
  route: string;
  clicks: string[];
  notes: string;
  reply?: string; // o que a pessoa disse antes desta rodada
}
export interface Prep {
  key: string;
  screen: PrepScreen;
  model: string;
  phase: 'thinking' | 'waiting' | 'running' | 'ready' | 'blocked' | 'stopped' | 'undone';
  rounds: PrepRound[];
  old?: PrepCommand[]; // de uma preparação anterior, ainda por desfazer
  error?: string;
}
// `problem`: por que a tela não abriu como devia; null se abriu.
export interface PrepOpened { url: string; problem: string | null; text: string }

// O que o navegador mediu numa tela, numa largura. `shift` é a soma dos saltos de layout ao carregar; `blocked`, os ms em que a página não respondeu.
export interface Measured { width: number; overflow: number; culprits: string[]; noViewport: boolean; shift: number; blocked: number; moved: string | null; missed: string | null }

// ---------- TODOs ----------
// Anotações só desta máquina. Uma nota (`note`) comenta um trecho, sem ser tarefa. `target` é a PR (ou branch) em que nasceu; `code`, o trecho, que pode mudar de lugar depois.
export interface Todo { id: string; text: string; done: boolean; created: string; target?: Target; title?: string; code?: Quote & { side: Side }; note?: boolean }

// ---------- Configurações ----------
export type SecretName = 'github' | 'bitbucketUser' | 'bitbucket' | 'anthropic';
export interface ClaudeCode { bin: string; loggedIn: boolean; plan: string | null }
export interface Settings {
  connected: PlaceId[];
  github: boolean;
  bitbucket: boolean;
  bitbucketUser: string;
  anthropic: boolean;
  saved: SecretName[];
  claude: ClaudeCode | null;
  useApi: boolean;
  persistent: boolean;
  plain: boolean;
  models: { id: string; label: string }[];
}
export type Theme = 'system' | 'light' | 'dark';
export interface Prefs { theme: Theme; lang?: 'pt' | 'en' }
export interface ServerInfo { name: string; ext: string[]; from: 'local' | 'builtin' | 'installed' | null; installable: boolean; origin?: string; blocked: boolean }
export interface Sources { sandbox: boolean; servers: ServerInfo[]; text: string; defaults: string }
