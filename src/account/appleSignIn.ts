import * as Apple from 'expo-apple-authentication'
import * as Crypto from 'expo-crypto'
import { Platform } from 'react-native'

export type AppleSignIn = {
  available(): Promise<boolean>
  // Null when the learner closes Apple's sheet.
  signIn(): Promise<{ token: string; nonce: string } | null>
}

export const appleSignIn: AppleSignIn = {
  async available() {
    return Platform.OS === 'ios' && Apple.isAvailableAsync()
  },
  async signIn() {
    const nonce = Array.from(Crypto.getRandomBytes(32), (byte) => byte.toString(16).padStart(2, '0')).join('')
    try {
      const { identityToken } = await Apple.signInAsync({
        requestedScopes: [Apple.AppleAuthenticationScope.EMAIL],
        // Apple gets the hash and Supabase the nonce itself, so a token taken from elsewhere does not match.
        nonce: await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, nonce)
      })
      if (!identityToken) throw new Error('Apple sent no identity token')
      return { token: identityToken, nonce }
    } catch (error) {
      if ((error as { code?: string } | null)?.code === 'ERR_REQUEST_CANCELED') return null
      throw error
    }
  }
}
