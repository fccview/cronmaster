import { beforeEach, describe, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({
  crontabs: {} as Record<string, string>,
  writes: [] as Array<{ user: string; content: string }>,
  docker: true,
  targetUsers: null as string[] | null,
}));

vi.mock("child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("child_process")>();
  const exec = (
    command: string,
    callback: (error: Error | null, result: { stdout: string; stderr: string }) => void
  ) => {
    const user = command.match(/-u '([^']+)'/)?.[1] ?? "";
    if (command.startsWith("crontab -l")) {
      callback(null, { stdout: host.crontabs[user] ?? "", stderr: "" });
      return;
    }
    const content = command.split("\n").slice(1, -1).join("\n");
    host.writes.push({ user, content });
    host.crontabs[user] = content;
    callback(null, { stdout: "", stderr: "" });
  };
  return { ...actual, exec };
});

vi.mock("@/app/_server/actions/global", () => ({
  isDocker: vi.fn(async () => host.docker),
  getHostDataPath: vi.fn().mockResolvedValue("/srv/cronmaster/data"),
  getHostScriptsPath: vi.fn(),
}));

vi.mock("@/app/_utils/crontab-utils", () => ({
  readAllHostCrontabs: vi.fn(async () =>
    Object.entries(host.crontabs).map(([user, content]) => ({ user, content }))
  ),
  writeHostCrontabForUser: vi.fn(async (user: string, content: string) => {
    host.writes.push({ user, content });
    host.crontabs[user] = content;
    return true;
  }),
  getAllTargetUsers: vi.fn(async () => host.targetUsers ?? Object.keys(host.crontabs)),
}));

import { addCronJob, getCronJobs } from "@/app/_utils/cronjob-utils";
import { isJobIdFormat } from "@/app/_utils/uuid-utils";

const SHORT_ID = /^[a-z0-9]{4}-[a-z0-9]{4}$/;

const writtenIds = () =>
  [...host.writes[0].content.matchAll(/id: ([^\s|]+)/g)].map((match) => match[1]);

beforeEach(() => {
  host.crontabs = {
    root: "# nightly | id: aaaa-1111\n0 3 * * * echo backup",
    deploy: "# deploy | id: bbbb-2222\n*/5 * * * * /srv/deploy.sh",
  };
  host.writes = [];
  host.docker = true;
  host.targetUsers = null;
});

describe("isJobIdFormat", () => {
  it.each(["abcd-1234", "0a1b2c3d"])("accepts %j", (id) => {
    expect(isJobIdFormat(id)).toBe(true);
  });

  it.each([
    "ABCD-1234",
    "abcd-12345",
    "abcd1234x",
    "abcd-123",
    "../../etc",
    "abcd-1234\n* * * * * id",
    "abcd-1234 | logsEnabled: true",
    "",
    42,
    null,
    undefined,
  ])("rejects %j", (id) => {
    expect(isJobIdFormat(id)).toBe(false);
  });
});

describe("restoring with the backup id", () => {
  it("keeps the backup id when no crontab uses it", async () => {
    await addCronJob("0 4 * * *", "echo restored", "back", "root", false, false, "cccc-3333");

    expect(writtenIds()).toEqual(["aaaa-1111", "cccc-3333"]);
    host.crontabs.root = host.writes[0].content;
    expect((await getCronJobs(false)).map((job) => job.id)).toContain("cccc-3333");
  });

  it("keeps an id from the older eight character format", async () => {
    await addCronJob("0 4 * * *", "echo restored", "", "root", false, false, "0a1b2c3d");
    expect(writtenIds()).toEqual(["aaaa-1111", "0a1b2c3d"]);
  });

  it("keeps the id in the wrapper and the paused form so old logs still link", async () => {
    await addCronJob("0 4 * * *", "echo restored", "logged", "root", true, true, "cccc-3333");

    const [comment, cronLine] = host.writes[0].content.split("\n").slice(-2);
    expect(comment).toBe("# PAUSED: logged | logsEnabled: true | id: cccc-3333");
    expect(cronLine).toContain('cron-log-wrapper.sh "cccc-3333"');

    host.crontabs.root = host.writes[0].content;
    expect((await getCronJobs(false)).find((job) => job.id === "cccc-3333")).toMatchObject({
      paused: true,
      logsEnabled: true,
    });
  });

  it("uses a new id when another crontab user already has a job with it", async () => {
    await addCronJob("0 4 * * *", "echo restored", "", "root", false, false, "bbbb-2222");

    const [, restored] = writtenIds();
    expect(restored).toMatch(SHORT_ID);
    expect(restored).not.toBe("bbbb-2222");
  });

  it("uses a new id when the destination crontab has it but is not a target user", async () => {
    host.docker = false;
    host.targetUsers = ["root"];

    await addCronJob("0 4 * * *", "echo restored", "", "deploy", false, false, "bbbb-2222");

    expect(host.writes[0].user).toBe("deploy");
    const ids = writtenIds();
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe("bbbb-2222");
    expect(ids[1]).toMatch(SHORT_ID);
    expect(ids[1]).not.toBe("bbbb-2222");
  });

  it("keeps the backup id for a non target user when nothing uses it", async () => {
    host.docker = false;
    host.targetUsers = ["root"];

    await addCronJob("0 4 * * *", "echo restored", "", "deploy", false, false, "cccc-3333");

    expect(writtenIds()).toEqual(["bbbb-2222", "cccc-3333"]);
  });

  it("uses a new id when the job is still in the same crontab", async () => {
    await addCronJob("0 4 * * *", "echo restored", "", "root", false, false, "aaaa-1111");

    const ids = writtenIds();
    expect(ids).toHaveLength(2);
    expect(ids[1]).not.toBe("aaaa-1111");
  });

  it.each([
    "abcd-1234\n* * * * * rm -rf ~",
    "ABCD-1234",
    "../../etc/cron.d/x",
    "abcd-1234 | logsEnabled: true",
  ])("uses a new id instead of the hostile backup id %j", async (id) => {
    await addCronJob("0 4 * * *", "echo restored", "", "root", false, false, id);

    const lines = host.writes[0].content.split("\n");
    expect(lines).toHaveLength(4);
    expect(lines[2]).toMatch(/^# id: [a-z0-9]{4}-[a-z0-9]{4}$/);
    expect(lines[3]).toBe("0 4 * * * echo restored");
  });

  it.each([
    ["different crontab users", "root", "deploy"],
    ["the same crontab user", "root", "root"],
  ])(
    "gives overlapping restores of one backup to %s one job with the backup id",
    async (_, firstUser, secondUser) => {
      await Promise.all([
        addCronJob("0 4 * * *", "echo restored", "", firstUser, false, false, "cccc-3333"),
        addCronJob("0 4 * * *", "echo restored", "", secondUser, false, false, "cccc-3333"),
      ]);

      const ids = (await getCronJobs(false)).map((job) => job.id);
      expect(ids).toHaveLength(4);
      expect(new Set(ids).size).toBe(4);
      expect(ids.filter((id) => id === "cccc-3333")).toHaveLength(1);
    }
  );

  it("still generates a fresh id for brand new jobs", async () => {
    await addCronJob("0 4 * * *", "echo new", "", "root");
    expect(writtenIds()[1]).toMatch(SHORT_ID);
  });
});
