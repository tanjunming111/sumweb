// Supabase Auth still checks the password. Only this server can resolve the owner email.
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'apikey, content-type, authorization',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store'
}
function result(body: unknown, status = 200) {
  return Response.json(body, { status, headers })
}
function key(kind: string, legacy: string) {
  return JSON.parse(Deno.env.get(kind) || '{}').default || Deno.env.get(legacy)
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { headers })
  if (req.method !== 'POST') return result({}, 405)
  if (!req.headers.get('content-type')?.startsWith('application/json')) return result({}, 415)
  const input = await req.json().catch(() => null)
  const password = input?.password
  if (typeof password !== 'string' || !password || password.length > 1024) return result({error:'invalid_credentials'}, 400)
  try {
    const base = Deno.env.get('SUPABASE_URL')
    const secret = key('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY')
    const api = key('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY')
    const lookup = await fetch(base + '/rest/v1/rpc/owner_login_email', {
      method:'POST',
      headers:{apikey:secret, 'Content-Type':'application/json',
        ...(secret.startsWith('eyJ') ? {Authorization:'Bearer '+secret} : {})},
      body:'{}'
    })
    if (!lookup.ok) return result({}, 503)
    const email = await lookup.json()
    if (!email) return result({}, 429)
    const auth = await fetch(base + '/auth/v1/token?grant_type=password', {
      method:'POST', headers:{apikey:api,'Content-Type':'application/json'},
      body:JSON.stringify({email,password})
    })
    if (auth.status===429) return result({}, 429)
    if (!auth.ok) return result({error:'invalid_credentials'}, 400)
    const {access_token, refresh_token, expires_at} = await auth.json()
    return result({access_token, refresh_token, expires_at})
  } catch {
    return result({}, 503)
  }
})
