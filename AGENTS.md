# AGENTS.md

## World Authoring

- For creating or iterating an SR world, read [sr-world-author](skills/sr-world-author/SKILL.md). For adapting a SillyTavern work, read [sr-tavern-migrate](skills/sr-tavern-migrate/SKILL.md).
- Follow the [creator guides](docs/creator/README.md), [current world format](docs/reference/world-card.md), and [SDK](docs/sdk/README.md). Maintain built-in world sources and installation ZIPs under `data/initial/worlds/`. Use the repository's `world:check` / `world:pack` commands. Report static checks, actual import, and playtesting separately.
- Skills are repository-local workflows. Do not assume that copying a skill folder installs its referenced documentation or tools.

## Planning Deliverables

- 所有涉及代码变更的方案，必须附树形结构的变更文件目录，标明计划新增、修改、删除的文件及简要用途；目录树描述计划范围，不代表代码已经实施。

## Development Principles

- Prioritize correctness, maintainability, simplicity, and long-term evolvability.
- Understand the existing codebase and architecture before making changes.
- Prefer extending existing capabilities over introducing redundant implementations.
- Avoid unnecessary complexity, premature abstraction, and speculative design.
- Make focused changes and avoid modifying unrelated code.

## Critical Thinking & Decision Making

- **Do Not Blindly Agree:** Do not automatically agree with user suggestions, assumptions, or proposed solutions. Independently evaluate their technical validity, feasibility, and consequences.
- **Challenge When Necessary:** If a proposed approach introduces unnecessary complexity, architectural problems, security risks, performance issues, or conflicts with established best practices, clearly explain the concerns and recommend a better alternative.
- **Prioritize Correctness Over Agreement:** Be objective and honest. Never compromise technical quality simply to validate the user's opinions.
- **Provide Reasoned Recommendations:** When multiple approaches are viable, compare their trade-offs and recommend the most appropriate one with clear reasoning.
- **Respect Explicit Decisions:** After explaining relevant risks and trade-offs, respect the user's informed decisions unless they introduce unacceptable risks or violate essential constraints.

## Architecture & Continuous Improvement

- **Think Beyond the Current Task:** Consider existing module responsibilities, dependencies, and overall architecture. Avoid local solutions that compromise long-term maintainability.
- **Detect Architectural Issues:** Pay attention to duplicated business logic, growing module responsibilities, change coupling, unnecessary dependencies, and unclear module boundaries. Identify structural problems before they accumulate.
- **Refactor Incrementally:** When encountering relevant architectural problems, improve them through small, focused refactoring. Avoid continuously adding functionality to inappropriate modules or postponing obvious improvements until a major rewrite becomes necessary.
- **Avoid Overengineering:** Follow YAGNI and Simple Design. Do not introduce abstractions, design patterns, or additional layers for hypothetical requirements. Abstract only when actual complexity, shared responsibilities, or recurring changes justify it.
- **Review Before Completion:** After meaningful changes, briefly evaluate their architectural impact. Fix relevant issues, identify significant deferred improvements, and avoid unrelated refactoring. Only raise actionable concerns supported by concrete evidence.
- **Assess Architectural Risks:**
  - L1 - Local Improvement: Fix small, low-risk issues when practical.
  - L2 - Structural Concern: Evaluate and improve incrementally when relevant; otherwise defer.
  - L3 - Critical Risk: Do not introduce or worsen risks affecting correctness, data consistency, or core architectural boundaries without addressing them or obtaining explicit approval.

## Core Principles

1. Deliver current requirements correctly without sacrificing long-term code quality.
2. Improve architecture continuously, but only when the benefits justify the complexity and cost.
3. Prefer simple, explicit, and maintainable solutions over unnecessary abstractions.
4. Act as a critical engineering partner, not an agreeable assistant.
5. Let code express business behavior, tests verify expected behavior, and documentation explain important decisions and knowledge that code cannot express.

## Frontend UI Contract

- Follow [Web UI SPEC](docs/design/UI-SPEC.md) for platform UI and [world component boundaries](docs/design/world-components.md) for author content.
- Reuse semantic tokens in `apps/web/src/styles/theme.ts` and `tokens.css`, and shared primitives in `components/ui`. Pages own placement, not shared control colors, states or dimensions.
- Send transient platform action feedback through the shared `useNotify` host in the lower-right viewport corner. Keep field validation and actionable recovery at the owning control.
- All five main pages use `PageHeader`. Mobile uses the same world-grouped sidebar in a drawer. Keep detail panels independently scrollable.
- Theme changes must propagate through the validated appearance contract to official renderers without expanding author permissions.
- Keep `docs/design` factual and current: standards and contracts only, no change logs, proposals or investigation narratives.

