import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';

/** Seconds left until `at`, counted down once a second. Give the component `key={at}`. */
function useSecondsUntil(at: number): number {
  const [now, setNow] = useState(Date.now);
  const waiting = at > now;

  useEffect(() => {
    if (!waiting) return undefined;
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [waiting]);

  return Math.max(0, Math.ceil((at - now) / 1000));
}

/** "Send a new code", waiting until the server allows the next one. */
export function ResendCodeButton({
  resendAt,
  pending,
  onResend,
}: {
  resendAt: number;
  pending: boolean;
  onResend: () => void;
}) {
  const seconds = useSecondsUntil(resendAt);

  return (
    <Button type="button" variant="outline" disabled={pending || seconds > 0} onClick={onResend}>
      {seconds > 0 ? `Send a new code in ${String(seconds)}s` : 'Send a new code'}
    </Button>
  );
}
