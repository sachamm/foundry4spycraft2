/**
 * Socket.IO v4 / Engine.IO frame inspector & settle barrier for Mode B2.
 * Attaches CDP Network.enable before navigation, splits polling packets on `\x1e`,
 * drops Engine.IO pings, parses `/^4([23])(\d*)(\[[\s\S]*\])$/`, tracks in-flight ACKs,
 * and measures true settle time as `lastPaintedTs - startTs`.
 */

export const SOCKET_IO_RE = /^4([23])(\d*)(\[[\s\S]*\])$/;

export function splitPollingFrames(payload) {
  if (typeof payload !== "string" || !payload.length) return [];
  return payload.split("\x1e").filter(Boolean);
}

/** Parse one raw Socket.IO v4 / Engine.IO frame. Returns null for pings/control frames. */
export function parseSocketIoPacket(raw) {
  if (typeof raw !== "string" || !raw.length) return null;
  if (raw === "2" || raw === "3" || raw === "2probe" || raw === "3probe") return null;
  const m = SOCKET_IO_RE.exec(raw);
  if (!m) return null;
  const [, code, ackId, jsonStr] = m;
  let payload;
  try {
    payload = JSON.parse(jsonStr);
  } catch {
    return null;
  }
  const event = code === "2" && Array.isArray(payload) ? String(payload[0] ?? "unknown") : null;
  let key = event ?? "ack";
  if (event === "modifyDocument" && payload[1] && typeof payload[1] === "object") {
    const docType = payload[1].type ?? payload[1].documentName ?? null;
    if (docType) key = `modifyDocument:${docType}`;
  } else if (event === "modifyDocument" && typeof payload[1] === "string") {
    key = `modifyDocument:${payload[1]}`;
  }
  return {
    type: code === "2" ? "event" : "ack",
    ackId: ackId || null,
    event,
    key,
    bytes: Buffer.byteLength(raw, "utf8"),
    payload
  };
}

/** Create an inspectable Socket.IO v4 / Engine.IO telemetry & ACK accumulator. */
export function createSocketInspectorState({ onAck = null } = {}) {
  const inFlightAcks = new Map();
  const makeEmpty = () => ({
    sentFrames: 0,
    receivedFrames: 0,
    totalFrames: 0,
    totalBytes: 0,
    byEvent: {},
    httpRequests: 0,
    httpTransferBytes: 0
  });
  let stats = makeEmpty();

  const recordPacket = (direction, rawOrPkt) => {
    const pkt = typeof rawOrPkt === "string" ? parseSocketIoPacket(rawOrPkt) : rawOrPkt;
    if (!pkt) return null;
    stats.totalFrames += 1;
    stats.totalBytes += pkt.bytes;
    if (direction === "sent") stats.sentFrames += 1;
    else stats.receivedFrames += 1;

    if (pkt.type === "event") {
      const bucket = (stats.byEvent[pkt.key] ??= { count: 0, bytes: 0 });
      bucket.count += 1;
      bucket.bytes += pkt.bytes;
      if (pkt.ackId && direction === "sent") inFlightAcks.set(pkt.ackId, pkt.key);
    } else if (pkt.type === "ack") {
      const bucket = (stats.byEvent.ack ??= { count: 0, bytes: 0 });
      bucket.count += 1;
      bucket.bytes += pkt.bytes;
      if (direction === "received") {
        if (pkt.ackId) inFlightAcks.delete(pkt.ackId);
        onAck?.(pkt);
      }
    }
    return pkt;
  };

  return {
    inFlightAcks,
    get inFlightCount() {
      return inFlightAcks.size;
    },
    get statsRaw() {
      return stats;
    },
    recordPacket,
    reset({ clearInFlight = false } = {}) {
      if (clearInFlight) inFlightAcks.clear();
      stats = makeEmpty();
    },
    snapshot() {
      return {
        ...structuredClone(stats),
        inFlightAcks: inFlightAcks.size,
        pendingAcks: [...inFlightAcks.entries()].map(([ackId, key]) => `${ackId}:${key}`)
      };
    }
  };
}

