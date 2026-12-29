/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Deterministic live fixture seeder & strict validator for #834.
 * Fails immediately if any required fixture is missing or invalid.
 *
 * Seeds:
 * - 2 GCs (GC1, GC2) + 2 differently sighted Players (Player1, Player2)
 * - All 16 unmodified sample agents imported live from `spycraft2.sample-agents`
 *   (plus auto-imported Animal Partner companion)
 * - 1 linked Layout Stress Agent (cloned from a 2-weapon sample agent + 3rd weapon)
 *   so the 16 sample agents stay unmodified while Gate 1 has a 3-weapon stress agent
 * - NPC kinds: Graded Standard, Ungraded Standard, True Special, Promoted, Animal Partner
 * - Linked duplicate tokens + Unlinked synthetic ActorDelta duplicate tokens
 * - Primary tactical scene (square grid, tokenVision, sight+move wall separating P1 & P2,
 *   elevation, overlapping/conflicting Regions) + Unsupported-grid (gridless) scene
 * - Active mission with Caliber II, roster, shared briefing page & GC summary page, GC dice
 * - Started 12-combatant combat
 */

export const FIXTURE_NAMES = Object.freeze({
  gc1: "GC1",
  gc2: "GC2",
  player1: "Player1",
  player2: "Player2",
  layoutStressAgent: "Layout Stress Agent",
  npcGradedStandard: "Graded Dock Guard",
  npcUngradedStandard: "Ungraded Street Thug",
  npcSpecial: "Special Viper Operative",
  npcPromoted: "Promoted Field Lieutenant",
  tacticalScene: "Accept Tactical Courtyard",
  gridlessScene: "Accept Gridless Alley",
  missionName: "Operation Live Acceptance"
});

/**
 * Seed all deterministic #834 fixtures through the live Foundry client API as GC1.
 * Returns a manifest of created document IDs and fails immediately if any invariant is broken.
 */
