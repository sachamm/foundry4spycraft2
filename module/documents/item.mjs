import { deletionEntry } from "../rules/record-patch.mjs";
import { ruleName } from "../rules/rule-name.mjs";
import { isCareerZeroCreation, featAcquisitionLevel } from "../rules/career-zero.mjs";
import { captureCandidateBasis } from "../rules/candidate.mjs";
import { CONTACT_FEATS } from "../rules/contact-feats.mjs";
import {
  captureFeatAcquisition,
  featAcquisitionSignature,
  featAcquisitionSignaturesMatch,
  featAcquisitionValuesMatch,
  pendingFeatAcquisition
} from "../rules/feat-acquisition.mjs";
import { loc } from "../i18n.mjs";
import { equipsAsFirstWeapon } from "../rules/creation-defaults.mjs";
import { approvalUpdate, creationApprovals } from "../approvals.mjs";
import { deltaScopedFlags } from "../exceptions.mjs";
import { boundTermChanged } from "../rules/gear-readiness.mjs";
import { GEAR_TYPES, possessionTermGuard } from "../possession-guard.mjs";
/**
 * Identifies this browser session. The same user can be logged in from several clients at once, so comparing user ids
 * is not enough to make sure only the client that made a change follows it up.
 */
const CLIENT_ID = foundry.utils.randomID();
/** ObjectField updates merge children. Explicit replacements must remove obsolete keys. */
function removeOldObjectKeys(patch, path, before, after) {
  if (
    !before ||
    !after ||
    typeof before !== "object" ||
    typeof after !== "object" ||
    Array.isArray(before) ||
    Array.isArray(after)
  )
    return;
  for (const key of Object.keys(before))
    if (!Object.hasOwn(after, key)) Object.assign(patch, Object.fromEntries([deletionEntry(path + "." + key)]));
    else removeOldObjectKeys(patch, path + "." + key, before[key], after[key]);
}

export class SpycraftItem extends Item {
  /** @override */
  async _preCreate(data, options, user) {
    if ((await super._preCreate(data, options, user)) === false) return false;
    const approvals = creationApprovals(this, data, user);
    if (approvals.flags !== data.flags) this.updateSource({ flags: approvals.flags });
    options.spycraft2Client = CLIENT_ID;
    // An item moved from a token's own copy to its character (module/apps/token-links.mjs) is the same item, not a new
    // pick: it keeps its equipped state and the acquisition check saved when it was first taken.
    if (options.spycraft2TokenLink) return;
    // Only one weapon of a batch is equipped: the options object is shared by every document the call creates.
    if (
      this.parent?.type === "agent" &&
      // An Undo puts returned gear back as it was, equipped or not.
      options.spycraft2GearRestore !== true &&
      options.spycraft2FirstWeapon !== this.parent.id &&
      equipsAsFirstWeapon(data, this.parent.items)
    ) {
      this.updateSource({ "system.equipped": true });
      options.spycraft2FirstWeapon = this.parent.id;
    }
    if (
      this.type === "feat" &&
      this.parent?.type === "agent" &&
      (!this.system.granted || this.system.featKind === "temporary")
    ) {
      const zero = isCareerZeroCreation(this.parent.system) && this.system.featKind !== "temporary",
        career =
          this.system.acquiredAtCareerZero === true
            ? featAcquisitionLevel(this.system)
            : this.system.acquiredAtLevel || (zero ? 0 : Math.max(1, this.parent.system.level));
      const changes = { "system.acquiredAtLevel": career, "system.acquiredAtCareerZero": career === 0 };
      if (ruleName(this) === "Candidate" && career === 1 && this.parent.system.level === 1)
        changes["system.candidateBasis"] = captureCandidateBasis(this.parent.system, this.system.choice);
      if (this.parent.system.level === career)
        changes["system.acquisitionCheck"] = captureFeatAcquisition(
          this.parent,
          { ...this.system, acquiredAtLevel: career, acquiredAtCareerZero: career === 0 },
          this.id
        );
      else if (career < this.parent.system.level) {
        const prior = this.system.acquisitionCheck,
          next = { ...this.system, acquiredAtLevel: career, acquiredAtCareerZero: career === 0 };
        if (
          !prior ||
          prior.level !== career ||
          !featAcquisitionSignaturesMatch(prior.signature, featAcquisitionSignature(next))
        ) {
          changes["system.acquisitionCheck"] = pendingFeatAcquisition(
            next,
            loc`This feat was added after its acquisition; review prerequisite eligibility at that level.`
          );
          changes["system.historicalPrerequisitesConfirmed"] = false;
        }
      }
      if (changes["system.acquisitionCheck"])
        removeOldObjectKeys(
          changes,
          "system.acquisitionCheck",
          this.system.acquisitionCheck,
          changes["system.acquisitionCheck"]
        );
      this.updateSource(changes);
    }
  }

