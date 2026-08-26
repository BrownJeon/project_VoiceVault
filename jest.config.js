/** @type {import('jest').Config} */
// StockInvest jest.config.js와 동일한 구성(swc 기반 TS 변환, `@/*` alias) — task-002
// "이 프로젝트에 아직 테스트 러너가 없다면 가장 가벼운 것 하나를 devDependency로 추가"
// 지시에 따라 워크스페이스 관례를 그대로 이식했다(신규 개념을 들여오지 않음).
module.exports = {
  testEnvironment: 'node',
  rootDir: '.',
  roots: ['<rootDir>/src'],
  testMatch: ['**/__tests__/**/*.test.ts', '**/*.test.ts'],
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
        },
      },
    ],
  },
}