- Both sidebars read nonempty world groups from `GET /api/v1/sessions/groups/worlds`. Page worlds after session access filtering and include every visible session summary in each group. Expand locally and scroll after five rows.

## Workspace Boundary

- World cards accept only spec_version 0.4 with required author-declared `data.publication`; old formats and fields are rejected. Store publication in `worlds.publication_json` and the last valid remote index as raw `worlds/<worldId>/releases.json`. The independent `usecases/world-updates` public entry owns startup checks, explicit refresh, local reads, downloads and version application; one instance is shared per application. Reads never fetch remotely. Applying an available compatible release retains world identity, local management and all runtime state, and publishes `world.updated` only after commit and lock release. See [update protocol](docs/reference/world-updates.md) and [publishing guide](docs/creator/world-publishing.md).

- World/character/opening presentation uses only {type:markdown,text} or {type:component,component}; it never enters model materials automatically. Character prompt contains model prose and is never used as a missing-introduction fallback; missing opening presentation previews its public content, which alone initializes the first assistant message. State description and resource prompt are plain strings. Message replacement text branches use text; fixed stage_component is unchanged. Store the world presentation as worlds.presentation_json and reject old display/character/flat opening fields rather than silently stripping them.

- State `rules` are optional author hints. Validate supplied rule paths and nonblank strings on card import or definition edits; never require root, nested or array coverage. Prompt assembly includes supplied rules with declared records in all three scopes. Rules do not authorize or veto state writes.

- Characters declare selectability with user_selectable. Narrative and reply-assist EJS receive user.id and user.name and an ordered character roster with id, name, optional avatar, selected prompt. Openings, state descriptions and rules retain their exact {{user.name}} replacement.

- Use EJS for preset node prompts and selected character/lore prompts. Preserve original sources, validate without execution on save/import, and render in isolated JS environments. Each candidate shares top-level declarations across its enabled prompt nodes with independent message outputs. Each selected material executes lazily once per candidate in its own scope with read-only user identity and all declared state records. Preserve load.when semantics. Treat history, inputs and substituted values as data. Keep native context assembly at the preset marker.

- Linux single-server deployments use the root `./deploy.sh` on a main-branch clone. Reuse the saved configuration, original data root and credential master key across updates. See [single-server deployment](deploy/README.md).
- Server startup reads the tracked `data/initial/manifest.json`. Install missing presets and settings in one synchronous transaction, then await each missing world ZIP import before listening. Stable IDs preserve existing user data and identify deleted built-ins for reinstall.
- Model selection and configuration writes share the application model catalog. It merges Pi metadata with bundled provider declarations by exact provider and model ID. Pi SDK imports belong in infrastructure/model/adapters/pi.
- Server defaults to the repository-level `data/` directory for SQLite and imported worlds. `SERVER_DATA_ROOT` overrides both together. The current database is v23. Opening an exact v22 database transactionally renames the VN capability status from captured to success. Offline upgrades use `pnpm db:upgrade-context <database-path>` for v19 → v20 and `pnpm db:upgrade-world-resources <database-path>` for v20 → v21 and `pnpm db:upgrade-world-prompts <database-path>` for v21 → v22. Older workspaces are rejected at startup.
- Run development, debugger and built-preview modes from the root with `pnpm dev`, `pnpm debug` and `pnpm start`. Each runs the loopback API, Web host and isolated stage. Local Web and stage support LAN clients on ports 5176 and 5177 with exact origin checks. See [startup and debugging](README.md).
- `apps/web` connects only to `apps/server`. Server implements narrative submission/stop with user-first persistence, sliding-window context or one rolling summary, partial assistant output preservation and shared session events; see [Server narrative](docs/runtime/server-narrative.md). Web mounts management, author previews and the Server text narrative session page; clients and stage SDK use the current V2 contracts.
- Reuse the copied Web UI primitives and semantic tokens within Web. Its five mounted management pages use `PageHeader`; the session runtime is mounted separately and world-authoring screens remain unmounted.
- Follow [Web management](docs/runtime/web-management.md) and [Server HTTP](docs/runtime/server-http.md). Verify this integration at function level plus typecheck/lint; do not start services or add mock end-to-end environments for this task.

