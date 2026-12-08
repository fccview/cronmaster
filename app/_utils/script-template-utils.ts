import { shellQuote } from "@/app/_utils/shell-utils";

export const SCRIPT_SHEBANG = "#!/bin/bash";

type Translate = (key: string) => string;

export const defaultScriptContent = (t: Translate): string =>
  [
    SCRIPT_SHEBANG,
    `# ${t("scripts.defaultScriptComment")}`,
    `echo ${shellQuote(t("scripts.defaultScriptGreeting"))}`,
  ].join("\n");