  /** @override */
  async _preUpdate(changed, options, user) {
    if ((await super._preUpdate(changed, options, user)) === false) return false;
    // Before the approval check, so a withdrawn approval is stamped in the audit like any other.
    possessionTermGuard(this, changed, user);
    // By item: one update call can carry several items, and only the ones whose terms change lose a request.
    if (GEAR_TYPES.includes(this.type) && boundTermChanged(this, changed))
      options.spycraft2TermsChanged = [...(options.spycraft2TermsChanged ?? []), this.id];
    approvalUpdate(this, changed, user);
    options.spycraft2Client = CLIENT_ID;
    // A feat copied from a token's own copy to its character (module/apps/token-links.mjs) brings its state as it was:
    // its GC approvals and acquisition check are kept, not reset as they would be for an edit.
    const moved = options.spycraft2TokenLink === true;
    // The feat the rules will see after this update: a new name changes it only for an item with no stored rule name.
    const knownBefore = ruleName(this),
      knownAfter = ruleName({ flags: this.flags, name: changed.name ?? this.name });
    if (
      !moved &&
      this.type === "feat" &&
      knownAfter === "Candidate" &&
      this.parent?.type === "agent" &&
      this.parent.system.level === 1 &&
      (knownBefore !== knownAfter ||
        Object.hasOwn(changed, "system.choice") ||
        Object.hasOwn(changed.system ?? {}, "choice"))
    ) {
      const choice = changed["system.choice"] ?? changed.system?.choice ?? this.system.choice,
        basis = captureCandidateBasis(this.parent.system, choice);
      if (changed.system) changed.system.candidateBasis = basis;
      changed["system.candidateBasis"] = basis;
      removeOldObjectKeys(changed, "system.candidateBasis", this.system.candidateBasis, basis);
    }
    if (
      !moved &&
      this.type === "feat" &&
      (Object.hasOwn(CONTACT_FEATS, knownBefore) || Object.hasOwn(CONTACT_FEATS, knownAfter))
    ) {
      const bindingChanged =
        ["choice", "contactGrantMode", "contactTheme"].some(key => {
          const present = Object.hasOwn(changed, `system.${key}`) || Object.hasOwn(changed.system ?? {}, key);
          return present && (changed[`system.${key}`] ?? changed.system?.[key]) !== this.system[key];
        }) || knownAfter !== knownBefore;
      if (bindingChanged) {
        if (changed.system) changed.system.contactThemeConfirmed = false;
        changed["system.contactThemeConfirmed"] = false;
      }
    }
    if (!moved && this.type === "feat" && this.parent?.type === "agent") {
      const keys = [
        "acquiredAtLevel",
        "acquiredAtCareerZero",
        "acquisitionSource",
        "tree",
        "prerequisites",
        "manualPrerequisitesConfirmed",
        "featKind",
        "granted",
        "historicalPrerequisitesConfirmed"
      ];
      const touched = keys.some(key => {
        const dotted = Object.hasOwn(changed, `system.${key}`),
          nested = Object.hasOwn(changed.system ?? {}, key);
        return (
          (dotted || nested) &&
          !featAcquisitionValuesMatch(dotted ? changed[`system.${key}`] : changed.system[key], this.system[key])
        );
      });
      if (touched) {
        const next = this.system.toObject?.() ?? { ...this.system };
        for (const key of keys)
          if (Object.hasOwn(changed, `system.${key}`)) next[key] = changed[`system.${key}`];
          else if (Object.hasOwn(changed.system ?? {}, key)) next[key] = changed.system[key];
        const criteriaChanged = keys
          .filter(k => k !== "historicalPrerequisitesConfirmed")
          .some(key => !featAcquisitionValuesMatch(next[key], this.system[key]));
        const requested =
          (changed["system.historicalPrerequisitesConfirmed"] ?? changed.system?.historicalPrerequisitesConfirmed) ===
          true;
        const confirmedNow = !criteriaChanged && requested && this.system.historicalPrerequisitesConfirmed !== true;
        if (criteriaChanged || (!confirmedNow && this.system.historicalPrerequisitesConfirmed)) {
          if (changed.system) changed.system.historicalPrerequisitesConfirmed = false;
          changed["system.historicalPrerequisitesConfirmed"] = false;
          next.historicalPrerequisitesConfirmed = false;
        }
        let snapshot = null;
        if (!next.granted || next.featKind === "temporary") {
          const career = featAcquisitionLevel(next);
          if (confirmedNow)
            snapshot = { ok: true, unmet: [], level: career, signature: featAcquisitionSignature(next), manual: true };
          else if (career === this.parent.system.level) snapshot = captureFeatAcquisition(this.parent, next, this.id);
          else if (career < this.parent.system.level) snapshot = pendingFeatAcquisition(next);
        }
        if (changed.system) changed.system.acquisitionCheck = snapshot;
        changed["system.acquisitionCheck"] = snapshot;
        removeOldObjectKeys(changed, "system.acquisitionCheck", this.system.acquisitionCheck, snapshot);
      }
    }
    if (this.type === "feat") {
      if (Object.hasOwn(changed, "system.prerequisites") || Object.hasOwn(changed.system ?? {}, "prerequisites"))
        removeOldObjectKeys(
          changed,
          "system.prerequisites",
          this.system.prerequisites,
          changed["system.prerequisites"] ?? changed.system?.prerequisites
        );
      if (Object.hasOwn(changed, "system.acquisitionCheck") || Object.hasOwn(changed.system ?? {}, "acquisitionCheck"))
        removeOldObjectKeys(
          changed,
          "system.acquisitionCheck",
          this.system.acquisitionCheck,
          changed["system.acquisitionCheck"] ?? changed.system?.acquisitionCheck
        );
    }
  }