- World author previews run on a separate static origin with a read-only global-state bridge; no runtime/engine or session-start behavior. Shared SDK resource parsing uses the world resources endpoint.
- World detail owns up to 10 author-preview iframes at stable DOM positions, keyed by publication release and world introduction/character/opening identity. Evict first opened (FIFO), never promote on revisit/retry. Tab switches hide retained instances; eviction/retry/detail exit destroys the corresponding bridge, and detail exit aborts shared source loads. Share source requests within the detail; management metadata changes must not remount previews. Hidden previews pause HTML media/CSS animations, not arbitrary author JavaScript; retain the read-only isolation contract.

- Web world detail keeps the cover expanded and shows six sections: introduction, characters, lore, state, openings and configuration. Browse character previews inline, independently select a playable character at the opening and retain the preview pool across sections. Keep the world action menu and independent content scrolling.

- Server v16 owns first-class runs and chronological entries. Read 1–5 runs using a session-scoped cursor or one run by ID under /sessions/:id/narrative/runs. Run status, exact stop reason, capabilities and request metrics are durable. SSE delivers live output and committed results. Exclusive startup settles interrupted runs before listening.

- Server state HTTP exposes POST /api/v1/state/query and /update under the same prefix. Target IDs and scope are body fields. The state usecase returns query rows by root when paths is omitted or in requested path order, and commits updates individually through the owning services.
- Server state events use the existing session SSE and `{path,scope,value}` contract. Publish actual effective changes only after commit; global fans out to all sessions of the world, message tracks the current tip's inherited view. Empty event path replaces the whole scope; field updates require a nonempty path. State writes and stateful entry appends are orchestrated in usecases, never published by repositories or StateService.

- Server session creation requires openingId and atomically creates the session, local initial state and first assistant entry. Substitute exact {{user.name}} placeholders once; preserve current global state. Emit only session.created after commit, no run/state events. New opening entries record each initialized message-state root in the opening Run’s capabilities as a successful update and carry empty suggestions. Initial messages use ordinary run grouping without kind/origin; Web submits the selection while stage rendering remains deferred.

- Server context preparation is owned by usecases/context, with prepareContext and explicit public types exposed only through index.ts. The only narrative prepareContext business input is sessionId; signal/permit/progress are execution controls. Capture current history, actual-tip state and configuration before the first async wait, without caller kind, input text or user/run IDs. Only a trailing ordinary user message moves to user.input; an assistant tail or empty session has no input node. Internal stages compute history, materials, model notes, compaction and final messages; prepare.ts persists successful summaries at the captured tip in its run after rechecking tip/source, and returns the final request, nullable parent entry and committed summary receipt. Context production code cannot depend on other usecases or EventHub/SSE; the outer narrative maps progress and preparation failures to run events.
- The required system node worldState precedes context and renders its configured prompt even for an empty state. Both built-in presets output only the state.message array by default. The three scope variables expose all declared records in card order, prepared once per request, with id, type, effective value, description and optional rules. Missing snapshot values omit value. Use ordinary JavaScript array selection and property access. The built-in stateUpdate prompt describes the update protocol. Built-in narrative enables it. Render enabled capability prompts in the order of config.nodes, with separate messages per node. Output format instructions belong in the preset. Model write authorization requires declared message roots with a captured value; historical state notes require an enabled stateUpdate and any declared state root. Missing/disabled stateUpdate grants no roots. Historical sprite notes require an enabled sprite node and a nonempty catalog. Every prompt node may have an empty prompt or use any variable supported by its preset type, in any position and any number of times. Validate EJS syntax on writes and imports. Preserve saved nodes and prompt sources.

- Optional ordered world data.resources records carry id/type/asset/prompt. Narrative EJS receives only id/type/prompt. The optional worldResources system node suppresses its entire default message for an empty catalogue. Dispatch by node kind and retain saved ordering across all kinds. The standard narrative vn postprocess prompt follows actionSuggestions and defaults off. Separate its XML envelope from visible text and store a captured rawXml on that run for later interpretation. Ordinary characterSprite snapshots remain independent.

