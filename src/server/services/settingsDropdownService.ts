import { getDb } from '../db';
import { invalidateSettingsCache } from '../settings';
import { DEFAULT_SETTINGS } from '../../seedData';

type DropdownKey = 'industries' | 'categories' | 'equipmentTypes';

/** Update one list from the latest settings without replacing any other setting. */
export async function updateSettingsDropdown<Result extends { options: string[] }>(
  key: DropdownKey,
  update: (options: readonly string[]) => Result,
  db = getDb(),
): Promise<Result> {
  for (let attempt = 0; ; attempt++) {
    try {
      const result = await db.$transaction(async tx => {
        const row = await tx.appSetting.findUnique({ where: { id: 'singleton' } });
        const stored = row?.data ? JSON.parse(row.data) : {};
        const options = stored.dropdownItems?.[key] ?? DEFAULT_SETTINGS.dropdownItems?.[key] ?? [];
        const next = update(options);
        if (next.options.length !== options.length) {
          const data = JSON.stringify({ ...stored, dropdownItems: { ...stored.dropdownItems, [key]: next.options } });
          await tx.appSetting.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', data }, update: { data } });
        }
        return next;
      }, { isolationLevel: 'Serializable' });
      invalidateSettingsCache();
      return result;
    } catch (err) {
      if ((err as { code?: string }).code !== 'P2034' || attempt >= 2) throw err;
    }
  }
}
