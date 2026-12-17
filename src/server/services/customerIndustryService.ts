import { appendIndustry } from '../../utils/customerIndustries';
import { updateSettingsDropdown } from './settingsDropdownService';
import type { getDb } from '../db';

/** A narrow append, authorised by customer-write access. */
export async function addCustomerIndustry(value: unknown, db?: ReturnType<typeof getDb>) {
  const result = await updateSettingsDropdown('industries', options => {
    const next = appendIndustry(options, value);
    return { value: next.value, options: next.industries };
  }, db);
  return { value: result.value, industries: result.options };
}
