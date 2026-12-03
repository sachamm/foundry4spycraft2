# Limited-use coverage

Reviewed for B-411 on 2026-12-03. Printed page references identify the rules source;
the tables below describe implementation, rather than reproducing rules text.

## Shared records and controls

PC and NPC sheets show **Use records and corrections** under abilities. Counters
persist in the actor's `resourceUses`. Automated workflows reserve their complete
set of counters before rolling; concurrent submissions cannot spend the same use.
A committed roll receipt survives a later chat failure without refunding its use.
Manual entries create an Undo record. The GC can correct a saved count, including
an externally resolved automated benefit, with an audit reason.

Round and combat limits require a participating, started combat. Scene, session
and mission records follow the authoritative usage-period service. Daily counters
follow the campaign date; an unset date blocks spending. Returning to a previously
visited date retains that date's spent uses. Target and task counters use stable
identifiers, with independent records for each scope. Shared allowances are spent
alongside the scoped record in one resource transaction.

The GC can add source-labelled counters for custom benefits, bind them to an owned
item, and choose a standard period, a confirmed custom boundary or no replenishment.
Changing a definition's period carries its spent count forward. Removing its source
hides the benefit without erasing history. Custom resets require a reason and reject
a second submission for the same old boundary. Owner approval delegation does not
grant configuration or reset authority.

## Catalogue audit

| Family | Coverage |
| --- | --- |
| Origins, pp.18–25 | Caustic, Cunning, Persistent, Resolute, Witty, Entertainer, Grifter, Icon, Playboy and Student now have manual session records. Persistent uses the actor's starting dice allowance. Existing origin benefits with dedicated workflows retain their existing records. |
| Classes, pp.30–51 and 68–84 | Existing class counters remain the source of automated spending. New manual records cover Lifeline, 1,000 Faces, Lead, Orders, Cool Customer, Shill, Long Con, Crowd Control, Plan of Action, Alpha Strike, Dead to Rights, Forage, Shadow Cabinet, Assembly, Diplomatic Solution, Protect the Package and Bag Full of Guns. Level, starting-dice and ability-based allowances are derived from the character. Lifeline's summary and allowance now use Explorer level. |
| Selected class options and core benefits | Charm, Cover-up (city), Convincing, Fake It, Tricky, Spare Keys, Trade-In and Custom Ware have manual records. Persistent and Doublespeak require a task or target scope. The Notebook combines its session pool with a persistent once-per-task record. |
| Feats and tricks | Existing feat workflow counters remain authoritative. Tempo increases Surge of Speed's session pool while retaining its round cap. Vitalize records each teammate separately. Hurricane Kick shares one declaration and five attack slots per round, charging its full action once. One Warning records each opponent separately. Combined limited tricks reserve all required sources together. |
| NPCs, pp.446 and 452 | Feral, Captivating and active Class Ability qualities have records. Repeated matching Class Ability qualities share their combined allowance; invalid source details block use for correction. NPC feat limits are derived, and paid benefits spend GC dice rather than creating a PC dice balance. |
| Existing dedicated state | Requests/hints, temporary feats, assistants, final-action and reaction pools, opponent-specific combat histories, chase feat uses, declarations, durations and recovery clocks retain their specialized records. Passive modifiers and timed effects do not gain an additional consumable counter. |

For NPC Class Ability, the existing principal scene-based allowance remains the
default; the additional session wording on p.446 can be represented by a
source-labelled GC counter when that is the table's ruling.

## Regression coverage

- `test-manual-uses.mjs`: catalogue gates, variable limits, scopes, dates, custom
  periods, non-replenishing records, source removal and permissions.
- `test-ability-counter-workflows.mjs`: actor transactions, concurrency, reload,
  Undo, corrections, configuration changes, custom resets, GC dice and The Notebook.
- `test-limited-trick-workflows.mjs`: Vitalize, Hurricane Kick, combined costs,
  failed and committed posts, and a changed source or epoch during a roll.
- Existing period, NPC sheet, Threaten, payment and roll-pipeline tests cover the
  integrations with those systems.
