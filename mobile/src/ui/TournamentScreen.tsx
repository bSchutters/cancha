import { useEffect } from 'react'
import { AccessibilityInfo, ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { useI18n } from '../i18n-context'
import type { LoadErrorKind } from '../logic/parse'
import type { TournamentRef } from '../logic/ref'
import { tournamentView } from '../logic/view'
import { useTheme } from '../theme'
import { useLiveTournament } from '../useLiveTournament'
import { MatchRow } from './MatchRow'
import { StandingsTable } from './StandingsTable'
import { StateMessage } from './StateMessage'

const ERROR_TEXT: Record<LoadErrorKind, ['notFound' | 'network' | 'server', 'notFoundHint' | 'networkHint' | 'serverHint']> = {
  notFound: ['notFound', 'notFoundHint'],
  network: ['network', 'networkHint'],
  server: ['server', 'serverHint'],
  invalid: ['server', 'serverHint'],
}

/** Live standings and next matches of one tournament: refreshes on its own, and on pull. */
export function TournamentScreen({ tournamentRef, onChange }: { tournamentRef: TournamentRef; onChange: () => void }) {
  const c = useTheme()
  const { t, lang } = useI18n()
  const live = useLiveTournament(tournamentRef)
  // iOS ignores live regions: announce when a refresh starts failing.
  const failing = live.error != null && live.data != null
  useEffect(() => {
    if (failing) AccessibilityInfo.announceForAccessibility(t('network'))
  }, [failing, t])
  const time = (d: Date) => d.toLocaleTimeString(lang === 'en' ? 'en-GB' : `${lang}-BE`, { hour: '2-digit', minute: '2-digit' })

  const header = (
    <View style={styles.header}>
      <Pressable onPress={onChange} accessibilityRole="button" hitSlop={12} style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>
        <Text style={[styles.change, { color: c.accent }]}>{t('change')}</Text>
      </Pressable>
      <Text style={[styles.name, { color: c.text }]} accessibilityRole="header" numberOfLines={2}>
        {live.data?.name ?? tournamentRef.slug}
      </Text>
      {live.updatedAt ? (
        <Text style={[styles.updated, { color: live.error ? c.danger : c.muted }]} accessibilityLiveRegion="polite">
          {live.error ? t('stale', { time: time(live.updatedAt) }) : t('updatedAt', { time: time(live.updatedAt) })}
        </Text>
      ) : null}
    </View>
  )

  let body
  if (live.loading && !live.data) {
    body = (
      <View style={styles.loading}>
        <ActivityIndicator color={c.muted} />
        <Text style={{ color: c.muted }}>{t('loading')}</Text>
      </View>
    )
  } else if (!live.data) {
    const [title, hint] = ERROR_TEXT[live.error ?? 'network']
    body = <StateMessage tone="danger" title={t(title)} hint={t(hint)} action={{ label: t('retry'), onPress: live.refresh }} />
  } else {
    const view = tournamentView(live.data)
    if (view.kind === 'notRevealed') body = <StateMessage title={t('notRevealed')} hint={t('notRevealedHint')} />
    else if (view.kind === 'empty') body = <StateMessage title={t('empty')} hint={t('emptyHint')} />
    else
      body = (
        <View style={styles.sections}>
          {view.upcoming.length > 0 ? (
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: c.text }]} accessibilityRole="header">
                {t('upcoming')}
              </Text>
              {view.upcoming.map((m) => (
                <MatchRow key={String(m.id)} match={m} />
              ))}
            </View>
          ) : null}
          {view.groups.map((g) => (
            <StandingsTable key={g.label} group={g} />
          ))}
        </View>
      )
  }

  return (
    <ScrollView
      style={{ backgroundColor: c.background }}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={live.refreshing} onRefresh={live.refresh} tintColor={c.muted} />}
    >
      {header}
      {body}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  content: { padding: 16, paddingBottom: 40, gap: 16, width: '100%', maxWidth: 720, alignSelf: 'center' },
  header: { gap: 6 },
  change: { fontSize: 16, fontWeight: '600', paddingVertical: 4 },
  name: { fontSize: 26, fontWeight: '700' },
  updated: { fontSize: 13 },
  loading: { alignItems: 'center', gap: 12, paddingVertical: 48 },
  sections: { gap: 16 },
  section: { gap: 10 },
  sectionTitle: { fontSize: 19, fontWeight: '700' },
})