/** Attach Socket.IO + HTTP request telemetry to a page's CDP session before navigation. */
export async function attachSocketInspector(cdpSession, page) {
  const cdp = cdpSession.cdp ?? cdpSession;
  await cdp.send("Network.enable");
  await cdp.send("Page.enable").catch(() => {});

  const state = createSocketInspectorState({
    onAck: () => {
      page
        ?.evaluate?.(() => {
          const b = globalThis.__sc2Bench;
          if (!b) return;
          if (typeof b.schedulePaint === "function") b.schedulePaint();
          else b.touchPaint?.();
        })
        .catch(() => {});
    }
  });
  const pollingReqIds = new Map();

  const onFrameNavigated = ({ frame }) => {
    if (frame && !frame.parentId) {
      pollingReqIds.clear();
      state.reset({ clearInFlight: true });
    }
  };
  const onFrameSent = ({ response }) => {
    for (const part of splitPollingFrames(response?.payloadData)) {
      state.recordPacket("sent", part);
    }
  };
  const onFrameReceived = ({ response }) => {
    for (const part of splitPollingFrames(response?.payloadData)) {
      state.recordPacket("received", part);
    }
  };
  const onRequestWillBeSent = ({ requestId, request }) => {
    const url = request?.url ?? "";
    if (url.includes("/socket.io/") && url.includes("transport=polling") && request?.postData) {
      for (const part of splitPollingFrames(request.postData)) {
        state.recordPacket("sent", part);
      }
      return;
    }
    if (!url.includes("/socket.io/") && !url.startsWith("data:") && !url.startsWith("blob:")) {
      state.statsRaw.httpRequests += 1;
    }
    if (url.includes("/socket.io/") && url.includes("transport=polling")) {
      pollingReqIds.set(requestId, url);
    }
  };
  const onLoadingFinished = async ({ requestId, encodedDataLength }) => {
    if (pollingReqIds.has(requestId)) {
      pollingReqIds.delete(requestId);
      try {
        const { body, base64Encoded } = await cdp.send("Network.getResponseBody", { requestId });
        const text = base64Encoded ? Buffer.from(body, "base64").toString("utf8") : body;
        for (const part of splitPollingFrames(text)) {
          state.recordPacket("received", part);
        }
      } catch {}
      return;
    }
    if (Number.isFinite(encodedDataLength) && encodedDataLength > 0) {
      state.statsRaw.httpTransferBytes += encodedDataLength;
    }
  };

  cdp.on("Page.frameNavigated", onFrameNavigated);
  cdp.on("Network.webSocketFrameSent", onFrameSent);
  cdp.on("Network.webSocketFrameReceived", onFrameReceived);
  cdp.on("Network.requestWillBeSent", onRequestWillBeSent);
  cdp.on("Network.loadingFinished", onLoadingFinished);

  return {
    get inFlightCount() {
      return state.inFlightCount;
    },
    reset: opts => state.reset(opts),
    async drainAndReset({ timeoutMs = 5000 } = {}) {
      const deadline = Date.now() + timeoutMs;
      while (state.inFlightCount > 0 && Date.now() < deadline) {
        await page.waitForTimeout(20);
      }
      const clearedAcks = state.inFlightCount;
      const timedOut = clearedAcks > 0;
      if (timedOut) {
        console.warn(
          `Socket inspector drainAndReset timed out after ${timeoutMs}ms with ${clearedAcks} stale ACK(s); clearing in-flight state.`
        );
      }
      state.reset({ clearInFlight: timedOut });
      return { drained: !timedOut, clearedAcks };
    },
    snapshot: () => state.snapshot(),
    detach() {
      cdp.off("Page.frameNavigated", onFrameNavigated);
      cdp.off("Network.webSocketFrameSent", onFrameSent);
      cdp.off("Network.webSocketFrameReceived", onFrameReceived);
      cdp.off("Network.requestWillBeSent", onRequestWillBeSent);
      cdp.off("Network.loadingFinished", onLoadingFinished);
    }
  };
}

/**
 * Settle barrier: waits for 0 in-flight ACKs, macrotasks + afterPaint, and `quietMs`
 * quiescence without render/prepare events, then reports `lastPaintedTs - startTs`.
 */
export async function waitForSettle(
  page,
  inspector,
  { startTs = 0, quietMs = 100, timeoutMs = 30000, throwOnTimeout = true } = {}
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (inspector.inFlightCount === 0) {
      const state = await page.evaluate(async q => {
        await new Promise(r => setTimeout(r, 0));
        await globalThis.__sc2Bench?.afterPaint?.({ record: false });
        const now = performance.now();
        const lastEvent = globalThis.__sc2Bench?.lastEventTs ?? 0;
        const lastPaint = globalThis.__sc2Bench?.lastPaintedTs ?? lastEvent;
        const paintPending = Boolean(globalThis.__sc2Bench?.paintPending);
        return { now, lastEvent, lastPaint, paintPending, quietFor: now - Math.max(lastEvent, lastPaint), q };
      }, quietMs);
      if (inspector.inFlightCount === 0 && !state.paintPending && state.quietFor >= quietMs) {
        return {
          elapsedMs: Math.max(0, state.lastPaint - startTs),
          lastPaintedTs: state.lastPaint,
          timedOut: false
        };
      }
    }
    await page.waitForTimeout(25);
  }
  if (throwOnTimeout) {
    const pending = inspector.snapshot?.().pendingAcks ?? [];
    const detail = pending.length ? ` pending=[${pending.join(", ")}]` : "";
    throw new Error(`waitForSettle timed out after ${timeoutMs}ms (inFlightAcks=${inspector.inFlightCount}${detail}).`);
  }
  const fallbackTs = await page.evaluate(() => globalThis.__sc2Bench?.lastPaintedTs ?? performance.now());
  return {
    elapsedMs: Math.max(0, fallbackTs - startTs),
    lastPaintedTs: fallbackTs,
    timedOut: true
  };
}
