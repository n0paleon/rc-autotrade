import { describe, expect, test } from "bun:test";
import {
  BALANCE_SYNC_MS,
  balanceAge,
  balanceView,
  mergeBalanceState
} from "../src/lib/balance.js";

const NOW = 1_777_982_400_000;

describe("wallet balance view", () => {
  test("formats a fetched RLT amount and marks it synced", () => {
    const view = balanceView(
      {
        available: true,
        rltRaw: 1_035_346_630,
        rlt: 1_035.34663,
        fetchedAt: NOW - 12_000,
        fetching: false,
        lastError: null
      },
      { session: { hasAccessToken: true }, now: NOW }
    );
    expect(view.hasValue).toBe(true);
    expect(view.rlt).toBe(1_035.34663);
    expect(view.canRefresh).toBe(true);
    expect(view.status).toBe("SYNCED");
    expect(view.ageMs).toBe(12_000);
    expect(view.tone).toBe("signal");
  });

  test("an old successful read is reported as stale", () => {
    const view = balanceView(
      { available: true, rltRaw: 2_000_000, rlt: 2, fetchedAt: NOW - BALANCE_SYNC_MS * 3 },
      { session: { hasAccessToken: true }, now: NOW }
    );
    expect(view.stale).toBe(true);
    expect(view.status).toContain("STALE");
    expect(view.tone).toBe("warn");
  });

  test("a failed sync keeps the last amount but surfaces the error", () => {
    const view = balanceView(
      {
        available: true,
        rltRaw: 900_000,
        rlt: 0.9,
        fetchedAt: NOW - 30_000,
        lastError: "session expired"
      },
      { session: { hasAccessToken: true }, now: NOW }
    );
    expect(view.hasValue).toBe(true);
    expect(view.rlt).toBe(0.9);
    expect(view.lastError).toBe("session expired");
    expect(view.status).toBe("session expired");
    expect(view.tone).toBe("danger");
  });

  test("no linked session asks for one and blocks the button", () => {
    const view = balanceView(
      {},
      { session: { hasAccessToken: false }, now: NOW }
    );
    expect(view.hasValue).toBe(false);
    expect(view.status).toBe("LINK A SESSION");
    expect(view.canRefresh).toBe(false);
  });

  test("a sync in flight wins over the previous amount's age", () => {
    const view = balanceView(
      {
        available: true,
        rltRaw: 500_000,
        fetchedAt: NOW - 60_000,
        fetching: true
      },
      { session: { hasAccessToken: true }, now: NOW }
    );
    expect(view.fetching).toBe(true);
    expect(view.status).toBe("SYNCING WALLET…");
    expect(view.canRefresh).toBe(false);
  });

  test("mock mode never offers a live read", () => {
    const view = balanceView(
      { available: false },
      { session: { hasAccessToken: true }, mock: true, now: NOW }
    );
    expect(view.status).toBe("MOCK MODE · LIVE ACCOUNT OFF");
    expect(view.canRefresh).toBe(false);
  });

  test("a stale HTTP response cannot overwrite a newer fill broadcast", () => {
    const newer = { revision: 9, available: true, rltRaw: 1_000_000 };
    const stale = { revision: 8, available: true, rltRaw: 900_000 };
    expect(mergeBalanceState(newer, stale)).toBe(newer);
    expect(mergeBalanceState(stale, newer)).toBe(newer);
    expect(
      mergeBalanceState(
        { revision: 9, available: true },
        { revision: 9, available: true, fetching: false }
      )
    ).toEqual({ revision: 9, available: true, fetching: false });
    expect(
      mergeBalanceState({ available: true }, { available: true, rltRaw: 1 })
    ).toEqual({ available: true, rltRaw: 1 });
  });

  test("age keeps its unit suffix at every size so the line does not shift", () => {
    expect(balanceAge(4_000)).toBe("4s ago");
    expect(balanceAge(72_000)).toBe("1m ago");
    expect(balanceAge(2 * 3_600_000)).toBe("2h ago");
    expect(balanceAge(3 * 86_400_000)).toBe("3d ago");
    expect(balanceAge(null)).toBe("0s ago");
  });
});
