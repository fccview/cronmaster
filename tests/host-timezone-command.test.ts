import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "fs";
import os from "os";
import path from "path";
import { READ_HOST_TIME_ZONE } from "@/app/_consts/commands";

let root: string;

const put = (file: string, content: string) =>
  writeFileSync(path.join(root, file), content);

const run = () => {
  const command = READ_HOST_TIME_ZONE.split("/etc/")
    .join(`${root}/etc/`)
    .split("/usr/share/zoneinfo")
    .join(`${root}/zones`);

  return execFileSync("sh", ["-c", command]).toString();
};

const readZoneFile = () => run().split("\n")[1];

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "cronmaster-etc-"));
  mkdirSync(path.join(root, "etc"));
  mkdirSync(path.join(root, "zones", "Europe"), { recursive: true });
  put("zones/Europe/London", "london rules");
  put("etc/timezone", "Europe/London\n");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("READ_HOST_TIME_ZONE", () => {
  it("trusts /etc/timezone when it matches a copied localtime", () => {
    put("etc/localtime", "london rules");

    expect(readZoneFile()).toBe("Europe/London");
  });

  it("ignores a stale /etc/timezone", () => {
    put("etc/localtime", "utc rules");

    expect(readZoneFile()).toBe("");
  });

  it("prints nothing without a localtime", () => {
    symlinkSync(path.join(root, "gone"), path.join(root, "etc", "localtime"));

    expect(run()).toBe("");
  });
});
