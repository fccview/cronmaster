import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "fs/promises";
import os from "os";
import path from "path";

type SessionUtils = typeof import("@/app/_utils/session-utils");

const PROTOTYPE_KEYS = [
  "constructor",
  "__proto__",
  "toString",
  "valueOf",
  "hasOwnProperty",
  "isPrototypeOf",
  "__defineGetter__",
];

const future = () => new Date(Date.now() + 60 * 60 * 1000).toISOString();

let root: string;
let sessionsFile: string;
let utils: SessionUtils;

const writeStore = (store: unknown) =>
  writeFile(sessionsFile, JSON.stringify(store), "utf-8");

const readStore = async () => JSON.parse(await readFile(sessionsFile, "utf-8"));

beforeAll(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "cronmaster-sessions-"));
  sessionsFile = path.join(root, "data", "sessions", "sessions.json");
  await mkdir(path.dirname(sessionsFile), { recursive: true });
  vi.spyOn(process, "cwd").mockReturnValue(root);
  vi.resetModules();
  utils = await import("@/app/_utils/session-utils");
});

beforeEach(async () => {
  await writeStore({
    real: { authType: "password", createdAt: new Date().toISOString(), expiresAt: future() },
  });
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("session lookup", () => {
  it("accepts a real session", async () => {
    expect(await utils.validateSession("real")).toBe(true);
    expect((await utils.getSession("real"))?.authType).toBe("password");
  });

  it.each(PROTOTYPE_KEYS)("rejects the inherited key %j as a session id", async (key) => {
    expect(await utils.validateSession(key)).toBe(false);
    expect(await utils.getSession(key)).toBeNull();
  });

  it("rejects unknown session ids", async () => {
    expect(await utils.validateSession("nope")).toBe(false);
    expect(await utils.getSession("nope")).toBeNull();
  });

  it("treats a session with an unparseable expiry as expired and drops it", async () => {
    await writeStore({
      broken: { authType: "password", createdAt: new Date().toISOString(), expiresAt: "whenever" },
      missing: { authType: "password", createdAt: new Date().toISOString() },
    });

    expect(await utils.validateSession("broken")).toBe(false);
    expect(await utils.validateSession("missing")).toBe(false);
    expect(await readStore()).toEqual({});
  });

  it("cleans unparseable and past expiries but keeps live sessions", async () => {
    await writeStore({
      live: { authType: "oidc", createdAt: new Date().toISOString(), expiresAt: future() },
      old: { authType: "password", createdAt: "2020-01-01T00:00:00.000Z", expiresAt: "2020-01-02T00:00:00.000Z" },
      broken: { authType: "password", createdAt: new Date().toISOString(), expiresAt: "whenever" },
    });

    await utils.cleanExpiredSessions();

    expect(Object.keys(await readStore())).toEqual(["live"]);
  });

  it("does not accept a session id when the store file is not an object", async () => {
    await writeFile(sessionsFile, JSON.stringify([{ authType: "password", expiresAt: future() }]), "utf-8");
    expect(await utils.validateSession("0")).toBe(false);
    expect(await utils.validateSession("length")).toBe(false);
  });
});
