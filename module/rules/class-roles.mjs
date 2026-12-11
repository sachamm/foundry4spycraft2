import { loc } from "../i18n.mjs";

/**
 * One plain line per base class, for a new player choosing one: what the class does at the table, in this system's
 * own words. Expert classes are chosen later, by players who already know the game, and carry no line.
 */
export const classRole = name =>
  ({
    Advocate: () => loc`Persuader and negotiator who wears down resistance.`,
    Explorer: () => loc`Well-travelled field agent with old contacts everywhere.`,
    Faceman: () => loc`Smooth talker and impostor who wins people over.`,
    Hacker: () => loc`Computer specialist who writes and runs custom software.`,
    Intruder: () => loc`Burglar and infiltrator: locks, alarms and stealth.`,
    Pointman: () => loc`Team leader who backs teammates' rolls with action dice.`,
    Scientist: () => loc`Science and technology expert who shares know-how.`,
    Scout: () => loc`Tracker and pathfinder who leads the team over rough ground.`,
    Sleuth: () => loc`Investigator who reads people and follows clues.`,
    Snoop: () => loc`Researcher and watcher who digs up information.`,
    Soldier: () => loc`Front-line fighter and the team's best shot.`,
    Wheelman: () => loc`Driver and pilot who keeps vehicles running.`
  })[name]?.() ?? "";
