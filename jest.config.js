/** @type {import('jest').Config} */
// StockInvest jest.config.js와 동일한 구성(swc 기반 TS 변환, `@/*` alias) — task-002
// "이 프로젝트에 아직 테스트 러너가 없다면 가장 가벼운 것 하나를 devDependency로 추가"
// 지시에 따라 워크스페이스 관례를 그대로 이식했다(신규 개념을 들여오지 않음).
module.exports = {
  testEnvironment: 'node',
  rootDir: '.',
  roots: ['<rootDir>/src'],
  // task-012 — 컴포넌트 렌더링 테스트(RTL)를 위해 .tsx도 매칭 대상에 추가. 기본
  // testEnvironment는 여전히 'node'이고, .tsx 테스트 파일은 각자
  // `/** @jest-environment jsdom */` docblock으로 로컬 오버라이드한다(기존 .test.ts는 영향 없음).
  testMatch: ['**/__tests__/**/*.test.{ts,tsx}', '**/*.test.{ts,tsx}'],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  transform: {
    '^.+\\.(t|j)sx?$': [
      '@swc/jest',
      {
        jsc: {
          parser: { syntax: 'typescript', tsx: true },
          target: 'es2022',
          // task-012 — 컴포넌트 테스트(.tsx) 추가로 처음 JSX를 트랜스파일하게 됨. tsconfig.json의
          // `"jsx": "react-jsx"`(automatic runtime)와 맞춰야 `React is not defined` 없이 동작한다
          // (기존 .ts 전용 테스트에는 JSX가 없어 이 옵션이 추가돼도 영향 없음).
          transform: { react: { runtime: 'automatic' } },
        },
      },
    ],
  },
}
