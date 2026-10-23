# Harness architecture after the generic/project split

## Layers

- `core/`: business-neutral planning primitives. It contains coverage dimensions and coverage matrix generation.
- `tools/`: adapters and execution services. Routing consumes a catalog; Playwright consumes environment profiles; requirement analysis emits a generic draft.
- `projects/<project>/`: project adapter configuration. System identities, classifier evidence, navigation plans, runtime profiles, and page metadata live here.
- `cases/`, `tasks/`, and `.test-workbench/`: requirement-specific test assets and immutable execution artifacts.

## System routing

The router does not contain Market Admin or Dasheng rules in JavaScript. It loads `project_config` from `test-workbench.yaml` (or `HARNESS_PROJECT_CONFIG`) and classifies text, visual evidence, and routes against the configured catalog.

A second project can be tested without changing the router:

```powershell
npm run requirements -- classify --text "..." --project-config projects/another-project/system-catalog.yaml
```

If no system has enough evidence, the result is `unknown` and executable UI generation is blocked. If multiple systems have explicit evidence, the result is `cross-system` and the catalog navigation plan is used.

## Coverage planning

Draft requirement cases now carry a generic coverage matrix with these dimensions:

- navigation
- structure
- filters
- data-consistency
- export
- mutation
- permissions
- negative

The matrix is a planning signal, not a claim that a case has executed. Concrete selectors, accounts, API definitions, SQL, and test data remain project adapter or requirement assets.

## Current project adapter

`projects/market-system/system-catalog.yaml` contains the current system-specific configuration, including the Market Admin entry system, the Dasheng target system, route evidence, navigation plans, runtime profiles, and page metadata. `environments/market-admin-test.json` only contains environment/database overrides; system profiles are merged from the adapter catalog.


## Source intelligence and browser evidence

`tools/source-intelligence.js` scans the configured Market source tree without modifying it. It records project revisions, file counts, frontend route/API candidates, Java Controller mappings, Mapper SQL statements, table references, permission evidence, and business-term evidence. The output is `projects/market-system/snapshots/source-catalog.yaml`.

The source scan is candidate evidence only. Runtime truth is recorded separately in `projects/market-system/snapshots/browser-evidence.json`; this is important for dynamic/remote pages such as `#/newdz/processmanage/bytedance/kanban` that may not appear in the static frontend repository. The catalog policy is:

1. browser facts can override a missing static route;
2. source evidence must be tied to a file and line;
3. an oracle, selector, account, or data rule must exist before a point becomes executable;
4. database writes use a dual gate: the environment must be `read-write`, and the TestTask must explicitly allow `direct-db-write`; read-only environments remain supported.

## Atomic coverage and execution

`buildAtomicTestPlan()` expands the eight coverage dimensions into reusable atomic points (navigation, structure, filter interaction, UI/API/DB consistency, export file schema/content, mutation validation, permission matrix, and negative/boundary behavior). A point with missing assets is marked `blocked` rather than receiving guessed selectors or a false PASS.

The case generator supports a plan-only mode:

```powershell
npm run generate-cases -- generate --input <requirement.json> --output <atomic-plan.json> --mode atomic-plan
```

Plan cases intentionally have no Playwright actions until the project asset resolver binds stable selectors, routes, APIs, accounts, and expected data. The runner now supports generic table, empty-state, error, permission, download, and Excel file assertions once those assets are available.

## Source comparison decision

The adopted approach is a hybrid: deterministic scanning for repeatability, deep-code-reader-style evidence-driven reading for complex modules, and browser inspection for runtime truth. `deep-code-reader` is not made a hard runtime dependency because it is optimized for knowledge capture rather than direct case execution. See `docs/source-intelligence-comparison.md`.


## Persistent business knowledge

???????????????????????????????????Harness ???????

```text
projects/market-system/snapshots/business-knowledge.yaml
```

???????

- ????????????
- ????????????????
- ?????????????
- ?????SQL??????????
- ??????????
- ??????????????????
- ??????????????

???

```powershell
# ???? source-catalog ? browser-evidence ???????????
npm run knowledge -- build

# ??????????????????????????
npm run knowledge -- refresh --source-root D:/Project/market

# ??????????????????/?????
npm run knowledge -- status
```

?????????????????????????????????????????????? source-catalog ? browser-evidence ????????? `stale-snapshot-use-refresh-to-update`???????????????????????

??????????????????????/?????????????????????????????????????????????????
