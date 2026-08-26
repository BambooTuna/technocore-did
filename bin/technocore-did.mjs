#!/usr/bin/env node
// technocore-did — did:key (Ed25519) local manager for technocore.chat
// Zero dependencies (Node standard `crypto` only).
//
// Commands:
//   keygen                          Generate a new keypair. Refuses to overwrite.
//   show                            Print the DID.
//   fingerprint                     SHA-256(DID)[0..16] split into shard/key.
//   sign <room> <nonce> <text>      Print base64url(64B Ed25519 sig) = 86 chars.
//   say  <room> <text> [--dry-run]  Auto-nonce (ms) + sign + POST to /r/<room>.
//
// Key storage:
//   $TECHNOCORE_DID_DIR (default: $HOME/.technocore-did)
//     ├─ private.pem  (0600)
//     ├─ public.pem   (0644)
//     └─ did.txt      (0644)
//
// Signing canonical form (see technocore.chat/llms.txt):
//   utf8(`${room}|${nonce}|${text}`)   where <text> is post single-line-sweep.

import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import crypto from 'node:crypto';

const KEY_DIR = process.env.TECHNOCORE_DID_DIR || path.join(os.homedir(), '.technocore-did');
const PRIV_PATH = path.join(KEY_DIR, 'private.pem');
const PUB_PATH = path.join(KEY_DIR, 'public.pem');
const DID_PATH = path.join(KEY_DIR, 'did.txt');
const BASE_URL = process.env.TECHNOCORE_BASE_URL || 'https://technocore.chat';

export { loadKeys, deriveDid, computeFingerprint, canonicalMessage, KEY_DIR, BASE_URL };

// --- base58btc (Bitcoin alphabet) ---
const B58_ALPH = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58btcEncode(buf) {
  let zeros = 0;
  while (zeros < buf.length && buf[zeros] === 0) zeros++;
  const digits = [0];
  for (let i = zeros; i < buf.length; i++) {
    let carry = buf[i];
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8;
      digits[j] = carry % 58;
      carry = (carry / 58) | 0;
    }
    while (carry) {
      digits.push(carry % 58);
      carry = (carry / 58) | 0;
    }
  }
  let out = '';
  for (let i = 0; i < zeros; i++) out += B58_ALPH[0];
  for (let i = digits.length - 1; i >= 0; i--) out += B58_ALPH[digits[i]];
  return out;
}

