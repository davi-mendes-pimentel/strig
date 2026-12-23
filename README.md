<h1 align="center"><img src="docs/logo.png" alt="Strig" width="280"></h1>

App desktop (Electron, Linux) para fazer code review de pull requests do GitHub e do Bitbucket Cloud. Mostra o diff, comenta, sugere código e envia a revisão; com o Claude, também aponta problemas, classifica o risco e desenha os domínios e fluxos alterados. Não há servidor nem banco de dados; o app fala direto com as APIs do GitHub, do Bitbucket e da Anthropic.

```sh
npm install
npm run dev          # abre com recarga automática da tela
npm start            # compila e abre
npm test
npm run dist         # AppImage em dist/
npm run install-app  # gera o AppImage e instala no menu de aplicativos
```

Se abrir o AppImage pelo gerenciador de arquivos ou por um link não fizer nada, o sistema não tem programa associado a `application/vnd.appimage`. Use `npm run install-app` ou rode o arquivo pelo terminal.

## Estrutura

TypeScript, com React 19, Tailwind e componentes shadcn/ui, compilado pelo electron-vite.

- `src/main`: o motor (git, GitHub, Bitbucket, Claude, servidores de linguagem). É o único que acessa disco, rede e credenciais.
- `src/shared`: tipos e lógica pura usados pelos dois lados, como o leitor de diffs.
- `src/preload`: a ponte entre o motor e a tela.
- `src/renderer/src`: a tela. `lib/api.ts` é o único módulo que fala com o motor; `lib/store.ts` guarda o estado da revisão (Zustand) e `lib/queries.ts`, as consultas (TanStack Query).
  - `lib/diff.ts` monta o diff, sem React; `components/diff` só desenha.
- Idiomas: todo texto visível passa por `tr('texto em português')` (`src/shared/i18n.ts`), e a tradução em inglês fica em `src/shared/en.ts`, com o texto em português como chave. `{nome}` no texto é um marcador preenchido por `tr(texto, { nome })`. Os prompts longos ao Claude têm as duas versões lado a lado, escolhidas por `lang()`. Um teste falha se algum texto novo ficar sem tradução.

## Uso

