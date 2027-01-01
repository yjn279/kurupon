// まわすの一覧は、読んだ続きを持ち続ける。ブロックやサインインで見える機械が変わった後は、先頭から読み直す
let epoch = 0
export const listEpoch = () => epoch
export const relist = () => void epoch++
