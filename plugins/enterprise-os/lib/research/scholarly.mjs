import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { EosError } from '../git.mjs';

async function request(base, params, headers = {}) {
  const response = await fetch(base + '?' + new URLSearchParams(params), {
    signal: AbortSignal.timeout(15000), redirect: 'error', headers,
  });
  if (!response.ok) throw new Error('http_' + response.status);
  return response;
}

const tags = (body, tag) => [...body.matchAll(new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + tag + '>', 'g'))].map(m => m[1]);
function content(body, tag) {
  return tags(body, tag).join(' ').replace(/<[^>]*>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&amp;', '&').replace(/\s+/g, ' ').trim() || null;
}

async function arxiv(query, limit) {
  const response = await request('https://export.arxiv.org/api/query', { search_query: 'all:' + query, max_results: limit });
  const xml = await response.text();
  if (!xml.includes('</feed>')) throw new Error('invalid_response');
  return tags(xml, 'entry').map(item => {
    const id = content(item, 'id')?.split('/abs/')[1];
    return { id, arxiv_id: id, url: 'https://arxiv.org/abs/' + id, title: content(item, 'title'),
      authors: tags(item, 'author').map(a => content(a, 'name')), abstract: content(item, 'summary'),
      publication_date: content(item, 'published')?.slice(0, 10), doi: content(item, 'arxiv:doi'),
      categories: [...item.matchAll(/<category\s+term="([^"]+)"/g)].map(m => m[1]), pdf_url: 'https://arxiv.org/pdf/' + id };
  });
}

async function pubmed(query, limit, keys) {
  const base = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils/';
  const params = { db: 'pubmed', retmode: 'json', tool: 'enterprise-os' };
  if (keys && process.env.PUBMED_EMAIL) params.email = process.env.PUBMED_EMAIL;
  if (keys && process.env.NCBI_API_KEY) params.api_key = process.env.NCBI_API_KEY;
  const result = await (await request(base + 'esearch.fcgi', { ...params, term: query, retmax: limit })).json();
  const ids = result.esearchresult.idlist;
  if (!ids.length) return [];
  const id = ids.join(',');
  await delay(350);
  const summaries = (await (await request(base + 'esummary.fcgi', { ...params, id })).json()).result;
  await delay(350);
  const body = await (await request(base + 'efetch.fcgi', { ...params, id, retmode: 'xml', rettype: 'abstract' })).text();
  const abstracts = new Map(tags(body, 'PubmedArticle').map(a => [content(a, 'PMID'), content(a, 'AbstractText')]));
  return ids.map(id => {
    const paper = summaries[id];
    return { id, pmid: id, title: paper.title, url: 'https://pubmed.ncbi.nlm.nih.gov/' + id + '/',
      authors: paper.authors?.map(a => a.name), journal: paper.fulljournalname, publication_date: paper.pubdate,
      abstract: abstracts.get(id) ?? null, doi: paper.articleids?.find(row => row.idtype === 'doi')?.value };
  });
}

async function semantic_scholar(query, limit, keys) {
  const fields = 'title,url,authors,abstract,year,publicationDate,citationCount,influentialCitationCount,openAccessPdf,externalIds';
  const headers = keys && process.env.SEMANTIC_SCHOLAR_API_KEY ? { 'x-api-key': process.env.SEMANTIC_SCHOLAR_API_KEY } : {};
  const response = await request('https://api.semanticscholar.org/graph/v1/paper/search', { query, limit, fields }, headers);
  return (await response.json()).data.map(p => ({
    id: p.paperId, paper_id: p.paperId, title: p.title, authors: p.authors?.map(a => a.name), url: p.url,
    abstract: p.abstract, publication_date: p.publicationDate ?? p.year?.toString(), year: p.year, citation_count: p.citationCount,
    influential_citation_count: p.influentialCitationCount, pdf_url: p.openAccessPdf?.url, doi: p.externalIds?.DOI,
  }));
}

export async function search(args) {
  const providers = { arxiv, pubmed, semantic_scholar };
  const flag = { type: 'boolean' };
  let values;
  try {
    ({ values } = parseArgs({ args, options: {
      query: { type: 'string' }, adapter: { type: 'string', multiple: true }, 'max-results': { type: 'string' },
      'check-signal': flag, 'use-keys': flag, online: flag,
    } }));
  } catch (error) { throw new EosError('invalid_arguments', error.message); }
  const query = values.query?.trim();
  const limit = Number(values['max-results'] ?? 5);
  const adapters = [...new Set(values.adapter ?? Object.keys(providers))];
  if (!query || !Number.isInteger(limit) || limit < 1 || limit > 100 || adapters.some(a => !Object.hasOwn(providers, a))) {
    throw new EosError('invalid_arguments', 'Informe uma pergunta, uma base conhecida e um limite de 1 a 100.');
  }
  const signal = /\b(papers?|arxiv|pubmed|scholar|doi|academic|systematic review|meta.analysis|studies|peer.reviewed|artigos?|estudos?|revisão sistemática|literatura|acadêmic[ao]s?)\b/i.test(query);
  const online = Boolean(values.online && (!values['check-signal'] || signal));
  const papers = new Map();
  const gaps = [];
  if (online) for (const name of adapters) {
    try {
      const rows = await providers[name](query, limit, values['use-keys']);
      if (!rows.length) gaps.push({ provider: name, reason: 'no_results' });
      for (const row of rows) {
        if (!row.id || !row.title) throw new Error('invalid_response');
        const key = row.doi?.toLowerCase() || name + ':' + row.id;
        const paper = papers.get(key);
        if (!paper) papers.set(key, { ...row, source: name, providers: [name] });
        else {
          if (!paper.providers.includes(name)) paper.providers.push(name);
          for (const [field, value] of Object.entries(row)) paper[field] ??= value;
        }
      }
    } catch (error) {
      const reason = /^http_\d+$/.test(error.message) ? error.message : error.name === 'TimeoutError' ? 'timeout' : 'unavailable';
      gaps.push({ provider: name, reason });
    }
  }
  const results = [...papers.values()].sort((a, b) => (b.citation_count ?? 0) - (a.citation_count ?? 0));
  if (online && !results.length) process.exitCode = 1;
  return { signal, online, adapters, results, gaps };
}
