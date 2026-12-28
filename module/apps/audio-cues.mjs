/**
 * Short, opt-in Web Audio cues for turn start and incoming attacks.
 * Off by default, capped at 120 ms, and muted whenever prefers-reduced-motion is active.
 */
import { locKey } from "../i18n.mjs";
import { readSetting } from "../settings.mjs";

export const MAX_AUDIO_CUE_MS = 120;

export const AUDIO_CUE_SPECS = Object.freeze({
  turn: Object.freeze({
    durationMs: 90,
    frequency: 660,
    endFrequency: 880,
    volume: 0.08,
    type: "sine"
  }),
  incomingAttack: Object.freeze({
    durationMs: 110,
    frequency: 520,
    endFrequency: 420,
    volume: 0.1,
    type: "triangle"
  })
});

let sharedContext = null;
let sharedCtor = null;

export function registerAudioCueSetting() {
  game.settings.register("spycraft2", "audioCues", {
    name: locKey`Turn and incoming-attack audio cues`,
    hint: locKey`Plays a brief sound when your turn starts or an attack targets your character. Off by default and muted when reduced motion is preferred.`,
    scope: "client",
    config: true,
    type: Boolean,
    default: false
  });
}

export function prefersReducedMotion(matchMediaFn = globalThis.matchMedia) {
  try {
    return matchMediaFn?.("(prefers-reduced-motion: reduce)")?.matches === true;
  } catch {
    return false;
  }
}

export function audioCuesAllowed({ readSettingFn = readSetting, matchMediaFn = globalThis.matchMedia } = {}) {
  if (readSettingFn("audioCues", false) !== true) return false;
  if (prefersReducedMotion(matchMediaFn)) return false;
  return true;
}

export function playAudioCue(kind, options = {}) {
  const spec = AUDIO_CUE_SPECS[kind];
  if (!spec || !audioCuesAllowed(options)) return false;
  const AudioCtx = options.AudioContext ?? globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (typeof AudioCtx !== "function") return false;
  try {
    let ctx;
    if (options.AudioContext) {
      ctx = new AudioCtx();
    } else {
      if (!sharedContext || sharedCtor !== AudioCtx || sharedContext.state === "closed") {
        sharedContext = new AudioCtx();
        sharedCtor = AudioCtx;
      }
      ctx = sharedContext;
    }
    if (ctx.state === "suspended") {
      ctx.resume?.()?.catch?.(() => {});
      return false;
    }
    if (ctx.state && ctx.state !== "running") return false;
    const now = Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0;
    const durationMs = Math.max(1, Math.min(MAX_AUDIO_CUE_MS, Number(spec.durationMs) || MAX_AUDIO_CUE_MS));
    const end = now + durationMs / 1000;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = spec.type;
    osc.frequency.setValueAtTime(spec.frequency, now);
    if (Number.isFinite(spec.endFrequency) && spec.endFrequency !== spec.frequency)
      osc.frequency.linearRampToValueAtTime(spec.endFrequency, end);
    gain.gain.setValueAtTime(spec.volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, end);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(end);
    return true;
  } catch {
    return false;
  }
}
