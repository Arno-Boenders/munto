// What you can still spend until the next payday: what's Left, minus what already has somewhere to go before
// then. Pure maths over what the pages already show, so every part can be checked against its own page.
import { daysBetween } from './dates.js';

// today:       'YYYY-MM-DD'
// next:        { date, payday, sure }: when the month likely ends (lib/dates.js nextPayday), an estimate
// totals:      { income, spent, saved } of this month so far
// expected:    the monthly income you expect, or null
// salaryIn:    is this month's salary in?
// due:         recurring costs still to be paid before then: [{ id, name, category, cents, date, late }]
// likely:      the same for payments that look like recurring costs but aren't on the list yet
// plans:       savings with a fixed plan: [{ planned, net }], net what went in this month
// funds:       pots that keep what's left over: [{ category, carried, balance }]
// pots:        this month's budgets: [{ category, kind, budget, spentNow }], as on the Budget page
//
// `free` is null without any income to count from; the days and what's due are there either way.
//   base       the income counted: what came in, or what you expect while the salary isn't in (`waiting`)
//   left       base − spent − saved, as in the sum on the Overview
//   bills      what's due (`likelyBills`: what's likely), except what a fund pays (that money was put aside before, or is in `kept`)
//   toSave     what the fixed plans still put aside
//   kept       what this month adds to the funds (below 0: what they paid of this month's spending)
//   free       left − bills − likelyBills − toSave − kept
//   certain    is the date a good guess, with no late bill? If not, an amount per day says more than anyone knows
//   billed     what `bills` and `likelyBills` take per pot ('' for one without a pot)
//   perDay, limit, budget: see daySpend
export function spendable({ today, next, totals, expected = null, salaryIn = true, due = [], likely = [], plans = [], funds = [], pots = [] }) {
  const days = Math.max(0, daysBetween(today, next.date));
  const waiting = !salaryIn && expected > totals.income;
  const base = waiting ? expected : totals.income;

  // A fund pays its own pot's bills as far as it reaches.
  const holds = new Map(funds.map((f) => [f.category, Math.max(0, f.balance)]));
  const billed = {};
  const own = (list) => {
    let cents = 0;
    for (const d of list) {
      const paid = Math.min(d.cents, holds.get(d.category) ?? 0);
      if (paid) holds.set(d.category, holds.get(d.category) - paid);
      cents += d.cents - paid;
      billed[d.category ?? ''] = (billed[d.category ?? ''] ?? 0) + d.cents - paid;
    }
    return cents;
  };
  const bills = own(due);
  const likelyBills = own(likely);
  const toSave = plans.reduce((sum, p) => sum + Math.max(0, p.planned - Math.max(0, p.net)), 0);
  const kept = funds.reduce((sum, f) => sum + Math.max(0, f.balance) - Math.max(0, f.carried), 0);

  const known = base > 0;
  const left = base - totals.spent - totals.saved;
  const free = left - bills - likelyBills - toSave - kept;
  const certain = next.sure !== false && !due.some((d) => d.late) && !likely.some((d) => d.late);
  const room = {
    days, next, overdue: days === 0, waiting, known, certain, left, bills, likelyBills, toSave, kept, billed,
    fundPots: funds.map((f) => f.category),
    dueCents: due.reduce((sum, d) => sum + d.cents, 0),
    free: known ? free : null,
  };
  return { ...room, ...daySpend(room, pots) };
}

// The amount per day, the same on the Overview and the Budget page: the lower of what's free and what the budgets
// still allow, over the days left, today included and payday not, rounded down. The Budget page works it out again
// while you change a budget, before it's saved.
//   budget  what the budgets for spending (not the pots of bills) still allow, or null without any:
//           `left` as on the Budget page, minus the `bills` still due in those pots and the unspent budget their
//           `funds` keep (`free` has both off already, so without this the two wouldn't compare), is `cents`
//   limit   which one is lower: 'budget', 'free', or null when they're the same or there's only `free`
//   perDay  null when either is used up, on the last day, and when it isn't certain
export function daySpend(room, pots) {
  const spending = pots.filter((p) => p.kind !== 'fixed' && p.budget != null);
  let budget = null;
  if (spending.some((p) => p.budget > 0 || p.spentNow > 0)) {
    const sum = (list, of) => list.reduce((total, p) => total + of(p), 0);
    const left = sum(spending, (p) => p.budget - p.spentNow);
    const bills = sum([...spending, { category: '' }], (p) => room.billed[p.category] ?? 0);
    const funds = sum(spending.filter((p) => room.fundPots.includes(p.category)), (p) => Math.max(0, p.budget - p.spentNow));
    budget = { left, bills, funds, cents: left - bills - funds };
  }
  const amounts = [room.free, budget?.cents].filter((c) => c != null);
  const least = amounts.length ? Math.min(...amounts) : 0;
  const limit = !budget || budget.cents === room.free ? null : budget.cents === least ? 'budget' : 'free';
  return { budget, limit, perDay: room.certain && room.days > 1 && least > 0 ? Math.floor(least / room.days) : null };
}
