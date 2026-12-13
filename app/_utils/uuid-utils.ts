const JOB_ID_FORMAT = /^(?:[a-z0-9]{8}|[a-z0-9]{4}-[a-z0-9]{4})$/;

export const isJobIdFormat = (id: unknown): id is string =>
  typeof id === "string" && JOB_ID_FORMAT.test(id);

export const generateShortUUID = (): string => {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const part1 = Array.from({ length: 4 }, () =>
    chars[Math.floor(Math.random() * chars.length)]
  ).join('');
  const part2 = Array.from({ length: 4 }, () =>
    chars[Math.floor(Math.random() * chars.length)]
  ).join('');

  return `${part1}-${part2}`;
};
