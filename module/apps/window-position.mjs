/**
 * Layout-free `_updatePosition` fast path for Spycraft ApplicationV2 windows with explicit numeric dimensions.
 * Foundry's default `_updatePosition` unconditionally calls `getBoundingClientRect()` and `parentElement.offsetWidth`
 * even when `width` and `height` are explicit numbers, forcing a full synchronous layout before `_onRender` + paint.
 * Falls back to `super._updatePosition` whenever dimensions are `"auto"`, minimized, or non-finite.
 */
export function fastUpdatePosition(app, position, fallback, { minWidth = 320, minHeight = 240 } = {}) {
  const el = app?.element;
  if (!el || app.minimized) return fallback(position);
  let { width, height, left, top, scale } = position ?? {};
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(height) || height <= 0) return fallback(position);
  scale ??= 1.0;
  const win = el.ownerDocument?.defaultView ?? globalThis;
  const clientWidth = Number(win?.innerWidth) || 1600;
  const clientHeight = Number(win?.innerHeight) || 900;
  const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
  width = clamp(Number(width), minWidth, clientWidth / scale);
  height = clamp(Number(height), minHeight, clientHeight / scale);
  const scaledWidth = width * scale;
  const scaledHeight = height * scale;
  const targetLeft = Number.isFinite(left) ? left : (clientWidth - scaledWidth) / 2;
  const targetTop = Number.isFinite(top) ? top : (clientHeight - scaledHeight) / 2;
  left = clamp(targetLeft, 0, Math.max(clientWidth - scaledWidth, 0));
  top = clamp(targetTop, 0, Math.max(clientHeight - scaledHeight, 0));
  return { ...position, width, height, left, top, scale };
}
