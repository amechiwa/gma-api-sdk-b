# `GopayClient` — Library Usage Guide

A JavaScript usage guide for the `GopayClient` class in `gma.js`. The library exposes **GoPay Merchant App** through `client.GMA()`, **GoPay Customer Web** through `client.GopayCustomer()`, and **GoBiz Web** through `client.GobizWeb()`. Each service has its own credential store and public operations.

This README explains how to use every public operation, how operation results determine the next business step, and how to handle cases that require additional verification. It also documents client configuration, credential events, data models, validation rules, and the TypeScript source contract. Examples use the library's exact method and property names.

> **Scope.** This guide covers the standalone `gma.js` file and does not prescribe a package name. Feature availability depends on the account.

## Contents

1. [Requirements and first use](#1-requirements-and-first-use)
2. [Client configuration and session persistence](#2-client-configuration-and-session-persistence)
3. [GoPay Merchant App: sign-in and account access](#3-gopay-merchant-app-sign-in-and-account-access)
4. [GoPay Merchant App: locations, QRIS, and payments](#4-gopay-merchant-app-locations-qris-and-payments)
5. [GoPay Merchant App: payouts and payout accounts](#5-gopay-merchant-app-payouts-and-payout-accounts)
6. [GoPay Customer Web: account information and recipients](#6-gopay-customer-web-account-information-and-recipients)
7. [GoPay Customer Web: transfer preparation and execution](#7-gopay-customer-web-transfer-preparation-and-execution)
8. [GoBiz Web: access and business activity](#8-gobiz-web-access-and-business-activity)
9. [Credential events and reliable persistence](#9-credential-events-and-reliable-persistence)
10. [Data models and interpreting results](#10-data-models-and-interpreting-results)
11. [Error handling, validation, and operational safeguards](#11-error-handling-validation-and-operational-safeguards)
12. [Public method index](#12-public-method-index)
13. [TypeScript contract and constants](#13-typescript-contract-and-constants)
14. [License and integration notes](#14-license-and-integration-notes)

## 1. Requirements and first use

The implementation uses Node.js `crypto`, `events`, global `fetch`, and `AbortSignal.timeout`. Node.js 18 or later provides these runtime APIs. The examples use ESM syntax and can run from `.mjs` files.

```js
import { GopayClient } from "./gma.js";
const client = new GopayClient();
const merchant = client.GMA();
const customer = client.GopayCustomer();
const business = client.GobizWeb();
```

These examples use ESM imports from `gma.js`. Node.js can import its named
exports from the standalone CommonJS file.

The three service groups share one `GopayClient` instance and maintain separate credential stores. GoPay Customer Web setup has explicit steps that take GoPay Merchant App credentials, as described in section 6.

| Service | Accessor | Credential store | Primary responsibility |
| --- | --- | --- | --- |
| GoPay Merchant App | `client.GMA()` | `client.tokens.gma` | Merchant sign-in, outlets, QRIS payments, refunds, cancellation, and payouts. |
| GoPay Customer Web | `client.GopayCustomer()` | `client.tokens.gopayCustomer` | Balance information, earnings, identity linking, transfer recipients, and transfers. |
| GoBiz Web | `client.GobizWeb()` | `client.tokens.gobizWeb` | GoBiz sign-in, session renewal, and journal-based business activity. |

The client **keeps credentials in memory** and never persists them. Authenticated
business operations renew an expired session and retry the same operation once
when the provider returns the recognized expired-token response. GoPay Customer
Web renewal also requires the explicit `gopayCustomerRefresh` client option;
without it, the original failure is returned. For operations that require a
specific outlet, select one with `selectBusinessLocation` or pass the
operation's `outletId` option. Payout submission and refunds cannot use the
shared `"*"` outlet selection.

### Choose a service group

Each accessor takes no arguments and synchronously returns the service object
for its product. Calling an accessor does not sign in or make a network
request; call an operation on the returned service to perform account work.

#### `GMA()` — use GoPay Merchant App operations

**Input:** None. **Returns:** `GMAService`.

Use `client.GMA()` for merchant sign-in, business locations, QRIS payments,
refunds, cancellations, payouts, and payout-account setup. These operations
use `client.tokens.gma` for authenticated merchant work. Sign-in methods take
their documented request values. Session-completion and refresh methods update
this set when they return credentials. Authenticated business calls refresh
and retry once after the exact expired-token response.

#### `GopayCustomer()` — use GoPay Customer Web operations

**Input:** None. **Returns:** `GopayCustomerService`.

Use `client.GopayCustomer()` for GoPay Customer Web account information,
recipient lookup, and transfers. These account and transfer operations use
`client.tokens.gopayCustomer`. `refreshWalletSession` takes an explicit
refresh token in `request.token`; [its method guide](#61-refreshwalletsessionrequest--establish-or-renew-gopay-customer-web-credentials)
identifies the GoPay Merchant App token for the initial exchange and the latest
GoPay Customer Web token for later renewals. Set `gopayCustomerRefresh` to
enable automatic renewals after that initial exchange. `connectWalletIdentity`
takes the GoPay Merchant App access token in `request.metadata.token` and
renews that service's session when needed.

#### `GobizWeb()` — use GoBiz Web operations

**Input:** None. **Returns:** `GobizWebService`.

Use `client.GobizWeb()` for GoBiz sign-in, session renewal, and business
activity searches. `signIn` and `refreshSession` update
`client.tokens.gobizWeb`; `startSignIn` only starts the flow, and journal
searches use the stored access token. An expired access response refreshes the
GoBiz Web session and retries the journal search once.

### Reading an operation result

```js
const profile = await merchant.getBusinessProfile();
console.log(profile.data.user.full_name);
console.log(profile.data.merchant.outlet_name);
```

This method's `GMASuccess` result has `success: true`. Response types with a
boolean `success`, including sign-in responses, `CustomerResponse`, and
`GMARawResponse`, must be checked before using their `data`. Calls can also
throw when inputs are invalid, credentials are missing, the request times out,
or a provider refuses the operation.

## 2. Client configuration and session persistence

### Create a client with saved session details

```js
import { randomBytes, randomUUID } from "node:crypto";
import { GopayClient } from "./gma.js";
const savedSessionId = await db.client.session_id.get();
const savedUniqueId = await db.client.unique_id.get();
const sessionId = savedSessionId || randomUUID();
const uniqueId = savedUniqueId || randomBytes(8).toString("hex");
const customerRefreshCredentials = {
    clientId: process.env.GOPAY_CUSTOMER_CLIENT_ID,
    clientSecret: process.env.GOPAY_CUSTOMER_CLIENT_SECRET,
    externalUserToken: process.env.GOPAY_CUSTOMER_EXTERNAL_USER_TOKEN,
};
if (!savedSessionId)
    await db.client.session_id.update(sessionId);
if (!savedUniqueId)
    await db.client.unique_id.update(uniqueId);
const client = new GopayClient({
    sessionId,
    uniqueId,
    tokens: {
        gma: {
            accessToken: await db.gma.access_token.get(),
            refreshToken: await db.gma.refresh_token.get(),
        },
        gopayCustomer: {
            accessToken: await db.gopay_customer.access_token.get(),
            refreshToken: await db.gopay_customer.refresh_token.get(),
            identityToken: await db.gopay_customer.identity_token.get(),
        },
        gobizWeb: {
            accessToken: await db.gobiz_web.access_token.get(),
            refreshToken: await db.gobiz_web.refresh_token.get(),
        },
    },
    outletId: (await db.gma.outlet_id.get()) || "*",
    deviceToken: (await db.gma.device_token.get()) || undefined,
    nativeDeviceToken: (await db.gma.native_device_token.get()) || undefined,
    webDeviceToken: (await db.gopay_customer.web_device_token.get()) || undefined,
    gopayCustomerRefresh: customerRefreshCredentials,
    timeoutMs: 30_000,
});
```

Here `db` is the application's persistent store; use stable storage keys and keep the values across restarts. If `sessionId` and `uniqueId` are omitted, the client generates them in memory, and a later client instance cannot retrieve those generated values.

### Configuration reference

All properties belong to `GopayClientOptions` (also exported as `GMAClientOptions`).

| Option | Purpose | Behavior when omitted |
| --- | --- | --- |
| `tokens.gma.accessToken`, `tokens.gma.refreshToken` | Merchant credentials. | Empty strings. |
| `tokens.gopayCustomer.accessToken`, `refreshToken`, `identityToken` | GoPay Customer Web credentials and linked identity. | Empty strings. |
| `tokens.gobizWeb.accessToken`, `refreshToken` | GoBiz credentials. | Empty strings. |
| `gopayCustomerRefresh` | Credentials for automatic GoPay Customer Web renewal. | Disabled. |
| `outletId` | Default merchant business location. | `"*"` (shared selection). |
| `sessionId` | Identity of this client session. | Random UUID. |
| `uniqueId` | Device identifier reused by this client. | Random eight-byte hexadecimal string. |
| `deviceToken` | General device credential. | Empty string. |
| `nativeDeviceToken` | Native merchant device credential. | Empty string. |
| `webDeviceToken` | GoPay Customer Web device credential. | Empty string. |
| `timeoutMs` | Maximum time for each HTTP request, including renewal and retry. | `30000` milliseconds; invalid or nonpositive values select the default. |
| `device` | Partial override of the `DeviceConfig` profile. | Built-in merchant device profile. |
| `gmaBaseUrl` | Alternative GoPay Merchant App service location. | Library default. |
| `authBaseUrl` | Alternative merchant sign-in service location. | Library default. |
| `goBizBaseUrl` | Alternative GoBiz Web service location. | Library default. |
| `customerWebBaseUrl` | Alternative GoPay Customer Web service location. | Library default. |
| `customerRefreshTokenBaseUrl` | Alternative GoPay Customer Web credential-renewal location. | Uses `authBaseUrl`. |
| `customerIdentityBaseUrl` | Alternative GoPay Customer Web identity-linking service location. | Library default. |
| `customerIdentityClientId` | Identity-linking client identifier. | `CUSTOMER_IDENTITY_CLIENT_ID`. |

Advanced service-location overrides should only be used when your deployment has an approved alternative. A service-specific override does not change the other service groups.

### Device profile

`device?: Partial<DeviceConfig>` accepts these property names. Defaults exist for all required fields; you normally override only fields relevant to your own established device identity.

| Group | `DeviceConfig` properties |
| --- | --- |
| Application and versions | `acceptLanguage`, `appType`, `appId`, `appVersion`, `authSDKVersion`, `cvSDKVersion`, `sourceApp` |
| Device identity | `deviceOS`, `phoneModel`, `phoneMake`, `platform`, `d1`, `m1`, `e2`, `codecKey` |
| Locale and user context | `location`, `timezone`, `gojekTimezone`, `userType`, `userLocale`, `gojekCountryCode`, `gojekServiceArea?`, `helpVersion?`, `locationAccuracy?` |
| Presentation and notifications | `pushTokenType`, `theme` |
| Device credentials | `deviceToken`, `nativeDeviceToken`, `webDeviceToken` |

Treat device identity values and credentials as sensitive configuration. The client applies this profile to requests that use device fields. Sign-in and identity methods still require their documented account credentials and other inputs.

### GoPay Merchant App `useCredentials(tokens)` — restore merchant credentials

**Input:** `GopayTokenPair` with `accessToken` and `refreshToken`. **Returns:** `void`.

```js
client.GMA().useCredentials({
    accessToken: await db.gma.access_token.get(),
    refreshToken: await db.gma.refresh_token.get(),
});
```

This restores only the GoPay Merchant App credentials in memory. Changed
values emit GoPay Merchant App token events; the method does not write to your
database. Restore GoPay Customer Web credentials with
[`customer.useCredentials`](#77-usecredentialstokens--restore-gopay-customer-web-credentials)
and GoBiz Web credentials with
[`business.useCredentials`](#85-usecredentialstokens--restore-gobiz-credentials).

### Selecting and retaining an outlet

```js
const locations = await client.GMA().listBusinessLocations();
const selected = locations.data.outlets.find((outlet) => outlet.id === outletIdChosenByUser);
if (!selected)
    throw new Error("Selected business location is unavailable");
client.GMA().selectBusinessLocation({ outletId: selected.id });
await db.gma.outlet_id.update(selected.id);
```

A method-level `outletId` applies to that **one operation** and does not change the client default. `selectBusinessLocation(...)` changes the default for subsequent merchant operations. Passing an empty value, whitespace, `"null"`, or `"undefined"` resets the selection to `"*"`. `requestPayout` requires a concrete outlet. `refundPayment` requires a concrete merchant ID, resolved from `merchantId`, then `outletId`, then the selected client outlet.

---

## 3. GoPay Merchant App: sign-in and account access

Use `const merchant = client.GMA()`. The staged sign-in methods check eligibility, present the provider's verification methods, send and verify a code, list eligible merchant accounts, and exchange the selected account for a session. If the first token exchange requests another factor, continue with the provider's 2FA details and finish with the `challenge` grant. `completeOtpLogin` is a separate completion method for an OTP token obtained by another flow. These values have different roles: do not interchange `otp_token`, `verification_token`, `2fa_token`, `"1fa_token"`, or a GoPay Merchant App access or refresh token.

The examples use the business's phone number and verification code as values obtained from its sign-in interface. `merchantAuth` below means the application-provisioned client credentials required by the exported sign-in request types; `gma.ts` does not provide a public method to read them.

```js
const merchantAuth = {
    clientId: process.env.GMA_SIGN_IN_CLIENT_ID,
    clientSecret: process.env.GMA_SIGN_IN_CLIENT_SECRET,
};
// customerProvidedMerchantPhone and codeEnteredByUser are entered by the user.
// Never print them to application logs.
```

The eligibility check returns an envelope only. It does not return a sign-in flow or verification method. Start a normal sign-in attempt with `flow: "login_1fa"`; use `flow: "login_2fa"` only after the token exchange explicitly requests the additional factor.

### 3.1 `checkMerchantLogin(request)` — determine sign-in eligibility

**Input:** `GMAEligibilityRequest` with `phone: string`. **Returns:** `GMAEligibilityResponse` with `success`, `http_status`, and `errors`. It contains no `data` object.

```js
const eligibility = await merchant.checkMerchantLogin({
    phone: customerProvidedMerchantPhone,
});
if (!eligibility.success) {
    console.error(eligibility.errors);
    throw new Error("Merchant sign-in eligibility could not be confirmed");
}
```

This check does not send a verification code or create a session. If it succeeds, request the provider's available verification methods.

### 3.2 `getMerchantLoginOptions(options)` — offer verification methods

**Input:** `MerchantLoginMethodsOptions` with `transactionId` and `request: AuthLoginMethodsRequest`. **Returns:** `AuthLoginMethodsResponse`, including `methods`, an optional `default_method`, a `verification_id`, and `is_multiple_method`.

```js
import { randomUUID } from "node:crypto";
const transactionId = randomUUID(); // Keep this ID for the entire sign-in attempt.
const loginOptions = await merchant.getMerchantLoginOptions({
    transactionId,
    request: {
        phone_number: customerProvidedMerchantPhone,
        country_code: "+62",
        email: "",
        device_verification_token_id: "",
        client_id: merchantAuth.clientId,
        client_secret: merchantAuth.clientSecret,
    },
});
if (!loginOptions.success) {
    throw new Error("Merchant sign-in methods could not be loaded");
}
const verificationMethod = loginOptions.data.default_method ?? loginOptions.data.methods[0];
if (!verificationMethod)
    throw new Error("No verification method was returned");
```

Show the returned `methods` in the sign-in interface and preselect `default_method` when it is present. The provider's `default_method` remains valid even when it is not repeated in `methods`; send its exact value unchanged. If there is no default, use a method from `methods`. Keep `transactionId` consistent throughout the attempt.

### 3.3 `sendLoginCode(options)` — begin the selected verification

**Input:** `MerchantLoginCodeOptions` with `transactionId` and `request: AuthCvsInitiateRequest`. **Returns:** `AuthCvsInitiateResponse` with optional `otp_token`, `challenge_id`, and `otp_length`.

```js
const codeChallenge = await merchant.sendLoginCode({
    transactionId,
    request: {
        verification_id: loginOptions.data.verification_id,
        flow: "login_1fa",
        verification_method: verificationMethod,
        country_code: "+62",
        email_address: null,
        client_id: merchantAuth.clientId,
        phone_number: customerProvidedMerchantPhone,
        client_secret: merchantAuth.clientSecret,
        is_multiple_method: loginOptions.data.is_multiple_method ?? null,
        device_verification_token_id: null,
    },
});
if (!codeChallenge.success) {
    throw new Error("The verification code could not be sent");
}
```

For this first factor, use `flow: "login_1fa"`. When the result contains `otp_token`, pass it to verification as `data.otp_token`. When it contains `challenge_id`, pass that as `data.challenge_id`. Use only the identifier returned for this attempt.

### 3.4 `verifyLoginCode(options)` — verify the entered code

**Input:** `VerifyMerchantLoginCodeOptions` with `transactionId` and `request: AuthCvsVerifyRequest`. **Returns:** `AuthCvsVerifyResponse`, containing either `verification_token` or `2fa_token`.

```js
const verification = await merchant.verifyLoginCode({
    transactionId,
    request: {
        client_id: merchantAuth.clientId,
        client_secret: merchantAuth.clientSecret,
        flow: "login_1fa",
        verification_method: verificationMethod,
        verification_id: loginOptions.data.verification_id,
        data: {
            otp: codeEnteredByUser,
            otp_token: otpTokenFromCodeChallenge,
        },
    },
});
if (!verification.success) {
    throw new Error("Merchant sign-in verification did not succeed");
}
```

This example uses the initiation result's `otp_token`. If that result instead
contains `challenge_id`, make the same verification call with
`data: { otp: codeEnteredByUser, challenge_id: challengeIdFromCodeChallenge }`;
send the identifier returned for that attempt, never both identifiers.

`verification.data.verification_token` is used for account listing and is not an access token. A `2fa_token` is a continuation value, not an account-list token or an access token. The documented additional-factor branch below begins when the first token exchange returns `auth:error:need_2fa`; do not try to list accounts with a `2fa_token`.

The additional-factor flow happens after account selection, when the first
`completeMerchantSignIn` call requests it. See [the 2FA continuation](#additional-merchant-verification-login_2fa) below.

### 3.5 `listMerchantAccounts(options)` — select an eligible account

**Input:** `MerchantAccountSelectionOptions`, including the first-factor
`verification_token`, the same `transactionId`, and an `AuthAccountListRequest`.
**Returns:** `AuthAccountListResponse` with `account_list` and `"1fa_token"`.

```js
const accounts = await merchant.listMerchantAccounts({
    transactionId,
    verificationToken: verificationTokenFromFirstFactor,
    request: {
        client_id: merchantAuth.clientId,
        client_secret: merchantAuth.clientSecret,
    },
});
if (!accounts.success) {
    throw new Error("Merchant accounts could not be loaded");
}
const chosenAccount = accounts.data.account_list.find((account) => account.account_id === accountIdChosenByUser);
if (!chosenAccount)
    throw new Error("Selected merchant account is unavailable");
```

`verificationTokenFromFirstFactor` is the `verification_token` returned by
`verifyLoginCode`. This example applies only when that value is present; a
`2fa_token` cannot be used for account listing.

Account enumeration does not itself sign in. In a multi-account application, display the available accounts and use the account deliberately selected by the user.

### 3.6 `completeMerchantSignIn(options)` — establish the merchant session

**Input:** `CompleteMerchantSignInOptions`, with an `AuthCvsTokenRequest` or
`AuthChallengeTokenRequest` and `AuthTokenExchangeOptions`. **Returns:**
`AuthTokenExchangeResponse` with `data.access_token`, `refresh_token`, optional
`device_token`, and optional `dbl_enabled`.

For account-based completion:

```js
const completed = await merchant.completeMerchantSignIn({
    request: {
        grant_type: "cvs",
        account_id: chosenAccount.account_id,
        token: accounts.data["1fa_token"],
        client_id: merchantAuth.clientId,
        client_secret: merchantAuth.clientSecret,
        ext_user_token: null,
    },
    options: {
        transactionId,
        verificationToken: verificationTokenFromFirstFactor,
    },
});
if (!completed.success) {
    throw new Error("GoPay Merchant App sign-in was not completed");
}
await db.gma.access_token.update(completed.data.access_token);
await db.gma.refresh_token.update(completed.data.refresh_token);
if (completed.data.device_token) {
    await db.gma.device_token.update(completed.data.device_token);
}
```

#### Additional merchant verification (`login_2fa`)

The first account-based token exchange can reject with `GMAAPIError` whose
`status` is `403` and `code` is `auth:error:need_2fa`. This is an expected
request for another verification factor, not a successful sign-in. Its
`body.data` contains `default_method`, `methods`, `verification_id`, and
`2fa_token`. Keep the original `transactionId`. Show the methods from this
challenge, use its default when present or one of its listed methods, and send
the selected value unchanged.

Initiate the second factor with the challenge values:

```js
const secondCode = await merchant.sendLoginCode({
    transactionId,
    request: {
        verification_id: verificationIdFromChallenge,
        flow: "login_2fa",
        verification_method: methodSelectedFromChallenge,
        country_code: "+62",
        email_address: null,
        client_id: merchantAuth.clientId,
        phone_number: customerProvidedMerchantPhone,
        client_secret: merchantAuth.clientSecret,
        is_multiple_method: challengeIsMultipleMethod,
        device_verification_token_id: null,
        "2fa_token": twoFactorToken,
    },
});
if (!secondCode.success) {
    throw new Error("The additional verification code could not be sent");
}
```

The values named `verificationIdFromChallenge`, `methodSelectedFromChallenge`,
`challengeIsMultipleMethod`, and `twoFactorToken` come from the challenge
error. Set `challengeIsMultipleMethod` to its returned value, or `null` if it
is absent. If `default_method` is present, use it; otherwise use a method from
`methods`.

For an initiation response containing `otp_token`, verify the second code as
follows:

```js
const secondVerification = await merchant.verifyLoginCode({
    transactionId,
    request: {
        client_id: merchantAuth.clientId,
        client_secret: merchantAuth.clientSecret,
        flow: "login_2fa",
        verification_method: methodSelectedFromChallenge,
        verification_id: verificationIdFromChallenge,
        data: {
            otp: codeEnteredForSecondFactor,
            otp_token: secondOtpToken,
        },
    },
});
if (!secondVerification.success) {
    throw new Error("Additional merchant verification did not succeed");
}
```

If initiation returned `challenge_id`, use `data: { otp: codeEnteredForSecondFactor,
challenge_id: secondChallengeId }` instead. The successful verification's
`verification_token` goes in `AuthTokenExchangeOptions.verificationToken`.
Finish by exchanging the same `2fa_token` with the `challenge` grant:

```js
const completedChallenge = await merchant.completeMerchantSignIn({
    request: {
        grant_type: "challenge",
        token: twoFactorToken,
        client_id: merchantAuth.clientId,
        client_secret: merchantAuth.clientSecret,
        ext_user_token: null,
    },
    options: {
        transactionId,
        verificationToken: secondFactorVerificationToken,
    },
});
if (!completedChallenge.success) {
    throw new Error("GoPay Merchant App sign-in was not completed");
}
await db.gma.access_token.update(completedChallenge.data.access_token);
await db.gma.refresh_token.update(completedChallenge.data.refresh_token);
if (completedChallenge.data.device_token) {
    await db.gma.device_token.update(completedChallenge.data.device_token);
}
```

`secondFactorVerificationToken` is the successful second verification's
`verification_token`. Do not restart sign-in or repeat the first `cvs`
exchange to satisfy this challenge.

On success, `client.tokens.gma` is updated automatically and change events are emitted. The application must still persist the tokens.

### 3.7 `completeOtpLogin(request)` — finish an existing OTP-based attempt

**Input:** `GMAOTPTokenRequest` (`otp_token`, `otp`). **Returns:** `GMAOTPTokenResponse` with merchant credential data.

```js
const signedIn = await merchant.completeOtpLogin({
    otp_token: otpTokenFromExistingAttempt,
    otp: codeEnteredByUser,
});
if (!signedIn.success) {
    throw new Error("GoPay Merchant App sign-in was not completed");
}
await db.gma.access_token.update(signedIn.data.access_token);
await db.gma.refresh_token.update(signedIn.data.refresh_token);
if (signedIn.data.device_token) {
    await db.gma.device_token.update(signedIn.data.device_token);
}
```

This method **completes** an existing OTP attempt; it does not send a code.
It also updates the in-memory device credential when one is returned; persist
that value if the same device identity must be restored after restart.

### 3.8 `refreshMerchantSession()` — renew merchant credentials

**Input:** None. Uses `client.tokens.gma.refreshToken`. **Returns:** `AuthRefreshTokenResponse` with `data: TokenResponse`.

```js
const renewed = await merchant.refreshMerchantSession();
await db.gma.access_token.update(renewed.data.access_token);
await db.gma.refresh_token.update(renewed.data.refresh_token);
if (renewed.data.device_token) {
    await db.gma.device_token.update(renewed.data.device_token);
}
```

A missing refresh token causes an immediate error. Refreshing replaces **both** in-memory merchant tokens, and optionally the device credential. Persist both returned tokens even if only the access token appeared expired; refresh-token rotation is supported.

---
## 4. GoPay Merchant App: locations, QRIS, and payments

### 4.1 `listBusinessLocations()` — discover available outlets

**Input:** None. **Returns:** `OutletsResponse` with `data.outlets` and `data.meta` (`size`, `total`, `total_suspended`).

```js
const result = await merchant.listBusinessLocations();
for (const outlet of result.data.outlets) {
    console.log(outlet.id, outlet.outlet_name, outlet.suspension_status);
}
```

Each `Outlet` includes its address, business categories, product availability, and merchant/QR information. The list does not change the selected outlet. Keep the returned outlet IDs rather than deriving them from display names.

### 4.2 `getBusinessProfile(options?)` — inspect business identity

**Input:** Optional `BusinessProfileOptions` (`outletId?`). **Returns:** `ProfileResponse` with `data.user`, `data.merchant`, and `data.onboarding_status`.

```js
const profile = await merchant.getBusinessProfile({ outletId: selectedOutletId });
const { user, merchant: location } = profile.data;
console.log(user.full_name, location.outlet_name, location.aspi.nmid);
```

Use this when displaying the signed-in merchant's profile, business location, onboarding status, permissions, or payment acceptance information. Omitting `outletId` uses the client's current selection.

### 4.3 `selectBusinessLocation(options)` — change the working outlet

**Input:** `BusinessLocationOptions` (`outletId`). **Returns:** `void`.

```js
merchant.selectBusinessLocation({ outletId: selectedOutletId });
await db.gma.outlet_id.update(selectedOutletId);
```

This updates the **in-memory default** for subsequent merchant actions. It does not validate the outlet against the provider and does not save the selection. Use a location ID from `listBusinessLocations()` and persist it if the choice must survive restarts. The default `"*"` is not a substitute for a concrete outlet when creating a payout or refund.

### 4.4 `createQRISPayment(options)` — create a payable QRIS transaction

**Input:** `CreateQRISOptions` (`grossAmount`, optional `label`, optional `outletId`). **Returns:** `QRISChargeResponse` with transaction, QR, payment-link, merchant, and expiry details.

```js
const charge = await merchant.createQRISPayment({
    grossAmount: 125_000,
    label: "Invoice INV-2026-001",
    outletId: selectedOutletId,
});
const { transaction_id, qr_string, payment_link, expiry_time } = charge.data;
// Store transaction_id with the relevant sale/invoice in your application.
// Render qr_string in your own QR display and offer payment_link to the payer.
console.log({ transaction_id, qr_string, payment_link, expiry_time });
```

`grossAmount` accepts a safe whole-number rupiah amount or an integer string (`QRISAmount`), from **IDR 1 to IDR 10,000,000**. `label` defaults to an empty string and cannot exceed **40 UTF-16 code units**. The created transaction begins in `pending` status; creation is not proof of payment. The response also provides `order_id`, `gross_amount`, `transaction_time`, `merchant`, and relevant payer actions.

Treat QR strings and payment links as payment instruments. Where creation returns an uncertain outcome, reconcile the transaction before generating a second charge.

### 4.5 `checkPaymentStatus(options)` — check the latest payment outcome

**Input:** `PaymentLookupOptions` (`transactionId`, optional `outletId`). **Returns:** `TransactionStatusResponse` with `data.transaction_status` and transaction identifiers.

```js
const status = await merchant.checkPaymentStatus({
    transactionId: charge.data.transaction_id,
    outletId: selectedOutletId,
});
switch (status.data.transaction_status) {
    case "settlement":
        console.log("Payment settled");
        break;
    case "pending":
        console.log("Awaiting payment");
        break;
    case "expire":
    case "cancel":
        console.log("Payment is no longer payable");
        break;
    default:
        console.log("Current payment status:", status.data.transaction_status);
}
```

Supported status values are `pending`, `settlement`, `cancel`, `expire`, `partial_refund`, and `refund`. The response also includes timing, amount, order ID, payment type, and optional settlement/issuer/acquirer fields. Do not equate a successful status inquiry with a settled payment; inspect `transaction_status` explicitly.

### 4.6 `getPaymentDetails(options)` — inspect the complete transaction view

**Input:** `PaymentLookupOptions` (`transactionId`, optional `outletId`). **Returns:** `UnifiedTransactionResponse`.

```js
const details = await merchant.getPaymentDetails({
    transactionId: charge.data.transaction_id,
    outletId: selectedOutletId,
});
console.log(details.data.header.label);
console.log(details.data.body.contents);
```

This is the richer merchant-facing transaction view. It can contain display sections, notices, additional footer rows, and actions such as `OPEN_REFUND_PAGE` or `OPEN_DYNAMIC_QRIS_PAGE`. These actions and presentation rows describe available business options; they do **not** execute a refund automatically. Retain the `arguments` object when displaying a provider-supplied action.

### 4.7 `refundPayment(options)` — return funds to the payer

**Input:** `RefundPaymentOptions` with `transactionId`, `refundId`, `amount`, optional `reason`, optional `merchantId`, and optional `outletId`. **Returns:** `RefundTransactionResponse`.

```js
import { randomUUID } from "node:crypto";
const refundId = randomUUID();
// Save refundId with the intended original transaction before submitting.
const refund = await merchant.refundPayment({
    transactionId: originalTransactionId,
    refundId,
    outletId: selectedOutletId,
    amount: 25_000,
    reason: "Customer-approved partial refund",
});
console.log(refund.data.transaction_status, refund.data.refund_amount);
```

Amounts must be **positive safe integers** in rupiah. `refundId` and `transactionId` must not be blank, and the merchant location must be concrete. A reason, when supplied, is limited to **240 UTF-16 code units**; it defaults to an empty string. `merchantId` resolves from the explicit `merchantId`, then the supplied `outletId`, then the current outlet. The business result identifies a full `refund` or `partial_refund`.

Confirm the original charge and the available refundable amount through your business process. The library does not locally check refund eligibility or remaining refundable balance. Preserve `refundId` and reconcile an ambiguous result rather than automatically submitting again.

### 4.8 `cancelPayment(options)` — cancel a transaction

**Input:** `PaymentLookupOptions` (`transactionId`, optional `outletId`). **Returns:** `CancelTransactionResponse`.

```js
const cancelled = await merchant.cancelPayment({
    transactionId: originalTransactionId,
    outletId: selectedOutletId,
});
console.log(cancelled.data.transaction_status);
```

Use cancellation for a transaction that is eligible to be cancelled; it is not a replacement for refunding a settled charge. If completion is uncertain, check the transaction status before making another cancellation attempt.

---

## 5. GoPay Merchant App: payouts and payout accounts

### 5.1 `reviewPayout(options?)` — review available settlement funds

**Input:** Optional `PayoutConfirmationOptions` (`outletId?`, `walletType?`). **Returns:** `PayoutConfirmationResponse`.

```js
const review = await merchant.reviewPayout({
    outletId: selectedOutletId,
    walletType: "qris",
});
const payout = review.data;
console.log({
    available: payout.effective_balance,
    minimum: payout.min_settlement_amount,
    maximum: payout.max_settlement_amount,
    canEditAmount: payout.is_amount_editable,
    receivingBank: payout.payout_account.bank_name,
    accountHolder: payout.payout_account.owner_name,
});
```

This **does not move funds**. It returns `effective_balance`,
`min_settlement_amount`, `max_settlement_amount`, `is_amount_editable`, the
configured `payout_account`, `odp_overflow_balance`, `odp_remaining_limit`,
and `wallet_type`. `walletType` defaults to `"qris"`; `requestPayout` submits
QRIS payouts. Review immediately before showing or confirming the amount.

### 5.2 `requestPayout(options)` — submit a manual QRIS payout

**Input:** `SubmitPayoutOptions` (`amount`, optional `outletId`). **Returns:** `PayoutSubmissionResponse` containing `data.payout_id` and `data.detail_path`.

```js
const amount = 100_000;
if (amount < review.data.min_settlement_amount ||
    amount > review.data.max_settlement_amount) {
    throw new Error("Payout amount is outside the current permitted range");
}
const submitted = await merchant.requestPayout({
    amount,
    outletId: selectedOutletId,
});
console.log(submitted.data.payout_id, submitted.data.detail_path);
// Save payout_id with the outlet's payout record for later reconciliation.
```

`amount` must be a positive safe integer. A real outlet is mandatory: an empty outlet or `"*"` is rejected. Payout submission has no caller-supplied idempotency key in this library. Obtain user approval, keep a business-side submission record, and reconcile unclear results before attempting another submission. The latest payout review is the correct source for account and amount constraints.

### 5.3 `getPayoutDetails(options)` — review payout progress and details

**Input:** `PayoutDetailsOptions` (`payoutId`, optional `outletId`). **Returns:** `PayoutDetailResponse`.

```js
const details = await merchant.getPayoutDetails({
    payoutId: submitted.data.payout_id,
    outletId: selectedOutletId,
});
for (const section of details.data.body.contents) {
    for (const row of section.rows)
        console.log(row.label, row.value);
}
```

Use the ID returned by `requestPayout`. The result is a **presentation-oriented** payout detail view (`header`, sections, rows), not a stable flat accounting record. Interpret labels, values, and optional copy/color/icon attributes as display data; do not build settlement accounting solely on a formatted label.

### 5.4 `validateGoPaySavingsAccount(request)` — check a GoPay Savings account

**Input:** `ValidateGPTUAccountRequest` (`accountNo`). **Returns:** `GMARawResponse`.

```js
const accountCheck = await merchant.validateGoPaySavingsAccount({
    accountNo: savingsAccountNumber,
});
if (!accountCheck.success) {
    console.log(accountCheck.errors);
}
```

The account number must not be blank. This only checks the provided account; it **does not** register or confirm a payout account. The result retains the provider's variable `data` structure rather than promising a fixed account-verification model.

### 5.5 `addPayoutBankAccount(request)` — register a receiving bank

**Input:** `RegisterBankAccountRequest` (`bankCode`, `accountNo`, `accountName`). **Returns:** `GMARawResponse`.

```js
const registration = await merchant.addPayoutBankAccount({
    bankCode: selectedBankCode,
    accountNo: confirmedAccountNumber,
    accountName: confirmedAccountHolder,
});
console.log(registration.success);
```

All three input values must be nonblank. The method starts bank-account
registration and returns `GMARawResponse`. Its `data` is JSON data rather
than a typed verification result, so it does not guarantee a
`verification_token`. If a successful result contains that field, use its
exact value with `confirmPayoutBankAccount`; if it does not, there is no
verification token to pass. Confirm the destination and account holder with
the business owner before using it for payouts.

### 5.6 `confirmPayoutBankAccount(request)` — finish receiving-bank setup

**Input:** `VerifyBankAccountRequest` (`verificationToken`). **Returns:** `GMARawResponse`.

```js
const confirmation = await merchant.confirmPayoutBankAccount({
    verificationToken: bankRegistrationVerificationToken,
});
console.log(confirmation.success);
```

Use the verification token returned by the registration result; it must not
be blank. This confirms an existing registration rather than registering
another account.

---

## 6. GoPay Customer Web: account information and recipients

Use `const customer = client.GopayCustomer()` for these GoPay Customer Web
operations. Account information, earnings, recipient, bank, and transfer
methods require `client.tokens.gopayCustomer.accessToken`; the library rejects
calls before submission if it is missing. After the initial exchange,
`gopayCustomerRefresh` enables one automatic renewal and retry for the exact
expired-token response. `connectWalletIdentity` uses the **GoPay Merchant
App** access token in `request.metadata.token`, so its recovery uses the GoPay
Merchant App refresh token.

For `refreshWalletSession`, the application supplies the authorized
credentials and external-user token explicitly. This example configuration is
application-owned; the library does not expose these values through a getter:

```js
const customerAuth = {
    clientId: process.env.GOPAY_CUSTOMER_CLIENT_ID,
    clientSecret: process.env.GOPAY_CUSTOMER_CLIENT_SECRET,
    externalUserToken: process.env.GOPAY_CUSTOMER_EXTERNAL_USER_TOKEN,
};
```

### 6.1 `refreshWalletSession(request)` — establish or renew GoPay Customer Web credentials

**Input:** `GopayCustomerRefreshTokenRequest` with `client_id`, `client_secret`, `ext_user_token`, `grant_type: "refresh_token"`, and `token`. **Returns:** `GopayCustomerRefreshTokenResponse` with updated GoPay Customer Web access and refresh tokens, and possibly a device token.

```js
if (!client.tokens.gma.refreshToken) {
    throw new Error("The GoPay Merchant App refresh token is required for the initial exchange");
}
const customerWebSession = await customer.refreshWalletSession({
    client_id: customerAuth.clientId,
    client_secret: customerAuth.clientSecret,
    ext_user_token: customerAuth.externalUserToken,
    grant_type: "refresh_token",
    token: client.tokens.gma.refreshToken,
});
await db.gopay_customer.access_token.update(customerWebSession.data.access_token);
await db.gopay_customer.refresh_token.update(customerWebSession.data.refresh_token);
if (customerWebSession.data.device_token) {
    await db.gma.device_token.update(customerWebSession.data.device_token);
    await db.gopay_customer.web_device_token.update(customerWebSession.data.device_token);
}
```

For the initial GoPay Customer Web exchange, pass the GoPay Merchant App
refresh token. On later renewals, pass the latest GoPay Customer Web refresh
token returned by this method:

```js
const savedCustomerRefreshToken = client.tokens.gopayCustomer.refreshToken;
if (!savedCustomerRefreshToken) {
    throw new Error("The latest GoPay Customer Web refresh token is required");
}
const renewedCustomerWebSession = await customer.refreshWalletSession({
    client_id: customerAuth.clientId,
    client_secret: customerAuth.clientSecret,
    ext_user_token: customerAuth.externalUserToken,
    grant_type: "refresh_token",
    token: savedCustomerRefreshToken,
});
await db.gopay_customer.access_token.update(renewedCustomerWebSession.data.access_token);
await db.gopay_customer.refresh_token.update(renewedCustomerWebSession.data.refresh_token);
if (renewedCustomerWebSession.data.device_token) {
    await db.gma.device_token.update(renewedCustomerWebSession.data.device_token);
    await db.gopay_customer.web_device_token.update(renewedCustomerWebSession.data.device_token);
}
```

Before this later renewal, restore the latest GoPay Customer Web refresh token
with the constructor or `customer.useCredentials`. Do not choose between token
families with a fallback. The method submits
exactly `request.token`; it does not decide which credential family the
caller intended. It replaces the in-memory GoPay Customer Web access and
refresh values, keeps the existing identity token, and updates general and
web device-token values when the response includes one. Persist every
returned credential needed after a restart.

Automatic renewal does not perform the initial exchange. Configure
`gopayCustomerRefresh` when constructing the client, complete the initial
exchange with the GoPay Merchant App refresh token, and persist the resulting
GoPay Customer Web access and refresh tokens. Later authenticated operations
use the latest stored GoPay Customer Web refresh token for automatic renewal.
The client never substitutes the GoPay Merchant App refresh token in this
step.

### 6.2 `connectWalletIdentity(options)` — connect the GoPay Customer Web identity

**Input:** `ConnectWalletIdentityOptions` with `request.metadata.token` set to the **GoPay Merchant App access token**, `request.additionalData`, and optionally `clientId`. **Returns:** `GopayCustomerIdentityTokenResponse` containing a `REDIRECT_WEBVIEW` action and identity credential.

```js
const identity = await customer.connectWalletIdentity({
    request: {
        metadata: { token: client.tokens.gma.accessToken },
        additionalData: null,
    },
    // clientId: yourIdentityClientId, // Optional override.
});
const action = identity.data.action;
await db.gopay_customer.identity_token.update(action.value.headers_data["x-identity-token"]);
// Your application decides whether and how to perform the redirect.
console.log(action.type, action.value.url, action.value.message);
```

The returned identity token is also stored in `client.tokens.gopayCustomer.identityToken`. The action describes a redirect for the application to handle; the library does not open a browser or complete an interactive screen on the user's behalf. GoPay Merchant App and GoPay Customer Web credentials remain distinct.

### GoPay Customer Web access for owner-linked accounts

A non-empty `client.tokens.gopayCustomer.accessToken` only means a value is
loaded; it does not establish owner-linked GoPay Customer Web access. Complete
the GoPay Customer Web session exchange and identity connection, then use
`listTransferBanks()` as a normal transfer setup step. With a successful
session exchange and identity connection, an account with owner-linked GoPay
Customer Web access returns bank choices; an account without that access
returns `GMAAPIError` status `401` and message `Invalid/Expired token`. The
same error can also mean the credential is invalid or expired. Attribute it
to account access only after confirming that the current GoPay Customer Web
credentials were restored and identity connection completed successfully.
The response contains no account ownership or access boolean. Because the
gateway uses this same response for an expired session and this account
restriction, automatic renewal may refresh the GoPay Customer Web session and
retry the bank-list call once before returning a persistent `401`. That result
still carries no ownership flag.

A successful `getWalletBalance()` call does not prove owner-linked access;
wallet balance information can be available for an account without the
owner-linked features. Do not send a transfer merely to check access.

```mermaid
flowchart TD
  merchant[GoPay Merchant App session] --> exchange[Initial GoPay Customer Web exchange]
  exchange --> identity[Connect GoPay Customer Web identity]
  identity --> banks[Load transfer bank choices]
  banks -->|choices returned| access[Owner-linked GoPay Customer Web features available]
  banks -->|401 Invalid/Expired token| check{Did the current session exchange and identity connection succeed?}
  check -->|yes| noAccess[401 persists: account has no owner-linked access]
  check -->|no| restore[Restore credentials and complete identity connection]
  restore --> exchange
```

### 6.3 `getBusinessEarnings(options?)` — review earnings over time

**Input:** Optional `{ startTime?: string; endTime?: string }`. **Returns:** `CustomerResponse<GoPayEarningData>` with `data.earnings: CustomerMoney`.

```js
const earnings = await customer.getBusinessEarnings({
    startTime: reportingPeriodStart,
    endTime: reportingPeriodEnd,
});
if (!earnings.success) {
    throw new Error("GoPay Customer Web earnings could not be loaded");
}
console.log(earnings.data.earnings);
```

Time bounds are inclusive and can be provided independently. The library passes each supplied string through without parsing or normalizing it. The TypeScript input does not define a timestamp format, so check the format required by your integration before supplying a bound. If an amount or formatted display value is absent, use the available `CustomerMoney` fields instead of assuming every field is populated.

### 6.4 `getWalletBalance()` — retrieve GoPay Customer Web balance information

**Input:** None. **Returns:** `CustomerRawResponse`.

```js
await customer.getWalletBalance();
if (!balance.success) {
    throw new Error("GoPay Customer Web balance could not be loaded");
}
console.log(balance.data);
```

The data is deliberately **unstructured** (`CustomerRawData`) because the implementation does not promise a stable balance-field schema. Do not assume `balance.data.balance` exists. Inspect the actual returned business data and select the fields appropriate for your own user interface.

### 6.5 `listSavedRecipients(options?)` — show saved transfer recipients

**Input:** Optional `TransferBeneficiaryListOptions` with `page`, `pageSize`, `hideSelfBeneficiary`, `accountType`, and `companyCode`. **Returns:** `CustomerResponse<TransferBeneficiary[]>`.

```js
const saved = await customer.listSavedRecipients({
    page: 1,
    pageSize: 20,
    hideSelfBeneficiary: true,
});
if (!saved.success) {
    throw new Error("Saved recipients could not be loaded");
}
for (const recipient of saved.data) {
    console.log(recipient.id, recipient.beneficiary_name, recipient.company_name);
}
```

Page defaults to `1` and page size to `10` when omitted or nonpositive. Optional filters are passed through when supplied. This operation lists recipients only; selecting a recipient for a new transfer is a separate step.

### 6.6 `listRecentRecipients(options?)` — show recent destinations

**Input:** Same `TransferBeneficiaryListOptions` as saved recipients. **Returns:** `CustomerResponse<TransferBeneficiary[]>`.

```js
const recent = await customer.listRecentRecipients({
    page: 1,
    pageSize: 10,
    accountType: selectedAccountType,
});
if (!recent.success) {
    throw new Error("Recent transfer destinations could not be loaded");
}
console.log(recent.data);
```

This draws from recent transfer history rather than the saved-recipient list. Pagination and optional filters behave as in `listSavedRecipients`. A recent recipient should not be treated as approved for a new transfer without user confirmation.

### 6.7 `listEWalletProviders()` — present supported receiving services

**Input:** None. **Returns:** `CustomerResponse<TransferReceivingMethodsData>` containing `accounts` and optional descriptions.

```js
const providers = await customer.listEWalletProviders();
if (!providers.success) {
    throw new Error("E-wallet providers could not be loaded");
}
for (const provider of providers.data.accounts) {
    console.log(provider.company_name, provider.company_code, provider.is_active, provider.is_blocked);
}
```

Use `company_name` and `company_code` for the provider picker. If several
records share a company code, show one provider choice while retaining the
records and their availability details. Check `is_active` and `is_blocked`
before offering a record. The picker does not collect the recipient's number.
A provider record's `account_id` is **not** that number.

### 6.8 `findTransferRecipient(options)` — resolve a selected destination

**Input:** `TransferRecipientLookupOptions` with `beneficiaryIdentifier` and optional `beneficiaryType`, `selectedAccountId`, `beneficiaryName`. **Returns:** `CustomerResponse<TransferBeneficiaryProfileData>`.

For an existing saved recipient:

```js
const recipientProfile = await customer.findTransferRecipient({
    beneficiaryIdentifier: selectedSavedRecipientId,
    beneficiaryType: "BENEFICIARY_ID",
});
if (!recipientProfile.success) {
    throw new Error("The saved transfer destination could not be resolved");
}
console.log(recipientProfile.data.preferred_destination);
```

For a newly entered recipient number with a selected receiving provider:

```js
const newRecipient = await customer.findTransferRecipient({
    beneficiaryIdentifier: recipientNumberInLocal08Format,
    beneficiaryType: "BENEFICIARY_PHONE_NO",
    beneficiaryName: selectedProvider.company_code,
});
if (!newRecipient.success) {
    throw new Error("The entered e-wallet destination could not be resolved");
}
```

Normalize a newly entered Indonesian number to local `08...` format
**before** calling this operation. Unlike `findGoPayRecipient`,
`findTransferRecipient` does not normalize the identifier for you. The
selected provider's `company_code` belongs in `beneficiaryName`. Use the
returned profile and selected destination for later steps; do not substitute
the provider-picklist `account_id` for the recipient number. Start a new-number
flow by asking for a new phone number after the provider is selected; do not
silently choose a saved or recent destination.

The response may contain `preferred_destination`, `destinations`, or both.
Present the returned destinations and use the one the payer selects. A
destination can omit optional fields; do not manufacture a missing `id`,
`account_id`, or `company_code` to continue a transfer.

### 6.9 `listTransferBanks(options?)` — show available transfer banks

**Input:** Optional `BeneficiaryBanksOptions` (`type?: "transfer"`, `showWithdrawalBlockStatus?`). **Returns:** `CustomerResponse<BeneficiaryBanksData>` with bank groups.

```js
const banks = await customer.listTransferBanks({
    type: "transfer",
    showWithdrawalBlockStatus: true,
});
if (!banks.success) {
    throw new Error("Transfer banks could not be loaded");
}
console.log({
    top: banks.data.top_banks,
    partners: banks.data.partner_banks,
    ourBanks: banks.data.our_banks,
    other: banks.data.other_banks,
    all: banks.data.banks,
});
```

The type is `"transfer"` and withdrawal block status is shown by default.
A bank can appear in more than one group. Preserve the returned groups and
their `is_active` and `is_withdrawal_blocked` values. If the interface shows
one row per bank, combine matching `bank_code` entries while keeping their
group and availability details; do not discard a row just because its display
name repeats.

### 6.10 `verifyBankRecipient(request)` — get the bank account name for confirmation

**Input:** `ValidateBankAccountRequest` (`bankCode`, `accountNumber`, optional `verificationToken`, optional `ownerName`). **Returns:** `ValidateBankAccountResponse` with `data.account_name`, `account_number`, `bank_name`, and related details.

```js
const verifiedBankAccount = await customer.verifyBankRecipient({
    bankCode: selectedBankCode,
    accountNumber: recipientAccountNumber,
});
if (!verifiedBankAccount.success) {
    throw new Error("The bank account could not be verified");
}
console.log(verifiedBankAccount.data.display_account_name);
```

Both bank code and account number must be nonblank. Present the returned
account name to the payer for confirmation. Use that returned name in the
transfer destination and `metadata.receiver_name`; do not replace it with a
name typed manually by the payer. A direct bank transfer needs a separate
provider-supplied `account_id` and `company_code`. This result has
`account_number` and `bank_code`; the library does not convert them into the
direct-destination fields. If your application has no separate provider result
with `account_id` and `company_code`, the documented methods do not provide
enough information to construct a bank transfer safely. Optional
`verificationToken` and `ownerName` values are passed through when supplied;
the library does not create them or decide when to provide them. This check
does not move funds or register a payout bank.

### 6.11 `findGoPayRecipient(request)` — find a GoPay account by phone

**Input:** `ValidateGoPayAccountRequest` (`phoneNumber`). **Returns:** `ValidateGoPayAccountResponse` with name, KYC, connection, and blocking details.

```js
const gopayRecipient = await customer.findGoPayRecipient({
    phoneNumber: recipientPhoneNumber,
});
if (!gopayRecipient.success) {
    throw new Error("The GoPay recipient could not be found");
}
console.log(gopayRecipient.data.name, gopayRecipient.data.is_blocked);
```

Phone input is normalized to Indonesia's `+62` format: punctuation is removed, a leading `0` is replaced with `+62`, an existing `62` prefix is retained, and an unprefixed number receives `+62`. After punctuation is removed, the input must contain **8–15 digits**. This is a GoPay-account lookup, not the provider selection performed by `listEWalletProviders()`.

---
## 7. GoPay Customer Web: transfer preparation and execution

A transfer is a **business process**, not a single method call. Select a
destination, confirm its details, check available routes and limits, select a
funding source, calculate the fee, ask for approval, then submit. Some
transfers require an additional PIN challenge.

```mermaid
flowchart LR
  destination[Choose bank or e-wallet] --> recipient[Enter or select recipient]
  recipient --> review[Review route and limits]
  review --> funding[Choose funding source]
  funding --> fee[Review fee and total]
  fee --> approval[Confirm transfer]
  approval --> pin{PIN requested?}
  pin -->|yes| verify[Verify PIN]
  verify --> submit[Submit the same transfer with proof]
  pin -->|no| submit
```

The bank-transfer examples that use a direct destination require an existing
provider result containing its exact `account_id` and `company_code`.
`verifyBankRecipient` returns the validated account details but does not derive
those destination identifiers; see [bank account validation](#610-verifybankrecipientrequest--get-the-bank-account-name-for-confirmation).
Do not construct the direct destination from the entered account number or bank
code.

### 7.1 `getTransferOptions(options)` — review transfer limits and route

**Input:** `TransferSettingsOptions`: one of the saved-recipient or direct-destination variants. **Returns:** `CustomerResponse<TransferSettingsData>`.

For a saved recipient and an already selected receiving method:

```js
const settings = await customer.getTransferOptions({
    destinationId: chosenReceivingMethodId,
    beneficiaryId: chosenBeneficiaryId,
    destinationType: "RECEIVING_METHOD_ID",
    amount: 75_000,
    currency: "IDR",
});
if (!settings.success) {
    throw new Error("Transfer limits and routes could not be loaded");
}
console.log(settings.data.amount_limit, settings.data.eta_in_minutes);
```

If a provider has supplied a direct destination to your application:

```js
const directSettings = await customer.getTransferOptions({
    destinationType: "DESTINATION_ACCOUNT_ID",
    destinationAccountId: selectedDirectDestination.account_id,
    destinationCompanyCode: selectedDirectDestination.company_code,
    amount: 75_000,
});
if (!directSettings.success) {
    throw new Error("Transfer limits and routes could not be loaded");
}
```

`amount` must be a positive safe integer. For a profile whose selected
destination is a receiving method, use the profile's `id` as `beneficiaryId`
and that destination's `id` as `destinationId`. The defaults are flow `"UMT"`
and destination type `"RECEIVING_METHOD_ID"`. For a direct destination, use
the `account_id` and `company_code` supplied for that destination as
`destinationAccountId` and `destinationCompanyCode`. `verifyBankRecipient`
returns `account_number` and `bank_code`; the library does not treat those as
the direct destination's `account_id` and `company_code`. The flow defaults to
`"direct_transfer"`. Currency
defaults to `"IDR"` in both cases. `disableGiftBanner` defaults to `false`,
and the beneficiary ID type defaults to `"BENEFICIARY_ID"` when a beneficiary
ID is present.

The result may include minimum and maximum amounts, preferred transfer route, insurance options, KYC requirements, and estimated timing. Treat absent optional fields as unavailable information, not as approval to bypass a condition.

### 7.2 `listTransferFundingSources(options)` — choose where the money comes from

**Input:** `TransferSourceAccountsOptions`, in saved-recipient or direct-destination form. **Returns:** `CustomerResponse<TransferAccountsData>`.

For a saved recipient:

```js
const funding = await customer.listTransferFundingSources({
    beneficiaryIdentifier: chosenBeneficiaryId,
    receivingMethodId: chosenReceivingMethodId,
    amount: 75_000,
    intent: "BANK_TRANSFER",
    type: "source",
});
if (!funding.success) {
    throw new Error("Funding options could not be loaded");
}
console.log(funding.data.methods, funding.data.accounts);
```

For a direct destination returned by the provider:

```js
const directFunding = await customer.listTransferFundingSources({
    destinationType: "DESTINATION_ACCOUNT_ID",
    accountId: selectedDirectDestination.account_id,
    companyCode: selectedDirectDestination.company_code,
    amount: 75_000,
});
if (!directFunding.success) {
    throw new Error("Funding options could not be loaded");
}
```

For a newly entered e-wallet number whose selected profile destination has a
receiving-method ID, use the same local `08...` number and the destination ID
returned by `findTransferRecipient`:

```js
const ewalletFunding = await customer.listTransferFundingSources({
    beneficiaryIdentifier: recipientNumberInLocal08Format,
    beneficiaryType: "BENEFICIARY_PHONE_NO",
    receivingMethodId: selectedReceivingMethodId,
    amount: 75_000,
});
if (!ewalletFunding.success) {
    throw new Error("Funding options could not be loaded");
}
```

All amounts must be positive safe integers. The defaults are
`intent: "BANK_TRANSFER"`, `type: "source"`, and `currency: "IDR"`. For a
saved or phone-based receiving-method destination,
`beneficiaryIdentifier` and `receivingMethodId` are mandatory. For a direct
destination, `accountId` and `companyCode` are mandatory. The method does not
change its `intent` based on the provider selected in the e-wallet picker.

The returned `methods`, `accounts`, and `virtual_accounts` groups may include
availability, balance, labels, and funding preferences. Show eligible choices
and require an explicit user selection.

`calculateTransferFee` and `sendTransfer` require a payment option token. No
method in this service converts a selected `TransferAccount` or its `id` to
that token. Do not send the account ID as the payment option token. If your
application cannot obtain the token from a provider result whose meaning is
documented, the funding result alone is not enough to continue safely.

### 7.3 `calculateTransferFee(options)` — disclose the total charge

**Input:** `TransferFeeOptions` with `paymentOptionToken`, `destinationId`, `accountId`, `amount`, and optional transfer settings. **Returns:** `CustomerResponse<TransferFeeData>`.

For a selected receiving-method destination, use its `id` as
`destinationId`, and its returned `account_id` and `company_code` for the other
destination fields:

```js
const feeQuote = await customer.calculateTransferFee({
    paymentOptionToken: selectedPaymentOptionToken,
    accountId: selectedDestination.account_id,
    destinationId: chosenReceivingMethodId,
    destinationIdType: "RECEIVING_METHOD_ID",
    amount: 75_000,
    sourceMethod: "GOPAY_WALLET",
    companyCode: selectedDestination.company_code,
});
if (!feeQuote.success) {
    throw new Error("The transfer fee could not be calculated");
}
console.log({
    transferAmount: feeQuote.data.amount,
    serviceFee: feeQuote.data.service_fee,
    customerTotal: feeQuote.data.total_amount,
});
```

`paymentOptionToken`, `accountId`, and `destinationId` must not be blank;
`amount` must be a positive safe integer. Defaults are `sourceMethod:
"GOPAY_WALLET"`, `currency: "IDR"`, `destinationIdType:
"RECEIVING_METHOD_ID"`, and `companyCode: "gopay"`. Set `companyCode` to the
selected destination's `company_code`. For a receiving-method destination,
`destinationId` is its receiving-method `id`; `accountId` and `companyCode`
come from that same selected destination's `account_id` and `company_code`.
For a direct destination, use its provider-supplied `account_id` as both
`destinationId` and `accountId`, set `destinationIdType` to
`"DESTINATION_ACCOUNT_ID"`, and use its `company_code`.

`accountId` and `companyCode` describe the **destination**, not the funding
account or the provider-picker choice. `paymentOptionToken` identifies the
funding option. `TransferAccount` has no field with that name, and the exported
types do not define a mapping from `TransferAccount.id`. Pass only a token
whose mapping is verified for the selected funding option; do not infer it
from another field.
Set `sourceMethod` to the selected funding method when it is not
`GOPAY_WALLET`. Recalculate when the amount, funding source, or destination
changes. Display the fee and total before requesting approval.

If a provider has supplied a direct destination to your application, use its
`account_id` for both `destinationId` and `accountId`, and its `company_code`
for `companyCode`:

```js
const bankFeeQuote = await customer.calculateTransferFee({
    paymentOptionToken: selectedPaymentOptionToken,
    accountId: selectedDirectDestination.account_id,
    destinationId: selectedDirectDestination.account_id,
    destinationIdType: "DESTINATION_ACCOUNT_ID",
    amount: 75_000,
    sourceMethod: "GOPAY_WALLET",
    companyCode: selectedDirectDestination.company_code,
});
if (!bankFeeQuote.success) {
    throw new Error("The bank transfer fee could not be calculated");
}
console.log(bankFeeQuote.data.total_amount);
```

### 7.4 `sendTransfer(request)` — submit an approved transfer

**Input:** `CustomerTransferRequest` with `source`, `destination`, and `amount`; optional `metadata`, `additional_details`, `description`, and `challenge`. **Returns:** `CustomerResponse<CustomerTransferResponseData>`.

For a resolved saved-recipient destination:

```js
const savedRecipientTransfer = {
    source: {
        payment_method: "GOPAY_WALLET",
        payment_option_token: selectedPaymentOptionToken,
    },
    destination: {
        id: chosenDestinationId,
        id_type: chosenDestinationIdType,
    },
    amount: { value: 75_000, currency: "IDR" },
    description: "Approved supplier transfer",
};
const sent = await customer.sendTransfer(savedRecipientTransfer);
if (!sent.success) {
    throw new Error("The transfer was not accepted");
}
console.log(sent.data.payment_id, sent.data.envelope_request_id);
```

For a new e-wallet number, use the selected profile destination. When the
profile type is `BENEFICIARY_PHONE_NO` and the selected destination's
`id_type` is `RECEIVING_METHOD_ID`, the destination also carries the phone
identifier returned by the profile with a leading `+` removed:

```js
const ewalletTransfer = {
    source: {
        payment_method: "GOPAY_WALLET",
        payment_option_token: selectedPaymentOptionToken,
    },
    destination: {
        id: selectedReceivingMethodId,
        id_type: "RECEIVING_METHOD_ID",
        receiver_id: recipientProfileIdWithoutLeadingPlus,
        receiver_type: "PHONE_NUMBER",
    },
    amount: { value: 75_000, currency: "IDR" },
};
const sentEwallet = await customer.sendTransfer(ewalletTransfer);
if (!sentEwallet.success) {
    throw new Error("The e-wallet transfer was not accepted");
}
```

The e-wallet provider is selected before the recipient number is entered. Use
the destination `id` and `id_type` from the selected profile result, and use
the profile's `id` without a leading plus sign for `receiver_id`. If that
profile instead returns a direct destination with `account_id`,
`account_name`, and `company_code`, send those three fields as the destination
and omit `receiver_id` and `receiver_type`.

When your application has a provider-supplied direct bank destination, validate
the account first. Use that destination's `account_id` and `company_code`, and
the validated account name in the destination and `metadata.receiver_name`:

```js
const sentBankTransfer = await customer.sendTransfer({
    source: {
        payment_method: "GOPAY_WALLET",
        payment_option_token: selectedPaymentOptionToken,
    },
    destination: {
        account_id: selectedDirectDestination.account_id,
        account_name: verifiedBankAccount.data.account_name,
        company_code: selectedDirectDestination.company_code,
    },
    amount: { value: 75_000, currency: "IDR" },
    metadata: {
        receiver_name: verifiedBankAccount.data.account_name,
    },
});
if (!sentBankTransfer.success) {
    throw new Error("The bank transfer was not accepted");
}
```

`source.payment_method` and `source.payment_option_token` must be nonblank; `amount.value` must be a positive safe integer. Currency defaults to `"IDR"`; missing `metadata` and `additional_details` become `{}`, and a missing `description` becomes `""`. The response may include `payment_id`, `envelope_request_id`, and `beneficiary_id`; these fields are optional. Record the returned references against the originating approved transfer. A successful submission alone does not prove that the recipient has received the funds.

**Do not automatically resubmit a transfer whose outcome is uncertain.** This library does not expose a dedicated transfer-status lookup or caller-defined idempotency key. Use your approved reconciliation process and provider records before repeating a financial instruction.

### 7.5 `verifyTransferPIN(request)` — respond to a required transfer PIN

**Input:** `CustomerPinTokenRequest` containing `challenge_id`, `client_id`, and `pin`. **Returns:** `CustomerResponse<PinTokenData>`, where `data.token` is the verification result. This is a separate operation from `sendTransfer`.

#### When an additional PIN is required

`sendTransfer` can reject with `GMAAPIError`. A PIN requirement is present
when `error.body.data.challenge.action.type` is
`"GOPAY_PIN_CHALLENGE"`. The challenge's action supplies `challenge_id` and
`client_id`; its `metadata` is included in the confirmed transfer. The library
does not ask for the PIN or continue the transfer automatically.

Keep the original recipient, amount, funding choice, and description. Obtain
the PIN through a secure interface, then continue only for that explicit
challenge:

```js
const pinResult = await customer.verifyTransferPIN({
    challenge_id: pinChallenge.action.value.challenge_id,
    client_id: pinChallenge.action.value.client_id,
    pin: pinEnteredSecurely,
});
if (!pinResult.success) {
    throw new Error("PIN verification was not accepted");
}
const confirmedTransfer = await customer.sendTransfer({
    ...originalTransferRequest,
    challenge: {
        metadata: pinChallenge.metadata,
        type: "GOPAY_PIN_CHALLENGE",
        value: { pin_token: pinResult.data.token },
    },
});
if (!confirmedTransfer.success) {
    throw new Error("The transfer was not accepted after PIN verification");
}
```

Here `pinChallenge` is the `TransferChallenge` from the rejected transfer's
error body, and `originalTransferRequest` is the exact request the user
approved. The second call adds only the returned `pin_token` challenge proof.
Do not change the destination, amount, source, or description. Do not log the
PIN or persist or reuse the `pin_token`. If the error has no explicit
`GOPAY_PIN_CHALLENGE`, or the second result is uncertain, stop and reconcile;
do not retry the transfer blindly.

### 7.6 Recommended transfer sequence

| Stage | Library operation | Business decision |
| --- | --- | --- |
| Identify a destination | `listSavedRecipients`, `listRecentRecipients`, `listEWalletProviders`, or `listTransferBanks` | Ask the payer to choose. |
| Confirm destination | `findTransferRecipient`, `verifyBankRecipient`, or `findGoPayRecipient` | Display the verified recipient identity. |
| Establish applicable limits | `getTransferOptions` | Check route, KYC, amount limits, and timing. |
| Identify funding source | `listTransferFundingSources` | Show available and eligible accounts. |
| Disclose charges | `calculateTransferFee` | Present the total amount and service fee. |
| Submit with approval | `sendTransfer` | Record the original instruction and outcome. |
| Respond to a PIN requirement | `verifyTransferPIN`, then `sendTransfer` with `challenge` | Request secure user input and reconfirm the challenged instruction. |

The library provides the operations but does not implement your consent screen, balance reservation, fraud policy, payment ledger, or recovery process. Those are responsibilities of the integrating application.

### 7.7 `useCredentials(tokens)` — restore GoPay Customer Web credentials

**Input:** `GopayCustomerTokenUpdate` with `accessToken`, `refreshToken`, and optional `identityToken`. **Returns:** `void`.

```js
customer.useCredentials({
    accessToken: savedCustomerAccessToken,
    refreshToken: savedCustomerRefreshToken,
    identityToken: savedCustomerIdentityToken,
});
```

Omitting `identityToken` preserves the current identity value. This is an in-memory change only. Persist credentials in your own database and observe the token-change events where appropriate.

### 7.8 Virtual-account top-up: create an order and read its instructions

The methods use the existing `client.tokens.gopayCustomer` credentials and
Customer Web header profile. The listing and transfer/order routes go to
`customer.gopayapi.com`; recipient lookup uses `customer-web.gopayapi.com`.
Responses are returned intact, including provider fields not described by the
SDK's convenience types.

| Method | Input | Result |
| --- | --- | --- |
| `listTopupChannels()` | None | Complete channel and destination-context response. |
| `findTopupRecipient(phoneNumber)` | Indonesian phone number | Complete recipient response. |
| `getTopupSettings(options)` | `destinationId`, `destinationType`, `bankCode`, digits-only `phoneNumber` | Complete settings response. |
| `getTopupFee(options)` | `destinationId`, `destinationType`, `companyCode`, `bankCode`, positive safe-integer `amount` | Complete fee response. |
| `createTopup(options)` | `phoneNumber`, positive whole-IDR `amount`, channel-token `bankCode`, optional `idempotencyKey` | Complete create response. |
| `getTopupOrderHistory(limit?)` | Optional integer from 1 to 100; defaults to 20 | Complete order-history response. |
| `getTopupOrderStatus(paymentId)` | Payment ID | Complete order details and any provider payment instructions. |

```js
function providerResponseRows(value, path = "response", rows = []) {
  if (value !== null && typeof value === "object") {
    if (Array.isArray(value)) {
      if (value.length === 0) rows.push([path, "[]"]);
      else value.forEach((entry, index) =>
        providerResponseRows(entry, `${path}[${index}]`, rows));
    } else {
      const entries = Object.entries(value);
      if (entries.length === 0) rows.push([path, "{}"]);
      else for (const [key, entry] of entries)
        providerResponseRows(entry, `${path}.${key}`, rows);
    }
  } else {
    rows.push([path, value === null ? "null" : String(value)]);
  }
  return rows;
}
const renderProviderResponse = (response) =>
  providerResponseRows(response).map(([key, value]) => `${key}: ${value}`).join("\n");

const customer = client.GopayCustomer();
const channels = await customer.listTopupChannels();
console.log(renderProviderResponse(channels));
if (!channels.success) throw new Error("VA channels unavailable");
// Use the selected VA tile's selected_id channel token from the landing response.
const selectedChannelToken = selectedChannelTokenChosenByUser;

const recipient = await customer.findTopupRecipient(phoneNumberSelectedByUser);
console.log(renderProviderResponse(recipient));
if (!recipient.success) throw new Error("GoPay recipient unavailable");
const recipientData = recipient.data;
const recipientName = recipientData.name.trim() ? recipientData.name : recipientData.kyc_name;
const recipientPhone = recipientData.phone_number;
if (!recipientName.trim() || !recipientPhone.trim()) throw new Error("Recipient details are incomplete");
// Show the resolved name and number and obtain user confirmation before creating.

const created = await customer.createTopup({
  phoneNumber: phoneNumberSelectedByUser,
  amount: 50000, // whole IDR
  bankCode: selectedChannelToken,
});
console.log(renderProviderResponse(created));
if (!created.success) throw new Error("VA order was not accepted");
const paymentId = created.data.payment_id;
if (typeof paymentId !== "string" || !paymentId.trim())
  throw new Error("Create response omitted payment_id");

let order;
for (let attempt = 0; attempt < 3; attempt++) {
  try {
    order = await customer.getTopupOrderStatus(paymentId);
    break;
  } catch (error) {
    if (attempt === 2 || error?.status !== 404) throw error;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}
console.log(renderProviderResponse(order));
if (!order.success) throw new Error("VA order details are unavailable");
const orderData = order.data;
const status = orderData.status;
if (typeof status !== "string") throw new Error("Provider response omitted string status");
if (orderData.payment_id !== undefined && typeof orderData.payment_id !== "string")
  throw new Error("Provider returned a non-string payment_id");
if (orderData.payment_id !== undefined && orderData.payment_id !== paymentId)
  throw new Error("Order detail payment_id does not match the requested payment_id");

const history = await customer.getTopupOrderHistory();
console.log(renderProviderResponse(history));
if (!history.success) throw new Error("Top-up order history is unavailable");
if (!Array.isArray(history.data.in_progress) || !Array.isArray(history.data.completed))
  throw new Error("Provider returned an unexpected order-history shape");
```

`createTopup` resolves the recipient, reads landing context, validates the
amount against the returned limits, reads the fee, and posts the order. The
channel list is fetched again as part of creation. It accepts an optional
caller-supplied `idempotencyKey`; otherwise one UUID is generated for the
create request. It does not replay a timed-out create. Order details may take
time to appear; the example retries only a `404`, at most twice after the first
read, with a two-second gap. The SDK does not repeat order-status reads to wait
for an order; each call uses the normal customer session refresh behavior. The lower-level
`findTopupRecipient`, `getTopupSettings`, and `getTopupFee` methods return their
complete provider responses. See the [VA top-up wire contract](../../api/va-topup.md).

---

## 8. GoBiz Web: access and business activity

Use `const business = client.GobizWeb()`. GoBiz Web credentials are separate from the GoPay Merchant App and GoPay Customer Web credentials.

### 8.1 `startSignIn(options)` — start email-based sign-in

**Input:** `StartGoBizSignInOptions` (`email`). **Returns:** `GoBizLoginResponse`.

```js
const started = await business.startSignIn({
    email: businessOwnerEmail,
});
if (!started.success) {
    console.error(started.errors);
    throw new Error("GoBiz sign-in could not be started");
}
```

A nonblank email address is required. `startSignIn` begins password sign-in but does **not** create a signed-in session or store tokens. `signIn` takes its own email and password; it does not consume a value returned by `startSignIn`.

Use `startSignIn` only when your sign-in flow calls for this initiation step.
A successful response does not confirm that the email belongs to a registered
GoBiz account; the provider returns the same success response for registered
and unknown well-formed email addresses.

### 8.2 `signIn(options)` — authenticate to GoBiz Web

**Input:** `GoBizSignInOptions` (`email`, `password`). **Returns:** `TokenResponse`.

```js
const signedIn = await business.signIn({
    email: businessOwnerEmail,
    password: passwordEnteredSecurely,
});
await db.gobiz_web.access_token.update(signedIn.access_token);
await db.gobiz_web.refresh_token.update(signedIn.refresh_token);
```

Both values must be nonblank. On success, the returned access/refresh tokens replace `client.tokens.gobizWeb` and emit relevant events. Never log or store the password in application telemetry.

### 8.3 `refreshSession()` — renew GoBiz credentials

**Input:** None. Uses `client.tokens.gobizWeb.refreshToken`. **Returns:** `TokenResponse`.

```js
const renewed = await business.refreshSession();
await db.gobiz_web.access_token.update(renewed.access_token);
await db.gobiz_web.refresh_token.update(renewed.refresh_token);
```

A missing refresh token causes an immediate error. Save **both** returned values because the refresh token may rotate. This does not renew the GoPay Merchant App or GoPay Customer Web session.

### 8.4 `searchBusinessActivity(request)` — retrieve business journal entries

**Input:** `JournalSearchRequest` with `from`, `size`, `sort.time.order`, and a `query` whose first group is an `"and"` group of `JournalClause` conditions. **Returns:** `JournalSearchResponse` with `total`, `total_relation`, `hits`, and `aggregations`.

```js
const activity = await business.searchBusinessActivity({
    from: 0,
    size: 25,
    sort: { time: { order: "desc" } },
    query: [{ op: "and", clauses: [] }],
});
for (const item of activity.hits) {
    const amountInRupiah = item.amount / 100;
    console.log(item.id, item.type, item.status, amountInRupiah);
}
```

An empty `clauses` array requests the latest journal entries without field
filters. To restrict the result, add time conditions using `gte` or `lte`, or
a transaction type condition using `in`. Date-only values are interpreted as
midnight UTC.

Journal `amount` values are represented in **hundredths of an Indonesian rupiah**; divide the top-level `hit.amount` by `100` to display rupiah. Entries can be `payin` (`incoming`) or `payout` (`internal`), with statuses `init`, `reverse`, `cancel`, `failed`, and `success`. `total_relation` and `aggregations` are supplied by the provider; do not assume the current page contains all matches.

Use `type` to distinguish incoming payment entries (`payin`) from payout or
internal-movement entries (`payout`). Incoming payment details are under
`metadata.transaction`; payout fields are under `metadata` and may be
optional. Use the journal for reporting and reconciliation, not as a
substitute for confirming the result of a different financial instruction.

### 8.5 `useCredentials(tokens)` — restore GoBiz credentials

**Input:** `GopayTokenPair` (`accessToken`, `refreshToken`). **Returns:** `void`.

```js
business.useCredentials({
    accessToken: savedGoBizAccessToken,
    refreshToken: savedGoBizRefreshToken,
});
```

Credentials are updated in memory and changed values emit GoBiz events. Persist the values separately if they must survive a restart.

---

## 9. Credential events and reliable persistence

### Event catalogue

The client exposes a typed event emitter as `client.ev`. Use `.on(...)` for ongoing listeners, `.once(...)` for a single change, and `.off(...)` to remove a listener. `.emit(...)` is also part of the exported emitter interface, but applications should normally observe library-generated events rather than simulate token changes by emitting events manually.

| Event | Listener arguments | Trigger |
| --- | --- | --- |
| `gma:access_token:update` | `(accessToken)` | Merchant access token changes. |
| `gma:refresh_token:update` | `(refreshToken)` | Merchant refresh token changes. |
| `gma:token:update` | `(accessToken, refreshToken)` | Either merchant token changes. |
| `gopay_customer:access_token:update` | `(accessToken)` | GoPay Customer Web access token changes. |
| `gopay_customer:refresh_token:update` | `(refreshToken)` | GoPay Customer Web refresh token changes. |
| `gopay_customer:identity_token:update` | `(identityToken)` | GoPay Customer Web identity token changes. |
| `gopay_customer:token:update` | `(accessToken, refreshToken, identityToken)` | Any GoPay Customer Web credential changes. |
| `gobiz:access_token:update` | `(accessToken)` | GoBiz access token changes. |
| `gobiz:refresh_token:update` | `(refreshToken)` | GoBiz refresh token changes. |
| `gobiz:token:update` | `(accessToken, refreshToken)` | Either GoBiz token changes. |
| `client:token:update` | `(service, tokens)` | Any credential set changes, with `service` equal to `"gma"`, `"gopay_customer"`, or `"gobiz"`. |

Changed values are stored in `client.tokens` **before** their events are emitted. The `gopay_customer:token:update` event always receives three credential values, including the currently stored identity token.

**Device-token changes are not included in these credential events.** When `completeMerchantSignIn`, `completeOtpLogin`, `refreshMerchantSession`, or `refreshWalletSession` returns a `device_token`, save it from that method's result if your application must restore it later. The constructor accepts the saved device tokens as `deviceToken`, `nativeDeviceToken`, and `webDeviceToken`.

### Persist credential changes

Event listeners run synchronously; `client.ev` does not wait for asynchronous
database writes started inside a listener. Automatic renewal emits the same
credential-change events, while the business method still returns its normal
business result. Queue event-driven writes to your persistent store and drain
that queue after the awaited operation, before shutting down the process or
discarding the client. For manual sign-in and refresh methods, persist the
credentials returned by the method as shown in their examples.

`db.sessions.update` below represents an application-owned durable write that
saves the supplied credential snapshot under its service name:

```js
let pendingCredentialWrite = Promise.resolve();
client.ev.on("client:token:update", (service, tokens) => {
    pendingCredentialWrite = pendingCredentialWrite.then(() => db.sessions.update(service, tokens));
});
await customer.getWalletBalance();
await pendingCredentialWrite;
```

Drain the same queue from your existing failure and shutdown paths too: a
renewed credential is emitted before the retried business call, and that call
can still reject.

### Observe changes across all services

```js
client.ev.once("client:token:update", (service) => {
    console.info("Credentials changed for", service);
});
```

Only changes produce events. A credential setter called with exactly the existing values does not emit another update. The client does not expose session renewal schedules, token expiry times, or a persistent event queue.

---
## 10. Data models and interpreting results

Use the supplied types when building application screens, reconciliation jobs, and internal reporting. The library generally **preserves provider field names** in the returned data, even though its public methods are expressed as business actions.

### Merchant profile and outlets

| Result | Where to look | Business meaning |
| --- | --- | --- |
| `ProfileResponse` | `data.user` | Signed-in user's identity, permissions, roles, verified contact details, and scope. |
| `ProfileResponse` | `data.merchant` | Outlet identity, address, verification status, permitted features, QR merchant registration, and point-of-presence details. |
| `ProfileResponse` | `data.onboarding_status` | Account onboarding state. |
| `OutletsResponse` | `data.outlets[]` | Available business locations, each with its own `id`, name, address, category, and product status. |
| `OutletsResponse` | `data.meta` | Number and suspension information for available locations. |

Use `Outlet.id` to select or submit work for a location. `MerchantProfile.aspi.nmid` is the merchant identifier for the applicable registration. `MerchantProfile.pops` contains the point-of-presence collection, including primary/single QR classification and nested GoPay QR information. Features, KYC state, product availability, and permissions are account-specific; do not assume that a visible outlet can use every operation.

### QRIS and transaction lifecycle

| Result | Key fields | How to use them |
| --- | --- | --- |
| `QRISChargeResponse` | `transaction_id`, `order_id`, `qr_string`, `payment_link`, `expiry_time`, `transaction_status` | Present the QR or link, retain identifiers, then check for settlement. |
| `TransactionStatusResponse` | `transaction_status`, `gross_amount`, `transaction_id`, `order_id`, `settlement_time?` | Reconcile the current payment state. |
| `UnifiedTransactionResponse` | `header`, `body.contents`, `body.footers?`, `footer.rows` | Render the detailed transaction view and applicable business actions. |
| `RefundTransactionResponse` | `order_id`, `gross_amount`, `refund_amount`, `transaction_status` | Record refund amount and whether the result is partial or full. |
| `CancelTransactionResponse` | `transaction_id`, `order_id`, `transaction_status` | Record a successful cancellation. |

`UnifiedRow.type` and `PayoutDetailRow.type` are **presentation discriminators**: for example, `title`, `caption`, `badge`, `separator`, `copy`, `color`, or `footer`, depending on the record. `UnifiedFooterRow.action` is one of `OPEN_REFUND_PAGE` and `OPEN_DYNAMIC_QRIS_PAGE`. Its `arguments` may contain the QRIS payment details or refund context needed by your interface. These are not separate automatic client actions.

### Payout data

| Result | Key fields | Business use |
| --- | --- | --- |
| `PayoutConfirmationResponse` | `effective_balance`, `min_settlement_amount`, `max_settlement_amount`, `is_amount_editable`, `payout_account` | Review the payout destination and permitted amount. |
| `PayoutConfirmationResponse` | `odp_overflow_balance`, `odp_remaining_limit`, `wallet_type` | Inspect additional payout capacity and the reported QRIS payout category. |
| `PayoutSubmissionResponse` | `payout_id`, `detail_path` | Retain the submitted payout reference. |
| `PayoutDetailResponse` | `header`, `body.contents[].rows` | Display details and reconcile progress. |
| `GMARawResponse` | `success`, `errors`, `data` | Inspect variable account-validation and bank-registration responses. |

`PayoutAccount` holds `account_no`, `bank_code`, `bank_name`, `owner_name`, `bank_icon`, and `daily_schedule_time`. Do not copy full account numbers or account-holder details into unrestricted logs.

### GoPay Customer Web account information, recipients, and transfers

| Result | Key fields | Business use |
| --- | --- | --- |
| `CustomerResponse<GoPayEarningData>` | `data.earnings` | Show earnings using the fields available in `CustomerMoney`. |
| `CustomerRawResponse` | `data` | Adapt the current balance presentation; the data structure is intentionally variable. |
| `CustomerResponse<TransferBeneficiary[]>` | Each recipient's `id`, name, receiving method, destination account, and company fields | Display saved or recent recipients. |
| `CustomerResponse<TransferReceivingMethodsData>` | `data.accounts[]` | Group and display receiving providers by company code. |
| `CustomerResponse<TransferBeneficiaryProfileData>` | `preferred_destination`, `destinations`, `is_verified` | Confirm the chosen recipient account. |
| `CustomerResponse<BeneficiaryBanksData>` | Bank groups and `bank_code` | Build a bank picker with availability awareness. |
| `ValidateBankAccountResponse` | `account_name`, `display_account_name`, `bank_code` | Confirm the account holder before transfer. |
| `ValidateGoPayAccountResponse` | `name`, `kyc_name`, `is_blocked`, `connection_status` | Display a GoPay recipient's current profile details. |
| `CustomerResponse<TransferSettingsData>` | `amount_limit`, `transfer_route`, `is_kyc_required`, `eta_in_minutes` | Assess the transfer before funding selection. |
| `CustomerResponse<TransferAccountsData>` | `methods`, `accounts`, `virtual_accounts` | Offer eligible funding choices. |
| `CustomerResponse<TransferFeeData>` | `amount`, `service_fee`, `total_amount` | Disclose customer charges. |
| `CustomerResponse<CustomerTransferResponseData>` | `payment_id?`, `envelope_request_id?`, `beneficiary_id?` | Record accepted transfer references. |
| `CustomerResponse<PinTokenData>` | `data.token` | Complete a specific PIN-challenge step. |

`CustomerMoney` may provide `value`, `overall`, `amount`, `currency`, or a human-friendly `display_value`; each is optional. Do not assume one monetary structure fits all GoPay Customer Web account-information views. Fields suffixed with `?` in this guide or the exported interfaces are optional. Avoid equating an absent field with zero, an empty bank account, or a confirmed successful transaction.

### GoBiz journal data

The journal result includes `total`, `total_relation`, `hits`, and `aggregations`. Each hit has an ID, reference, time, amount, merchant, status, and a business category. Its `type` distinguishes:

- **`payin` / `incoming`** — an incoming payment, with detailed transaction information under `metadata.transaction` and the associated payment-provider metadata.
- **`payout` / `internal`** — a payout or internal movement, with optional account, bank, balance, and payout status information under `metadata`.

`JournalTransaction` provides details such as `order_id`, `payment_type`, `gross_amount`, `real_gross_amount`, `transaction_time`, `settlement_time?`, `refunds`, `status`, and optional promotional/metadata information. The recorded transaction status uses `TransactionStatus`, while the journal hit itself uses `JournalStatus`; these are **not the same enum**. Journal hit amounts should be converted from hundredths of a rupiah before display.

### Return conventions

| Response family | General pattern | Notes |
| --- | --- | --- |
| `GMASuccess<T>` | `{ success: true, data, errors, action? }` | Used for most merchant results. |
| `GMARawResponse` | `{ success, data, errors, ... }` | Variable merchant business data. |
| `CustomerResponse<T>` | `{ success, data, errors? }` | Used for GoPay Customer Web recipient and transfer operations. |
| `GoIDResponse<T>` | `{ success, data: T \| null, errors }` | Used by GoBiz sign-in initiation. |
| `TokenResponse` | `{ access_token, refresh_token, device_token?, dbl_enabled? }` | Returned directly by GoBiz sign-in and renewal, and nested in several merchant sign-in results. |
| `JournalSearchResponse` | `{ success: true, total, total_relation, hits, aggregations }` | Business activity search results. |

The methods return the provider result without converting all business data into a universal format. Never write application logic that assumes every service exposes identical fields.

---

## 11. Error handling, validation, and operational safeguards

### Automatic expired-session recovery

Authenticated business operations recognize only HTTP `401` with the exact
provider message `Invalid/Expired token`. The client renews that service's
stored refresh token and repeats the same operation once with the updated
credentials. The URL and query stay unchanged, and request bodies are replayed
unchanged except for `connectWalletIdentity`, which replaces only
`request.metadata.token` with the refreshed GoPay Merchant App access token.
Authorization and request-signature headers are rebuilt. If no refresh is
possible, the original response remains available for normal error reporting.
A normal call therefore needs no catch-and-repeat logic for this expired-token
case: it resolves with the retried operation's result or rejects with the
refresh error or the retried operation's error.

GoPay Merchant App uses `refreshMerchantSession`, GoBiz Web uses
`refreshSession`, and GoPay Customer Web uses `refreshWalletSession` with
`gopayCustomerRefresh` and the latest GoPay Customer Web refresh token. The
initial GoPay Customer Web exchange remains an explicit application step using
the GoPay Merchant App refresh token. Missing Customer Web renewal credentials
or refresh tokens disable automatic renewal for that service. Concurrent
expired requests for one service share a single renewal.

The retry is limited to the exact gateway rejection, which occurs before the
business operation is accepted. Other `401` responses, permission failures,
validation errors, timeouts, and server errors are returned without replay.
If renewal fails, its error is returned; if the retried operation fails, that
second error is returned. A GoPay Customer Web account without owner-linked
access can produce the same `401` message as an expired session, so the client
may renew and retry once before surfacing the persistent access failure.
`timeoutMs` applies to each HTTP request separately, including renewal and
replay, so the full operation can take longer than one timeout interval.

### Distinguish invalid input from provider refusal

Input-validation failures commonly throw `TypeError`, `RangeError`, or a
regular `Error` before an operation is submitted. Provider refusals throw an
error named **`GMAAPIError`**. `GMAAPIError` is an exported TypeScript
interface, not a runtime error constructor, so it cannot be used with
`instanceof`. Its fields include `status`, `code`, `body`, `service`, and
request identifiers; use those values and the provider message to decide what
the application should show or do next.

Optional error fields include `requestId`, `serviceRequestId`, `retryAfter`,
`rateLimitReset`, `rateLimitLimit`, and `rateLimitRemaining`. Diagnostic
fields such as `headers`, `method`, and `url` are available, but do not include
credentials or unredacted diagnostic records in ordinary logs. Provider
details are in `body.errors`; a transfer PIN requirement is in
`body.data.challenge`.

### Local validation rules

| Operation | Local rule |
| --- | --- |
| `createQRISPayment` | Whole-number IDR `1..10,000,000`; label at most 40 UTF-16 code units. |
| `requestPayout` | Positive safe-integer amount; a concrete outlet is mandatory. |
| `refundPayment` | Nonblank `transactionId` and `refundId`; positive safe-integer amount; concrete merchant; reason at most 240 UTF-16 code units. |
| `checkPaymentStatus`, `getPaymentDetails`, `cancelPayment` | Nonblank `transactionId`. |
| `getPayoutDetails` | Nonblank `payoutId`. |
| `validateGoPaySavingsAccount` | Nonblank `accountNo`. |
| `addPayoutBankAccount` | Nonblank `bankCode`, `accountNo`, and `accountName`. |
| `confirmPayoutBankAccount` | Nonblank `verificationToken`. |
| `findTransferRecipient` | Nonblank `beneficiaryIdentifier`. |
| `getTransferOptions` | Positive safe-integer amount and identifiers required by the selected destination variant. |
| `listTransferFundingSources` | Positive safe-integer amount and saved/direct destination fields required by the variant. |
| `calculateTransferFee` | Nonblank funding option token, destination ID, and destination account ID; positive safe-integer amount. |
| `sendTransfer` | Nonblank source payment method/token and positive safe-integer amount. |
| `verifyTransferPIN` | Nonblank challenge ID, client ID, and PIN. |
| `verifyBankRecipient` | Nonblank bank code and account number. |
| `findGoPayRecipient` | Nonblank phone number; 8–15 digits after removing punctuation. |
| `startSignIn`, `signIn` (GoBiz) | Nonblank email; `signIn` also requires a nonblank password. |
| `refreshMerchantSession`, `refreshSession` (GoBiz) | Their respective stored refresh token is required. |
| `refreshWalletSession` | Input fields are required by the exported type; the method does not locally verify every field before submission. |

These are **library-side** checks, not an exhaustive statement of the provider's eligibility rules. A locally valid amount or account may still be rejected based on GoPay Customer Web balance, account permissions, account state, bank restrictions, or business policy.

### Financial operation safeguards

1. **Confirm before moving money.** Obtain explicit approval for the receiving account, amount, any fee, and the intended action. Review the payout and transfer options closest to the time of submission.
2. **Reconcile ambiguous outcomes.** Creation, refund, payout, cancellation, and transfer methods do not expose a general caller-controlled idempotency facility. Use transaction references, payout detail views, journal records, and your own ledger before considering a repeat.
3. **Keep credentials scoped and private.** Persist all three credential sets separately. Do not log tokens, OTPs, PINs, account secrets, or signed transaction details; restrict account-number and personal-data access.
4. **Persist rotated credentials before session handoff.** Token updates occur in memory, and listeners are not awaited. For critical session changes, explicitly wait for database persistence to complete.
5. **Treat presentation data as presentation data.** QRIS action links, formatted payout rows, and unified transaction footers are not guaranteed accounting schemas.
6. **Handle account and product restrictions.** Availability, KYC, transfer limits, settlement limits, and account suspension are returned from provider systems; do not assume a method can bypass those constraints.

---

## 12. Public method index

The three service groups expose **52 callable operations**. This section is an
index only: each operation has its own purpose, input, result, and usage
guidance in sections 2–8. The three service accessors are documented
individually in [Choose a service group](#choose-a-service-group).

### `client.GMA()` — 23 operations

| Operation | Reference |
| --- | --- |
| `checkMerchantLogin` | [3.1](#31-checkmerchantloginrequest--determine-sign-in-eligibility) |
| `getMerchantLoginOptions` | [3.2](#32-getmerchantloginoptionsoptions--offer-verification-methods) |
| `sendLoginCode` | [3.3](#33-sendlogincodeoptions--begin-the-selected-verification) |
| `verifyLoginCode` | [3.4](#34-verifylogincodeoptions--verify-the-entered-code) |
| `listMerchantAccounts` | [3.5](#35-listmerchantaccountsoptions--select-an-eligible-account) |
| `completeMerchantSignIn` | [3.6](#36-completemerchantsigninoptions--establish-the-merchant-session) |
| `completeOtpLogin` | [3.7](#37-completeotploginrequest--finish-an-existing-otp-based-attempt) |
| `refreshMerchantSession` | [3.8](#38-refreshmerchantsession--renew-merchant-credentials) |
| `getBusinessProfile` | [4.2](#42-getbusinessprofileoptions--inspect-business-identity) |
| `listBusinessLocations` | [4.1](#41-listbusinesslocations--discover-available-outlets) |
| `createQRISPayment` | [4.4](#44-createqrispaymentoptions--create-a-payable-qris-transaction) |
| `reviewPayout` | [5.1](#51-reviewpayoutoptions--review-available-settlement-funds) |
| `requestPayout` | [5.2](#52-requestpayoutoptions--submit-a-manual-qris-payout) |
| `getPayoutDetails` | [5.3](#53-getpayoutdetailsoptions--review-payout-progress-and-details) |
| `checkPaymentStatus` | [4.5](#45-checkpaymentstatusoptions--check-the-latest-payment-outcome) |
| `getPaymentDetails` | [4.6](#46-getpaymentdetailsoptions--inspect-the-complete-transaction-view) |
| `refundPayment` | [4.7](#47-refundpaymentoptions--return-funds-to-the-payer) |
| `cancelPayment` | [4.8](#48-cancelpaymentoptions--cancel-a-transaction) |
| `validateGoPaySavingsAccount` | [5.4](#54-validategopaysavingsaccountrequest--check-a-gopay-savings-account) |
| `addPayoutBankAccount` | [5.5](#55-addpayoutbankaccountrequest--register-a-receiving-bank) |
| `confirmPayoutBankAccount` | [5.6](#56-confirmpayoutbankaccountrequest--finish-receiving-bank-setup) |
| `selectBusinessLocation` | [4.3](#43-selectbusinesslocationoptions--change-the-working-outlet) |
| `useCredentials` | [GoPay Merchant App credentials](#gopay-merchant-app-usecredentialstokens--restore-merchant-credentials) |

### `client.GopayCustomer()` — 24 operations

| Operation | Reference |
| --- | --- |
| `refreshWalletSession` | [6.1](#61-refreshwalletsessionrequest--establish-or-renew-gopay-customer-web-credentials) |
| `connectWalletIdentity` | [6.2](#62-connectwalletidentityoptions--connect-the-gopay-customer-web-identity) |
| `getBusinessEarnings` | [6.3](#63-getbusinessearningsoptions--review-earnings-over-time) |
| `getWalletBalance` | [6.4](#64-getwalletbalance--retrieve-gopay-customer-web-balance-information) |
| `listSavedRecipients` | [6.5](#65-listsavedrecipientsoptions--show-saved-transfer-recipients) |
| `listRecentRecipients` | [6.6](#66-listrecentrecipientsoptions--show-recent-destinations) |
| `findTransferRecipient` | [6.8](#68-findtransferrecipientoptions--resolve-a-selected-destination) |
| `listEWalletProviders` | [6.7](#67-listewalletproviders--present-supported-receiving-services) |
| `getTransferOptions` | [7.1](#71-gettransferoptionsoptions--review-transfer-limits-and-route) |
| `listTransferFundingSources` | [7.2](#72-listtransferfundingsourcesoptions--choose-where-the-money-comes-from) |
| `calculateTransferFee` | [7.3](#73-calculatetransferfeeoptions--disclose-the-total-charge) |
| `sendTransfer` | [7.4](#74-sendtransferrequest--submit-an-approved-transfer) |
| `verifyTransferPIN` | [7.5](#75-verifytransferpinrequest--respond-to-a-required-transfer-pin) |
| `listTransferBanks` | [6.9](#69-listtransferbanksoptions--show-available-transfer-banks) |
| `verifyBankRecipient` | [6.10](#610-verifybankrecipientrequest--get-the-bank-account-name-for-confirmation) |
| `findGoPayRecipient` | [6.11](#611-findgopayrecipientrequest--find-a-gopay-account-by-phone) |
| `useCredentials` | [7.7](#77-usecredentialstokens--restore-gopay-customer-web-credentials) |
| `listTopupChannels` | [7.8](#78-virtual-account-top-up-create-an-order-and-read-its-instructions) |
| `findTopupRecipient` | [7.8](#78-virtual-account-top-up-create-an-order-and-read-its-instructions) |
| `getTopupSettings` | [7.8](#78-virtual-account-top-up-create-an-order-and-read-its-instructions) |
| `getTopupFee` | [7.8](#78-virtual-account-top-up-create-an-order-and-read-its-instructions) |
| `createTopup` | [7.8](#78-virtual-account-top-up-create-an-order-and-read-its-instructions) |
| `getTopupOrderHistory` | [7.8](#78-virtual-account-top-up-create-an-order-and-read-its-instructions) |
| `getTopupOrderStatus` | [7.8](#78-virtual-account-top-up-create-an-order-and-read-its-instructions) |

### `client.GobizWeb()` — 5 operations

| Operation | Reference |
| --- | --- |
| `startSignIn` | [8.1](#81-startsigninoptions--start-email-based-sign-in) |
| `signIn` | [8.2](#82-signinoptions--authenticate-to-gobiz-web) |
| `refreshSession` | [8.3](#83-refreshsession--renew-gobiz-credentials) |
| `searchBusinessActivity` | [8.4](#84-searchbusinessactivityrequest--retrieve-business-journal-entries) |
| `useCredentials` | [8.5](#85-usecredentialstokens--restore-gobiz-credentials) |

The top-level public class also exposes `client.tokens`, `client.ev`, and the three synchronous service accessors. The following section inventories the TypeScript source contract's constants, interfaces, and supporting models. JavaScript output exports the class and constants; its single-file runtime does not retain TypeScript declarations.

---
## 13. Exported types and constants

The TypeScript source exports **224 type declarations**, plus the class and constants listed below. JavaScript erases static types during compilation; use the object shapes here with the corresponding methods documented in sections 2–8.

### Exported constants and class

| Export | Role |
| --- | --- |
| `GopayClient` | Stateful public class; create one client and access the three service groups. |
| `GMA_BASE_URL` | Default GoPay Merchant App service origin. |
| `AUTH_BASE_URL` | Default merchant sign-in service origin. |
| `GOBIZ_BASE_URL` | Default GoBiz Web service origin. |
| `CUSTOMER_WEB_BASE_URL` | Default GoPay Customer Web service location. |
| `CUSTOMER_IDENTITY_BASE_URL` | Default GoPay Customer Web identity-linking service origin. |
| `CUSTOMER_IDENTITY_CLIENT_ID` | Default client identifier for GoPay Customer Web identity linking. |
| `DEFAULT_OUTLET` | The shared outlet selection, equal to `"*"`. |

See [client configuration](#2-client-configuration-and-session-persistence) for the available service-location overrides.

### Complete TypeScript type inventory

#### Core configuration, state, and service interfaces

| Exported type | Purpose |
| --- | --- |
| `JSONPrimitive` | A scalar value used by flexible financial and metadata fields. |
| `JSONValue` | Recursive value used where business metadata has no fixed structure. |
| `DeviceConfig` | Application, locale, device identity, and device-token settings. |
| `GopayTokenPair` | Access and refresh credentials for one service. |
| `GopayClientTokens` | The three independently maintained credential sets. |
| `GopayCustomerTokens` | GoPay Customer Web credentials, including its identity token. |
| `GopayCustomerTokenUpdate` | GoPay Customer Web credential update with an optional identity token. |
| `GopayClientTokenOptions` | Optional credentials supplied during client creation. |
| `GopayClientOptions` | Constructor settings for sessions, outlets, device profile, and service locations. |
| `GMAClientOptions` | Alternate exported name for `GopayClientOptions`. |
| `GMAErrorDetail` | Individual merchant business error information. |
| `GMAAction` | An optional next-step instruction attached to a merchant result. |
| `GMASuccess` | Successful typed merchant result with a `data` property. |
| `GMAFailure` | Merchant result describing an unsuccessful business outcome. |
| `DirectAuthFailure` | A sign-in failure containing a message. |
| `GoIDError` | GoBiz sign-in error code, message, and title. |
| `GoIDResponse` | GoBiz sign-in initiation result with nullable data. |
| `TokenResponse` | Access and refresh credentials, with optional device and feature values. |
| `CustomerError` | GoPay Customer Web business-error details. |
| `CustomerResponse` | Common typed GoPay Customer Web result. |
| `CustomerRawData` | Flexible result content for GoPay Customer Web account-information views without a fixed schema. |
| `CustomerRawResponse` | GoPay Customer Web result containing flexible account data. |
| `GopayClientEventMap` | Strongly typed names and arguments for credential-change events. |
| `GopayClientEvent` | The union of available credential event names. |
| `GopayClientEventEmitter` | The event listener and notification contract for `client.ev`. |
| `APIErrorBody` | Provider error details, including possible verification and PIN challenges. |
| `APIServiceName` | Identifies the service group associated with a failure. |
| `GMAAPIError` | Structured thrown error with business code, service, and diagnostic context. |
| `GMAService` | The GoPay Merchant App methods available from `client.GMA()`. |
| `GopayCustomerService` | The GoPay Customer Web methods available from `client.GopayCustomer()`. |
| `GobizWebService` | The GoBiz Web methods available from `client.GobizWeb()`. |

#### Business profiles and outlet selection

| Exported type | Purpose |
| --- | --- |
| `ProfilePermission` | Named permission and whether it is granted. |
| `ProfileUser` | The signed-in merchant user, roles, contact details, and scope. |
| `MerchantASPI` | Merchant registration identifier and onboarding status. |
| `MerchantGopayPOP` | GoPay point-of-presence acceptance and QR details. |
| `MerchantPOP` | One primary or single QR point of presence for a location. |
| `MerchantTags` | Merchant brand, entity, organization, and classification tags. |
| `MerchantProfile` | A location's identity, address, KYC state, and acceptance features. |
| `ProfileData` | Merchant sign-in profile: user, merchant, and onboarding status. |
| `ProfileResponse` | Typed result of `getBusinessProfile`. |
| `OutletProductStatus` | Availability status for one outlet product. |
| `OutletProducts` | Outlet status for cash-in/cash-out, GoPay, and bill-pay products. |
| `Outlet` | Full merchant profile enriched with categories and outlet availability. |
| `OutletsData` | Available locations plus paging and suspension totals. |
| `OutletsResponse` | Typed result of `listBusinessLocations`. |
| `BusinessProfileOptions` | Optional location override for one profile lookup. |
| `BusinessLocationOptions` | Required outlet identifier for default-location selection. |
| `OutletRequestOptions` | Optional outlet identifier shared by merchant operations. |

#### Merchant QRIS, payment history, and payout operations

| Exported type | Purpose |
| --- | --- |
| `QRISAmount` | Safe whole-number QRIS amount expressed as a number or integer string. |
| `QRISActionLink` | A QRIS payment action made available to a payer. |
| `QRISMerchant` | Merchant acceptance details shown with a created charge. |
| `QRISChargeData` | New QRIS charge identifiers, payment credentials, status, and expiry. |
| `QRISChargeResponse` | Typed result of `createQRISPayment`. |
| `PayoutAccount` | Bank account receiving a merchant payout and schedule details. |
| `PayoutConfirmationData` | Effective balance, payout limits, destination, and payout balance category. |
| `PayoutConfirmationResponse` | Typed result of `reviewPayout`. |
| `PayoutSubmissionData` | Submitted payout identifier and detail destination. |
| `PayoutSubmissionResponse` | Typed result of `requestPayout`. |
| `PayoutDetailRow` | One label, value, or formatting element in payout detail. |
| `PayoutDetailData` | Structured payout display with a header and sections. |
| `PayoutDetailResponse` | Typed result of `getPayoutDetails`. |
| `TransactionStatusData` | Transaction identity, amount, and current lifecycle state. |
| `TransactionStatusResponse` | Typed result of `checkPaymentStatus`. |
| `UnifiedRow` | One display row in the fuller transaction view. |
| `UnifiedSectionContent` | Section of labeled transaction rows. |
| `UnifiedNotificationContent` | Informational notification within transaction details. |
| `UnifiedContent` | A transaction section or notification. |
| `RefundHistoryPresentation` | Formatted amount and time for a prior refund. |
| `DynamicQRISArguments` | Identifiers and display details for a dynamic QRIS action. |
| `UnifiedFooterArguments` | QRIS action details or refund context for a transaction action. |
| `UnifiedFooterRow` | A refund or QRIS-related action presented in transaction details. |
| `UnifiedTransactionData` | Comprehensive transaction display and available actions. |
| `UnifiedTransactionResponse` | Typed result of `getPaymentDetails`. |
| `RefundTransactionData` | Resulting full/partial refund state and amounts. |
| `RefundTransactionResponse` | Typed result of `refundPayment`. |
| `CancelTransactionData` | Resulting cancelled QRIS transaction details. |
| `CancelTransactionResponse` | Typed result of `cancelPayment`. |
| `CreateQRISOptions` | QRIS amount, optional label, and location choice. |
| `PayoutConfirmationOptions` | Location and optional payout balance category for payout review. |
| `SubmitPayoutOptions` | Payout amount and optional location. |
| `RefundTransactionOptions` | Refund amount, reference, reason, and merchant selection. |
| `RefundPaymentOptions` | Refund options with required original transaction identifier. |
| `PayoutDetailsOptions` | Payout identifier and optional outlet selection. |
| `PaymentLookupOptions` | Transaction identifier and optional outlet selection. |
| `ValidateGPTUAccountRequest` | GoPay Savings account number for validation. |
| `RegisterBankAccountRequest` | Bank, account number, and account-holder name for payout setup. |
| `VerifyBankAccountRequest` | Verification token to complete payout bank registration. |
| `GMARawResponse` | Flexible merchant result for validation and registration operations. |
| `GMAQRISRequest` | Typed internal QRIS charge input model exported by the source. |
| `GMAPayoutRequest` | Typed internal QRIS payout input model exported by the source. |
| `GMAPayoutConfirmationQuery` | Typed internal payout-review selection model. |
| `GMARefundRequest` | Typed internal refund input model exported by the source. |

#### Business journal and reconciliation

| Exported type | Purpose |
| --- | --- |
| `JournalOrder` | Ascending or descending journal time order. |
| `JournalStatus` | Lifecycle value for a journal entry. |
| `TransactionStatus` | Lifecycle value for a payment transaction. |
| `JournalClause` | One provider-supported journal business filter. |
| `JournalSearchRequest` | Paging, sorting, and grouped criteria for activity search. |
| `JournalPaymentDetail` | Amount, currency, and option for a journal payment component. |
| `JournalGopay` | GoPay transaction reference and payment components in a journal entry. |
| `JournalAdditionalData` | Optional remittance, terminal, and QR-related details. |
| `JournalASPIData` | Merchant and acceptance information associated with QR settlement. |
| `JournalASPI` | Acquirer, issuer, transaction classification, and ASPI detail. |
| `FundFlowAmount` | Money amount represented as currency and string value. |
| `FundFlowInstruction` | Instruction controlling payment fund distribution or refunds. |
| `JournalTransactionMetadata` | Transaction metadata and supporting business identifiers. |
| `JournalProviderMetadata` | Acquirer details and nested payment-provider metadata. |
| `JournalCustomer` | Optional payer contact information. |
| `JournalExternalPromoMetadata` | Campaign funding, merchant, and promotion references. |
| `JournalExternalPromoDetail` | Promotion amounts, identities, and refund details. |
| `JournalFDSResult` | Fraud decision and supporting reasons. |
| `JournalRefund` | Refund identity, amount, timing, and provider confirmation. |
| `JournalTransaction` | Full underlying payment transaction, including status and refunds. |
| `JournalSystem` | Source system information associated with an activity record. |
| `JournalPayoutMetadata` | Optional bank destination, settlement status, and payout metadata. |
| `JournalPayinMetadata` | Incoming-payment journal metadata and transaction detail. |
| `JournalHitBase` | Fields common to all journal entries. |
| `JournalPayinHit` | Typed incoming-payment journal entry. |
| `JournalPayoutHit` | Typed payout or internal journal entry. |
| `JournalHit` | Either an incoming-payment or payout entry, distinguished by `type`. |
| `JournalSearchResponse` | Activity search totals, entries, and aggregates. |
| `JournalEndpointRequest` | Alternate exported activity-filter input model. |

#### GoPay Customer Web data, recipients, transfers, and destination validation

| Exported type | Purpose |
| --- | --- |
| `CustomerMoney` | Money value or provider-formatted monetary display. |
| `GoPayEarningData` | Earnings summary for a selected reporting period. |
| `TransferDisplayDescription` | One line of supporting information in a transfer choice. |
| `TransferDisplay` | User-facing title, icon, availability, and description for a choice. |
| `TransferBeneficiaryMetadata` | Optional account and image details for a recipient. |
| `TransferBeneficiary` | A saved or recent transfer recipient and its destinations. |
| `TransferDestinationAccount` | One recipient's destination account, company, and display fields. |
| `TransferBeneficiaryProfileData` | Selected recipient profile with preferred and alternate destinations. |
| `TransferReceivingMethodBlock` | Restriction or notice attached to a receiving account. |
| `TransferReceivingMethodAccount` | Provider receiving option with availability and account identifiers. |
| `TransferReceivingMethodsData` | Available receiving-provider choices and descriptions. |
| `TransferAmountLimit` | Possible lower and upper transfer amount limits. |
| `TransferRoutePreferred` | Preferred source bank and transfer classification. |
| `TransferRoute` | Transfer-routing recommendation. |
| `TransferEta` | Transfer timing, as a value or display string. |
| `TransferSettingsData` | Limits, route, timing, KYC, and optional insurance options. |
| `TransferBeneficiaryListOptions` | Pagination and filters for saved or recent recipients. |
| `TransferBeneficiaryProfileOptions` | Optional recipient type, account, and provider name. |
| `TransferRecipientLookupOptions` | Required recipient identifier plus profile options. |
| `TransferSettingsSavedRecipientOptions` | Transfer review for a previously known recipient. |
| `TransferSettingsDirectDestinationOptions` | Transfer review for a directly entered destination account. |
| `TransferSettingsOptions` | Either saved-recipient or direct-account review settings. |
| `TransferSourceAccountsSavedRecipientOptions` | Funding-source choice for a saved recipient. |
| `TransferSourceAccountsDirectDestinationOptions` | Funding-source choice for a direct account. |
| `TransferSourceAccountsOptions` | Either saved-recipient or direct-account funding-source settings. |
| `TransferDirectDestination` | Bank or direct destination account details. |
| `TransferFeeOptions` | Selected funding, destination, amount, and currency for fee review. |
| `TopupOptions` | GoPay phone, whole-IDR amount, VA channel token, and optional idempotency key. |
| `TopupSettingsOptions` | Destination, VA channel token, and phone for top-up limits. |
| `TopupFeeOptions` | Destination, VA channel token, company code, and amount for top-up fees. |
| `TransferSource` | Payment method and selected funding option token. |
| `TransferProfileDestination` | Previously resolved recipient and its destination classification. |
| `TransferBankAccountDestination` | Alias for direct bank/account destination details. |
| `TransferDestination` | Recipient-profile destination or direct bank account. |
| `TransferAmount` | Transfer value and optional currency. |
| `TransferChallengeValue` | Challenge and client identifiers for a PIN requirement. |
| `TransferChallengeAction` | Typed GoPay PIN action and its identifiers. |
| `TransferChallenge` | Provider-defined PIN requirement, action, and metadata. |
| `TransferChallengeMetadata` | Metadata necessary to complete the particular PIN challenge. |
| `TransferChallengePayloadValue` | Verified short-lived PIN token. |
| `TransferChallengePayload` | Challenge proof included in a confirmed transfer. |
| `CustomerTransferMetadata` | Optional receiver and merchant references for transfers. |
| `PinTokenData` | Result of successful transfer PIN verification. |
| `CustomerTransferRequest` | Complete approved transfer, including optional challenge proof. |
| `CustomerTransferResponseData` | Optional payment, envelope, and beneficiary references. |
| `TransferFeeData` | Amount, service fee, and total for an approved transfer choice. |
| `TransferAccountGroup` | Display group of eligible funding options. |
| `TransferAccount` | One funding choice, with optional availability and balance. |
| `TransferAccountsData` | Grouped available funding options. |
| `BeneficiaryBank` | Transfer bank code, display name, and availability. |
| `BeneficiaryBanksData` | Available banks grouped by provider category. |
| `BeneficiaryBanksOptions` | Bank-list selection and withdrawal restriction display. |
| `ValidateBankAccountRequest` | Bank code and account number for recipient validation. |
| `ValidateBankAccountData` | Validated bank account holder and destination details. |
| `ValidateBankAccountResponse` | Typed result of `verifyBankRecipient`. |
| `ValidateGoPayAccountRequest` | Phone input for GoPay recipient lookup. |
| `ValidateGoPayAccountData` | GoPay recipient name, KYC, and connection state. |
| `ValidateGoPayAccountResponse` | Typed result of `findGoPayRecipient`. |
| `TransferBeneficiaryQuery` | Typed internal pagination/filter model for recipient lists. |
| `TransferBeneficiaryProfileQuery` | Typed internal model for recipient resolution. |
| `TransferSettingsQuery` | Typed internal model for the transfer-options review. |
| `TransferSourceAccountsQuery` | Typed internal model for funding-source selection. |
| `TransferFeeQuery` | Typed internal model for transfer fee calculation. |
| `CustomerPinTokenRequest` | Challenge ID, client ID, and PIN for verification. |

#### Merchant sign-in, GoPay Customer Web identity, and GoBiz sign-in types

| Exported type | Purpose |
| --- | --- |
| `GMAEligibilityRequest` | Merchant phone number for sign-in eligibility. |
| `GMAEligibilityResponse` | Typed result of `checkMerchantLogin`. |
| `AuthLoginMethodsRequest` | Merchant sign-in identity and authorized client settings. |
| `AuthLoginMethodsResponseData` | Available verification methods and verification identifier. |
| `AuthLoginMethodsResponse` | Typed result of `getMerchantLoginOptions`. |
| `AuthCvsInitiateRequest` | Selected login factor and verification context. |
| `AuthCvsInitiateResponseData` | OTP or challenge identifiers for the sign-in attempt. |
| `AuthCvsInitiateResponse` | Typed result of `sendLoginCode`. |
| `AuthCvsVerifyRequest` | Entered code and the prior sign-in challenge context. |
| `AuthCvsVerifyResponseData` | A verification token or second-factor token. |
| `AuthCvsVerifyResponse` | Typed result of `verifyLoginCode`. |
| `AuthAccountListRequest` | Authorized client settings for listing merchant accounts. |
| `AuthAccountListResponseData` | Eligible merchant account IDs and first-factor token. |
| `AuthAccountListResponse` | Typed result of `listMerchantAccounts`. |
| `AuthCvsTokenRequest` | Selected account and first-factor proof for session completion. |
| `AuthChallengeTokenRequest` | Challenge proof for an applicable sign-in branch. |
| `AuthTokenExchangeOptions` | Transaction identity and optional verification proof. |
| `MerchantLoginMethodsOptions` | Business method-selection input plus transaction identity. |
| `MerchantLoginCodeOptions` | Code initiation input plus transaction identity. |
| `VerifyMerchantLoginCodeOptions` | Code verification input plus transaction identity. |
| `MerchantAccountSelectionOptions` | Verified account selection and transaction context. |
| `CompleteMerchantSignInOptions` | Account-based or challenge-based sign-in completion. |
| `AuthTokenExchangeResponse` | Merchant credential result from sign-in completion. |
| `GMAOTPTokenRequest` | Existing OTP token and user-entered code. |
| `GMAOTPTokenResponse` | Merchant credential result from OTP completion. |
| `GopayCustomerRefreshTokenRequest` | Authorized GoPay Customer Web credential renewal information and refresh token. |
| `GopayCustomerRefreshTokenResponse` | Renewed GoPay Customer Web tokens and optional device credential. |
| `GopayCustomerIdentityTokenRequest` | Merchant credential metadata and identity-linking context. |
| `GopayCustomerIdentityTokenOptions` | Optional identity-linking client identifier. |
| `ConnectWalletIdentityOptions` | Complete GoPay Customer Web identity-linking options. |
| `GopayCustomerIdentityTokenResponse` | Identity token and redirect action for GoPay Customer Web linking. |
| `AuthRefreshTokenRequest` | Typed internal merchant renewal model. |
| `AuthRefreshTokenResponse` | Merchant credential-renewal result. |
| `GoBizLoginRequest` | Typed internal GoBiz email sign-in initiation model. |
| `StartGoBizSignInOptions` | Email for GoBiz sign-in initiation. |
| `GoBizSignInOptions` | Email and password for GoBiz sign-in. |
| `GoBizLoginResponse` | Typed result of GoBiz sign-in initiation. |
| `GoBizPasswordTokenRequest` | Typed internal GoBiz password sign-in model. |
| `GoBizRefreshTokenRequest` | Typed internal GoBiz credential-renewal model. |

---

## 14. License and integration notes

The source includes a copyright notice for **Chiwa Workspace (2023)** and directs users to the accompanying `LICENSE` for usage terms. Retain the copyright notice and license as required by the original source when distributing or copying the library.

This guide covers the public class, service methods, and constants exported by
`gma.js`. The JavaScript file does not retain TypeScript's static type
declarations. It does not imply provider endorsement, universal account
eligibility, or guaranteed service availability. Application-specific screens
and consent flows belong to the integrating application.
