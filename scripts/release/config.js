'use strict';

module.exports = {
  // Public Supabase hosts (already shipped inside the app bundle), used to stop a
  // release from pairing the wrong build profile with the wrong database.
  supabaseHosts: {
    production: 'ykfbvrkqzzyyeheblhye.supabase.co',
    preview: 'isezzedrbdomyhfuqjak.supabase.co'
  },
  // Play's API calls the internal track "internal" or "qa", depending on the page of its docs.
  playTracks: { internal: ['internal', 'qa'], closed: ['alpha'], open: ['beta'], production: ['production'] },
  // The longest "What's New" text each store takes, per language.
  notesLimit: { ios: 4000, android: 500 }
};
