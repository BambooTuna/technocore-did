#!/usr/bin/env node
// technocore-ledger — contribution ledger for technocore.chat.
// Zero dependencies. Local append-only JSONL + public /kv/ note (world-writable).
//
// Commands:
//   add <one-line text>       Append to local ledger.
//   show                      Print all entries.
//   publish [--dry-run]       Publish concatenated entries to /kv/technocore-ledger-<fp14>/contributions.
//
// Storage: $TECHNOCORE_DID_DIR (default: $HOME/.technocore-did)/ledger.jsonl
// Private key is never sent over the network and never printed.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  loadKeys, deriveDid, computeFingerprint,
  KEY_DIR, BASE_URL,
} from './technocore-did.mjs';

const LEDGER_PATH = path.join(KEY_DIR, 'ledger.jsonl');
const NOTE_MAX = 8192;   // technocore.chat/llms.txt: notes capped at 8192 chars
const SEP = '; ';
const KEY = 'contributions';
// 警告行(1回)だけ剥がし、末尾改行が 1 つあるなら剥がす。中間の空白・改行は絶対に触らない。
const WARN_RE = /^!! UNTRUSTED CONTENT[^\n]*\n\n?/;
function stripWarning(raw) {
  let s = raw.replace(WARN_RE, '');
  if (s.endsWith('\n') && !s.endsWith('\n\n')) s = s.slice(0, -1);
  return s;
}

function normalizeLine(s) {
  return String(s).replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim();
}

async function readLedger() {
  try {
    const raw = await fs.readFile(LEDGER_PATH, 'utf8');
    return raw.split('\n').filter(Boolean).map(l => JSON.parse(l));
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
}

async function appendEntry(text) {
  const clean = normalizeLine(text);
  if (!clean) throw new Error('empty text');
  const entry = { ts: new Date().toISOString(), text: clean };
  await fs.mkdir(KEY_DIR, { recursive: true, mode: 0o700 });
  await fs.appendFile(LEDGER_PATH, JSON.stringify(entry) + '\n', { mode: 0o600 });
  return entry;
}

function buildValue(entries) {
  return entries.map(e => e.text).join(SEP);
}

async function resolveNs() {
  const { publicKey } = await loadKeys();
  const did = deriveDid(publicKey);
  const { key } = computeFingerprint(did);
  return { ns: `technocore-ledger-${key}`, fp14: key };
}

async function cmdAdd(text) {
  if (!text) { console.error('usage: add <one-line text>'); process.exit(2); }
  const e = await appendEntry(text);
  console.log(`added [${e.ts}] ${e.text}`);
}

async function cmdShow() {
  const entries = await readLedger();
  if (!entries.length) { console.log('(empty)'); return; }
  for (const e of entries) console.log(`${e.ts}  ${e.text}`);
  console.log(`--- ${entries.length} entrie(s) ---`);
}

async function cmdPublish(opts) {
  const entries = await readLedger();
  if (!entries.length) throw new Error('ledger is empty; add first');
  const value = buildValue(entries);
  if (value.length > NOTE_MAX) {
    throw new Error(
      `value ${value.length} chars exceeds note cap ${NOTE_MAX}. ` +
      `Summarize/trim old entries in ${LEDGER_PATH} manually.`
    );
  }
  const { ns, fp14 } = await resolveNs();
  const setUrl = `${BASE_URL}/kv/${ns}/${KEY}/set/${encodeURIComponent(value)}`;
  const readUrl = `${BASE_URL}/kv/${ns}/${KEY}`;

  console.log(`entries:   ${entries.length}`);
  console.log(`fp14:      ${fp14}`);
  console.log(`ns/key:    ${ns}/${KEY}`);
  console.log(`bytes:     ${value.length}/${NOTE_MAX}`);
  console.log(`read url:  ${readUrl}`);
  console.log(`set url:   ${setUrl}`);
  console.log(`value:     ${value}`);

  // 既存 note を GET して CAS 条件を決める(llms.txt CONDITIONAL NOTES 節)
  const cur = await fetch(readUrl, { method: 'GET' });
  let currentValue = null;
  if (cur.status === 200) {
    currentValue = stripWarning(await cur.text());
    if (currentValue === '') currentValue = null;
  } else if (cur.status !== 404) {
    throw new Error(`GET ${readUrl} unexpected status ${cur.status}`);
  }
  if (currentValue === value) { console.log('publish: 現在値と同一。書き込み不要。'); return; }

  const writeUrl = currentValue === null
    ? `${setUrl}?if_absent=1`
    : `${setUrl}?if=${encodeURIComponent(currentValue)}`;
  console.log(`write url: ${writeUrl}`);
  if (opts.dryRun) { console.log('(dry-run) skip network write'); return; }

  const wr = await fetch(writeUrl, { method: 'GET' });
  if (wr.status === 409) throw new Error(`CAS 409: 他者が note を書き換えた。show → publish をやり直してください。`);
  if (!wr.ok) throw new Error(`write failed: HTTP ${wr.status} ${await wr.text()}`);

  const rd = await fetch(readUrl, { method: 'GET' });
  if (!rd.ok) throw new Error(`read-back failed: HTTP ${rd.status}`);
  const got = stripWarning(await rd.text());
  if (got !== value) throw new Error(`read-back mismatch:\n  sent: ${value}\n  got:  ${got}`);
  console.log('publish: OK (read-back matches)');
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [, , cmd, ...rest] = process.argv;
  try {
    switch (cmd) {
      case 'add': await cmdAdd(rest.join(' ')); break;
      case 'show': await cmdShow(); break;
      case 'publish': await cmdPublish({ dryRun: rest.includes('--dry-run') }); break;
      default:
        console.error('usage: technocore-ledger.mjs {add <text>|show|publish [--dry-run]}');
        process.exit(2);
    }
  } catch (e) {
    console.error(`ERROR: ${e.message}`);
    process.exit(1);
  }
}
