import { useQuery } from '@tanstack/react-query';

import {
  type ChainTvlResponse,
  getJson,
  type Health,
  type LendingResponse,
  type Overview,
  type PortfolioResponse,
  type ProtocolResponse,
  type ProtocolsResponse,
  type YieldsResponse,
} from './api.ts';

const MINUTE_MS = 60_000;

export function useHealth() {
  return useQuery({
    queryKey: ['health'],
    queryFn: ({ signal }) => getJson<Health>('/api/health', signal),
    staleTime: 5 * MINUTE_MS,
  });
}

export function useOverview() {
  return useQuery({
    queryKey: ['research', 'overview'],
    queryFn: ({ signal }) => getJson<Overview>('/api/research/overview', signal),
    staleTime: MINUTE_MS,
  });
}

export function useChainTvl() {
  return useQuery({
    queryKey: ['research', 'chain-tvl'],
    queryFn: ({ signal }) => getJson<ChainTvlResponse>('/api/research/chain-tvl', signal),
    staleTime: 5 * MINUTE_MS,
  });
}

export function useProtocols() {
  return useQuery({
    queryKey: ['research', 'protocols'],
    queryFn: ({ signal }) => getJson<ProtocolsResponse>('/api/research/protocols', signal),
    staleTime: MINUTE_MS,
  });
}

export function useProtocol(slug: string) {
  return useQuery({
    queryKey: ['research', 'protocols', slug],
    queryFn: ({ signal }) => getJson<ProtocolResponse>(`/api/research/protocols/${encodeURIComponent(slug)}`, signal),
    staleTime: MINUTE_MS,
  });
}

export function useYields() {
  return useQuery({
    queryKey: ['research', 'yields'],
    queryFn: ({ signal }) => getJson<YieldsResponse>('/api/research/yields', signal),
    staleTime: MINUTE_MS,
  });
}

export function useLending() {
  return useQuery({
    queryKey: ['research', 'lending'],
    queryFn: ({ signal }) => getJson<LendingResponse>('/api/research/lending', signal),
    staleTime: MINUTE_MS,
  });
}

export function usePortfolio(target: string | null) {
  return useQuery({
    queryKey: ['portfolio', target],
    queryFn: ({ signal }) => getJson<PortfolioResponse>(`/api/portfolio/${encodeURIComponent(target ?? '')}`, signal),
    enabled: target !== null,
    staleTime: 30_000,
    retry: false,
  });
}
