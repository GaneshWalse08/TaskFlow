import { JOB_TYPE_REGISTRY } from '@taskflow/validation';

export const jobTypeLabel = (type) => JOB_TYPE_REGISTRY[type].label;

/** "TIMED_OUT" becomes "Timed out". */
export function sentence(value) {
  const text = value.toLowerCase().replaceAll('_', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const PRIORITY_LABELS = { CRITICAL: 'Critical', HIGH: 'High', NORMAL: 'Normal', LOW: 'Low' };
export const BACKOFF_LABELS = { FIXED: 'Fixed', EXPONENTIAL: 'Exponential' };

const plain = new Intl.NumberFormat('en');
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
export const formatNumber = (value) => (Math.abs(value) < 10_000 ? plain : compact).format(value);

/** Rounds down, so 99.96% is never shown as a perfect 100%. */
export const formatPercent = (value) => (value === null ? '–' : `${Math.floor(value * 1000) / 10}%`);

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  return bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}
