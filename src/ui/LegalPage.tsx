import { useState } from 'react'
import { Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Screen, words } from './Controls'
import { pages, type PageId } from './legal'
import { useSession } from './session'
import { color, size, space } from './theme'

/** 規約などの文書1つの画面 */
export function LegalPage({ id }: { id: PageId }) {
  const { bottom } = useSafeAreaInsets()
  return (
    <Screen reading title={pages.find((page) => page.id === id)!.title}>
      <ScrollView contentContainerStyle={[reading.page, { paddingBottom: bottom + space.large }]}>
        <Sections id={id} />
      </ScrollView>
    </Screen>
  )
}

function Sections({ id }: { id: PageId }) {
  const { tell } = useSession()
  return pages
    .find((page) => page.id === id)!
    .sections.map(({ title, text, mail }) => (
      <View key={title} style={reading.section}>
        <Text style={reading.heading}>{title}</Text>
        {mail ? (
          <Text
            selectable
            accessibilityRole="link"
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
    ))
}

/** 買う前や本登録の前に、文書を大きな1枚で開く。下へ送って閉じると、元の案内に戻る */
export function LegalLinks({ note, ids }: { note?: string; ids: PageId[] }) {
  const [open, setOpen] = useState<PageId>()
  const { bottom } = useSafeAreaInsets()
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
        <Modal
          visible
          animationType="slide"
          presentationStyle="pageSheet"
          allowSwipeDismissal
          onRequestClose={() => setOpen(undefined)}
        >
          <ScrollView style={styles.paper} contentContainerStyle={[reading.page, { paddingBottom: bottom + space.large }]}>
            <Text style={words.title}>{pages.find((page) => page.id === open)!.title}</Text>
            <Sections id={open} />
          </ScrollView>
        </Modal>
      )}
    </View>
  )
}

/** 長い文章の組み方 */
export const reading = StyleSheet.create({
  page: { padding: space.side, gap: space.large },
  section: { gap: space.small },
  heading: { color: color.ink, fontSize: size.body, fontWeight: '700' },
  text: { color: color.ink, fontSize: size.machine, lineHeight: size.machine * 1.6, fontWeight: '500' },
})
const styles = StyleSheet.create({
  mail: { color: color.press, fontWeight: '600', paddingVertical: space.medium, marginVertical: -space.medium },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' },
  link: { minHeight: 44, justifyContent: 'center', paddingHorizontal: space.medium },
  paper: { flex: 1, backgroundColor: color.ground },
})
