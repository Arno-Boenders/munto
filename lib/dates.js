// Dates as 'YYYY-MM-DD' and months as 'YYYY-MM', in whole days, without time zones.

export const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86_400_000);

export const shiftMonth = (ym, delta) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + delta, 1)).toISOString().slice(0, 7);
};

// A day in a month that may be too short for it: the 31st of February is its last day.
export const dayIn = (ym, day) => {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${String(Math.min(day, new Date(Date.UTC(y, m, 0)).getUTCDate())).padStart(2, '0')}`;
};
export const addMonths = (iso, n, day = Number(iso.slice(8, 10))) => dayIn(shiftMonth(iso.slice(0, 7), n), day);

// The day of the month payments usually land on.
export function medianDay(dates) {
  const days = dates.map((d) => Number(d.slice(8, 10))).sort((a, b) => a - b);
  return days[Math.floor(days.length / 2)];
}

// When a recurring cost is charged next. `dates`: its charges, newest first. A month is a calendar month, so
// the rent of the 1st is due on the 1st again. `day`: the day of the month it's meant for; without one, the
// day it usually lands on, so one charge after a weekend doesn't move the next.
const MONTHS = { month: 1, quarter: 3, year: 12 };
export function nextCharge(dates, every, day = null) {
  const last = dates[0];
  if (!last) return null;
  if (every === 'week') return addDays(last, 7);
  const usual = day ?? (every !== 'year' && dates.length >= 3 ? medianDay(dates) : null);
  if (usual) {
    // The date this charge was meant for: around the end of a month that can be in the month before or after.
    const meant = [-1, 0, 1].map((n) => addMonths(last, n, usual))
      .sort((a, b) => Math.abs(daysBetween(a, last)) - Math.abs(daysBetween(b, last)))[0];
    if (Math.abs(daysBetween(meant, last)) <= 7) return addMonths(meant, MONTHS[every], usual);
  }
  return addMonths(last, MONTHS[every]);
}

// When the open month likely ends. Nobody knows the next payday until the salary is in, so it's an estimate:
// the day it usually lands on over the last six months, so one early December salary doesn't move January's.
// Someone paid at the end of the month is paid so many days before its end instead (29 Jan, 26 Feb, 31 Mar).
// Without a recent payday, the 1st of the next month. `periods` as budgetPeriods() gives them, newest first: each
// started by the payday in the calendar month before it.
//   date     the estimate; `payday` false when it's only the end of the calendar month
//   latest   the latest it came lately, up to a week later: a bill before that may still be paid from this month
//   sure     false when it's a weak guess: seen only once, moving around, or the last one never came
const monthLength = (iso) => new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0)).getUTCDate();
const sum = (list) => list.reduce((a, b) => a + b, 0);
export function nextPayday(periods) {
  const current = periods[0];
  if (!current || current.end != null) return null;
  if (!periods.slice(0, 3).some((p) => p.payday)) {
    const date = addMonths(`${current.month}-01`, 1);
    return { date, latest: date, payday: false, sure: true };
  }
  const paid = periods.slice(0, 6).filter((p) => p.payday).map((p) => p.start);
  // Two ways to read them: as a day of the month, or as days before its end. In both, the later one of two.
  const days = paid.map((d) => Number(d.slice(8, 10))).sort((a, b) => a - b);
  const usualDay = days[Math.floor(days.length / 2)];
  const before = paid.map((d) => monthLength(d) - Number(d.slice(8, 10))).sort((a, b) => a - b);
  const usualBefore = before[Math.floor((before.length - 1) / 2)];
  const dayGaps = days.map((d) => Math.min(Math.abs(d - usualDay), 31 - Math.abs(d - usualDay)));
  const endGaps = before.map((b) => Math.abs(b - usualBefore));
  const atEnd = usualBefore <= 3 && sum(endGaps) < sum(dayGaps);

  let ym = current.month;
  const on = (later) => (atEnd ? dayIn(ym, monthLength(`${ym}-01`) - Math.max(0, usualBefore - later)) : addDays(dayIn(ym, usualDay), later));
  // Paid on 30 January for the 1st of February: the next one is March's.
  if (current.payday && daysBetween(current.start, on(0)) < 14) ym = shiftMonth(ym, 1);
  const later = atEnd ? Math.max(...before.map((b) => usualBefore - b))
    : Math.max(...days.map((d) => d - usualDay).filter((d) => d <= 7));
  const gaps = atEnd ? endGaps : dayGaps;
  return {
    date: on(0), latest: on(later), payday: true,
    sure: current.payday && paid.length >= 2 && gaps.filter((g) => g <= 3).length >= paid.length * (2 / 3),
  };
}
