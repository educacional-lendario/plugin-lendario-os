# EnterpriseOS (Plugin)

**MHTE: Minimal Harness Thin for Entrepreneurs.** A sua software house, sem você ser técnico.

Este repositório contém o pacote oficial de distribuição do plugin **EnterpriseOS** (`v0.6.0`) para **Claude Code**, **Codex** e **Antigravity**.

## Requisitos

- Git
- Node.js 20.12 ou superior

## Instalar

### Claude Code

Dentro do Claude Code:

```text
/plugin install enterprise-os --marketplace educacional-lendario/plugin-lendario-os
```

Ou pelo terminal:

```sh
claude plugin marketplace add educacional-lendario/plugin-lendario-os --scope user
claude plugin install enterprise-os@enterprise-os --scope user
claude plugin list
```

Para atualizar:

```sh
claude plugin update enterprise-os@enterprise-os --scope user
```

### Codex

```sh
codex plugin marketplace add educacional-lendario/plugin-lendario-os
codex plugin add enterprise-os@enterprise-os
```

No Codex, abra `/hooks` e revise `eos.mjs brief` e `eos.mjs architecture-hook` antes de autorizar os eventos do EnterpriseOS.

### Antigravity

```sh
git clone https://github.com/educacional-lendario/plugin-lendario-os.git
cd plugin-lendario-os
agy plugin validate --strict "$PWD/plugins/enterprise-os"
agy plugin install "$PWD/plugins/enterprise-os"
agy plugin list
```

Abra uma nova sessão após instalar.

## Primeiros passos

Em um projeto Git de confiança, prepare o repositório com:

- Claude Code: `/enterprise-os:eos-setup`
- Codex: `$enterprise-os:eos-setup`
- Antigravity: peça “Use o EnterpriseOS para preparar este projeto”

Depois, para iniciar ou retomar uma entrega, use `/enterprise-os:eos` (Claude Code), `$enterprise-os:eos` (Codex) ou descreva a mudança diretamente.

## Documentação do plugin

Veja os detalhes completos do plugin em [plugins/enterprise-os/README.md](plugins/enterprise-os/README.md).

## Licença e créditos

Veja [LICENSE](LICENSE) e [NOTICE.md](NOTICE.md).
