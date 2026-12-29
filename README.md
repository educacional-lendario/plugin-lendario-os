<p align="center">
  <img src="plugins/lendario-os/assets/lendario-os.svg" alt="LendárioOS" width="96" height="96">
</p>

# LendárioOS

**MHTE: Minimal Harness Thin for Entrepreneurs.** A sua software house, sem você ser técnico.

Você conta o que precisa e aprova o combinado. A equipe de IA constrói, testa e revisa. Quando algo quebra, ela procura a causa antes de corrigir.

Este repositório distribui o plugin oficial do **LendárioOS** (`v0.6.0`) para **Claude Code**, **Codex** e **Antigravity**.

---

## O que é um MHTE

Harness é a estrutura em volta da IA: o que ela lê, as etapas que segue e o que precisa provar antes de dizer que terminou.

- **Minimal.** Só as etapas que o risco pede. Uma pergunta recebe uma resposta. Uma mudança simples recebe um combinado curto, teste e revisão. Dinheiro, permissões e dados guardados passam pelo caminho completo.
- **Thin.** Uma camada fina sobre o Claude Code, o Codex ou o Antigravity, que você já usa. Cada skill é lida só quando o pedido precisa dela. Você pode trocar de assistente e continuar na mesma pasta.
- **For Entrepreneurs.** Feito para quem tem um negócio e quer decidir, não programar. O LendárioOS cria software. Ele não administra a empresa nem vende por você.

---

## Um pedido do começo ao fim

> A loja recusa a devolução no 14º dia, e esse dia ainda vale. Descubra o motivo e corrija.

1. Um teste reproduz a falha do 14º dia antes de alterar o código.
2. A correção é feita e o mesmo teste passa.
3. Quem revisa não é quem escreveu.
4. Se alguém mexer no código depois, a entrega não fecha até ser conferida de novo.

**A sua parte são três momentos.** Conte o que quer, para quem e como vai saber que deu certo. Leia o combinado e corrija o que estiver errado. Autorize à parte o que publica, gasta, apaga ou envia.

---

## O que você pode pedir

| Você escreve | O que acontece |
|---|---|
| “Quero uma tela de pedidos para a equipe do balcão.” | Combina requisitos e fluxo com você antes de construir. |
| “Isto parou de funcionar. Descubra por quê.” | Reproduz e investiga a causa antes de alterar código. |
| “Qual ferramenta serve para isto?” | Pesquisa em fontes primárias e apresenta recomendação com evidências. |
| “Analise a arquitetura deste projeto.” | Gera e abre o mapa interativo (DAG) com antes e depois. |
| “Faça o commit separado por assunto.” | Agrupa alterações localmente por assunto sem dar push sem pedir. |
| “Continue de onde paramos.” | Lê o estado da entrega em `.lendario-os/` e segue do próximo passo. |

---

## Instalar

**Requisitos:** Git e Node.js `20.12` ou superior.

Instale uma vez no perfil do usuário de cada ambiente. As treze skills ficam disponíveis em todos os projetos desse perfil. Em projetos preparados, o hook `SessionStart` resume o trabalho aberto ao iniciar a sessão. Abrir uma pasta nunca cria entregas nem executa testes sozinho.

### Claude Code

Dentro do Claude Code:

```text
/plugin install lendario-os --marketplace educacional-lendario/plugin-lendario-os
```

Ou pelo terminal:

```sh
claude plugin marketplace add educacional-lendario/plugin-lendario-os --scope user
claude plugin install lendario-os@lendario-os --scope user
claude plugin list
```

- **Atualizar:** `claude plugin update lendario-os@lendario-os --scope user`
- **Remover:** `claude plugin uninstall lendario-os@lendario-os --scope user --keep-data` e depois `claude plugin marketplace remove lendario-os --scope user`

### Codex

```sh
codex plugin marketplace add educacional-lendario/plugin-lendario-os
codex plugin add lendario-os@lendario-os
```

No Codex, abra `/hooks` e revise `los.mjs brief` e `los.mjs architecture-hook` antes de autorizar os eventos do LendárioOS.

### Antigravity

