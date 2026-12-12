import { describe, expect, it } from "vitest";
import { createTranslator } from "next-intl";
import en from "@/app/_translations/en.json";
import es from "@/app/_translations/es.json";
import de from "@/app/_translations/de.json";
import {
  SCRIPT_SHEBANG,
  defaultScriptContent,
} from "@/app/_utils/script-template-utils";

const translator = (locale: string, messages: typeof en) => {
  const t = createTranslator({ locale, messages });
  return (key: string) => (t as (key: string) => string)(key);
};

describe("default content for a new script", () => {
  it("stays exactly what english users always got", () => {
    expect(defaultScriptContent(translator("en", en))).toBe(
      "#!/bin/bash\n# Your script here\necho 'Hello World'"
    );
  });

  it.each([
    ["es", es, "# Tu script aquí", "echo 'Hola mundo'"],
    ["de", de, "# Dein Skript hier", "echo 'Hallo Welt'"],
  ])("speaks %s and keeps the shebang literal", (locale, messages, comment, echo) => {
    expect(defaultScriptContent(translator(locale, messages)).split("\n")).toEqual([
      SCRIPT_SHEBANG,
      comment,
      echo,
    ]);
  });

  it("keeps a translated greeting with a quote in it as one shell word", () => {
    const t = (key: string) =>
      key === "scripts.defaultScriptGreeting" ? "Ciao, l'amico" : "Il tuo script qui";
    expect(defaultScriptContent(t).split("\n")[2]).toBe(`echo 'Ciao, l'\\''amico'`);
  });

  it.each(["\n", "\r\n", "\r"])(
    "keeps a custom multiline comment commented out with %j line breaks",
    (lineBreak) => {
      const t = (key: string) =>
        key === "scripts.defaultScriptComment"
          ? `Write your script here${lineBreak}exit 0`
          : "Hello World";
      expect(defaultScriptContent(t).split("\n")).toEqual([
        SCRIPT_SHEBANG,
        "# Write your script here",
        "# exit 0",
        "echo 'Hello World'",
      ]);
    }
  );
});
