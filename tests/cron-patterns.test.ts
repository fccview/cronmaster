import { describe, expect, it } from "vitest";
import { cronPatterns, usesNonStandardCronSyntax } from "@/app/_utils/parser-utils";
import { isValidCronSchedule } from "@/app/_utils/security-utils";

describe("usesNonStandardCronSyntax", () => {
  it.each([
    "0 0 L * *",
    "0 0 LW * *",
    "0 0 15W * *",
    "0 0 * * 5L",
    "0 0 * * 1#2",
    "0 0 L * ?",
    "0 0 l * *",
  ])("flags %j", (expression) => {
    expect(usesNonStandardCronSyntax(expression)).toBe(true);
  });

  it.each([
    "* * * * *",
    "0 0 28-31 * *",
    "0 9 * * MON-FRI",
    "0 0 1 JUL WED",
    "30 4 1 jan sun",
    "0 0 * APR,MAY SAT",
    "@daily",
    "@reboot",
    "",
  ])("leaves %j alone", (expression) => {
    expect(usesNonStandardCronSyntax(expression)).toBe(false);
  });
});

describe("cronPatterns", () => {
  const patterns = cronPatterns.flatMap((category) => category.patterns);

  it.each(patterns.map((pattern) => [pattern.id, pattern.value]))(
    "%s only uses syntax host cron understands",
    (_id, value) => {
      expect(isValidCronSchedule(value)).toBe(true);
      expect(usesNonStandardCronSyntax(value)).toBe(false);
    }
  );
});
