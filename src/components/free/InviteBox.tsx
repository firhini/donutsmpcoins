import { useStore } from '../../context/StoreContext';
import { useToast } from '../../context/ToastContext';
import { track } from '../../lib/track';
import { Icon } from '../ui/Icons';
import { useCopy } from './CopyButton';
import { isValidUsername } from './username';

export function inviteLink(name: string): string {
  return `${window.location.origin}/spin?ref=${encodeURIComponent(name.trim())}`;
}

/** Opens the phone's share sheet, or copies the link where there is none. */
export function InviteButton({ username, prize, className = 'btn btn-secondary' }: { username: string; prize?: string; className?: string }) {
  const { config } = useStore();
  const { toast } = useToast();
  const [copied, copy] = useCopy();
  if (!isValidUsername(username)) return null;
  const share = async () => {
    const url = inviteLink(username);
    track('click', 'spin › Invite a friend');
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: `Free ${config.serverName} spin`, text: `${prize ? `I just won ${prize} on this ${config.serverName} wheel. ` : ''}Spin for free – with my link we both get an extra spin:`, url });
        return;
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
      }
    }
    if (await copy(url)) toast('Link copied – send it to a friend who plays DonutSMP', 'success');
  };
  return (
    <button type="button" className={className} onClick={() => void share()}>
      <Icon name={copied ? 'check' : 'share'} size={16} /> {copied ? 'Link copied' : 'Invite a friend = extra spin'}
    </button>
  );
}

export function InviteBox({ username }: { username: string }) {
  const { config } = useStore();
  if (!isValidUsername(username)) return null;
  return (
    <div className="spin-invite">
      <span>
        <strong>Bring a friend, both spin again.</strong> When they spin for the first time through your link, you each get an extra spin.
        {config.referral.enabled && ` If they buy something, they save ${config.referral.friendPercent}% and you get ${config.referral.referrerPercent}% of it as credit.`}
      </span>
      <InviteButton username={username} className="btn btn-secondary btn-block" />
    </div>
  );
}
