import { beforeEach, describe, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({
  crontab: "",
  writes: [] as Array<{ user: string; content: string }>,
  writeOk: true,
}));

vi.mock("@/app/_server/actions/global", () => ({
  isDocker: vi.fn().mockResolvedValue(true),
  getHostDataPath: vi.fn().mockResolvedValue("/srv/cronmaster/data"),
  getHostScriptsPath: vi.fn(),
}));

vi.mock("@/app/_utils/crontab-utils", () => ({
  readAllHostCrontabs: vi.fn(async () => [{ user: "root", content: host.crontab }]),
  writeHostCrontabForUser: vi.fn(async (user: string, content: string) => {
    host.writes.push({ user, content });
    return host.writeOk;
  }),
  getAllTargetUsers: vi.fn().mockResolvedValue(["root"]),
  readHostCrontab: vi.fn(async () => host.crontab),
  writeHostCrontab: vi.fn(async (content: string) => {
    host.writes.push({ user: "(target)", content });
    return host.writeOk;
  }),
}));

import {
  addCronJob,
  getCronJobs,
  modifyJobInCrontab,
  updateCronJob,
} from "@/app/_utils/cronjob-utils";
import {
  deleteJobInLines,
  parseJobsFromLines,
  pauseJobInLines,
  resumeJobInLines,
  updateJobInLines,
} from "@/app/_utils/line-manipulation-utils";

const crontab = [
  "# nightly | id: aaaa-1111",
  "0 3 * * * echo backup",
  "",
  "# hourly | id: bbbb-2222",
  "0 * * * * echo ping",
].join("\n");

const jobRef = (id: string, schedule: string, command: string) => ({
  id,
  schedule,
  command,
  user: "root",
});

const signature = (source: string[]) =>
  parseJobsFromLines(source.join("\n").split("\n"), "root").map(
    (job) => `${job.schedule} ${job.command} ${job.paused ? "paused" : "active"}`
  );

beforeEach(() => {
  host.crontab = crontab;
  host.writes = [];
  host.writeOk = true;
});

describe("modifyJobInCrontab", () => {
  it("rewrites only the targeted job", async () => {
    const result = await modifyJobInCrontab(
      jobRef("bbbb-2222", "0 * * * *", "echo ping"),
      (lines, index) => deleteJobInLines(lines, index)
    );

    expect(result).toBe("updated");
    expect(host.writes).toHaveLength(1);
    expect(host.writes[0].content).toContain("echo backup");
    expect(host.writes[0].content).not.toContain("echo ping");
  });

  it("pauses through the same path", async () => {
    await modifyJobInCrontab(
      jobRef("aaaa-1111", "0 3 * * *", "echo backup"),
      (lines, index) => pauseJobInLines(lines, index, "aaaa-1111")
    );

    host.crontab = host.writes[0].content;
    const jobs = await getCronJobs(false);
    expect(jobs.find((job) => job.id === "aaaa-1111")?.paused).toBe(true);
    expect(jobs.find((job) => job.id === "bbbb-2222")?.paused).toBeFalsy();
  });

  it("reports a missing job without touching the crontab", async () => {
    const result = await modifyJobInCrontab(
      jobRef("cccc-3333", "1 1 * * *", "echo nope"),
      (lines) => lines
    );

    expect(result).toBe("not-found");
    expect(host.writes).toHaveLength(0);
  });

  it("reports a failed write", async () => {
    host.writeOk = false;
    const result = await modifyJobInCrontab(
      jobRef("aaaa-1111", "0 3 * * *", "echo backup"),
      (lines) => lines
    );

    expect(result).toBe("write-failed");
  });
});

