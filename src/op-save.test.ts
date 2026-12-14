// ABOUTME: Tests for planning a save_secret write into 1Password (create, edit, or refuse).
// ABOUTME: Covers field typing, category choice, and the no-silent-overwrite rule.

import { describe, it, expect } from 'vitest';

import { planSecretSave, SaveSecretPlan } from './op-save.js';

function argsOf(plan: SaveSecretPlan): string[] {
  if (plan.action !== 'create' && plan.action !== 'edit') {
    throw new Error(`expected a write, got ${plan.action}`);
  }
  return plan.args;
}

function reasonOf(plan: SaveSecretPlan): string {
  if (plan.action !== 'refuse')
    throw new Error(`expected refuse, got ${plan.action}`);
  return plan.reason;
}

const vault = 'Homelab Agents';

describe('planSecretSave', () => {
  it('creates an API Credential item when there is no username', () => {
    const plan = planSecretSave(null, {
      vault,
      title: 'Cantinarr API',
      value: 'abc',
    });
    expect(plan).toEqual({
      action: 'create',
      field: 'credential',
      args: [
        'item',
        'create',
        '--vault',
        vault,
        '--category',
        'API Credential',
        '--title',
        'Cantinarr API',
        'credential=abc',
        '--format',
        'json',
      ],
    });
  });

  it('creates a Login item when a username is given', () => {
    const plan = planSecretSave(null, {
      vault,
      title: 'Cantinarr',
      value: 'pw',
      username: 'dylanr',
    });
    expect(plan.action).toBe('create');
    expect(plan.field).toBe('password');
    expect(argsOf(plan)).toContain('Login');
    expect(argsOf(plan)).toContain('password=pw');
    expect(argsOf(plan)).toContain('username=dylanr');
  });

  it('types a new custom field as concealed', () => {
    const plan = planSecretSave(null, {
      vault,
      title: 'Thing',
      field: 'token',
      value: 't',
    });
    expect(argsOf(plan)).toContain('token[password]=t');
  });

  it('escapes dots, equals signs and backslashes in the field label', () => {
    const plan = planSecretSave(null, {
      vault,
      title: 'Thing',
      field: 'a.b=c\\d',
      value: 'v',
    });
    expect(argsOf(plan)).toContain('a\\.b\\=c\\\\d[password]=v');
  });

  it('adds a missing field to an existing item', () => {
    const plan = planSecretSave(
      { id: 'abc123', category: 'LOGIN', fields: [] },
      { vault, title: 'Proxmox', field: 'api token', value: 'x' },
    );
    expect(plan).toEqual({
      action: 'edit',
      field: 'api token',
      args: [
        'item',
        'edit',
        'abc123',
        '--vault',
        vault,
        'api token[password]=x',
      ],
    });
  });

  it('fills an empty existing field without asking for overwrite', () => {
    const plan = planSecretSave(
      {
        id: 'abc123',
        category: 'LOGIN',
        fields: [{ label: 'password', type: 'CONCEALED', value: '' }],
      },
      { vault, title: 'Cantinarr', value: 'new' },
    );
    expect(plan.action).toBe('edit');
    expect(argsOf(plan)).toContain('password=new');
  });

  it('refuses to replace a different stored value without overwrite', () => {
    const plan = planSecretSave(
      {
        id: 'abc123',
        category: 'LOGIN',
        fields: [{ label: 'password', type: 'CONCEALED', value: 'old' }],
      },
      { vault, title: 'Proxmox', value: 'new' },
    );
    expect(plan.action).toBe('refuse');
    expect(reasonOf(plan)).toContain('overwrite');
  });

  it('replaces a stored value when overwrite is set', () => {
    const plan = planSecretSave(
      {
        id: 'abc123',
        category: 'LOGIN',
        fields: [{ label: 'password', type: 'CONCEALED', value: 'old' }],
      },
      { vault, title: 'Proxmox', value: 'new', overwrite: true },
    );
    expect(plan.action).toBe('edit');
    expect(argsOf(plan)).toContain('password=new');
  });

  it('does nothing when the stored value already matches', () => {
    const plan = planSecretSave(
      {
        id: 'abc123',
        category: 'API_CREDENTIAL',
        fields: [{ label: 'credential', type: 'CONCEALED', value: 'same' }],
      },
      { vault, title: 'Netlify', value: 'same' },
    );
    expect(plan.action).toBe('unchanged');
  });

  it('defaults the field from the existing item category', () => {
    const plan = planSecretSave(
      { id: 'abc123', category: 'API_CREDENTIAL', fields: [] },
      { vault, title: 'NextDNS', value: 'k' },
    );
    expect(plan.field).toBe('credential');
    expect(argsOf(plan)).toContain('credential=k');
  });
});
