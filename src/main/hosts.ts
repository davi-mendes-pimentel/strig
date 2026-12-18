// Os provedores de código. Cada um exporta as mesmas funções, e `auth` é a credencial dele.


import * as bitbucket from './bitbucket.ts';
import * as github from './github.ts';
import { place, PLACES } from '../shared/repo.ts';
import type { PlaceId, SecretName } from '../shared/types.ts';
import type { Auth, Basic, GitAuth, Host } from './types.ts';
import { tr } from '../shared/i18n.ts';

const HOSTS: Record<PlaceId, Host> = { github, bitbucket } as unknown as Record<PlaceId, Host>; // cada um confere a própria credencial

// secret(nome) -> credencial salva, ou undefined
export function createHosts(secret: (name: SecretName) => string | undefined) {
  const auths: Record<PlaceId, () => Auth> = {
    github: () => secret('github') || undefined,
    bitbucket: () => (secret('bitbucketUser') && secret('bitbucket') ? { user: secret('bitbucketUser')!, token: secret('bitbucket')! } : undefined),
  };
  const gitUser: Record<PlaceId, (auth: NonNullable<Auth>) => Basic> = {
    github: (token) => ({ user: 'x-access-token', token: token as string }),
    bitbucket: (auth) => ({ user: 'x-bitbucket-api-token-auth', token: (auth as Basic).token }),
  };
  const connected = () => (Object.keys(HOSTS) as PlaceId[]).filter((id) => auths[id]());
  return {
    connected,
    // const [api, auth] = hostOf(repo)
    hostOf(repo: string): [Host, Auth] {
      const { id } = place(repo);
      return [HOSTS[id], auths[id]()];
    },
    // Credencial para o git buscar commits por HTTPS
    gitAuth(repo: string): GitAuth | undefined {
      const { id, host } = place(repo);
      const auth = auths[id]();
      return auth ? { host, ...gitUser[id](auth) } : undefined;
    },
    // As listas de todos os provedores. A falha de um não esconde os outros.
    async fetchHome() {
      const ids = connected();
      if (!ids.length) throw new Error(tr('Informe o token do GitHub ou do Bitbucket em Configurações.'));
      const found = await Promise.allSettled(ids.map((id) => HOSTS[id].fetchHome(auths[id]())));
      const ok = found.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
      if (!ok.length) throw (found[0] as PromiseRejectedResult).reason;
      const join = (key: 'toReview' | 'done' | 'mine') => ({ total: ok.reduce((n, h) => n + h[key].total, 0), items: ok.flatMap((h) => h[key].items).sort((a, b) => b.updated.localeCompare(a.updated)) });
      return {
        toReview: join('toReview'), done: join('done'), mine: join('mine'), repos: ok.flatMap((h) => h.repos), notes: ok.flatMap((h) => h.notes ?? []),
        failed: found.flatMap((r, i) => (r.status === 'rejected' ? [{ name: PLACES[ids[i]].name, error: r.reason }] : [])),
      };
    },
  };
}
