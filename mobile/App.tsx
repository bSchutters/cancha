import { useState } from 'react'
import { StyleSheet } from 'react-native'
import Constants from 'expo-constants'
import { StatusBar } from 'expo-status-bar'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { I18nProvider } from './src/i18n-context'
import type { TournamentRef } from './src/logic/ref'
import { useTheme } from './src/theme'
import { EntryScreen } from './src/ui/EntryScreen'
import { TournamentScreen } from './src/ui/TournamentScreen'

/** The site a bare slug is looked up on (app.json, expo.extra.apiBaseUrl). */
const DEFAULT_BASE_URL = String(Constants.expoConfig?.extra?.apiBaseUrl ?? 'https://cancha.be')

function Root() {
  const c = useTheme()
  const [ref, setRef] = useState<TournamentRef | null>(null)
  return (
    <SafeAreaView style={[styles.fill, { backgroundColor: c.background }]}>
      <StatusBar style="auto" />
      {ref ? (
        <TournamentScreen key={`${ref.baseUrl}/${ref.slug}`} tournamentRef={ref} onChange={() => setRef(null)} />
      ) : (
        <EntryScreen defaultBaseUrl={DEFAULT_BASE_URL} onOpen={setRef} />
      )}
    </SafeAreaView>
  )
}

export default function App() {
  return (
    <SafeAreaProvider>
      <I18nProvider>
        <Root />
      </I18nProvider>
    </SafeAreaProvider>
  )
}

const styles = StyleSheet.create({ fill: { flex: 1 } })
