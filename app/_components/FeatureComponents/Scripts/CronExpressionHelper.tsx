"use client";

import { useState, useEffect, useMemo } from "react";
import {
  parseCronExpression,
  usesNonStandardCronSyntax,
  cronPatterns,
  type CronExplanation,
} from "@/app/_utils/parser-utils";
import { formatRunTime } from "@/app/_utils/wall-clock-utils";
import { scheduleRefresh } from "@/app/_utils/refresh-utils";
import {
  getNextExecutions,
  type NextExecutions,
} from "@/app/_server/actions/schedule";
import { createLogger } from "@/app/_utils/logger";
import { Button } from "@/app/_components/GlobalComponents/UIElements/Button";
import { Input } from "@/app/_components/GlobalComponents/FormElements/Input";
import {
  ClockIcon,
  InfoIcon,
  CheckCircleIcon,
  WarningCircleIcon,
  Calendar,
  CaretDownIcon,
  CaretUpIcon,
  MagnifyingGlassIcon,
} from "@phosphor-icons/react";
import { useLocale, useTranslations } from "next-intl";

const log = createLogger("ui:jobs");

interface CronExpressionHelperProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  showPatterns?: boolean;
  isActive: boolean;
}

export const CronExpressionHelper = ({
  value,
  onChange,
  placeholder = "* * * * *",
  className = "",
  showPatterns = true,
  isActive,
}: CronExpressionHelperProps) => {
  const locale = useLocale();
  const t = useTranslations();
  const [showPatternsPanel, setShowPatternsPanel] = useState(false);
  const [debouncedValue, setDebouncedValue] = useState(value);
  const [patternSearch, setPatternSearch] = useState("");
  const [nextExecutions, setNextExecutions] = useState<
    (NextExecutions & { expression: string }) | null
  >(null);
  const [refreshCount, setRefreshCount] = useState(0);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedValue(value);
    }, 300);

    return () => clearTimeout(timer);
  }, [value]);

  const explanation = useMemo<CronExplanation | null>(
    () =>
      debouncedValue ? parseCronExpression(debouncedValue, locale) : null,
    [debouncedValue, locale]
  );

  useEffect(() => {
    if (!isActive || !debouncedValue) return;
    let stale = false;

    getNextExecutions(debouncedValue)
      .then((result) => {
        if (!stale) {
          setNextExecutions(
            result && { ...result, expression: debouncedValue }
          );
        }
      })
      .catch((error: unknown) => {
        log.warn("Could not load next executions", error);
        if (!stale) setNextExecutions(null);
      });

    return () => {
      stale = true;
    };
  }, [debouncedValue, refreshCount, isActive]);

  const upcoming =
    nextExecutions?.expression === debouncedValue ? nextExecutions : null;
  const firstRun = upcoming?.runs[0];

  useEffect(() => {
    if (!isActive || !firstRun) return;

    return scheduleRefresh(firstRun, () =>
      setRefreshCount((count) => count + 1)
    );
  }, [firstRun, refreshCount, isActive]);

  const handlePatternSelect = (pattern: string) => {
    onChange(pattern);
    setShowPatternsPanel(false);
  };

  const filteredPatterns = cronPatterns
    .map((category) => ({
      ...category,
      category: t(`cronPatterns.categories.${category.id}`),
      patterns: category.patterns
        .map((pattern) => ({
          ...pattern,
          description: t(`cronPatterns.${pattern.id}`),
        }))
        .filter(
          (pattern) =>
            pattern.value.toLowerCase().includes(patternSearch.toLowerCase()) ||
            pattern.description
              .toLowerCase()
              .includes(patternSearch.toLowerCase())
        ),
    }))
    .filter((category) => category.patterns.length > 0);

  return (
    <div className={`space-y-2 ${className}`}>
      <div className="relative">
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="font-mono pr-10"
        />
        <div className="absolute right-3 top-1/2 -translate-y-1/2">
          {explanation?.isValid ? (
            <CheckCircleIcon className="h-4 w-4 text-status-success" />
          ) : value ? (
            <WarningCircleIcon className="h-4 w-4 text-status-error" />
          ) : (
            <ClockIcon className="h-4 w-4 text-muted-foreground" />
          )}
        </div>
      </div>

      {explanation && (
        <div className="bg-background0 p-2 text-status-warning ascii-border terminal-font">
          <div className="space-y-1">
            <div className="flex items-start gap-2">
              <InfoIcon className="h-3 w-3 text-primary mt-0.5 flex-shrink-0" />
              <div className="flex-1">
                <p className="text-xs italic text-muted-foreground">
                  {explanation.isValid
                    ? explanation.humanReadable
                    : t("cronjobs.invalidExpression")}
                </p>
                {explanation.error && (
                  <p className="text-xs text-status-error mt-0.5">
                    {explanation.error}
                  </p>
                )}
              </div>
            </div>

            {usesNonStandardCronSyntax(debouncedValue) && (
              <div className="flex items-start gap-2">
                <WarningCircleIcon className="h-3 w-3 text-status-warning mt-0.5 flex-shrink-0" />
                <p className="flex-1 text-xs text-status-warning">
                  {t("cronjobs.nonStandardSyntax")}
                </p>
              </div>
            )}

            {explanation.isValid && upcoming && (
              <div className="flex items-start gap-2">
                <Calendar className="h-3 w-3 text-status-info mt-0.5 flex-shrink-0" />
                <div className="flex-1">
                  <p className="text-xs text-muted-foreground mb-1">
                    {t("cronjobs.nextExecutions", {
                      timeZone: upcoming.timeZone,
                    })}
                  </p>
                  <div className="space-y-0.5">
                    {upcoming.runs.map((run) => (
                      <p key={run} className="text-xs text-muted-foreground">
                        {formatRunTime(run, upcoming.timeZone, locale)}
                      </p>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {showPatterns && (
        <div className="bg-background0 ascii-border terminal-font">
          <button
            type="button"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setShowPatternsPanel(!showPatternsPanel);
            }}
            className="w-full text-left p-3 hover:bg-background0 transition-colors"
          >
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">{t("cronjobs.quickPatterns")}</span>
              <div className="p-1">
                {showPatternsPanel ? (
                  <CaretUpIcon className="h-4 w-4" />
                ) : (
                  <CaretDownIcon className="h-4 w-4" />
                )}
              </div>
            </div>
          </button>

          {showPatternsPanel && (
            <div className="p-3 border-t border-border">
              <div className="relative mb-3">
                <MagnifyingGlassIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  value={patternSearch}
                  onChange={(e) => setPatternSearch(e.target.value)}
                  placeholder={t("cronjobs.searchPatterns")}
                  className="pl-9"
                />
              </div>

              <div className="space-y-3 max-h-64 overflow-y-auto tui-scrollbar">
                {filteredPatterns.map((category) => (
                  <div key={category.category} className="space-y-2">
                    <h4 className="font-medium text-foreground text-sm">
                      {category.category}
                    </h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {category.patterns.map((pattern) => (
                        <Button
                          key={pattern.value}
                          variant="outline"
                          size="sm"
                          onClick={() => handlePatternSelect(pattern.value)}
                          className="justify-start text-left h-auto p-3 min-w-0"
                        >
                          <div className="flex-1 min-w-0">
                            <div className="font-mono text-xs text-primary mb-1 truncate">
                              {pattern.value}
                            </div>
                            <div className="text-xs text-muted-foreground truncate">
                              {pattern.description}
                            </div>
                          </div>
                        </Button>
                      ))}
                    </div>
                  </div>
                ))}
                {filteredPatterns.length === 0 && patternSearch && (
                  <p className="text-xs text-muted-foreground text-center py-4">
                    {t("cronjobs.noPatternsFound", { query: patternSearch })}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
