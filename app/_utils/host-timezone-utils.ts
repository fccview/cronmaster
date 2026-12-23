import { exec } from "child_process";
import { promisify } from "util";
import { isDocker } from "@/app/_server/actions/global";
import { READ_HOST_TIME_ZONE } from "@/app/_consts/commands";
import { NSENTER_HOST_CRONTAB } from "@/app/_consts/nsenter";
import { getZoneOffsetMs } from "./wall-clock-utils";
import { commandFailure, createLogger } from "./logger";

const log = createLogger("system:timezone");

const execAsync = promisify(exec);

const ZONEINFO_PATH = /\/zoneinfo\/(?:posix\/)?(.+)$/;

const formatOffset = (offsetMs: number): string => {
  const minutes = Math.abs(offsetMs) / 60000;
  const hhmm = Math.floor(minutes / 60) * 100 + (minutes % 60);
  return `${offsetMs < 0 ? "-" : "+"}${String(hhmm).padStart(4, "0")}`;
};

export const parseHostTimeZone = (
  output: string,
  now: Date = new Date()
): string | undefined => {
  const [localtime = "", timezoneFile = "", hostOffset = ""] = output
    .split("\n")
    .map((line) => line.trim());

  const timeZone = localtime.match(ZONEINFO_PATH)?.[1] || timezoneFile;
  if (!timeZone) return undefined;

  try {
    const offset = formatOffset(getZoneOffsetMs(now.getTime(), timeZone));
    return offset === hostOffset ? timeZone : undefined;
  } catch (error) {
    log.debug("The host names a time zone this app does not know", error);
    return undefined;
  }
};

const readHostTimeZone = async (): Promise<string | undefined> => {
  try {
    const command = (await isDocker())
      ? NSENTER_HOST_CRONTAB(READ_HOST_TIME_ZONE)
      : READ_HOST_TIME_ZONE;
    const { stdout } = await execAsync(command);
    const timeZone = parseHostTimeZone(stdout);

    if (!timeZone) {
      log.warn("Could not tell the host time zone, next executions are hidden");
    }

    return timeZone;
  } catch (error) {
    hostTimeZone = undefined;
    log.warnOnce(
      "host-timezone-read",
      "Could not read the host time zone, next executions are hidden",
      commandFailure(error)
    );
    return undefined;
  }
};

let hostTimeZone: Promise<string | undefined> | undefined;

export const getHostTimeZone = (): Promise<string | undefined> =>
  (hostTimeZone ??= readHostTimeZone());

export const resetHostTimeZone = (): void => {
  hostTimeZone = undefined;
};
