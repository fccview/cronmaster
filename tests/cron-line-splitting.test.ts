import { describe, expect, it } from "vitest";
import {
  parseJobsFromLines,
  updateJobInLines,
} from "@/app/_utils/line-manipulation-utils";

const legacySplit = (line: string) => {
  const parts = line.split(/(?:\s|\t)+/);
  if (parts[0].startsWith("@")) {
    return { schedule: parts[0], command: line.slice(line.indexOf(parts[1])) };
  }
  return {
    schedule: parts.slice(0, 5).join(" "),
    command: line.slice(line.indexOf(parts[5])),
  };
};

const parseOne = (line: string) => {
  const [job] = parseJobsFromLines(["# id: abcd-1234", line], "root");
  return { schedule: job.schedule, command: job.command };
};

const realisticLines = [
  "0 3 * * * /usr/local/bin/backup.sh --full",
  "*/5 * * * *\t/usr/bin/php /var/www/artisan schedule:run >> /dev/null 2>&1",
  "0  0  *  *  *  echo   two   spaces",
  "30 2 * * 1-5\tcd /srv/app && ./deploy.sh\t--quiet",
  "@reboot sleep 30 && /home/pi/start.sh",
  "@daily\t\t/usr/bin/certbot renew -q",
  "15 */2 * * * curl -fsS https://hc-ping.com/5d2f > /dev/null",
  "0 4 * * 0 find /tmp -type f -mtime +7 -delete",
  '0 0 1 * * echo "monthly 100%" | mail -s report root',
  `* * * * * /app/data/cron-log-wrapper.sh "abcd-1234" sh -c 'echo hi'`,
  "5 4 * * sun  /usr/bin/apt-get update   -qq",
  "0 0 * * * 0days.sh",
  "0 9-17 * * mon-fri \t /opt/report.sh \"Q1  totals\"",
  "@weekly /usr/sbin/logrotate /etc/logrotate.conf",
];

describe("splitting a job line into schedule and command", () => {
  it.each(realisticLines)("keeps %j exactly as the old slicing did", (line) => {
    expect(parseOne(line)).toEqual(legacySplit(line));
  });

  it("keeps tabs and repeated spaces inside the command byte for byte", () => {
    expect(parseOne("0 9-17 * * mon-fri \t /opt/report.sh \"Q1  totals\"").command).toBe(
      '/opt/report.sh "Q1  totals"'
    );
    expect(parseOne("30 2 * * 1-5\tcd /srv/app && ./deploy.sh\t--quiet").command).toBe(
      "cd /srv/app && ./deploy.sh\t--quiet"
    );
  });

  it.each([
    ["5 * * * * 5", "5 * * * *", "5"],
    ["0 12 * * * 1 > /tmp/one", "0 12 * * *", "1 > /tmp/one"],
    ["* * * * * * 2>/dev/null", "* * * * *", "* 2>/dev/null"],
    ["*/5 * * * * */5-check.sh", "*/5 * * * *", "*/5-check.sh"],
    ["@daily daily", "@daily", "daily"],
    ["@hourly\thourly --verbose", "@hourly", "hourly --verbose"],
  ])("does not start the command inside the schedule of %j", (line, schedule, command) => {
    expect(parseOne(line)).toEqual({ schedule, command });
  });

  it("parses paused jobs whose command repeats a schedule field", () => {
    const [job] = parseJobsFromLines(["# PAUSED: id: abcd-1234", "# 5 * * * * 5"], "root");
    expect(job).toMatchObject({ schedule: "5 * * * *", command: "5", paused: true });
  });

  it("still ignores lines that are not jobs", () => {
    expect(parseJobsFromLines(["SHELL=/bin/bash", "* * * * *", "@daily"], "root")).toEqual([]);
  });

  it("writes a job back unchanged when it is saved with its own schedule and command", () => {
    const lines = ["# id: abcd-1234", "5 * * * * 5"];
    const [job] = parseJobsFromLines(lines, "root");
    expect(
      updateJobInLines(lines, 0, job.schedule, job.command, "", false, job.id).join("\n")
    ).toBe(lines.join("\n"));
  });

  it("leaves every other line byte for byte when a different job is edited", () => {
    const lines = [
      "MAILTO=\"\"",
      "# one | id: aaaa-1111",
      "5 * * * * 5",
      "# two | id: bbbb-2222",
      "0  0  *  *  *  echo   two   spaces",
      "# three | id: cccc-3333",
      "30 2 * * 1-5\tcd /srv/app && ./deploy.sh\t--quiet",
    ];
    const result = updateJobInLines(lines, 1, "0 1 * * *", "echo changed", "two", false, "bbbb-2222")
      .join("\n")
      .split("\n");
    expect(result).toEqual([
      ...lines.slice(0, 3),
      "# two | id: bbbb-2222",
      "0 1 * * * echo changed",
      ...lines.slice(5),
    ]);
    expect(parseJobsFromLines(result, "root").map((job) => job.command)).toEqual([
      "5",
      "echo changed",
      "cd /srv/app && ./deploy.sh\t--quiet",
    ]);
  });
});
