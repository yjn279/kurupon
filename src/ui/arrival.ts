let arrived: string | undefined

/** 手に入れた品を覚える。次に棚を開くと、その品が跳ねて迎える */
export function arrive(itemId: string) {
  arrived = itemId
}

export function takeArrival() {
  const itemId = arrived
  arrived = undefined
  return itemId
}
