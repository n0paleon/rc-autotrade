/** Mirrors `balance::AUTO_REFRESH_MS`: the worker re-reads the wallet. */
export const BALANCE_SYNC_MS = 5 * 60_000;

/**
 * Readable state for the wallet strip.
 *
 * The backend keeps `rltRaw` (integer micro-RLT) as the source of truth and
 * also sends `rlt` already scaled. `fetching` can be true while a websocket
 * sync is in flight, so the strip and its button share one state without the
 * component inventing a second spinner.
 */
export function balanceView(balance = {}, { session = {}, mock = false, now = Date.now() } = {}) {
  const raw = Number(balance?.rltRaw);
  const hasValue = balance?.available === true && Number.isFinite(raw);
  const rltNumber = Number(balance?.rlt);
  const rlt = hasValue ? (Number.isFinite(rltNumber) ? rltNumber : raw / 1e6) : null;
  const fetchedAt = Number(balance?.fetchedAt) || null;
  const ageMs = fetchedAt ? Math.max(0, now - fetchedAt) : null;
  const stale = ageMs != null && ageMs > BALANCE_SYNC_MS * 2;
  const fetching = Boolean(balance?.fetching);
  const lastError =
    typeof balance?.lastError === "string" && balance.lastError.trim()
      ? balance.lastError.trim()
      : null;

  let status = "AWAITING FIRST SYNC";
  let tone = "muted";
  if (mock) {
    status = "MOCK MODE · LIVE ACCOUNT OFF";
  } else if (fetching) {
    status = "SYNCING WALLET…";
    tone = "info";
  } else if (!session?.hasAccessToken) {
    status = "LINK A SESSION";
    tone = "warn";
  } else if (lastError) {
    status = lastError;
    tone = "danger";
  } else if (hasValue) {
    // The age is rendered separately so the strip can shorten it on a phone;
    // this label is the same for every width.
    status = stale ? "STALE" : "SYNCED";
    tone = stale ? "warn" : "signal";
  }

  return {
    hasValue,
    rlt,
    raw: hasValue ? raw : null,
    fetchedAt,
    ageMs,
    stale,
    fetching,
    lastError,
    status,
    tone,
    canRefresh: !mock && Boolean(session?.hasAccessToken) && !fetching
  };
}

/**
 * Keeps the newest balance snapshot.
 *
 * The HTTP refresh response and the websocket broadcast are different
 * channels; a fill that landed after the HTTP read left the worker can
 * therefore reach the deck first. The worker stamps every visible change with
 * a revision, and an older one is ignored. An equal revision is still
 * accepted so a manual response can clear the optimistic spinner. A worker
 * from before this field falls back to last-write-wins.
 */
export function mergeBalanceState(previous, next) {
  if (!next) return previous;
  const previousRevision = Number(previous?.revision);
  const nextRevision = Number(next.revision);
  if (
    Number.isFinite(previousRevision) &&
    Number.isFinite(nextRevision) &&
    nextRevision < previousRevision
  ) {
    return previous;
  }
  return next;
}

/**
 * How long ago the worker finished the last balance read: `12s ago`, `4m ago`.
 * The suffix is always present, so a figure that changes unit replaces the old
 * one in place instead of shifting the status line as the prose form would.
 */
export function balanceAge(ageMs) {
  const seconds = Math.max(0, Math.floor(Number(ageMs) / 1000));
  if (!Number.isFinite(seconds)) return "";
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3_600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3_600)}h ago`;
  return `${Math.floor(seconds / 86_400)}d ago`;
}
