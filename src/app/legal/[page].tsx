import { Redirect, useLocalSearchParams } from 'expo-router'
import { pages } from '@/ui/legal'
import { LegalPage } from '@/ui/LegalPage'

export default function Legal() {
  const { page } = useLocalSearchParams<{ page: string }>()
  const found = pages.find(({ id }) => id === page)
  return found ? <LegalPage id={found.id} /> : <Redirect href="/about" />
}