describe("crontab with variable lines", () => {
  const withVariables = [
    'MAILTO=""',
    "SHELL=/bin/bash",
    "# daily backup",
    "0 3 * * * /usr/local/bin/backup.sh",
    "*/5 * * * * echo hi",
  ].join("\n");

  const echoJob = async () => {
    const job = (await getCronJobs(false)).find((j) => j.command === "echo hi");
    return jobRef(job!.id, "*/5 * * * *", "echo hi");
  };

  beforeEach(() => {
    host.crontab = withVariables;
  });

  it("deletes the targeted job and keeps the variables", async () => {
    await modifyJobInCrontab(await echoJob(), (lines, index) => deleteJobInLines(lines, index));

    expect(host.writes[0].content.split("\n")).toEqual([
      'MAILTO=""',
      "SHELL=/bin/bash",
      "# daily backup",
      "0 3 * * * /usr/local/bin/backup.sh",
    ]);
  });

  it("updates the targeted job and keeps the variables", async () => {
    const job = await echoJob();
    await modifyJobInCrontab(job, (lines, index) =>
      updateJobInLines(lines, index, "*/10 * * * *", "echo hi", "", false, job.id)
    );

    const lines = host.writes[0].content.split("\n");
    expect(lines.slice(0, 4)).toEqual([
      'MAILTO=""',
      "SHELL=/bin/bash",
      "# daily backup",
      "0 3 * * * /usr/local/bin/backup.sh",
    ]);
    expect(lines.filter((line) => line.endsWith("echo hi"))).toEqual(["*/10 * * * * echo hi"]);
  });

  it("pauses the targeted job and keeps the variables", async () => {
    const job = await echoJob();
    await modifyJobInCrontab(job, (lines, index) => pauseJobInLines(lines, index, job.id));

    host.crontab = host.writes[0].content;
    expect(host.crontab).toContain("SHELL=/bin/bash");
    const jobs = await getCronJobs(false);
    expect(jobs.find((j) => j.command === "echo hi")?.paused).toBe(true);
    expect(jobs.find((j) => j.command === "/usr/local/bin/backup.sh")?.paused).toBeFalsy();
  });
});

describe("every job in a crontab full of variables", () => {
  const variables = [
    "SHELL=/bin/bash",
    "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    'MAILTO=""',
    "CRON_TZ=Europe/London",
    'RESTIC_ARGS="--verbose --one-file-system --exclude-caches --exclude /tmp --limit-upload 500"',
    "MAILTO=ops@example.com",
    "BORG_REPO = /mnt/backup/borg",
  ];

  const lines = [
    "# DO NOT EDIT THIS FILE - edit the master and reinstall.",
    "# (/tmp/crontab.Xq3abc installed on Mon Jan  1 00:00:00 2024)",
    "# (Cron version -- $Id: crontab.c,v 2.13 1994/01/17 03:20:37 vixie Exp $)",
    variables[0],
    variables[1],
    variables[2],
    variables[3],
    "",
    "# nightly backup | logsEnabled: true | id: a1b2-c3d4",
    "0 3 * * * restic backup $RESTIC_ARGS /home",
    variables[4],
    "# keep the box tidy",
    variables[5],
    "*/15 * * * * /usr/local/bin/cleanup.sh",
    "@reboot\t/usr/bin/docker start pihole",
    "# PAUSED: certbot | id: g5f6-d7s8",
    "# 30 2 * * 0 /usr/bin/certbot renew --quiet",
    variables[6],
    "@daily borg prune --keep-daily 7",
  ];

  const jobs = signature(lines);

  it("never lists a variable as a job", () => {
    expect(jobs).toEqual([
      "0 3 * * * restic backup $RESTIC_ARGS /home active",
      "*/15 * * * * /usr/local/bin/cleanup.sh active",
      "@reboot /usr/bin/docker start pihole active",
      "30 2 * * 0 /usr/bin/certbot renew --quiet paused",
      "@daily borg prune --keep-daily 7 active",
    ]);
  });

  it("writes every line it did not target back byte for byte", () => {
    expect(deleteJobInLines(lines, jobs.length - 1)).toEqual(lines.slice(0, -1));
  });

  jobs.forEach((job, index) => {
    const others = jobs.filter((_, other) => other !== index);
    const keepsVariables = (result: string[]) =>
      expect(result.filter((line) => variables.includes(line))).toEqual(variables);

    it(`deletes only "${job}"`, () => {
      const result = deleteJobInLines(lines, index);
      keepsVariables(result);
      expect(signature(result)).toEqual(others);
    });

    it(`updates only "${job}"`, () => {
      const result = updateJobInLines(lines, index, "5 4 * * *", "echo updated", "", false, "zzzz-9999");
      keepsVariables(result);
      expect(signature(result).filter((line) => !line.includes("echo updated"))).toEqual(others);
    });

    it(`${job.endsWith("paused") ? "resumes" : "pauses"} only "${job}"`, () => {
      const result = job.endsWith("paused")
        ? resumeJobInLines(lines, index, "g5f6-d7s8")
        : pauseJobInLines(lines, index, "zzzz-9999");
      const flipped = job.endsWith("paused")
        ? job.replace(/paused$/, "active")
        : job.replace(/active$/, "paused");
      keepsVariables(result);
      expect(signature(result)).toEqual(jobs.map((other, i) => (i === index ? flipped : other)));
    });
  });
});

