import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useTheme } from '../theme'

/** A centred title and hint for the loading, empty, not-revealed and error states. */
export function StateMessage({
  title,
  hint,
  tone = 'neutral',
  action,
}: {
  title: string
  hint?: string
  tone?: 'neutral' | 'danger'
  action?: { label: string; onPress: () => void }
}) {
  const c = useTheme()
  return (
    <View style={styles.box} accessibilityRole="summary">
      <Text style={[styles.title, { color: tone === 'danger' ? c.danger : c.text }]}>{title}</Text>
      {hint ? <Text style={[styles.hint, { color: c.muted }]}>{hint}</Text> : null}
      {action ? (
        <Pressable
          onPress={action.onPress}
          accessibilityRole="button"
          style={({ pressed }) => [styles.button, { borderColor: c.border, opacity: pressed ? 0.6 : 1 }]}
        >
          <Text style={[styles.buttonText, { color: c.text }]}>{action.label}</Text>
        </Pressable>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', paddingVertical: 48, paddingHorizontal: 24, gap: 8 },
  title: { fontSize: 18, fontWeight: '600', textAlign: 'center' },
  hint: { fontSize: 15, lineHeight: 21, textAlign: 'center', maxWidth: 340 },
  button: { marginTop: 12, minHeight: 44, paddingHorizontal: 20, borderRadius: 10, borderWidth: 1, justifyContent: 'center' },
  buttonText: { fontSize: 16, fontWeight: '600' },
})
