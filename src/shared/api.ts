// O contrato entre a tela e o motor. A tela só fala com ele por aqui: trocar este transporte (por HTTP, por exemplo) não muda o resto.
import type {
  AnalysisResult, Group, Applied, Apps, AppState, BlameCommit, Branches, Changes, Checks, CommitChanges, Conflicts, Decision, Discussion, Domain, Estimate, Explanation, Failure, Home, Impact, InfraFacts, Inspection, Loc, LocalRepo, Log, Measured, MergeInfo, MergeOptions, NeedsClone,
  Opened, OpenScreen, PartialReview, Pr, Prep, PrepOpened, PrepScreen, Scenarios, FixProposal, Finding, TestProject, TestRun, Prefs, PrItem, PrState, Question, References, Ref, Research, Resolution, ReviewInput, SavedItem, SecretName, Settings, Sources, Target, Todo, Topic, Usage,
} from './types.ts';

export interface Calls {
  getSettings(): Settings;
  setSettings(values: Partial<Record<SecretName, string>> & { plain?: boolean }): Settings;
  home(): Home;
  repoPrs(repo: string): PrItem[];
  branches(repo: string): Branches;
  savedReviews(): SavedItem[];
  removeReview(item: Target): void;
  getDomains(repo: string): Domain[];
  setDomains(repo: string, list: Domain[]): Domain[];
  getLessons(repo: string): string[];
  setLessons(repo: string, list: string[]): string[];
  addLesson(repo: string, lesson: string): string[];
  pickClone(repo: string): boolean;
  related(): { repo: string; dirs: string[] }[];
  addRelated(repo: string): boolean;
  removeRelated(repo: string, dir: string): void;
  relatedBranches(repo: string, dir: string): string[];
  groupAnalyze(items: Target[], model: string, explore: boolean): Group;
  groups(): Group[];
  removeGroup(id: string): void;
  load(target: string | Target): Pr | NeedsClone;
  discussion(id: string): Discussion;
  submitReview(id: string, review: ReviewInput): PartialReview | null;
  comment(id: string, body: string): void;
  reply(id: string, commentId: number | string, body: string): void;
  resolve(id: string, threadId: number | string, resolved: boolean): void;
  saveState(item: Target, state: PrState): void;
  file(id: string, path: string, commit?: string): string | null;
  changes(id: string, since: string): Changes;
  head(id: string): string;
  commit(id: string, sha: string): CommitChanges;
  infra(id: string): InfraFacts;
  apps(id: string): Apps;
  startApp(id: string, cwd: string, options: { command: string; env: boolean }): AppState;
  stopApp(): void;
  appState(): AppState | null;
  openScreen(id: string, options: OpenScreen): Opened;
  preps(id: string): Prep[];
  prepStart(id: string, screen: PrepScreen, model: string): void;
  prepRun(id: string, key: string, round: number): void;
  prepReply(id: string, key: string, text: string): void;
  prepUndo(id: string, key: string): void;
  prepCancel(): void;
  fixFindings(id: string, findings: Finding[], model: string, explore: boolean): FixProposal;
  cancelFix(): void;
  pushFix(id: string, key: string, message: string): { sha: string };
  testProjects(id: string): TestProject[];
  runTests(id: string, cwd: string, scope: 'pr' | 'all', command: string, env: boolean): TestRun;
  stopTests(): void;
  testRun(): TestRun | null;
  scenarios(id: string): Scenarios | null;
  findScenarios(id: string, model: string, explore: boolean): Scenarios;
  cancelScenarios(): void;
  prepOpen(id: string, key: string, options: { base: string; width: number }): PrepOpened;
  measure(id: string, options: Omit<OpenScreen, 'width'>): Measured[];
  getTodos(): Todo[];
  setTodos(list: Todo[]): Todo[];
  checks(id: string): Checks;
  checkLog(id: string, job: string | number): Log;
  explainCheck(id: string, job: string | number, name: string, model: string): Failure;
  mergeInfo(id: string): MergeInfo;
  merge(id: string, options: MergeOptions): { queued: boolean };
  localList(): LocalRepo[];
  addLocal(): string | null;
  conflicts(id: string): Conflicts;
  resolveConflicts(id: string, model: string, explore: boolean): Resolution & { usage: Usage };
  applyConflicts(id: string, picks: Record<number, Decision>, answer: Resolution | null, edited: number[]): Applied;
  pushConflicts(id: string): void;
  chat(id: string, turns: Question[], model: string, explore: boolean): { answer: string; refs: Ref[]; usage: Usage };
  chatComment(id: string, turns: Question[], model: string): { body: string; file: string; start: number | null; line: number | null; usage: Usage };
  history(id: string, loc: Loc): BlameCommit[];
  exportKnowledge(markdown: boolean): { path: string; repos: number; reviews: number } | null;
  importKnowledge(): { repos: number; reviews: number } | null;
  inspect(id: string, loc: Loc): Inspection;
  references(id: string, loc: Loc): References;
  readCode(id: string, loc: Pick<Loc, 'path' | 'external'>): string | null;
  explain(id: string, loc: Loc, model: string): Explanation;
  cancelExplain(): void;
  impact(id: string): Impact;
  topic(id: string, loc: Loc, model: string): Topic;
  leaks(id: string, loc: Loc, topic: string): string[];
  research(id: string, topic: string, model: string): Research;
  getSources(): Sources;
  saveSources(text: string): Sources;
  importSources(): { names: string[]; text: string } | null;
  installServer(name: string): Sources;
  uninstallServer(name: string): Sources;
  getPrefs(): Prefs;
  setPrefs(values: Partial<Prefs>): Prefs;
  estimate(model: string, full: boolean, onlyNew: boolean): Estimate;
  analyze(model: string, full: boolean, onlyNew: boolean, explore: boolean): AnalysisResult;
  cancel(): void;
}
export type CallName = keyof Calls;

