import { StyleSheet, Text, View } from 'react-native'
import { useI18n } from '../i18n-context'
import type { Match } from '../logic/types'
import { percent } from '../logic/view'
import { useTheme } from '../theme'

/** An upcoming match: time, court, teams, and the win chances when the site gives them. */
export function MatchRow({ match }: { match: Match }) {
  const c = useTheme()
  const { t, lang } = useI18n()
  const meta = [match.scheduledTime, match.court != null ? t('court', { n: match.court }) : null, match.groupLabel ? t('pool', { label: match.groupLabel }) : match.bracketLabel]
    .filter(Boolean)
    .join(' · ')
  const f = match.forecast
  return (
    <View style={[styles.card, { backgroundColor: c.card, borderColor: c.border }]}>
      {meta ? <Text style={[styles.meta, { color: c.muted }]}>{meta}</Text> : null}
      <View style={styles.teams}>
        <Text style={[styles.team, { color: c.text }]} numberOfLines={2}>
          {match.homeName ?? t('toBeDecided')}
        </Text>
        <Text style={[styles.vs, { color: c.muted }]}>–</Text>
        <Text style={[styles.team, styles.away, { color: c.text }]} numberOfLines={2}>
          {match.awayName ?? t('toBeDecided')}
        </Text>
      </View>
      {f ? (
        <View style={styles.forecast} accessible accessibilityLabel={`${t('winChance')}: ${match.homeName ?? t('toBeDecided')} ${percent(f.home, lang)}, ${f.draw > 0 ? `${t('draw')} ${percent(f.draw, lang)}, ` : ''}${match.awayName ?? t('toBeDecided')} ${percent(f.away, lang)}`}>
          <View style={[styles.bar, { backgroundColor: c.border }]}>
            <View style={{ flex: f.home, backgroundColor: c.accent }} />
            {f.draw > 0 ? <View style={{ flex: f.draw, backgroundColor: c.muted }} /> : null}
            <View style={{ flex: f.away, backgroundColor: c.text }} />
          </View>
          <View style={styles.labels}>
            <Text style={[styles.pct, { color: c.text }]}>{percent(f.home, lang)}</Text>
            {f.draw > 0 ? (
              <Text style={[styles.pct, { color: c.muted }]}>
                {t('draw')} {percent(f.draw, lang)}
              </Text>
            ) : null}
            <Text style={[styles.pct, { color: c.text }]}>{percent(f.away, lang)}</Text>
          </View>
          {f.confidence === 'low' ? <Text style={[styles.note, { color: c.muted }]}>{t('lowConfidence')}</Text> : null}
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  card: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 14, gap: 8 },
  meta: { fontSize: 13, fontVariant: ['tabular-nums'] },
  teams: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  team: { flex: 1, fontSize: 16, fontWeight: '600' },
  away: { textAlign: 'right' },
  vs: { fontSize: 16 },
  forecast: { gap: 4 },
  bar: { flexDirection: 'row', height: 6, borderRadius: 3, overflow: 'hidden' },
  labels: { flexDirection: 'row', justifyContent: 'space-between' },
  pct: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  note: { fontSize: 12 },
})
