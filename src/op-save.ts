// ABOUTME: Plans a save_secret write into 1Password: create an item, edit a field, or refuse.
// ABOUTME: Pure argument building for `op item create/edit`; the IPC handler runs the plan.

import type { OpField } from './op-secrets.js';

export interface SaveSecretRequest {
  vault: string;
  title: string;
  value: string;
  /** Defaults to the category's secret field: `password` (Login) or `credential`. */
  field?: string;
  username?: string;
  /** Required to replace a different value already stored in the field. */
  overwrite?: boolean;
}

export interface ExistingItem {
  id: string;
  /** 1Password category as `op item get` reports it, e.g. LOGIN, API_CREDENTIAL. */
  category: string;
  fields: OpField[];
}

export type SaveSecretPlan =
  | { action: 'create' | 'edit'; field: string; args: string[] }
  | { action: 'unchanged'; field: string }
  | { action: 'refuse'; field: string; reason: string };

// Fields the category defines itself. Assigning them needs no type; any other
// new field must be typed `[password]` or 1Password stores it as plain text.
const BUILT_IN_FIELDS: Record<string, string[]> = {
  LOGIN: ['username', 'password'],
  API_CREDENTIAL: ['username', 'credential'],
};

function defaultField(category: string): string {
  return category === 'LOGIN' ? 'password' : 'credential';
}

/** Escape a field label for an `op` assignment statement. */
function escapeLabel(label: string): string {
  return label.replace(/([\\.=])/g, '\\$1');
}

function assignment(
  field: string,
  value: string,
  category: string,
  existing: OpField[],
): string {
  const known =
    (BUILT_IN_FIELDS[category] ?? []).includes(field) ||
    existing.some((f) => f.label === field);
  return `${escapeLabel(field)}${known ? '' : '[password]'}=${value}`;
}

/**
 * Decide how to store a secret, given the item already in the vault (or null).
 *
 * A different value already in the field is refused unless `overwrite` is set,
 * so an agent cannot silently replace a working credential with a guess.
 */
export function planSecretSave(
  existing: ExistingItem | null,
  req: SaveSecretRequest,
): SaveSecretPlan {
  if (!existing) {
    const category = req.username ? 'LOGIN' : 'API_CREDENTIAL';
    const field = req.field || defaultField(category);
    const args = [
      'item',
      'create',
      '--vault',
      req.vault,
      '--category',
      category === 'LOGIN' ? 'Login' : 'API Credential',
      '--title',
      req.title,
      assignment(field, req.value, category, []),
    ];
    if (req.username) args.push(`username=${req.username}`);
    args.push('--format', 'json');
    return { action: 'create', field, args };
  }

  const field = req.field || defaultField(existing.category);
  const current = existing.fields.find((f) => f.label === field)?.value;
  if (current === req.value) return { action: 'unchanged', field };
  if (current && !req.overwrite) {
    return {
      action: 'refuse',
      field,
      reason: `"${req.title}" already has a different value in "${field}". Pass overwrite: true only if you mean to replace it (1Password keeps the old value in the item's history).`,
    };
  }

  const args = [
    'item',
    'edit',
    existing.id,
    '--vault',
    req.vault,
    assignment(field, req.value, existing.category, existing.fields),
  ];
  if (req.username) args.push(`username=${req.username}`);
  return { action: 'edit', field, args };
}
