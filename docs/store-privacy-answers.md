# Store privacy answers for version 1.1.0

What to declare in App Store Connect (App Privacy) and Play Console (Data safety) when accounts and the leaderboard are on. A person fills in the forms. The answers follow the [privacy policy](privacy-and-data.md); change both together. A version with crash reports or metrics needs new answers.

## App Store: App Privacy

Data collected: **Yes**. Used for tracking: **No**, for every type.

| Apple's type | What it is here | Purpose | Linked to the person |
| --- | --- | --- | --- |
| Contact Info → Email Address | Account email | App Functionality | Yes |
| Contact Info → Name | With Google sign-in, the name of the Google account. The app does not use it | App Functionality | Yes |
| Identifiers → User ID | Username, and the account's own number | App Functionality | Yes |
| Usage Data → Product Interaction | XP with Language and time | App Functionality | Yes |

Not declared:

- Audio: recordings stay on the device.
- Bug reports: they meet all four points of Apple's "optional disclosure". They are rare, optional, not used for ads or tracking, and the learner types their name and sends each one.
- Age group: asked on the device, not stored and not sent.
- Emails sent to the account address: Resend keeps them for 30 days, and its backups for 7 more. The address is declared above as Contact Info → Email Address.
- Internet address and type of device: in Supabase's technical records for at most 7 days, to keep accounts safe. Apple lets you leave out an address that is not retained. These are, for some days, so **check this point with the legal advice (BIO-225)**: the matching type would be Diagnostics → Other Diagnostic Data.

Other fields: Privacy Policy URL (required), and User Privacy Choices URL → the account deletion page (optional).

## App Store: review

- Account deletion is in the app: pelican → first row of the menu → Delete account.
- Sign in with Apple is offered beside Google.
- Give Apple a test account with an email and a password. Make it on Prod just before submitting.
- The leaderboard shows usernames that learners choose, which Apple treats as user-generated content (guideline 1.2). The server refuses reserved and offensive ones, and a learner can report one with Report a bug on the board.

## Google Play: Data safety

- Collects or shares required user data: **Yes, collects**. Shares: **No** (Supabase and Resend, which sends the account emails, work for us, and Google and Apple sign-in are started by the learner).
- Encrypted in transit: **Yes**.
- A way to ask for deletion: **Yes**. Account deletion URL → the account deletion page. It works without the app.

| Google's type | What it is here | Required or optional | Purpose |
| --- | --- | --- | --- |
| Personal info → Email address | Account email | Optional | Account management |
| Personal info → Name | With Google sign-in, the name of the Google account | Optional | Account management |
| Personal info → User IDs | Username, and the account's own number | Optional | App functionality, Account management |
| App activity → Other actions | XP with Language and time. Google's own example for this type is gameplay | Optional | App functionality |

No type is processed only for a moment ("ephemerally").

Also in Play Console: App access → sign-in details of a test account, and Target audience, which decides if the Families rules apply (BIO-225).
