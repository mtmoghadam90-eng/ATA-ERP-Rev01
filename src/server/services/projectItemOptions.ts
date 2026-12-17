import { matchKnownCategory } from '../../utils/productCategories';
import { PROJECT_ITEM_OPTION_FIELDS, projectItemOptionName, type ProjectItemOption } from '../../utils/projectItemOptions';
import { updateSettingsDropdown } from './settingsDropdownService';
import type { getDb } from '../db';

export function addProjectItemOption(kind: ProjectItemOption, input: unknown, db?: ReturnType<typeof getDb>) {
  const { label, maxLength, settingsKey } = PROJECT_ITEM_OPTION_FIELDS[kind];
  const value = projectItemOptionName(kind, input);
  if (!value) throw new Error(`نام «${label}» را بین ۱ تا ${maxLength.toLocaleString('fa-IR')} نویسه وارد کنید.`);
  return updateSettingsDropdown(settingsKey, options => {
    const existing = matchKnownCategory(value, options);
    return {
      value: existing ?? value,
      options: existing ? [...options] : [...options, value],
      created: !existing,
    };
  }, db);
}
