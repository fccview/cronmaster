import { CronJob } from "@/app/_utils/cronjob-utils";
import { createHash } from "crypto";

const generateStableJobId = (
  schedule: string,
  command: string,
  user: string,
  comment?: string,
  lineIndex?: number
): string => {
  const commentBeforePipe = (comment || "").split("|")[0].trim();
  const content = `${schedule}|${command}|${user}|${commentBeforePipe}|${
    lineIndex || 0
  }`;
  const hash = createHash("md5").update(content).digest("hex");
  return hash.substring(0, 8);
};

const LEADING_CRON_FIELD = /^(\S+)\s+/;
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*\s*=/;
const MACRO_PREFIX = "@";
const MACRO_FIELD_COUNT = 1;
const SCHEDULE_FIELD_COUNT = 5;

const takeLeadingFields = (
  line: string,
  count: number
): { fields: string[]; rest: string } | null => {
  const fields: string[] = [];
  let rest = line.trimStart();

  for (let n = 0; n < count; n++) {
    const match = rest.match(LEADING_CRON_FIELD);
    if (!match) {
      return null;
    }
    fields.push(match[1]);
    rest = rest.slice(match[0].length);
  }

  return rest ? { fields, rest } : null;
};

const splitJobLine = (
  line: string
): { schedule: string; command: string } | null => {
  if (ENV_ASSIGNMENT.test(line)) {
    return null;
  }

  const fieldCount = line.trimStart().startsWith(MACRO_PREFIX)
    ? MACRO_FIELD_COUNT
    : SCHEDULE_FIELD_COUNT;
  const split = takeLeadingFields(line, fieldCount);

  return split
    ? { schedule: split.fields.join(" "), command: split.rest }
    : null;
};

const isJobLine = (trimmedLine: string): boolean =>
  splitJobLine(trimmedLine) !== null;

const pausedJobAt = (
  lines: string[],
  i: number
): { schedule: string; command: string } | null => {
  if (!lines[i].trim().startsWith("# PAUSED:") || i + 1 >= lines.length) {
    return null;
  }

  const nextLine = lines[i + 1].trim();
  return nextLine.startsWith("# ") && !nextLine.startsWith("# PAUSED:")
    ? splitJobLine(nextLine.substring(2))
    : null;
};

const isPausedJobAt = (lines: string[], i: number): boolean =>
  pausedJobAt(lines, i) !== null;

export const pauseJobInLines = (
  lines: string[],
  targetJobIndex: number,
  uuid: string
): string[] => {
  const newCronEntries: string[] = [];
  let currentJobIndex = 0;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmedLine = line.trim();

    if (!trimmedLine) {
      if (
        newCronEntries.length > 0 &&
        newCronEntries[newCronEntries.length - 1] !== ""
      ) {
        newCronEntries.push("");
      }
      i++;
      continue;
    }

    if (
      trimmedLine.startsWith("# User:") ||
      trimmedLine.startsWith("# System Crontab")
    ) {
      newCronEntries.push(line);
      i++;
      continue;
    }

    if (trimmedLine.startsWith("# PAUSED:")) {
      newCronEntries.push(line);
      if (isPausedJobAt(lines, i)) {
        newCronEntries.push(lines[i + 1]);
        i += 2;
        currentJobIndex++;
      } else {
        i++;
      }
      continue;
    }

    if (trimmedLine.startsWith("#")) {
      if (
        i + 1 < lines.length &&
        !lines[i + 1].trim().startsWith("#") &&
        isJobLine(lines[i + 1].trim())
      ) {
        if (currentJobIndex === targetJobIndex) {
          const commentText = trimmedLine.substring(1).trim();
          const { comment, logsEnabled } = parseCommentMetadata(commentText);
          const formattedComment = formatCommentWithMetadata(
            comment,
            logsEnabled,
            uuid
          );
          const nextLine = lines[i + 1].trim();
          const pausedEntry = `# PAUSED: ${formattedComment}\n# ${nextLine}`;
          newCronEntries.push(pausedEntry);
          i += 2;
          currentJobIndex++;
        } else {
          newCronEntries.push(line);
          newCronEntries.push(lines[i + 1]);
          i += 2;
          currentJobIndex++;
        }
      } else {
        newCronEntries.push(line);
        i++;
      }
      continue;
    }

    if (!isJobLine(trimmedLine)) {
      newCronEntries.push(line);
      i++;
      continue;
    }

    if (currentJobIndex === targetJobIndex) {
      const formattedComment = formatCommentWithMetadata("", false, uuid);
      const pausedEntry = `# PAUSED: ${formattedComment}\n# ${trimmedLine}`;
      newCronEntries.push(pausedEntry);
    } else {
      newCronEntries.push(line);
    }

    currentJobIndex++;
    i++;
  }

  return newCronEntries;
};

