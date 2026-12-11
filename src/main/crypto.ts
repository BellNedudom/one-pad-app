// The encryption behind locked notes. No Electron code here, only Node's crypto.
//
// How a locked note is protected:
//  - Every locked note has its own random 256-bit key. The title, the text and all
//    old versions are encrypted with it (AES-256-GCM).
//  - The note key itself is never stored in the open. It is stored wrapped, once per
//    way of getting in:
//      code      key derived from the PIN/password with scrypt (slow on purpose)
//      recovery  sealed to the public half of the recovery key (X25519)
//      device    protected by the operating system (see device.ts)
//  - A locked folder has a key pair. Its private half is wrapped in the same three ways, and
//    the key of every note in it is sealed to the public half. So a note can be put into a
//    locked folder without the code, but only be read again with it.
//  - A wrong PIN cannot be told apart by looking at the file: unwrapping simply fails.

import {
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  scrypt,
  type KeyObject
} from 'crypto'

const NONCE = 12
const TAG = 16
export const KEY_BYTES = 32

/** scrypt settings for new locks: about 128 MB of memory and a few tenths of a second per guess. */
const SCRYPT = { N: 2 ** 17, r: 8, p: 1 }

export const newKey = (): Buffer => randomBytes(KEY_BYTES)
export const newCryptoId = (): string => randomBytes(16).toString('hex')

/** Encrypts to base64(nonce | ciphertext | tag). `context` must be the same when decrypting. */
export function encrypt(key: Buffer, plain: Buffer | string, context: string): string {
  const nonce = randomBytes(NONCE)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(context, 'utf8'))
  const body = Buffer.concat([typeof plain === 'string' ? cipher.update(plain, 'utf8') : cipher.update(plain), cipher.final()])
  return Buffer.concat([nonce, body, cipher.getAuthTag()]).toString('base64')
}

/** Throws if the key is wrong or the data was changed. */
export function decrypt(key: Buffer, box: string, context: string): Buffer {
  const raw = Buffer.from(box, 'base64')
  if (raw.length < NONCE + TAG) throw new Error('Damaged encrypted data')
  const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, NONCE), { authTagLength: TAG })
  decipher.setAAD(Buffer.from(context, 'utf8'))
  decipher.setAuthTag(raw.subarray(raw.length - TAG))
  return Buffer.concat([decipher.update(raw.subarray(NONCE, raw.length - TAG)), decipher.final()])
}

// ---------- PIN / password ----------

export interface CodeWrap {
  N: number
  r: number
  p: number
  salt: string
  box: string
}

function deriveFromCode(code: string, salt: Buffer, { N, r, p }: { N: number; r: number; p: number }): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(code.normalize('NFC'), salt, KEY_BYTES, { N, r, p, maxmem: 256 * N * r }, (err, key) => (err ? reject(err) : resolve(key)))
  )
}

export async function wrapWithCode(noteKey: Buffer, code: string, context: string): Promise<CodeWrap> {
  const salt = randomBytes(16)
  const kek = await deriveFromCode(code, salt, SCRYPT)
  const wrap = { ...SCRYPT, salt: salt.toString('base64'), box: encrypt(kek, noteKey, `${context}:code`) }
  kek.fill(0)
  return wrap
}

/** The note key, or null if the code is wrong. */
export async function unwrapWithCode(wrap: CodeWrap, code: string, context: string): Promise<Buffer | null> {
  // Refuse absurd settings from a tampered file instead of eating all memory.
  if (wrap.N > 2 ** 20 || wrap.r > 32 || wrap.p > 16) return null
  const kek = await deriveFromCode(code, Buffer.from(wrap.salt, 'base64'), wrap)
  try {
    return decrypt(kek, wrap.box, `${context}:code`)
  } catch {
    return null
  } finally {
    kek.fill(0)
  }
}

// ---------- recovery key ----------
//
// The recovery key is one secret for all locked notes. Only its public half is kept on
// this computer, so new notes can be sealed to it without ever asking for it again.

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ' // Crockford base32: no I, L, O, U
const SECRET_BYTES = 20 // 160 bits = 32 characters

const SPKI = Buffer.from('302a300506032b656e032100', 'hex')
const PKCS8 = Buffer.from('302e020100300506032b656e04220420', 'hex')
const publicFromRaw = (raw: Buffer) => createPublicKey({ key: Buffer.concat([SPKI, raw]), format: 'der', type: 'spki' })
const rawPublic = (key: KeyObject) => (key.export({ format: 'der', type: 'spki' }) as Buffer).subarray(SPKI.length)

