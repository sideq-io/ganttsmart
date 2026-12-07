import { describe, expect, it } from 'vitest';
import { isSafeUrl } from './url';

describe('isSafeUrl', () => {
  it('allows https and http URLs (case-insensitive scheme)', () => {
    expect(isSafeUrl('https://linear.app/bluecoreenergy/issue/ENG-1')).toBe(true);
    expect(isSafeUrl('http://localhost:4173/app')).toBe(true);
    expect(isSafeUrl('HTTPS://example.com/path?q=1#hash')).toBe(true);
  });

  it('rejects dangerous, relative, empty, or malformed URLs', () => {
    expect(isSafeUrl(undefined)).toBe(false);
    expect(isSafeUrl(null)).toBe(false);
    expect(isSafeUrl('')).toBe(false);
    expect(isSafeUrl('   ')).toBe(false);
    expect(isSafeUrl('/relative/path')).toBe(false);
    expect(isSafeUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeUrl('JAVASCRIPT:alert(1)')).toBe(false);
    expect(isSafeUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeUrl('vbscript:msgbox(1)')).toBe(false);
    expect(isSafeUrl('mailto:dev@bluecore.energy')).toBe(false);
    expect(isSafeUrl('file:///etc/passwd')).toBe(false);
    expect(isSafeUrl('not a url')).toBe(false);
  });
});
