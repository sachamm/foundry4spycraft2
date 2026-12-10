/**
 * Checks that may take over a token drag before the system's movement rules see it. Each takes (token, movement) and
 * returns false to cancel the native movement (having handled it), or anything else to let it go on.
 */
export const movementInterceptors = new Set();

/** Run the interceptors: false when one of them took the drag over. */
export function interceptMovement(token, movement) {
  for (const intercept of movementInterceptors) if (intercept(token, movement) === false) return false;
  return true;
}
