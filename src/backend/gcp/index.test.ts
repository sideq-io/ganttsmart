import { describe, expect, it } from 'vitest';
import { backend } from './index';
import { GCP_SIGN_OUT_URL } from './useGcpAuth';

describe('gcp backend', () => {
  it('exposes the GCP backend implementation', () => {
    expect(backend.kind).toBe('gcp');
    expect(typeof backend.useAuth).toBe('function');
    expect(typeof backend.linearRequest).toBe('function');
    expect(typeof backend.daysOff.list).toBe('function');
  });

  it('uses the IAP CLEAR_LOGIN_COOKIE URL for sign-out', () => {
    expect(GCP_SIGN_OUT_URL).toBe('/?gcp-iap-mode=CLEAR_LOGIN_COOKIE');
  });
});