export const resumeJobInLines = (
  lines: string[],
  targetJobIndex: number,
  uuid: string
): string[] => {
  const newCronEntries: string[] = [];
  let currentJobIndex = 0;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmedLine = line.trim();

    if (!trimmedLine) {
      if (
        newCronEntries.length > 0 &&
        newCronEntries[newCronEntries.length - 1] !== ""
      ) {
        newCronEntries.push("");
      }
      i++;
      continue;
    }

    if (
      trimmedLine.startsWith("# User:") ||
      trimmedLine.startsWith("# System Crontab")
    ) {
      newCronEntries.push(line);
      i++;
      continue;
    }

    if (trimmedLine.startsWith("# PAUSED:")) {
      if (!isPausedJobAt(lines, i)) {
        newCronEntries.push(line);
        i++;
        continue;
      }

      if (currentJobIndex === targetJobIndex) {
        const commentText = trimmedLine.substring(9).trim();
        const { comment, logsEnabled } = parseCommentMetadata(commentText);
        const cronLine = lines[i + 1].trim().substring(2);
        const formattedComment = formatCommentWithMetadata(
          comment,
          logsEnabled,
          uuid
        );
        const resumedEntry = formattedComment
          ? `# ${formattedComment}\n${cronLine}`
          : cronLine;
        newCronEntries.push(resumedEntry);
      } else {
        newCronEntries.push(line);
        newCronEntries.push(lines[i + 1]);
      }
      i += 2;
      currentJobIndex++;
      continue;
    }

    if (trimmedLine.startsWith("#")) {
      newCronEntries.push(line);
      i++;
      continue;
    }

    newCronEntries.push(line);
    if (isJobLine(trimmedLine)) {
      currentJobIndex++;
    }
    i++;
  }

  return newCronEntries;
};

const RESERVED_COMMENT_START = /^(\|\s*)*(User:|System Crontab|PAUSED:)/;
const RESERVED_COMMENT_GUARD = "| ";
const LOGS_SEGMENT = /^logsEnabled:\s*(true|false)$/i;
const ID_SEGMENT = /^id:\s*([a-z0-9]{8}|[a-z0-9]{4}-[a-z0-9]{4})$/i;

export const parseCommentMetadata = (
  commentText: string
): { comment: string; logsEnabled: boolean; uuid?: string } => {
  const commentSegments: string[] = [];
  const logsFlags: string[] = [];
  const uuids: string[] = [];

  for (const segment of commentText.split("|")) {
    const logsMatch = segment.trim().match(LOGS_SEGMENT);
    const idMatch = segment.trim().match(ID_SEGMENT);

    if (logsMatch) {
      logsFlags.push(logsMatch[1].toLowerCase());
    } else if (idMatch) {
      uuids.push(idMatch[1].toLowerCase());
    } else {
      commentSegments.push(segment);
    }
  }

  const comment = commentSegments.join("|").trim();
  const isGuarded =
    uuids.length > 0 &&
    comment.startsWith(RESERVED_COMMENT_GUARD) &&
    RESERVED_COMMENT_START.test(comment);

  return {
    comment: isGuarded ? comment.slice(RESERVED_COMMENT_GUARD.length) : comment,
    logsEnabled: logsFlags[0] === "true",
    uuid: uuids.at(-1),
  };
};

