/** Calendar date (YYYY-MM-DD) in the device's local time zone. toISOString() reports the UTC day. */
export function toLocalDateKey(date: Date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
