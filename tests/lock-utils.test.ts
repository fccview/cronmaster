import { describe, expect, it } from "vitest";
import { createLock } from "@/app/_utils/lock-utils";

const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

describe("createLock", () => {
  it("runs overlapping tasks one at a time, in order", async () => {
    const lock = createLock();
    const events: string[] = [];
    const task = (name: string) => async () => {
      events.push(`${name}:start`);
      await tick();
      events.push(`${name}:end`);
      return name;
    };

    expect(await Promise.all([lock(task("a")), lock(task("b"))])).toEqual(["a", "b"]);
    expect(events).toEqual(["a:start", "a:end", "b:start", "b:end"]);
  });

  it("lets the next task run after one throws", async () => {
    const lock = createLock();
    const failing = lock(async () => {
      throw new Error("nope");
    });

    await expect(failing).rejects.toThrow("nope");
    expect(await lock(async () => "still alive")).toBe("still alive");
  });
});
