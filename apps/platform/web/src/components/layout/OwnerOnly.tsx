import type { ReactElement, ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { useWorkspace } from '@/lib/workspace';
import { isNetworkError } from '@/lib/network';
import { OfflineState } from '@/components/OfflineState';

/**
 * Staff surfaces (MCP, skill, access tokens, members) are owner-role in the
 * workspace model. A member typing the URL gets the same page-not-found
 * treatment as any other hidden route, never a role explanation or a
 * half-loaded staff screen.
 */
export function OwnerOnly({ children }: { children: ReactNode }): ReactElement {
  const { current, isLoading, isError, error, refetch } = useWorkspace();

  if (isLoading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div className="h-48 animate-pulse rounded-[20px] bg-white shadow-float" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
        {isNetworkError(error) ? <OfflineState onRetry={refetch} /> : <HiddenPage />}
      </div>
    );
  }

  if (!current || current.role !== 'owner') {
    return (
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
        <HiddenPage />
      </div>
    );
  }

  return <>{children}</>;
}

function HiddenPage(): ReactElement {
  return (
    <div className="mx-auto max-w-md rounded-[20px] bg-white px-8 py-16 text-center shadow-float">
      <p className="text-[17px] font-semibold text-[#021D42]">Page not found</p>
      <p className="mx-auto mt-2 max-w-sm text-[14px] leading-relaxed text-[#9B9590]">
        This page isn&rsquo;t available here.
      </p>
      <Link
        to="/portal/sites"
        className="mt-5 inline-flex h-10 items-center gap-2 rounded-full bg-[#021D42] px-5 text-[13.5px] font-semibold text-white transition-colors hover:bg-[#2C2B3B]"
      >
        Back to sites
      </Link>
    </div>
  );
}
