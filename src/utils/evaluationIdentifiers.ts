import { randomUUID } from 'node:crypto';

export function createEvaluationId(source: 'online' | 'offline_synced'): string {
  return `${source === 'offline_synced' ? 'eval-sync' : 'eval'}-${randomUUID()}`;
}

export function createControlNumber(): string {
  return `SLSU-${new Date().getUTCFullYear()}-${randomUUID()}`;
}
