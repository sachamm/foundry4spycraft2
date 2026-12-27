# Portable mission JSON import/export specification

This document specifies the portable JSON file format produced by **Export JSON…** and read by **Import…** in the **GC Console** (**Campaign** view). It covers the top-level envelope, every field of the mission data (`MISSION_SCHEMA = 7`), catalog identifiers, story scenes, journal pages, internal UUID rewriting, import state rules, refusal conditions, and ready-to-import examples.

All rule terms follow [the UI style guide](ui-style-guide.md): **GC** (*Game Control*), **story scenes** (in the rules sense), and **maps** (Foundry Scene documents). In prose, Caliber and objective grades use Roman numerals (I–V); in JSON they are stored as integers (`1`–`5`). Page references point to the printed Spycraft 2.0 rulebook.

---

## 1. Overview and when to use

- **Produced by:** **Export JSON…** on a mission row's menu in the GC Console's **Campaign** view.
- **Read by:** **Import…** beside **New mission…** in the **Campaign** view.
- **Format identifier:** `format: "spycraft2.mission"`, `version: 1`.
- **Filename convention:** `<slug>-mission.json` (lowercased mission name with non-alphanumeric runs replaced by `-`, falling back to `mission-mission.json`).

### Choosing between JSON import, Foundry Data import, and Adventures

| Method | What it carries | Behavior on import |
| --- | --- | --- |
| **GC Console Export JSON… / Import…** | One mission's plan, optional live/filed state, and non-summary journal pages (`text`, `image`, `pdf`, `video` paths). Maps, NPCs, and agents are referenced by ID/UUID only. | Always creates a new mission journal in **Missions**; never overwrites an existing mission. Leaves `seasonId` as given in the file; if missing or absent in the target world, **Readiness** offers **Pick season**. |
| **Foundry Adventures** (compendium) | Mission journal bundled with its maps folder, Foundry Scenes, Actors, and other journals. | Always creates a new **Planned** copy and never overwrites an existing mission journal. A seasonless mission (`seasonId: null`) automatically binds to the target world's default season on import; a foreign `seasonId` still prompts **Pick season** in Readiness. |
| **Foundry Export Data / Import Data** | Raw Foundry document JSON. | **Incompatible** with GC Console **Import…** (refused as not an exported Spycraft 2.0 mission). Foundry's **Import Data** overwrites the target journal in place instead of creating a new mission. |

---

## 2. Top-level envelope

Every portable mission file is a single UTF-8 JSON object with the following top-level keys:

