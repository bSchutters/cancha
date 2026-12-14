/** An action's error as the API sends it: a code, a French message, sometimes values. */
export interface ActionError {
  code?: string
  message?: string
  details?: Record<string, number | string>
}

const fill = (text: string, values: Record<string, number | string>) =>
  Object.entries(values).reduce((s, [k, v]) => s.split(`{${k}}`).join(String(v)), text)

/**
 * The error in the organiser's language when the client knows its code, otherwise the
 * server's own message (French). `undefined` when there is nothing to show.
 */
export function actionErrorText(err: ActionError | undefined, tr: (key: string) => string): string | undefined {
  if (err?.code === 'POOLS_TOO_SMALL' && err.details) {
    const key = Number(err.details.maxGroups) > 0 ? 'product.dash.err.poolsTooSmall' : 'product.dash.err.tooFewForDraw'
    return fill(tr(key), err.details)
  }
  return err?.message
}