- **Idioma**: em Configurações, português ou inglês. Vale para a interface e para o que o Claude escreve a partir daí (análises, respostas, comentários, mensagens de commit); análises já salvas continuam no idioma em que foram feitas. Trocar reinicia o app.
- **Menu lateral**: PRs que aguardam sua revisão, PRs que você já revisou, PRs suas, análises salvas e repositórios, cada um com suas PRs e branches. O campo de busca também aceita a URL de uma PR.
- **Onde você está em cada PR**: as listas mostram se você aprovou, pediu mudanças, está revisando (comentou ou já marcou algo como visto) ou ainda não abriu a PR. Se chegaram commits depois da sua aprovação ou do seu pedido de mudanças, a lista avisa. No Bitbucket, o app não sabe em que commit você decidiu. A lista de PRs de um repositório do GitHub traz as 100 atualizadas mais recentemente.
- **Código**: diff unificado, lado a lado ou inteligente (lado a lado só quando o arquivo tem linhas removidas e adicionadas; unificado quando só entrou ou só saiu código), com árvore de arquivos, marcação das palavras alteradas e linhas ocultas que se abrem com um clique. "Visto" vale até o arquivo mudar de novo. Também dá para selecionar um bloco e marcar só ele (ou teclar `v`): as linhas se recolhem, e voltam sozinhas se um commit novo mudar alguma delas. Quando todas as linhas alteradas foram vistas, o arquivo é marcado. Depois de uma análise, os arquivos podem ser ordenados por domínio, do mais crítico ao menos. "Um por vez" mostra só um arquivo, com anterior e próximo no topo e no fim; a árvore e `j`/`k` trocam de arquivo. Marcar "Visto" (ou teclar `v`) leva ao próximo arquivo não visto, voltando aos que ficaram para trás.
- **Buscar na PR**: a caixa ao lado do diff (`Ctrl+F`, de qualquer aba) filtra os arquivos e encontra símbolos e texto nas linhas do diff, incluindo as removidas e as de teste. `Enter` vai à próxima ocorrência e `Shift+Enter`, à anterior. Para procurar um símbolo no repositório inteiro, clique nele e escolha "Ver usos".
- **Testes**: os arquivos de teste ficam em aba própria. O resumo no topo traz a avaliação do Claude (se a estratégia está certa e o que falta testar) e, sem IA, os casos novos e removidos, os testes pulados ou isolados com `.only` e os símbolos alterados que nenhum teste cita.
- **Rodar testes**: na aba Testes, roda os testes da PR ou todos, com a ferramenta que o app reconhece no projeto (Vitest, Jest, Mocha, `node --test`, pytest, Go, Cargo, PHPUnit, Pest, RSpec, Maven ou Gradle). O comando aparece antes e pode ser editado. Os testes rodam numa cópia do commit em `~/.cache/strig`, apagada no fim, e o seu clone não muda. Se faltam dependências, o comando instala antes. **É o código da PR rodando com as suas permissões**: numa PR de outra pessoa, o app pede confirmação. Os `.env` do clone só são copiados se você marcar a opção.
- **Impacto**: funções, classes e tipos que a PR altera, quem os usa fora dela e nomes removidos que ainda são citados. É calculado na sua máquina, sem IA.
- **Segurança**: as brechas que o Claude encontrou, com o trecho de código, quem explora, o que consegue e como corrigir, mais as superfícies sensíveis que a PR toca. É leitura de código, não teste de invasão, e não consulta bases de vulnerabilidades das bibliotecas.
- **Código preciosista**: trechos mais específicos ou complexos do que o caso pede, quando uma forma mais geral ou simples daria o mesmo resultado (um `rtrim` onde `trim` serve, por exemplo). No diff, têm uma barra amarela (vermelha para brechas) e o arquivo ganha um ícone na árvore. A porcentagem na análise é calculada pelo app: linhas de código adicionadas que estão nesses trechos, sem contar testes, documentação e dados. Até 4% aparece como baixa, de 5% a 14% como média e daí em diante como alta.
- **Chore**: trechos que mudaram de forma, mas fazem o mesmo que antes, como renomear, mover ou trocar por algo equivalente. No diff, têm uma barra cinza e o motivo; o arquivo leva "Chore" se todas as mudanças são assim, ou "Chore em parte". É o julgamento do Claude, não uma prova. Quando chegam commits novos, as linhas que eles tocam perdem a marca até serem reavaliadas.
- **Responsividade**: o que quebra em alguma largura de tela e o que trava, pisca ou pula, com o código e a tela a conferir. Só aparece se a PR mexe em interface. "Medir" não usa o Claude: abre a tela em 360, 768 e 1280 px, com o frontend que estiver na aba Telas, e mostra o que passa da largura e quanto a página pulou e travou ao carregar.
- **Diagramas**: arraste para mover, use Ctrl com a roda do mouse para aproximar ou abra em tela cheia. Passar o mouse realça o que está ligado. Escolher um passo de um fluxo mostra o código dele; um domínio filtra os problemas; um arquivo, na aba Impacto, abre o código. Quando o fluxo faz contas, o Claude escreve as fórmulas que o código executa, com a versão anterior se a PR as mudou; os passos com fórmula levam um ƒ.
- **TODOs**: tecle `n` ou selecione um trecho e escolha "TODO". Pode ser avulso, da PR ou de um trecho; nesse caso aparece no diff, só para você, e acompanha o código se ele mudar de linha. Ficam no menu e só nesta máquina: não vão para o repositório, a PR, o Claude nem o backup.
- **Telas**: abre o resultado visual da PR, quando ela mexe em interface. Ver [Telas](#telas).
- **Cenários** (`e`): o Claude levanta, por funcionalidade, o que exercitar para dar a PR por testada, e não só telas: APIs, regras de negócio, jobs, permissões e regressões. Cada cenário traz pré-condições, passos, resultado esperado, por onde exercitar e qual teste automático já o cobre. Você marca "Passou" ou "Falhou", e as marcas continuam nos cenários que se mantêm quando você os levanta de novo. Em cada um, "Preparar o ambiente" monta os dados na base local, como nas telas.
- **Infra**: o que a PR exige ou arrisca fora do código. O Claude aponta o que fazer antes do deploy, mudanças de build, CI e banco, e riscos de custo. Sem IA, o app lista variáveis de ambiente novas e abandonadas, bibliotecas adicionadas, removidas ou com salto de versão, comandos alterados e lockfile esquecido.
- **Por problema**: quando a PR resolve mais de um problema, a análise os lista e o diff pode ser agrupado por eles ("Por problema", na barra do diff). Um arquivo que atende a dois aparece nos dois, cada um com os seus blocos. O que o Claude não ligou a nenhum fica em "Sem problema identificado", e nada some.
- **Commit a commit**: no seletor de mudanças, escolha um commit da PR. Dá para comentar nas linhas que ainda existem na versão atual.
- **Diff mais limpo**: "Ocultar espaços" esconde linhas em que só o espaço mudou (em Python, YAML e afins, só o do fim da linha). Trechos de 3 linhas ou mais que só mudaram de lugar ficam em cinza, com a origem e o destino.
- **Notas**: selecione um trecho e escolha "Anotar", como num PDF: o trecho fica grifado, a nota aparece logo abaixo e todas ficam listadas no menu. Como os TODOs, acompanham o código e ficam só nesta máquina.
- **Perguntar**: conversa com o Claude sobre a PR ou um trecho selecionado. Fica salva na sua máquina com a PR. "Gerar comentário" transforma o que a conversa concluiu num comentário seu para o autor: abre como rascunho nas linhas de que ele trata, para você editar antes de enviar com a revisão. Se não é sobre linhas do diff, entra no resumo da revisão (em código local, nas anotações). Gerar de novo sem continuar a conversa traz o mesmo texto, sem gastar o plano.
- **Checks**: clique no estado dos checks para ver cada um, o log dos que rodam no GitHub Actions ou no Bitbucket Pipelines e uma explicação da falha.
- **Histórico**: no cartão do símbolo ou da seleção, mostra quem escreveu as linhas, quando e em que PR.
- **Mesclar**: mostra o que ainda está pendente e mescla pelo método que o repositório permite. Se chegaram commits depois da versão que você abriu, o merge é recusado. A branch não é apagada.
- **Comentários**: passe o mouse sobre uma linha e clique no balão, ou arraste para escolher várias. "Sugerir código" insere um bloco que o autor aplica pelo site do provedor. Os comentários ficam como rascunho na sua máquina até você enviar a revisão.
- **Problemas do Claude**: aparecem na linha do diff. Cada um pode virar comentário seu ou ser dispensado; nada é publicado sozinho. Se você disser por que dispensou, o Claude leva o motivo em conta nas próximas análises do repositório, e a análise mostra o que ele omitiu por isso.
- **Análise em grupo**: no Início, marque as PRs (até 8, de um ou mais repositórios) e clique em "Analisar em grupo". O Claude analisa o conjunto num contexto só: como as PRs se encaixam, a ordem de merge e deploy, o risco e os problemas que só aparecem olhando junto (contratos que mudaram de um lado só, migrações fora de ordem, fluxos que cruzam repositórios). O resultado fica numa página própria, em "Análises salvas", e os apontamentos aparecem no diff e na aba Análise de cada PR, marcados "Em grupo", com Conversar e Corrigir. Se a PR mudar depois, eles saem do diff até o grupo ser analisado de novo. Cada repositório precisa de um clone.
- **Conversar**: cada problema também abre a conversa com o Claude já começada por ele ("Sobre o apontamento …"). Você completa a pergunta; nada é enviado até clicar em Perguntar.
- **Corrigir com o Claude**: cada problema tem esse botão. O Claude lê o repositório, propõe as trocas e o app mostra o diff, sem tocar no seu clone. Numa PR, "Enviar para a PR" pede confirmação e cria um commit na branch dela com a mensagem que você editou, sem forçar: se alguém enviou commits antes, o servidor recusa. O commit usa a identidade git do seu clone e não é assinado. Uma PR de fork só aceita se o autor permitir edições. Em código local, "Copiar patch" leva o diff para `git apply`.
- **Resolver tudo com o Claude**: na aba Análise, corrige de uma vez todos os problemas não dispensados, de todas as abas e das análises em grupo, num commit só. O app mostra o que foi resolvido e o que ficou de fora, com o motivo: um problema cuja correção não se aplica não derruba os outros. Você confere o diff e envia, ou marca "Enviar para a PR assim que terminar" enquanto o Claude trabalha.
- **Commits novos**: o menu marca as PRs que mudaram depois da sua análise, e a PR aberta avisa quando chegam commits. Na aba Código ou Testes, escolha ver só o que mudou desde a sua última revisão ou análise; o que veio da branch de destino por merge ou rebase não aparece. Na aba Análise, "Analisar só o que mudou" envia apenas essas mudanças e a análise anterior, e mostra os problemas novos e os resolvidos.
- **Inspeção de código**: clique num símbolo para ver assinatura, definição e usos; Ctrl+clique vai direto à definição. Funciona também dentro do painel que se abre. "Explicar com o Claude" diz o que o símbolo, ou o trecho selecionado, faz, onde é importante e o que a PR muda nele.
- **Pesquisar abordagem**: no mesmo cartão, o Claude identifica a técnica usada e propõe um texto de busca. Você edita e aprova o texto; só então ele pesquisa na web e explica quando a técnica vale a pena, os custos e as alternativas, com as fontes.
- **Conversa**: descrição, comentários e revisões da PR. Dá para responder e resolver conversas; essas ações são publicadas na hora.
- **Nesta máquina**: alterações não commitadas, branches locais e stashes dos seus clones abrem como se fossem PRs, com diff, análise, impacto e perguntas. Não precisa de token nem de rede, exceto para o Claude. Os comentários viram anotações, que "Copiar anotações" reúne em texto. Ver [Código local](#código-local).
- **Conflitos**: se a PR conflita com o destino, aparece a aba Conflitos. O Claude propõe a resolução de cada trecho, com o que cada lado quis, como ficou, a confiança e o que conferir. Você aceita, troca ou edita cada uma. Ver [Conflitos](#conflitos).
- **Branches sem PR**: dá para ler o diff e analisar, mas não comentar.

Tecle `?` para ver os atalhos.

## Provedores

GitHub e Bitbucket Cloud podem ser usados juntos: as listas se misturam, e cada item diz de onde vem. Se um falhar, o outro continua. O Bitbucket Data Center (instalado na empresa) tem outra API e não é atendido.

No Bitbucket, algumas coisas funcionam de outro jeito:

- "Aguardando sua revisão" olha os 30 repositórios com atividade mais recente, porque não há uma busca em todos. As PRs dos demais aparecem ao abrir o repositório no menu.
- A revisão vai em vários pedidos, e não de uma vez. Se um falhar no meio, o app diz o que já foi publicado e guarda só o resto.
- Antes de enviar a revisão ou mesclar, o app confere se chegaram commits. Entre essa conferência e o merge resta um instante em que um commit novo pode entrar.
- "Desde sua última revisão" é deduzido pela data do seu último voto ou comentário.

Para acrescentar um provedor, escreva um módulo com as mesmas funções de `src/main/bitbucket.ts` e registre-o em `src/main/hosts.ts` e `src/shared/repo.ts`.

## Clone local

Para abrir uma PR, é preciso ter um clone do repositório. Na primeira vez, o app pede a pasta; clones vizinhos com o nome do repositório são encontrados sozinhos. O diff e o código vêm do `git`; a API do provedor só fornece as listas e os dados da PR.

O app baixa para o clone os commits da PR que faltarem, com as suas credenciais de git ou, em clones HTTPS, com o token. Branches e arquivos de trabalho não são alterados.

### Projetos relacionados

Em Configurações, cada repositório pode ter projetos relacionados: outras pastas git desta máquina, como o frontend que consome uma API ou uma biblioteca interna. Com "Consultar o repositório" marcado, o Claude também lê esses projetos ao analisar, conversar, corrigir, resolver conflitos e montar cenários, para achar quem usa o que a PR muda. Ele lê uma cópia da versão atual de cada projeto, feita em `~/.cache/strig` e apagada ao fechar o app. Em cada PR, o botão de projetos no cabeçalho permite escolher até 5 branches (locais ou remotas) de cada projeto para o Claude ler no lugar da versão atual, por exemplo a branch do frontend que acompanha a PR do backend. A escolha fica salva com a PR: outra PR do mesmo repositório começa sem nenhuma. Uma branch que deixar de existir fica de fora; se todas sumirem, volta a valer a versão atual. Alterações não commitadas, arquivos fora do git e arquivos que costumam guardar segredos (`.env`, chaves) ficam de fora. O Claude Code só tem permissão para ler essas cópias e a da PR. Cada repositório aceita até 10 projetos.

## Telas

O Claude indica as telas e os modais que a PR altera, com a rota, os botões a clicar e o que conferir. Sem análise, o app deduz as rotas de roteadores por pasta (Next, Nuxt, SvelteKit, Astro). "Abrir" carrega a tela numa janela separada e clica nos botões até o modal aparecer; dá para simular tablet e celular. O endereço pode ser:

- **Um ambiente publicado** para o commit (Vercel, Netlify e afins), se o GitHub o registrar em "Deployments". Um token fine-grained precisa de "Deployments" (leitura).
- **O código da PR rodando na sua máquina**, com o script de desenvolvimento do `package.json`. O comando aparece antes e pode ser editado.
- **Qualquer outro**, como um servidor que você já abriu ou o de homologação.

"Rodar" é a única função do Strig que executa código da PR, e esse código roda **com as permissões do seu usuário**: lê seus arquivos e usa a rede. Só rode PRs de quem você confia. O app pede confirmação nas PRs, tira do ambiente as credenciais que ele mesmo usa e trabalha numa cópia em `~/.cache/strig/`, apagada ao parar, trocar de PR ou fechar o app. O `node_modules` e, se você deixar marcado, os `.env` do clone são copiados; o clone não muda. Com lockfile diferente do seu, o comando instala as bibliotecas antes. Backend e banco não são iniciados.

### Preparar o ambiente

Em cada tela, "Preparar o ambiente" monta na sua base local o que ela precisa para abrir: usuário, permissão e dados no estado certo. O Claude lê as regras no código da PR e trabalha em rodadas, e **nenhum comando roda antes de você vê-lo e aprovar**:

1. Propõe consultas para achar na base um usuário e registros que já atendam às regras.
2. Se faltar algo, propõe criar, com o comando que desfaz cada mudança. Não troca senha nem papel de quem já existe.
3. Mostra o usuário e os dados usados. "Abrir com este cenário" entra com o login e abre a tela. Se ela der erro, dá para mandar o erro ao Claude e ajustar. "Desfazer" devolve a base ao que era.

- O banco e a aplicação precisam estar no ar. Os comandos rodam na pasta do seu clone, com as permissões do seu usuário e os `.env` dele.
- O app recusa a preparação se uma variável de banco nos `.env` de desenvolvimento apontar para fora desta máquina. Também não roda comandos que reconhece como destrutivos (apagar em massa, recriar o banco, mexer no git ou em volumes) ou que acessam outros servidores. Isso é uma rede a mais, não uma garantia: leia os comandos.
- **A saída dos comandos vai para o Claude.** Senhas, hashes e chaves reconhecidos são ocultados antes, mas nomes e e-mails da base podem ir. Se ela é uma cópia de produção, pense nisso.
- O cenário, com a senha do usuário de teste, fica só nesta máquina, em `~/.config/strig/preps.json`. Precisa do Claude Code; com chave da API, não funciona.

A janela não tem acesso ao Strig e guarda os cookies por repositório, para o login durar.

## Código local

O menu "Nesta máquina" lista os clones que o app já conhece; "Adicionar repositório" inclui outros. O repositório precisa ter um remote do GitHub ou do Bitbucket.

- **Alterações não commitadas** compara a sua pasta com o último commit, incluindo o que está no índice e os arquivos novos. Ficam de fora os ignorados pelo git, os novos com mais de 2 MB e os novos com nome típico de segredo (`.env`, `*.pem`, `id_rsa` e afins); o app avisa quais foram. Um segredo num arquivo já versionado, ou com outro nome, entra no diff e vai ao Claude se você pedir a análise.
- **Branches** mostra as que têm commits fora da branch principal, comparadas com ela como o seu clone a conhece. Rode `git fetch` para atualizar essa referência.
- **Stashes** compara cada um com o commit em que foi criado.

O app só lê: arquivos, índice, branches e stashes não mudam. A exceção são os comandos que você aprovar em "Preparar o ambiente".

## Conflitos

O merge é calculado pelo git (2.43 ou mais novo) fora da sua pasta. Depois de decidir todos os trechos:

- **PR ou branch**: o app cria um commit de merge numa branch local nova, `strig/pr-12-conflitos`, com o relatório na mensagem. Sua pasta não muda. Rode os testes nela e, se quiser, use "Enviar para …", que pede confirmação e nunca força: se alguém enviou commits antes, o servidor recusa. O commit não é assinado.
- **Merge, rebase, cherry-pick ou stash parado na sua pasta**: abra "Alterações não commitadas". Os arquivos são reescritos e o que havia antes fica em `~/.config/strig/backup/`. O `git add` e a conclusão ficam com você.

Lockfiles e binários não vão ao Claude: escolha um lado e gere o arquivo de novo.

## Servidores de linguagem

TypeScript e JavaScript funcionam sem instalar nada. Para outras linguagens, o app usa primeiro o que encontrar na máquina. Em Configurações, dá para instalar os servidores de Python, Go (requer o Go), Rust e Lua; C/C++, PHP e Java dependem de um programa já instalado. Sem servidor, e em código removido pela PR, vale uma busca por texto no git, que pode confundir símbolos de mesmo nome.

A lista de fontes é fixa e editável em "Editar ou importar fontes". Cada fonte é um objeto JSON:

```json
{
  "name": "Lua",
  "ext": ["lua"],
  "local": [["lua-language-server"]],
  "url": "https://exemplo.com/servidor.tar.gz",
  "integrity": "sha256-…",
  "command": ["{dir}/bin/lua-language-server"]
}
```

- `local`: comandos a procurar na máquina, em ordem.
- `url` e `integrity`: download por HTTPS (`.tgz`, `.tar.*`, `.zip`, `.gz` ou binário). A integridade em base64 é obrigatória, e um arquivo diferente não é instalado. Em vez de `url`, `go` aceita um módulo com versão fixa.
- `command`: como iniciar o que foi baixado. `{dir}` é a pasta da instalação e `{node}`, o Node do app.
- `risky`: só roda com o `bubblewrap`.

Um arquivo importado é essa mesma lista. Ele abre no editor para você conferir e só vale depois de salvar; fontes com o mesmo nome são substituídas. Importe apenas de quem você confia: as fontes dizem que programas baixar e executar. As instalações ficam em `~/.config/strig/servers/`.

O servidor lê uma cópia da versão da PR em `~/.cache/strig/`, apagada ao fechar a PR ou o app. O `node_modules` do clone é aproveitado para resolver as bibliotecas; sem ele, símbolos externos caem na busca por texto. Com o `bubblewrap` instalado, os servidores rodam sem rede e sem poder escrever fora do próprio cache. Sem ele, Python, Go e Rust ficam só com a busca, porque podem executar ferramentas configuradas pelo repositório.

## Credenciais

Informe em Configurações ou pelo ambiente:

- `GITHUB_TOKEN`: basta ele para listar PRs e repositórios. Um token clássico com escopo `repo` alcança todos os seus repositórios; um fine-grained alcança só o dono escolhido e precisa de "Pull requests" (leitura e escrita, para comentar e revisar) e "Contents" (leitura; escrita para mesclar). Para os logs dos checks, "Actions" (leitura).
- `BITBUCKET_EMAIL` e `BITBUCKET_API_TOKEN`: o e-mail da conta Atlassian e um "API token with scopes" criado para o Bitbucket em [id.atlassian.com](https://id.atlassian.com/manage-profile/security/api-tokens), com `read:user:bitbucket`, `read:workspace:bitbucket`, `read:repository:bitbucket`, `read:pullrequest:bitbucket`, `write:pullrequest:bitbucket` e, para os logs, `read:pipeline:bitbucket`. O token vence em até um ano, e as permissões não podem ser mudadas depois. Senhas de app não funcionam mais no Bitbucket.
- Claude: as análises usam o Claude Code instalado na máquina (no PATH ou dentro da extensão do editor), com a conta em que ele está conectado, e gastam o limite do seu plano. O app só executa `claude -p`; não lê nem guarda o login.
- `ANTHROPIC_API_KEY`: opcional. Só é usada se não houver um Claude Code conectado, e é cobrada por créditos.

As credenciais salvas pelo app são criptografadas com o chaveiro do sistema (GNOME Keyring, KWallet). Sem chaveiro, elas ficam só na memória até o app fechar, a menos que você marque a opção de salvá-las sem criptografia (arquivo legível só pelo seu usuário).

## Conhecimento do repositório

Tudo fica em `~/.config/strig/`, em JSON. As análises são comprimidas (`.json.gz`, legíveis com `zcat`) e ocupam cerca de um quinto do tamanho, sem perder nada:

- `reviews/`: a última análise de cada PR. Ao reabrir a PR, ela aparece sem gastar tokens, com a lista dos commits novos, se houver.
- `domains/`: o mapa de domínios de cada repositório. Cresce a cada análise e é enviado nas seguintes, para manter os nomes estáveis. Edite pelo app, na aba Análise.
- `lessons/`: o que você ensinou ao dispensar problemas. Edite pelo app, na aba Análise. Quando um repositório passa de 60, o app pede ao Claude (Sonnet), depois de uma análise, que resuma os antigos; os 20 mais recentes ficam como foram escritos. Isso gasta um pouco do seu plano. Se o resumo deixar algum de fora, é recusado e nada muda.
- `lessons-archive/`: os aprendizados originais que foram resumidos, comprimidos. O app não os envia nem os exporta.
- `todos.json`: os seus TODOs e notas.
- `scenarios/`: os cenários de teste levantados para cada PR.
- `state/`: rascunhos de comentários, conversas com o Claude, arquivos e blocos vistos e problemas dispensados.

Em Configurações, "Exportar backup" gera um JSON com os mapas, os aprendizados e as análises, que pode ser importado em outra máquina, e "Exportar em Markdown" gera um texto para ler. Rascunhos e credenciais não entram. O arquivo descreve o código dos repositórios analisados, inclusive privados.

O app também envia `CLAUDE.md`, `.claude/CLAUDE.md` e `AGENTS.md` como texto, lidos da branch de destino. Assim, a PR não consegue alterar as regras da própria revisão.

## O que sai da sua máquina

Com projetos relacionados configurados e "Consultar o repositório" marcado, o Claude também pode ler a versão atual desses projetos, ou as branches escolhidas na PR, sem os arquivos de segredo.

"Propor resolução" envia os trechos em conflito com o código em volta e os títulos dos commits de cada lado; com "Consultar o repositório" marcado, o Claude também pode ler o resto do código.

"Corrigir com o Claude" e "Resolver tudo com o Claude" enviam os problemas, os arquivos apontados, o título e o diff da PR, e o Claude pode ler o repositório. Ele não escreve nada: quem aplica as trocas é o app, que recusa caminhos fora do repositório.

"Analisar em grupo" envia título, descrição, autor, branches e diff de cada PR escolhida; com "Consultar o repositório" marcado, o Claude também pode ler uma cópia de cada uma, apagada ao terminar.

"Gerar comentário" envia a descrição, o diff e a conversa, sem acesso ao repositório.

"Perguntar" envia o diff, o resumo da análise, a conversa e o trecho escolhido; com "Consultar o repositório" marcado, o Claude também pode ler o resto do código. "Explicar a falha" envia o trecho do log em volta do erro e o diff. A análise envia também os aprendizados do repositório e os nomes de variáveis de ambiente e bibliotecas detectados. Valores de variáveis só vão se estiverem no próprio diff.

A inspeção de código é local. "Explicar com o Claude" envia o arquivo em volta do símbolo, a definição, trechos dos usos e o diff do arquivo.

"Pesquisar abordagem" faz duas chamadas separadas. A primeira lê o código, como a explicação, e não tem acesso à web. A segunda pesquisa na web e recebe só o texto que você aprovou. Se o texto tiver nomes que aparecem no código, o app avisa antes.

Título, descrição, autor, branches e diff da PR são enviados à Anthropic quando você pede a estimativa (automática ao abrir uma PR, só quando a chave de API está em uso) ou a análise. Com "Código completo dos arquivos" marcado, vai também o conteúdo inteiro dos arquivos modificados. Com "Consultar o repositório" marcado, o Claude também pode ler e buscar em qualquer arquivo versionado do repositório, na versão da PR; ele não escreve, não executa comandos e não alcança o resto do disco. Essa opção só existe com o Claude Code e gasta mais tokens, porque cada consulta relê a conversa do cache. Lockfiles e arquivos minificados têm o diff omitido, e a tela lista tudo o que ficou de fora.