function base32(bytes: Buffer): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const b of bytes) {
    value = (value << 8) | b
    bits += 8
    while (bits >= 5) {
      bits -= 5
      out += ALPHABET[(value >>> bits) & 31]
    }
    value &= (1 << bits) - 1
  }
  return out
}

function parseRecoveryKey(text: string): Buffer | null {
  const clean = text.normalize('NFKC').toUpperCase().replace(/[IL]/g, '1').replace(/O/g, '0').replace(/[^0-9A-Z]/g, '')
  if (clean.length !== (SECRET_BYTES * 8) / 5) return null
  const out: number[] = []
  let bits = 0
  let value = 0
  for (const ch of clean) {
    const v = ALPHABET.indexOf(ch)
    if (v < 0) return null
    value = (value << 5) | v
    bits += 5
    if (bits >= 8) {
      bits -= 8
      out.push((value >>> bits) & 255)
      value &= (1 << bits) - 1
    }
  }
  return Buffer.from(out)
}

function keyPairFromSecret(secret: Buffer): { priv: KeyObject; pub: Buffer } {
  const seed = Buffer.from(hkdfSync('sha256', secret, Buffer.alloc(0), 'onepad recovery key v1', 32))
  const priv = createPrivateKey({ key: Buffer.concat([PKCS8, seed]), format: 'der', type: 'pkcs8' })
  seed.fill(0)
  return { priv, pub: rawPublic(createPublicKey(priv)) }
}

/** A new recovery key: the text to show once, and the public half to keep. */
export function createRecoveryKey(): { text: string; pub: string } {
  const secret = randomBytes(SECRET_BYTES)
  const text = base32(secret).match(/.{4}/g)!.join('-')
  const { pub } = keyPairFromSecret(secret)
  secret.fill(0)
  return { text, pub: pub.toString('base64') }
}

/** A key that was sealed to a public key: only the private half opens it. */
export interface SealedKey {
  /** The public key this was sealed to. */
  pub: string
  eph: string
  box: string
}

const privateFromRaw = (raw: Buffer): KeyObject => {
  const der = Buffer.concat([PKCS8, raw])
  const key = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' })
  der.fill(0)
  return key
}

/** The public half that belongs to the key of a folder (32 random bytes). */
export const publicHalf = (secret: Buffer): string => rawPublic(createPublicKey(privateFromRaw(secret))).toString('base64')

const sealKey = (shared: Buffer, eph: Buffer, pub: Buffer) =>
  Buffer.from(hkdfSync('sha256', shared, Buffer.concat([eph, pub]), 'onepad sealed note key v1', 32))

function seal(key: Buffer, pub: string, context: string): SealedKey {
  const pubRaw = Buffer.from(pub, 'base64')
  const eph = generateKeyPairSync('x25519')
  const ephRaw = rawPublic(eph.publicKey)
  const kek = sealKey(diffieHellman({ privateKey: eph.privateKey, publicKey: publicFromRaw(pubRaw) }), ephRaw, pubRaw)
  const wrap = { pub, eph: ephRaw.toString('base64'), box: encrypt(kek, key, context) }
  kek.fill(0)
  return wrap
}

function unseal(sealed: SealedKey, priv: KeyObject, context: string): Buffer {
  const eph = Buffer.from(sealed.eph, 'base64')
  const kek = sealKey(diffieHellman({ privateKey: priv, publicKey: publicFromRaw(eph) }), eph, Buffer.from(sealed.pub, 'base64'))
  try {
    return decrypt(kek, sealed.box, context)
  } finally {
    kek.fill(0)
  }
}

export const sealToRecovery = (key: Buffer, pub: string, context: string): SealedKey => seal(key, pub, `${context}:recovery`)
export const sealToFolder = (noteKey: Buffer, pub: string, context: string): SealedKey => seal(noteKey, pub, `${context}:folder`)

/** The note key, or null if it was not sealed to this folder. */
export function openWithFolder(sealed: SealedKey, secret: Buffer, context: string): Buffer | null {
  try {
    return unseal(sealed, privateFromRaw(secret), `${context}:folder`)
  } catch {
    return null
  }
}

/** The note key, or null if this is not the right recovery key. */
export function openWithRecovery(wrap: SealedKey, text: string, context: string): Buffer | null {
  const secret = parseRecoveryKey(text)
  if (!secret) return null
  try {
    const { priv, pub } = keyPairFromSecret(secret)
    if (pub.toString('base64') !== wrap.pub) return null
    return unseal(wrap, priv, `${context}:recovery`)
  } catch {
    return null
  } finally {
    secret.fill(0)
  }
}
