import { beforeEach, describe, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({ crontab: "" }));

vi.mock("@/app/_server/actions/global", () => ({
  isDocker: vi.fn().mockResolvedValue(true),
  getHostDataPath: vi.fn().mockResolvedValue("/srv/cronmaster/data"),
  getHostScriptsPath: vi.fn(),
}));

vi.mock("@/app/_utils/crontab-utils", () => ({
  readAllHostCrontabs: vi.fn(async () => [{ user: "root", content: host.crontab }]),
  writeHostCrontabForUser: vi.fn(async (_user: string, content: string) => {
    host.crontab = content;
    return true;
  }),
  getAllTargetUsers: vi.fn().mockResolvedValue(["root"]),
  readHostCrontab: vi.fn(),
  writeHostCrontab: vi.fn(),
}));

import {
  addCronJob,
  getCronJobs,
  modifyJobInCrontab,
  updateCronJob,
} from "@/app/_utils/cronjob-utils";
import {
  parseCommentMetadata,
  parseJobsFromLines,
  pauseJobInLines,
  resumeJobInLines,
} from "@/app/_utils/line-manipulation-utils";

const NOTE = "Backup DB | nightly | keep 7";
const JOB_LINE = "0 3 * * * echo backup";

const onlyJob = async () => {
  const jobs = await getCronJobs(false);
  expect(jobs).toHaveLength(1);
  return jobs[0];
};

beforeEach(() => {
  host.crontab = `# ${NOTE} | id: aaaa-1111\n${JOB_LINE}`;
});

describe("a comment with pipes in it", () => {
  it("survives a pause and a resume byte for byte", async () => {
    const original = host.crontab;
    const job = await onlyJob();

    await modifyJobInCrontab(job, (lines, index) => pauseJobInLines(lines, index, job.id));
    expect(host.crontab).toBe(`# PAUSED: ${NOTE} | id: aaaa-1111\n# ${JOB_LINE}`);
    expect(await onlyJob()).toMatchObject({ comment: NOTE, paused: true });

    await modifyJobInCrontab(job, (lines, index) => resumeJobInLines(lines, index, job.id));
    expect(host.crontab).toBe(original);
  });

  it("survives turning logging on and off", async () => {
    const original = host.crontab;
    const job = await onlyJob();

    await updateCronJob(job, job.schedule, job.command, job.comment, true);
    expect(host.crontab.split("\n")[0]).toBe(`# ${NOTE} | logsEnabled: true | id: aaaa-1111`);

    const logged = await onlyJob();
    expect(logged).toMatchObject({ comment: NOTE, logsEnabled: true });
    await updateCronJob(logged, logged.schedule, logged.command, logged.comment, false);
    expect(host.crontab).toBe(original);
  });

  it.each(["logsEnabled: true in prod", "logsEnabled: false in dev"])(
    "can still switch logging when it says %j",
    async (comment) => {
      host.crontab = `# Backup | ${comment} | id: aaaa-1111\n${JOB_LINE}`;
      const job = await onlyJob();
      expect(job.logsEnabled).toBe(false);

      await updateCronJob(job, job.schedule, job.command, job.comment, true);
      const logged = await onlyJob();
      expect(logged.logsEnabled).toBe(true);

      await updateCronJob(logged, logged.schedule, logged.command, logged.comment, false);
      expect(await onlyJob()).toMatchObject({ comment: `Backup | ${comment}`, logsEnabled: false });
    }
  );

  it.each([
    NOTE,
    "a|b || c",
    "| leading",
    "trailing |",
    "|",
    "grid: southern | keep 7",
    "id: 12345678 is the ticket | keep 7",
  ])(
    "reads %j back as it was typed",
    async (comment) => {
      host.crontab = "";
      await addCronJob("0 3 * * *", "echo backup", comment, "root", true, true);
      expect(await onlyJob()).toMatchObject({ comment, logsEnabled: true, paused: true });
    }
  );

  it("is kept the first time a hand-written job is paused", async () => {
    host.crontab = `# ${NOTE}\n${JOB_LINE}`;
    const job = await onlyJob();

    await modifyJobInCrontab(job, (lines, index) => pauseJobInLines(lines, index, job.id));
    expect(host.crontab).toBe(`# PAUSED: ${NOTE} | id: ${job.id}\n# ${JOB_LINE}`);
  });

  it("leaves the id of a hand-written job alone, scripts call the api with it", () => {
    const [job] = parseJobsFromLines([`# ${NOTE}`, JOB_LINE], "root");
    expect(job.id).toBe("24951cdd");
  });
});

describe("a comment with a word ending in id", () => {
  it("does not give two jobs the same id", () => {
    const jobs = parseJobsFromLines(
      ["# Paid: invoices", "0 3 * * * echo one", "# Paid: invoices", "0 4 * * * echo two"],
      "root"
    );
    expect(jobs.map((job) => job.comment)).toEqual(["Paid: invoices", "Paid: invoices"]);
    expect(jobs[0].id).not.toBe(jobs[1].id);
  });
});

describe("comment lines from older versions and other tools", () => {
  it.each([
    ["nightly", { comment: "nightly", logsEnabled: false, uuid: undefined }],
    ["nightly | logsEnabled: true", { comment: "nightly", logsEnabled: true, uuid: undefined }],
    ["logsEnabled: true", { comment: "", logsEnabled: true, uuid: undefined }],
    ["id: aaaa-1111", { comment: "", logsEnabled: false, uuid: "aaaa-1111" }],
    ["logsEnabled: true | id: aaaa-1111", { comment: "", logsEnabled: true, uuid: "aaaa-1111" }],
    ["nightly | logsEnabled: false | id: a1b2c3d4", { comment: "nightly", logsEnabled: false, uuid: "a1b2c3d4" }],
    ["nightly | id: aaaa-1111 | logsEnabled: true", { comment: "nightly", logsEnabled: true, uuid: "aaaa-1111" }],
    ["nightly | id: aaaa-1111 | id: bbbb-2222", { comment: "nightly", logsEnabled: false, uuid: "bbbb-2222" }],
    ["nightly | LogsEnabled: TRUE", { comment: "nightly", logsEnabled: true, uuid: undefined }],
    ["nightly|ID:AAAA-1111", { comment: "nightly", logsEnabled: false, uuid: "aaaa-1111" }],
    ["nightly | id: aaaa-1111 | keep 7", { comment: "nightly | keep 7", logsEnabled: false, uuid: "aaaa-1111" }],
    ["grid: southern, paid: 20270101", { comment: "grid: southern, paid: 20270101", logsEnabled: false, uuid: undefined }],
    ["nightly | logsEnabled: true | logsEnabled: false", { comment: "nightly", logsEnabled: true, uuid: undefined }],
    ["not logsEnabled: true", { comment: "not logsEnabled: true", logsEnabled: false, uuid: undefined }],
    ["logsEnabled: true in prod | id: aaaa-1111", { comment: "logsEnabled: true in prod", logsEnabled: false, uuid: "aaaa-1111" }],
    ["id: aaaa-1111 | nightly", { comment: "nightly", logsEnabled: false, uuid: "aaaa-1111" }],
  ])("reads %j", (line, expected) => {
    expect(parseCommentMetadata(line)).toEqual(expected);
  });
});
