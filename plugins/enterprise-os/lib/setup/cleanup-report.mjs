const esc = value => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const json_inline = value => JSON.stringify(value).replace(/<\//g, '<\\/');

export function format_bytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(1).replace('.', ',')} GB`;
}

const fmt_num = n => Number(n || 0).toLocaleString('pt-BR');

const VERDICT_LABEL = {
  interference: 'Interferência',
  unnecessary_complexity: 'Complexidade desnecessária',
  compatible: 'Compatível',
};

export const REASON_LABEL = {
  replaced: 'substituído pelo EnterpriseOS',
  session_hook: 'script em toda sessão',
  duplicate_version: 'versão duplicada',
  overlaps_eos: 'sobrepõe skill do EnterpriseOS',
  disabled_installed: 'desligado mas instalado',
  unused: 'sem uso dentro do prazo',
  broken: 'quebrado ou órfão',
  tool_not_installed: 'ferramenta não instalada',
  leftover: 'sobra de item removido',
  outdated_copy: 'cópia de versão antiga',
  in_use: 'em uso recente',
  recent: 'instalado há pouco tempo',
  no_usage_record: 'sem registro de uso',
  enterprise_os: 'parte do EnterpriseOS',
  modified_by_user: 'alterado pela pessoa',
  origin_unproven: 'origem não comprovada',
  factory: 'de fábrica da ferramenta',
};

const TOOL_LABEL = {
  claude: 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity',
  cursor: 'Cursor',
  opencode: 'OpenCode',
  shared: 'Pasta compartilhada',
  kiro: 'Kiro',
  clawdbot: 'Clawdbot',
};

const GROUP_META = [
  ['interference', 'Interferência com o EnterpriseOS'],
  ['plugins', 'Plugins e lojas'],
  ['skills', 'Skills e agentes'],
  ['links', 'Atalhos, registros e sobras'],
  ['projects', 'Escopo de outros projetos'],
  ['included', 'Incluídos pela sua decisão'],
];

const KEPT_GROUPS = [
  ['packages', 'Pacotes', 'Agentes e skills instalados juntos'],
  ['skills', 'Skills', 'Skills mantidas'],
  ['agents', 'Agentes', 'Agentes mantidos'],
  ['plugins', 'Plugins', 'Plugins mantidos'],
  ['protected', 'Protegido', 'Protegido ou de fábrica'],
];

const REC_LABEL = {
  keep: 'Sugestão: manter',
  remove: 'Sugestão: remover',
  decide: 'Você decide',
  fixed: 'Protegido',
};

const REC_BADGE = {
  keep: 'ok',
  remove: 'risk-p1',
  decide: 'risk-p2',
  fixed: 'fixed',
};

const WF_NODES = {
  '1': {
    x: 130, y: 92, c: '#047857', stage: '1', t: 'Inventário', o: 'computador inteiro', who: 'Script',
    full: 'Inventário do computador inteiro', cmd: 'eos setup cleanup --dry-run',
    faz: 'Lista plugins, lojas, skills, agentes, atalhos, registros de instaladores, dados e caches de todas as ferramentas de agente, no perfil e nos projetos registrados.',
    entra: 'Pastas e registros de Claude Code, Codex, Antigravity, Cursor, OpenCode, Kiro e Clawdbot.',
    sai: 'Lista única de itens, sem alterar nenhum arquivo.',
  },
  '2': {
    x: 390, y: 92, c: '#047857', stage: '1', t: 'Origem', o: 'instalador, loja ou hash', who: 'Script',
    full: 'Comprovação de origem', cmd: 'lockfile, loja, hash publicado',
    faz: 'Comprova de onde veio cada item pelo registro do instalador, loja do plugin ou comparação por hash com todas as versões publicadas da coleção.',
    entra: 'Lista de itens e mapa de versões publicadas.',
    sai: 'Origem de cada item com a evidência usada.',
    gate: 'Nome sozinho não basta: item reescrito pela pessoa ou sem origem comprovada não recebe substituição automática.',
  },
  '3': {
    x: 650, y: 92, c: '#047857', stage: '1', t: 'Uso e tamanho', o: 'registros da ferramenta', who: 'Script',
    full: 'Uso real e tamanho em disco', cmd: 'contadores, sessões, espaço',
    faz: 'Lê contadores e sessões por pasta de trabalho, ignora disparos em lote sem conversa guardada e mede o espaço em disco e o peso de descrição.',
    entra: 'Registros de uso das ferramentas.',
    sai: 'Usos, último uso e tamanho; onde não há registro, marca sem registro.',
  },
  '4': {
    x: 650, y: 242, c: '#b45309', stage: '2', t: 'Veredito', o: 'interferência ou complexidade', who: 'Script e agente',
    full: 'Veredito único por item', cmd: 'interference, unnecessary_complexity, compatible',
    faz: 'Classifica interferência (substituído, script de sessão, versão duplicada ou sobreposição comprovada) e complexidade desnecessária (desligado, sem uso, quebrado, ferramenta ausente, sobra ou cópia antiga).',
    entra: 'Origem, uso e tamanho de cada item.',
    sai: 'Um veredito por item com motivo principal e motivos adicionais.',
    gate: 'Avaliação do agente só vale para item de terceiros e exige trecho literal da descrição do próprio item.',
  },
  '5': {
    x: 390, y: 242, c: '#047857', stage: '2', t: 'Dependências', o: 'atalhos e registros', who: 'Script',
    full: 'Dependências e vínculos', cmd: 'atalhos, lockfile, skills compartilhadas',
    faz: 'Inclui atalhos e registros de instalador que apontam para o que vai sair e avisa quando um item mantido depende de outro marcado para sair.',
    entra: 'Itens com veredito incompatível e grafo de dependências.',
    sai: 'Proposta completa com código determinístico do plano.',
  },
  '6': {
    x: 390, y: 392, c: '#4338ca', stage: '3', t: 'Uma permissão', o: 'este relatório vem antes', who: 'Pessoa',
    full: 'Um único pedido de permissão', cmd: 'relatório HTML e código do plano',
    faz: 'Mostra este relatório antes de qualquer alteração; a pessoa aprova tudo de uma vez, podendo citar exceções ou incluir mantidos na mesma resposta.',
    entra: 'Este relatório HTML e o código do plano.',
    sai: 'Confirmação única, exceções ou recusa registrada.',
  },
  '7': {
    x: 650, y: 392, c: '#047857', stage: '3', t: 'Execução reversível', o: 'backup e restauração', who: 'Script',
    full: 'Execução reversível e verificada', cmd: 'eos setup cleanup --confirm <código>',
    faz: 'Usa o desinstalador oficial para plugins, move os demais itens para backup datado com manifesto, confere o disco ao final e permite restaurar tudo com eos setup restore.',
    entra: 'Código do plano aprovado.',
    sai: 'Ferramentas limpas, manifesto de backup e relatório atualizado.',
  },
};

const WF_EDGES = [['1', '2'], ['2', '3'], ['3', '4'], ['4', '5'], ['5', '6'], ['6', '7']];

function item_group(item) {
  if (item.included_by_user) return 'included';
  if (item.project) return 'projects';
  if (item.verdict === 'interference') return 'interference';
  if (item.kind === 'plugin' || item.kind === 'marketplace') return 'plugins';
  if (item.kind === 'skill' || item.kind === 'agent') return 'skills';
  return 'links';
}

const CSS = `
:root{--ink:#0f172a;--muted:#475569;--line:#e2e8f0;--paper:#f6f7f6;--green:#04664f;--purple:#4338ca;--navy:#101d32}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;font:16px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Arial,sans-serif;background:var(--paper);color:var(--ink)}
p,h1,h2,h3,h4,ul,ol,dl,dd{margin:0}
h1,h2,h3,h4{line-height:1.18;text-wrap:balance}
h1,h2,h3{letter-spacing:-.033em}
b,strong{font-weight:680}
h2{font-size:clamp(1.55rem,3.3vw,2.1rem);max-width:990px;margin:.45rem 0 1rem}
h3{font-size:1.18rem}
h4{font-size:1rem;margin-bottom:9px}
button{font:inherit;cursor:pointer;touch-action:manipulation;background:#fff;color:var(--ink);border:1px solid #d5dce4;border-radius:8px;font-size:.86rem;font-weight:620;line-height:1.3;padding:.62rem .88rem}
summary{cursor:pointer;list-style:none}
summary::-webkit-details-marker{display:none}
a{color:#3631a8;text-underline-offset:3px}
a:focus-visible,button:focus-visible,summary:focus-visible{outline:3px solid #6d5df7;outline-offset:3px}
small,.small{font-size:.84rem;line-height:1.5;color:var(--muted)}
.eyebrow{color:#475569;font-size:.69rem;line-height:1.4;letter-spacing:.12em;font-weight:750;text-transform:uppercase}
.mono,code{font-family:ui-monospace,"SFMono-Regular",Consolas,monospace;overflow-wrap:anywhere}
code{font-size:.86em;background:#f1f5f9;border-radius:.3rem;padding:.14rem .27rem}
a,td,p,dd,li,strong,h3,h4,.what,.limit,.kwhat{overflow-wrap:anywhere}
.section,.grp,.kgrp,.item,.item-body,.what,.verdict,.cell{min-width:0}
main,.wrap{max-width:1260px;width:calc(100% - 72px);margin:auto}
#nav{position:sticky;top:0;z-index:15;background:#fff;border-bottom:1px solid #d7dfe5}
.navrow{display:flex;gap:22px;align-items:center;height:58px;white-space:nowrap;overflow:auto;scrollbar-width:thin}
.navrow a{font-weight:595;font-size:.83rem;text-decoration:none;color:var(--muted)}
.navrow a:hover,.navrow a.current{color:#312e81}
.navrow .logo{color:var(--ink);font-size:.97rem;font-weight:680;display:flex;align-items:center;gap:9px;letter-spacing:-.03em;margin-right:auto}
.logo svg{display:block;width:30px;height:30px}
section,details,[id]{scroll-margin-top:80px}
.section{border:1px solid #dce2e7;background:#fff;border-radius:1rem;padding:clamp(20px,3vw,38px);margin-top:24px;box-shadow:0 1px 2px #0f172a08}
header{padding:42px 0 4px}
.hero{display:grid;grid-template-columns:1.12fr .92fr;gap:3.6%;align-items:center}
.hero .eyebrow{display:flex;align-items:center;gap:9px;color:var(--green)}
.hero .eyebrow:before{content:"";width:25px;height:2px;background:#0a8469}
h1.report-title{font-family:Georgia,Cambria,"Times New Roman",serif;font-weight:500;font-size:clamp(2.4rem,4.4vw,3.95rem);letter-spacing:-.04em;line-height:1.04;max-width:740px;margin:16px 0 20px}
.report-underline{text-decoration:underline;text-decoration-color:#34d399;text-decoration-thickness:.078em;text-underline-offset:.09em}
.lead{font-size:clamp(1.03rem,1.55vw,1.17rem);line-height:1.52;max-width:760px;color:#334155}
.cta{display:flex;align-items:center;flex-wrap:wrap;gap:12px;margin-top:22px}
.cta a{display:inline-flex;align-items:center;gap:.8rem;border-radius:7px;text-decoration:none;font-size:.87rem;font-weight:650;border:1px solid #d1d8e1;padding:.68rem 1.02rem;background:#fff;color:#182a45}
.cta a:first-child{background:var(--navy);border-color:var(--navy);color:#fff}
.story{border-radius:17px;overflow:hidden;background:#102038;color:#fff;padding:24px 26px}
.story-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding-bottom:11px;border-bottom:1px solid #293e59}
.story .eyebrow{color:#b8c9df}
.story-cols{font-size:.71rem;color:#93abc8;letter-spacing:.03em;font-weight:600;white-space:nowrap}
.story-stat{padding:13px 0;border-bottom:1px solid #293e59}
.story-main{display:flex;align-items:center;justify-content:space-between;gap:10px}
.story-name{font-size:1.03rem;font-weight:680;letter-spacing:-.02em;color:#fff}
.story-nums{display:grid;grid-template-columns:auto 14px minmax(2.2ch,auto) 6.6rem;align-items:baseline;column-gap:7px;font-variant-numeric:tabular-nums;margin-left:auto}
.story-nums .b4{font-size:1.26rem;font-weight:540;letter-spacing:-.03em;color:#dce6f2;text-align:right}
.story-nums .arr{color:#7894ad;font-size:.96rem;text-align:center}
.story-nums .af{font-size:1.34rem;font-weight:680;letter-spacing:-.03em;color:#83ecca;text-align:right}
.story-nums .cut{display:inline-flex;align-items:center;justify-content:center;background:#0d3b38;border:1px solid #1f6b60;color:#9ff3d4;border-radius:999px;padding:.17rem .52rem;font-size:.75rem;font-weight:700;white-space:nowrap;align-self:center}
.story-sub{font-size:.77rem;line-height:1.42;color:#b8c9df;margin-top:5px;font-variant-numeric:tabular-nums}
.story-foot{margin-top:2px}
.story-row{display:flex;gap:.6rem;flex-wrap:wrap;align-items:center;justify-content:space-between;padding:.62rem 0;border-bottom:1px solid #23364e;color:#d9e4f0;font-size:.81rem}
.story-row:last-child{border-bottom:0}
.story-row b{font-size:.8rem;color:#9ff3d4;font-variant-numeric:tabular-nums;white-space:nowrap}
.story a{display:inline-block;font-size:.83rem;color:#dddfff;margin-top:10px}
.metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border-block:1px solid #d7dee4;margin-top:34px;padding:18px 0}
.metric{display:flex;gap:14px;align-items:center;border-right:1px solid #dce1e5;padding:.14rem 1.4rem}
.metric:first-child{padding-left:0}
.metric:last-child{border:0}
.metric b{font-size:1.72rem;letter-spacing:-.04em;line-height:1;font-weight:600;font-variant-numeric:tabular-nums}
.metric small{font-size:.81rem;line-height:1.32}
.intro{max-width:945px;color:var(--muted);margin-bottom:1.3rem}
.grid{display:grid;gap:15px}
.two{grid-template-columns:repeat(2,minmax(0,1fr))}
.three{grid-template-columns:repeat(3,minmax(0,1fr))}
.cell{padding:20px;border:1px solid var(--line);border-radius:12px;background:#fff}
.cell p{font-size:.91rem;color:var(--muted);margin-top:8px}
.cell h3{margin-top:10px}
.cell ul{padding-left:18px;font-size:.91rem;color:#34455b;margin-top:10px}
.cell li+li{margin-top:.5em}
.cell a{display:inline-block;font-size:.86rem;margin-top:12px}
.badge{display:inline-flex;align-items:center;border-radius:999px;padding:.24rem .64rem;font-size:.72rem;font-weight:670;line-height:1.35;white-space:nowrap}
.risk-p1{background:#fee2e2;color:#991b1b}
.risk-p2{background:#fef3c7;color:#92400e}
.ok{background:#d1fae5;color:#065f46}
.fixed{background:#e2e8f0;color:#334155}
.agent-tag{background:#ede9fe;color:#5b21b6;margin-left:6px}
.cell.bad{background:#fff8f7;border-color:#f5cdc8}
.cell.warn{background:#fffbf3;border-color:#f6d4ab}
.cell.green{background:#f2fbf7;border-color:#bbe7d7}
.evidence{border-left:4px solid #818cf8;background:#eef2ff;border-radius:.6rem;margin-top:16px;font-size:.9rem;padding:13px 16px}
.notes{margin-top:16px;font-size:.9rem;padding:14px 17px;color:var(--muted);background:#f3f6f9;border-radius:10px}
.filters{display:grid;gap:10px;margin:6px 0 4px}
.filters .frow{display:flex;gap:14px;align-items:baseline;flex-wrap:wrap}
.filters .eyebrow{min-width:74px}
.switches{display:flex;gap:.43rem;flex-wrap:wrap}
.switches button{padding:.48rem .78rem}
.switches button:hover{background:#eff2f7}
.switches button[aria-pressed=true]{background:var(--navy);border-color:var(--navy);color:#fff}
.count{font-size:.82rem;color:#4c5d70}
.grp-head{display:flex;justify-content:space-between;align-items:baseline;gap:12px;flex-wrap:wrap;padding:24px .5rem 10px;border-bottom:1px solid #cfd8e0}
.grp-head h3{font-size:1.05rem}
.grp-lead{font-size:.86rem;color:var(--muted);padding:8px .5rem 6px}
.item{border-bottom:1px solid var(--line);padding:0 2px}
.item>summary{display:grid;grid-template-columns:32px minmax(208px,1.7fr) minmax(200px,1fr) 104px 20px;gap:10px;align-items:center;min-height:58px;padding:.7rem .5rem}
.item>summary:hover,details[open].item>summary{background:#f8fafb}
.item>summary:after{content:"+";color:var(--muted);font-size:1.3rem;font-weight:470;justify-self:end}
details[open].item>summary:after{content:"\\2212"}
.idx{font:500 .77rem ui-monospace,monospace;color:#64748b}
.what strong{display:block;font-size:.96rem;line-height:1.3}
.what .limit{display:block;font-size:.82rem;color:var(--muted);margin-top:2px}
.verdict{display:flex;flex-direction:column;align-items:flex-start;gap:4px}
.verdict small{font-size:.78rem;line-height:1.3}
.qty{font-size:.83rem;color:#334155;text-align:right;font-variant-numeric:tabular-nums}
.item-body{padding:6px 10px 22px 52px}
.item-body .cell{padding:15px}
.define{font-size:.9rem;color:var(--muted);margin:.4rem 0 1rem;max-width:900px}
.scope{display:inline-block;font-size:.66rem;font-weight:700;letter-spacing:.05em;text-transform:uppercase;padding:.06rem .45rem;border-radius:999px;background:#e0e7ff;color:#3730a3;margin-right:.4rem;vertical-align:1px}
.scope.warn{background:#fef3c7;color:#92400e}
.kscope{margin-bottom:14px}
.krow{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:start;border-bottom:1px solid var(--line)}
.krow[hidden]{display:none}
.krow .item{border-bottom:0;min-width:0}
.kitem>summary{grid-template-columns:32px minmax(230px,2.1fr) minmax(185px,1fr) 104px 20px;align-items:start}
.kwhat{display:block;font-size:.86rem;line-height:1.45;color:#334155;margin-top:6px;max-width:640px}
.dec{display:flex;gap:4px;padding:.75rem .5rem .75rem .4rem}
.dec button{padding:.42rem .68rem;font-size:.8rem}
.dec button[data-d=keep][aria-pressed=true]{background:#04664f;border-color:#04664f;color:#fff}
.dec button[data-d=remove][aria-pressed=true]{background:#b91c1c;border-color:#b91c1c;color:#fff}
.krow[data-d=remove]{background:#fff8f7}
.krow[data-d=remove] .what strong{color:#991b1b}
.kwarn{grid-column:1/-1;margin:0 .5rem .8rem 52px;font-size:.84rem;color:#92400e;background:#fffbeb;border-left:4px solid #f59e0b;border-radius:.4rem;padding:.5rem .7rem}
.kwarn[hidden]{display:none}
.kbulk{display:flex;gap:4px}
.kbulk button{padding:.3rem .6rem;font-size:.76rem;font-weight:600;color:#475569}
.kgrp .grp-head .count{margin-left:auto}
.tablewrap{overflow-x:auto;margin-top:14px}
table{border-collapse:collapse;width:100%;min-width:520px}
th{font-size:.68rem;text-transform:uppercase;letter-spacing:.08em;color:#64748b;text-align:left;background:#f8fafc}
th,td{padding:.6rem .72rem;border-bottom:1px solid #e2e8f0;vertical-align:top;font-size:.85rem}
.ktally{font-size:.9rem;font-weight:640}
.pbar{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px}
button.primary{background:var(--navy);border-color:var(--navy);color:#fff}
.pwarn{font-size:.88rem;color:#92400e;background:#fffbeb;border-left:4px solid #f59e0b;border-radius:.4rem;padding:.6rem .8rem;margin-bottom:12px}
.pwarn[hidden]{display:none}
#ptext{display:block;width:100%;min-height:300px;resize:vertical;font:13px/1.55 ui-monospace,"SFMono-Regular",Consolas,monospace;color:var(--ink);background:#f8fafc;border:1px solid #d5dce4;border-radius:10px;padding:16px}
.legend{display:flex;gap:18px;flex-wrap:wrap;font-size:.82rem;color:var(--muted);margin:2px 0 16px}
.sw{display:inline-block;width:.7rem;height:.7rem;border-radius:2px;margin-right:.35rem;vertical-align:middle}
.wf-shell{border:1px solid #e2e8f0;border-radius:.85rem;overflow:hidden;background:#fafaf9}
.wf-bar{display:flex;flex-wrap:wrap;gap:.4rem;padding:.7rem;border-bottom:1px solid #e2e8f0;background:#fff}
.wf-btn{flex:1 1 7rem;min-height:38px;border:1px solid #e2e8f0;border-radius:.4rem;padding:.4rem .6rem;font-size:.75rem;font-weight:600;color:#475569;background:transparent}
.wf-btn:hover,.wf-btn.is-active{color:#fff;background:#0f172a;border-color:#0f172a}
.wf-content{display:grid;grid-template-columns:minmax(0,1fr) 340px}
.wf-scroll{overflow-x:auto;min-width:0}
.wf-graph{position:relative;width:780px;height:470px;margin:0 auto}
.wf-graph svg{position:absolute;inset:0;width:780px;height:470px}
.wf-graph svg path[data-a]{fill:none;stroke:#94a3b8;stroke-width:1.6;marker-end:url(#wfA)}
.wf-node{position:absolute;width:210px;min-height:74px;transform:translate(-50%,-50%);display:grid;grid-template-columns:22px 1fr;gap:.55rem;align-items:center;text-align:left;padding:7px 9px;line-height:1.1;background:#fff;border:1.5px solid #cbd5e1;border-left:5px solid var(--c);border-radius:.6rem}
.wf-node.is-selected{box-shadow:0 6px 0 rgba(15,23,42,.1);border-color:var(--c)}
.wf-node .n{font:700 .8rem ui-monospace,monospace;color:var(--c)}
.wf-node .t{font-size:.8rem;font-weight:700;line-height:1.1rem}
.wf-node .o{font:10.5px ui-monospace,monospace;color:#485963}
.wf-stage{position:absolute;width:190px;transform:translate(-50%,-50%);font-size:.8rem;line-height:1.35;color:var(--muted)}
.wf-stage b{display:block;color:var(--ink);font-size:.69rem;letter-spacing:.12em;text-transform:uppercase;font-weight:750;margin-bottom:3px}
.wf-panel{border-left:1px solid #e2e8f0;background:#fff;padding:22px;font-size:.82rem;min-width:0}
.wf-panel h3{font-size:1.05rem;font-weight:700;margin:6px 0}
.wf-panel .cmd{font:13px ui-monospace,monospace;color:#64748b}
.wf-panel dt{font-size:.66rem;font-weight:800;text-transform:uppercase;letter-spacing:.1em;color:#475569;margin-top:13px}
.wf-panel dd{margin:.15rem 0 0;line-height:1.3rem}
.wf-panel dd.okk{border-left:4px solid #10b981;background:#ecfdf5;border-radius:.4rem;padding:.5rem .7rem}
.is-dim{opacity:.18}
.kv{margin:10px 0 0;padding-left:0;list-style:none;counter-reset:kv}
.kv li{padding:11px 0 11px 44px;border-bottom:1px solid var(--line);font-size:.92rem;position:relative;counter-increment:kv}
.kv li:before{content:counter(kv,decimal-leading-zero);position:absolute;left:4px;top:13px;font:500 .77rem ui-monospace,monospace;color:#64748b}
.kv li:last-child{border:0}
.foot{font-size:.82rem;line-height:1.6;color:#475569;margin:25px auto 46px}
@media(max-width:1170px){.navrow{gap:15px}.wf-content{grid-template-columns:minmax(0,1fr)}.wf-panel{border-left:0;border-top:1px solid #dce3ed}.metric{padding-inline:1rem}}
@media(max-width:990px){.hero{grid-template-columns:minmax(0,1fr);gap:26px}.three{grid-template-columns:minmax(0,1fr)}.metrics{grid-template-columns:repeat(2,minmax(0,1fr));row-gap:16px}.metric:nth-child(2){border-right:0}.metric:nth-child(3){padding-left:0}
.item>summary,.kitem>summary{grid-template-columns:32px minmax(0,1fr) 20px}.item>summary .verdict,.kitem>summary .verdict{grid-column:2;grid-row:2;flex-direction:row;align-items:center;flex-wrap:wrap;gap:8px}.item>summary .qty,.kitem>summary .qty{grid-column:2;grid-row:3;text-align:left}.item>summary:after,.kitem>summary:after{grid-column:3;grid-row:1}.item-body{padding-left:10px}.krow{grid-template-columns:minmax(0,1fr)}.dec{padding:0 .5rem .8rem 50px}.kwarn{margin-left:10px}.kgrp .grp-head .count{margin-left:0}}
@media(max-width:670px){main,.wrap{width:calc(100% - 32px)}.two{grid-template-columns:minmax(0,1fr)}.metrics{grid-template-columns:minmax(0,1fr)}.metric{border-right:0;padding:.3rem 0}.story{padding:20px 18px}.story-head{flex-wrap:wrap;gap:4px}.story-nums{grid-template-columns:auto 12px minmax(2ch,auto) 6.2rem;column-gap:5px}.story-nums .b4{font-size:1.12rem}.story-nums .af{font-size:1.2rem}.story-nums .cut{font-size:.71rem;padding:.15rem .42rem}}
`;

function render_incompatible_item(item, index) {
  const cls = item.verdict === 'interference' ? 'risk-p1' : 'risk-p2';
  const vlabel = VERDICT_LABEL[item.verdict] || 'Incompatível';
  const rlabel = REASON_LABEL[item.reason] || item.reason;
  const extraReasons = (item.additional_reasons || []).length
    ? ` Motivos adicionais: ${item.additional_reasons.map(r => REASON_LABEL[r] || r).join(', ')}.`
    : '';
  const agentTag = item.agent_judgment ? '<span class="badge agent-tag">avaliação do agente</span>' : '';
  const projWarn = item.project_warning ? `<span class="scope warn">Projeto ${esc(item.project)}</span>` : '';
  const compatSkills = (item.compatible_skills_leaving || []).length
    ? `<p class="notes"><b>Skills compatíveis que saem junto com este plugin:</b> ${esc(item.compatible_skills_leaving.join(', '))}.</p>`
    : '';
  const accompanying = (item.accompanying || []).length
    ? `<p class="notes"><b>Sai junto (vínculos e dados):</b> ${esc(item.accompanying.join('; '))}.</p>`
    : '';
  const resultNote = item.execution_result
    ? `<p class="evidence"><b>Resultado da execução:</b> ${esc(item.execution_result)}</p>`
    : '';
  const actionHeading = item.executed ? 'O que foi feito' : 'O que será feito';
  const descSpan = item.description ? `<span class="kwhat">${esc(item.description)}</span>` : '';
  const descDef = item.description ? `<p class="define"><b>O que é.</b> ${esc(item.description)}</p>` : '';
  return `<details class="item" data-id="${esc(item.id)}" data-g="${esc(item_group(item))}" data-v="${item.verdict === 'interference' ? 'i' : 'c'}" data-r="${esc(item.reason)}"><summary>`
    + `<span class="idx">${String(index + 1).padStart(2, '0')}</span>`
    + `<span class="what"><strong>${esc(item.name)}</strong><span class="limit">${projWarn}${esc(TOOL_LABEL[item.tool] || item.tool)} · ${esc(item.location)}</span>${descSpan}</span>`
    + `<span class="verdict"><span><span class="badge ${cls}">${esc(vlabel)}</span>${agentTag}</span><small>${esc(rlabel)}</small></span>`
    + `<span class="qty">${esc(format_bytes(item.size_bytes))}</span></summary>`
    + `<div class="item-body">${descDef}<p class="define"><b>Origem.</b> ${esc(item.origin?.source || 'Local')} — ${esc(item.origin?.evidence || '')}${item.installed_at ? ` · Instalado em ${esc(item.installed_at)}` : ''} · Uso: ${esc(item.usage?.label || 'sem registro')}.</p>`
    + `<div class="grid two"><article class="cell"><h4>Por que é incompatível</h4><p>${esc(item.justification)}${esc(extraReasons)}${item.project_warning ? ' ' + esc(item.project_warning) : ''}</p></article>`
    + `<article class="cell"><h4>${actionHeading}</h4><p>${esc(item.action)}</p></article></div>`
    + `${compatSkills}${accompanying}${resultNote}`
    + `<p class="evidence"><b>Como restaurar</b><br>${esc(item.restore_hint)}</p></div></details>`;
}

function render_kept_unit(unit, index) {
  const scopeLabel = unit.scope === 'project' && unit.project
    ? `Projeto ${unit.project}`
    : unit.scope === 'account'
      ? 'Conta sincronizada'
      : unit.scope === 'factory'
        ? 'De fábrica'
        : 'Global';
  const chips = `<span class="scope">${esc(scopeLabel)}</span>`
    + (unit.collide ? '<span class="scope warn">Mesmo nome em projeto</span>' : '');
  const placesHtml = `<article class="cell kscope"><h4>Onde está instalado</h4><ul>${(unit.places || []).map(p => `<li>${esc(p)}</li>`).join('')}</ul>${unit.projects_note ? `<p>${esc(unit.projects_note)}</p>` : ''}</article>`;
  const usageLines = (unit.usage_lines || []).length
    ? `<ul>${unit.usage_lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>`
    : '<p>Não se aplica.</p>';
  const weightLine = unit.weight_chars ? `<p>Peso em toda sessão: ${unit.weight_chars} caracteres de descrição.</p>` : '';
  const sizeLine = `<p>Tamanho: ${esc(format_bytes(unit.size_bytes))}.</p>`;
  const depNotes = [];
  if ((unit.needs_names || []).length) depNotes.push(`Depende de ${unit.needs_names.join(', ')}.`);
  if ((unit.needed_by_names || []).length) depNotes.push(`${unit.needed_by_names.join(', ')} depende(m) deste item.`);

  let partsHtml = '';
  if ((unit.parts || []).length) {
    partsHtml = `<div class="tablewrap"><table><thead><tr><th>Parte do pacote</th><th>Tipo</th><th>O que faz e uso</th></tr></thead><tbody>`
      + unit.parts.map(pt => `<tr><td><code>${esc(pt.name)}</code></td><td>${esc(pt.kind)}</td><td>${esc(pt.detail)}</td></tr>`).join('')
      + `</tbody></table></div>`;
  }

  let tailHtml = '';
  let controlsHtml = '';
  if (unit.protected || unit.rec === 'fixed') {
    tailHtml = `<p class="evidence"><b>Protegido pela regra de segurança.</b> ${esc(unit.why)}.</p>`;
    controlsHtml = '<div class="dec"><span class="badge fixed">Protegido</span></div>';
  } else {
    const leaving = (unit.would_leave || []).join('; ') || unit.location;
    tailHtml = `<p class="evidence"><b>Se você remover</b><br>Sai: ${esc(leaving)}.${depNotes.length ? ' ' + esc(depNotes.join(' ')) : ''}<br><b>Como restaurar</b><br>${esc(unit.restore_hint || 'eos setup restore <backup>')}</p>`;
    controlsHtml = `<div class="dec" role="group" aria-label="Decisão para ${esc(unit.name)}"><button type="button" data-d="keep" aria-pressed="false">Manter</button><button type="button" data-d="remove" aria-pressed="false">Remover</button></div>`;
  }

  return `<div class="krow" data-id="${esc(unit.id)}" data-g="${esc(unit.group)}" data-r="${esc(unit.rec)}"><details class="item kitem"><summary>`
    + `<span class="idx">${String(index + 1).padStart(2, '0')}</span>`
    + `<span class="what"><strong>${esc(unit.name)}</strong><span class="limit">${chips}${esc(unit.kind_label)} · ${esc(unit.where)}</span><span class="kwhat">${esc(unit.description)}</span></span>`
    + `<span class="verdict"><span class="badge ${REC_BADGE[unit.rec] || 'ok'}">${esc(REC_LABEL[unit.rec] || 'Mantido')}</span><small>${esc(unit.why)}</small></span>`
    + `<span class="qty">${esc(unit.count_label)}</span></summary>`
    + `<div class="item-body"><p class="define"><b>Origem.</b> ${esc(unit.origin_text)}</p>`
    + `${placesHtml}<div class="grid two"><article class="cell"><h4>Por que fica</h4><p>${esc(unit.stayed_reason)}</p></article>`
    + `<article class="cell"><h4>Uso medido, e onde</h4>${usageLines}${weightLine}${sizeLine}</article></div>`
    + `${partsHtml}${tailHtml}</div></details>${controlsHtml}<p class="kwarn" hidden></p></div>`;
}

export function render_cleanup_html(plan) {
  const {
    executed = false,
    plan_code,
    summary,
    counts,
    sizes,
    incompatible_items = [],
    kept_units = [],
    shared_skill_owners = {},
    shared_skill_paths = {},
    pending_notes = [],
  } = plan;

  const activeGroups = GROUP_META.filter(([gid]) => incompatible_items.some(i => item_group(i) === gid));
  let itemIdx = 0;
  const groupsHtml = activeGroups.length
    ? activeGroups.map(([gid, gtitle]) => {
      const subset = incompatible_items.filter(i => item_group(i) === gid);
      const rows = subset.map(it => render_incompatible_item(it, itemIdx++)).join('');
      return `<div class="grp" data-g="${esc(gid)}"><div class="grp-head"><h3>${esc(gtitle)}</h3><span class="count">${subset.length} ${subset.length === 1 ? 'item' : 'itens'}</span></div>${rows}</div>`;
    }).join('')
    : '<p class="notes">Nenhum item incompatível encontrado neste computador. Todos os itens instalados são compatíveis e aparecem abaixo.</p>';

  const gSwitch = '<button type="button" data-f="all" aria-pressed="true">Tudo</button>'
    + activeGroups.map(([gid, gtitle]) => `<button type="button" data-f="${esc(gid)}" aria-pressed="false">${esc(gtitle)}</button>`).join('');
  const vSwitch = '<button type="button" data-f="all" aria-pressed="true">Todos</button>'
    + `<button type="button" data-f="i" aria-pressed="false">Interferência · ${counts.interference}</button>`
    + `<button type="button" data-f="c" aria-pressed="false">Complexidade desnecessária · ${counts.unnecessary_complexity}</button>`;
  const activeReasons = [...new Set(incompatible_items.map(i => i.reason))];
  const rSwitch = '<button type="button" data-f="all" aria-pressed="true">Todos os motivos</button>'
    + activeReasons.map(r => {
      const cnt = incompatible_items.filter(i => i.reason === r).length;
      return `<button type="button" data-f="${esc(r)}" aria-pressed="false">${esc(REASON_LABEL[r] || r)} · ${cnt}</button>`;
    }).join('');

  const activeKeptGroups = KEPT_GROUPS.filter(([gid]) => kept_units.some(u => u.group === gid));
  let kIdx = 0;
  const keptGroupsHtml = activeKeptGroups.map(([gid, short, title]) => {
    const us = kept_units.filter(u => u.group === gid);
    const bulk = gid === 'protected'
      ? ''
      : `<span class="kbulk"><button type="button" data-bulk="keep" data-g="${esc(gid)}">Manter todos</button><button type="button" data-bulk="remove" data-g="${esc(gid)}">Remover todos</button></span>`;
    return `<div class="grp kgrp" data-g="${esc(gid)}"><div class="grp-head"><h3>${esc(title)}</h3><span class="count">${us.length} ${us.length === 1 ? 'linha' : 'linhas'}</span>${bulk}</div>`
      + us.map(u => render_kept_unit(u, kIdx++)).join('') + '</div>';
  }).join('');

  const kgSwitch = '<button type="button" data-f="all" aria-pressed="true">Tudo</button>'
    + activeKeptGroups.map(([gid, short]) => `<button type="button" data-f="${esc(gid)}" aria-pressed="false">${esc(short)}</button>`).join('');
  const recCounts = { keep: 0, remove: 0, decide: 0, fixed: 0 };
  for (const u of kept_units) recCounts[u.rec] = (recCounts[u.rec] || 0) + 1;
  const krSwitch = '<button type="button" data-f="all" aria-pressed="true">Todas</button>'
    + ['remove', 'decide', 'keep', 'fixed'].filter(r => recCounts[r] > 0)
      .map(r => `<button type="button" data-f="${r}" aria-pressed="false">${esc(REC_LABEL[r])} · ${recCounts[r]}</button>`).join('')
    + '<button type="button" data-f="sai" aria-pressed="false">Marcados para sair</button>';

  const jsUnits = kept_units.filter(u => !u.protected && u.rec !== 'fixed').map(u => ({
    id: u.id,
    name: u.name,
    g: u.group,
    rec: u.rec,
    needs: u.needs || [],
    paths: u.would_leave || [u.location],
    owned_skills: u.owned_skills || [],
  }));
  const jsFixed = kept_units.filter(u => u.protected || u.rec === 'fixed').map(u => u.name);
  const jsProposed = incompatible_items.map(i => ({ id: i.id, name: i.name, reason: i.reason, location: i.location }));

  const pl = summary.plugins;
  const ag = summary.agents;
  const sk = summary.skills;
  const mk = summary.marketplaces;
  const brk = summary.broken_links;
  const totalIncompat = counts.interference + counts.unnecessary_complexity;
  const statusEyebrow = executed
    ? 'Relatório da limpa · executada e verificada em disco'
    : totalIncompat === 0
      ? 'Prévia da limpa · nada incompatível para remover'
      : 'Prévia da limpa · aguarda uma única confirmação';

  const pendList = pending_notes.length
    ? pending_notes.map(p => `<li>${esc(p)}</li>`).join('')
    : '<li>Nenhuma ação manual fora do comando único de confirmação.</li>';

  const script = `(function(){
  var st={g:'all',v:'all',r:'all'};
  function apply(){
    var all=document.querySelectorAll('#itens .item'),shown=0;
    all.forEach(function(d){
      var ok=(st.g==='all'||d.dataset.g===st.g)&&(st.v==='all'||d.dataset.v===st.v)&&(st.r==='all'||d.dataset.r===st.r);
      d.hidden=!ok;if(ok)shown++;
    });
    document.querySelectorAll('#itens .grp').forEach(function(g){g.hidden=!g.querySelector('.item:not([hidden])')});
    var el=document.getElementById('shown');
    if(el)el.textContent='Mostrando '+shown+' de '+all.length+' itens';
  }
  document.querySelectorAll('#itens .switches').forEach(function(sw){
    sw.addEventListener('click',function(ev){
      var b=ev.target.closest('button');if(!b)return;
      st[sw.dataset.k]=b.dataset.f;
      sw.querySelectorAll('button').forEach(function(x){x.setAttribute('aria-pressed',String(x===b))});
      apply();
    });
  });
  apply();

  var N=${json_inline(WF_NODES)},E=${json_inline(WF_EDGES)};
  var g=document.getElementById('wfGraph'),svg=document.getElementById('wfLines'),panel=document.getElementById('wfPanel');
  if(g&&svg&&panel){
    E.forEach(function(p){
      var A=N[p[0]],B=N[p[1]],el=document.createElementNS('http://www.w3.org/2000/svg','path'),d;
      if(Math.abs(A.y-B.y)<5){var dir=B.x>A.x?1:-1;d='M'+(A.x+105*dir)+' '+A.y+' L'+(B.x-108*dir)+' '+B.y}
      else{var y1=A.y+38,y2=B.y-42,m=(y1+y2)/2;d='M'+A.x+' '+y1+' C'+A.x+' '+m+', '+B.x+' '+m+', '+B.x+' '+y2}
      el.setAttribute('d',d);el.dataset.a=p[0];el.dataset.b=p[1];svg.appendChild(el);
    });
    Object.keys(N).forEach(function(k){
      var v=N[k],b=document.createElement('button');
      b.type='button';b.className='wf-node';b.dataset.k=k;b.style.left=v.x+'px';b.style.top=v.y+'px';b.style.setProperty('--c',v.c);
      b.innerHTML='<span class="n">'+k+'</span><span><span class="t">'+v.t+'</span><br><span class="o">'+v.o+'</span></span>';
      b.onclick=function(){stop();select(k)};g.appendChild(b);
    });
  }
  function select(k){
    var v=N[k];if(!v||!panel)return;
    document.querySelectorAll('.wf-node').forEach(function(n){var on=n.dataset.k===k;n.classList.toggle('is-selected',on);n.setAttribute('aria-pressed',String(on))});
    panel.innerHTML='<p class="eyebrow" style="color:'+v.c+'">Passo '+k+' · '+v.who+'</p><h3>'+v.full+'</h3><p class="cmd">'+v.cmd+'</p><dl>'
      +'<dt>O que faz</dt><dd>'+v.faz+'</dd><dt>Entra</dt><dd>'+v.entra+'</dd><dt>Sai</dt><dd>'+v.sai+'</dd>'
      +(v.gate?'<dt>O que garante</dt><dd class="okk">'+v.gate+'</dd>':'')+'</dl>';
  }
  function stage(s){
    document.querySelectorAll('.wf-btn[data-stage]').forEach(function(b){b.classList.toggle('is-active',b.dataset.stage===s)});
    document.querySelectorAll('.wf-node').forEach(function(n){n.classList.toggle('is-dim',s!=='all'&&N[n.dataset.k].stage!==s)});
    document.querySelectorAll('.wf-stage').forEach(function(n){n.classList.toggle('is-dim',s!=='all'&&n.dataset.stage!==s)});
    if(svg)svg.querySelectorAll('path[data-a]').forEach(function(p){p.classList.toggle('is-dim',s!=='all'&&(N[p.dataset.a].stage!==s||N[p.dataset.b].stage!==s))});
    if(s!=='all'){var first=Object.keys(N).filter(function(k){return N[k].stage===s})[0];select(first)}
  }
  var timer=null,play=document.getElementById('wfPlay');
  function stop(){if(timer){clearInterval(timer);timer=null;if(play)play.textContent='Reproduzir'}}
  if(play)play.onclick=function(){
    if(timer){stop();return}
    var keys=Object.keys(N),i=0;stage('all');select(keys[0]);play.textContent='Parar';
    timer=setInterval(function(){i++;if(i>=keys.length){stop();return}select(keys[i])},1800);
  };
  document.querySelectorAll('.wf-btn[data-stage]').forEach(function(b){b.onclick=function(){stop();stage(b.dataset.stage)}});
  select('1');

  var PLAN=${json_inline(plan_code)},U=${json_inline(jsUnits)},OWN=${json_inline(shared_skill_owners)},SKP=${json_inline(shared_skill_paths)},FIXED=${json_inline(jsFixed)},PROP=${json_inline(jsProposed)};
  var LS='eos-setup-cleanup-'+PLAN,by={},dec={},kf={kg:'all',kr:'all'};
  U.forEach(function(u){by[u.id]=u;dec[u.id]=u.rec==='remove'?'remove':'keep'});
  try{if(typeof localStorage!=='undefined'){var sv=JSON.parse(localStorage.getItem(LS)||'{}');Object.keys(sv).forEach(function(k){if(k in dec&&(sv[k]==='keep'||sv[k]==='remove'))dec[k]=sv[k]})}}catch(err){}
  function $(id){return document.getElementById(id)}
  function save(){try{if(typeof localStorage!=='undefined')localStorage.setItem(LS,JSON.stringify(dec))}catch(err){}}
  function kapply(){
    var shown=0,all=0;
    document.querySelectorAll('#ficou .krow').forEach(function(r){
      all++;
      var ok=(kf.kg==='all'||r.dataset.g===kf.kg)&&(kf.kr==='all'||(kf.kr==='sai'?dec[r.dataset.id]==='remove':r.dataset.r===kf.kr));
      r.hidden=!ok;if(ok)shown++;
    });
    document.querySelectorAll('#ficou .kgrp').forEach(function(gr){gr.hidden=!gr.querySelector('.krow:not([hidden])')});
    if($('kshown'))$('kshown').textContent='Mostrando '+shown+' de '+all+' linhas';
  }
  function warnings(){
    var w=[];
    U.forEach(function(u){if(dec[u.id]==='keep')(u.needs||[]).forEach(function(n){if(dec[n]==='remove')w.push([u.id,n])})});
    return w;
  }
  function buildReply(){
    var rem=U.filter(function(u){return dec[u.id]==='remove'});
    var sharedOut=[];
    Object.keys(OWN).sort().forEach(function(s){
      if(OWN[s].length&&OWN[s].every(function(o){return dec[o]==='remove'})){
        sharedOut.push([s,(SKP[s]||[]).join(', ')]);
      }
    });
    var lines=['Confirmação única da limpa do EnterpriseOS','Código do plano: '+PLAN,''];
    var args=['eos setup cleanup --confirm '+PLAN];
    rem.forEach(function(u){args.push('--include '+u.id)});
    lines.push('Comando pronto: '+args.join(' '),'');
    lines.push('Exceções na proposta incompatível: nenhuma (para manter algum item proposto, acrescente --except <id-ou-motivo>).');
    if(rem.length||sharedOut.length){
      lines.push('','Itens mantidos marcados para remover junto ('+(rem.length+sharedOut.length)+'):');
      rem.forEach(function(u){
        var ps=(u.paths||[]).filter(function(p){
          return !Object.keys(OWN).some(function(s){return (SKP[s]||[]).indexOf(p)>=0&&!OWN[s].every(function(o){return dec[o]==='remove'})});
        });
        lines.push('- '+u.name+' ('+u.id+'): '+ps.join(', '));
      });
      sharedOut.forEach(function(sp){lines.push('- '+sp[0]+': '+sp[1])});
    }else{
      lines.push('','Itens mantidos marcados para remover junto: nenhum.');
    }
    var keptNames=U.filter(function(u){return dec[u.id]==='keep'}).map(function(u){return u.name}).concat(FIXED);
    lines.push('','Fica: '+(keptNames.length?keptNames.join(', '):'nenhum')+'.');
    return {text:lines.join('\\n'),extraCount:rem.length+sharedOut.length,hasWork:PROP.length+rem.length+sharedOut.length>0};
  }
  function render(){
    var nr=0,nk=0,w=warnings();
    document.querySelectorAll('#ficou .krow').forEach(function(r){
      var id=r.dataset.id;if(!(id in dec))return;
      r.dataset.d=dec[id];dec[id]==='remove'?nr++:nk++;
      r.querySelectorAll('.dec button').forEach(function(b){b.setAttribute('aria-pressed',String(b.dataset.d===dec[id]))});
      var el=r.querySelector('.kwarn');if(el){el.hidden=true;el.textContent=''}
    });
    var wt={};w.forEach(function(x){(wt[x[1]]=wt[x[1]]||[]).push(by[x[0]].name)});
    function listNames(a){return a.length<2?a.join(''):a.slice(0,-1).join(', ')+' e '+a[a.length-1]}
    Object.keys(wt).forEach(function(t){
      var el=document.querySelector('#ficou .krow[data-id="'+t+'"] .kwarn'),n=wt[t];
      if(el){el.hidden=false;el.textContent='Atenção: '+listNames(n)+', que você mantém, '+(n.length===1?'depende':'dependem')+' deste item ('+by[t].name+').'}
    });
    var rep=buildReply();
    var tally=nk+(nk===1?' linha fica':' linhas ficam')+' · '+nr+(nr===1?' marcada para sair':' marcadas para sair');
    if($('ktally'))$('ktally').textContent=tally;
    if($('ptally'))$('ptally').textContent='Plano '+PLAN.slice(0,12)+' · '+PROP.length+' incompatíveis + '+rep.extraCount+' incluídos';
    if($('ptext'))$('ptext').value=rep.text;
    if($('pcopy'))$('pcopy').disabled=!rep.hasWork;
    var pw=$('pwarn');
    if(pw){
      pw.hidden=!w.length;
      pw.textContent=w.length?'Atenção: '+Object.keys(wt).map(function(t){var n=wt[t];return listNames(n)+(n.length===1?' fica, mas depende de ':' ficam, mas dependem de ')+by[t].name+', marcado para sair'}).join('; ')+'.':'';
    }
    if(kf.kr==='sai')kapply();
  }
  var sec=$('ficou');
  if(sec)sec.addEventListener('click',function(ev){
    var b=ev.target.closest('button');if(!b)return;
    if(b.dataset.d){dec[b.closest('.krow').dataset.id]=b.dataset.d;save();render()}
    else if(b.dataset.bulk){U.forEach(function(u){if(u.g===b.dataset.g)dec[u.id]=b.dataset.bulk});save();render()}
    else if(b.dataset.f){kf[b.parentNode.dataset.k]=b.dataset.f;b.parentNode.querySelectorAll('button').forEach(function(x){x.setAttribute('aria-pressed',String(x===b))});kapply()}
  });
  if($('preset'))$('preset').onclick=function(){U.forEach(function(u){dec[u.id]=u.rec==='remove'?'remove':'keep'});save();render()};
  if($('pcopy'))$('pcopy').onclick=function(){
    var b=this,t=$('ptext');
    function ok(){b.textContent='Copiado';setTimeout(function(){b.textContent='Copiar resposta'},1600)}
    if(typeof navigator!=='undefined'&&navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t.value).then(ok)}
  };
  kapply();render();
})();`;

  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Limpa das ferramentas de IA neste computador</title>
<style>${CSS}</style></head><body>
<nav id="nav" aria-label="Seções do relatório"><div class="wrap navrow">
<a href="#top" class="logo"><svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#102038"/><path d="M9 11h14M9 16h9M9 21h5" fill="none" stroke="#97ecd1" stroke-width="2" stroke-linecap="round"/><circle cx="22" cy="20" r="3.2" fill="#5eecbd"/></svg>Limpa das ferramentas de IA</a>
<div id="nav-links" style="display:contents"><a href="#veredito">Veredito</a><a href="#itens">${executed ? 'O que saiu' : 'O que vai sair'}</a><a href="#ficou">O que fica</a><a href="#prompt">Resposta pronta</a><a href="#caminho">Caminho</a><a href="#pendencias">Pendências</a></div>
</div></nav>
<main id="top">
<header><div class="hero"><div>
<p class="eyebrow">${esc(statusEyebrow)}</p>
<h1 class="report-title">Limpa das ferramentas de IA <span class="report-underline">neste computador</span></h1>
<p class="lead">Inventário completo do perfil e dos projetos registrados, origem comprovada de cada item, veredito único e ação reversível com backup e manifesto. Código do plano: <code>${esc(plan_code.slice(0, 12))}</code>.</p>
<div class="cta"><a href="#itens">Ver ${totalIncompat} ${totalIncompat === 1 ? 'item incompatível' : 'itens incompatíveis'} <span aria-hidden="true">↓</span></a><a href="#ficou">O que fica, e por quê</a></div>
</div>
<aside class="story" aria-label="Antes e depois"><div class="story-head"><p class="eyebrow">Todas as ferramentas</p><span class="story-cols">Antes → Depois · Redução</span></div>
<div class="story-stat"><div class="story-main"><span class="story-name">Plugins</span><span class="story-nums"><span class="b4">${fmt_num(pl.before)}</span><span aria-hidden="true" class="arr">→</span><span class="af">${fmt_num(pl.after)}</span><span class="cut">−${pl.reduction_pct}% · −${fmt_num(pl.removed)}</span></span></div><p class="story-sub">${esc(pl.detail)}</p></div>
<div class="story-stat"><div class="story-main"><span class="story-name">Agents</span><span class="story-nums"><span class="b4">${fmt_num(ag.before)}</span><span aria-hidden="true" class="arr">→</span><span class="af">${fmt_num(ag.after)}</span><span class="cut">−${ag.reduction_pct}% · −${fmt_num(ag.removed)}</span></span></div><p class="story-sub">${esc(ag.detail)}</p></div>
<div class="story-stat"><div class="story-main"><span class="story-name">Skills</span><span class="story-nums"><span class="b4">${fmt_num(sk.before)}</span><span aria-hidden="true" class="arr">→</span><span class="af">${fmt_num(sk.after)}</span><span class="cut">−${sk.reduction_pct}% · −${fmt_num(sk.removed)}</span></span></div><p class="story-sub">${esc(sk.detail)}</p></div>
<div class="story-foot">
<div class="story-row"><span>Lojas de plugins em todas as ferramentas</span><b>${fmt_num(mk.before)} → ${fmt_num(mk.after)} (−${mk.reduction_pct}%)</b></div>
<div class="story-row"><span>Espaço ${executed ? 'movido ao backup' : 'proposto na limpa'}</span><b>${esc(format_bytes(sizes.total_proposed))}</b></div>
<div class="story-row"><span>Atalhos quebrados nas pastas de skills</span><b>${fmt_num(brk.before)} → ${fmt_num(brk.after)}</b></div>
</div>
<a href="#caminho">Ver como a limpa funciona →</a></aside></div>
<div class="metrics">
<div class="metric"><b>${fmt_num(totalIncompat)}</b><small>itens incompatíveis (${esc(format_bytes(sizes.total_proposed))})</small></div>
<div class="metric"><b>${fmt_num(counts.interference)}</b><small>de interferência (${esc(format_bytes(sizes.interference))})</small></div>
<div class="metric"><b>${fmt_num(counts.unnecessary_complexity)}</b><small>de complexidade desnecessária (${esc(format_bytes(sizes.unnecessary_complexity))})</small></div>
<div class="metric"><b>${fmt_num(counts.compatible)}</b><small>compatíveis mantidos (${esc(format_bytes(sizes.compatible))})</small></div>
</div></header>

<section id="veredito" class="section"><p class="eyebrow">O veredito</p>
<h2>O que é incompatível, o tamanho por veredito e o que fica</h2>
<p class="intro">Cada item recebeu um único veredito. Quando mais de um motivo se aplica, prevalece o de interferência e os demais aparecem registrados na linha.</p>
<div class="grid three">
<article class="cell bad"><span class="badge risk-p1">Interferência</span><h3>${fmt_num(counts.interference)} itens (${esc(format_bytes(sizes.interference))})</h3><p>Substituídos pelo EnterpriseOS, com script em toda sessão, em versão duplicada ou com sobreposição comprovada.</p></article>
<article class="cell warn"><span class="badge risk-p2">Complexidade desnecessária</span><h3>${fmt_num(counts.unnecessary_complexity)} itens (${esc(format_bytes(sizes.unnecessary_complexity))})</h3><p>Desligados mas instalados, sem uso no prazo, quebrados, de ferramentas ausentes, sobras ou cópias antigas.</p></article>
<article class="cell green"><span class="badge ok">Compatível</span><h3>${fmt_num(counts.compatible)} itens (${esc(format_bytes(sizes.compatible))})</h3><p>Explicados um a um em ${kept_units.length} ${kept_units.length === 1 ? 'linha' : 'linhas'}, com escopo, uso medido e opção de incluir na limpa.</p><a href="#ficou">Ver o que fica →</a></article>
</div></section>

<section id="itens" class="section"><p class="eyebrow">${executed ? 'Tudo o que saiu' : 'Proposta de remoção'}</p>
<h2>${fmt_num(incompatible_items.length)} ${incompatible_items.length === 1 ? 'item proposto' : 'itens propostos'}</h2>
<p class="intro">Abra cada linha para conferir onde está, de onde veio, por que é incompatível, a ação exata e como restaurar.</p>
<div class="filters">
<div class="frow"><span class="eyebrow">Grupo</span><div class="switches" data-k="g" role="group" aria-label="Filtrar por grupo">${gSwitch}</div></div>
<div class="frow"><span class="eyebrow">Veredito</span><div class="switches" data-k="v" role="group" aria-label="Filtrar por veredito">${vSwitch}</div></div>
<div class="frow"><span class="eyebrow">Motivo</span><div class="switches" data-k="r" role="group" aria-label="Filtrar por motivo">${rSwitch}</div><span class="count" id="shown" aria-live="polite"></span></div>
</div>
${groupsHtml}
</section>

<section id="ficou" class="section"><p class="eyebrow">Compatível</p>
<h2>O que fica, e por quê</h2>
<p class="intro">${kept_units.length} ${kept_units.length === 1 ? 'unidade mantida' : 'unidades mantidas'}. Marque Remover em qualquer item não protegido se quiser incluí-lo na mesma confirmação única.</p>
<p class="notes"><b>Regra da sugestão.</b> Sugere manter o que teve uso registrado nos últimos 90 dias, o que foi instalado há pouco tempo (menos de 30 dias para terceiros ou menos de 90 dias para itens pessoais) e aquilo de que um item mantido depende. Sugere remover o que está parado há 90 dias ou mais (ou item de terceiros nunca usado há 30 dias ou mais). Onde a ferramenta não registra uso, a sugestão é "Você decide". Uso de cópia de projeto com o mesmo nome não conta para o item global, e disparo de três ou mais skills no mesmo minuto sem conversa guardada aparece como teste em lote e não conta como uso.</p>
<div class="filters">
<div class="frow"><span class="eyebrow">Grupo</span><div class="switches" data-k="kg" role="group" aria-label="Filtrar mantidos por grupo">${kgSwitch}</div></div>
<div class="frow"><span class="eyebrow">Sugestão</span><div class="switches" data-k="kr" role="group" aria-label="Filtrar mantidos por sugestão">${krSwitch}</div><span class="count" id="kshown" aria-live="polite"></span></div>
<div class="frow"><span class="eyebrow">Decisão</span><span class="ktally" id="ktally" aria-live="polite"></span><a href="#prompt">Ir para a resposta pronta →</a></div>
</div>
${keptGroupsHtml}
</section>

<section id="prompt" class="section"><p class="eyebrow">Permissão única</p>
<h2>Resposta pronta para copiar</h2>
<p class="intro">Esta página é 100% local: não executa comandos nem faz chamadas de rede. As marcas acima apenas montam o texto e o comando de confirmação única.</p>
<div class="pbar"><span class="ktally" id="ptally" aria-live="polite"></span><span class="switches"><button type="button" id="pcopy" class="primary">Copiar resposta</button><button type="button" id="preset">Voltar às sugestões</button></span></div>
<div class="pwarn" id="pwarn" hidden></div>
<textarea id="ptext" readonly spellcheck="false" aria-label="Texto da confirmação única"></textarea>
</section>

<section id="caminho" class="section"><p class="eyebrow">O caminho da limpa</p>
<h2>Como o eos setup analisa e limpa com segurança</h2>
<div class="legend"><span><span class="sw" style="background:#047857"></span>Script determinístico</span><span><span class="sw" style="background:#b45309"></span>Script + avaliação citada</span><span><span class="sw" style="background:#4338ca"></span>Permissão única da pessoa</span></div>
<div class="wf-shell"><div class="wf-bar">
<button id="wfPlay" class="wf-btn" type="button">Reproduzir</button>
<button class="wf-btn is-active" data-stage="all" type="button">Visão completa</button>
<button class="wf-btn" data-stage="1" type="button">1 · Levantar</button>
<button class="wf-btn" data-stage="2" type="button">2 · Julgar</button>
<button class="wf-btn" data-stage="3" type="button">3 · Executar</button></div>
<div class="wf-content"><div class="wf-scroll"><div class="wf-graph" id="wfGraph">
<svg id="wfLines" viewBox="0 0 780 470" aria-hidden="true"><defs><marker id="wfA" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#94a3b8"/></marker></defs></svg>
<p class="wf-stage" data-stage="1" style="left:130px;top:22px"><b>1 · Levantar</b></p>
<p class="wf-stage" data-stage="2" style="left:130px;top:242px"><b>2 · Julgar</b>Veredito único e dependências.</p>
<p class="wf-stage" data-stage="3" style="left:130px;top:392px"><b>3 · Executar</b>Permissão única e backup.</p>
</div></div>
<aside class="wf-panel" id="wfPanel" aria-live="polite"></aside></div></div>
</section>

<section id="pendencias" class="section"><p class="eyebrow">Observações</p>
<h2>O que depende da sua conta ou de sessões abertas</h2>
<ol class="kv">${pendList}</ol>
</section>
<footer class="foot">Relatório local do EnterpriseOS · fora de repositórios e sem recursos externos. <a href="#top">Voltar ao início</a></footer>
</main>
<script>${script}</script></body></html>\n`;
}
