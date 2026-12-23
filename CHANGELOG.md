# Changelog

What changed in each version of Munto, newest first. Each version's section is also its release notes on
GitHub.

## Unreleased

- A clearer Overview. Without a budget, a pot's jar now has a line at your usual, so a month above it shows
  in the jar. The month's totals sit in a centred box no wider than the sum, on one line on a wide screen, and take
  less room on a phone. The empty Budget page is centred too
- Change your currency once you have data, under Settings or in the setup guide. After a warning and a
  backup, every transaction counts at the European Central Bank's rate of its day, and your budgets, funds,
  goals, savings plan, expected income and recurring costs are converted at today's rate. Rules with an
  amount keep matching payments in the currency you typed them in. Changing back puts back every amount you
  haven't changed in between
- Calmer waiting. While the next page loads, the one you're on dims under a slim line, and only a slow one
  shows its outline first; pages fade into each other, and a pot's jar flies from the Overview to its place
  on the Budget page or above its transactions. A sync, AI suggestions and Where to cut wait in place, with a
  line or grey rows where the answer lands, so nothing jumps when it comes. With reduced motion, nothing moves
- Munto in Dutch or French: choose your language in the setup guide or under Settings. The menu, the setup
  guide, Settings and messages follow it, and so do dates, the built-in pots' names and what the AI writes.
  The other pages follow in the next version
- Restoring a backup never changes where your data goes. Your AI settings stay as they are on this computer
  (off on a new one), and so does your Enable Banking setup. On a computer without one, tick a box to bring
  back the backup's, only for a backup you made yourself
- Restoring a backup brings back plain-text and starter sorting rules only; a regex you wrote by hand is left
  out, so that no rule can freeze Munto
- A backup exported in the browser (`npm run ui` or `npm start`) leaves out your Enable Banking key. The desktop
  app's export and the copies to your cloud folder still have it
- The backup folder for daily copies is now chosen in the desktop app only, and so is saving the
  backup passphrase. In the browser, Export backup asks for it each time. A folder and passphrase you already
  saved keep working

## 0.6.0 (2026-12-14)

- An encrypted backup you can take to a new computer, copied to a cloud folder of your choice every day
- Your AI key is kept in your system's keychain, not in a file
- Your Enable Banking key is kept in your system's keychain too. A key file from an older version moves
  there by itself, and is only removed once the keychain gives the key back
- A new version brings your database up to date once, with a backup from just before
- This changelog, which is also each release's notes
- A payment your bank corrects after booking it is no longer counted twice, and keeps its pot
- Choose your country, currency and number style in the setup guide or under Settings. Your own currency
  can only change before there are transactions or typed amounts
- A new logo: a jar with coins in it, like your pots, in place of the euro coin
- Amounts in another currency count in your own, at the European Central Bank's rate of their day. The original
  amount stays visible, with "≈" and what it counts as. PayPal payments get their own amount back

## 0.5.0 (2026-12-01)

- Click a transaction to see it in full, in a side panel
- Rent paid to a person is found, and the page is now Recurring costs
- Sports and Taxes are now pots of their own
- You choose your pots while setting up, and add one from the Overview
- Changing pots no longer pushes out your older daily backups
- When your bank fails during a sync, Munto says so in plain words
- You can make your own pots, and switch off the ones you don't use

## 0.4.3 (2026-11-25)

- You can see when the AI is busy suggesting pots

## 0.4.2 (2026-11-25)

- The update check only accepts this project's own release pages
- The bank's window doesn't carry the link's secret, and its tab can't steer Munto's
- The Download button's tab can't steer Munto's
- A downloaded copy says when a new version is out, with a link to download it

## 0.4.1 (2026-11-24)

- Connecting a bank in the desktop app opens its own window again, in front

## 0.4.0 (2026-11-24)

- The first public version
