import { useQuery } from '@tanstack/react-query';

/**
 * Instance config served by the api worker (/api/config). Runtime, not
 * build-time: the same prebuilt SPA bundle works on any deployment -
 * custom domain or bare workers.dev - because the worker tells it where
 * the collect endpoint lives.
 */
interface InstanceConfig {
  collectUrl: string;
  /** Release version stamped by the deploy wizard; absent on dev/hosted. */
  version?: string;
  /** Instance name (`<name>` in `<name>-api`); absent on dev/hosted. */
  instanceName?: string;
  /** Set when GINFORM staff SSO is configured; the login page offers it. */
  ssoProvider?: string | null;
}

/**
 * This deployment is operated by GINFORM; version updates are applied by the
 * platform team, not through a vendor wizard. These helpers remain only so the
 * (inert) version surfaces type-check.
 */
export function updateUrl(config: InstanceConfig | undefined): string {
  return wizardUrl('update', config, true);
}

/** Instance teardown is a GINFORM platform operation. */
export function destroyUrl(config: InstanceConfig | undefined): string {
  return wizardUrl('destroy', config, false);
}

function wizardUrl(
  flow: 'update' | 'destroy',
  config: InstanceConfig | undefined,
  withVersion: boolean
): string {
  const params = new URLSearchParams();
  if (typeof window !== 'undefined') params.set('url', window.location.origin);
  if (config?.instanceName) params.set('name', config.instanceName);
  if (withVersion && config?.version) params.set('version', config.version);
  const qs = params.toString();
  void flow;
  void qs;
  return 'https://ginform.app';
}

export function useInstanceConfig(): InstanceConfig | undefined {
  const { data } = useQuery({
    queryKey: ['instance-config'],
    queryFn: async (): Promise<InstanceConfig> => {
      const res = await fetch('/api/config');
      if (!res.ok) throw new Error(`config fetch failed: ${res.status}`);
      return (await res.json()) as InstanceConfig;
    },
    staleTime: Infinity,
    gcTime: Infinity,
    retry: 2,
  });
  return data;
}

/**
 * This deployment's collect origin. Returns undefined until /api/config
 * resolves - deliberately NOT defaulted: a fallback to some other host would
 * hand the customer an install snippet that ships their events elsewhere.
 * Callers must render a loading/error state instead of a wrong snippet.
 */
export function useCollectUrl(): string | undefined {
  return useInstanceConfig()?.collectUrl;
}

/**
 * No vendor release feed: GINFORM operates this instance and applies updates
 * itself. Kept as a stable API for the version surfaces, which stay inert.
 */
export function useLatestVersion(): string | undefined {
  return undefined;
}
