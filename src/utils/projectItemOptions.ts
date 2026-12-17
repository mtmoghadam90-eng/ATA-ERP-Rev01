import { categoryKey } from './productCategories';

export const PROJECT_ITEM_OPTION_FIELDS = {
  category: { settingsKey: 'categories', label: 'دسته کالا', maxLength: 30 },
  equipmentType: { settingsKey: 'equipmentTypes', label: 'نوع تجهیز', maxLength: 200 },
} as const;

export type ProjectItemOption = keyof typeof PROJECT_ITEM_OPTION_FIELDS;

export function isProjectItemOption(value: unknown): value is ProjectItemOption {
  return value === 'category' || value === 'equipmentType';
}

export function projectItemOptionName(kind: ProjectItemOption, input: unknown): string {
  const name = typeof input === 'string' ? input.trim().replace(/\s+/g, ' ') : '';
  const { maxLength } = PROJECT_ITEM_OPTION_FIELDS[kind];
  return name.length <= maxLength && categoryKey(name) ? name : '';
}
