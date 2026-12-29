# EnterpriseOS

**MHTE: Minimal Harness Thin for Entrepreneurs.** A sua software house, sem você ser técnico.

Consulte **Origem** em `doc/index.html`, `eos provenance ARQUIVO` ou `eos provenance --heuristic CHAVE`. Ao criar mapas, propor regras ou executar etapas de autoria em dossiês, informe `--model ID --harness AMBIENTE`. Para registrar uma edição feita fora da CLI, acrescente a `eos provenance ARQUIVO` o modelo, o ambiente e `--source FONTE` para cada entrada. Use `--created-at` apenas com horário original e fuso conhecidos.

Planeje, implemente e revise uma mudança de software com testes ligados à versão do código. O plugin precisa de Git e Node.js 20.12 ou superior. O Company Brain é opcional.

Mesmo com o perfil vazio, `eos heuristics context` entrega critérios do produto. Se uma proteção bloquear trabalho legítimo, a primeira hipótese é adaptar a operação sob controle da equipe. Uma autorização específica continua necessária quando a ação exigir. O assistente da sessão faz esse julgamento. O EnterpriseOS dispensa modelo local e importação de um perfil.

No ciclo de TDD, duas revisões distintas que ainda falham na mesma asserção acionam `reconsider` em `verify`. O aviso indica `eos-debug` e mantém a prova pendente.

Ao comparar alternativas, confira o que ficará pronto para o próximo uso e o que ainda dependerá da pessoa. Uma escolha registrada sem explicação não prova um motivo. A CLI exige um trecho próprio para um motivo declarado e uma nota para uma hipótese. A importação preserva a origem e separa os totais declarados dos episódios documentados. Só três ou mais episódios distintos com evidência atribuída ao usuário permitem sugerir uma regra para promoção.

Para aprovar pela CLI, guarde `code` e `review_key` de `eos status <entrega>` antes de revisar. Passe os dois valores a `eos review` com `--code` e `--review-key`. Se o registro recusar uma referência vencida, releia as mudanças antes de emitir o novo parecer.

Para instalar a versão do GitHub em todos os projetos do seu perfil, use este comando no Claude Code.

```text
/plugin install enterprise-os --marketplace educacional-lendario/plugin-lendario-os
```

Num projeto de confiança, peça “Use o EnterpriseOS para preparar este projeto” e confira os comandos de teste. No Codex, revise os hooks em `/hooks`. Abra uma nova sessão para que o aviso de início oriente a escolha da skill. Depois, descreva a mudança ou peça para retomar a entrega. Para iniciar explicitamente, use `/enterprise-os:eos` no Claude Code ou `$enterprise-os:eos` no Codex.

As entregas ficam em `.enterprise-os/` no projeto. O único aviso automático resume o trabalho ao abrir uma sessão. As preferências aprovadas ficam no perfil do usuário. Revise os dados antes de compartilhá-los.

O [conselho de modelos](skills/eos-research/references/council.md) usa os clientes instalados de Codex, Claude Code e Gemini no Antigravity. Com `eos council enable`, uma análise avançada ou “estude e valide este documento” pede três leituras e uma síntese conferida. Os planos recebem até dois pareceres independentes, com um obrigatório. Só compartilhe material autorizado. As consultas usam a cota dos provedores. Perguntas simples seguem individuais. Para suspender novas chamadas, use `eos council disable`.

A [coordenação de sessões](skills/eos/references/coordination.md) usa a entrada eos. Para as visões, `eos research views` reúne o [mapa guiado e os estudos](skills/eos-research/references/html-report.md) em `doc/index.html`. Reutilize o mesmo assunto para manter a edição anterior.

Use [`eos-design`](skills/eos-design/SKILL.md) para decidir um fluxo de UX e UI. Peça, por exemplo, “Compare duas formas de retomar uma importação parcial sem duplicar registros”. O [exemplo de validação](skills/eos-design/references/validation.md) mostra como provar a identidade dos itens e o destino do foco. A decisão entra na especificação existente. O Impeccable fica opcional para o refinamento visual.

Para entender um resultado, peça “Mostre no mesmo exemplo como o total pode bater mesmo com um pedido errado”. A [eos-visualize](skills/eos-visualize/SKILL.md) pode ser chamada diretamente ou por pesquisa, revisão e design. Abra o [exemplo offline](skills/eos-visualize/assets/report.html), mude a confirmação de P-06 e confira a lista de reenvio. O [guia de relatórios](skills/eos-visualize/references/report.md) mostra como registrar a página e suas fontes no menu local.

Ao pedir uma análise do projeto, a arquitetura ou uma proposta estrutural, o agente atualiza e abre o [DAG interativo com antes e depois](skills/eos-research/references/html-report.md). Use `eos research architecture --model MODELO --harness AMBIENTE` e confira a atualização com `--check`. Para um recorte, use `--snapshot ARQUIVO.json --topic ASSUNTO`. Reserve `--temporary ARQUIVO.json` para o pedido explícito de somente leitura.

Para trabalhar com TDD, peça o [ciclo de teste, implementação e revisão](skills/eos-build/references/tdd.md) de uma tarefa. Para consultar critérios pessoais, use `eos heuristics context "a decisão" --moment build`. A entrada de pesquisa aceita tanto uma consulta rápida como um [dossiê técnico](skills/eos-research/references/advanced.md) com fontes, limites e retomada. Os módulos especializados carregam quando usados. Nenhuma dessas funções exige uma skill de terceiros.
