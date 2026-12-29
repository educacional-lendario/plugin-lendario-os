# Search and evidence

## Before planning a wave

Read the current question, stop criteria, trust boundaries and the strongest alternative. For an applicable domain designate up to three mandatory sources in `brief.json`. Set `required_source` on each question to its exact public URL. For a descriptive name also supply `required_url`, for example `{"required_source":"Official limits","required_url":"https://example.org/limits"}`. If the source is still unknown, keep the topic in the question until you can identify a source. The planner includes the requirements in the prompt and records `mandatory_additions`. Examples follow.

- Distributed software: consistency under partition, observability standards, deployment conventions. Security: applicable threat models and vendor advisories.
- AI assistance: empirical productivity, cognitive offloading, substitution. Model comparisons: task-level benchmarks, evaluation protocol, contamination and cost. Repositories: maintained releases, licence, issue and contribution history, architectural evidence.
- Productivity: job design, motivation, flow. Teams: sensemaking, psychological safety, distributed cognition. Learning tools: retrieval, spacing and cognitive load.
- Product: user interviews, unit economics and churn. Markets: JTBD, segmentation and alternative solutions. Regulated products: primary regulator sources, jurisdiction, validation and applicability.
- Reviews: search protocol, systematic reviews, reporting standards, evidence grade. Prefer independent primary studies over recycled summaries.

For each decision identify what would falsify it. For comparisons, collect both favourable and negative evidence per candidate at the same version and time horizon.

## Retrieval

Begin with the installed version and primary manual. Use Context7 for applicable libraries when available, then release notes and official repositories. Search for the exact symbol, known failure or limit. Use search tools such as Exa or web search for additional independent evidence. Report unavailable tools. Never treat titles or model answers as a verified source.

For academic questions, run `los research scholarly --query "public search terms"` to see the plan. After checking disclosure and budget, append `--online` to request results. `--check-signal` suppresses network requests for unrecognised intent. Select one or more with repeated `--adapter arxiv`, `--adapter pubmed`, `--adapter semantic_scholar`. Default five per provider. Use `--max-results 2` for a narrow decision. `--use-keys` opts into existing NCBI or Semantic Scholar credentials. Never display them. Respect provider rate limits, including at least three seconds between arXiv calls. Inspect gaps and deduplicated DOIs. Reopen the actual paper and check publication status, retractions, date, method and relevance. A preprint has no automatic peer review.

Open relevant high-density sources. Progress from search snippet to full text, then a PDF, transcript or paper adapter, then an authorized browser for dynamic pages. Record a blocked attempt as a gap when it cannot be resolved. Never treat the fallback as equivalent without checking it. Use a bounded experiment from [tech](tech.md) for unresolved behaviour.

Provider references include the [arXiv API manual](https://info.arxiv.org/help/api/user-manual.html), [PubMed E-utilities](https://www.ncbi.nlm.nih.gov/books/NBK430988/) and [Semantic Scholar Graph API](https://api.semanticscholar.org/api-docs/).

## Record each result immediately

Append one JSON object per line to the current `wave-N-progress.jsonl` in DIR. Use globally unique evidence IDs. Keep excerpts short, exact and authorized. Include version and page, section, timestamp or commit in `locator`. Use plain URLs without credentials. The following illustrates the shape only.

```json
{"id":"e1","question_id":"q1","tool":"manual","finding":"The documented limit is ten.","source":{"url":"https://example.org/reference","title":"Service manual","kind":"official","date":"2025-09","locator":"Limits §2","excerpt":"Up to ten requests.","extraction_method":"webfetch","extraction_quality":"full","extraction_attempts":1}}
{"question_id":"q2","tool":"web","gap":"Public docs omit pricing. Check the dated pricing sheet."}
```

Source kinds are `official`, `academic`, `technical` and `community`. Record `has_author` and `sponsored` when known. Credibility weights guide reading order only. Dates accept a year, month, full ISO date or `date_unknown`. Recheck unknown dates. Keep uncertain dates honest. When available include `extraction_ladder_steps_tried` and `extraction_notes` for failures.

For a question with a mandatory source, record the exact designated URL in `source.url`, its locator and an excerpt. A copied label or a failed attempt leaves the question open and blocks approval. The CLI checks the URL. Verify that the source actually satisfies the requirement yourself.

Record incremental `tokens`, `cost_usd` and `cost_confidence` (`exact` or `approximate`) on the corresponding row. Never repeat a cumulative total. Omit unknown values. Known charges remain a lower bound. Check spend and elapsed time before each tool request. The CLI checks reported usage at wave boundaries and at synthesis. It cannot police an external service.

## Close a wave

Run `los research wave DIR --model MODEL --harness HOST`. Read coverage, open gaps, remaining budget and `next`. Each technical dimension receives the fraction of its questions answered. Weights in order are 20, 25, 15, 20, 10 and 10 percent. Discovery gives each angle equal weight. A focused follow-up uses the proportion of its questions answered.

For another round, read `evolving_report.md`, the wave summaries and `gaps.yaml`. Target the highest-impact gap first. Resolve contradictions with an independent source. Rephrase low-signal queries. Reopen sources for weak central claims. Carry forward original question IDs. Never pad with duplicate findings. Stop after three waves at most.

Coverage at least 70 can advance. The intermediate band from 50 to below 70 needs explicit caveats and a second perspective when available. A terminal score below 50 halts. Budget exhaustion takes precedence over a sufficient score. Close remaining explanations through [delivery](delivery.md).
