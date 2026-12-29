// process.env.EXPO_PUBLIC_* は、この形で直接書いた所にだけ書き出し時に値が入る
const name = process.env.EXPO_PUBLIC_OPERATOR_NAME
const address = process.env.EXPO_PUBLIC_OPERATOR_ADDRESS
const phone = process.env.EXPO_PUBLIC_OPERATOR_PHONE
const email = process.env.EXPO_PUBLIC_OPERATOR_EMAIL

/** 運営者の情報。null は設定の無い開発中だけ（本番は app.config.ts が欠けを止める） */
export const operator = name && address && phone && email ? { name, address, phone, email } : null
