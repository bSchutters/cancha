import * as migration_20260626_000000_add_org_default_locales from './20260626_000000_add_org_default_locales'
import * as migration_20261211_000000_payload_3_96_upgrade from './20261211_000000_payload_3_96_upgrade'

export const migrations = [
  {
    up: migration_20260626_000000_add_org_default_locales.up,
    down: migration_20260626_000000_add_org_default_locales.down,
    name: '20260626_000000_add_org_default_locales',
  },
  {
    up: migration_20261211_000000_payload_3_96_upgrade.up,
    down: migration_20261211_000000_payload_3_96_upgrade.down,
    name: '20261211_000000_payload_3_96_upgrade',
  },
]
