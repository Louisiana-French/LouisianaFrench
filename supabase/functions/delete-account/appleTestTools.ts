// Made for each test and never saved.
export async function throwawayKey() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
  const lines = btoa(String.fromCharCode(...der)).match(/.{1,64}/g) ?? []
  const label = 'PRIVATE KEY'
  return { pem: [`-----BEGIN ${label}-----`, ...lines, `-----END ${label}-----`, ''].join('\n'), publicKey: pair.publicKey }
}

export function idToken(claims: Record<string, string>): string {
  return `e30.${btoa(JSON.stringify(claims)).replace(/=+$/, '')}.sig`
}
