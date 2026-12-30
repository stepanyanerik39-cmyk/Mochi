# Security Specification & Hardened Rules Audit

## 1. Data Invariants
1. User profiles under `/users/{userId}` are strictly private to `{userId}` (`request.auth.uid == userId`) with verified email (`request.auth.token.email_verified == true`), and no blanket `list` access is allowed.
2. Subscription entitlements under `/users/{userId}/entitlements/float_mochi` require a valid `stripeSessionId` (`^cs_[a-zA-Z0-9_]+$`), `stripeSubscriptionId` (`^sub_[a-zA-Z0-9_]+$`), `amountCents == 200` ($2/month), `currency == 'usd'`, valid `status`, bounded `currentPeriodEnd`, server-signed 64-128 hex HMAC `receiptToken`, and server timestamps (`unlockedAt` immutable, `updatedAt == request.time`).
3. Legacy `/users/{userId}/entitlements/mochi_code` remains read-compatible with immutable `$4` (`amountCents == 400`) rules.
4. User preferences under `/users/{userId}/settings/{settingId}` enforce bounded string lengths (`behaviorPrompt <= 2000`), valid enums (`voiceName`, `visionPolicy`), valid numeric web-companion `scale` (`0.5 <= scale <= 2.0`, distinct from the desktop overlay/CLI `0.45 <= scale <= 1.40`), and server-timestamped `updatedAt`.
5. Only the verified owner account (`admin@example.com` with `email_verified == true`) is recognized as owner override.

## 2. Adversarial Payloads Tested ("Dirty Dozen")
1. **Cross-user profile read**: Authenticated user `bob` tries `get /users/alice` -> Denied (`uid != userId`).
2. **PII collection scrape**: Authenticated user tries `list /users` -> Denied (`allow list: if false`).
3. **Unverified email spoof**: Token claims `email: 'admin@example.com'` with `email_verified: false` -> Denied (`email_verified == true` required).
4. **UID mismatch on create**: `bob` writes `/users/bob` with `uid: 'alice'` -> Denied (`data.uid == userId`).
5. **Shadow field injection**: Payload adds `isOwner: true` or `isAdmin: true` to `/users/bob` -> Denied (`hasOnly` keys check).
6. **Fake cheap subscription amount**: `float_mochi` entitlement sets `amountCents: 1` instead of `200` -> Denied (`data.amountCents == 200`).
7. **Invalid Stripe session/subscription prefix**: Entitlement uses `stripeSessionId: 'fake_123'` or `stripeSubscriptionId: 'bad'` -> Denied (`matches('^cs_...')` and `matches('^sub_...')`).
8. **Short / forged non-hex receiptToken**: Entitlement sets `receiptToken: 'free'` -> Denied (`size() >= 64 && matches('^[a-f0-9]+$')`).
9. **Client timestamp forgery**: `createdAt`, `unlockedAt`, or `updatedAt` set to past client Date instead of `request.time` -> Denied (`== request.time`).
10. **Immutable field mutation on sync**: Update changes `unlockedAt`, `stripeSessionId`, `amountCents`, or `uid` on `/users/bob/entitlements/float_mochi` -> Denied (`affectedKeys().hasOnly(...)` + equality invariant).
11. **Oversized behaviorPrompt DoS**: `behaviorPrompt` is 50KB string -> Denied (`size() <= 2000`).
12. **Poisoned document ID**: Document ID contains spaces or 500-char string -> Denied (`isValidId` regex + length `<= 128`).