describe("every job in a crontab with hand-mangled paused blocks", () => {
  const brokenPausedLines = [
    "# PAUSED: backup | id: aaaa-bbbb",
    "# PAUSED: not a job",
    "# just a note",
    "# PAUSED: orphan right above a job",
    "# PAUSED: dangling at the end",
  ];

  const lines = [
    brokenPausedLines[0],
    "#0 3 * * * /usr/local/bin/backup.sh",
    "0 * * * * echo a",
    brokenPausedLines[1],
    brokenPausedLines[2],
    "# PAUSED: certbot | id: g5f6-d7s8",
    "# 30 2 * * 0 /usr/bin/certbot renew --quiet",
    brokenPausedLines[3],
    "1 * * * * echo b",
    brokenPausedLines[4],
  ];

  const jobs = signature(lines);

  it("only lists paused blocks that hold a real cron line", () => {
    expect(jobs).toEqual([
      "0 * * * * echo a active",
      "30 2 * * 0 /usr/bin/certbot renew --quiet paused",
      "1 * * * * echo b active",
    ]);
  });

  it("writes every line it did not target back byte for byte", () => {
    expect(deleteJobInLines(lines, 2)).toEqual(lines.filter((line) => line !== "1 * * * * echo b"));
  });

  jobs.forEach((job, index) => {
    const others = jobs.filter((_, other) => other !== index);
    const keepsBrokenPausedLines = (result: string[]) =>
      expect(result.filter((line) => brokenPausedLines.includes(line))).toEqual(brokenPausedLines);

    it(`deletes only "${job}"`, () => {
      const result = deleteJobInLines(lines, index);
      keepsBrokenPausedLines(result);
      expect(signature(result)).toEqual(others);
    });

    it(`updates only "${job}"`, () => {
      const result = updateJobInLines(lines, index, "5 4 * * *", "echo updated", "", false, "zzzz-9999");
      keepsBrokenPausedLines(result);
      expect(signature(result).filter((line) => !line.includes("echo updated"))).toEqual(others);
    });

    it(`${job.endsWith("paused") ? "resumes" : "pauses"} only "${job}"`, () => {
      const result = job.endsWith("paused")
        ? resumeJobInLines(lines, index, "g5f6-d7s8")
        : pauseJobInLines(lines, index, "zzzz-9999");
      const flipped = job.endsWith("paused")
        ? job.replace(/paused$/, "active")
        : job.replace(/active$/, "paused");
      keepsBrokenPausedLines(result);
      expect(signature(result)).toEqual(jobs.map((other, i) => (i === index ? flipped : other)));
    });
  });
});

