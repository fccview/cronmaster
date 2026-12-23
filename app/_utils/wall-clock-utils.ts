import { createLogger } from "./logger";

const log = createLogger("system:timezone");

const DAY_MS = 24 * 60 * 60 * 1000;

const formatters = new Map<string, Intl.DateTimeFormat>();

const getFormatter = (timeZone: string): Intl.DateTimeFormat => {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
};

export const getZoneOffsetMs = (instant: number, timeZone: string): number => {
  const parts = getFormatter(timeZone).formatToParts(instant);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);

  const wallClock = Date.UTC(
    read("year"),
    read("month") - 1,
    read("day"),
    read("hour"),
    read("minute"),
    read("second")
  );

  return wallClock - Math.floor(instant / 1000) * 1000;
};

export const getWallClockInstants = (
  wallClock: number,
  timeZone: string
): number[] => {
  const offsets = new Set([
    getZoneOffsetMs(wallClock - DAY_MS, timeZone),
    getZoneOffsetMs(wallClock + DAY_MS, timeZone),
  ]);

  return Array.from(offsets)
    .map((offset) => wallClock - offset)
    .filter(
      (instant) => instant + getZoneOffsetMs(instant, timeZone) === wallClock
    )
    .sort((a, b) => a - b);
};

export const wallClockToDate = (wallClock: number, timeZone: string): Date => {
  const [instant] = getWallClockInstants(wallClock, timeZone);
  return new Date(
    instant ?? wallClock - getZoneOffsetMs(wallClock - DAY_MS, timeZone)
  );
};

export const formatRunTime = (
  isoDate: string,
  timeZone: string,
  locale?: string
): string | null => {
  const options: Intl.DateTimeFormatOptions = {
    timeZone,
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  };

  for (const candidate of [locale, undefined]) {
    try {
      return new Date(isoDate).toLocaleString(candidate, options);
    } catch (error) {
      log.debug("Could not format a run time", error);
    }
  }

  return null;
};
