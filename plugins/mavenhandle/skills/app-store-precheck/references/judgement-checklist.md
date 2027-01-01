# Judgement checklist (after the scan)

The script checks configuration. Much of what App Review and Google Play decide is a
judgement about what the app does, what it says about itself and what the submission
includes. This list covers that part. You, the agent, work through it by reading the
project and asking the user; nothing here is automated.

Sources, read on 2027-01-01:

- Apple: [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)
  (the page says *Last Updated: October 16, 2026*). Guideline numbers below link to it.
- Google Play: Play Console Help pages on
  [account deletion](https://support.google.com/googleplay/android-developer/answer/13327111),
  [user-generated content](https://support.google.com/googleplay/android-developer/answer/9876937),
  [AI-generated content](https://support.google.com/googleplay/android-developer/answer/13985936),
  [the Data safety section](https://support.google.com/googleplay/android-developer/answer/10787469),
  [User Data](https://support.google.com/googleplay/android-developer/answer/10144311) and
  [preparing an app for review](https://support.google.com/googleplay/android-developer/answer/9859455).

If the user's submission date is well after that, tell them the guidelines may have
changed and to check the current page for anything that matters.

## How to work through it

1. Run the scan first (see SKILL.md). Then decide which sections below apply: section 1
   always, the rest by what the app does. Say which you skipped and why.
2. For each item, give one of: **OK** (you saw the evidence, name the file), **Problem**
   (name the file and what is missing), **Ask** (only the user or the store listing can
   answer; ask the question) or **Not applicable**.
3. Never state that an app *will* be approved or rejected. Say what the guideline asks
   and what you found.
4. Keep this separate from the scanner's findings in your reply, so the user can tell
   a file check from your reading.

## 1. Every submission

- **Demo account and live back end** (Apple [2.1](https://developer.apple.com/app-store/review/guidelines/#2.1);
  Play, preparing for review). If the app has a login, the reviewer needs working
  credentials, and the server must be up during review. Apple also asks for no
  placeholder text or empty websites.
  *Look for:* a login screen; `lorem ipsum`, "TODO", "coming soon" in user-facing strings;
  links to pages that do not exist yet. *Ask:* whether review credentials and any
  one-time-password or MFA workaround are in the review notes (Apple) or the App access
  declaration in Play Console.
- **Review notes and What's New** (Apple [2.3.1](https://developer.apple.com/app-store/review/guidelines/#2.3.1),
  [2.3.12](https://developer.apple.com/app-store/review/guidelines/#2.3.12)). New features
  must be described specifically in the Notes for Review; Apple says generic descriptions
  will be rejected. Significant changes belong in What's New.
  *Ask:* for the notes text, and compare it with what changed in the code.
- **Privacy policy, in two places** (Apple [5.1.1(i)](https://developer.apple.com/app-store/review/guidelines/#5.1.1);
  Play User Data policy). Both stores want a link in the store metadata *and* inside the
  app. Apple also wants it to say what is collected, who it is shared with, how long it
  is kept and how to request deletion.
  *Look for:* a privacy link in settings, onboarding or the sign-up screen. *Ask:* for the
  URL, and read it against the SDKs in the project.
- **Google Play Data safety form** (Play, Data safety). Required for every app on Play,
  including testing tracks and apps that collect nothing; data collected by SDKs counts.
  *Ask:* whether it is filled in; list the analytics, ads, crash and AI SDKs you saw so the
  user can check the form against them.
- **Metadata** (Apple [2.3.3](https://developer.apple.com/app-store/review/guidelines/#2.3.3),
  [2.3.7](https://developer.apple.com/app-store/review/guidelines/#2.3.7),
  [2.3.10](https://developer.apple.com/app-store/review/guidelines/#2.3.10)). Screenshots
  show the app in use, not only a splash or login screen. The app name is at most 30
  characters, with no prices or borrowed trademarks. No names or imagery of other mobile
  platforms, such as "Android" or "Google Play", in the app or its iOS metadata.
  *Look for:* the display name (`CFBundleDisplayName`, `app.json` `name`) and its length;
  "Android" or "Google Play" in iOS-visible strings. *Ask:* for the store text if it is
  not in the repo (some projects keep it in `fastlane/metadata`).

## 2. Accounts and login

- **Login only when it is needed** (Apple [5.1.1(v)](https://developer.apple.com/app-store/review/guidelines/#5.1.1v)).
  If the app has no significant account-based features, people must be able to use it
  without signing in.
  *Look for:* a sign-in wall in front of content that does not depend on an account.
- **Account deletion** (Apple 5.1.1(v); Play account deletion). Apple: an app that creates
  accounts offers deletion within the app. Play: an in-app path *and* a working web link
  where people who have uninstalled the app can still request deletion; the page must
  name the app or developer as the store listing does. Play also blocks updates while the
  Data safety form's data-deletion questions are incomplete.
  *Look for:* the delete flow and whether it deletes data or only signs out. The scanner's
  `account-deletion-missing` is a heuristic; confirm either way. *Ask:* for the web link
  (Play).
- **Third-party login** (Apple [4.8](https://developer.apple.com/app-store/review/guidelines/#4.8)).
  If Google, Facebook or similar login sets up the primary account, an equivalent
  privacy-preserving option must also be offered, unless one of 4.8's exceptions applies.
  The scanner flags the library; whether an exception applies is a question for the user.

## 3. Personal data, permissions and AI services

- **Sharing data with a third-party AI service** (Apple [5.1.2(i)](https://developer.apple.com/app-store/review/guidelines/#5.1.2)).
  Apple asks that the app clearly disclose when personal data is shared with third
  parties, *including with third-party AI*, and get explicit permission first.
  *Look for:* AI SDKs or endpoints (`openai`, `@anthropic-ai/sdk`, `@google/generative-ai`,
  `api.openai.com`, a proxy of your own that forwards to one) and what goes into the
  request: chat text, photos, voice, health or contact data. Then look for a screen that
  names the AI provider and asks before the first such request. A line buried in the
  privacy policy alone is not what this asks for.
- **Consent and withdrawal** (Apple 5.1.1(ii)). Collection of user or usage data needs
  consent, with an easy way to withdraw it, and paid features must not depend on
  granting data access.
- **Permissions are not a condition of use** (Apple [5.1.1(iv)](https://developer.apple.com/app-store/review/guidelines/#5.1.1),
  5.1.2(i)). The app must not require push notifications, location or tracking to use
  it, and should offer an alternative when a permission is declined (for example typing
  an address instead of sharing location).
  *Look for:* a permission prompt on first launch that blocks the app when declined.
- **Optional contact details** (Apple 5.1.1(x)). Asking for a name or email is fine only
  when it is optional and nothing depends on it.

## 4. By kind of app

Apply only the subsections that fit. Say which ones you applied.

### User-generated content, chat and social features

Apple [1.2](https://developer.apple.com/app-store/review/guidelines/#1.2) (which names AI
content creation apps too) asks for all four: filtering of objectionable material, a way
to report content with timely responses, blocking of abusive users, and published contact
information. Google Play asks for terms of use, in-app reporting and blocking of users,
and, for 1:1 messaging, in-app blocking.
*Look for:* report and block actions on posts, profiles and messages, and where a report
goes (an email, a table, a moderation tool). A report button that does nothing is a Problem.

### Apps that generate content with AI

Google Play's AI-generated content policy covers chatbots and image or video generators:
users must be able to report or flag offensive output **inside the app, without leaving
it**, and the app must prevent restricted content. Apple 1.2 applies too (above).
*Look for:* a report or flag control on generated output; any input or output filtering.

### Kids

Apple [1.3](https://developer.apple.com/app-store/review/guidelines/#1.3): in the Kids
Category, no links out, purchases or other distractions except behind a parental gate,
and no third-party analytics or advertising (narrow exceptions). "For Kids" and "For
Children" in metadata are reserved for that category ([2.3.8](https://developer.apple.com/app-store/review/guidelines/#2.3.8)).
*Look for:* ads and analytics SDKs, external links and purchase screens without a gate.
*Ask:* whether the app is in the Kids Category or aimed at children.

### Health and medical

Apple [1.4.1](https://developer.apple.com/app-store/review/guidelines/#1.4.1): accuracy
claims need disclosed data and methodology; measuring things like blood pressure or blood
oxygen with the phone's sensors alone is not permitted; the app should remind users to
check with a doctor. A link to regulatory clearance, if there is one, goes with the
submission.
*Look for:* measurement claims in UI text and the store description; a "talk to a doctor"
reminder.

### Regulated services

Apple [5.1.1(ix)](https://developer.apple.com/app-store/review/guidelines/#5.1.1): banking
and financial services, healthcare, gambling, legal cannabis, air travel, crypto exchanges
and apps that need sensitive information should be submitted by the legal entity that
provides the service, not an individual developer.
*Ask:* whether the developer account belongs to that company.

### Subscriptions and in-app purchases

Apple [3.1.2(c)](https://developer.apple.com/app-store/review/guidelines/#3.1.2): before
asking someone to subscribe, say clearly what they get for the price. Apple
[2.1(b)](https://developer.apple.com/app-store/review/guidelines/#2.1): purchases must be
complete, visible to the reviewer and working; if one cannot be found, the review notes
say why.
*Look for:* the paywall text (what is included, price, period) and whether every product
configured in the store is reachable in the build under review.

### Thin apps, templates and web wrappers

Apple [4.2](https://developer.apple.com/app-store/review/guidelines/#4.2): an app should
do more than repackage a website. Apple [4.3](https://developer.apple.com/app-store/review/guidelines/#4.3):
no near-copies under several bundle IDs, and no apps indistinguishable from what is
widely available in saturated categories.
*Look for:* a WebView as the whole app (the scanner's `remote-content-loader` covers one
form of this), very few screens, or the same codebase shipped under several names.
*Ask:* what the app offers that its website or similar apps do not. This is the reviewer's
judgement; the honest answer is often "it depends".

### Hidden or remotely switched features

Apple [2.5.19](https://developer.apple.com/app-store/review/guidelines/#2.5.19): no hidden,
dormant or undocumented features; functionality should be clear to users and App Review.
*Look for:* checks that change behaviour during review (a reviewer account, a review-date
flag, IP or region checks around features), and remote flags that turn on features not in
the build App Review saw. Feature flags for a staged rollout are normal; say what the flag
controls and whether the reviewer can reach it.
