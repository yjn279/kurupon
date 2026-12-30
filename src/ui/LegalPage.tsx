import { useState } from 'react'
import { Linking, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Screen, words } from './Controls'
import { pages, type PageId } from './legal'
import { useSession } from './session'
import { color, size, space } from './theme'

/** 規約などの文書1つ */
export function LegalPage({ id, onBack }: { id: PageId; onBack?: () => void }) {
  const { tell } = useSession()
  const { bottom } = useSafeAreaInsets()
  const { width, fontScale } = useWindowDimensions()
  const { title, sections } = pages.find((page) => page.id === id)!
  const wide = width - 48 - space.side - space.small >= title.length * size.screen * fontScale
  return (
    <Screen reading title={wide ? title : title.replace('に基づく', '\nに基づく')} onBack={onBack}>
      <ScrollView contentContainerStyle={[reading.page, { paddingBottom: bottom + space.large }]}>
        {sections.map(({ title, text, mail }) => (
          <View key={title} style={reading.section}>
            <Text accessibilityRole="header" style={reading.heading}>
              {title}
            </Text>
            {mail ? (
              <Text
                selectable
                accessibilityRole="link"
                accessibilityHint="メールを書きます"
                onPress={() => Linking.openURL('mailto:' + text).catch(() => tell('メールを開けませんでした。'))}
                style={[reading.text, styles.mail]}
              >
                {text}
              </Text>
            ) : (
              <Text selectable style={reading.text}>
                {text}
              </Text>
            )}
          </View>
        ))}
      </ScrollView>
    </Screen>
  )
}

/** 買う前や本登録の前に、文書を開く。読み終えると元の案内に戻る */
export function LegalLinks({ note, ids }: { note?: string; ids: PageId[] }) {
  const [open, setOpen] = useState<PageId>()
  const close = () => setOpen(undefined)
  return (
    <View>
      {note && <Text style={words.note}>{note}</Text>}
      <View style={styles.links}>
        {pages
          .filter(({ id }) => ids.includes(id))
          .map(({ id, title }) => (
            <Pressable
              key={id}
              accessibilityRole="link"
              onPress={() => setOpen(id)}
              style={({ pressed }) => [styles.link, pressed && { opacity: 0.76 }]}
            >
              <Text style={[words.note, { color: color.press }]}>{title}</Text>
            </Pressable>
          ))}
      </View>
      {open && (
        <Modal onRequestClose={close}>
          <View style={styles.sheet}>
            <LegalPage id={open} onBack={close} />
          </View>
        </Modal>
      )}
    </View>
  )
}

/** 長い文章の組み方 */
export const reading = StyleSheet.create({
  page: { padding: space.side, gap: space.large },
  section: { gap: space.small },
  heading: { color: color.ink, fontSize: size.body, fontWeight: '800' },
  text: { color: color.ink, fontSize: size.machine, lineHeight: size.machine * 1.6, fontWeight: '500' },
})
const styles = StyleSheet.create({
  mail: { color: color.press, fontWeight: '700', paddingVertical: space.medium, marginVertical: -space.medium },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' },
  link: { minHeight: 44, justifyContent: 'center', paddingHorizontal: space.medium },
  sheet: { flex: 1, backgroundColor: color.ground },
})