  /** @override */
  async _preDelete(options, user) {
    if ((await super._preDelete(options, user)) === false) return false;
    options.spycraft2Client = CLIENT_ID;
  }

  /** Did this client start the operation? Pre-operation hooks run only on that client. */
  static #isOrigin(options, userId) {
    return userId === game.user.id && options?.spycraft2Client === CLIENT_ID;
  }

  /** @override */
  _onCreate(data, options, userId) {
    super._onCreate(data, options, userId);
    // A copy from a token's own changes reconciles granted feats once, after every item is in place.
    if (options?.spycraft2TokenLink) return;
    if (!SpycraftItem.#isOrigin(options, userId) || this.parent?.type !== "agent") return;
    if (this.type === "origin") this.parent.syncGrantedFeats();
  }

  /** @override */
  _onUpdate(changed, options, userId) {
    super._onUpdate(changed, options, userId);
    // A copy from a token's own changes reconciles granted feats once, after every item is in place.
    if (options?.spycraft2TokenLink) return;
    if (!SpycraftItem.#isOrigin(options, userId) || this.parent?.type !== "agent") return;
    // A request asked about the item as it was: once a bound term changes it no longer says what is wanted, and
    // the owner asks again under the new terms. Pinning, equipping and ammunition never drop a request.
    if (
      options.spycraft2TermsChanged?.includes?.(this.id) &&
      deltaScopedFlags(this.parent).gearApprovalRequests?.[this.id]?.status === "pending"
    )
      this.parent
        .update(Object.fromEntries([deletionEntry(`flags.spycraft2.gearApprovalRequests.${this.id}`)]))
        .catch(error => console.warn("Field Agent's Handbook | A stale Possession request was not cleared.", error));
    if (this.type === "origin" || this.type === "class") this.parent.syncGrantedFeats();
  }

  /** @override */
  _onDelete(options, userId) {
    super._onDelete(options, userId);
    // A copy from a token's own changes reconciles granted feats once, after every item is in place.
    if (options?.spycraft2TokenLink) return;
    const actor = this.parent;
    if (!SpycraftItem.#isOrigin(options, userId) || actor?.type !== "agent") return;
    if (this.type === "origin") actor.syncGrantedFeats();
    if (this.type === "class") {
      // Deleting a class item removes its levels from the progression.
      const id = this.system.identifier || this.name;
      const progression = actor.system.progression.filter(p => p.classId !== id);
      if (progression.length !== actor.system.progression.length) {
        actor.update({ "system.progression": progression }).then(() => actor.syncGrantedFeats());
      }
    }
  }

  /** Post the item's description to chat. */
  async toChat() {
    const content = `<div class="spycraft2 chat-card"><h3>${foundry.utils.escapeHTML(this.name)}</h3>${this.system.description ?? ""}</div>`;
    return ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: this.parent }), content });
  }
}
