// Account is built but not released. While this is off, Home shows no Account row, account
// links do nothing, and no Supabase client starts. The emulator build with the fake account
// client ignores this switch. Turning it on is BIO-75.
export const ACCOUNTS_RELEASED = false;
