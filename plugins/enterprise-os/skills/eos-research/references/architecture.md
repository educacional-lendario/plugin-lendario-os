# Codebase architecture deepening

Explain the system as it runs. Follow the main workflow through the code and show how the parts relate. For audits, look for **deepening opportunities** that concentrate behaviour behind a small interface. Choose the deliverable from the question with the [report guide](html-report.md). Leave product code untouched.

## 1. Vocabulary (use these exact nouns)

Consistent language prevents vague refactoring advice. Use these terms strictly, combined with the project's own domain terms (`CONTEXT.md`, `README.md`, glossary, decision records):

- **Module** — anything with an interface and an implementation (function, class, package, vertical slice). *Avoid:* component, service, unit, wrapper, layer.
- **Interface** — every fact a caller must know to use the module safely: types, invariants, ordering, error modes, configuration, and cost. *Avoid:* API, signature.
- **Implementation** — the code hidden inside the module.
- **Depth** — leverage at the interface. A **deep** module hides rich behaviour behind a small interface. A **shallow** module has an interface nearly as wide as its implementation.
- **Seam** — where a module's interface lives and where behaviour can vary without editing callers in place. *Avoid:* boundary.
- **Adapter** — a concrete implementation satisfying an interface at a seam. **One adapter = hypothetical seam; two or more adapters = real seam.**
- **Leverage** — what callers gain from depth (one interface serving N call sites and tests).
- **Locality** — what maintainers gain from depth (defects, rules, and changes concentrated in one module instead of scattered across callers).

### Core tests for every candidate

1. **The deletion test.** Imagine deleting the suspected shallow module. If complexity vanishes, it was pure pass-through indirection — remove or inline it. If complexity reappears across N callers, it earns its keep.
2. **The interface is the test surface.** Callers and tests cross the same seam. When tests must reach past the interface into private helpers, the module has the wrong shape.
3. **Classify dependencies to pick the test strategy:**
   - `in-process` — pure computation or in-memory state. Merge directly and test through the new interface; no adapter needed.
   - `local-substitutable` — has a fast local stand-in (embedded database, temporary directory). Keep the seam internal and test against the real stand-in.
   - `ports & adapters` — remote service you own across a network hop. Define a port at the seam with a production transport adapter and an in-memory test adapter.
   - `mock` — third-party external system you do not control. Inject a narrow port derived from real provider contracts.

## 2. Explore the codebase

1. **Load project constraints and memory first.**
   - Read `CONTEXT.md` (if present), `README.md`, existing architecture docs, diagrams, rules and ADRs. Locate the current source and the last verified baseline before changing the report. Preserve manual notes, vocabulary, stable IDs and accepted decisions.
   - Run `eos brain brief` when Company Brain is connected.
   - Run `eos heuristics context "module depth seams architecture refactoring" --moment spec` to load the user's active architectural preferences.
2. **Walk subsystems in parallel.**
   - When the host supports subagents, dispatch read-only explorer subagents across distinct subsystems (core domain, persistence/ETL, CLI/adapters, tests/hooks).
   - Verify every subagent claim physically by reading the cited files and line ranges yourself.
3. **Trace the real workflow.** Inspect entry points, owners, data stores, gates and failure paths. Map one request end to end. Include branches, parallel work and joins. Keep cyclic re-entry and cross-references separate from DAG edges. For broad work cover all subsystems, including optional paths. Reconcile counts against the code, exercise representative cases in isolation and record evidence and gaps.
4. **Record concrete friction:**
   - Understanding one rule requires bouncing across 4+ small files.
   - Duplicated validation, parsing, or authorization contracts that have already drifted apart.
   - Functions extracted solely for unit testing while real bugs hide in caller wiring (zero locality).
   - Coupling or internal types leaking across a seam into sibling modules.
   - Interfaces that cannot be tested without mocking half the codebase.
5. **Honour documented decisions.**
   - Do not re-litigate settled ADRs, Company Brain rules, or in-scope user heuristics unless physical friction in the code proves the decision is now hurting. When reopening one is justified, flag the conflict explicitly on the card.

## 3. Show the result

Follow the [report guide](html-report.md). Use the interactive map when the question is how the system works or connects. For a review, a decision or refactoring candidates, write a page for that subject, with a drawing per candidate where the shape matters. Open it without waiting to be asked. Respect a request for read-only, text only or a different format.

Lead with the main finding and a link. For a review, rank the candidates and explain the strongest one. Do not turn a request for a map into a refactoring decision. Stop before implementation unless requested.

## 4. Grill, design it twice, and hand off

Once the person selects a candidate:

1. **Walk the design tree.** Settle open trade-offs in one numbered round (`1, 2, 3` with your recommendation first): invariants, callers affected, what hides behind the seam, and which old shallow tests get deleted once interface tests exist.
2. **Design it twice when the interface is non-obvious.** For complex modules, dispatch 3 parallel read-only subagents with distinct constraints:
   - *Minimalist:* 1 to 3 entry points maximum, highest leverage per call.
   - *Caller-ergonomic:* optimize for the 90% call site so default usage is trivial.
   - *Ports & adapters:* isolate cross-seam I/O behind explicit adapters.
   Compare the shapes by **depth**, **locality**, and **seam placement**, then give one clear recommendation (or hybrid).
3. **Capture lasting domain language or rejections (only with permission before editing repo docs).**
   - If sharpening domain terms reveals a missing or fuzzy concept, offer to update `CONTEXT.md`.
   - If the person rejects a candidate for a load-bearing architectural reason, offer to record a short ADR so future audits do not suggest it again.
4. **Hand off to delivery.** When the person says to implement one or more candidates, switch to [eos](../../eos/SKILL.md), write the chosen interface and test seams in [eos-spec](../../eos-spec/SKILL.md), and cut safe incremental vertical slices in [eos-plan](../../eos-plan/SKILL.md).
