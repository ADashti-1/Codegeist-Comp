# SafetyThread — Automotive Functional Safety Engineering Audit

**Audit Date:** 2026-12-14  
**Scope:** Complete SafetyThread codebase (`src/domain/`, `src/services/`, `src/cockpit/`, `src/frontend/`, `prompts/`, `test/`)  
**Principle:** Accuracy over feature count. Evidence over assumptions. Explicit uncertainty over invented certainty.

---

## 1. Correctly Implemented Safety Concepts
- **Platform-authenticated sign-off identity** (`src/services/safety.js`): Sign-off identity is always resolved via `/myself`, never from LLM or client inputs.
- **Deterministic rule separation** (`src/domain/model.js`, `src/domain/investigator.js`): Rules engine is pure, deterministic, and separate from AI proposals.
- **Append-only evidence history** (`src/domain/evidenceFreshness.js`, `src/services/workspace.js`): Historical verification records are preserved rather than overwritten.
- **Stale sign-off detection & workflow gate** (`src/domain/model.js`, `src/services/safety.js`): `avi:jira:updated:issue` trigger and `gateCheck` block ASIL C/D completion when sign-off is missing or stale.

---

## 2. Prioritised Audit Findings (`AUDIT-001` – `AUDIT-012`)

| ID | File & Location | Existing Behaviour | Safety Engineering Flaw | Applicable Concept | Required Correction | Severity | Verification Test |
|---|---|---|---|---|---|---|---|
| **AUDIT-001** | `src/domain/gsn.js:79-84` | `buildStarterGsn` attaches `linkedTests[idx]` to each Safety Goal. | Attaches arbitrary tests by array index rather than actual descendant verification tests of that Safety Goal. | Traceable GSN evidence-to-claim linkage | Filter `descendants(graph, g.key)` for `LEVELS.VERIFICATION` when building starter GSN. | **High** | `test/safetyAssurance.test.js` (`AUDIT-001`) |
| **AUDIT-002** | `src/domain/model.js:329-340, 553` | `ASIL-002` passes decomposition solely on `siblings.length >= 2`. | Two sibling issues do not prove valid ASIL decomposition: ignores permitted algebraic patterns, independence, FFI, and DFA evidence. | ASIL Decomposition (ISO 26262-9) | Implement `evaluateAsilDecomposition` checking patterns + architectural/FFI/DFA markers; report `"Decomposition evidence incomplete — engineering confirmation required."` when absent. | **Critical** | `test/safetyAssurance.test.js` (`AUDIT-002`) |
| **AUDIT-003** | `src/domain/model.js:544-555` | `RULES_CATALOGUE` hardcodes clause strings without source status/edition; omits `VER-003`/`IMPL-002`; `IMPL-001` severity disagrees with `findGaps`. | Unsupported normative claims and inconsistent severity metadata across surfaces. | Authoritative Rule Registry | Replace with versioned `SAFETY_RULE_REGISTRY` (`src/domain/safetyRegistry.js`) with explicit `sourceStatus`, `referenceNote`, `limitations`, and aligned severities. | **High** | `test/safetyAssurance.test.js` |
| **AUDIT-004** | `src/services/safety.js:330-335` | `quickFixFinding('SG-001')` silently defaults to `asil-d` when `asil` is omitted. | Assigning an ASIL without HARA justification violates safety classification integrity. | HARA / ASIL Determination | Require explicit `asil` parameter on `SG-001` quick fix; throw `UserError` if omitted. | **High** | `test/safetyAssurance.test.js` (`AUDIT-004`) |
| **AUDIT-005** | `src/domain/model.js:239-251` | `resolveAsil` propagates ASIL blindly across generic links without conflict detection or HARA justification check. | Multiple parents with conflicting ASILs are silently maxed; label-only ASILs are treated as HARA-justified. | ASIL Propagation & Justification | Add `evaluateAsilJustification` and `detectAsilConflicts` in `src/domain/asilAssurance.js`. | **High** | `test/safetyAssurance.test.js` |
| **AUDIT-006** | `src/domain/model.js:268-270`, `src/domain/evidenceFreshness.js:113-115` | Equates Jira `Done` + `!testFailed` with `PASSED` verification. | Lacks verification method, software/hardware version, configuration, acceptance criteria, and approval state. | Evidence-Based Verification | Add `VERIFICATION_STATES` (`EVIDENCE_INCOMPLETE`, etc.) and `VERIFICATION_METHODS` in `evidenceFreshness.js`. | **High** | `test/safetyAssurance.test.js` |
| **AUDIT-007** | `src/services/teamworkGraph.js:147-167`, `src/services/safety.js:119-129` | Reduces reviewer independence to team membership; silently passes if Teamwork Graph is unavailable. | Cross-team membership alone does not prove organisational independence; missing org data must not silently pass. | Confirmation Independence | Implement 5-state `assessReviewerIndependence` (`ELIGIBLE`, `INELIGIBLE`, `POTENTIAL_CONFLICT`, `INSUFFICIENT_ORGANISATIONAL_INFO`, `HUMAN_CONFIRMATION_REQUIRED`). | **Critical** | `test/safetyAssurance.test.js` |
| **AUDIT-008** | `src/domain/model.js:364-420` | `assessReadiness` uses a numerical score + `READY` verdict without checking stale evidence or unconfirmed decompositions. | Numerical completeness can obscure safety-critical gaps; lacks explicit non-certification disclaimer. | Release Assurance | Add `assessReleaseAssurance` (`src/domain/releaseAssurance.js`) where mandatory blockers always force `BLOCKED`. | **Critical** | `test/safetyAssurance.test.js` |
| **AUDIT-009** | `src/services/safety.js:374-404` | `exportSafetyCase` outputs a flat Jira ticket table. | Does not present a GSN-informed argument structure or non-certification disclaimer. | GSN Safety Case | Include GSN argument summary, `registryVersion`, `assuranceOutcome`, and non-certification disclaimer. | **Medium** | `test/integration.test.js` |
| **AUDIT-010** | `src/domain/model.js:204-228` | Treats generic Jira links (`Relates`) as authoritative safety traces. | Generic links lack semantic type, origin (`EXPLICIT_JIRA` vs `INFERRED_FROM_LINK`), and approval status. | Typed Safety Graph | Build `graph.typedEdges` with semantic types, origin, and `TRACE-001` check for superseded items. | **Medium** | `test/safetyAssurance.test.js` |
| **AUDIT-011** | `src/domain/model.js:20-49` | Collapses lifecycle into 6 flat labels. | Omits explicit distinction for Item Definition, HARA/Hazardous Events, Safety Validation, and Operation/Service. | ISO 26262 Lifecycle | Document lifecycle mapping and limitations in `safetyRegistry.js` and `model.js`. | **Low** | `docs/SAFETY_ENGINEERING_AUDIT.md` |
| **AUDIT-012** | `src/cockpit/tabs/RulesTab.jsx` | Static read-only table without policy versioning. | No configurable organisational policy or versioned auditability. | Configurable Safety Policy | Add versioned `safetyPolicy` in KVS, `saveSafetyPolicy` resolver, and policy controls in `RulesTab.jsx`. | **Medium** | `test/safetyAssurance.test.js` |

---

## 3. Known Limitations
- **Licensed ISO 26262 Standard Text:** SafetyThread does not redistribute copyrighted ISO 26262 standard text. All rules are explicitly tagged as `DERIVED_ENGINEERING_INTERPRETATION` or `CONFIGURABLE_ORGANISATIONAL_POLICY`.
- **Jira Data Granularity:** Standard Jira Cloud projects do not natively enforce HARA tables (S/E/C), hardware/software version fields, or organisational reporting hierarchies unless configured by the customer.
- **Engineering Support Only:** SafetyThread supports engineering traceability and readiness assessment; it does **not** replace formal functional safety assessment, homologation, or authorised release sign-off.

---

## 4. Rules Requiring Qualified Safety Engineer Confirmation
- `SG-001` (HARA-justified ASIL assignment)
- `ASIL-001` / `ASIL-002` (ASIL downgrade & decomposition architectural independence / FFI / DFA)
- `VER-001` / `VER-003` / `VER-004` (Verification method adequacy & configuration/version applicability)
- `TRACE-001` (Superseded or inferred traceability relationships)
- All ASIL C/D `REVIEW_POLICY` independence confirmations
