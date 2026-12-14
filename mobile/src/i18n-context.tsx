import { createContext, useContext, type ReactNode } from 'react'
import { getLocales } from 'expo-localization'
import { makeT, pickLang, type Lang, type Translate } from './logic/i18n'

const lang: Lang = pickLang(getLocales().map((l) => l.languageCode))
const Ctx = createContext<{ lang: Lang; t: Translate }>({ lang, t: makeT(lang) })

/** The phone's language, read once at start (FR, NL or EN; French otherwise). */
export function I18nProvider({ children }: { children: ReactNode }) {
  return <Ctx.Provider value={{ lang, t: makeT(lang) }}>{children}</Ctx.Provider>
}

export const useI18n = () => useContext(Ctx)
