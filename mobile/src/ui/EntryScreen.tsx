import { useState } from 'react'
import { AccessibilityInfo, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { useI18n } from '../i18n-context'
import { parseTournamentRef, type TournamentRef } from '../logic/ref'
import { useTheme } from '../theme'

/** Type a tournament's slug or paste the link to its page. */
export function EntryScreen({ defaultBaseUrl, onOpen }: { defaultBaseUrl: string; onOpen: (ref: TournamentRef) => void }) {
  const c = useTheme()
  const { t } = useI18n()
  const [text, setText] = useState('')
  const [invalid, setInvalid] = useState(false)

  const submit = () => {
    const ref = parseTournamentRef(text, defaultBaseUrl)
    if (!ref) {
      setInvalid(true)
      // iOS ignores live regions: say the error aloud.
      AccessibilityInfo.announceForAccessibility(t('invalidRef'))
      return
    }
    setInvalid(false)
    onOpen(ref)
  }

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={styles.box}>
        <Text style={[styles.title, { color: c.text }]} accessibilityRole="header">
          {t('title')}
        </Text>
        <Text style={[styles.label, { color: c.text }]} nativeID="ref-label">
          {t('inputLabel')}
        </Text>
        <TextInput
          value={text}
          onChangeText={(v) => {
            setText(v)
            if (invalid) setInvalid(false)
          }}
          onSubmitEditing={submit}
          placeholder={t('inputPlaceholder')}
          placeholderTextColor={c.muted}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType={Platform.OS === 'ios' ? 'url' : 'default'}
          returnKeyType="go"
          accessibilityLabel={t('inputLabel')}
          accessibilityLabelledBy="ref-label"
          accessibilityHint={t('inputHint')}
          style={[styles.input, { color: c.text, backgroundColor: c.card, borderColor: invalid ? c.danger : c.border }]}
        />
        <Text style={[styles.hint, { color: invalid ? c.danger : c.muted }]} accessibilityLiveRegion="polite">
          {invalid ? t('invalidRef') : t('inputHint')}
        </Text>
        <Pressable
          onPress={submit}
          disabled={!text.trim()}
          accessibilityRole="button"
          accessibilityState={{ disabled: !text.trim() }}
          style={({ pressed }) => [styles.button, { backgroundColor: c.accent, opacity: !text.trim() ? 0.4 : pressed ? 0.75 : 1 }]}
        >
          <Text style={[styles.buttonText, { color: c.accentText }]}>{t('open')}</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'center' },
  box: { paddingHorizontal: 24, gap: 10, width: '100%', maxWidth: 480, alignSelf: 'center' },
  title: { fontSize: 28, fontWeight: '700', marginBottom: 16 },
  label: { fontSize: 15, fontWeight: '600' },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, fontSize: 17 },
  hint: { fontSize: 14, lineHeight: 19 },
  button: { marginTop: 8, minHeight: 50, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 17, fontWeight: '700' },
})
