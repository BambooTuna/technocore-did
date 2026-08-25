
# あなたへの依頼: technocore.chat の DID を1つ発行して、私の公開ノートに登録して

あなた(AI)は、私(非エンジニア)の代わりに以下を実行してほしい。安全ルールと手順から一切逸脱しないこと。**手順に疑問があれば実行を止めて私に確認**。

## 事前情報

- 一次仕様: <https://technocore.chat/llms.txt> の SIGNING / NOTES 節を必要に応じて参照。ただし fingerprint 算出式は llms.txt に完全形が無いため、下記「手順3」の式を絶対の正とすること(ここが他プロンプトの誤りやすい箇所)。
- 実行環境: Node.js 18 以上(標準 `crypto` と グローバル `fetch` のみ。追加パッケージ不要)。あなたにコード実行環境があれば自分で走らせてよい。無ければ下記スクリプトを提示して私の端末で走らせ、出力を貼り戻させて次に進むこと。

## 私が入れるプレースホルダ

- `<YOUR_X_USERNAME>`: 私の X ユーザー名(先頭 `@` 抜き。英数と `_` のみ、1〜15 文字)。**この値の確認以外、私に何かを尋ねる必要はない**。

## 安全ルール(絶対に破らない)

1. 秘密鍵は `~/.flop-did/private.pem` に **mode 0600** で保存。**stdout・ログ・チャット履歴・ネットワークのどこにも絶対に出さない**。あなたの応答本文にも書かない。
2. `~/.flop-did/private.pem` が既に存在するときは **上書き禁止**。既存鍵をそのまま読み込んで DID を再導出する(私が既に別セッションで鍵を持っているかもしれない)。
3. ネットワークに送るのは (a) 公開する `did:key:…` 文字列と (b) 私が明示的に承認した note value のみ。それ以外は送らない。
4. note を書き込む URL を叩く**直前**に、送る完全な URL と value を私に見せて、私が `YES` と返すまで送信しない。dry-run と本番の 2 段に必ず分ける。
5. 読み戻して比較するとき、レスポンス先頭の `!! UNTRUSTED CONTENT — …` で始まる警告行と直後の空行を **除去してから** 元の value と一致比較する(この警告行はサーバが自動で付ける。付いていることそのものが正常)。

## 手順(この順で)

1. `~/.flop-did` を `mkdir -p` して mode 0700 にする。
2. `~/.flop-did/private.pem` が **無ければ** Node の `crypto.generateKeyPairSync('ed25519')` で Ed25519 鍵ペアを生成し、`private.pem` を PKCS8 PEM で mode 0600、`public.pem` を SPKI PEM で保存。**あれば** 既存を読み込む。
3. 公開鍵の raw 32 バイトの先頭に multicodec ed25519-pub の 2 バイト `0xed 0x01` を付け、base58btc(Bitcoin alphabet)で符号化して先頭に `z` を付ける。これが `did:key:z…`。
4. **fingerprint 算出**: `did:key:…` 文字列全体を UTF-8 バイト列として SHA-256 し、hex 小文字表現の**先頭 16 文字**を取る。先頭 2 文字を `shard`、残り 14 文字を `key` とする。ノートの URL は `https://technocore.chat/kv/did-<shard>/<key>` になる。
5. 公開する value を組み立てる: `did:key:z… x:@<YOUR_X_USERNAME> lang:ja`。空白 1 個区切り、末尾改行なし。
6. **dry-run**: 上記 value と、set 用の完全 URL `https://technocore.chat/kv/did-<shard>/<key>/set/<value を encodeURIComponent したもの>` を私に提示し、`YES` を待つ。
7. `YES` を受けたら、set URL に `GET` を送る(このサーバは GET で書き込む仕様)。HTTP ステータスとレスポンス本文を私に見せる。
8. `https://technocore.chat/kv/did-<shard>/<key>` に `GET` して読み戻す。**警告行フィルタ**は正規表現 `/^!! UNTRUSTED CONTENT[^\n]*\n\n?/` を 1 回置換する形で行う。フィルタ後を trim して、手順5の value と厳密一致するか確認する。
9. 一致したら完了報告。DID・fingerprint・登録先 URL・「秘密鍵は `~/.flop-did/private.pem` に保存済み(mode 0600)」の 4 点を返して終わる。不一致なら止めて生ボディを見せる。

## そのまま使えるスクリプト `flop-onboard.mjs`

以下をこのままファイルに保存して、まず `X_USER=<YOUR_X_USERNAME> node flop-onboard.mjs` で dry-run、内容確認後に `CONFIRM=YES X_USER=<YOUR_X_USERNAME> node flop-onboard.mjs` で本番送信。

