<p align="center">
  <img src="plugins/lendario-os/assets/lendario-os.svg" alt="LendárioOS" width="96" height="96">
</p>

# LendárioOS

**A sua software house AI First.** Uma fábrica de software, apps, skills, agentes e projetos AI First — entregue como um plugin para **Claude Code**, **Codex** e **Antigravity**.

Você descreve o que quer construir e aprova a especificação. O time de agentes projeta, testa, implementa e revisa com provas ligadas à versão exata do código.

Este repositório distribui o plugin oficial do **LendárioOS** (`v0.6.0`).

---

## O que é o LendárioOS (MHTE)

**MHTE** (*Minimal Harness Thin for Entrepreneurs*) é a camada fina de engenharia que organiza como seus agentes constroem software:

- **Fábrica de software, apps, skills e agentes.** Estruturado para criar e evoluir produtos reais (web, APIs, bancos de dados, automações, skills e sistemas multiagente) com disciplina de engenharia.
- **Minimal.** Só ativa as etapas que o risco pede. Uma pergunta recebe resposta direta. Uma mudança simples segue rota rápida. Dados, dinheiro, permissões, segurança e contratos públicos passam pela rota completa.
- **Thin.** Sem runtime pesado nem vendor lock-in: roda nativamente sobre Claude Code, Codex e Antigravity, carregando cada skill apenas quando o pedido exige. Você pode trocar de ferramenta na mesma pasta sem perder estado.
- **Independente do Company Brain.** Funciona completo sozinho; quando conectado ao Company Brain (projeto separado e opcional), consulta decisões da empresa e devolve aprendizados para revisão.

---

## Como funciona na prática

> “Adicione autenticação com Magic Link e limite de créditos por plano no app, sem quebrar as sessões ativas.”

1. **Especificação antes do código.** O pedido vira regras claras e testáveis que você aprova antes de qualquer alteração.
2. **Prova antes da correção (TDD).** Os testes reproduzem o comportamento esperado (ou a falha) e precisam passar na versão exata entregue.
3. **Revisão independente.** Quem revisa não é quem escreveu o código — com opção de Conselho de modelos (Claude Code + Codex + Gemini).
4. **Integridade travada por revisão.** Editar o código depois da revisão invalida a prova e exige nova conferência antes de fechar.
5. **Autorização separada.** Aprovar a especificação nunca autoriza deploy, delete em produção, push ou gasto externo sem seu OK explícito.

---

## O que você pode pedir

| Você escreve | O que acontece |
|---|---|
| “Quero construir um app de triagem de leads com Supabase e painel web.” | Entrevista requisitos, propõe UX/arquitetura e combina o plano antes de codar. |
| “O webhook de pagamento está duplicando cobranças. Descubra o motivo e corrija.” | Investiga a causa-raiz, cria teste de regressão e só corrige com prova. |
| “Crie uma skill/agente novo para automatizar este fluxo.” | Estrutura, valida e testa o componente dentro das regras do projeto. |
| “Compare duas stacks ou APIs para este projeto e recomende uma.” | Pesquisa fontes primárias e entrega comparação auditável. |
| “Analise a arquitetura deste repositório e o impacto desta mudança.” | Gera e abre o mapa interativo (DAG) com Antes e Depois. |
| “Faça os commits separados por assunto.” | Agrupa as mudanças localmente por assunto sem dar push sem autorização. |
| “Continue de onde paramos.” | Lê o estado da entrega em `.lendario-os/` e retoma do próximo passo. |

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
3. Descreva o que precisa construir ou retome uma entrega aberta com `/lendario-os:los` (Claude Code) ou `$lendario-os:los` (Codex).

> **Incompatível com AIOX e Sinkra:** o LendárioOS tem zero compatibilidade com AIOX ou Sinkra — não convive com o AIOX no mesmo perfil porque os dois disputam ganchos e condução das entregas. O `los-setup` detecta conflitos e remove apenas o que você confirmar, preservando seus repositórios. Veja [o guia de limpeza do AIOX](plugins/lendario-os/skills/los-setup/references/aiox-remover.md).

### Três rotas proporcionais ao risco

- **Resposta direta** — perguntas, consultas e experimentos descartáveis. Nenhuma entrega é aberta.
- **Rota rápida (`quick`)** — mudança clara e fácil de desfazer. Especificação curta, teste e revisão.
- **Rota completa (`full`)** — dados persistentes, dinheiro, permissões, segurança, contratos públicos, múltiplas mudanças ou decisões em aberto. Especificação aprovada, tarefas com dependências, provas por requisito e revisão independente. O risco vale mesmo em uma alteração de uma linha.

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
