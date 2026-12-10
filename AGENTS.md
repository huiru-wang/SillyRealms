# AGENTS.md

## World Authoring

- For creating or iterating an SR world, read [sr-world-author](skills/sr-world-author/SKILL.md). For adapting a SillyTavern work, read [sr-tavern-migrate](skills/sr-tavern-migrate/SKILL.md).
- Follow the [creator guides](docs/creator/README.md), [current world format](docs/reference/world-card.md), and [SDK](docs/sdk/README.md). Maintain built-in world sources and installation ZIPs under `data/initial/worlds/`. Use the repository's `world:check` / `world:pack` commands. Report static checks, actual import, and playtesting separately.
- Skills are repository-local workflows. Do not assume that copying a skill folder installs its referenced documentation or tools.

- World components may import browser npm packages bundled by the author tools. Preview and session frames load the world bundle when the selected entry requires it. All three component surfaces provide the same SDK. See [world packaging](docs/creator/packaging.md).

- Component model capabilities are mounted once per frame. List task-filtered connections with `useSRCapabilities().models.list` and synthesize with `tts.synthesize(modelConfigId, input, options?)`. The TTS plugin owns voice profiles in package KV and in-memory playback. World authors own bindings and playback policy. Keep audio outside narrative persistence and session SSE.

- The [driving world](data/initial/worlds/driving-lesson/README.md) owns its map definitions, fixed-step simulation, driver observations and save migration. Keep model-visible observations and presentation assets aligned with the same scene entities. Xiaohe’s portrait selects a world-global TTS plugin profile. The stage queues live Xiaohe dialogue for that profile and shows player dialogue as transient passenger captions.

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
- Send all platform error messages, including validation, loading failures and isolated renderer diagnostics, through the shared lower-right notification host. Keep field invalidity and recovery controls at the owning UI. Each notice stays visible for 7 seconds and can be dismissed individually by clicking or activating it with the keyboard.
- All management pages use `PageHeader`. Mobile uses the same world-grouped sidebar in a drawer. Keep detail panels independently scrollable.
- Bundle the two basic interface themes from data/initial/interface-themes in Web. Each theme ID has one fixed light or dark appearance. Distribute light and dark editions as separate packages. Each theme uses manifest.json with localized names and theme.css for colors and component rules. Import ZIP themes through the management API under styles/themes/ and keep reading legacy palettes. New workspaces start with an empty imported-theme catalog. Settings uses a shared delete confirmation for imported themes and reading styles. Protect built-in choices on both client and server.
- Theme changes must propagate through the validated appearance contract to official renderers without expanding author permissions.
- Keep `docs/design` factual and current: standards and contracts only, no change logs, proposals or investigation narratives.

- Both sidebars read nonempty world groups from `GET /api/v1/sessions/groups/worlds`. Page worlds after session access filtering and include every visible session summary in each group. Expand locally and scroll after five rows.

## Server organization

- Server business entries live in `apps/server/src/domains/<name>/index.ts`. Only `app/mount.ts` imports production domain routes. Repositories and SQL belong to their owning services. Services use reader contracts across domains. Mixed domains put write orchestration in `operations/`; flow domains own their execution lifecycle. See [Server boundaries](apps/server/AGENTS.md).

## Workspace Boundary

- Manual imports use data.id as the initial database ID. Match all rows with the same ID or exact trimmed local name. Show both release versions before overwriting a selected copy or importing independently. Retain session and state compatibility checks for manual replacements, including same-version reinstalls. Only an explicit independent copy generates a new ID; overwrite always retains the selected ID. Export its installed ID.

- World cards accept spec_version 0.7 with required `data.id` and author-declared `data.publication`; old formats and fields are rejected. Store publication in `worlds.publication_json` and the last valid remote index as raw `worlds/<worldId>/releases.json`. The independent `domains/world-updates` public entry owns startup checks, explicit refresh, local reads, downloads and version application; one instance is shared per application. Reads never fetch remotely. Applying an available compatible release retains world identity, local management and all runtime state, and publishes `world.updated` only after commit and lock release. See [update protocol](docs/reference/world-updates.md) and [publishing guide](docs/creator/world-publishing.md).

- World/character/opening presentation uses only {type:markdown,text} or {type:component,component}; it never enters model materials automatically. Character prompt contains model prose and is never used as a missing-introduction fallback; missing opening presentation previews its public content, which alone initializes the first assistant message. State description and resource prompt are plain strings. Message replacement text branches use text; fixed stage_component is unchanged. Store the world presentation as worlds.presentation_json and reject old display/character/flat opening fields rather than silently stripping them.

