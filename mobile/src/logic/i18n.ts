export type Lang = 'fr' | 'nl' | 'en'

const fr = {
  title: 'Classement en direct',
  inputLabel: 'Tournoi',
  inputHint: 'Le nom du tournoi dans son adresse, ou le lien de sa page',
  inputPlaceholder: 'ex. tournoi-2027',
  open: 'Voir le classement',
  invalidRef: 'Ce n’est ni un nom de tournoi ni un lien vers un tournoi.',
  change: 'Changer de tournoi',
  loading: 'Chargement…',
  pool: 'Poule {label}',
  team: 'Équipe',
  played: 'J',
  goalDiff: 'Diff.',
  points: 'Pts',
  upcoming: 'Prochains matchs',
  court: 'Terrain {n}',
  toBeDecided: 'À déterminer',
  winChance: 'Chances de victoire',
  draw: 'Nul',
  lowConfidence: 'Estimation encore peu sûre',
  notRevealed: 'Tirage pas encore révélé',
  notRevealedHint: 'Les poules s’afficheront ici dès la révélation.',
  empty: 'Rien à afficher pour l’instant',
  emptyHint: 'Le classement apparaîtra quand le calendrier sera publié.',
  notFound: 'Tournoi introuvable',
  notFoundHint: 'Vérifiez le nom ou collez le lien de la page du tournoi.',
  network: 'Pas de connexion',
  networkHint: 'Vérifiez votre connexion, puis réessayez.',
  server: 'Le site ne répond pas',
  serverHint: 'Réessayez dans un instant.',
  retry: 'Réessayer',
  updatedAt: 'Mis à jour à {time}',
  stale: 'Dernière mise à jour à {time}. Nouvel essai bientôt.',
}

export type MessageKey = keyof typeof fr

const nl: Record<MessageKey, string> = {
  title: 'Live klassement',
  inputLabel: 'Toernooi',
  inputHint: 'De naam van het toernooi in het adres, of de link naar de pagina',
  inputPlaceholder: 'bv. toernooi-2027',
  open: 'Klassement bekijken',
  invalidRef: 'Dit is geen toernooinaam en geen link naar een toernooi.',
  change: 'Ander toernooi',
  loading: 'Laden…',
  pool: 'Poule {label}',
  team: 'Team',
  played: 'G',
  goalDiff: 'Saldo',
  points: 'Ptn',
  upcoming: 'Volgende wedstrijden',
  court: 'Veld {n}',
  toBeDecided: 'Nog te bepalen',
  winChance: 'Winstkansen',
  draw: 'Gelijk',
  lowConfidence: 'Schatting nog onzeker',
  notRevealed: 'Loting nog niet bekendgemaakt',
  notRevealedHint: 'De poules verschijnen hier zodra ze bekend zijn.',
  empty: 'Nog niets te tonen',
  emptyHint: 'Het klassement verschijnt zodra de kalender gepubliceerd is.',
  notFound: 'Toernooi niet gevonden',
  notFoundHint: 'Controleer de naam of plak de link van de toernooipagina.',
  network: 'Geen verbinding',
  networkHint: 'Controleer je verbinding en probeer opnieuw.',
  server: 'De site antwoordt niet',
  serverHint: 'Probeer zo meteen opnieuw.',
  retry: 'Opnieuw proberen',
  updatedAt: 'Bijgewerkt om {time}',
  stale: 'Laatst bijgewerkt om {time}. Zo meteen een nieuwe poging.',
}

const en: Record<MessageKey, string> = {
  title: 'Live standings',
  inputLabel: 'Tournament',
  inputHint: 'The tournament name in its address, or the link to its page',
  inputPlaceholder: 'e.g. cup-2027',
  open: 'Show standings',
  invalidRef: 'That is neither a tournament name nor a link to a tournament.',
  change: 'Change tournament',
  loading: 'Loading…',
  pool: 'Group {label}',
  team: 'Team',
  played: 'P',
  goalDiff: 'GD',
  points: 'Pts',
  upcoming: 'Next matches',
  court: 'Court {n}',
  toBeDecided: 'To be decided',
  winChance: 'Win chances',
  draw: 'Draw',
  lowConfidence: 'Early estimate',
  notRevealed: 'Draw not revealed yet',
  notRevealedHint: 'The groups will show here as soon as they are revealed.',
  empty: 'Nothing to show yet',
  emptyHint: 'Standings appear once the schedule is published.',
  notFound: 'Tournament not found',
  notFoundHint: 'Check the name, or paste the link to the tournament page.',
  network: 'No connection',
  networkHint: 'Check your connection, then try again.',
  server: 'The site is not answering',
  serverHint: 'Try again in a moment.',
  retry: 'Try again',
  updatedAt: 'Updated at {time}',
  stale: 'Last updated at {time}. Retrying soon.',
}

export const messages: Record<Lang, Record<MessageKey, string>> = { fr, nl, en }

/** The first of the phone's languages the app speaks; French otherwise (the site's default). */
export function pickLang(languageCodes: readonly (string | null | undefined)[]): Lang {
  for (const code of languageCodes) {
    const base = code?.toLowerCase().split(/[-_]/)[0]
    if (base === 'fr' || base === 'nl' || base === 'en') return base
  }
  return 'fr'
}

export type Translate = (key: MessageKey, values?: Record<string, string | number>) => string

export function makeT(lang: Lang): Translate {
  return (key, values) =>
    Object.entries(values ?? {}).reduce((s, [k, v]) => s.split(`{${k}}`).join(String(v)), messages[lang][key])
}
