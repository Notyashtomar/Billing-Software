/**
 * NIC e-invoice portal (Invoice Registration Portal).
 * Sandbox: https://einv-apisandbox.nic.in
 * Production: https://einvoice1.gst.gov.in
 *
 * Auth is POST /eivital/v1.04/auth. The credential JSON is RSA-encrypted with
 * the portal public key. IRN generation is POST /eicore/v1.03/Invoice.
 * GSTIN lookup is GET /eivital/v1.04/Master/gstin/{gstin}.
 *
 * Credentials come from the environment. Nothing is sent when they are missing,
 * and an IRN is never invented locally.
 */
import { createCipheriv, createDecipheriv, publicEncrypt, randomBytes, constants } from 'crypto';
import { readFileSync } from 'fs';

export type GstPortalConfig = {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  username: string;
  password: string;
  gstin: string;
  publicKeyPem: string;
};

export type GstinDetails = {
  gstin: string;
  legalName: string;
  tradeName: string;
  status: string;
  address: string;
};

export type IrnRegistration = {
  irn: string;
  ackNo: string;
  ackDate: string;
  signedQr: string;
};

const SANDBOX = 'https://einv-apisandbox.nic.in';
const PRODUCTION = 'https://einvoice1.gst.gov.in';

export function readGstPortalConfig(): GstPortalConfig | null {
  const clientId = process.env.GST_EINVOICE_CLIENT_ID?.trim() ?? '';
  const clientSecret = process.env.GST_EINVOICE_CLIENT_SECRET?.trim() ?? '';
  const username = process.env.GST_EINVOICE_USERNAME?.trim() ?? '';
  const password = process.env.GST_EINVOICE_PASSWORD?.trim() ?? '';
  const gstin = process.env.GST_EINVOICE_GSTIN?.trim().toUpperCase() ?? '';
  const pemInline = process.env.GST_EINVOICE_PUBLIC_KEY?.trim() ?? '';
  const pemPath = process.env.GST_EINVOICE_PUBLIC_KEY_PATH?.trim() ?? '';
  if (!clientId || !clientSecret || !username || !password || !gstin) return null;
  const publicKeyPem = pemInline
    ? pemInline.replace(/\\n/g, '\n')
    : pemPath
      ? readFileSync(pemPath, 'utf8')
      : '';
  if (!publicKeyPem.includes('BEGIN')) return null;
  const sandbox = process.env.GST_EINVOICE_SANDBOX?.trim() !== 'false';
  return {
    baseUrl: (process.env.GST_EINVOICE_BASE_URL?.trim() || (sandbox ? SANDBOX : PRODUCTION)).replace(/\/$/, ''),
    clientId,
    clientSecret,
    username,
    password,
    gstin,
    publicKeyPem,
  };
}

export function gstPortalMissing(): string[] {
  const names = [
    ['GST_EINVOICE_CLIENT_ID', process.env.GST_EINVOICE_CLIENT_ID],
    ['GST_EINVOICE_CLIENT_SECRET', process.env.GST_EINVOICE_CLIENT_SECRET],
    ['GST_EINVOICE_USERNAME', process.env.GST_EINVOICE_USERNAME],
    ['GST_EINVOICE_PASSWORD', process.env.GST_EINVOICE_PASSWORD],
    ['GST_EINVOICE_GSTIN', process.env.GST_EINVOICE_GSTIN],
  ] as const;
  const missing: string[] = names.filter(([, value]) => !String(value ?? '').trim()).map(([name]) => name);
  const hasKey =
    Boolean(process.env.GST_EINVOICE_PUBLIC_KEY?.trim()) ||
    Boolean(process.env.GST_EINVOICE_PUBLIC_KEY_PATH?.trim());
  if (!hasKey) missing.push('GST_EINVOICE_PUBLIC_KEY or GST_EINVOICE_PUBLIC_KEY_PATH');
  return missing;
}

function rsaEncrypt(pem: string, plain: string): string {
  const encrypted = publicEncrypt(
    { key: pem, padding: constants.RSA_PKCS1_PADDING },
    Buffer.from(plain, 'utf8'),
  );
  return encrypted.toString('base64');
}

function aesEcb(key: Buffer, plain: Buffer, decrypt: boolean): Buffer {
  const cipher = decrypt ? createDecipheriv('aes-256-ecb', key, null) : createCipheriv('aes-256-ecb', key, null);
  cipher.setAutoPadding(true);
  return Buffer.concat([cipher.update(plain), cipher.final()]);
}