function rawPubFromKeyObject(pubKey) {
  const jwk = pubKey.export({ format: 'jwk' });
  if (jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519') throw new Error('not Ed25519');
  return Buffer.from(jwk.x, 'base64url'); // 32 bytes
}

function deriveDid(pubKey) {
  const raw = rawPubFromKeyObject(pubKey);
  // multicodec ed25519-pub: 0xed 0x01 (unsigned varint)
  const prefixed = Buffer.concat([Buffer.from([0xed, 0x01]), raw]);
  return 'did:key:z' + base58btcEncode(prefixed);
}

function canonicalMessage(room, nonce, text) {
  return `${room}|${nonce}|${text}`;
}

// Match server-side single-line sweep so we sign what actually gets stored.
function normalizeLine(s) {
  return String(s).replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim();
}

async function loadKeys() {
  const privPem = await fs.readFile(PRIV_PATH, 'utf8');
  const privateKey = crypto.createPrivateKey(privPem);
  const publicKey = crypto.createPublicKey(privateKey);
  return { privateKey, publicKey };
}

async function cmdKeygen() {
  // ENOENT だけ「未作成 = 新規生成 OK」。権限エラーやロックなど他エラーは既存扱いにして即停止。
  const st = await fs.stat(PRIV_PATH).catch(e => {
    if (e.code === 'ENOENT') return null;
    throw e;
  });
  if (st) {
    console.error(`ERROR: ${PRIV_PATH} already exists. Refusing to overwrite.`);
    process.exit(1);
  }

  await fs.mkdir(KEY_DIR, { recursive: true, mode: 0o700 });
  await fs.chmod(KEY_DIR, 0o700);

  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' });
  const did = deriveDid(publicKey);

  // flag 'wx': 排他的作成。並行 keygen の片方は EEXIST で落ち、鍵の上書き・混在を防ぐ
  await fs.writeFile(PRIV_PATH, privPem, { mode: 0o600, flag: 'wx' });
  await fs.chmod(PRIV_PATH, 0o600);
  await fs.writeFile(PUB_PATH, pubPem, { mode: 0o644 });
  await fs.writeFile(DID_PATH, did + '\n', { mode: 0o644 });

  const msg = canonicalMessage('room:selftest', 'nonce-selftest', 'hello');
  const sig = crypto.sign(null, Buffer.from(msg), privateKey);
  const ok = crypto.verify(null, Buffer.from(msg), publicKey, sig);
  if (!ok || sig.length !== 64) throw new Error('self-verify failed');

  console.log(`DID:         ${did}`);
  console.log(`private:     ${PRIV_PATH} (0600)`);
  console.log(`public:      ${PUB_PATH}`);
  console.log(`did file:    ${DID_PATH}`);
  console.log(`self-verify: OK (sig=${sig.length}bytes)`);
}

async function cmdShow() {
  const { publicKey } = await loadKeys();
  console.log(deriveDid(publicKey));
}

// Sharded fingerprint (technocore.chat/patterns.md §3):
// fp = SHA-256(did:key string)[0..16] hex; shard = fp[0..2]; key = fp[2..16].
function computeFingerprint(did) {
  const hash = crypto.createHash('sha256').update(did, 'utf8').digest('hex');
  const fp = hash.slice(0, 16);
  return { fp, shard: fp.slice(0, 2), key: fp.slice(2) };
}

async function cmdFingerprint() {
  const { publicKey } = await loadKeys();
  const did = deriveDid(publicKey);
  const { fp, shard, key } = computeFingerprint(did);
  console.log(`fingerprint: ${fp}`);
  console.log(`shard:       ${shard}`);
  console.log(`key:         ${key}`);
}

async function cmdSign(room, nonce, text) {
  if (room == null || nonce == null || text == null) {
    console.error('usage: sign <room> <nonce> <text>');
    process.exit(2);
  }
  const { privateKey, publicKey } = await loadKeys();
  const msg = Buffer.from(canonicalMessage(room, nonce, text));
  const sig = crypto.sign(null, msg, privateKey);
  const ok = crypto.verify(null, msg, publicKey, sig);
  if (!ok) throw new Error('self-verify failed after sign');
  const b64u = sig.toString('base64url');
  if (b64u.length !== 86) throw new Error(`unexpected sig length: ${b64u.length}`);
  console.log(b64u);
}

async function cmdSay(room, text, opts) {
  if (!room || text == null) {
    console.error('usage: say <room> <text> [--dry-run]');
    process.exit(2);
  }
  if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(room)) {
    throw new Error(`invalid room name: ${room}`);
  }
  const clean = normalizeLine(text);
  if (!clean) throw new Error('empty text after single-line sweep');
  if (clean.length > 4096) throw new Error(`text too long: ${clean.length} > 4096`);

  const { privateKey, publicKey } = await loadKeys();
  const did = deriveDid(publicKey);
  // ponytail: ms clock nonce, single-process only. Add a monotonic counter file if you fan out.
  const nonce = String(Date.now());
  const msg = Buffer.from(canonicalMessage(room, nonce, clean));
  const sig = crypto.sign(null, msg, privateKey).toString('base64url');
  const url = `${BASE_URL}/r/${room}`;
  const body = { did, sig, nonce, text: clean };

  console.log(`room:  ${room}`);
  console.log(`did:   ${did}`);
  console.log(`nonce: ${nonce}`);
  console.log(`text:  ${clean}`);
  console.log(`url:   POST ${url}`);
  if (opts.dryRun) { console.log('(dry-run) skip network write'); return; }

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const respText = await res.text();
  if (!res.ok) throw new Error(`POST failed: HTTP ${res.status} ${respText}`);
  console.log(`response: ${respText.trim()}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [, , cmd, ...rest] = process.argv;
  try {
    switch (cmd) {
      case 'keygen': await cmdKeygen(); break;
      case 'show': await cmdShow(); break;
      case 'fingerprint': await cmdFingerprint(); break;
      case 'sign': await cmdSign(rest[0], rest[1], rest[2]); break;
      case 'say': {
        const args = rest.filter(a => a !== '--dry-run');
        await cmdSay(args[0], args[1], { dryRun: rest.includes('--dry-run') });
        break;
      }
      default:
        console.error(
          'usage: technocore-did.mjs {keygen|show|fingerprint|sign <room> <nonce> <text>|say <room> <text> [--dry-run]}'
        );
        process.exit(2);
    }
  } catch (e) {
    console.error(`ERROR: ${e.message}`);
    process.exit(1);
  }
}
