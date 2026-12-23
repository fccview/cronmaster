import { CronExpressionParser } from "cron-parser";
import { getWallClockInstants, getZoneOffsetMs } from "./wall-clock-utils";
import { createLogger } from "./logger";

const log = createLogger("system:schedule");

export const MAX_EXPRESSION_LENGTH = 256;

const NEXT_RUNS_COUNT = 3;
const REWIND_MS = 3 * 60 * 60 * 1000;
const MAX_STEPS = 500;

const SHORTCUTS = new Map([
  ["@yearly", "0 0 1 1 *"],
  ["@annually", "0 0 1 1 *"],
  ["@monthly", "0 0 1 * *"],
  ["@weekly", "0 0 * * 0"],
  ["@daily", "0 0 * * *"],
  ["@midnight", "0 0 * * *"],
  ["@hourly", "0 * * * *"],
]);

const PLAIN_FIELD = /^[0-9*,/-]+$/;
const STEP_AFTER_ONE_VALUE = /(^|,)\d+\//;
const MONTH_NAMES = /JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC/gi;
const DAY_NAMES = /SUN|MON|TUE|WED|THU|FRI|SAT/gi;
const NAMES_BY_FIELD = [null, null, null, MONTH_NAMES, DAY_NAMES];

const toScheduleFields = (expression: string): string[] | null => {
  if (expression.length > MAX_EXPRESSION_LENGTH) return null;

  const trimmed = expression.trim();
  const fields = (SHORTCUTS.get(trimmed) ?? trimmed).split(/\s+/);
  if (fields.length !== NAMES_BY_FIELD.length) return null;

  const isPlain = fields.every((field, index) => {
    const names = NAMES_BY_FIELD[index];
    const numeric = names ? field.replace(names, "1") : field;
    return PLAIN_FIELD.test(numeric) && !STEP_AFTER_ONE_VALUE.test(numeric);
  });
  if (!isPlain) return null;

  const [, , dayOfMonth, , dayOfWeek] = fields;
  const cronDaemonsDisagree =
    dayOfMonth !== "*" &&
    dayOfWeek !== "*" &&
    (dayOfMonth.startsWith("*") || dayOfWeek.startsWith("*"));

  return cronDaemonsDisagree ? null : fields;
};

export const getNextRuns = (
  expression: string,
  timeZone: string,
  now: Date = new Date()
): string[] => {
  const fields = toScheduleFields(expression);
  if (!fields) return [];

  const [minute, hour] = fields;
  const runsTwiceWhenClocksGoBack =
    minute.startsWith("*") || hour.startsWith("*");

  try {
    const wallNow = now.getTime() + getZoneOffsetMs(now.getTime(), timeZone);
    const wallClockSchedule = CronExpressionParser.parse(fields.join(" "), {
      tz: "UTC",
      currentDate: new Date(wallNow - REWIND_MS),
    });
    const runs: number[] = [];

    for (let step = 0; step < MAX_STEPS; step++) {
      const wallClock = wallClockSchedule.next().getTime();
      const instants = getWallClockInstants(wallClock, timeZone);
      const isSkippedByClocks = instants.length === 0 && wallClock > wallNow;
      if (isSkippedByClocks && !runsTwiceWhenClocksGoBack) {
        if (runs.length >= NEXT_RUNS_COUNT) break;
        return [];
      }
      if (runs.length >= NEXT_RUNS_COUNT && instants[0] > runs[NEXT_RUNS_COUNT - 1]) {
        break;
      }

      const matching = runsTwiceWhenClocksGoBack
        ? instants
        : instants.slice(0, 1);
      runs.push(...matching.filter((instant) => instant > now.getTime()));
      runs.sort((a, b) => a - b);
    }

    return runs
      .slice(0, NEXT_RUNS_COUNT)
      .map((instant) => new Date(instant).toISOString());
  } catch (error) {
    log.debug("No next runs for this expression", error);
    return [];
  }
};