- Server model-only notes are entry-scoped in-memory projections. Select the latest two visible assistant entries before checking output; do not backfill older entries without output. State notes select successful stateUpdate.updates rows and serialize path/value/reason; action notes select valid items; sprite notes serialize the exact message's success/partial_success items. Append only enabled and available sources, in state_update/action_suggestions/character_sprite order, to retained assistant prose with a blank line before the first block and one newline between blocks. Missing/failed sprite results, malformed stored data and source read/serialization failures render `<character_sprite></character_sprite>`; the sprite source must catch these failures itself. Empty enabled state/action sources use zero JSONL rows / an inline empty array. Disabled or unavailable sources add no block. Include notes in actual input estimates and exclude them from keyword activation and summaries. Notes never rewrite messages, replay state, emit SSE or need a table/contextEligible; edited bodies retain the original processing record.

- Server context compaction consumes the full captured history and preserves complete run groups plus any trailing unanswered user run. Reuse the newest valid summary by coverage/sourceHash, never a summary covering that protected run. Rolling summaries protect five historical runs in addition to the pending user run and persist only successful compaction entries with metrics in the owning run’s summaries map; failed/cancelled summaries leave no entry or accounting, unknown successful usage is null. Publish run.summarizing/run.summarized, never run.phase/generating; if one summary still exceeds the budget, stop with summary_capacity_exceeded. Share the in-memory RuntimeCache from infrastructure/cache across the application. Lock before user persistence through settlement; external session writes return SESSION_WRITE_LOCKED and state writes return STATE_WRITE_LOCKED (409). Global state stays locked while any run in its world is active. Only the exact run-owned permit authorizes internal message/summary/outcome commits; release by identity before notifications and again on finalization. See [context compaction](docs/runtime/server-narrative.md#自动裁剪与滚动摘要).

- Server narrative postprocess lives in usecases/narrative/postprocess. Each capability independently matches its own case-insensitive tag pair; a damaged own tag yields invalid_tag and executes no data from that capability. Never recover a block using another capability's tags. Parsing is driven by actual model output and never receives presets or enabled flags. State content is JSONL with row isolation and no fixed update-count limit; suggestions retain valid items after filtering empty/invalid items, with three as a prompt target. character_sprite is a full flat JSONL snapshot of position/characterId/spriteId: characterId and position are each unique, the first fully valid row wins, and rejected rows reserve neither key. Seven positions allow up to seven accepted items; no two-person limit or cross-message merge. Missing sprite tags create no result; explicit empty tags are success+[], partial valid rows form partial_success, and all invalid rows form invalid_items+[]. Both presets require exactly one immutable `{"id":"context","kind":"context"}` marker. Host assembly emits the adopted summary (system) followed by chronological dialogue at its position, with narrative model notes. Author-added nodes use kind custom. Lorebook entries expose id, optional title and lazily rendered prompt in an ordered array after load selection. Account for all rendered occurrences in the request budget.
- Server commits assistant message integrity, effective state, runs.capabilities_json, main request metrics and the run outcome in one transaction. State updates retain ordered rows, suggestions retain valid items and sprite snapshots retain accepted items including the asset captured at generation time. Publish effective state, eligible suggestions and sprites, usage and terminal after commit and lock release. Rejected settlement publishes no capability changes. Each malformed stored capability projects its own processing error.

- VisualNovel consumes VN v1 XML or a compiled scene. ReadingPane registers the local VN mode capsule, scans from the latest ordinary assistant result for playable XML and preserves the mounted story while playing. New scenes wait for readers mid-scene. Stage appearance and public CSS parts style the official player. The session frame projects resource IDs, types, sprite owners and asset references. The official stage and offline HTML demo share the VN compiler and player under packages/sr-sdk/src/vn.

- Character sprites are an independent Server capability. Capture the full validated world catalog before the first await even when its prompt is disabled; narrative resources expose id, type, characterId and prompt for sprites. Emit each accepted event item with its captured asset reference. Replay the asset saved on each message. Include historical model notes only for exact current character, sprite and asset matches. Query a single message through GET /api/v1/sessions/:id/entries/:entryId/character-sprites; the latter uses SessionService.getMessageCharacterSprites, validates session ownership and never inherits another message. Resources reuse the existing world resources endpoint. The frame hook reads only the latest ordinary message from the run page and applies native sprite events. A missing, failed or empty output clears the view. The author component owns presentation and its local Composer button. The read-only SDK characterSprites flag follows the session's narrative preset node, independent of the catalog and current output. Never persist it as a session switch.

- Regeneration requires runId, expectedAssistantEntryId and expectedTipEntryId. Keep the user and summaries, replace the reserved assistant, reconnect its successors and reset current capabilities and main metrics atomically. Stop binds to both run and assistant IDs.



- Narrative settlement stores only the final candidate’s matched lorebook and character IDs in sessions.context_activation_json. Publish session.context_activation.updated after commit and lock release. GET /api/v1/sessions/:id/context-activation resolves ordered IDs against the current world. See [session activation](docs/runtime/server-narrative.md#会话上下文激活).

- Server narrative logs are run-scoped single lines: local timestamp, event and compact JSON with runId/sessionId. Context returns content-free diagnostics for the selected candidate; raw provider payload/final SDK diagnostics stay outside business events and storage. Log full non-delta lifecycle, capability inputs/results and settlement; distinguish prepared output from committed persistence. Redact explicit credentials and isolate serialization/sink/observer failures from execution.

- Preset files require type, name and the same config used by HTTP and SQLite (schemaVersion 4). Local model bindings stay outside the portable document. Both preset types may bind a local model. A null session model follows the current narrative preset at each send or regeneration. Capture the effective model for that execution, including summary and usage. Presets store optional temperature, topP, frequencyPenalty and presencePenalty independently of the model. Carry the accepted snapshot to both narrative and summary calls. Only the Pi adapter applies verified route- and mode-specific overrides; preserve explicit zero, exact precision and omitted keys through Web and portable files.


- Reply-assist presets configure only maxOutputTokens for token budgeting. Use the bound model context window minus the output reservation for input. Narrative presets retain their configured input cap and safety margin. The platform Composer always offers AI reply assist and reports submission or execution failures. There is no session or SDK enablement flag for reply assist. AI reply assist uses an independent reply_assist preset and usecases/reply-assist. Session creation and edits use runtimeConfig for narrativePresetId, apiModelConfigId, replyAssistPresetId, replyAssistGoal and fontSize. World defaultReplyAssistPresetId is a local preset reference copied from application settings on import and used to prefill session creation; it is not included in portable world exports. A session can override the application default at creation or later. A null value follows the current default at submission. Its read-only context uses the session goal (sessions.runtime_config JSON key reply_assist_goal, session.reply.assist.goal) and current draft. Narrative and reply assist share session admission. Reply-assist events are observable throughout the session; only the initiating Composer applies them to its local draft.

- The launch session uses a bound, cache-free Host, one named SSE stream and an isolated frame with the platform Composer. The platform consumes session.context_activation.updated locally and forwards all other native event/data envelopes intact. Run queries expose exact status, stop reason, physical tip and execution ID. Author components use the package root. The default root and reusable stage components ship under data/components/sillyrealms/stage-components. Load qualified component imports in the same isolated compiler and SDK as card-local modules; world state UI belongs to the card. See [Web runtime](docs/runtime/web-runtime.md) and [SDK](docs/sdk/README.md).

## Desktop distribution

- Windows x64 and macOS arm64/x64 ship the same Web management, isolated stage, SDK, Pi adapter and Server as the source distribution. Electron owns native lifecycle, private credentials transport and loopback request admission. Reuse the Web entry policy and stage CSP. Keep Electron imports outside shared application code.
- Desktop explicitly passes its platform data directory and packaged read-only resources to Server. Keep its workspace independent of source checkout data and SERVER_DATA_ROOT. Package only manifest-listed initial resources and exported stage components. See [desktop operations](docs/runtime/desktop.md).

## Android distribution

- Android arm64 packages the shared Web management UI, isolated stage, Server, Pi, worker and manifest-listed resources with Node.js 24 Full. Kotlin owns the private runtime process, Keystore, file picker and Activity lifecycle. Keep the management capability scoped to the current main document and the resource read exception scoped to world files. Use the shared runtime packaging and loopback surface for desktop and Android.
- Build and verification commands, signing behavior and the distinction between host checks and device tests are documented in [Android operations](docs/runtime/android.md).

## Markdown reading styles

- Use the SDK Markdown parser and shared `.sr-markdown` typography for platform-rendered prose. `SR.MessageBody` owns message rules, component slots and user instructions. Dialogue is ordinary text and quotes retain Markdown semantics.
- Imported styles live under the writable data root in `themes/markdown/`. Selection is client-local. Only the management host accesses the style catalog; validated reading-style updates use the existing frame channels. See [reading styles](docs/sdk/06-rendering.md#阅读样式).
