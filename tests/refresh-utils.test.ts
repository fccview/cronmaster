import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scheduleRefresh } from "@/app/_utils/refresh-utils";

const NOW = new Date("2026-12-23T19:00:00.000Z");
const HOUR_MS = 60 * 60 * 1000;

const keepRefreshing = (runAt: string) => {
  const refresh = vi.fn(() => {
    scheduleRefresh(runAt, refresh);
  });
  scheduleRefresh(runAt, refresh);
  return refresh;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("scheduleRefresh", () => {
  it.each([
    ["30 days", "2027-01-22T19:00:00.000Z"],
    ["39 days", "2027-02-01T00:00:00.000Z"],
    ["a year", "2027-12-23T19:00:00.000Z"],
  ])("waits an hour at most for a run %s away", async (_, runAt) => {
    const refresh = keepRefreshing(runAt);

    await vi.advanceTimersByTimeAsync(500);
    expect(refresh).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(HOUR_MS);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("refreshes when a near run passes", async () => {
    const refresh = vi.fn();
    scheduleRefresh("2026-12-23T19:05:00.000Z", refresh);

    await vi.advanceTimersByTimeAsync(5 * 60_000 - 1);
    expect(refresh).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("asks at most every 30 seconds when the same past run keeps coming back", async () => {
    const refresh = keepRefreshing("2026-12-23T18:00:00.000Z");

    await vi.advanceTimersByTimeAsync(5 * 60_000);

    expect(refresh).toHaveBeenCalledTimes(10);
  });

  it("can be cancelled", async () => {
    const refresh = vi.fn();
    scheduleRefresh("2026-12-23T19:05:00.000Z", refresh)();

    await vi.advanceTimersByTimeAsync(HOUR_MS);

    expect(refresh).not.toHaveBeenCalled();
  });
});
