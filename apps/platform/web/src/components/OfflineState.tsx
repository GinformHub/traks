import type { ReactElement } from 'react';
import { Button } from '@/components/ui/button';

/** One sentence, one action. Used wherever the network, not the data, failed. */
export function OfflineState({
  onRetry,
  message = 'Check your connection and try again.',
}: {
  onRetry: () => void;
  message?: string;
}): ReactElement {
  return (
    <div
      role="status"
      className="mx-auto max-w-md rounded-[20px] bg-white px-8 py-14 text-center shadow-float"
    >
      <p className="text-[17px] font-semibold text-[#021D42]">You&rsquo;re offline</p>
      <p className="mx-auto mt-2 max-w-sm text-[14px] leading-relaxed text-[#9B9590]">{message}</p>
      <Button variant="dark" onClick={onRetry} className="mt-5 h-10 px-5 text-[13.5px]">
        Try again
      </Button>
    </div>
  );
}

/**
 * A quiet band under the header while the browser reports no connection. It
 * keeps the page readable and disappears as soon as the connection returns.
 */
export function OfflineBanner({ onRetry }: { onRetry: () => void }): ReactElement {
  return (
    <div
      role="status"
      aria-live="polite"
      className="border-b border-[#E6E4DE] bg-[#FFF8E8] px-4 py-2.5 sm:px-6"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
        <p className="text-[12.5px] leading-relaxed text-[#6E5A1F]">
          <span className="font-semibold">You&rsquo;re offline.</span> Check your connection and try
          again.
        </p>
        <button
          onClick={onRetry}
          className="shrink-0 rounded-full px-3 py-1 text-[12px] font-semibold text-[#6E5A1F] underline-offset-2 hover:underline"
        >
          Try again
        </button>
      </div>
    </div>
  );
}