export const formatCommentWithMetadata = (
  comment: string,
  logsEnabled: boolean,
  uuid: string
): string => {
  const trimmedComment = comment.trim();
  const metadataParts: string[] = [];

  if (logsEnabled) {
    metadataParts.push("logsEnabled: true");
  }

  metadataParts.push(`id: ${uuid}`);

  const metadata = metadataParts.join(" | ");

  if (trimmedComment) {
    const guard = RESERVED_COMMENT_START.test(trimmedComment)
      ? RESERVED_COMMENT_GUARD
      : "";
    return `${guard}${trimmedComment} | ${metadata}`;
  }

  return metadata;
};

export const parseJobsFromLines = (
  lines: string[],
  user: string
): CronJob[] => {
  const jobs: CronJob[] = [];
  let currentComment = "";
  let currentLogsEnabled = false;
  let currentUuid: string | undefined;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmedLine = line.trim();

    if (!trimmedLine) {
      i++;
      continue;
    }

    if (
      trimmedLine.startsWith("# User:") ||
      trimmedLine.startsWith("# System Crontab")
    ) {
      i++;
      continue;
    }

    if (trimmedLine.startsWith("# PAUSED:")) {
      const pausedJob = pausedJobAt(lines, i);

      if (pausedJob) {
        const commentText = trimmedLine.substring(9).trim();
        const { comment, logsEnabled, uuid } =
          parseCommentMetadata(commentText);
        const { schedule, command } = pausedJob;
        const jobId =
          uuid || generateStableJobId(schedule, command, user, comment, i);

        jobs.push({
          id: jobId,
          schedule,
          command,
          comment: comment || undefined,
          user,
          paused: true,
          logsEnabled,
        });

        i += 2;
        continue;
      }
      i++;
      continue;
    }

    if (trimmedLine.startsWith("#")) {
      if (
        i + 1 < lines.length &&
        !lines[i + 1].trim().startsWith("#") &&
        isJobLine(lines[i + 1].trim())
      ) {
        const commentText = trimmedLine.substring(1).trim();
        const { comment, logsEnabled, uuid } =
          parseCommentMetadata(commentText);
        currentComment = comment;
        currentLogsEnabled = logsEnabled;
        currentUuid = uuid;
        i++;
        continue;
      } else {
        i++;
        continue;
      }
    }

    const activeJob = splitJobLine(trimmedLine);

    if (activeJob) {
      const { schedule, command } = activeJob;
      const jobId =
        currentUuid ||
        generateStableJobId(schedule, command, user, currentComment, i);

      jobs.push({
        id: jobId,
        schedule,
        command,
        comment: currentComment || undefined,
        user,
        paused: false,
        logsEnabled: currentLogsEnabled,
      });

      currentComment = "";
      currentLogsEnabled = false;
      currentUuid = undefined;
    }
    i++;
  }

  return jobs;
};

