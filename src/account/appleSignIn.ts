import * as Apple from 'expo-apple-authentication'
import * as Crypto from 'expo-crypto'
import { Platform } from 'react-native'

export type AppleSignIn = {
  available(): Promise<boolean>
  // Null when the learner closes Apple's sheet.
  signIn(): Promise<{ token: string; nonce: string } | null>
  // A code that works once and lets the server end the app's access to the Apple account. Null as above.
  authorize(): Promise<string | null>
  // Whether the learner stopped this app from using the Apple account.
  stopped(appleId: string): Promise<boolean>
  // Calls back when the learner stops the app in iOS Settings. Returns how to stop listening.
  onRevoked(listener: () => void): () => void
}

export const appleSignIn: AppleSignIn = {
  async available() {
    return Platform.OS === 'ios' && Apple.isAvailableAsync()
  },
  async signIn() {
    const nonce = Array.from(Crypto.getRandomBytes(32), (byte) => byte.toString(16).padStart(2, '0')).join('')
    const credential = await openSheet({
      requestedScopes: [Apple.AppleAuthenticationScope.EMAIL],
      // Apple gets the hash and Supabase the nonce itself, so a token taken from elsewhere does not match.
      nonce: await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, nonce)
    })
    if (!credential) return null
    if (!credential.identityToken) throw new Error('Apple sent no identity token')
    return { token: credential.identityToken, nonce }
  },
  async authorize() {
    const credential = await openSheet({ requestedScopes: [] })
    if (!credential) return null
    if (!credential.authorizationCode) throw new Error('Apple sent no authorization code')
    return credential.authorizationCode
  },
  async stopped(appleId) {
    // NOT_FOUND is no answer: expo-apple-authentication also gives it when the question itself failed.
    return await Apple.getCredentialStateAsync(appleId) === Apple.AppleAuthenticationCredentialState.REVOKED
  },
  onRevoked(listener) {
    if (Platform.OS !== 'ios') return () => {}
    const subscription = Apple.addRevokeListener(listener)
    return () => subscription.remove()
  }
}

async function openSheet(options: Apple.AppleAuthenticationSignInOptions) {
  try {
    return await Apple.signInAsync(options)
  } catch (error) {
    if ((error as { code?: string } | null)?.code === 'ERR_REQUEST_CANCELED') return null
    throw error
  }
}
