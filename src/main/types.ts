// Formatos que só o motor usa.
import type { Chore, Commit, PlaceId, PrFile, PrItem, PrStatus, RepoItem, Target, Usage, Branches, Discussion, Checks, MergeInfo, MergeOptions, Preview, ReviewInput, PrGroup, Review, Finding, Goal, Domain, Log } from '../shared/types.ts';

// O JSON que vem de fora (APIs, servidores de linguagem, respostas do modelo). Quem lê confere só o que usa.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any;

// Erro com o que o processo ou a API informou.
export type Failure = Error & { code?: string | number; stdout?: string; stderr?: string; killed?: boolean; status?: number };

export interface Clone { dir: string; remote: string; from?: string }
export interface GitAuth { host: string; user: string; token: string }
export interface Basic { user: string; token: string }
export type Auth = string | Basic | undefined;

// O que descreve uma PR, branch ou item local, antes do diff.
export interface Meta {
  title: string;
  body?: string | null;
  user?: { login?: string } | null;
  state?: string;
  merged?: boolean;
  draft?: boolean;
  base: { ref: string; sha: string };
  head: { ref: string; sha: string; repo?: string | null; from?: string };
  skipped?: { path: string; why: string }[];
  created?: string;
}
export interface PrBase extends Target {
  id: string;
  url: string | null;
  title: string;
  body: string;
  author: string;
  state: PrStatus;
  base: string;
  head: string;
  sha: string;
  additions: number;
  deletions: number;
  files: PrFile[];
}
// A PR aberta, com o que o motor precisa para trabalhar nela.
export interface OpenPr extends PrBase, Clone {
  mergeBase: string;
  commits: Commit[];
  headRepo?: string | null;
  skipped?: { path: string; why: string }[];
  baseSha: string;
  guides: Record<string, string>;
}
export type PrRef = Target & { number: number; sha: string };

// Cada provedor exporta estas funções; `auth` é a credencial dele.
export interface Host {
  fetchHome(auth: Auth): Promise<{ toReview: PrGroup; done: PrGroup; mine: PrGroup; repos: RepoItem[]; notes?: string[] }>;
  fetchRepoPrs(repo: string, auth: Auth): Promise<PrItem[]>;
  fetchBranches(repo: string, auth: Auth): Promise<Branches>;
  fetchPrMeta(ref: Target, auth: Auth): Promise<Meta>;
  fetchBranchMeta(ref: Target, auth: Auth): Promise<Meta>;
  fetchDiscussion(pr: OpenPr, auth: Auth): Promise<Discussion>;
  submitReview(pr: OpenPr, review: ReviewInput, auth: Auth): Promise<{ sent: number; body: boolean; error?: unknown } | null | Json>;
  postComment(pr: OpenPr, body: string, auth: Auth): Promise<unknown>;
  postReply(pr: OpenPr, commentId: number | string, body: string, auth: Auth): Promise<unknown>;
  setResolved(pr: OpenPr, threadId: number | string, resolved: boolean, auth: Auth): Promise<unknown>;
  fetchPreviews(pr: OpenPr, auth: Auth): Promise<Preview[]>;
  fetchChecks(pr: OpenPr, auth: Auth): Promise<Checks>;
  fetchJobLog(pr: OpenPr, job: number | string, auth: Auth): Promise<string>;
  fetchMergeInfo(pr: OpenPr, auth: Auth): Promise<MergeInfo>;
  mergePr(pr: OpenPr, options: MergeOptions, auth: Auth): Promise<{ queued?: boolean }>;
}
export type HostId = PlaceId;

// ---------- Pedidos ao Claude ----------
export interface Schema { type?: string; description?: string; [more: string]: unknown }
export interface Task { system: string; schema: Schema; prompt: string; effort: 'low' | 'medium' | 'high'; cwd?: string; tools?: string[]; dirs?: string[] } // dirs: outras pastas que as ferramentas podem ler
export type OnProgress = (chars: number, step?: { tool: string; on: string }) => void;
export interface AskOptions { signal: AbortSignal; onProgress: OnProgress }
export interface Answer { review: Json; usage: Usage; searches?: string[]; links?: Map<string, string> }

// O que entra numa atualização de análise.
export interface Update { review: Review; usage: Usage; since: string; date: string; commits: Commit[]; files: string[]; findings: Finding[]; goals: Goal[]; chores: Chore[] }
export interface Work extends OpenPr { all: PrFile[]; update?: Update; infra: string; domains: Domain[]; lessons: string[]; approximate?: boolean }
export type SourceTexts = Record<string, string | null>;
export type { Log };

// ---------- Servidores de linguagem ----------
export interface Source { name: string; ext: string[]; risky?: boolean; local?: string[][]; builtin?: 'typescript' | 'intelephense'; url?: string; integrity?: string; go?: string; command?: string[] }
export interface Program { command: string[]; env?: Record<string, string> }
export interface ServerSpec extends Program { name: string; from: 'local' | 'builtin' | 'installed'; bwrap: string | null }
export interface CodeSymbol { name: string; kind: string; line: number; column: number; start: number; end: number; indent?: number }
