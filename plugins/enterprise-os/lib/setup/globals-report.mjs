const esc = value => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const HOST_META = {
  claude: { label: 'Claude Code', cls: 'c' },
  codex: { label: 'Codex', cls: 'x' },
  antigravity: { label: 'Antigravity', cls: 'g' },
};

const CSS = `
:root{--c:#b4532a;--x:#2c4a8a;--g:#2f6b4f;--ink:#1d1b18;--mut:#625c53;--line:#ddd5c8;--bg:#faf7f1}
*{box-sizing:border-box}
html{scroll-behavior:smooth;scroll-padding-top:20px}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
body{margin:0;background:var(--bg);color:var(--ink);font:17px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
.w{max-width:1180px;margin:auto;padding:0 28px}
h1{font:500 clamp(34px,5.2vw,60px)/1.06 Charter,Georgia,serif;letter-spacing:-.025em;margin:56px 0 18px;max-width:19ch;text-wrap:balance;overflow-wrap:anywhere}
.lead{font-size:19px;max-width:65ch;color:#3c3832;margin:0 0 38px;overflow-wrap:anywhere}
h2.t{font:500 30px/1.16 Charter,Georgia,serif;margin:60px 0 10px;overflow-wrap:anywhere}
.sub{color:var(--mut);margin:0 0 20px;max-width:68ch;overflow-wrap:anywhere}
table.m{width:100%;border-collapse:collapse}
.m thead th{text-align:left;font-size:15px;padding:10px 12px;border-bottom:2px solid var(--ink)}
.m thead th.c{color:var(--c)}.m thead th.x{color:var(--x)}.m thead th.g{color:var(--g)}
.m tbody th{text-align:left;font-weight:600;padding:12px;border-bottom:1px solid var(--line);overflow-wrap:anywhere}
.m small{display:block;font-weight:400;color:var(--mut);font-size:14px}
.m td{padding:8px 12px;border-bottom:1px solid var(--line);width:18%}
.m td>*{display:inline-block;padding:3px 11px;border-radius:5px;font-size:15px;color:inherit}
.y{background:#e4ebdf}.n{color:var(--mut)!important;border:1px dashed #a89f92}.p{background:#f6e7bf}.o{background:#f4cdbd;font-weight:650}
.m a{text-decoration:underline;text-underline-offset:3px}
.cf{border-top:1px solid var(--line);padding:22px 0}
.cf h3{margin:0 0 12px;font-size:19px;overflow-wrap:anywhere}
.cf p{margin:12px 0 0;color:#3c3832;overflow-wrap:anywhere}
.tag{display:inline-block;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;padding:2px 8px;border-radius:999px;margin-left:8px;vertical-align:middle}
.tag.decided{background:#e4ebdf;color:#1f5138}
.tag.pending{background:#f6e7bf;color:#7c4d08}
.two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:16px}
.two a,.card{color:inherit;text-decoration:none;background:#fff;border:1px solid var(--line);padding:16px 18px;border-radius:8px;overflow-wrap:anywhere}
.two a:hover{border-color:var(--ink)}
.two span,.card .k{display:block;font-weight:650;font-size:14px;margin-bottom:5px}
.two .c span,.card.c .k{color:var(--c)}.two .x span,.card.x .k{color:var(--x)}.two .g span,.card.g .k{color:var(--g)}
.cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin:18px 0}
.card b{font-size:22px;font-variant-numeric:tabular-nums}
pre.blk{background:#fff;border:1px solid var(--line);border-radius:8px;padding:14px 16px;overflow-x:auto;font:13.5px/1.55 ui-monospace,Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere;margin:12px 0}
.cmdbox{background:#1d1b18;color:#faf7f1;border-radius:8px;padding:14px 18px;font:14px/1.5 ui-monospace,Menlo,monospace;overflow-wrap:anywhere;margin:16px 0}
.read{display:grid;grid-template-columns:250px minmax(0,1fr);gap:42px;margin-top:26px;padding-bottom:80px}
nav{position:sticky;top:20px;align-self:start;display:grid;gap:4px}
nav a{color:inherit;text-decoration:none;padding:8px 12px;border-left:4px solid;border-radius:0 6px 6px 0;overflow-wrap:anywhere}
nav a:hover{background:#efe9dd}
nav b{display:block;font-size:14px;line-height:1.35;color:var(--ink)}
nav small{color:var(--mut);font-size:13px}
nav .c{border-color:var(--c)}nav .x{border-color:var(--x)}nav .g{border-color:var(--g)}
.file{margin-bottom:68px}
.file header{border-bottom:3px solid;padding-bottom:10px;margin-bottom:22px}
.file header span{font-weight:650;font-size:15px}
.file.c header{border-color:var(--c)}.file.c header span{color:var(--c)}
.file.x header{border-color:var(--x)}.file.x header span{color:var(--x)}
.file.g header{border-color:var(--g)}.file.g header span{color:var(--g)}
.file h2{font:600 22px/1.3 ui-monospace,Menlo,monospace;margin:2px 0;overflow-wrap:anywhere}
article{margin:0 0 32px;padding:4px 0}
article:target{background:#fff3cf;box-shadow:0 0 0 12px #fff3cf;border-radius:3px}
article h3{font-size:19px;line-height:1.3;margin:0 0 8px;overflow-wrap:anywhere}
.pt{font:18.5px/1.5 Charter,Georgia,serif;margin:0 0 11px;max-width:66ch;overflow-wrap:anywhere}
.orig{font-size:15px;line-height:1.6;color:#4b463e;border-left:1px solid #c9bfae;padding-left:18px;overflow-wrap:anywhere;max-width:80ch;white-space:pre-wrap}
code{font:.88em ui-monospace,Menlo,monospace;background:#efe9dd;padding:1px 4px;border-radius:3px;overflow-wrap:anywhere}
.orig.off{display:none}
button{font:inherit;font-size:15px;padding:8px 14px;border:1px solid var(--ink);background:#fff;border-radius:6px;cursor:pointer;color:inherit}
a:focus-visible,button:focus-visible{outline:3px solid #d99a2b;outline-offset:2px}
@media(max-width:800px){.w{padding:0 16px}.read{grid-template-columns:minmax(0,1fr);gap:26px}nav{position:static}.two,.cards{grid-template-columns:minmax(0,1fr)}.m thead{display:none}.m tr{display:block;padding:12px 0;border-bottom:1px solid var(--line)}.m tbody th,.m td{display:block;width:auto;border:0;padding:4px 0}.m td:before{content:attr(data-l);display:inline-block;width:118px;color:var(--mut);font-size:15px}h1{margin-top:32px}}
`;

