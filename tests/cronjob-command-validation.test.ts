import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import en from "@/app/_translations/en.json";

const mocks = vi.hoisted(() => ({
  getCronJobs: vi.fn(),
  addCronJob: vi.fn(),
  updateCronJob: vi.fn(),
  restoreJobFromBackup: vi.fn(),
  getAllBackupFiles: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

vi.mock("@/app/_server/actions/global", () => ({
  isDocker: vi.fn().mockResolvedValue(false),
  getHostDataPath: vi.fn(),
  getHostScriptsPath: vi.fn(),
}));

vi.mock("@/app/_utils/cronjob-utils", () => ({
  getCronJobs: mocks.getCronJobs,
  addCronJob: mocks.addCronJob,
  updateCronJob: mocks.updateCronJob,
  readUserCrontab: vi.fn(),
  writeUserCrontab: vi.fn(),
  findJobIndex: vi.fn(),
}));

vi.mock("@/app/_utils/backup-utils", () => ({
  restoreJobFromBackup: mocks.restoreJobFromBackup,
  getAllBackupFiles: mocks.getAllBackupFiles,
}));

vi.mock("@/app/_utils/api-auth-utils", () => ({ requireAuth: vi.fn(async () => null) }));

import {
  createCronJob,
  editCronJob,
  restoreAllCronJobs,
  restoreCronJob,
  toggleCronJobLogging,
} from "@/app/_server/actions/cronjobs";
import { PATCH } from "@/app/api/cronjobs/[id]/route";

const SMUGGLED = "echo a\n* * * * * rm -rf ~";

const job = {
  id: "abcd-1234",
  schedule: "* * * * *",
  command: "echo hello",
  comment: "say hi",
  user: "root",
  logsEnabled: false,
  paused: false,
};

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  Object.entries(fields).forEach(([key, value]) => data.append(key, value));
  return data;
};

const rejected = {
  success: false,
  messageKey: "cronjobs.invalidCommand",
};

beforeEach(() => {
  mocks.getCronJobs.mockReset().mockResolvedValue([job]);
  mocks.addCronJob.mockReset().mockResolvedValue(true);
  mocks.updateCronJob.mockReset().mockResolvedValue(true);
  mocks.restoreJobFromBackup.mockReset();
  mocks.getAllBackupFiles.mockReset();
});

describe("commands that would split the crontab line", () => {
  it("has a translation for the rejection", () => {
    expect(en.cronjobs.invalidCommand).toBeTruthy();
  });

  it.each([SMUGGLED, "echo a\r\n@reboot id", "echo a\rb"])(
    "createCronJob refuses %j",
    async (command) => {
      const result = await createCronJob(
        form({ schedule: "* * * * *", command, user: "root", logsEnabled: "false" })
      );
      expect(result).toMatchObject(rejected);
      expect(mocks.addCronJob).not.toHaveBeenCalled();
    }
  );

  it("editCronJob refuses it", async () => {
    const result = await editCronJob(
      form({ id: job.id, schedule: "* * * * *", command: SMUGGLED, logsEnabled: "false" })
    );
    expect(result).toMatchObject(rejected);
    expect(mocks.updateCronJob).not.toHaveBeenCalled();
  });

  it("toggleCronJobLogging refuses a job ref carrying it", async () => {
    expect(await toggleCronJobLogging({ ...job, command: SMUGGLED })).toMatchObject(rejected);
    expect(mocks.updateCronJob).not.toHaveBeenCalled();
  });

  it("restoreCronJob refuses a hand-edited paused backup", async () => {
    mocks.restoreJobFromBackup.mockResolvedValue({
      success: true,
      job: { ...job, paused: true, command: SMUGGLED },
    });

    expect(await restoreCronJob(`${job.id}.job`)).toMatchObject(rejected);
    expect(mocks.addCronJob).not.toHaveBeenCalled();
  });

  it("restoreAllCronJobs skips it and restores the rest", async () => {
    mocks.getAllBackupFiles.mockResolvedValue([
      { filename: "bad.job", job: { ...job, command: SMUGGLED, paused: true }, backedUpAt: "" },
      { filename: "good.job", job, backedUpAt: "" },
    ]);

    const result = await restoreAllCronJobs();

    expect(result).toMatchObject({ success: true, message: "Restored 1 job(s), 1 failed" });
    expect(mocks.addCronJob).toHaveBeenCalledTimes(1);
    expect(mocks.addCronJob.mock.calls[0][1]).toBe(job.command);
  });

  it("still accepts ordinary single line commands", async () => {
    const result = await createCronJob(
      form({
        schedule: "* * * * *",
        command: "cd /srv && ./run.sh\t--quiet >> /tmp/out 2>&1",
        user: "root",
        logsEnabled: "false",
      })
    );
    expect(result.success).toBe(true);
    expect(mocks.addCronJob.mock.calls[0][1]).toBe("cd /srv && ./run.sh\t--quiet >> /tmp/out 2>&1");
  });
});

describe("PATCH /api/cronjobs/[id] with a multi-line command", () => {
  it("answers 400 with the usual result shape and leaves the crontab alone", async () => {
    const res = await PATCH(
      new NextRequest(`http://localhost/api/cronjobs/${job.id}`, {
        method: "PATCH",
        body: JSON.stringify({ command: SMUGGLED }),
      }),
      { params: Promise.resolve({ id: job.id }) }
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      success: false,
      message: expect.any(String),
      messageKey: "cronjobs.invalidCommand",
    });
    expect(mocks.updateCronJob).not.toHaveBeenCalled();
  });
});
