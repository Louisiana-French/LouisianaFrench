# How Identity connects

Update this file in the same change when Identity behavior or this design changes. Words used here are defined in `CONTEXT.md`. The storage decision is [ADR 0005](adr/0005-supabase-auth-for-identity.md). The current spec is GitHub issue 275. The Supabase projects, auth settings and the `delete-account` function are in [Backend](backend.md). A diagrammed copy of this explainer is `docs/identity-connector.html`.

Home signs a learner in through one connector. Later features use that same connector for the learner’s id and a token. They never talk to Supabase themselves. `src/account/AccountProvider.js` creates that connector once, above the screens, when the app starts. It also reads the link that started the app and every link that arrives later, each one time. Home draws the Account window from it.

## The learner, today

A learner can study as a Guest. Home reads the Catalog and Learner Progress. Learner Progress is lesson history, Word mastery, Card review, XP, and streaks. It stays on the device. The square icon on Home opens a menu. Today that menu shows About Us, then Support — Account is built but switched off (`ACCOUNTS_RELEASED` in `src/constants/accounts.js`) so sign-in does not ship until Identity is ready to release. While it is off, links that return to the app from an account email do nothing, and no Supabase client starts. When Account returns, it will sit first in the menu and open a note from T-Boy. Sign in is the first screen. On an iPhone or iPad, Apple’s own button comes first. Google is a logo button. Create an account is text only and asks for a Display name, an email, and a password. Creating with email asks the learner to check that email and leaves them a guest until they confirm. Forgot password? is text only on Sign in. It emails a one-time link back to this app. Opening that link asks for a new password before Home can close the note. If saving fails, Not now signs the learner out on that phone and closes the note. A recovery return is not treated as Google. A guest will see Account. A signed-in learner will see Account with the Display name. The learner-facing word there is Account. The domain term remains Identity. Email, Google and Apple all return that same Identity. When Apple hides the learner’s address, the app does not show the one Apple made in its place. Support is a top-level menu row (not under About Us). It opens the same bug-report sheet as Report a bug on Home, after the menu closes, so the mail draft keeps the `[Louisiana Languages Bug]` subject stamp and the Device block. That sheet sits just above the keyboard, keeps Name, Email, and What happened? in view (scroll if needed), and keeps Cancel and Submit in a sticky row.

```mermaid
flowchart LR
  Home --> Catalog
  Home --> LearnerProgress["Learner Progress"]
```

Sign-in is added beside this path. It does not replace Learner Progress.

## One connector

An Identity is a signed-in learner. It has a stable id, an email, and a Display name. The Display name is not unique, and it is not the username stored with Learner Progress. A Guest is a learner with no Identity on the device they are using. The same Identity can be present on a phone and absent on the web.

Screens ask a connector. The connector is the only door. Supabase Auth sits behind it and is the first implementation. Email and password, Google and Apple come back as the same Identity.

```mermaid
flowchart LR
  subgraph now [Now]
    SignIn["Sign-in modal"]
    Progress["Learner Progress"]
  end
  subgraph later [Later]
    Leaderboard
    Chat
    Backup["Learner Progress backup"]
  end
  Connector["Identity connector"]
  Supabase["Supabase Auth"]
  SignIn --> Connector
  Leaderboard -.-> Connector
  Chat -.-> Connector
  Backup -.-> Connector
  Connector --> Supabase
```

Solid arrows are this sign-in work. Dashed arrows are later callers. They stop at the connector. Learner Progress stays beside Home and is not sent through the connector in this work.

### What a caller may ask

- **Who is here?** `getIdentity()` returns `{ id, email, displayName }`, or nothing for a Guest.
- **May I call another service?** `getAccessToken()` returns the current access token in memory, or nothing. The caller sends it as a bearer token on its own request. The refresh token stays inside the connector.
- **Did that change?** A subscription fires when an Identity appears or clears. That includes a session that Supabase ends itself, for example after the account was deleted on another device, which can take until the access token runs out. It also includes a learner who signed in with Apple, has no other sign-in linked, and stops the app from using their Apple account in iOS Settings: the app checks when it starts, when it comes back to the front, and when iOS says so. Losing the network does not clear the Identity, also when the app starts without it: the Identity comes from the session on the phone, and the username follows when the network is back.

Sign-up, email sign-in, Google, Apple, password reset, and sign-out are the write side of that same connector. Sign-out clears this device only, with or without network. Each request that opens a session has a time limit of 15 seconds, and is given up after it. A new way in gives up an older one that is still waiting: a link once it works, any other way at once. So a late answer cannot change who is signed in. Another device keeps its Identity. Lessons, XP, and the local username stay where they are.

## Where the session lives

The password is sent once and hashed by Supabase. The app does not store it. On iOS and Android each save creates a new key in the platform keystore, marked so a backup does not carry it to another device. The session itself is ciphertext in app storage. On the web there is no keystore, so the session sits in the origin’s `localStorage`. Any script on that origin can read it. That limit is accepted, and it is not how the phone stores the session.

A later feature never reads these stores. It asks the connector for a token.

A release build carries the public project URL and publishable key for its EAS profile. The connector reads `process.env.EXPO_PUBLIC_SUPABASE_URL` and `process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY` directly, so that build can contain them. A caller that passes its own values uses those instead. The secret key is not part of the build.

## Later callers

These are known. The Leaderboard has its connector calls. The other two are not built, and are not specified beyond the connector calls below.

### Leaderboard

The connector has the calls, but no screen shows the board yet. `connector.leaderboard` sends XP (`recordXp`), joins or leaves the board (`setLeaderboardOptIn`), and reads one week of one Language (`getLeaderboard`). A screen never gets the Supabase client or a token. The connector sends the calls with the token of the learner who is signed in, and it checks the shape of each answer before anyone uses it. What the server answers is in [Backend](backend.md#xp-events).

The board shows usernames. It never shows a Display name, an email or an `id`. A Guest can read the board, but nobody is on it before they set a username and join.

The total XP in Learner Progress stays on the device, and sign-in does not upload it. What goes up is a log of single XP awards, one event for each. `src/account/AccountProvider.js` starts the sending when the app starts and when another learner signs in. The log asks the connector who is signed in (`getIdentity()`) and whose session a call would carry (`getSessionUserId()`), and sends only when both are the learner who earned the XP. The rules are in [Backend](backend.md#the-xp-log-on-the-device).

### Chat

Chat uses the same two calls, plus the subscription. When an Identity appears, chat connects with `id` and the access token. When the learner signs out, the subscription fires and chat drops. A Guest is not in chat. Chat does not import Supabase, and it does not keep its own copy of the session.

### Backup and retrieval of Learner Progress

A later backup will save Learner Progress for an Identity and bring that progress back onto a device. A Guest keeps progress only on the device they are using. The backup will ask the connector for `id` and `getAccessToken()`, then talk to its own service. This sign-in work does not upload Learner Progress. How backup and retrieval work is not decided yet.

## What this work does not build

The connector does not upload Learner Progress, open a chat, or back up progress. Those stay future callers. Because they are limited to the id, the Display name, the access token, and the subscription, adding them does not mean opening Supabase, the keystore, or the password path again.
