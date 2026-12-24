import { formatMillions } from '../../shared/pricing';
import { useStore } from '../../context/StoreContext';
import { Icon } from '../ui/Icons';
import '../../styles/quickbuy.css';

/** "Jan 3" – the day a bonus event ends, in the visitor's time zone. */
export function bonusEndLabel(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** "+35M free" next to a money amount while a bonus event runs. Renders nothing otherwise. */
export function BonusNote({ millions, long = false }: { millions: number; long?: boolean }) {
  const { bonusEvent } = useStore();
  const extra = bonusEvent ? Math.floor((millions * bonusEvent.percent) / 100) : 0;
  if (!bonusEvent || extra <= 0) return null;
  return (
    <p className="bonus-note">
      <Icon name="gift" size={14} />
      <span>
        <strong>+{formatMillions(extra)} free</strong>
        {long && ` – ${bonusEvent.label}: you get ${formatMillions(millions + extra)}${bonusEvent.endsAt ? `, until ${bonusEndLabel(bonusEvent.endsAt)}` : ''}`}
      </span>
    </p>
  );
}
