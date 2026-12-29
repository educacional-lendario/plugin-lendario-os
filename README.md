# Lendário OS (Plugin)

**MHTE: Minimal Harness Thin for Entrepreneurs.** A sua software house, sem você ser técnico.

Este repositório contém o pacote oficial de distribuição do plugin **Lendário OS** (`v0.6.0`) para **Claude Code**, **Codex** e **Antigravity**.

## Requisitos

- Git
- Node.js 20.12 ou superior

## Instalar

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

Para atualizar:

```sh
claude plugin update lendario-os@lendario-os --scope user
```

### Codex

```sh
codex plugin marketplace add educacional-lendario/plugin-lendario-os
codex plugin add lendario-os@lendario-os
```

No Codex, abra `/hooks` e revise `los.mjs brief` e `los.mjs architecture-hook` antes de autorizar os eventos do Lendário OS.

### Antigravity

```sh
git clone https://github.com/educacional-lendario/plugin-lendario-os.git
cd plugin-lendario-os
agy plugin validate --strict "$PWD/plugins/lendario-os"
agy plugin install "$PWD/plugins/lendario-os"
agy plugin list
```

Abra uma nova sessão após instalar.

## Primeiros passos

Em um projeto Git de confiança, prepare o repositório com:

- Claude Code: `/lendario-os:los-setup`
- Codex: `$lendario-os:los-setup`
- Antigravity: peça “Use o Lendário OS para preparar este projeto”

Depois, para iniciar ou retomar uma entrega, use `/lendario-os:los` (Claude Code), `$lendario-os:los` (Codex) ou descreva a mudança diretamente.

## Documentação do plugin

Veja os detalhes completos do plugin em [plugins/lendario-os/README.md](plugins/lendario-os/README.md).

## Licença e créditos

Veja [LICENSE](LICENSE) e [NOTICE.md](NOTICE.md).
