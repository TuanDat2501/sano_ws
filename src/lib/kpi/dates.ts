/** Giữ quy ước tuần KPI cắt tại biên tháng (UTC+7) của hệ thống hiện tại. */
export function getWeekDateRangeByMonth(year: number, month: number, weekNumber: number) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(weekNumber) ||
      month < 1 || month > 12 || weekNumber < 1 || weekNumber > 5) {
    throw new Error('Kỳ KPI không hợp lệ');
  }
  const totalDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const sundayStart = firstWeekday === 0;
  const firstWeekEnd = sundayStart ? 8 : 1 + (7 - firstWeekday);
  const startDay = weekNumber === 1 ? (sundayStart ? 2 : 1) : firstWeekEnd + (weekNumber - 2) * 7 + 1;
  const endDay = Math.min(weekNumber === 1 ? firstWeekEnd : startDay + 6, totalDays);
  if (startDay > totalDays) throw new Error('Tuần KPI không tồn tại trong tháng');
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    start: new Date(`${year}-${pad(month)}-${pad(startDay)}T00:00:00+07:00`),
    end: new Date(`${year}-${pad(month)}-${pad(endDay)}T23:59:59.999+07:00`),
  };
}

export function getAvailableWeeksInMonth(year: number, month: number): number[] {
  const weeks: number[] = [];
  for (let week = 1; week <= 5; week++) {
    try { getWeekDateRangeByMonth(year, month, week); weeks.push(week); }
    catch { break; }
  }
  return weeks;
}