| Key | JSON Type | Required | Description |
| --- | --- | --- | --- |
| `format` | `string` | Yes | Must be `"spycraft2.mission"`. |
| `version` | `integer` | Yes | Must be `1`. |
| `exportedAt` | `string` | No | ISO-8601 UTC timestamp written by **Export JSON…** (informational; ignored on import). |
| `sourceJournalId` | `string \| null` | No | Source world's `JournalEntry` ID. Used on import to rewrite absolute internal links (`JournalEntry.<sourceJournalId>…`) to the newly created journal ID. |
| `name` | `string` | No | Display name of the mission. On import, `record.name` (trimmed, if non-empty) takes precedence, then top-level `name`, then `"Imported mission"`. |
| `record` | `object` | Yes | The mission data object (`MISSION_SCHEMA = 7`). See [Section 3](#3-mission-data-record-mission_schema--7). |
| `sceneState` | `object \| null` | No | Live story-scene state exported only when `includeState` is `true` for a mission in play. Omitted when exporting a Planned mission or without state. |
| `pages` | `array` | No | Array of non-summary journal page objects. Defaults to `[]` when omitted. See [Section 6](#6-journal-pages-pages-and-internal-uuid-rewriting). |

### `sceneState` object

When present and non-null, `sceneState` is validated on import and carries the live state of the story scene being played:

| Key | JSON Type | Default on import | Validation / Behavior |
| --- | --- | --- | --- |
| `storySceneId` | `string \| null` | First key of `record.storyScenes` (or `null` if none) when `storySceneId` is omitted | If `storySceneId` is explicitly present on `sceneState`, it is kept only if it matches a key in `record.storyScenes`; otherwise it becomes `null` (including an explicit `null`). |
| `dramatic` | `boolean` | `false` | Must be a boolean if provided; otherwise refused. |
| `dcBoosts` | `integer` | `0` | Must be a safe non-negative integer if provided; otherwise refused. |
| `source` | `string \| null` | `null` | Must be a string or `null` if provided (e.g., `"dramatic"`). Empty string normalizes to `null`. |

When `includeState` is `false`, `prepareMissionImport` returns `sceneState: null` regardless of what the file contains.

---

## 3. Mission data (`record`, `MISSION_SCHEMA = 7`)

`record` holds the mission's structured data (stored on the journal at `flags.spycraft2.mission`). On import:

1. **Envelope keys stripped:** The write-path setting keys `missionId`, `rev`, and `pending` (`ENVELOPE_KEYS`) are stripped automatically if present.
2. **Strict schema check:** `completeMissionRecord()` fills missing keys with defaults, and then `missionRecordProblems()` validates the result. **Any unknown key** outside the table below (and outside `ENVELOPE_KEYS`) causes import to fail with a refusal.
3. **Authoritative `state`:** `state` must be one of `"planned"`, `"active"`, `"ended"`, or `"filed"`. If `state` is omitted, it is inferred from legacy `active`/`ended`/`threatLevel` flags (defaulting to `"planned"`). On import, `active` and `ended` are always synchronized to agree with `state` (`active = (state === "active")`, `ended = (state === "ended")`).
4. **Target-world renumbering and deduplication:**
   - `code` is uppercased; if empty or already used by another mission in the target world, a unique code is generated from the mission name (for example `CL` → `CL2`).
   - `order` is set to `maxOrder + 1` across existing missions in the target world.
   - `playedOrder` for `"active"`, `"ended"`, and `"filed"` imports keeps its positive integer if unused in the target world; otherwise it becomes `maxPlayedOrder + 1`.
   - `mapsFolderId` is always cleared to `null` (source-world Scene folders do not exist in the target world).
5. **Date objects:** In-world dates (`date`, `endDate`, `plannedDate`) use `{ "year": <integer>, "month"?: <1..12>, "day"?: <1..31>, "hour"?: <0..23> }` or `null`.
6. **UUID-keyed maps (`names`):** Maps keyed by Foundry document UUIDs replace `.` with `|` (`uuidKey`) so Foundry document updates do not expand dotted keys into nested objects (e.g., `"Actor|abc123"` for `Actor.abc123`).

### Complete field reference (`FIELDS` in `record.mjs`)

**Class** distinguishes `plan` keys (preserved by Duplicate and `includeState: false`, with nested play results cleaned) from `result` keys (reset to defaults by Duplicate and `includeState: false`).

#### Model and identity

| Key | Class | JSON Type | Nullable | Default | Import behavior (`includeState: true` / `false`) |
| --- | --- | --- | --- | --- | --- |
| `schema` | `plan` | `integer` | No | `7` | Set to `7` (or kept if higher than `7` on `includeState: true`; reset to `7` on `false`). |
| `version` | `plan` | `integer` | No | `1` | Legacy format version number; kept (`1` on `false`). |
| `state` | `result` | `string` | No | `"planned"` | `"planned" \| "active" \| "ended" \| "filed"`. Kept on `true`; forced `"planned"` on `false`. |
| `active` | `result` | `boolean` | No | `false` | Auto-synced to `state === "active"`. |
| `ended` | `result` | `boolean` | No | `false` | Auto-synced to `state === "ended"`. |
| `damaged` | `result` | `boolean` | No | `false` | True if an earlier write had to repair invalid fields. Kept on `true`; `false` on `false`. |
| `legacy` | `result` | `boolean` | No | `false` | True for missions filed by older builds whose journal page is their written record. On `false`, reset to `false` and only `name` and `team` are kept. |
| `recordId` | `result` | `string` | Yes | `null` | Stable ID for tracking XP settlement per agent. Kept on `true` (assigned a fresh ID if `state === "planned"` and empty); fresh ID on `false`. |
| `copiedFrom` | `result` | `string` | Yes | `null` | Source journal ID for copies. Kept on `true`; `null` on `false`. |
| `mirrorOf` | `result` | `integer` | No | `0` | Revision counter mirrored from the world setting. Kept on `true`; `0` on `false`. |

#### Order, schedule, and anchors

| Key | Class | JSON Type | Nullable | Default | Import behavior (`includeState: true` / `false`) |
| --- | --- | --- | --- | --- | --- |
| `name` | `plan` | `string` | No | `""` | Resolved from `record.name`, else top-level `name`, else `"Imported mission"`. |
| `code` | `plan` | `string` | No | `""` | Uppercased; deduplicated against existing world mission codes. |
| `seasonId` | `plan` | `string` | Yes | `null` | Kept as given. If `null` or missing in the target world, Readiness offers **Pick season**. |
| `order` | `result` | `number` | No | `0` | Always set to `maxOrder + 1` in the target world. |
| `playedOrder` | `result` | `integer` | Yes | `null` | Deduplicated positive integer for `active`/`ended`/`filed` on `true`; `null` on `false`. |
| `date` | `plan` | `object` | Yes | `null` | In-world date `{ year, month?, day?, hour? } \| null`. On `false`, restored from `plannedDate` if present. |
| `ownYear` | `plan` | `integer` | Yes | `null` | Optional override year for historical pricing/gear. Kept on both. |
| `endDate` | `result` | `object` | Yes | `null` | In-world date recorded when the mission ended. Kept on `true`; `null` on `false`. |
| `plannedDate` | `result` | `object` | Yes | `null` | Original planned date saved if Start re-dated the mission. Kept on `true`; `null` on `false` (after restoring `date`). |
| `playedAt` | `result` | `any` | Yes | `null` | Real-world timestamp when played/filed. Kept on `true`; `null` on `false`. |
| `startedAt` | `result` | `number` | Yes | `null` | Real-world epoch ms when started. Kept on `true`; `null` on `false`. |
| `periodKey` | `result` | `any` | Yes | `null` | Usage period key. Replaced with a fresh period key when adopted live; `null` on `false`. |
| `startAnchors` | `result` | `object` | No | `{}` | Downtime date anchors recorded at Start (`{ [actorId]: { year, month, day } }`). Kept on `true`; `{}` on `false`. |
| `endAnchors` | `result` | `object` | Yes | `null` | Downtime anchors at End. Kept on `true`; `null` on `false`. |

#### Mission plan

| Key | Class | JSON Type | Nullable | Default | Import behavior (`includeState: true` / `false`) |
| --- | --- | --- | --- | --- | --- |
| `published` | `plan` | `boolean` | No | `false` | Marks a mission authored for publication (keeps fixed figures and suppresses per-story-scene XP warnings). Kept on both. |
| `mapsFolderId` | `plan` | `string` | Yes | `null` | Always cleared to `null` on import. |
| `keepFolder` | `result` | `boolean` | No | `false` | Internal copy flag used by Adventure imports. Kept on `true`; `false` on `false`. |
| `storyScenes` | `plan` | `object` | No | `{}` | Map of `{ [sceneId]: StoryScene }`. `notesPageId` and `handouts` are rewritten to new IDs; `played` and `dramaticBypassed` are cleared on `false`. |
| `dramaticOverride` | `plan` | `any` | Yes | `null` | Manual count of scripted dramatic story scenes (`integer \| null`). Kept on both. |
| `baseXpOverride` | `plan` | `integer` | Yes | `null` | Manual base XP total set by the GC (`integer >= 0 \| null`). Kept on both. |
| `caliber` | `plan` | `integer` | No | `1` | Mission Caliber (`1`–`5`, corresponding to Caliber I–V). Kept on both. |
| `threatAdjust` | `plan` | `integer` | No | `0` | Optional Threat Level shift (`−2` to `+2`, p.423). Kept on both. |
| `threatOverride` | `plan` | `integer` | Yes | `null` | Manual Threat Level override (`1`–`20 \| null`). Kept on both. |
| `team` | `plan` | `array` | No | `[]` | Array of target-world Agent `Actor` IDs (`string[]`). Kept on both (non-matching IDs are ignored gracefully in another world). |
| `objectives` | `plan` | `array` | No | `[]` | Mission objectives. Play result keys (`complete`, `doneIn`) stripped on `false`. |
| `antagonists` | `plan` | `array` | No | `[]` | Mission antagonists. Play result keys (`encountered`, `promoted`) stripped on `false`. |
| `dramaticScenes` | `plan` | `integer` | No | `1` | Scripted dramatic scene count for missions without `storyScenes`. Kept on both. |
| `security` | `plan` | `array` | No | `[]` | Table 7.9 security devices. Play result keys (`overcome`, `overcomeIn`, `ignored`) stripped on `false`. |
| `gearRestrictions` | `plan` | `any` | No | `[]` | Table 7.8 gear restrictions (`array` of entries). `ignored` stripped on `false`. |
| `exposure` | `plan` | `array` | No | `[]` | Table 7.7 exposure objectives. `ignored` stripped on `false`. |
| `bundle` | `plan` | `array` | No | `[]` | Mission bundle gear picks. Kept on both. |
| `bundleCommonItems` | `plan` | `number` | No | `0` | Count of Common Items in the mission bundle (`0`–`1000`, −1 XP each). Kept on both. |
| `timeLimit` | `plan` | `any` | No | `false` | `boolean` or `{ "ignored"?: boolean }` (+50 XP, or +25 XP if ignored). `ignored` stripped on `false`. |
| `qualities` | `plan` | `array` | No | `[]` | Mission-level campaign qualities. Non-scripted (`scripted: false`) entries and `ignored` are stripped on `false`. |
| `otherComplications` | `plan` | `array` | No | `[]` | Custom placed complications. Play result keys stripped on `false`. |
| `scriptedEvents` | `plan` | `array` | No | `[]` | Held GC events (pp.399–404). Entries with `source: "liquidation"` are stripped on `false`. |
| `notes` | `plan` | `string` | No | `""` | Legacy short notes string (longer GC notes live on the `gcNotes` journal page). Kept on both. |

#### Run results

All keys below are classed `result`: kept when `includeState: true` and reset to defaults when `includeState: false`.

| Key | Class | JSON Type | Nullable | Default | Description |
| --- | --- | --- | --- | --- | --- |
| `threatLevel` | `result` | `integer` | Yes | `null` | Fixed Threat Level locked when the mission started (`1`–`20`). |
| `threatBase` | `result` | `integer` | Yes | `null` | Unadjusted base Threat Level before `threatAdjust` was applied. |
| `teamLevels` | `result` | `array` | Yes | `null` | Snapshot of team Career Levels at Start. |
| `threatAdjustApplied` | `result` | `integer` | Yes | `null` | Effective Threat Level adjustment actually applied (clamped within 1–20, used for Table 7.5 standing). |
| `dramaticOutcome` | `result` | `any` | Yes | `null` | Stored outcome `{ scripted, ran, bypassed }` when computed/saved at End. |
| `qualitiesAtEnd` | `result` | `array` | Yes | `null` | Snapshot of active season + mission qualities at End. |
| `infractions` | `result` | `array` | No | `[]` | Exposure infractions recorded during the mission. |
| `scenesPlayed` | `result` | `integer` | No | `0` | Count of played story scenes. |
| `standingPaid` | `result` | `object` | No | `{}` | Map of `{ [actorId]: true }` for agents already paid standing. |
| `settleWaived` | `result` | `object` | No | `{}` | Map of `{ [actorId]: true }` for agents marked **Won't settle**. |
| `settlementFigures` | `result` | `object` | Yes | `null` | Fixed XP figures saved when the mission ended (e.g., `{ baseXP, threatLevel, … }`). |
| `triumphMessageId` | `result` | `string` | Yes | `null` | Chat message ID of the posted XP report card. |
| `reportPosted` | `result` | `boolean` | No | `false` | Whether the XP report card was posted. |
| `names` | `result` | `object` | No | `{}` | Cached display names keyed by `uuidKey(uuid)` (`.` replaced with `|`) for fallback when linked documents are absent. |

---

## 4. Row schemas and valid catalog IDs

Row lists (`objectives`, `antagonists`, `security`, `otherComplications`, `scriptedEvents`) identify each row by `entry.key ?? entry.id`. Story scenes reference rows by this same identifier (no `.` characters). Keep row identifiers unique **across all row lists** in a mission (not just within a single list), because `storyScenes[id].played.rows` stores per-scene results in one shared map keyed by row identifier. When `includeState: false`, play-result keys (`complete`, `doneIn`, `encountered`, `promoted`, `overcome`, `overcomeIn`, `ignored`) are stripped from every row object.

### `objectives[]`

```json
{
  "id": "obj-ledger",
  "name": "Retrieve the shipping ledger",
  "grade": 3,
  "critical": true,
  "secondary": false,
  "scenes": 1,
  "scenesOverride": null,
  "complete": false
}
```

- `id` (or `key`): unique string within `objectives` (no `.`).
- `name`: objective label.
- `grade`: positive integer (`1`–`5` for Grades I–V, 25 XP × grade × story scenes; grades above 5 produce a warning in `missionBaseXP`).
- `critical`: boolean. First critical objective is free; each additional adds +25 XP; having zero critical objectives costs −50 XP.
- `secondary`: optional boolean (p.430).
- `scenes`: optional positive integer fallback when no story scenes list the objective; `scenesOverride` (optional integer `0`–`1000`) overrides derived story-scene counts.
- `complete`, `doneIn`: result fields (set during play, stripped on `includeState: false`).

### `antagonists[]`

```json
{
  "id": "ant-guard",
  "uuid": null,
  "typeKey": null,
  "name": "Harbor Guard",
  "actorName": null,
  "xp": 120,
  "type": "standard",
  "full": false,
  "scenes": 1,
  "encountered": false
}
```

- `id` (or `key`): unique string within `antagonists` (no `.`).
- `name`: display name; `actorName` (optional string) stores the linked actor's name.
- `uuid`, `typeKey`: optional Foundry Actor or Compendium UUID (`null` for unlinked antagonists).
- `type`: `"standard"` (pays `xp` once per mission) or `"special"` (pays `xp × 4` once per mission, or 300 XP per story scene when `full: true`).
- `full`: boolean (only valid with `type: "special"`; pays 300 XP per story scene).
- `xp`: non-negative integer XP value.
- `scenes`, `scenesOverride`: optional integer counts (used for `full` or `promoted` antagonists).
- `encountered`, `promoted`: result fields (stripped on `includeState: false`).

### `security[]` and Table 7.9 device IDs

Security device XP scales with Power Rating (`PR`), so each row **must** supply an explicit numeric `xp` (otherwise `missionBaseXP` warns that the device is unknown or missing XP).

```json
{
  "key": "sec-keypad",
  "id": "electronic-keypad-lock",
  "name": "Electronic keypad lock",
  "pr": 4,
  "xp": 8,
  "count": 1
}
```

- `key`: unique row ID referenced by `storyScenes[].complications`.
- `id`: catalog ID from Table 7.9 (`src/data/gc-tables.json`).
- `name`: label (defaults to `id`).
- `pr`: optional integer Power Rating (omit when unused rather than storing `0`).
- `xp`: resolved non-negative integer XP (`PR × multiplier`).
- `count`: positive integer fallback count when not listed in any story scene.

**Valid Table 7.9 security device IDs (55 total):**

- **Locks (16):** `badge-card-strip-reader` (PR × 2), `car-door-lock` (PR × 3), `combination-lock` (PR × 2), `dead-bolt-lock` (PR × 6), `door-hinge` (PR × 1), `electronic-keypad-lock` (PR × 2), `finger-palm-print-scanner` (PR × 4), `maglock` (PR × 7), `padlock` (PR × 1), `puzzle-box` (PR × 6), `retinal-dna-scanner` (PR × 8), `safe-lock` (PR × 7), `signature-analyzer` (PR × 6), `tumbler-lock` (PR × 3), `vault-lock` (PR × 10), `voice-print-scanner` (PR × 6).
- **Sensors (13):** `chemical-sniffer` (PR × 8), `circuit-wires-embedded` (PR × 8), `contact-plate` (PR × 4), `heat-sensor` (PR × 10), `metal-detector` (PR × 6), `motion-sensor` (PR × 8), `noise-sensor` (PR × 8), `pressure-plate` (PR × 8), `tripwire` (PR × 4), `tripwire-laser` (PR × 6), `vibration-sensor` (PR × 8), `video-camera` (PR × 6), `x-ray-checkpoint` (PR × 6).
- **Traps (26):** `acid-jet` (PR × 10), `automated-weapon-explosive` (PR × 8), `automated-weapon-handgun` (PR × 5), `automated-weapon-rifle` (PR × 8), `automated-weapon-tactical` (PR × 10), `bear-trap` (PR × 6), `cage-trap` (PR × 4), `crushing-wall` (PR × 4), `crushing-wall-spiked` (PR × 4), `electrified-surface` (PR × 4), `fire-jet` (PR × 10), `flooding-chamber` (PR × 4), `gas-vent` (PR × 4), `hydraulic-buzz-saw` (PR × 6), `klaxon` (PR × 6), `laser-mesh` (PR × 10), `laser-turret` (PR × 10), `net-gun` (PR × 6), `pit` (PR × 4), `pit-spiked` (PR × 4), `poison-dart` (PR × 6), `spring-loaded-blade` (PR × 4), `spring-loaded-ram` (PR × 4), `steam-jet` (PR × 6), `strobe-flash` (PR × 8), `ultrasonic-siren` (PR × 8).

### `gearRestrictions[]` and Table 7.8 IDs

```json
{
  "key": "gear-1",
  "id": "minus-1-gear-pick-players-choice",
  "count": 1,
  "names": []
}
```

`names` (up to 12 strings) is used only with `restricted-weapon-options` or `restricted-gadget-options` to list the allowed weapon models or gadget Mechanisms.

| ID | Label | Base XP |
| --- | --- | --- |
| `minus-1-gear-pick-players-choice` | −1 gear pick, player picks | +25 |
| `minus-1-gear-pick-gcs-choice` | −1 gear pick, GC picks | +50 |
| `minus-2-gear-picks-players-choice` | −2 gear picks, player picks | +75 |
| `minus-2-gear-picks-gcs-choice` | −2 gear picks, GC picks | +100 |
| `minus-3-gear-picks-players-choice` | −3 gear picks, player picks | +125 |
| `minus-3-gear-picks-gcs-choice` | −3 gear picks, GC picks | +150 |
| `restricted-weapon-options` | Weapons limited to 12 GC-picked models | +75 |
| `restricted-gadget-options` | Gadgets limited to 12 GC-picked Mechanisms | +75 |

### `exposure[]` and Table 7.7 IDs

```json
{
  "key": "exp-anon",
  "id": "maintain-anonymity"
}
```

| ID | Objective | Base XP |
| --- | --- | --- |
| `adhere-to-honor-code` | Adhere to Honor Code | +0 |
| `avoid-incidents` | Avoid "Incidents" | +25 |
| `avoid-noise` | Avoid "Noise" | +50 |
| `complete-critical-objective-complication` | Complete Critical Objective (Complication) | +25 |
| `cooperation-with-others` | Cooperation With Others | +0 |
| `maintain-anonymity` | Maintain Anonymity | +25 |

### `qualities[]` and campaign quality IDs

```json
{
  "id": "tense",
  "scripted": true
}
```

- `scripted`: `true` for qualities planned into the mission (counted in `missionBaseXP` and kept on `includeState: false`); `false` for qualities bought with GC action dice during play (stripped on `includeState: false`).
- `seasonOnly: false` qualities may be scripted on a single mission; `seasonOnly: true` qualities belong on a season rather than an individual mission.

**Mission-eligible campaign qualities (`seasonOnly: false`, 24 total):**

`black-and-white` (+0), `bleak` (+75), `blockbuster` (+0), `bloodbath` (+0), `bottomless-clip` (−25), `bulletproof` (−75), `cakewalk` (−75), `catch-phrase` (−25), `comedy-of-errors` (+75), `corrupt` (−25), `diplomatic` (−25), `gritty` (+100), `mellow` (−75), `omni-competent` (−100), `paranoid` (+0), `rare-spectacle` (+25), `speed-frame` (−25), `spirited` (−50), `subtle` (−50), `tense` (+75), `thriller` (+25), `violent` (+50), `virtuous` (+25), `wire-fu` (−25).

**Season-only campaign qualities (`seasonOnly: true`, 36 total):**

`big-budget` (+0), `the-circuit` (+0), `clandestine` (+0), `common-spectacle` (−25), `elite-ops` (+0), `faction` (+0), `fast-attributes` (−75), `fast-feats` (−50), `fast-growth` (+0), `fast-interests` (−25), `fast-proficiencies` (−25), `feat-purchase` (+0), `fragile` (+0), `freelance` (+0), `gladiators` (+0), `the-great-game` (+0), `guerilla-warfare` (+0), `gunmen` (+0), `historical` (+0), `hybrid` (+0), `jack-of-all-trades` (+0), `the-market` (+0), `mercenary` (+0), `modular` (+0), `revolving-door` (+0), `routine` (+0), `shoe-string-budget` (+0), `slow-attributes` (+75), `slow-feats` (+50), `slow-growth` (+0), `slow-interests` (+25), `slow-proficiencies` (+25), `small-screen` (+25), `soap` (+0), `strange-providence` (+0), `style-over-substance` (+0).

### `bundle[]` and `bundleCommonItems`

```json
{
  "key": "bnd-radio",
  "name": "Encrypted field radios",
  "caliber": 2,
  "count": 1
}
```

- `bundle[]`: each pick has `key`, `name`, `caliber` (`1`–`5`, for Caliber I–V; −10 XP × caliber × `count`), and `count` (integer `1`–`99`).
- `bundleCommonItems`: integer `0`–`1000` (−1 XP per Common Item).

### `timeLimit`

Either a boolean (`false` or `true`, adding +50 XP when `true`) or `{ "ignored": true }` (halved, rounded up, to +25 XP).

### `otherComplications[]`

```json
{
  "key": "comp-fog",
  "name": "Harbor fog bank",
  "xp": 50
}
```

- `key`: unique string referenced by `storyScenes[].complications`.
- `name`: label.
- `xp`: integer XP (may be positive or negative).

### `scriptedEvents[]` and valid event IDs

```json
{
  "key": "evt-attention",
  "id": "undesired-attention",
  "name": "Undesired Attention",
  "cost": 2
}
```

- `key`: unique string referenced by `storyScenes[].events`.
- `id`: catalog event ID from `src/data/gc-tables.json`.
- `name`: display label.
- `cost` (or `dice`): optional GC action die cost (`1`–`4`).
- `source`, `actor`: optional runtime metadata (entries with `source: "liquidation"` are added by Start's liquidation check and stripped on `includeState: false`).

**Valid GC event IDs (`events` in `src/data/gc-tables.json`, 14 total, each cost 1–4 GC dice):**

`endangered-bystanders`, `hazards`, `marked-for-death`, `mistaken-identity`, `natures-fury`, `responsibility`, `rival-approach`, `shoddy-worthless-item`, `surprise-chase`, `surprise-combat`, `thief`, `under-review`, `undesired-attention`, `wanted`.

### `infractions[]`

Recorded during play or Wrap-up (result data; reset to `[]` on `includeState: false`):

```json
{
  "id": "inf-1",
  "actor": "actorId000000001",
  "name": "Suspicious act seen by 1–10 people",
  "currency": "reputation",
  "penalty": -1,
  "at": 1767000000000
}
```

`currency` is `"reputation"` or `"netWorth"`, and `penalty` is a negative number.

---

## 5. Story scenes (`record.storyScenes`)

`record.storyScenes` is an object mapping each story scene ID (`string`) to a story scene object. Missing keys on any story scene object are filled from `defaultStoryScene(scene.kind)` during import.

| Key | Class | JSON Type | Default | Description |
| --- | --- | --- | --- | --- |
| `sort` | `plan` | `number` | `0` | Plan order (ascending; ties break by scene ID). |
| `title` | `plan` | `string` | `""` | Display title of the story scene. |
| `kind` | `plan` | `string` | `"standard"` | Required choice: `"intel"`, `"standard"`, or `"dramatic"`. Intel Phase earns no XP of its own. |
| `style` | `plan` | `string \| null` | `null` | Optional narrative style: `null`, `"cutscene"`, `"dream"`, `"flashback"`, `"montage"`, `"opening"`, or `"parallel"`. |
| `ownYear` | `plan` | `integer \| null` | `null` | Optional override year (used by `"flashback"` story scenes for historical pricing/gear). |
| `maps` | `plan` | `string[]` | `[]` | Array of Foundry `Scene` IDs (the first entry is the main map). |
| `objectives` | `plan` | `string[]` | `[]` | Row IDs matching `record.objectives[].id` (or `.key`). |
| `antagonists` | `plan` | `object[]` | `[]` | Array of `{ "key": "<antagonistId>", "place"?: <integer\|null>, "mayTurnUp"?: <boolean> }`. `mayTurnUp: true` excludes a full special NPC listing from planned XP. |
| `complications` | `plan` | `string[]` | `[]` | Row keys matching `record.security[].key` or `record.otherComplications[].key`. |
| `events` | `plan` | `string[]` | `[]` | Row keys matching `record.scriptedEvents[].key`. |
| `leadsTo` | `plan` | `string[]` | `[]` | Story scene IDs that this story scene can branch into. |
| `handouts` | `plan` | `string[]` | `[]` | Foundry document/page UUIDs (used on the Intel Phase; internal links are rewritten on import). |
| `notesPageId` | `plan` | `string \| null` | `null` | `_id` of this story scene's notes page in `pages[]`. Remapped to the new page ID on import, or set to `null` if no matching page exists in `pages[]`. |
| `played` | `result` | `object \| null` | `null` | `null` until played; once played, `{ session?, at?, order?, counted?, ranDramatic?, rows?: { [rowKey]: RowResult } }`. Reset to `null` on `includeState: false`. |
| `dramaticBypassed` | `result` | `boolean` | `false` | Set by End when a scripted dramatic story scene was bypassed by the team (counts half). Reset to `false` on `includeState: false`. |
| `extra` | `plan` | `boolean` | `false` | `true` for an extra story scene added during play outside the plan. |

### `ROW_RESULTS` (`played.rows` values)

Every value in `storyScenes[id].played.rows` must be one of the 8 strings in `ROW_RESULTS`:

| Value | Applies to | XP weight in a counted story scene |
| --- | --- | --- |
| `"open"` | Objective | Full (1) once the objective is completed |
| `"done"` | Objective | Full (1) |
| `"counted"` | Complication | Full (1) |
| `"overcome"` | Complication | Full (1) |
| `"bypassed"` | Complication | Half (0.5, rounded up) |
| `"faced"` | Antagonist | Full (1) for full/promoted special NPCs; once per mission for others |
| `"nothere"` | Objective / Complication | None (0) |
| `"notfaced"` | Antagonist | None (0) |

---

## 6. Journal pages (`pages[]`) and internal UUID rewriting

### Supported page types and fields

- **Allowed `type` values:** `"text"`, `"image"`, `"pdf"`, `"video"`.
- **Omitted summary page:** The generated Mission summary page (`type: "mission"`, fixed `_id: "sc2MissionSummry"`) is excluded on export and skipped on import (Foundry regenerates it automatically for the new journal).
- **Refused types:** Any other `type` (for example a page type added by a third-party module) is refused on both export and import.
- **Supported page fields:** `_id` (or `id`), `name`, `type`, `sort`, `title` (object), `text` (object, e.g. `{ content, markdown?, format }`), `image` (object), `video` (object), `src` (string path to media/PDF), and `flags` (object).
- **System page flags:**
  - `flags.spycraft2.gcNotes: true` — identifies the mission's private **GC notes** page shown in Prep.
  - `flags.spycraft2.afterActionNotes: true` — identifies the **After-action notes** page added when a mission is filed; omitted when exporting or importing with `includeState: false`.
- **Ownership:** On import, every page is forced to `ownership: { default: 0 }` (`NONE`, hidden from players), regardless of what ownership the source journal had.
- **ID remapping:** Every imported page receives a fresh ID so it never collides with existing documents. Duplicate `_id` values inside `pages[]` are refused.

### Internal UUID rewriting (`rewriteInternalUuids`)

When importing, every page's `text.content` and `text.markdown`, as well as every `storyScenes[id].handouts[]` entry, has internal references rewritten to the new `journalId` and fresh page IDs:

| Pattern in file | Rewritten to | Requires `sourceJournalId`? |
| --- | --- | --- |
| `JournalEntry.<sourceJournalId>.JournalEntryPage.<oldPageId>` | `JournalEntry.<newJournalId>.JournalEntryPage.<newPageId>` | Yes |
| `JournalEntry.<sourceJournalId>.JournalEntryPage.sc2MissionSummry` | `JournalEntry.<newJournalId>.JournalEntryPage.sc2MissionSummry` | Yes |
| `.JournalEntryPage.<oldPageId>` | `.JournalEntryPage.<newPageId>` | No |
| `@UUID[.<oldPageId>]` or `@UUID[.<oldPageId>#heading]` | `@UUID[.<newPageId>]` or `@UUID[.<newPageId>#heading]` | No |
| `JournalEntry.<sourceJournalId>` (self-link without `.JournalEntryPage.`) | `JournalEntry.<newJournalId>` | Yes |

Compendium links (such as `Compendium.<pkg>.<pack>.JournalEntry.<id>`) and links to other journals are left untouched.

---

## 7. Import semantics (`includeState`) and refusal errors

### Behavior by file state and `includeState`

When importing a non-Planned file in the UI, **Import…** asks whether to **Include the mission state** (checked by default; disabled if the file is Active or Ended and another mission is already in play).

| File `record.state` | `includeState: true` | `includeState: false` |
| --- | --- | --- |
| **Planned** | Arrives **Planned**, last in planned order (`maxOrder + 1`), fresh `recordId` if empty. | Same as `includeState: true` (plan alone, Planned, last in planned order). |
| **Filed** | Arrives **Filed** with its results and `After-action notes` page, keeping its `playedOrder` if unused (else `maxPlayedOrder + 1`). Agents are not modified; unsettled world agents show as still to settle. | Arrives **Planned** via `copyReset(..., { exact: true })`, last in planned order, with results and `After-action notes` stripped, `date` restored from `plannedDate`, and `sceneState: null`. |
| **Active** or **Ended** | Refused if another mission is already in play. Otherwise created initially as Planned and atomically adopted via `adoptImportedMission`: becomes the mission in play in that state, starts a fresh mission usage period and story-scene period (resetting once-per-mission/story-scene uses and clearing standard NPC damage), restores `sceneState`, and mirrors any outgoing Filed mission (clearing its Undo file). Does **not** run Start's liquidation check, downtime healing, GC action dice resize, clock advance, or season switch. | Arrives **Planned** with its plan alone, last in planned order; nothing currently in play is touched. |

For a `legacy: true` file imported with `includeState: false`, only `name` and `team` are kept and `pages` is emptied (its journal pages are its written record).

### Complete list of refusal conditions

#### Pre-creation refusals (nothing is created)

`readMissionFile`, `prepareMissionImport`, and `importMission`'s pre-create check throw a `Refusal` before `JournalEntry.create` runs, so **nothing is created in the world** in any of these cases:

1. Input string is not valid JSON (`That file is not valid JSON.`).
2. Payload is not a plain object or `format !== "spycraft2.mission"` (`That file is not an exported Spycraft 2.0 mission.`).
3. `version !== 1` (`That exported mission uses an unsupported file version.`).
4. `record` is missing or not a plain object (`The exported mission file is missing its mission data.`).
5. `pages` is provided and not an array (`The exported mission's pages list is not valid.`).
6. `record.state` is provided and not one of `"planned"`, `"active"`, `"ended"`, `"filed"` (`The exported mission has an unknown state: …`).
7. `sceneState` is provided (and non-null) and is not a plain object, or has a non-boolean `dramatic`, a negative or non-integer `dcBoosts`, or a non-string/non-null `source` (`The exported mission's scene state is not valid.`).
8. Any element in `pages` is not a plain object (`The exported mission contains an invalid page entry.`).
9. Any page has a `type` outside `"text"`, `"image"`, `"pdf"`, `"video"` (after skipping `"mission"`) (`The exported mission contains an unsupported page type: …`).
10. Two pages in `pages` share the same non-empty `_id`/`id` (`The exported mission contains duplicate page IDs.`).
11. Any page has a non-object `title`, `text`, `image`, `video`, or `flags`, or a non-string `src` (`The exported mission contains malformed page data (…).`).
12. `missionRecordProblems(normalized)` reports any missing/wrong-type field, unknown key, invalid story scene, or invalid `ROW_RESULTS` value (`The exported mission data is not valid: …`).
13. Importing an `"active"` or `"ended"` file with `includeState: true` while another mission is already in play (`Another mission (…) is already in play. …`).

#### Live adoption outcomes (`adoptImportedMission`)

An `"active"` or `"ended"` import with `includeState: true` creates its journal initially as Planned and then runs `adoptImportedMission` through the lead GC. If adoption does not complete immediately, `importMission` throws a `Refusal` and handles the newly created journal in one of two ways:

14. **Unbegun live adoption (temporary journal deleted):** When the lead GC turns the adoption away before it begins — for example, another mission entered play, the journal disappeared before adoption, another console held a busy/pending/failed earlier step, or the lead GC definitely never received the request (`refused`, `busy`, `moved`, `pending`, `failed` from an earlier step, or certain `noAnswer`), and the `mission` setting neither names the journal (`missionId`) nor holds `pending.journalId` for it — the temporary Planned journal is deleted automatically. No stray mission is left behind, so the file can be imported again once the blocker clears.
15. **Begun or uncertain live adoption (journal and `pending` state retained for repair):** Once `adoptImportedMission` has begun and recorded `pending` naming the journal — for example, its `period` step stops because a resource lock is busy, an interrupted GC payment awaits review, an interrupted Start awaits usage-period review, or a setting write fails mid-step — or when the lead GC's response is uncertain (`noAnswer` with `uncertain: true`, `leadLeft`, `lost`, `takenOver`) or the setting already names the journal, **both the newly created journal and the `pending` operation state are kept**. After the blocking review or lock clears, reconciliation/repair (**Try again** or `reconcileMissions`) finishes adopting the retained journal into play. **Do not import the file again while a begun or uncertain adoption is awaiting repair**, as doing so can create a duplicate mission.

---

## 8. Ready-to-import JSON examples

Both examples below are valid `spycraft2.mission` v1 payloads ready for **Import…** in the GC Console.

### Example 1: Minimal Planned mission

An Intel Phase, two story scenes (one standard, one scripted dramatic), one critical objective, one standard antagonist, and a Briefing page:

```json
{
  "format": "spycraft2.mission",
  "version": 1,
  "name": "Signal at Pier Nine",
  "record": {
    "schema": 7,
    "state": "planned",
    "name": "Signal at Pier Nine",
    "code": "PN",
    "caliber": 2,
    "date": { "year": 2006, "month": 4, "day": 14 },
    "objectives": [
      {
        "id": "obj-beacon",
        "name": "Recover the coastal transponder",
        "grade": 3,
        "critical": true
      }
    ],
    "antagonists": [
      {
        "id": "ant-watch",
        "name": "Pier Watchman",
        "xp": 120,
        "type": "standard",
        "full": false
      }
    ],
    "storyScenes": {
      "intel": {
        "sort": 0,
        "title": "Intel Phase",
        "kind": "intel",
        "notesPageId": "page-briefing"
      },
      "scene-pier": {
        "sort": 1,
        "title": "Foggy Berth",
        "kind": "standard",
        "objectives": ["obj-beacon"],
        "antagonists": [{ "key": "ant-watch", "place": 4 }],
        "leadsTo": ["scene-tug"]
      },
      "scene-tug": {
        "sort": 2,
        "title": "Tugboat Intercept",
        "kind": "dramatic",
        "objectives": ["obj-beacon"],
        "antagonists": [{ "key": "ant-watch", "place": 2 }]
      }
    }
  },
  "pages": [
    {
      "_id": "page-briefing",
      "name": "Briefing",
      "type": "text",
      "sort": 100000,
      "text": {
        "content": "<p>A relay transponder went dark at Pier Nine before dawn. Retrieve it before the harbor tug departs.</p>",
        "format": 1
      }
    }
  ]
}
```

### Example 2: Complete multi-scene Planned mission

Exercises objectives, standard and full special antagonists (with `mayTurnUp`), Table 7.9 security devices, Table 7.8 gear restriction, Table 7.7 exposure objectives, a mission-level campaign quality, a time limit, a mission bundle with Common Items, a custom complication, a held GC event, `leadsTo`, internal `@UUID` links and handouts, `spycraft2.gcNotes`, and per-scene notes pages:

```json
{
  "format": "spycraft2.mission",
  "version": 1,
  "exportedAt": "2026-12-27T12:00:00.000Z",
  "sourceJournalId": "srcJournal000001",
  "name": "Amber Relay",
  "record": {
    "schema": 7,
    "state": "planned",
    "name": "Amber Relay",
    "code": "AR",
    "caliber": 3,
    "threatAdjust": 1,
    "date": { "year": 2008, "month": 11, "day": 3, "hour": 21 },
    "objectives": [
      {
        "id": "obj-cipher",
        "name": "Copy the relay cipher module",
        "grade": 3,
        "critical": true,
        "secondary": false
      },
      {
        "id": "obj-manifest",
        "name": "Photograph the courier manifest",
        "grade": 2,
        "critical": false,
        "secondary": true
      }
    ],
    "antagonists": [
      {
        "id": "ant-sentry",
        "name": "Station Sentry",
        "xp": 150,
        "type": "standard",
        "full": false
      },
      {
        "id": "ant-broker",
        "name": "Maren Solis",
        "xp": 300,
        "type": "special",
        "full": true
      }
    ],
    "security": [
      {
        "key": "sec-keypad",
        "id": "electronic-keypad-lock",
        "name": "Electronic keypad lock",
        "pr": 4,
        "xp": 8,
        "count": 1
      },
      {
        "key": "sec-motion",
        "id": "motion-sensor",
        "name": "Motion sensor",
        "pr": 5,
        "xp": 40,
        "count": 1
      }
    ],
    "gearRestrictions": [
      {
        "key": "gear-pick",
        "id": "minus-1-gear-pick-players-choice",
        "count": 1
      }
    ],
    "exposure": [
      {
        "key": "exp-honor",
        "id": "adhere-to-honor-code"
      },
      {
        "key": "exp-anon",
        "id": "maintain-anonymity"
      }
    ],
    "qualities": [
      {
        "id": "tense",
        "scripted": true
      }
    ],
    "timeLimit": true,
    "bundle": [
      {
        "key": "bnd-radios",
        "name": "Short-range encrypted headsets",
        "caliber": 2,
        "count": 1
      }
    ],
    "bundleCommonItems": 5,
    "otherComplications": [
      {
        "key": "comp-blackout",
        "name": "Rolling power blackout",
        "xp": 50
      }
    ],
    "scriptedEvents": [
      {
        "key": "evt-press",
        "id": "undesired-attention",
        "name": "Undesired Attention",
        "cost": 2
      }
    ],
    "storyScenes": {
      "intel": {
        "sort": 0,
        "title": "Intel Phase",
        "kind": "intel",
        "handouts": ["JournalEntry.srcJournal000001.JournalEntryPage.pageHandout00001"],
        "notesPageId": "pageBriefing0001"
      },
      "scene-arrival": {
        "sort": 1,
        "title": "Freight Concourse",
        "kind": "standard",
        "style": "opening",
        "objectives": ["obj-manifest"],
        "antagonists": [
          { "key": "ant-sentry", "place": 3 },
          { "key": "ant-broker", "place": 1, "mayTurnUp": true }
        ],
        "complications": ["sec-keypad"],
        "leadsTo": ["scene-vault", "scene-rooftop"],
        "notesPageId": "pageArrival00001"
      },
      "scene-vault": {
        "sort": 2,
        "title": "Relay Vault",
        "kind": "standard",
        "objectives": ["obj-cipher"],
        "antagonists": [{ "key": "ant-sentry", "place": 2 }],
        "complications": ["sec-motion", "comp-blackout"],
        "events": ["evt-press"],
        "leadsTo": ["scene-rooftop"],
        "notesPageId": "pageVault0000001"
      },
      "scene-rooftop": {
        "sort": 3,
        "title": "Antenna Deck Extraction",
        "kind": "dramatic",
        "objectives": ["obj-cipher"],
        "antagonists": [{ "key": "ant-broker", "place": 1, "mayTurnUp": false }],
        "notesPageId": "pageRooftop00001"
      }
    }
  },
  "pages": [
    {
      "_id": "pageBriefing0001",
      "name": "Briefing",
      "type": "text",
      "sort": 100000,
      "text": {
        "content": "<p>Review the @UUID[JournalEntry.srcJournal000001.JournalEntryPage.pageHandout00001]{concourse diagram} before entry. See @UUID[.pageArrival00001]{arrival notes} and the @UUID[JournalEntry.srcJournal000001]{mission dossier}.</p>",
        "format": 1
      }
    },
    {
      "_id": "pageHandout00001",
      "name": "Concourse Diagram",
      "type": "text",
      "sort": 200000,
      "text": {
        "content": "<p>Service elevator B connects the freight concourse to the relay vault and roof deck.</p>",
        "format": 1
      }
    },
    {
      "_id": "pageArrival00001",
      "name": "Freight Concourse notes",
      "type": "text",
      "sort": 300000,
      "text": {
        "content": "<p>Loading bay shutters close at 22:00. The keypad controls the service corridor.</p>",
        "format": 1
      }
    },
    {
      "_id": "pageVault0000001",
      "name": "Relay Vault notes",
      "type": "text",
      "sort": 400000,
      "text": {
        "content": "<p>Backup generators kick in 3 rounds after a blackout, resetting the motion sensor.</p>",
        "format": 1
      }
    },
    {
      "_id": "pageRooftop00001",
      "name": "Antenna Deck notes",
      "type": "text",
      "sort": 500000,
      "text": {
        "content": "<p>Maren Solis arrives by lift if the vault alarm tripped or the blackout lasted over a minute.</p>",
        "format": 1
      }
    },
    {
      "_id": "pageGcNotes00001",
      "name": "GC notes",
      "type": "text",
      "sort": 600000,
      "text": {
        "content": "<p>Cross-reference @UUID[.JournalEntryPage.pageVault0000001]{Relay Vault notes} if the team cuts main power early.</p>",
        "format": 1
      },
      "flags": {
        "spycraft2": {
          "gcNotes": true
        }
      }
    }
  ]
}
```