```sh
git clone https://github.com/educacional-lendario/plugin-lendario-os.git
cd plugin-lendario-os
agy plugin validate --strict "$PWD/plugins/lendario-os"
agy plugin install "$PWD/plugins/lendario-os"
agy plugin list
```

Abra uma nova sessão após instalar.

> O [marketplace](.claude-plugin/marketplace.json) também disponibiliza como opção separada o plugin [`contexto-300k`](https://github.com/oalanicolas/contexto-300k) (handoff automático antes da compactação de contexto). A instalação do `lendario-os` não depende dele.

---

## Primeiros passos

1. Abra um projeto Git de confiança e rode o setup:
   - **Claude Code:** `/lendario-os:los-setup`
   - **Codex:** `$lendario-os:los-setup`
   - **Antigravity:** peça “Use o LendárioOS para preparar este projeto”
2. Confira os comandos de teste configurados e abra uma nova sessão na mesma pasta.
3. Descreva o que precisa ou retome uma entrega aberta com `/lendario-os:los` (Claude Code) ou `$lendario-os:los` (Codex).

> **Compatibilidade com AIOX:** o LendárioOS não convive com o AIOX no mesmo perfil porque os dois disputam ganchos e condução das entregas. O `los-setup` detecta conflitos e remove apenas o que você confirmar, preservando seus repositórios. Veja [o guia de limpeza do AIOX](plugins/lendario-os/skills/los-setup/references/aiox.md).

### Três rotas proporcionais ao risco

- **Resposta direta** — perguntas, consultas e experimentos descartáveis. Nenhuma entrega é aberta.
- **Rota rápida (`quick`)** — mudança clara e fácil de desfazer. Especificação curta, teste e revisão.
- **Rota completa (`full`)** — dados persistentes, dinheiro, permissões, segurança, contratos públicos, múltiplas mudanças ou decisões em aberto. Especificação aprovada, tarefas com dependências, provas por requisito e revisão independente. O risco vale mesmo em uma alteração de uma linha.

O estado da entrega fica em `.lendario-os/` na pasta do projeto, permitindo trocar entre Claude Code, Codex e Antigravity sem perder contexto. O **Company Brain** é opcional: o LendárioOS funciona completo em modo standalone e, quando conectado ao Company Brain, consulta decisões da empresa e devolve propostas para revisão.

---

## As 13 skills do LendárioOS

Cada skill tem um ponto de entrada enxuto e carrega seus guias sob demanda:

| Skill | Para que serve |
|---|---|
| [`los`](plugins/lendario-os/skills/los/SKILL.md) | Iniciar, retomar ou coordenar entregas entre sessões e escolher a rota certa. |
| [`los-setup`](plugins/lendario-os/skills/los-setup/SKILL.md) | Preparar projetos, checar ambiente (`los doctor`), limpar plugins conflitantes, alinhar instruções globais e conectar o Company Brain. |
| [`los-spec`](plugins/lendario-os/skills/los-spec/SKILL.md) | Entrevistar em rodadas (“me questione”, brainstorming), transformar ideias em especificação com requisitos claros e colher aprovação. |
| [`los-design`](plugins/lendario-os/skills/los-design/SKILL.md) | Desenhar fluxos de UX/UI, comparar protótipos, validar acessibilidade e estados de erro/recuperação. |
| [`los-visualize`](plugins/lendario-os/skills/los-visualize/SKILL.md) | Transformar resultados em relatórios interativos, simulações e comparativos HTML offline. |
| [`los-plan`](plugins/lendario-os/skills/los-plan/SKILL.md) | Quebrar a especificação aprovada em tarefas, prioridades, dependências, bloqueios e limite de WIP. |
| [`los-build`](plugins/lendario-os/skills/los-build/SKILL.md) | Implementar com TDD (falha antes da correção), testes de regressão e provas amarradas à revisão do código. |
| [`los-debug`](plugins/lendario-os/skills/los-debug/SKILL.md) | Diagnosticar bugs, testes intermitentes, lentidão ou falhas recorrentes antes de propor correção. |
| [`los-review`](plugins/lendario-os/skills/los-review/SKILL.md) | Revisar o diff de forma independente contra a especificação, os requisitos e as regras do projeto. |
| [`los-ship`](plugins/lendario-os/skills/los-ship/SKILL.md) | Commits locais agrupados por assunto, fechamento local, PRs, CI/CD, releases, deploy, monitoramento, incidentes, rollback e métricas DORA. |
| [`los-heuristics`](plugins/lendario-os/skills/los-heuristics/SKILL.md) | Consultar critérios pessoais de decisão, medir resultados após entrega, prevenir reincidências e conduzir retrospectivas. |
| [`los-research`](plugins/lendario-os/skills/los-research/SKILL.md) | Comparar tecnologias com fontes, validar ideias de produto (JTBD), fazer engenharia reversa, auditar doc-rot e gerar DAGs interativos de arquitetura. |
| [`los-data`](plugins/lendario-os/skills/los-data/SKILL.md) | Modelar, migrar, proteger (RLS), otimizar queries, fazer backups e auditar bancos PostgreSQL e Supabase. |

---

## Principais capacidades

- **Conselho de modelos ([`council.md`](plugins/lendario-os/skills/los-research/references/council.md)):** com `los council enable`, análises avançadas, validações de documentos e planos de implementação consultam Claude Code, Codex e Gemini (via Antigravity) sobre a mesma versão, com crítica cruzada cega e síntese conferida nas fontes.
- **TDD e rastreabilidade por requisito ([`tdd.md`](plugins/lendario-os/skills/los-build/references/tdd.md)):** cada regra (`R1`, `R2`...) se liga a um caso de teste verificável. Qualquer edição após a revisão invalida a chave de revisão e exige nova conferência antes de fechar.
- **Arquitetura interativa offline ([`html-report.md`](plugins/lendario-os/skills/los-research/references/html-report.md)):** gera mapas de código e comparativos Antes/Depois em HTML autônomo (`doc/index.html`) com histórico de edições e proveniência (`los provenance`).
- **UX/UI e visualização ([`los-design`](plugins/lendario-os/skills/los-design/SKILL.md), [`report.md`](plugins/lendario-os/skills/los-visualize/references/report.md)):** compara alternativas de interação antes de codar e produz explicações interativas offline (veja o [exemplo de relatório](plugins/lendario-os/skills/los-visualize/assets/report.html)).
- **Dados seguros ([`los-data`](plugins/lendario-os/skills/los-data/SKILL.md)):** fluxos guiados para modelagem, migrações seguras, políticas RLS, desempenho e ensaios de restauração em PostgreSQL e Supabase.
- **Operação e DevOps ([`operations.md`](plugins/lendario-os/skills/los-ship/references/operations.md), [`delivery.md`](plugins/lendario-os/skills/los-ship/references/delivery.md)):** separa fechamento local de publicação, exige autorização explícita por alvo/revisão, confere digest de artefatos e calcula métricas DORA.
- **Coordenação entre sessões ([`coordination.md`](plugins/lendario-os/skills/los/references/coordination.md)):** reserva de checkout (`lease`), delegação segura entre agentes (`delegate`) e conferência de diff (`gate-diff`) sem sobrescrever trabalho paralelo.
- **Memória pessoal e prevenção ([`outcomes.md`](plugins/lendario-os/skills/los-heuristics/references/outcomes.md), [`prevention.md`](plugins/lendario-os/skills/los-heuristics/references/prevention.md)):** consulta heurísticas por momento de decisão e transforma falhas recorrentes em testes permanentes de regressão.

---

## Se travar

- **Não apareceu depois de instalar.** Feche o assistente e abra uma sessão nova.
- **Deu erro.** Copie a mensagem e peça: “Investigue este erro antes de corrigir”.
- **Quer conferir a instalação.** Peça: “Rode o `los doctor` e me explique o resultado em linguagem simples”.
- **Quer detalhes completos da CLI e do pacote.** Leia [plugins/lendario-os/README.md](plugins/lendario-os/README.md).

---

## Licença e créditos

Veja [LICENSE](LICENSE) e [NOTICE.md](NOTICE.md).
