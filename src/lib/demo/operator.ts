/** 見本版の運営者の情報。本物の運営者はいない */
export const operator = {
  name: '見本版（運営者は未定）',
  address: '見本版のため未定',
  phone: '見本版のため未定',
  email: 'mihon@example.com',
} satisfies NonNullable<typeof import('../operator.ts').operator>
