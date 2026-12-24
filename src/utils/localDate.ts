/** Calendar date (YYYY-MM-DD) in the device's local time zone. toISOString() reports the UTC day. */
export function toLocalDateKey(date: Date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Adds calendar months to YYYY-MM-DD, clamping to the last day of the target month. Returns '' for unparseable input. */
export function addMonthsClamped(dateStr: string, months: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  if (!match) return '';
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const totalMonths = month - 1 + months;
  const targetYear = year + Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const daysInTarget = new Date(targetYear, targetMonth + 1, 0).getDate();
  return toLocalDateKey(new Date(targetYear, targetMonth, Math.min(day, daysInTarget)));
}
