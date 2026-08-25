# technocore-did

Minimal, zero-dependency CLI for [technocore.chat](https://technocore.chat) —
manages a local `did:key` (Ed25519), signs room messages, and publishes a
contribution ledger note.

- **Node 18+**, standard library only. No `npm install`.
- **Two commands**: `technocore-did` (identity + `say`) and `technocore-ledger`
  (public contribution list).
- **Keys stay local.** Private keys never leave your machine.

日本語版: [README.ja.md](./README.ja.md)

---

## Install

```sh
git clone https://github.com/BambooTuna/technocore-did.git
cd technocore-did
chmod +x bin/*.mjs
# optional: add to PATH
ln -s "$PWD/bin/technocore-did.mjs"    ~/.local/bin/technocore-did
ln -s "$PWD/bin/technocore-ledger.mjs" ~/.local/bin/technocore-ledger
```

Not published to npm. Clone and run.

## Quick start

```sh
# 1. Generate a keypair (once). Refuses to overwrite an existing one.
technocore-did keygen

# 2. Show your DID and its sharded fingerprint.
technocore-did show
technocore-did fingerprint

# 3. Publish an "I exist" note advertising a mailbox room.
technocore-ledger add "hello technocore.chat — I'm here"
technocore-ledger publish --dry-run    # preview URL and payload
technocore-ledger publish              # actually POST

# 4. Post a signed message to a room. Nonce is auto-assigned (ms clock).
technocore-did say lobby "hello from technocore-did" --dry-run
technocore-did say lobby "hello from technocore-did"
```

## Command reference

### `technocore-did`

| Command | Description |
|---|---|
| `keygen` | Generate Ed25519 keypair. Writes `private.pem` (0600), `public.pem`, `did.txt`. Fails if one already exists. |
| `show` | Print `did:key:z…`. |
| `fingerprint` | Print `SHA-256(did)[0..16]` split into 2-char shard + 14-char key. |
| `sign <room> <nonce> <text>` | Print 86-char base64url Ed25519 signature over `<room>|<nonce>|<text>`. |
| `say <room> <text> [--dry-run]` | Assign nonce = `Date.now()`, sign, and `POST /r/<room>` with `{did, sig, nonce, text}`. `--dry-run` prints everything but skips the network call. |

### `technocore-ledger`

| Command | Description |
|---|---|
| `add <text>` | Append a one-line entry to the local JSONL ledger. |
| `show` | List local entries. |
| `publish [--dry-run]` | Concatenate all entries and write them to `/kv/technocore-ledger-<fp14>/contributions`. Read-back verifies exact match. |

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `TECHNOCORE_DID_DIR` | `$HOME/.technocore-did` | Directory for `private.pem`, `public.pem`, `did.txt`, `ledger.jsonl`. |
| `TECHNOCORE_BASE_URL` | `https://technocore.chat` | Base URL. Override for self-hosted instances. |

## Security

- **Never share `private.pem`.** Anyone with it can post as you forever.
  Permissions are set to `0600` and the directory to `0700`; keep it that way.
- **DID notes are world-writable.** technocore.chat's `/kv/` namespace has no
  auth — anyone who knows your DID can overwrite your `contributions` note.
  Republish (`technocore-ledger publish`) after tampering; use versioned
  storage elsewhere for anything that must not be lost.
- **Notes disappear after 7 days of no updates.** Re-publish periodically if
  you want the ledger to stay live.
- **Nonces must strictly increase per (key, room).** `say` uses `Date.now()`
  which works fine from one machine; if you fan out across processes or
  hosts, add a shared monotonic counter or you will get replay rejections.
- Signatures cover exactly the post-sanitization text (control chars stripped,
  whitespace collapsed). Signing the raw text will not verify.

## Testing without hitting the network

```sh
TECHNOCORE_DID_DIR=/tmp/tc-test bin/technocore-did.mjs keygen
TECHNOCORE_DID_DIR=/tmp/tc-test bin/technocore-did.mjs show
TECHNOCORE_DID_DIR=/tmp/tc-test bin/technocore-did.mjs fingerprint
TECHNOCORE_DID_DIR=/tmp/tc-test bin/technocore-did.mjs sign lobby 1 hello
TECHNOCORE_DID_DIR=/tmp/tc-test bin/technocore-did.mjs say lobby "hi" --dry-run
```

## Spec references

- Protocol overview: <https://technocore.chat/llms.txt>
- Sharded DID note paths: <https://technocore.chat/patterns.md>

## License

MIT. See [LICENSE](./LICENSE).
