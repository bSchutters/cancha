import { StyleSheet, Text, View } from 'react-native'
import { useI18n } from '../i18n-context'
import { sortStandings } from '../logic/standings'
import type { Group } from '../logic/types'
import { useTheme } from '../theme'

const signed = (n: number) => (n > 0 ? `+${n}` : String(n))

/** One pool: rank, team, played, goal difference, points. */
export function StandingsTable({ group }: { group: Group }) {
  const c = useTheme()
  const { t } = useI18n()
  const rows = sortStandings(group.standings)
  return (
    <View style={[styles.card, { backgroundColor: c.card, borderColor: c.border }]}>
      <Text style={[styles.title, { color: c.text }]} accessibilityRole="header">
        {t('pool', { label: group.label })}
      </Text>
      <View
        style={[styles.row, styles.head, { borderColor: c.border }]}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        <Text style={[styles.rank, styles.headText, { color: c.muted }]}>#</Text>
        <Text style={[styles.team, styles.headText, { color: c.muted }]}>{t('team')}</Text>
        <Text style={[styles.num, styles.headText, { color: c.muted }]}>{t('played')}</Text>
        <Text style={[styles.num, styles.headText, { color: c.muted }]}>{t('goalDiff')}</Text>
        <Text style={[styles.pts, styles.headText, { color: c.muted }]}>{t('points')}</Text>
      </View>
      {rows.map((r, i) => (
        <View
          key={String(r.teamId)}
          style={[styles.row, { backgroundColor: i % 2 ? c.rowAlt : 'transparent' }]}
          accessible
          accessibilityLabel={`${r.rank || i + 1}. ${r.teamName}, ${r.points} ${t('points')}`}
        >
          <Text style={[styles.rank, { color: c.muted }]}>{r.rank || i + 1}</Text>
          <Text style={[styles.team, { color: c.text }]} numberOfLines={1}>
            {r.teamName}
          </Text>
          <Text style={[styles.num, { color: c.muted }]}>{r.played}</Text>
          <Text style={[styles.num, { color: c.muted }]}>{signed(r.goalDifference)}</Text>
          <Text style={[styles.pts, { color: c.text }]}>{r.points}</Text>
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  card: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, paddingVertical: 12, overflow: 'hidden' },
  title: { fontSize: 17, fontWeight: '700', paddingHorizontal: 16, paddingBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 40, paddingHorizontal: 16 },
  head: { minHeight: 28, borderBottomWidth: StyleSheet.hairlineWidth },
  headText: { fontSize: 12, fontWeight: '600', textTransform: 'uppercase' },
  rank: { width: 26, fontSize: 15, fontVariant: ['tabular-nums'] },
  team: { flex: 1, fontSize: 15, fontWeight: '500', paddingRight: 8 },
  num: { width: 44, fontSize: 15, textAlign: 'right', fontVariant: ['tabular-nums'] },
  pts: { width: 44, fontSize: 15, fontWeight: '700', textAlign: 'right', fontVariant: ['tabular-nums'] },
})
