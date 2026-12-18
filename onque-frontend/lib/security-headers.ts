type Header = { key: string; value: string };

type Options = {
  apiBaseUrl: string;
  isDev: boolean;
};

// 요청마다 nonce를 붙이면 모든 페이지를 매번 새로 그려야 해서 정적 페이지 이점이 사라진다.
// 그래서 인라인 스크립트는 허용하되, 토큰이 새어 나갈 길(connect-src)과 끼워 넣기(frame-ancestors)를 막는다.
export function buildSecurityHeaders({ apiBaseUrl, isDev }: Options): Header[] {
  const apiOrigin = new URL(apiBaseUrl).origin;
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    `connect-src 'self' ${apiOrigin}${isDev ? ' ws:' : ''}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ['upgrade-insecure-requests']),
  ];

  return [
    { key: 'Content-Security-Policy', value: directives.join('; ') + ';' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  ];
}
