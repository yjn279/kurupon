// 画面はここからだけ読み込む
import { createApi } from './api.ts'
// 拡張子を付けないことで、Web では platform.web.ts になる
import { platform } from './platform'

export const {
  onNewUser,
  onSessionLost,
  startSession,
  signInWithApple,
  deleteAccount,
  getMe,
  listMachines,
  getMachine,
  myMachines,
  roll,
  listCapsules,
  openCapsule,
  buyCoins,
  claimCoins,
  watchPurchases,
  startSet,
  planSet,
  makeItem,
  saveSet,
  removeItem,
  submitSet,
  reportMachine,
  blockCreator,
  myProfile,
  setNickname,
  addFriend,
  listFriends,
  friendShelf,
  removeFriend,
  blockFriend,
  setWant,
  listTrades,
  offerTrade,
  acceptTrade,
  cancelTrade,
  seeTrade,
  requestPayout,
} = createApi(platform)
export const { newId } = platform

export { ApiError, replyLost } from './errors.ts'
export * from './model.ts'
export { operator } from './operator.ts'
