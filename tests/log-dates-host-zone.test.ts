import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm, utimes, writeFile } from "fs/promises";
import os from "os";
import path from "path";

const host = vi.hoisted(() => ({
  output: "" as string | Error,
  calls: [] as string[],
}));

vi.mock("child_process", () => ({
  exec: (command: string, callback: (...args: unknown[]) => void) => {
    host.calls.push(command);
    if (host.output instanceof Error) callback(host.output);
    else callback(null, { stdout: host.output, stderr: "" });
  },
  execSync: () => "",
}));

vi.mock("@/app/_server/actions/global", () => ({
  isDocker: vi.fn(async () => true),
}));

const readWinterLog = async () => {
  const { listLogFiles } = await import("@/app/_utils/log-files-utils");
  const dir = await mkdtemp(path.join(os.tmpdir(), "cronmaster-zone-"));
  const file = path.join(dir, "2026-01-15_13-00-00.log");
  await writeFile(file, "Exit Code : 0\n");
  await utimes(file, new Date(0), new Date(0));
  const files = [...(await listLogFiles(dir)), ...(await listLogFiles(dir))];
  await rm(dir, { recursive: true, force: true });
  return files.map((entry) => entry.date.toISOString());
};

describe("log dates and the host time zone", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("TZ", "UTC");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-23T12:00:00Z"));
    host.calls = [];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("reads 13:00 on a New York host as 13:00 New York time, asking the host once", async () => {
    host.output =
      "/usr/share/zoneinfo/America/New_York\n\n-0500\n";

    expect(await readWinterLog()).toEqual([
      "2026-01-15T18:00:00.000Z",
      "2026-01-15T18:00:00.000Z",
    ]);
    expect(host.calls).toHaveLength(1);
    expect(host.calls[0]).toContain("nsenter -t 1 ");
  });

  it("asks again after a failed read, and keeps the first real answer", async () => {
    const { getHostTimeZone } = await import("@/app/_utils/host-timezone-utils");

    host.output = new Error("nsenter: Resource temporarily unavailable");
    expect(await getHostTimeZone()).toBeUndefined();

    host.output = "/usr/share/zoneinfo/America/New_York\n\n-0500\n";
    expect(await getHostTimeZone()).toBe("America/New_York");

    host.output = new Error("not asked again");
    expect(await getHostTimeZone()).toBe("America/New_York");
    expect(host.calls).toHaveLength(2);
  });

  it("reads log dates as before when the host zone can't be read", async () => {
    host.output = new Error("nsenter: Operation not permitted");

    expect((await readWinterLog())[0]).toBe("2026-01-15T13:00:00.000Z");
  });
});