function render_cell(cell, hostLabel) {
  if (!cell || cell.status === 'missing') {
    return `<td data-l="${esc(hostLabel)}"><span class="n">Falta</span></td>`;
  }
  const cls = cell.status === 'contrary' ? 'o' : cell.status === 'partial' ? 'p' : 'y';
  const label = cell.status === 'contrary' ? 'Contrário' : cell.status === 'partial' ? 'Em parte' : 'Tem';
  const href = cell.anchor ? `#${esc(cell.anchor)}` : '#leitura';
  return `<td data-l="${esc(hostLabel)}"><a class="${cls}" href="${href}">${label}</a></td>`;
}

export function render_globals_html(analysis) {
  const {
    plan_code,
    hosts,
    files,
    matrix,
    contradictions,
    proposed_rules_md,
    absorbed_rule_files,
  } = analysis;

  const totalBefore = hosts.reduce((s, h) => s + h.words_before, 0);
  const totalAfter = hosts.reduce((s, h) => s + h.words_after, 0);
  const hasDivergence = contradictions.length > 0 || matrix.some(row => {
    const vals = hosts.map(h => row.cells[h.host]?.status || 'missing');
    return vals.some(v => v === 'contrary' || v !== vals[0]);
  });

  const hostCountWord = hosts.length === 3 ? 'Suas três IAs' : 'Suas IAs';
  const heading = hasDivergence
    ? `${hostCountWord} não leem as mesmas regras`
    : `${hostCountWord} estão alinhadas nas regras globais`;

  const lead = `Foram analisados ${files.length} ${files.length === 1 ? 'arquivo' : 'arquivos'} (${totalBefore.toLocaleString('pt-BR')} palavras atuais → ${totalAfter.toLocaleString('pt-BR')} palavras após alinhar os blocos). `
    + (contradictions.length
      ? `Há ${contradictions.length} ${contradictions.length === 1 ? 'contradição identificada' : 'contradições identificadas'} entre arquivos.`
      : 'Nenhuma contradição direta encontrada entre os arquivos.');

  const headCols = hosts.map(h => {
    const m = HOST_META[h.host] || { label: h.host, cls: 'c' };
    return `<th class="${m.cls}">${esc(m.label)}</th>`;
  }).join('');

  const matrixRows = matrix.map(row => {
    const note = row.note ? `<small>${esc(row.note)}</small>` : '';
    const cells = hosts.map(h => render_cell(row.cells[h.host], (HOST_META[h.host] || { label: h.host }).label)).join('');
    return `<tr><th scope="row">${esc(row.title)}${note}</th>${cells}</tr>`;
  }).join('');

  const contraHtml = contradictions.length
    ? contradictions.map(c => {
      const badge = c.resolved
        ? '<span class="tag decided">Resolvida na proposta</span>'
        : '<span class="tag pending">Mantida para sua decisão</span>';
      const leftCls = (HOST_META[c.left.host] || { cls: 'c' }).cls;
      const rightCls = (HOST_META[c.right.host] || { cls: 'x' }).cls;
      return `<div class="cf"><h3>${esc(c.title)}${badge}</h3>`
        + `<div class="two"><a class="${leftCls}" href="#${esc(c.left.anchor)}"><span>${esc(c.left.label)}</span><q>${esc(c.left.quote)}</q></a>`
        + `<a class="${rightCls}" href="#${esc(c.right.anchor)}"><span>${esc(c.right.label)}</span><q>${esc(c.right.quote)}</q></a></div>`
        + `<p>${esc(c.explanation)}</p></div>`;
    }).join('')
    : '<p class="sub">Nenhuma contradição entre as instruções globais atuais.</p>';

  const wordCards = hosts.map(h => {
    const m = HOST_META[h.host] || { label: h.host, cls: 'c' };
    return `<div class="card ${m.cls}"><span class="k">${esc(m.label)} · ${esc(h.rel_path)}</span>`
      + `<b>${h.words_before.toLocaleString('pt-BR')} → ${h.words_after.toLocaleString('pt-BR')} palavras</b>`
      + `<p class="sub" style="margin:6px 0 0">Estado atual do bloco: <code>${esc(h.status)}</code>${h.replaced_sections.length ? ` · ${h.replaced_sections.length} trecho(s) antigo(s) substituído(s)` : ''}</p></div>`;
  }).join('');

  const editedHosts = hosts.filter(h => h.status === 'edited');
  const editedDiffHtml = editedHosts.length
    ? editedHosts.map(h => {
      const m = HOST_META[h.host] || { label: h.host, cls: 'c' };
      const curBlk = [h.current_eos_block, h.current_personal_block].filter(Boolean).join('\n\n') || '(bloco removido à mão)';
      const propBlk = [h.eos_block, h.personal_block].filter(Boolean).join('\n\n');
      return `<div class="cf"><h3>Edição manual detectada em ${esc(m.label)} (<code>${esc(h.rel_path)}</code>)</h3>`
        + `<p class="sub">A atualização automática foi pausada para preservar sua edição. Abaixo está a diferença entre o bloco atual em disco e o bloco proposto; confirme apenas se quiser substituir.</p>`
        + `<div class="two"><div><strong>Em disco (editado à mão)</strong><pre class="blk">${esc(curBlk)}</pre></div>`
        + `<div><strong>Proposto pelo setup</strong><pre class="blk">${esc(propBlk)}</pre></div></div></div>`;
    }).join('')
    : '';

  const sampleHost = hosts[0];
  const sampleEos = sampleHost ? sampleHost.eos_block : '';
  const samplePersonal = sampleHost?.personal_block || '';
  const escapedAbsorbed = absorbed_rule_files.map(esc).join(', ');
  const migrationBox = proposed_rules_md
    ? `<h3>Consolidação inicial proposta para <code>~/.enterprise-os/rules.md</code></h3>`
      + `<p class="sub">Criado apenas após sua confirmação única, reunindo sem repetição as regras pessoais encontradas${absorbed_rule_files.length ? ` e arquivando no backup: ${escapedAbsorbed}` : ''}.</p>`
      + `<pre class="blk">${esc(proposed_rules_md)}</pre>`
    : samplePersonal
      ? `<h3>Bloco pessoal lido de <code>~/.enterprise-os/rules.md</code>${absorbed_rule_files.length ? ` (arquivando no backup: ${escapedAbsorbed})` : ''}</h3><pre class="blk">${esc(samplePersonal)}</pre>`
      : `<p class="sub">Nenhum arquivo <code>~/.enterprise-os/rules.md</code> nem regras pessoais para migrar: apenas o bloco enxuto do EnterpriseOS será gravado.</p>`;

  const navLinks = files.map(f => {
    const m = HOST_META[f.host] || { cls: 'c' };
    return `<a class="${m.cls}" href="#${esc(f.id)}"><b>${esc(f.rel_path)}</b><small>${f.words.toLocaleString('pt-BR')} palavras</small></a>`;
  }).join('');

  const fileSections = files.map(f => {
    const m = HOST_META[f.host] || { label: f.host, cls: 'c' };
    const articles = f.sections.map(sec =>
      `<article id="${esc(sec.anchor)}"><h3>${esc(sec.heading)}</h3><p class="pt">${esc(sec.summary)}</p><div class="orig">${esc(sec.body)}</div></article>`,
    ).join('');
    return `<section class="file ${m.cls}" id="${esc(f.id)}"><header><span>${esc(m.label)}</span><h2>${esc(f.rel_path)}</h2></header>${articles}</section>`;
  }).join('');

  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>O que cada IA lê sobre você</title><style>${CSS}</style></head><body><div class="w">
<h1>${esc(heading)}</h1>
<p class="lead">${esc(lead)}</p>
<table class="m"><thead><tr><th>Regra</th>${headCols}</tr></thead><tbody>${matrixRows}</tbody></table>
<p class="sub" style="margin-top:14px">Clique em "Tem", "Em parte" ou "Contrário" para ir ao trecho exato. "Falta" indica ausência no arquivo global daquela ferramenta.</p>

<h2 class="t">Onde elas se contradizem</h2>
${contraHtml}

<h2 class="t">O que o setup propõe gravar</h2>
<p class="sub">Um bloco enxuto da versão instalada do EnterpriseOS (até 250 palavras, sem ordem de abrir DAG ou gerar HTML) e um único bloco pessoal compartilhado. Tudo fora dos blocos e qualquer contradição não decidida permanecem intactos.</p>
<div class="cards">${wordCards}</div>
${editedDiffHtml}
<h3>Bloco do EnterpriseOS (${sampleHost ? sampleHost.eos_words : 0} palavras)</h3>
<pre class="blk">${esc(sampleEos)}</pre>
${migrationBox}
<p class="sub" style="margin-top:14px">Confirmação única (com backup automático e reversão por <code>eos setup globals --restore &lt;backup&gt;</code>):</p>
<div class="cmdbox">eos setup globals --confirm ${esc(plan_code)}</div>

<h2 class="t" id="leitura">O texto completo</h2>
<p class="sub">Em destaque, o resumo em português de cada seção. Abaixo, o texto original como está hoje em disco.</p>
<button type="button" id="b" aria-pressed="false">Mostrar só os resumos</button>
<div class="read"><nav aria-label="Arquivos">${navLinks}</nav><main>${fileSections}</main></div>
</div>
<script>const b=document.getElementById('b');function s(h){document.querySelectorAll('.orig').forEach(o=>o.classList.toggle('off',h));b.setAttribute('aria-pressed',String(h));b.textContent=h?'Mostrar o texto original':'Mostrar só os resumos'}if(b)b.onclick=()=>s(b.getAttribute('aria-pressed')!=='true')</script></body></html>\n`;
}
