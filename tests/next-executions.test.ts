import { beforeEach, describe, expect, it, vi } from "vitest";
import { getNextRuns } from "@/app/_utils/next-runs-utils";
import { parseHostTimeZone } from "@/app/_utils/host-timezone-utils";
import { formatRunTime } from "@/app/_utils/wall-clock-utils";
import { getNextExecutions } from "@/app/_server/actions/schedule";

const auth = vi.hoisted(() => ({
  allowed: true,
  zone: "UTC" as string | undefined,
  crontab: "",
}));

vi.mock("@/app/_utils/cronjob-utils", () => ({
  readAllCrontabs: vi.fn(async () => [{ user: "root", content: auth.crontab }]),
}));

vi.mock("@/app/_utils/server-action-auth", () => ({
  requireActionAuth: vi.fn(async () => {
    if (!auth.allowed) throw new Error("Unauthorized");
  }),
}));

vi.mock("@/app/_utils/host-timezone-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/_utils/host-timezone-utils")>()),
  getHostTimeZone: vi.fn(async () => auth.zone),
}));

const runs = (expression: string, from: string, timeZone = "Europe/London") =>
  getNextRuns(expression, timeZone, new Date(from)).map((run) =>
    run.replace(":00.000Z", "Z")
  );

describe("next runs", () => {
  it("lists three runs on the host clock, not on UTC", () => {
    expect(
      runs("0 9 * * *", "2027-01-01T00:00:00Z", "America/New_York")
    ).toEqual(["2027-01-01T14:00Z", "2027-01-02T14:00Z", "2027-01-03T14:00Z"]);
  });

  it("lists nothing when a fixed time is skipped by the clocks", () => {
    expect(runs("30 1 * * *", "2027-03-27T12:00:00Z")).toEqual([]);
    expect(
      runs("30 2 * * *", "2027-03-13T12:00:00Z", "America/New_York")
    ).toEqual([]);
    expect(runs("30 1 * * *", "2027-03-28T12:00:00Z")).toEqual([
      "2027-03-29T00:30Z",
      "2027-03-30T00:30Z",
      "2027-03-31T00:30Z",
    ]);
  });

  it("keeps wildcard jobs listed around the skipped hour", () => {
    expect(runs("*/30 * * * *", "2027-03-28T00:45:00Z")).toEqual([
      "2027-03-28T01:00Z",
      "2027-03-28T01:30Z",
      "2027-03-28T02:00Z",
    ]);
  });

  it("lists a fixed time once when clocks go back", () => {
    expect(runs("30 1 * * *", "2027-10-30T12:00:00Z")).toEqual([
      "2027-10-31T00:30Z",
      "2027-11-01T01:30Z",
      "2027-11-02T01:30Z",
    ]);
    expect(runs("30 1 * * *", "2027-10-31T00:45:00Z")[0]).toBe(
      "2027-11-01T01:30Z"
    );
  });

  it("keeps wildcard jobs running through the repeated hour", () => {
    expect(runs("*/30 * * * *", "2027-10-31T00:10:00Z")).toEqual([
      "2027-10-31T00:30Z",
      "2027-10-31T01:00Z",
      "2027-10-31T01:30Z",
    ]);
    expect(runs("* * * * *", "2027-10-31T01:05:30Z")[0]).toBe(
      "2027-10-31T01:06Z"
    );
  });

  it("follows half hour daylight saving", () => {
    expect(
      runs("15 2 * * *", "2027-10-03T12:00:00Z", "Australia/Lord_Howe")[0]
    ).toBe("2027-10-03T15:15Z");
  });

  it("keeps steps over a star or a range", () => {
    expect(runs("5-59/10 * * * *", "2027-01-01T00:00:00Z", "UTC")[0]).toBe(
      "2027-01-01T00:05Z"
    );
    expect(runs("0 9 * * mon-fri/2", "2027-01-04T12:00:00Z", "UTC")).toEqual([
      "2027-01-06T09:00Z",
      "2027-01-08T09:00Z",
      "2027-01-11T09:00Z",
    ]);
  });

  it.each([
    ["@yearly", "2028-01-01T00:00Z"],
    ["@annually", "2028-01-01T00:00Z"],
    ["@monthly", "2027-02-01T00:00Z"],
    ["@weekly", "2027-01-03T00:00Z"],
    ["@daily", "2027-01-02T00:00Z"],
    ["@midnight", "2027-01-02T00:00Z"],
    ["@hourly", "2027-01-01T01:00Z"],
  ])("understands %s", (shortcut, first) => {
    expect(runs(shortcut, "2027-01-01T00:00:00Z", "UTC")[0]).toBe(first);
  });

  it("reads month and day names, and 7 as Sunday", () => {
    expect(runs("0 0 * jan SUN", "2027-01-01T00:00:00Z", "UTC")[0]).toBe(
      "2027-01-03T00:00Z"
    );
    expect(runs("0 0 * * 7", "2027-01-01T00:00:00Z", "UTC")[0]).toBe(
      "2027-01-03T00:00Z"
    );
  });

  it.each([
    "@reboot",
    "@nonsense",
    "constructor",
    "",
    "not a cron",
    "* *",
    "* * * * * *",
    "60 * * * *",
    "0 0 30 2 *",
    "*/0 * * * *",
    "5/10 * * * *",
    "1,5/10 * * * *",
    "0 5/2 * * *",
    "0 0 * * mon/2",
    "0 0 * jan/3 *",
    "0 0 L * *",
    "0 0 15W * *",
    "0 0 * * 5#2",
    "0 0 ? * *",
    "H * * * *",
    "0 0 */2 * 1",
    "0 0 1 * */2",
  ])("lists nothing for %j", (expression) => {
    expect(runs(expression, "2027-01-01T00:00:00Z", "UTC")).toEqual([]);
  });

  it("refuses anything over 256 characters", () => {
    const list = (length: number) => `${"0".padStart(length - 8, "0")} * * * *`;

    expect(list(256)).toHaveLength(256);
    expect(runs(list(256), "2027-01-01T00:00:00Z", "UTC")).toHaveLength(3);
    expect(runs(list(257), "2027-01-01T00:00:00Z", "UTC")).toEqual([]);
    expect(runs("1,".repeat(1_000_000), "2027-01-01T00:00:00Z")).toEqual([]);
  });
});

