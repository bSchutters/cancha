import { useColorScheme } from 'react-native'

const light = {
  background: '#F6F7F9',
  card: '#FFFFFF',
  text: '#111418',
  muted: '#5B6470',
  border: '#E2E5EA',
  accent: '#0B7A4B',
  accentText: '#FFFFFF',
  danger: '#B42318',
  rowAlt: '#F9FAFB',
}
const dark: typeof light = {
  background: '#0E1113',
  card: '#171B1F',
  text: '#F1F3F5',
  muted: '#9AA3AE',
  border: '#2A3036',
  accent: '#34C48A',
  accentText: '#0E1113',
  danger: '#F97066',
  rowAlt: '#1C2126',
}
export type Theme = typeof light

export function useTheme(): Theme {
  return useColorScheme() === 'dark' ? dark : light
}
