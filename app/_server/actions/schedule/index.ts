"use server";

import { requireActionAuth } from "@/app/_utils/server-action-auth";
import { getHostTimeZone } from "@/app/_utils/host-timezone-utils";
import { getNextRuns } from "@/app/_utils/next-runs-utils";
import { readAllCrontabs } from "@/app/_utils/cronjob-utils";

const CRON_TZ_LINE = /^\s*(["']?)CRON_TZ\1\s*=/m;

export interface NextExecutions {
  timeZone: string;
  runs: string[];
}

export const getNextExecutions = async (
  expression: string
): Promise<NextExecutions | null> => {
  await requireActionAuth();
  if (typeof expression !== "string") return null;

  const timeZone = await getHostTimeZone();
  if (!timeZone) return null;

  const runs = getNextRuns(expression, timeZone);
  if (runs.length === 0) return null;

  const crontabs = await readAllCrontabs();
  const overridesZone = crontabs.some(({ content }) =>
    CRON_TZ_LINE.test(content)
  );
  return overridesZone ? null : { timeZone, runs };
};
