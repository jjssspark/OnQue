import { describe, expect, it } from 'vitest';

import { buildSecurityHeaders } from './security-headers';

function csp(headers: { key: string; value: string }[]): string {
  return headers.find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
}

describe('buildSecurityHeaders', () => {
  const prod = buildSecurityHeaders({ apiBaseUrl: 'https://api.example.com/v1', isDev: false });

  it('데이터는 우리 화면과 API 서버로만 보낼 수 있다', () => {
    expect(csp(prod)).toContain("connect-src 'self' https://api.example.com;");
  });

  it('다른 사이트가 우리 화면을 끼워 넣지 못한다', () => {
    expect(csp(prod)).toContain("frame-ancestors 'none'");
    expect(prod).toContainEqual({ key: 'X-Frame-Options', value: 'DENY' });
  });

  it('운영에서는 eval을 허용하지 않고 http 요청을 https로 올린다', () => {
    expect(csp(prod)).not.toContain('unsafe-eval');
    expect(csp(prod)).toContain('upgrade-insecure-requests');
  });

  it('개발 서버는 화면 새로고침(HMR)에 필요한 eval과 웹소켓을 허용한다', () => {
    const dev = csp(buildSecurityHeaders({ apiBaseUrl: 'http://127.0.0.1:8000', isDev: true }));
    expect(dev).toContain("'unsafe-eval'");
    expect(dev).toContain('connect-src \'self\' http://127.0.0.1:8000 ws:');
    expect(dev).not.toContain('upgrade-insecure-requests');
  });

  it('잘못된 API 주소면 설정 단계에서 바로 멈춘다', () => {
    expect(() => buildSecurityHeaders({ apiBaseUrl: 'not a url', isDev: false })).toThrow();
  });
});