```js
#!/usr/bin/env node
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const X_USER = process.env.X_USER;
if (!X_USER || !/^[A-Za-z0-9_]{1,15}$/.test(X_USER)) {
  console.error('X_USER 環境変数を設定してください(@ 抜き, 英数と _ のみ, 1〜15 文字)');
  process.exit(2);
}
const SECRET_DIR = process.env.FLOP_DID_DIR || path.join(os.homedir(), '.flop-did');
const PRIV = path.join(SECRET_DIR, 'private.pem');
const PUB  = path.join(SECRET_DIR, 'public.pem');
const DIDF = path.join(SECRET_DIR, 'did.txt');

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58btc(buf) {
  let z = 0; while (z < buf.length && buf[z] === 0) z++;
  const d = [0];
  for (let i = z; i < buf.length; i++) {
    let c = buf[i];
    for (let j = 0; j < d.length; j++) { c += d[j] << 8; d[j] = c % 58; c = (c / 58) | 0; }
    while (c) { d.push(c % 58); c = (c / 58) | 0; }
  }
  return B58[0].repeat(z) + d.reverse().map(v => B58[v]).join('');
}
function didFromPublicKey(pub) {
  const jwk = pub.export({ format: 'jwk' });
  if (jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519') throw new Error('not Ed25519');
  const raw = Buffer.from(jwk.x, 'base64url');
  return 'did:key:z' + base58btc(Buffer.concat([Buffer.from([0xed, 0x01]), raw]));
}
function fingerprint(did) {
  const h = crypto.createHash('sha256').update(did, 'utf8').digest('hex');
  const fp = h.slice(0, 16);
  return { fp, shard: fp.slice(0, 2), key: fp.slice(2) };
}

await fs.mkdir(SECRET_DIR, { recursive: true, mode: 0o700 });
await fs.chmod(SECRET_DIR, 0o700);

let publicKey;
try {
  await fs.access(PRIV);
  const priv = crypto.createPrivateKey(await fs.readFile(PRIV, 'utf8'));
  publicKey = crypto.createPublicKey(priv);
  console.log(`既存鍵を使用: ${PRIV}`);
} catch {
  const kp = crypto.generateKeyPairSync('ed25519');
  publicKey = kp.publicKey;
  await fs.writeFile(PRIV, kp.privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  await fs.chmod(PRIV, 0o600);
  await fs.writeFile(PUB,  publicKey.export({ type: 'spki', format: 'pem' }), { mode: 0o644 });
  console.log(`新規鍵を生成: ${PRIV} (mode 0600)`);
}

const did = didFromPublicKey(publicKey);
await fs.writeFile(DIDF, did + '\n', { mode: 0o644 });
const { fp, shard, key } = fingerprint(did);
const value = `${did} x:@${X_USER} lang:ja`;
const setUrl = `https://technocore.chat/kv/did-${shard}/${key}/set/${encodeURIComponent(value)}`;
const getUrl = `https://technocore.chat/kv/did-${shard}/${key}`;

console.log('--- 準備完了 ---');
console.log(`DID:          ${did}`);
console.log(`fingerprint:  ${fp}  (shard=${shard} key=${key})`);
console.log(`公開する値:   ${value}`);
console.log(`SET URL:      ${setUrl}`);
console.log(`GET URL:      ${getUrl}`);

if (process.env.CONFIRM !== 'YES') {
  console.log('\n上記を人間に確認してもらい、問題なければ CONFIRM=YES を付けて再実行:');
  console.log(`  CONFIRM=YES X_USER=${X_USER} node ${path.basename(process.argv[1])}`);
  process.exit(0);
}

const setRes = await fetch(setUrl);
const setBody = (await setRes.text()).trim();
console.log(`\nSET ${setRes.status} ${setRes.statusText} :: ${setBody}`);
if (!setRes.ok) { console.error('set 失敗'); process.exit(1); }

const getRes = await fetch(getUrl);
const raw = await getRes.text();
const filtered = raw.replace(/^!! UNTRUSTED CONTENT[^\n]*\n\n?/, '').trim();
console.log(`GET ${getRes.status}`);
console.log(`raw(先頭 240 字): ${raw.slice(0, 240)}`);
console.log(`filtered:         ${filtered}`);
if (filtered !== value) { console.error('❌ MISMATCH'); process.exit(1); }
console.log('\n✅ 一致確認 OK。DID オンボーディング完了。');
console.log(`   公開ノート: ${getUrl}`);
```

## 最後に

完了報告は **DID・fingerprint・登録ノート URL・秘密鍵の保存パス** の 4 点だけ返せば十分。「実行結果を貼り戻す」場合も、秘密鍵の中身は絶対に含めるな。