describe("addCronJob", () => {
  it("appends to the named user's crontab", async () => {
    await expect(addCronJob("*/5 * * * *", "echo hi", "new", "root")).resolves.toBe(true);

    expect(host.writes[0].user).toBe("root");
    const lines = host.writes[0].content.split("\n");
    expect(lines.slice(0, 5)).toEqual(crontab.split("\n"));
    expect(lines[lines.length - 1]).toBe("*/5 * * * * echo hi");
    expect(lines[lines.length - 2]).toMatch(/^# new \| id: [a-z0-9]{4}-[a-z0-9]{4}$/);
  });

  it("writes a paused job in the paused form", async () => {
    await expect(addCronJob("*/5 * * * *", "echo hi", "new", "root", false, true)).resolves.toBe(true);

    host.crontab = host.writes[0].content;
    const added = (await getCronJobs(false)).find((job) => job.comment === "new");
    expect(added).toMatchObject({ schedule: "*/5 * * * *", command: "echo hi", paused: true });
  });

  it("writes the paused form byte for byte like the pause action, so resume works on it", async () => {
    host.crontab = "";
    await addCronJob("*/5 * * * *", "echo hi", "new", "root", false, true);
    const paused = host.writes[0].content;
    const id = paused.match(/id: ([a-z0-9-]+)/)?.[1] ?? "";
    const active = `# new | id: ${id}\n*/5 * * * * echo hi`;

    expect(pauseJobInLines(active.split("\n"), 0, id).join("\n")).toBe(paused);
    expect(resumeJobInLines(paused.split("\n"), 0, id).join("\n")).toBe(active);
  });

  it("keeps logging metadata and the wrapper on a paused job", async () => {
    host.crontab = "";
    await addCronJob("0 3 * * *", "echo backup", "nightly", "root", true, true);

    const [commentLine, cronLine] = host.writes[0].content.split("\n");
    expect(commentLine).toMatch(/^# PAUSED: nightly \| logsEnabled: true \| id: [a-z0-9-]+$/);
    expect(cronLine).toMatch(/^# 0 3 \* \* \* .*cron-log-wrapper\.sh.*echo backup/);

    host.crontab = host.writes[0].content;
    const [job] = await getCronJobs(false);
    expect(job).toMatchObject({ schedule: "0 3 * * *", paused: true, logsEnabled: true });
  });

  it("reads back a paused job whose schedule came in with stray whitespace", async () => {
    host.crontab = "";
    await addCronJob("  @daily ", "echo hi", "", "root", false, true);

    host.crontab = host.writes[0].content;
    expect(await getCronJobs(false)).toMatchObject([
      { schedule: "@daily", command: "echo hi", paused: true },
    ]);
  });

  it("falls back to the host target crontab when no user is given", async () => {
    host.crontab = "";
    await expect(addCronJob("*/5 * * * *", "echo hi", "")).resolves.toBe(true);

    expect(host.writes[0].user).toBe("(target)");
    expect(host.writes[0].content).toMatch(/^# id: [a-z0-9-]+\n\*\/5 \* \* \* \* echo hi$/);
  });
});

describe("updateCronJob logging toggle", () => {
  const job = jobRef("aaaa-1111", "0 3 * * *", "echo backup");

  it("wraps when logging gets enabled and unwraps when it is disabled", async () => {
    await updateCronJob(job, job.schedule, job.command, "nightly", true);
    const wrapped = host.writes[0].content.split("\n")[1];
    expect(wrapped).toContain("/srv/cronmaster/data/cron-log-wrapper.sh");
    expect(wrapped).toContain("echo backup");

    host.crontab = host.writes[0].content;
    const [enabled] = await getCronJobs(false);
    await updateCronJob(
      { ...job, command: enabled.command },
      job.schedule,
      enabled.command,
      "nightly",
      false
    );
    expect(host.writes[1].content.split("\n")[1]).toBe("0 3 * * * echo backup");
  });
});