export const deleteJobInLines = (
  lines: string[],
  targetJobIndex: number
): string[] => {
  const newCronEntries: string[] = [];
  let currentJobIndex = 0;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmedLine = line.trim();

    if (!trimmedLine) {
      if (
        newCronEntries.length > 0 &&
        newCronEntries[newCronEntries.length - 1] !== ""
      ) {
        newCronEntries.push("");
      }
      i++;
      continue;
    }

    if (
      trimmedLine.startsWith("# User:") ||
      trimmedLine.startsWith("# System Crontab")
    ) {
      newCronEntries.push(line);
      i++;
      continue;
    }

    if (trimmedLine.startsWith("# PAUSED:")) {
      if (!isPausedJobAt(lines, i)) {
        newCronEntries.push(line);
        i++;
        continue;
      }

      if (currentJobIndex !== targetJobIndex) {
        newCronEntries.push(line);
        newCronEntries.push(lines[i + 1]);
      }
      i += 2;
      currentJobIndex++;
      continue;
    }

    if (trimmedLine.startsWith("#")) {
      if (
        i + 1 < lines.length &&
        !lines[i + 1].trim().startsWith("#") &&
        isJobLine(lines[i + 1].trim())
      ) {
        if (currentJobIndex !== targetJobIndex) {
          newCronEntries.push(line);
          newCronEntries.push(lines[i + 1]);
        }
        i += 2;
        currentJobIndex++;
      } else {
        newCronEntries.push(line);
        i++;
      }
      continue;
    }

    if (!isJobLine(trimmedLine)) {
      newCronEntries.push(line);
      i++;
      continue;
    }

    if (currentJobIndex !== targetJobIndex) {
      newCronEntries.push(line);
    }

    currentJobIndex++;
    i++;
  }

  return newCronEntries;
};

export const updateJobInLines = (
  lines: string[],
  targetJobIndex: number,
  schedule: string,
  command: string,
  comment: string = "",
  logsEnabled: boolean = false,
  uuid: string
): string[] => {
  const newCronEntries: string[] = [];
  let currentJobIndex = 0;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmedLine = line.trim();

    if (!trimmedLine) {
      if (
        newCronEntries.length > 0 &&
        newCronEntries[newCronEntries.length - 1] !== ""
      ) {
        newCronEntries.push("");
      }
      i++;
      continue;
    }

    if (
      trimmedLine.startsWith("# User:") ||
      trimmedLine.startsWith("# System Crontab")
    ) {
      newCronEntries.push(line);
      i++;
      continue;
    }

    if (trimmedLine.startsWith("# PAUSED:")) {
      if (!isPausedJobAt(lines, i)) {
        newCronEntries.push(line);
        i++;
        continue;
      }

      if (currentJobIndex === targetJobIndex) {
        const formattedComment = formatCommentWithMetadata(
          comment,
          logsEnabled,
          uuid
        );
        const newEntry = formattedComment
          ? `# PAUSED: ${formattedComment}\n# ${schedule} ${command}`
          : `# PAUSED:\n# ${schedule} ${command}`;
        newCronEntries.push(newEntry);
      } else {
        newCronEntries.push(line);
        newCronEntries.push(lines[i + 1]);
      }
      i += 2;
      currentJobIndex++;
      continue;
    }

    if (trimmedLine.startsWith("#")) {
      if (
        i + 1 < lines.length &&
        !lines[i + 1].trim().startsWith("#") &&
        isJobLine(lines[i + 1].trim())
      ) {
        if (currentJobIndex === targetJobIndex) {
          const formattedComment = formatCommentWithMetadata(
            comment,
            logsEnabled,
            uuid
          );
          const newEntry = formattedComment
            ? `# ${formattedComment}\n${schedule} ${command}`
            : `${schedule} ${command}`;
          newCronEntries.push(newEntry);
          i += 2;
        } else {
          newCronEntries.push(line);
          newCronEntries.push(lines[i + 1]);
          i += 2;
        }
        currentJobIndex++;
      } else {
        newCronEntries.push(line);
        i++;
      }
      continue;
    }

    if (!isJobLine(trimmedLine)) {
      newCronEntries.push(line);
      i++;
      continue;
    }

    if (currentJobIndex === targetJobIndex) {
      const formattedComment = formatCommentWithMetadata(
        comment,
        logsEnabled,
        uuid
      );
      const newEntry = formattedComment
        ? `# ${formattedComment}\n${schedule} ${command}`
        : `${schedule} ${command}`;
      newCronEntries.push(newEntry);
    } else {
      newCronEntries.push(line);
    }

    currentJobIndex++;
    i++;
  }

  return newCronEntries;
};