export async function seedAcceptanceFixtures(gcPage, { initializeGcDice = true } = {}) {
  const manifest = await gcPage.evaluate(
    async ({ names, initDice }) => {
      const g = globalThis.game;
      const C = globalThis.CONST;

      // 1. Users: rename initial Gamemaster -> GC1, create GC2, Player1, Player2.
      if (g.user.name !== names.gc1) await g.user.update({ name: names.gc1 });
      const ensureUser = async (name, role) => {
        const existing = g.users.find(u => u.name === name);
        if (existing) return existing;
        return globalThis.User.create({ name, role });
      };
      const gc2 = await ensureUser(names.gc2, C?.USER_ROLES?.GAMEMASTER ?? 4);
      const player1 = await ensureUser(names.player1, C?.USER_ROLES?.PLAYER ?? 1);
      const player2 = await ensureUser(names.player2, C?.USER_ROLES?.PLAYER ?? 1);

      // 2. Import all 16 unmodified sample agents live from compendium.
      const samplePack = g.packs.get("spycraft2.sample-agents");
      if (!samplePack) throw new Error("Missing required compendium pack: spycraft2.sample-agents");
      const sampleIndex = await samplePack.getIndex({ fields: ["type", "flags.spycraft2.sampleAgent"] });
      const agentEntries = [...sampleIndex]
        .filter(entry => entry.type === "agent")
        .sort(
          (a, b) =>
            String(a.name ?? "").localeCompare(String(b.name ?? "")) || String(a._id).localeCompare(String(b._id))
        );
      if (agentEntries.length !== 16) {
        throw new Error(`Expected 16 sample agents in spycraft2.sample-agents, found ${agentEntries.length}.`);
      }

      const importedAgents = [];
      for (const entry of agentEntries) {
        const doc = await g.actors.importFromCompendium(samplePack, entry._id);
        if (!doc) throw new Error(`Failed to import sample agent ${entry.name} (${entry._id}).`);
        importedAgents.push(doc);
      }

      // Wait briefly for `ensureSampleCompanions` hook to finish importing the Animal Partner.
      for (let attempt = 0; attempt < 20; attempt++) {
        const partner = g.actors.find(a => a.type === "npc" && a.system?.npcType === "animal");
        if (partner) break;
        await new Promise(r => setTimeout(r, 150));
      }

      const partnerActor = g.actors.find(a => a.type === "npc" && a.system?.npcType === "animal");
      if (!partnerActor) {
        throw new Error("Expected Animal Partner companion to be created when importing sample agents.");
      }

      // Assign Player1 and Player2 ownership to two distinct sample agents (keeping agent data unmodified).
      const p1Sample =
        importedAgents.find(a => a.items.filter(i => i.type === "weapon").length >= 2) ?? importedAgents[0];
      const p2Sample = importedAgents.find(a => a.id !== p1Sample.id) ?? importedAgents[1];
      await p1Sample.update({
        ownership: { default: C.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER, [player1.id]: C.DOCUMENT_OWNERSHIP_LEVELS.OWNER }
      });
      await p2Sample.update({
        ownership: { default: C.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER, [player2.id]: C.DOCUMENT_OWNERSHIP_LEVELS.OWNER }
      });
      await player1.update({ character: p1Sample.id });
      await player2.update({ character: p2Sample.id });

      // 3. Create a dedicated Layout Stress Agent (cloned from p1Sample + 3rd equipped weapon)
      //    so all 16 sample agents remain 100% unmodified.
      const weaponsPack = g.packs.get("spycraft2.weapons");
      if (!weaponsPack) throw new Error("Missing required compendium pack: spycraft2.weapons");
      const weaponsIndex = await weaponsPack.getIndex({ fields: ["type", "name"] });
      const extraWeaponEntry = [...weaponsIndex]
        .sort(
          (a, b) =>
            String(a.name ?? "").localeCompare(String(b.name ?? "")) || String(a._id).localeCompare(String(b._id))
        )
        .find(w => w.type === "weapon" && !p1Sample.items.some(i => i.name === w.name));
      if (!extraWeaponEntry) throw new Error("Could not find a 3rd weapon in spycraft2.weapons.");
      const extraWeaponDoc = await weaponsPack.getDocument(extraWeaponEntry._id);
      const extraWeaponObj = extraWeaponDoc.toObject();
      delete extraWeaponObj._id;
      extraWeaponObj.system.equipped = true;
      extraWeaponObj.system.carried = true;

      const layoutStressAgent = await p1Sample.clone(
        {
          name: names.layoutStressAgent,
          ownership: {
            default: C.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER,
            [player1.id]: C.DOCUMENT_OWNERSHIP_LEVELS.OWNER
          }
        },
        { save: true }
      );
      await layoutStressAgent.createEmbeddedDocuments("Item", [extraWeaponObj]);
      if (layoutStressAgent.items.filter(i => i.type === "weapon").length < 3) {
        throw new Error("Layout Stress Agent failed to reach 3 weapons.");
      }

      // 4. Create the required NPC kinds: Graded Standard, Ungraded Standard, True Special, Promoted.
      const makeWeapon = (name, damage, range = 20) => ({
        name,
        type: "weapon",
        system: {
          damage,
          range,
          weaponCategory: range > 0 ? "handgun" : "melee",
          maxRangeIncrements: range > 0 ? 10 : 0,
          threat: 19,
          error: 1,
          equipped: true,
          carried: true,
          proficiency: range > 0 ? "handgun" : "melee",
          fireModes: ["single"],
          fireMode: "single",
          shots: 12,
          shotsLoaded: 12
        }
      });

      const baseAbilities = {
        str: { value: 12 },
        dex: { value: 14 },
        con: { value: 12 },
        int: { value: 10 },
        wis: { value: 12 },
        cha: { value: 10 }
      };

      const gradedProfile = {
        enabled: true,
        tier: 3,
        group: false,
        grades: {
          attack: 3,
          defense: 3,
          resilience: 3,
          health: 3,
          competence: 3,
          attributes: 3,
          gear: 2
        },
        skills: [
          { key: "notice", grade: 3 },
          { key: "sneak", grade: 2 }
        ],
        qualities: [{ id: "tough", units: 1 }],
        equipment: { weapons: [], gear: [], vehicles: [] }
      };

      // Create active mission journal first so Promoted NPC can reference the mission ID.
      const missionJournal = await globalThis.JournalEntry.create({
        name: names.missionName,
        ownership: { default: C.DOCUMENT_OWNERSHIP_LEVELS.NONE },
        pages: [
          {
            name: "Intel Briefing",
            type: "text",
            text: { content: "<p>Field briefing for Operation Live Acceptance (Caliber II).</p>" },
            ownership: { default: C.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER }
          },
          {
            name: "GC Mission Summary",
            type: "mission",
            ownership: { default: C.DOCUMENT_OWNERSHIP_LEVELS.NONE }
          }
        ]
      });

      const gradedStandard = await globalThis.Actor.create({
        name: names.npcGradedStandard,
        type: "npc",
        ownership: { default: C.DOCUMENT_OWNERSHIP_LEVELS.NONE },
        system: {
          npcType: "standard",
          threatLevel: 4,
          abilities: structuredClone(baseAbilities),
          npcProfile: structuredClone(gradedProfile)
        },
        items: [makeWeapon("Service Pistol", "1d10+1", 25), makeWeapon("Baton", "1d6+1", 0)]
      });

      const ungradedStandard = await globalThis.Actor.create({
        name: names.npcUngradedStandard,
        type: "npc",
        ownership: { default: C.DOCUMENT_OWNERSHIP_LEVELS.NONE },
        system: {
          npcType: "standard",
          threatLevel: 2,
          abilities: structuredClone(baseAbilities),
          npcProfile: { enabled: false }
        },
        items: [makeWeapon("Compact 9mm", "1d8", 20), makeWeapon("Switchblade", "1d4+1", 0)]
      });

      const specialNpc = await globalThis.Actor.create({
        name: names.npcSpecial,
        type: "npc",
        ownership: { default: C.DOCUMENT_OWNERSHIP_LEVELS.NONE },
        prototypeToken: { actorLink: true, disposition: C.TOKEN_DISPOSITIONS.HOSTILE },
        system: {
          npcType: "special",
          threatLevel: 6,
          abilities: structuredClone(baseAbilities),
          npcProfile: structuredClone(gradedProfile)
        },
        items: [
          makeWeapon("Suppressed SMG", "1d10+2", 30),
          makeWeapon("Tactical Knife", "1d6+2", 0),
          makeWeapon("Backup Derringer", "1d6", 10)
        ]
      });
      // Set Special NPC current vitality/wounds strictly within derived maximums.
      await specialNpc.update({
        "system.vitality.value": specialNpc.system.vitality?.max ?? 0,
        "system.wounds.value": specialNpc.system.wounds?.max ?? 0
      });

      const currentMissionKey = String(g.settings.get("spycraft2", "usagePeriods")?.mission ?? "initial");
      const promotedNpc = await globalThis.Actor.create({
        name: names.npcPromoted,
        type: "npc",
        ownership: { default: C.DOCUMENT_OWNERSHIP_LEVELS.NONE },
        system: {
          npcType: "standard",
          threatLevel: 5,
          abilities: structuredClone(baseAbilities),
          promotion: { mission: currentMissionKey, promotedAt: 1700000000000 },
          npcProfile: structuredClone(gradedProfile)
        },
        items: [makeWeapon("Carbine", "2d6", 45), makeWeapon("Sidearm", "1d10", 20)]
      });
      await promotedNpc.update({
        "system.vitality.value": promotedNpc.system.vitality?.max ?? 0,
        "system.wounds.value": promotedNpc.system.wounds?.max ?? 0
      });

      // 5. Active mission setting with Caliber II & roster + GC Action Dice.
      const briefingPage = missionJournal.pages.find(p => p.type === "text");
      await g.settings.set("spycraft2", "mission", {
        missionId: missionJournal.id,
        name: names.missionName,
        state: "active",
        active: true,
        ended: false,
        caliber: 2,
        threatLevel: 4,
        roster: [p1Sample.id, p2Sample.id, layoutStressAgent.id],
        storyScenes: {
          intel: { id: "intel", kind: "intel", title: "Intel Phase", notesPageId: briefingPage?.id ?? null },
          scene1: { id: "scene1", kind: "scene", number: 1, title: "Courtyard Approach", played: true }
        },
        currentSceneId: "scene1",
        objectives: [
          { id: "obj1", name: "Secure courtyard perimeter", grade: 2, critical: false, complete: false, scenes: 1 },
          { id: "obj2", name: "Extract courier intact", grade: 2, critical: true, complete: false, scenes: 1 }
        ]
      });
      if (initDice && g.spycraft2?.gcDice?.initialize) {
        await g.spycraft2.gcDice.initialize({ playersPresent: 2, caliber: 2, replaceExisting: true });
      }

      // Re-sync Special & Promoted NPC vitality/wounds to their final derived maximums after mission TL is active.
      for (const actor of [specialNpc, promotedNpc]) {
        actor.prepareData?.();
        const maxVit = Number(actor.system?.vitality?.max ?? 0);
        const maxWnd = Number(actor.system?.wounds?.max ?? 0);
        await actor.update({
          "system.vitality.value": maxVit,
          "system.wounds.value": maxWnd
        });
      }

      // 6. Scenes:
      //    - Primary tactical scene with tokenVision, central sight+move wall dividing Player1 & Player2,
      //      elevation tokens, overlapping/conflicting Regions, linked duplicates, unlinked duplicates.
      //    - Unsupported-grid (gridless) scene.
      const tacticalScene = await globalThis.Scene.create({
        name: names.tacticalScene,
        active: true,
        width: 2400,
        height: 1600,
        padding: 0,
        grid: { type: 1, size: 100, distance: 5, units: "ft" },
        tokenVision: true,
        environment: { globalLight: { enabled: true } },
        walls: [
          // Central opaque + movement-blocking wall at x=1200 separating Player1 (left) and Player2 (right)
          { c: [1200, 100, 1200, 1500], move: 20, sight: 20, sound: 20, light: 20 }
        ],
        regions: [
          {
            name: "High Cover Zone",
            color: "#2b6cb0",
            elevation: { bottom: 0, top: 20 },
            shapes: [{ type: "rectangle", x: 500, y: 400, width: 400, height: 400 }]
          },
          {
            name: "Conflicting Hazard Zone",
            color: "#c53030",
            elevation: { bottom: 0, top: 20 },
            shapes: [{ type: "rectangle", x: 650, y: 500, width: 400, height: 400 }]
          }
        ],
        tokens: [
          // Player1 side (left of x=1200)
          {
            name: p1Sample.name,
            actorId: p1Sample.id,
            actorLink: true,
            x: 400,
            y: 600,
            elevation: 0,
            disposition: C.TOKEN_DISPOSITIONS.FRIENDLY,
            sight: { enabled: true, range: 60 }
          },
          {
            name: layoutStressAgent.name,
            actorId: layoutStressAgent.id,
            actorLink: true,
            x: 400,
            y: 800,
            elevation: 0,
            disposition: C.TOKEN_DISPOSITIONS.FRIENDLY,
            sight: { enabled: true, range: 60 }
          },
          {
            name: partnerActor.name,
            actorId: partnerActor.id,
            actorLink: true,
            x: 500,
            y: 700,
            elevation: 0,
            disposition: C.TOKEN_DISPOSITIONS.FRIENDLY,
            sight: { enabled: true, range: 40 }
          },
          // Player2 side (right of x=1200, cannot see left side!)
          {
            name: p2Sample.name,
            actorId: p2Sample.id,
            actorLink: true,
            x: 1600,
            y: 600,
            elevation: 10,
            disposition: C.TOKEN_DISPOSITIONS.FRIENDLY,
            sight: { enabled: true, range: 60 }
          },
          // Linked duplicate tokens (2 linked tokens pointing to specialNpc)
          {
            name: `${specialNpc.name} A`,
            actorId: specialNpc.id,
            actorLink: true,
            x: 800,
            y: 600,
            elevation: 15,
            disposition: C.TOKEN_DISPOSITIONS.HOSTILE
          },
          {
            name: `${specialNpc.name} B`,
            actorId: specialNpc.id,
            actorLink: true,
            x: 1500,
            y: 900,
            elevation: 0,
            disposition: C.TOKEN_DISPOSITIONS.HOSTILE
          },
          // Promoted NPC & Ungraded Standard NPC
          {
            name: promotedNpc.name,
            actorId: promotedNpc.id,
            actorLink: false,
            x: 900,
            y: 800,
            elevation: 0,
            disposition: C.TOKEN_DISPOSITIONS.HOSTILE
          },
          {
            name: ungradedStandard.name,
            actorId: ungradedStandard.id,
            actorLink: false,
            x: 1400,
            y: 700,
            elevation: 0,
            disposition: C.TOKEN_DISPOSITIONS.HOSTILE
          },
          // 4 Unlinked synthetic ActorDelta duplicates of gradedStandard
          ...Array.from({ length: 4 }, (_, idx) => ({
            name: `Dock Guard ${idx + 1}`,
            actorId: gradedStandard.id,
            actorLink: false,
            x: 700 + (idx % 2) * 200,
            y: 300 + Math.floor(idx / 2) * 200,
            elevation: idx % 2 === 0 ? 0 : 10,
            disposition: C.TOKEN_DISPOSITIONS.HOSTILE,
            delta: {
              name: `Dock Guard ${idx + 1}`
            }
          }))
        ]
      });
      await tacticalScene.activate();

      const gridlessScene = await globalThis.Scene.create({
        name: names.gridlessScene,
        active: false,
        width: 1600,
        height: 1200,
        padding: 0,
        grid: { type: 0, size: 100, distance: 5, units: "ft" },
        tokenVision: false
      });

      // 7. Create started 12-combatant combat on tacticalScene.
      const combat = await globalThis.Combat.create({ scene: tacticalScene.id, active: true });
      const sceneTokens = [...tacticalScene.tokens];
      await combat.createEmbeddedDocuments(
        "Combatant",
        sceneTokens.map((tok, idx) => ({
          tokenId: tok.id,
          sceneId: tacticalScene.id,
          actorId: tok.actorId,
          initiative: 30 - idx
        }))
      );
      await combat.startCombat();
      await combat.activate?.();

      return {
        users: {
          gc1: g.user.id,
          gc2: gc2.id,
          player1: player1.id,
          player2: player2.id
        },
        sampleAgentIds: importedAgents.map(a => a.id),
        sampleAgentCount: importedAgents.length,
        p1SampleId: p1Sample.id,
        p2SampleId: p2Sample.id,
        layoutStressAgentId: layoutStressAgent.id,
        npcs: {
          gradedStandard: gradedStandard.id,
          ungradedStandard: ungradedStandard.id,
          special: specialNpc.id,
          promoted: promotedNpc.id,
          partner: partnerActor.id
        },
        scenes: {
          tactical: tacticalScene.id,
          gridless: gridlessScene.id
        },
        missionJournalId: missionJournal.id,
        combatId: combat.id,
        tokenCount: sceneTokens.length,
        combatantCount: combat.combatants.size
      };
    },
    { names: FIXTURE_NAMES, initDice: initializeGcDice }
  );

  // Strict immediate verification of every required fixture.
  await verifyAcceptanceFixtures(gcPage, manifest);
  return manifest;
}

