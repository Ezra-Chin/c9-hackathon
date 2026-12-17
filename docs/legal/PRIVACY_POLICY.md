# Privacy Policy

**Last updated: 17 December 2026**

This policy explains what information **Recon** (the VALORANT scouting app made by Ezra for the Cloud9 x JetBrains "Sky's The Limit" Hackathon 2026) handles. Short version: **Recon doesn't collect any personal data about you, and everything it stores stays on your own computer.**

## 1. How Recon runs

Recon is a local app. When you start it, two things run on your machine:

- a small **local API** (Python, listening only on `127.0.0.1`), and
- the **website** in your browser (`localhost`), which asks that local API for every number.

Nothing is sent to me, and there is no Recon server online. Recon has no accounts, no logins, no sign-up or contact forms, no payments, no cookies, no analytics or tracking scripts and no ads.

## 2. What Recon stores (on your computer only)

| What | Where | What's in it |
|---|---|---|
| **Match database** | `pipeline/out/recon.duckdb` | The GRID match data you loaded (`make db`), plus any match files you upload in the app. Professional match data only, nothing about you. |
| **Uploaded match files** | `pipeline/out/uploads/` | Copies of the GRID files you chose to upload, so they can be re-loaded. |
| **Playbook** | `pipeline/out/playbook.duckdb` | The boards and notes you save in the Playbook. |
| **Your team list** | Your browser's local storage (`recon.myTeams`) | Team ID numbers you added under "My teams". |

All of this stays on your device and is **never sent to me or anyone else**. You can delete it at any time: delete the `pipeline/out/` folder, and clear this site's data in your browser settings.

Each view also has its own link (for example `#/team/79/maps/haven`). The part after the `#` is handled inside your browser.

## 3. Third parties your browser contacts

Recon itself never goes online, but the page loads two kinds of public files from other servers. Those connections share technical details such as your **IP address, browser type and the page that asked for the file**. Each provider handles that under its own privacy policy:

| Who | What for | When |
|---|---|---|
| **Google Fonts** (`fonts.googleapis.com`, `fonts.gstatic.com`) | Loads the Inter, JetBrains Mono and Space Grotesk fonts | When the app opens. See [Google's privacy policy](https://policies.google.com/privacy). |
| **valorant-api.com** (`media.valorant-api.com`) | Loads map images, minimaps and agent icons | When a page shows a map or agent. This is a community-run service, not Riot Games. |

Recon doesn't send these providers anything beyond what a normal page load does, and no match data or Playbook content is ever sent to them.

## 4. Information about professional players

Recon shows statistics about professional VALORANT teams and players, including their in-game names/handles and match performance (for example kills, deaths and agent picks). This comes from official esports match data provided by GRID eSports GmbH via Cloud9 for the hackathon, and covers public professional matches.

It is used only to analyse how teams play. Recon doesn't use it to identify, profile or contact anyone outside of that, and doesn't combine it with other personal information.

If you are a player (or represent one) and something looks wrong, or you'd like information about you corrected or removed, email **ezrachin05@gmail.com** and I'll look into it.

## 5. Children

Recon isn't aimed at children and doesn't knowingly collect information from anyone, including children.

## 6. Changes to this policy

If Recon starts handling information differently, I'll update this policy and change the date at the top.

## 7. Contact

Questions or requests: **Ezra**, [ezrachin05@gmail.com](mailto:ezrachin05@gmail.com).
