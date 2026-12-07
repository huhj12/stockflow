export type ArchiveDays = '30' | '90' | '365';
export function archiveRange(days: ArchiveDays, now = new Date()) {
  const seoul = new Date(now.getTime() + 9 * 3600000);
  const date = seoul.toISOString().slice(0, 10);
  const shift = (day: string, offset: number) =>
    new Date(Date.parse(day) + offset * 86400000).toISOString().slice(0, 10);
  const to = seoul.getUTCHours() >= 19 ? date : shift(date, -1);
  return { from: shift(to, 1 - Number(days)), to };
}
