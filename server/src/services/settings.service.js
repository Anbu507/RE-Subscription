/**
 * Settings service. Reads are cached per request cycle only — settings change
 * rarely and the table is tiny, so a fresh read keeps behaviour obvious.
 */
import { transaction } from '../db/index.js';
import * as settingsRepo from '../repositories/settings.repo.js';
import * as audit from './audit.service.js';

const GROUPED_KEYS = [
  ['gym', ['gym.name', 'gym.address', 'gym.phone']],
  ['locale', ['locale.currency', 'locale.timezone']],
  ['billing', ['billing.admission_fee_paise']],
  ['membership', ['membership.expiring_window_days', 'membership.grace_days']],
  ['receipt', ['receipt.prefix']],
];

/**
 * @param {{db: import('node:sqlite').DatabaseSync, now: () => Date}} deps
 */
export function createSettingsService({ db, now }) {
  const isoNow = () => now().toISOString();

  /** Flat key/value view (what the API returns). */
  function all() {
    return settingsRepo.getAll(db);
  }

  /** Grouped view for a friendlier UI payload. */
  function grouped() {
    const flat = all();
    /** @type {Record<string, Record<string, unknown>>} */
    const groupedOut = {};
    for (const [group, keys] of GROUPED_KEYS) {
      groupedOut[group] = {};
      for (const key of keys) {
        groupedOut[group][key.split('.').slice(1).join('.')] = flat[key] ?? null;
      }
    }
    return { flat, grouped: groupedOut };
  }

  /**
   * @param {object} params
   * @param {Record<string, unknown>} params.patch
   * @param {{user:{id:number}}} params.auth
   * @param {string|null} [params.ip]
   */
  function update({ patch, auth, ip = null }) {
    const before = all();
    const timestamp = isoNow();
    transaction(db, () => {
      settingsRepo.setMany(db, patch, { updatedAt: timestamp, updatedBy: auth?.user?.id ?? null });
      audit.record(db, {
        at: timestamp,
        auth,
        action: 'settings.update',
        entity: 'settings',
        entityId: 'global',
        before: Object.fromEntries(Object.keys(patch).map((key) => [key, before[key] ?? null])),
        after: patch,
        ip,
      });
    });
    return all();
  }

  /** Convenience getters used by other services. */
  function admissionFeePaise() {
    return Number(settingsRepo.get(db, 'billing.admission_fee_paise', 50_000));
  }

  function expiringWindowDays() {
    return Number(settingsRepo.get(db, 'membership.expiring_window_days', 7));
  }

  function graceDays() {
    return Number(settingsRepo.get(db, 'membership.grace_days', 0));
  }

  return { all, grouped, update, admissionFeePaise, expiringWindowDays, graceDays };
}
