import { createPublicKey, verify } from 'node:crypto';

export function canonical(v: unknown): string {
  if (typeof v === 'number' && (!Number.isSafeInteger(v) || !Number.isFinite(v))) throw new TypeError('signed payload numbers must be safe integers');
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map(k => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

export type Entitlements = { modules: string[]; maxDevices: number; maxUsers: number; maxBranches: number; maxWarehouses: number };
export type LicensePayload = {
  licenseId: string; customerId: string; installationId: string; planId: string;
  status: 'trial' | 'active' | 'suspended' | 'revoked';
  activatedAt: string; expiresAt: string; entitlements: Entitlements; hwidHash?: string;
};
export type LicenseFile = { payload: LicensePayload; signature: string };
export type LicenseState = { mode: 'unlicensed' | 'active' | 'read_only'; reason?: string; payload?: LicensePayload };

const SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex');

function sigOk(msg: Buffer, sig: Buffer, pubB64: string): boolean {
  try {
    const key = createPublicKey({ key: Buffer.concat([SPKI_ED25519, Buffer.from(pubB64, 'base64')]), format: 'der', type: 'spki' });
    return verify(null, msg, key, sig);
  } catch { return false; }
}

export const verifySigned = (payload: unknown, signatureB64: string, publicKeys: string[]): boolean => {
  const msg = Buffer.from(canonical(payload), 'utf8'), sig = Buffer.from(String(signatureB64 ?? ''), 'base64');
  return publicKeys.some(k => sigOk(msg, sig, k));
};

/** Clock may not go backwards past the last time we saw it (anti-rollback). */
export const effectiveNow = (now: Date, lastSeen: Date): Date => (now < lastSeen ? lastSeen : now);

export function verifyLicense(file: LicenseFile, publicKeys: string[], installationId: string, now: Date, hwidHash?: string): LicenseState {
  if (!verifySigned(file?.payload, file?.signature, publicKeys)) return { mode: 'unlicensed', reason: 'bad_signature' };
  const p = file.payload;
  if (p.installationId !== installationId) return { mode: 'unlicensed', reason: 'installation_mismatch' };
  if (p.hwidHash && hwidHash && p.hwidHash !== hwidHash) return { mode: 'unlicensed', reason: 'hardware_mismatch' };
  if (p.status === 'suspended' || p.status === 'revoked') return { mode: 'read_only', reason: p.status, payload: p };
  if (now >= new Date(p.expiresAt)) return { mode: 'read_only', reason: 'expired', payload: p };
  return { mode: 'active', payload: p };
}
