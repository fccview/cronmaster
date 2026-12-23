const MIN_REFRESH_MS = 30_000;
const MAX_REFRESH_MS = 60 * 60 * 1000;

export const scheduleRefresh = (
  runAt: string,
  refresh: () => void
): (() => void) => {
  const timer = setTimeout(
    refresh,
    Math.min(
      Math.max(Date.parse(runAt) - Date.now(), MIN_REFRESH_MS),
      MAX_REFRESH_MS
    )
  );

  return () => clearTimeout(timer);
};