async function portal<T>(
  config: GstPortalConfig,
  path: string,
  method: 'GET' | 'POST',
  headers: Record<string, string>,
  body?: unknown,
): Promise<T> {
  const response = await fetch(`${config.baseUrl}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body == null ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let parsed: T;
  try {
    parsed = JSON.parse(text) as T;
  } catch {
    throw new Error(`GST portal returned a non-JSON response (${response.status}).`);
  }
  if (!response.ok) {
    throw new Error(`GST portal request failed (${response.status}).`);
  }
  return parsed;
}

type PortalEnvelope = {
  Status?: number | string;
  Data?: string;
  ErrorDetails?: Array<{ ErrorMessage?: string }> | string;
  error?: { message?: string };
};

function portalError(envelope: PortalEnvelope): string {
  const details = envelope.ErrorDetails;
  if (Array.isArray(details) && details[0]?.ErrorMessage) return details[0].ErrorMessage;
  if (typeof details === 'string' && details.trim()) return details;
  return envelope.error?.message || 'The GST portal rejected the request.';
}

export async function authenticateGstPortal(config: GstPortalConfig): Promise<{ token: string; sek: Buffer }> {
  const appKey = randomBytes(32);
  const payload = JSON.stringify({
    UserName: config.username,
    Password: config.password,
    AppKey: appKey.toString('base64'),
    ForceRefreshAccessToken: false,
  });
  const envelope = await portal<PortalEnvelope>(config, '/eivital/v1.04/auth', 'POST', {
    client_id: config.clientId,
    client_secret: config.clientSecret,
    Gstin: config.gstin,
  }, { Data: rsaEncrypt(config.publicKeyPem, payload) });
  if (String(envelope.Status) !== '1' || !envelope.Data) {
    throw new Error(portalError(envelope));
  }
  const decoded = aesEcb(appKey, Buffer.from(envelope.Data, 'base64'), true).toString('utf8');
  const session = JSON.parse(decoded) as { AuthToken?: string; Sek?: string };
  if (!session.AuthToken || !session.Sek) throw new Error('GST portal did not return a session.');
  const sek = aesEcb(appKey, Buffer.from(session.Sek, 'base64'), true);
  return { token: session.AuthToken, sek };
}

function authHeaders(config: GstPortalConfig, token: string): Record<string, string> {
  return {
    client_id: config.clientId,
    client_secret: config.clientSecret,
    Gstin: config.gstin,
    user_name: config.username,
    AuthToken: token,
  };
}

export async function lookupGstin(
  config: GstPortalConfig,
  token: string,
  sek: Buffer,
  gstin: string,
): Promise<GstinDetails> {
  const envelope = await portal<PortalEnvelope & Record<string, unknown>>(
    config,
    `/eivital/v1.04/Master/gstin/${encodeURIComponent(gstin)}`,
    'GET',
    authHeaders(config, token),
  );
  const record = decryptRecord(envelope, sek);
  const legalName = String(record.LegalName ?? record.lgnm ?? record.TradeName ?? '').trim();
  const status = String(record.Status ?? record.sts ?? '').trim();
  if (!legalName && !status) throw new Error(portalError(envelope));
  const address = [record.AddrBnm, record.AddrBno, record.AddrSt, record.AddrLoc]
    .map((part) => String(part ?? '').trim())
    .filter(Boolean)
    .join(', ');
  return {
    gstin,
    legalName,
    tradeName: String(record.TradeName ?? record.tradeNam ?? '').trim(),
    status: status || 'Active',
    address,
  };
}

export async function registerInvoiceIrn(
  config: GstPortalConfig,
  token: string,
  sek: Buffer,
  invoice: Record<string, unknown>,
): Promise<IrnRegistration> {
  const encrypted = aesEcb(sek, Buffer.from(JSON.stringify(invoice), 'utf8'), false).toString('base64');
  const envelope = await portal<PortalEnvelope>(config, '/eicore/v1.03/Invoice', 'POST', authHeaders(config, token), {
    Data: encrypted,
  });
  if (String(envelope.Status) !== '1' || !envelope.Data) throw new Error(portalError(envelope));
  const record = decryptRecord(envelope, sek);
  const irn = String(record.Irn ?? '').trim();
  const signedQr = String(record.SignedQRCode ?? '').trim();
  if (!irn || !signedQr) throw new Error('GST portal did not return an IRN.');
  return {
    irn,
    ackNo: String(record.AckNo ?? '').trim(),
    ackDate: String(record.AckDt ?? '').trim(),
    signedQr,
  };
}

function decryptRecord(envelope: PortalEnvelope, sek: Buffer): Record<string, unknown> {
  if (!envelope.Data) return envelope as Record<string, unknown>;
  try {
    const plain = aesEcb(sek, Buffer.from(envelope.Data, 'base64'), true).toString('utf8');
    return JSON.parse(plain) as Record<string, unknown>;
  } catch {
    try {
      return JSON.parse(Buffer.from(envelope.Data, 'base64').toString('utf8')) as Record<string, unknown>;
    } catch {
      return envelope as Record<string, unknown>;
    }
  }
}
