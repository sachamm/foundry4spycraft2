/** Leave the footer above visible notifications and inside the viewport without rebuilding the form. */
export function keepOnScreen(form) {
  const app = form?.closest?.(".application"),
    view = form?.ownerDocument?.defaultView;
  if (!app?.getBoundingClientRect || !view) return;
  const box = app.getBoundingClientRect();
  let bottom = view.innerHeight - 8;
  for (const notice of form.ownerDocument.querySelectorAll("#notifications .notification")) {
    const rect = notice.getBoundingClientRect(),
      style = view.getComputedStyle(notice);
    if (
      rect.width &&
      rect.height &&
      rect.bottom > 0 &&
      rect.top < view.innerHeight &&
      rect.right > box.left &&
      rect.left < box.right &&
      style.display !== "none" &&
      style.visibility !== "hidden"
    )
      bottom = Math.min(bottom, rect.top - 8);
  }
  if (bottom < view.innerHeight - 8) {
    if (!Object.hasOwn(app.dataset, "sc2PreviousMaxHeight")) app.dataset.sc2PreviousMaxHeight = app.style.maxHeight;
    app.style.maxHeight = `${Math.max(80, bottom - 8)}px`;
  } else if (Object.hasOwn(app.dataset, "sc2PreviousMaxHeight")) {
    app.style.maxHeight = app.dataset.sc2PreviousMaxHeight;
    delete app.dataset.sc2PreviousMaxHeight;
  }
  const resized = app.getBoundingClientRect();
  if (resized.bottom > bottom) app.style.top = `${Math.max(8, bottom - resized.height)}px`;
}

/** Follow late notices, conditional rows and viewport changes only while this dialog exists. */
export function watchDialogSpace(root) {
  const form = root?.querySelector?.("form") ?? (root?.matches?.("form") ? root : null);
  const app = form?.closest?.(".application"),
    view = form?.ownerDocument?.defaultView;
  if (!app || !view?.requestAnimationFrame || app.dataset.sc2SpaceWatched) return;
  app.dataset.sc2SpaceWatched = "true";
  const notices = form.ownerDocument.querySelector("#notifications");
  let frame = null,
    stopped = false,
    removal = null;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (frame !== null) view.cancelAnimationFrame(frame);
    resize?.disconnect();
    changes?.disconnect();
    removal?.disconnect();
    view.removeEventListener("resize", fit);
    app.removeEventListener("pointerup", fit);
    app.removeEventListener("close", stop);
    notices?.removeEventListener("transitionend", fit);
    notices?.removeEventListener("animationend", fit);
    if (Object.hasOwn(app.dataset, "sc2PreviousMaxHeight")) {
      app.style.maxHeight = app.dataset.sc2PreviousMaxHeight;
      delete app.dataset.sc2PreviousMaxHeight;
    }
    delete app.dataset.sc2SpaceWatched;
  };
  const fit = () => {
    if (stopped || frame !== null) return;
    frame = view.requestAnimationFrame(() => {
      frame = null;
      if (!app.isConnected) return stop();
      if (!removal && app.parentNode && view.MutationObserver) {
        removal = new view.MutationObserver(() => {
          if (!app.isConnected) stop();
        });
        removal.observe(app.parentNode, { childList: true });
      }
      keepOnScreen(form);
    });
  };
  const resize = view.ResizeObserver ? new view.ResizeObserver(fit) : null;
  resize?.observe(app);
  if (notices) resize?.observe(notices);
  const changes = notices && view.MutationObserver ? new view.MutationObserver(fit) : null;
  changes?.observe(notices, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "style", "hidden"]
  });
  view.addEventListener("resize", fit);
  app.addEventListener("pointerup", fit);
  app.addEventListener("close", stop, { once: true });
  notices?.addEventListener("transitionend", fit);
  notices?.addEventListener("animationend", fit);
  fit();
}
