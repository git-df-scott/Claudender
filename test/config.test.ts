import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';

import { expandHome, resolveDbPath, resolveTimezone } from '../src/config.js';

describe('resolveDbPath', () => {
  it('uses CLAUDENDER_DB_PATH when set', () => {
    const p = resolveDbPath({ CLAUDENDER_DB_PATH: 'C:\\data\\facts.db' });
    assert.equal(p, 'C:\\data\\facts.db');
  });

  it('trims whitespace from the env value', () => {
    const p = resolveDbPath({ CLAUDENDER_DB_PATH: '  C:\\data\\facts.db  ' });
    assert.equal(p, 'C:\\data\\facts.db');
  });

  it('falls back to ~/.claudender/claudender.db when env is absent', () => {
    const p = resolveDbPath({});
    assert.equal(p, path.join(os.homedir(), '.claudender', 'claudender.db'));
  });

  it('falls back when env is set but empty/blank', () => {
    const p = resolveDbPath({ CLAUDENDER_DB_PATH: '   ' });
    assert.equal(p, path.join(os.homedir(), '.claudender', 'claudender.db'));
  });

  it('expands a leading ~ in the env value', () => {
    const p = resolveDbPath({ CLAUDENDER_DB_PATH: '~/custom/facts.db' });
    assert.equal(p, path.join(os.homedir(), 'custom', 'facts.db'));
  });
});

describe('expandHome', () => {
  it('expands bare ~', () => {
    assert.equal(expandHome('~'), os.homedir());
  });

  it('expands ~/ and ~\\ prefixes', () => {
    assert.equal(expandHome('~/x/y.db'), path.join(os.homedir(), 'x', 'y.db'));
    assert.equal(expandHome('~\\x\\y.db'), path.join(os.homedir(), 'x', 'y.db'));
  });

  it('leaves non-~ paths alone', () => {
    assert.equal(expandHome('/opt/data/~x.db'), '/opt/data/~x.db');
  });
});

describe('resolveTimezone', () => {
  it('uses CLAUDENDER_TIMEZONE when set', () => {
    assert.equal(resolveTimezone({ CLAUDENDER_TIMEZONE: 'Asia/Tokyo' }), 'Asia/Tokyo');
  });

  it('trims whitespace', () => {
    assert.equal(resolveTimezone({ CLAUDENDER_TIMEZONE: ' Europe/Dublin ' }), 'Europe/Dublin');
  });

  it('falls back to the system IANA timezone when absent or blank', () => {
    const system = Intl.DateTimeFormat().resolvedOptions().timeZone;
    assert.equal(resolveTimezone({}), system);
    assert.equal(resolveTimezone({ CLAUDENDER_TIMEZONE: '' }), system);
  });
});
