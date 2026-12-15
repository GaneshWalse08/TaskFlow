import type { BackoffType, JobPriority, JobType } from '@taskflow/shared';
import { JOB_TYPE_REGISTRY } from '@taskflow/validation';

export const jobTypeLabel = (type: JobType) => JOB_TYPE_REGISTRY[type].label;

/** "TIMED_OUT" becomes "Timed out". */
export function sentence(value: string): string {
  const text = value.toLowerCase().replaceAll('_', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const PRIORITY_LABELS: Record<JobPriority, string> = { CRITICAL: 'Critical', HIGH: 'High', NORMAL: 'Normal', LOW: 'Low' };
export const BACKOFF_LABELS: Record<BackoffType, string> = { FIXED: 'Fixed', EXPONENTIAL: 'Exponential' };

const plain = new Intl.NumberFormat('en');
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
export const formatNumber = (value: number) => (Math.abs(value) < 10_000 ? plain : compact).format(value);

/** Rounds down, so 99.96% is never shown as a perfect 100%. */
export const formatPercent = (value: number | null) => (value === null ? '–' : `${Math.floor(value * 1000) / 10}%`);

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}
