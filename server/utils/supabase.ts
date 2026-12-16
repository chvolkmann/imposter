/*
 * Settings come from the environment. Vercel's Supabase integration adds them under several names,
 * sometimes with a prefix, so they are found by how they end.
 */
function env(...endings: string[]) {
  for (const ending of endings) {
    const name = Object.keys(process.env).find(key => (key === ending || key.endsWith(`_${ending}`)) && process.env[key])
    if (name) return process.env[name]
  }
}

export function databaseUrl() {
  return env('POSTGRES_URL', 'DATABASE_URL')
}

/** What phones need to listen for changes. Only ever contains the key that is meant to be public. */
export function realtimeConfig() {
  const url = env('SUPABASE_URL')
  const key = env('SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_ANON_KEY')
  return url && key ? { url, key } : null
}

/** Tells the phones on a channel to fetch the latest state. Carries no game data. */
export async function announceChange(channel: string) {
  const config = realtimeConfig()
  if (!config) return
  try {
    const response = await fetch(`${config.url}/realtime/v1/api/broadcast`, {
      method: 'POST',
      headers: { 'apikey': config.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: [{ topic: channel, event: 'changed', payload: {} }] }),
      signal: AbortSignal.timeout(2000),
    })
    if (!response.ok) console.warn('Realtime announcement refused:', response.status, await response.text())
  }
  catch (error) {
    // Phones also check on their own, so the game goes on, just less promptly.
    console.warn('Realtime announcement failed:', error)
  }
}