// Avisos que o motor manda sem ser perguntado.
export interface Events {
  progress: [chars: number, step?: { tool: string; on: string }];
  panelProgress: [step: { tool: string; on: string }];
  appChanged: [state: AppState];
  prepChanged: [id: string, prep: Prep];
  compacted: [repo: string, before: number, after: number];
  scenarioProgress: [step: { tool: string; on: string }];
  testsChanged: [run: TestRun];
  fixProgress: [step: { tool: string; on: string }];
}

export type Api = { [K in CallName]: (...args: Parameters<Calls[K]>) => Promise<ReturnType<Calls[K]>> } & {
  // devolve a função que cancela a inscrição
  on<E extends keyof Events>(event: E, fn: (...args: Events[E]) => void): () => void;
};

// Os nomes em tempo de execução. O tipo obriga a lista a estar completa.
const NAMES: Record<CallName, true> = {
  getSettings: true, setSettings: true, home: true, repoPrs: true, branches: true, savedReviews: true, removeReview: true, getDomains: true, setDomains: true, getLessons: true, setLessons: true, addLesson: true, pickClone: true, related: true, addRelated: true, removeRelated: true, relatedBranches: true, groupAnalyze: true, groups: true, removeGroup: true, load: true,
  discussion: true, submitReview: true, comment: true, reply: true, resolve: true, saveState: true, file: true, changes: true, head: true, commit: true, infra: true, apps: true, startApp: true, stopApp: true, appState: true, openScreen: true, measure: true, preps: true, prepStart: true, prepRun: true, prepReply: true, prepUndo: true, prepCancel: true, prepOpen: true, fixFindings: true, cancelFix: true, pushFix: true, testProjects: true, runTests: true, stopTests: true, testRun: true, scenarios: true, findScenarios: true, cancelScenarios: true, getTodos: true, setTodos: true,
  checks: true, checkLog: true, explainCheck: true, mergeInfo: true, merge: true, localList: true, addLocal: true, conflicts: true, resolveConflicts: true, applyConflicts: true, pushConflicts: true, chat: true, chatComment: true, history: true,
  exportKnowledge: true, importKnowledge: true, inspect: true, references: true, readCode: true, explain: true, cancelExplain: true, impact: true, topic: true, leaks: true, research: true,
  getSources: true, saveSources: true, importSources: true, installServer: true, uninstallServer: true, getPrefs: true, setPrefs: true, estimate: true, analyze: true, cancel: true,
};
export const CALLS = Object.keys(NAMES) as CallName[];
export const EVENTS: (keyof Events)[] = ['progress', 'panelProgress', 'appChanged', 'prepChanged', 'compacted', 'scenarioProgress', 'testsChanged', 'fixProgress'];
