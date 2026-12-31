/** Keep pointer events off current and re-rendered token actions until the last picker ends. */
let active = 0;
export function beginMapPick() {
  const classes = globalThis.document?.documentElement?.classList;
  if (!classes?.toggle) return () => {};
  classes.toggle("sc2-map-picking", true);
  active++;
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    classes.toggle("sc2-map-picking", --active > 0);
  };
}

/** Event listener exceptions happen outside the promise waiting for a map choice. */
export function guardPick(handler, onError) {
  return event => {
    try {
      return handler(event);
    } catch (error) {
      onError(error);
    }
  };
}
