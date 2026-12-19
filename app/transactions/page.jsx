import { budgetPeriods, overview, transactions } from '@/src/api.js';
import { plain } from '@/lib/format.js';
import { Transactions } from '@/components/transactions.jsx';

export const metadata = { title: 'Transactions' };
const FILTERS = ['month', 'category', 'q', 'direction', 'iban', 'day'];

export default async function TransactionsPage({ searchParams }) {
  const params = await searchParams;
  const filters = Object.fromEntries(FILTERS.map((k) => [k, typeof params[k] === 'string' ? params[k] : '']));
  const months = budgetPeriods().map((p) => p.month);
  // Filtered by a pot: the pot as the Overview has it that month (this month for all months), for its jar.
  const pot = filters.category && filters.category !== '__none'
    ? overview(filters.month || undefined).pots?.find((e) => e.category === filters.category) ?? { category: filters.category, net: 0 }
    : null;
  return <Transactions filters={filters} months={months} rows={plain(transactions(filters))} pot={plain(pot)} />;
}
