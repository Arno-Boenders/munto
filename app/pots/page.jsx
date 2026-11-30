import { listPots } from '@/src/pots.js';
import { plain } from '@/lib/format.js';
import { Pots } from '@/components/pots.jsx';

export const metadata = { title: 'Pots' };

export default function PotsPage() {
  return <Pots data={plain(listPots())} />;
}
