// ABOUTME: Tests for draining follow-up chat messages from the container's IPC input directory.
// ABOUTME: Scheduled-task containers must leave chat messages for the group's own conversation.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { drainIpcInput } from '../src/ipc-input.js';

let dir: string;

function writeMessage(name: string, text: string): void {
  fs.writeFileSync(
    path.join(dir, name),
    JSON.stringify({ type: 'message', text }),
  );
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipc-input-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('drainIpcInput', () => {
  it('returns messages in filename order and removes the files', () => {
    writeMessage('2-b.json', 'second');
    writeMessage('1-a.json', 'first');

    expect(drainIpcInput(dir, { isScheduledTask: false })).toEqual([
      'first',
      'second',
    ]);
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('leaves chat messages untouched in a scheduled-task container', () => {
    writeMessage('1-a.json', 'how should I log in?');

    expect(drainIpcInput(dir, { isScheduledTask: true })).toEqual([]);
    expect(fs.readdirSync(dir)).toEqual(['1-a.json']);
  });

  it('drops unreadable files so they cannot block the queue', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    fs.writeFileSync(path.join(dir, '1-bad.json'), '{not json');
    writeMessage('2-ok.json', 'ok');

    expect(drainIpcInput(dir, { isScheduledTask: false })).toEqual(['ok']);
    expect(fs.readdirSync(dir)).toEqual([]);
    expect(logged).toHaveBeenCalledWith(
      expect.stringContaining('Failed to process input file 1-bad.json'),
    );
    logged.mockRestore();
  });
});
