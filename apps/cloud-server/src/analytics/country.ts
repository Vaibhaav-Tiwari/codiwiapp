import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { Reader, type CountryResponse } from 'mmdb-lib';

export function createCountryLookup(log: FastifyInstance['log']) {
  const filename = process.env.CODIWI_COUNTRY_DB;
  let reader: Reader<CountryResponse> | undefined;
  if (filename) {
    try {
      reader = new Reader<CountryResponse>(readFileSync(filename));
    } catch {
      log.warn('Country database unavailable. Launches will still be recorded.');
    }
  }

  return (req: FastifyRequest): string | null => {
    if (!reader) return null;
    const edgeIp = req.headers['cf-connecting-ip'];
    const forwarded = req.headers['x-forwarded-for'];
    const address = process.env.RENDER === 'true'
      ? (typeof edgeIp === 'string' && isIP(edgeIp) ? edgeIp
        : typeof forwarded === 'string' ? forwarded.split(',', 1)[0].trim() : req.ip)
      : req.ip;
    if (!isIP(address)) return null;
    const code = reader.get(address)?.country?.iso_code;
    return code && /^[A-Z]{2}$/.test(code) && code !== 'XX' ? code : null;
  };
}
