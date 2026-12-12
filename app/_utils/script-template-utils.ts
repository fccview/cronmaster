import { shellQuote } from "@/app/_utils/shell-utils";

export const SCRIPT_SHEBANG = "#!/bin/bash";

const LINE_BREAK = /\r\n|\r|\n/;

type Translate = (key: string) => string;

const asShellComment = (text: string): string[] =>
  text.split(LINE_BREAK).map((line) => `# ${line}`);

export const defaultScriptContent = (t: Translate): string =>
  [
    SCRIPT_SHEBANG,
    ...asShellComment(t("scripts.defaultScriptComment")),
    `echo ${shellQuote(t("scripts.defaultScriptGreeting"))}`,
  ].join("\n");