describe("host time zone output", () => {
  const winter = new Date("2027-01-15T12:00:00Z");

  it.each([
    ["/usr/share/zoneinfo/Europe/London\n\n+0000\n", "Europe/London"],
    ["/var/db/timezone/tz/2026f.1.0/zoneinfo/Asia/Kolkata\n\n+0530\n", "Asia/Kolkata"],
    ["/etc/localtime\nAmerica/New_York\n-0500\n", "America/New_York"],
  ])("reads %j", (output, zone) => {
    expect(parseHostTimeZone(output, winter)).toBe(zone);
  });

  it.each([
    "",
    "/etc/localtime\n\n+0000\n",
    "/etc/localtime\nEurope/London\n-0500\n",
    "/etc/localtime\nNot/AZone\n+0000\n",
  ])("gives up on %j", (output) => {
    expect(parseHostTimeZone(output, winter)).toBeUndefined();
  });
});

describe("getNextExecutions", () => {
  beforeEach(() => {
    auth.allowed = true;
    auth.zone = "UTC";
    auth.crontab = "# CRON_TZ=Asia/Tokyo\nTZ=Asia/Tokyo\n0 9 * * * /bin/true\n";
  });

  it("returns the host zone with three runs", async () => {
    const result = await getNextExecutions("* * * * *");

    expect(result?.timeZone).toBe("UTC");
    expect(result?.runs).toHaveLength(3);
  });

  it("returns nothing without a host zone", async () => {
    auth.zone = undefined;

    expect(await getNextExecutions("* * * * *")).toBeNull();
  });

  it("returns nothing when a crontab moves its own zone", async () => {
    for (const name of ["CRON_TZ", '"CRON_TZ"', "'CRON_TZ'"]) {
      auth.crontab = `  ${name} = Asia/Tokyo\n0 9 * * * /bin/true\n`;

      expect(await getNextExecutions("* * * * *")).toBeNull();
    }
  });

  it("refuses a caller who is not signed in", async () => {
    auth.allowed = false;

    await expect(getNextExecutions("* * * * *")).rejects.toThrow("Unauthorized");
  });

  it("shows the weekday and survives a broken locale", () => {
    expect(formatRunTime("2027-01-01T14:00:00.000Z", "America/New_York", "en")).toContain("Fri");
    expect(formatRunTime("2027-01-01T14:00:00.000Z", "UTC", "zh_CN")).toBeTruthy();
  });
});