/**
 * Strictly verify that all required fixtures exist and are valid.
 * Throws immediately on any missing or invalid fixture.
 */
export async function verifyAcceptanceFixtures(gcPage, manifest) {
  const check = await gcPage.evaluate(m => {
    const g = globalThis.game;
    const errors = [];

    // Users
    for (const [role, id] of Object.entries(m.users ?? {})) {
      if (!g.users.get(id)) errors.push(`Missing user ${role} (${id})`);
    }
    const gms = g.users.filter(u => u.isGM);
    const players = g.users.filter(u => !u.isGM);
    if (gms.length < 2) errors.push(`Expected >= 2 GCs, found ${gms.length}`);
    if (players.length < 2) errors.push(`Expected >= 2 Players, found ${players.length}`);

    // 16 sample agents
    const sampleActors = (m.sampleAgentIds ?? []).map(id => g.actors.get(id)).filter(Boolean);
    if (sampleActors.length !== 16) {
      errors.push(`Expected 16 live sample agents, found ${sampleActors.length}`);
    }

    // Layout stress agent
    const stress = g.actors.get(m.layoutStressAgentId);
    if (!stress || stress.items.filter(i => i.type === "weapon").length < 3) {
      errors.push("Missing or invalid Layout Stress Agent (requires >= 3 weapons)");
    }

    // NPC kinds
    const graded = g.actors.get(m.npcs?.gradedStandard);
    const ungraded = g.actors.get(m.npcs?.ungradedStandard);
    const special = g.actors.get(m.npcs?.special);
    const promoted = g.actors.get(m.npcs?.promoted);
    const partner = g.actors.get(m.npcs?.partner);
    if (!graded || graded.system?.npcType !== "standard" || !graded.system?.npcProfile?.enabled) {
      errors.push("Invalid Graded Standard NPC fixture");
    }
    if (!ungraded || ungraded.system?.npcType !== "standard" || ungraded.system?.npcProfile?.enabled) {
      errors.push("Invalid Ungraded Standard NPC fixture");
    }
    if (!special || special.system?.npcType !== "special") {
      errors.push("Invalid True Special NPC fixture");
    }
    if (!promoted || !promoted.system?.promotion?.mission) {
      errors.push("Invalid Promoted NPC fixture");
    }
    if (!partner || partner.system?.npcType !== "animal") {
      errors.push("Invalid Animal Partner fixture");
    }

    // Validate vitality/wounds values are within derived maximums for all special/promoted/partner/agent actors
    for (const actor of [special, promoted, partner, stress, ...sampleActors].filter(Boolean)) {
      const vitVal = Number(actor.system?.vitality?.value ?? 0);
      const vitMax = Number(actor.system?.vitality?.max ?? 0);
      const wndVal = Number(actor.system?.wounds?.value ?? 0);
      const wndMax = Number(actor.system?.wounds?.max ?? 0);
      if (actor.type === "agent" || actor === special || actor === promoted) {
        if (vitMax <= 0) errors.push(`Actor "${actor.name}" has non-positive derived vitality max (${vitMax})`);
        if (wndMax <= 0) errors.push(`Actor "${actor.name}" has non-positive derived wounds max (${wndMax})`);
      }
      if (vitMax > 0 && vitVal > vitMax) {
        errors.push(`Actor "${actor.name}" vitality ${vitVal} exceeds derived max ${vitMax}`);
      }
      if (wndMax > 0 && wndVal > wndMax) {
        errors.push(`Actor "${actor.name}" wounds ${wndVal} exceeds derived max ${wndMax}`);
      }
    }

    // Scenes, linked/unlinked duplicates, regions, unsupported grid
    const tactical = g.scenes.get(m.scenes?.tactical);
    const gridless = g.scenes.get(m.scenes?.gridless);
    if (!tactical) errors.push("Missing tactical scene");
    else {
      const linkedForSpecial = [...tactical.tokens].filter(t => t.actorId === m.npcs.special && t.actorLink === true);
      const unlinkedForGraded = [...tactical.tokens].filter(
        t => t.actorId === m.npcs.gradedStandard && t.actorLink === false
      );
      if (linkedForSpecial.length < 2)
        errors.push(`Expected >= 2 linked duplicate tokens, found ${linkedForSpecial.length}`);
      if (unlinkedForGraded.length < 2)
        errors.push(`Expected >= 2 unlinked duplicate tokens, found ${unlinkedForGraded.length}`);
      if (tactical.regions.size < 2) errors.push(`Expected >= 2 conflicting Regions, found ${tactical.regions.size}`);
      if (tactical.walls.size < 1) errors.push("Expected sight+move wall separating Player1 and Player2");
    }
    if (!gridless || gridless.grid?.type !== 0) {
      errors.push("Invalid unsupported-grid (gridless) scene fixture");
    }

    // Active mission
    const mission = g.settings.get("spycraft2", "mission");
    if (!mission || mission.state !== "active" || mission.caliber !== 2 || !(mission.roster?.length >= 2)) {
      errors.push("Invalid active mission fixture (expected state=active, caliber=2, roster>=2)");
    }

    // Combat
    const combat = g.combats.get(m.combatId);
    if (!combat || !combat.started || combat.combatants.size < 12) {
      errors.push(`Invalid started combat fixture (combatants=${combat?.combatants?.size ?? 0})`);
    }

    return { ok: errors.length === 0, errors };
  }, manifest);

  if (!check.ok) {
    throw new Error(`Fixture validation failed:\n- ${check.errors.join("\n- ")}`);
  }
}
