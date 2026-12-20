import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // 앱 코드가 '@/lib/api' 형태로 import 한다. tsconfig의 paths와 맞춘다.
      '@': fileURLToPath(new URL('./', import.meta.url)),
    },
  },
  test: {
    // 기본은 node. 화면을 그리는 테스트는 파일 첫 줄에서 jsdom을 켠다.
    environment: 'node',
    include: ['lib/**/*.test.{ts,tsx}', 'app/**/*.test.tsx', 'components/**/*.test.tsx'],
  },
});
