import { useEffect, useState, type ReactElement } from 'react';
import { cn } from '@/lib/utils';

/** Up to three initials: a name with no logo still reads as the property. */
export function propertyInitials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .filter(w => !['the', 'and', 'of', '&'].includes(w.toLowerCase()));
  const letters = words
    .slice(0, 3)
    .map(w => w[0])
    .join('')
    .toUpperCase();
  return letters || '·';
}

/**
 * A property's logo, or its initials when there is no usable image. The
 * dashboard never falls back to a generic globe: identity comes from the
 * property itself.
 */
export function PropertyMark({
  name,
  logo,
  favicon,
  size = 24,
  className,
  textClassName,
}: {
  name: string;
  /** Workspace logo (URL), used when the site has no icon of its own. */
  logo?: string | null;
  /** Site favicon (usually a data URL stored on the site row). */
  favicon?: string | null;
  size?: number;
  className?: string;
  textClassName?: string;
}): ReactElement {
  const src = favicon || logo || null;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  // A replaced image should get its own chance to load.
  useEffect(() => setFailedSrc(null), [src]);

  if (src && failedSrc !== src) {
    return (
      <img
        src={src}
        alt=""
        draggable={false}
        onError={() => setFailedSrc(src)}
        style={{ width: size, height: size }}
        className={cn('rounded-[5px] object-contain', className)}
      />
    );
  }

  return (
    <span
      aria-hidden
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.36)) }}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-[7px] bg-[#ECEAE4] font-bold leading-none tracking-[-0.02em] text-[#6E6C7C]',
        textClassName,
        className
      )}
    >
      {propertyInitials(name)}
    </span>
  );
}