- State `rules` are optional author hints. Validate supplied rule paths and nonblank strings on card import or definition edits; never require root, nested or array coverage. Prompt assembly includes supplied rules with declared records in all three scopes. Rules do not authorize or veto state writes.

- Characters declare selectability with user_selectable. An opening may narrow the playable roster with an ordered, nonempty, unique user_character_ids list referencing selectable characters; omission allows all selectable characters. Enforce the pair when creating a session. Narrative EJS receive user.id and user.name and an ordered always-loaded character roster with id, name, optional avatar, selected prompt. Openings, state descriptions and rules retain their exact {{user.name}} replacement.

- Use EJS for preset node prompts and selected character/lore prompts. Narrative preset nodes provide `yaml(value)` for formatting JSON data. Their standard character and run-state nodes use YAML. Preserve original sources, validate without execution on save/import, and render in isolated JS environments. Each render shares top-level declarations across its enabled prompt nodes with independent message outputs. Each selected material executes lazily once per render in its own scope with read-only user identity and all declared state records. Reject load.when on import and definition writes. Treat history, inputs and substituted values as data. Keep native context assembly at the preset marker.

- Linux single-server deployments use the root `./deploy.sh` on a main-branch clone. Reuse the saved configuration, original data root and credential master key across updates. See [single-server deployment](deploy/README.md).
- Server startup reads the tracked `data/initial/manifest.json`. Install missing presets and settings in one synchronous transaction, then await each missing world ZIP import before listening. Skip a manifest world when its ID or trimmed name already exists. Validate the manifest identity against the card before installation. For a missing record, publish the validated ZIP over any leftover directory for that ID and restore that directory if the database write fails.
- Model selection and configuration writes share the application model catalog. It merges Pi metadata with bundled provider declarations by exact provider and model ID. Pi SDK imports belong in infrastructure/model/adapters/pi.
- Standalone TTS belongs in `domains/capabilities/tts`. Resolve saved credentials and exact provider/model declarations before synthesis. Provider protocols live in model infrastructure. Reuse the same model specifications for validation, connection probes and Web details. Return sync or streamed audio through the requesting HTTP response with single-call fallback. Keep session identity and SSE outside this usecase. See [Server HTTP](docs/runtime/server-http.md#通用语音合成).
- Server defaults to the repository-level `data/` directory for SQLite and imported worlds. `SERVER_DATA_ROOT` overrides both together. SQLite opens v35 workspaces or initializes an empty directory. World import validates spec_version. SQLite stores it as TEXT NOT NULL. World library filters intersect all selected tags before pagination. Persist library tag order independently of per-world tag order. Global tag removal checks each affected world write lock and advances its revision atomically. Use a new data root for older databases.
- Run development, debugger and built-preview modes from the root with `pnpm dev`, `pnpm debug` and `pnpm start`. Each runs the loopback API, Web host and isolated stage. Local Web and stage support LAN clients on ports 5176 and 5177 with exact origin checks. See [startup and debugging](README.md).
- `apps/web` connects only to `apps/server`. Server implements narrative submission/stop with user-first persistence, sliding-window context or one rolling summary, partial assistant output preservation and shared session events; see [Server narrative](docs/runtime/server-narrative.md). Web mounts management, author previews and the Server text narrative session page; clients and stage SDK use the current V2 contracts.
- Reuse the copied Web UI primitives and semantic tokens within Web. Its mounted management pages use `PageHeader`; the session runtime is mounted separately and world-authoring screens remain unmounted.
- Follow [Web management](docs/runtime/web-management.md) and [Server HTTP](docs/runtime/server-http.md). Verify this integration at function level plus typecheck/lint; do not start services or add mock end-to-end environments for this task.

- WorldView contains world metadata and asset resolution. State reads use the state API. World author previews run on a separate static origin with the full SDK and a bound world for global state reads and writes. Shared SDK resource parsing uses the world resources endpoint.
- World detail owns up to 10 author-preview iframes at stable DOM positions, keyed by publication release and world introduction/character/opening identity. Evict first opened (FIFO), never promote on revisit/retry. Tab switches hide retained instances; eviction/retry/detail exit destroys the corresponding bridge, and detail exit aborts shared source loads. Share source requests within the detail; management metadata changes must not remount previews. Hidden previews pause HTML media/CSS animations, not arbitrary author JavaScript..

- Web world detail keeps the cover expanded and shows six sections: introduction, characters, lore, state, openings and configuration. Browse character previews inline, independently select a playable character at the opening and retain the preview pool across sections. Keep the world action menu and independent content scrolling.

- Server v16 owns first-class runs and chronological entries. Read 1–5 runs using a session-scoped cursor or one run by ID under /sessions/:id/narrative/runs. Run status, exact stop reason and request metrics are durable. SSE delivers live output and committed results. Exclusive startup settles interrupted runs before listening.

- Server state HTTP exposes POST /api/v1/state/query and /update under the same prefix. Target IDs and scope are body fields. The state usecase returns query rows by root when paths is omitted or in requested path order, and commits updates individually through the owning services.
- Store the complete per-run state in runs.state. Initialize the opening from world defaults and overrides. Admission and regeneration copy the immediate predecessor within the session transaction. SQL NULL and [] both mean empty. Historical edits affect only the targeted run.
- Main narrative reads the captured state and streams model text verbatim. Persist the authoritative final or partial assistant snapshot. State writes go through the state usecase.
- Server state events use the existing session SSE and `{path,scope,value}` contract. Publish actual effective changes only after commit; global fans out to all sessions of the world, run tracks the latest Run’s own snapshot. Empty event path replaces the whole scope; field updates address existing keys with dot properties and existing array elements with zero-based [n] indices. Adding or removing array elements requires replacing the array. State writes and run snapshot initialization are orchestrated in usecases, never published by repositories or StateService.

- Server session creation requires openingId and atomically creates the session, local initial state and first assistant entry. Substitute exact {{user.name}} placeholders once; preserve current global state. Emit only session.created after commit, no run/state events. Initial messages use ordinary run grouping without kind/origin; Web submits the selection while stage rendering remains deferred.

- The session composer edits plain text. Context activation and rolling summaries consume the full selected message bodies. Message rendering applies ordinary Markdown and world-defined rules to user text.

- Server context preparation is owned by domains/context, with prepareContext and explicit public types exposed only through index.ts. The only narrative prepareContext business input is sessionId; signal/permit/progress are execution controls. Capture adopted history, current run state and configuration before the first async wait, without caller kind, input text or user/run IDs. Only a trailing ordinary user message provides user.input within the context marker; an assistant tail or empty session has no input node. Internal stages restore the previous checkpoint, activate once, render the ordered node map once, compact its history and assemble final messages; prepare.ts persists successful summaries at the captured tip in its run after rechecking tip/source, and returns the final request, nullable parent entry and committed summary receipt. Context production code cannot depend on other usecases or EventHub/SSE; the outer narrative maps progress and preparation failures to run events.
- The standard narrative preset ends at context. State enters model messages only through explicit template output. The three scope variables expose all declared records in card order, prepared once per request, with id, type, effective value, description and optional rules. Missing snapshot values omit value. Use ordinary JavaScript array selection and property access. Every prompt node may have an empty prompt or use any variable supported by its preset type, in any position and any number of times. Validate EJS syntax on writes and imports. Preserve saved nodes and prompt sources.

- World cards use ordered data.resources groups with unique type and globally unique item IDs. A custom type requires a group prompt. Resource groups have no media field. Items contain id, asset and prompt independently of characters. Narrative receives group type/prompt and item id/prompt through preset variables; the optional worldResources node renders nonempty groups. The session SDK exposes group type and item id/asset. World previews receive the same public resource projection. File and original reads use world identity and revision independently of catalogue validity.

- Snapshot the effective preset/model binding, model limits and context policy on each generation Run at admission or regeneration. Recover the previous published Run checkpoint independently of the current policy. Budget the entire rendered request and treat equality as overflow. Compact whole historical Runs only. Sliding removes any old summary before testing. Preserve the pending input. Publish the checkpoint and any adopted summary atomically before main generation. Regeneration starts from the predecessor with current configuration. History truncation is by complete tail Runs. Rolling summaries protect two historical runs in addition to the pending user run and persist only successful compaction entries with metrics in the owning run’s summaries map; failed/cancelled summaries leave no entry or accounting, unknown successful usage is null. Publish run.summarizing/run.summarized, never run.phase/generating; if one summary still exceeds the budget, stop with summary_capacity_exceeded. Share the in-memory RuntimeCache from infrastructure/cache across the application. Lock before user persistence through settlement; external session writes return SESSION_WRITE_LOCKED and state writes return STATE_WRITE_LOCKED (409). Global state stays locked while any run in its world is active. Only the exact run-owned permit authorizes internal message/summary/outcome commits; release by identity before notifications and again on finalization. See [context compaction](docs/runtime/server-narrative.md#自动裁剪与滚动摘要).

- A narrative preset has one immutable context marker. At its position emit the adopted system summary, retained dialogue and material snapshots in seq order, the current user input, then newly loaded materials as user messages. Custom nodes can precede context or follow it. Only real dialogue is visible on stage and used for summaries and keyword scans.
- Server commits the assistant message, main request metrics, activation and run outcome together. Release the run lock before publishing activation, usage and terminal events.

- Session creation reuses the open world detail. Stage entry and reconnect read sessions/:id/narrative/stage for session, world and deployment in one read. Plugin UI uses package-bound useSRPlugin().kv and explicit runData.getRecord(runId). The session hook supplies latestRunId.

- The session SDK owns SR.WorldStory, its scrolling, story.before / story.after and the centered jump control. All frames resolve the SDK package root and reachable public plugin modules. StageFrame owns header, sidebar, floating and the platform Composer. World and plugin composer.button extensions render above the editor. Authors use SR.ComposerButton with onClick and optional controlled pressed. Per-source useSRUIState coordinates UI. World 0.7 and plugin v3 declare ordered ui.stage_extensions.

- Regeneration takes only the session. Under its write permit, replay the latest terminal generation run by page key, retaining the original prompt and pre-output summaries. Remove attempt materials, old outputs, subsequent summaries and their metrics, reset main usage, and reserve a fresh assistant ID atomically. The author opening is ineligible. Stop still binds to both run and assistant IDs.

- Narrative settlement stores the pre-compaction activation’s matched lorebook and character IDs in sessions.context_activation_json. Each array lists always-loaded entries first, then keyword matches, with stable author order within equal ordering values in each group. Publish session.context_activation.updated after commit and lock release. GET /api/v1/sessions/:id/context-activation resolves ordered IDs against the current world. See [session activation](docs/runtime/server-narrative.md#会话上下文激活).

- Server narrative logs are run-scoped single lines: local timestamp, event and compact JSON with runId/sessionId. Context returns content-free diagnostics for the frozen activation and final request; raw provider payload/final SDK diagnostics stay outside business events and storage. Log full non-delta lifecycle, model calls and settlement; distinguish prepared output from committed persistence. Redact explicit credentials and isolate serialization/sink/observer failures from execution.

- Preset files require type, name and the same config used by HTTP and SQLite (schemaVersion 6). Initialization resets stored v5 presets once and redirects their active references to the standard preset. Local model bindings stay outside the portable document. A narrative preset may bind a local model. A null session model follows the current narrative preset at each send or regeneration. Capture the effective model for that execution, including summary and usage. Presets store optional temperature, topP, frequencyPenalty and presencePenalty independently of the model. Carry the accepted snapshot to both narrative and summary calls. The Pi request adapter resolves an explicit thinking level with the SDK catalog before applying verified route- and mode-specific sampling overrides. An omitted level retains the existing enabled default. Record explicit adjustments in model diagnostics and preserve explicit zero, exact precision and omitted keys through Web and portable files.

- Session settings persist the optional replyAssistGoal in runtime_config.reply_assist_goal. The Composer supports narrative submission, stop and regeneration.

- Plugin settings, world components, static world documents and session stages use ComponentFrame and the isolated /frame.html entry. Validate the window, origin, protocol version and nonce before sending init.root. Only the renderer selects by root kind. Component SDK calls use host-bound objects; third-party network requests originate in the iframe. Release the port on navigation or unmount.
- The launch session uses a bound, cache-free Host, one named SSE stream and an isolated frame with the platform Composer. The platform consumes session.context_activation.updated locally and forwards all other native event/data envelopes intact. Run queries expose exact status, stop reason, physical tip and execution ID. The stage SDK exposes reactive status and latestRunId. Clear the latest ID when the connection is unknown, calibrate from the newest logical Run on reconnect, and retain its ID through regeneration and settlement. Author components use the package root. The default root uses the SDK reader. Enabled plugin UI comes from GET /api/v1/plugins/stage-components. Load qualified component imports in the same isolated compiler and SDK as card-local modules; world state UI belongs to the card. See [Web runtime](docs/runtime/web-runtime.md) and [SDK](docs/sdk/README.md).

- Install third-party packages through the plugin page and multipart POST /api/v1/plugins/install. Validate the package and its Hook declarations before making its settings and components available. Incomplete installs require explicit retry or reimport. Reimporting an ordinary plugin requires showing the installed and incoming versions and confirming the exact ZIP against the current installation. If only the destination directory exists, confirm replacement of its files before creating a new installation. Replacing a ready installation preserves its enablement, KV, audit settings and Run records.
- On startup load registered plugins and preserve saved enablement and KV. The distribution ships an empty initial plugin list. The three optional ZIPs are archived under `resource/plugins/`. Inspect Hook declarations in the isolated runtime. Installation and narrative execution never dispatch them. Regeneration clears old plugin Run records. See [Server plugins](docs/runtime/server-plugins.md).
- Group plugin application flows under `apps/server/src/domains/plugins/` with one public entry for installation and stage Run record queries. Bind reads to an accessible session, its Run, and an enabled stage plugin available to the world. Narrative owns settlement and regeneration transactions.
- Presets contain system and custom prompts and the context marker. The preset editor reads preset data independently of the plugin catalog. Plugin packages expose runtime Hooks and UI through the manifest.
- Plugin display translations are loaded from manifest-declared files only on the first catalog read per loaded package. Return them in the plugins list and resolve name and description independently against the active UI locale.
- World TSX imports public components from enabled plugins by package-qualified name. Resolve them at stage load. World imports, session creation and narrative admission are independent of the plugin catalog. Plugin Run reads are scoped to the accessible session, Run and enabled component plugin.

- Stage dictation starts from a trusted host control. Keep microphone and native speech access outside author documents and the public SDK. A short press latches dictation until stopped. Only a continuous two-second hold and release may submit a confirmed transcript. Replace interim hypotheses in the local draft, preserve external edits and release the recognizer when the binding ends. See [stage dictation](docs/runtime/web-runtime.md).

## Desktop distribution

- Windows x64 and macOS arm64/x64 ship the same Web management, isolated stage, SDK, Pi adapter and Server as the source distribution. Electron owns native lifecycle, private credentials transport and loopback request admission. Reuse the Web entry policy and stage CSP. Keep Electron imports outside shared application code.
- Desktop explicitly passes its platform data directory and packaged read-only resources to Server. Keep its workspace independent of source checkout data and SERVER_DATA_ROOT. Package manifest-listed initial resources, including plugin ZIPs, the plugin Worker and the SDK-enabled stage bundle. See [desktop operations](docs/runtime/desktop.md).

## Android distribution

- Android arm64 packages the shared Web management UI, isolated stage, Server, Pi, worker and manifest-listed resources with Node.js 24 Full. Kotlin owns the private runtime process, Keystore, file picker and Activity lifecycle. Keep the management capability scoped to the current main document and the resource read exception scoped to world files. Use the shared runtime packaging and loopback surface for desktop and Android.
- Android foreground recovery keeps a healthy WebView and runtime together. Preserve a disconnected Service binding for system reconnection, bound foreground retries, and rebuild only the renderer after renderer loss. Restore the trusted management route and relevant query parameters with the current runtime authorization.
- Build and verification commands, signing behavior and the distinction between host checks and device tests are documented in [Android operations](docs/runtime/android.md).

## Markdown reading styles

- Use the SDK Markdown parser and shared `.sr-markdown` typography for platform-rendered prose. `SR.MessageBody` owns message rules, component slots and user instructions. Paired Chinese and English dialogue delimiters expose quote-mark and quote-text spans after sanitization. The default stylesheet colors the delimiters and enclosed text yellow using only the foreground color; preserve source text, Markdown blockquotes, inline formatting and component slots.
- Every official Markdown root participates in the common reading stylesheet, including static frames and publication notes. WorldStory opts into message-role selectors on the body. Keep role-specific styles within that root and preserve independent SDK documents inside component slots.
- Imported styles live under the writable data root in `styles/markdown/`. An optional reading.css beside theme.css installs independently as styles/markdown/theme-<id>.css. Bundle import selects both items on the importing client. Standalone reading import selects that style. Later selection and deletion are independent. Only the management host accesses the style catalog; validated reading-style updates use the existing frame channels. See [reading styles](docs/sdk/06-rendering.md#阅读样式).
