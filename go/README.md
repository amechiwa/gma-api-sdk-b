# GoPay Merchant / GoPay Customer Web / GoBiz Web client

A Go usage guide for `GopayClient` in the standalone `gma` package. The library exposes **GoPay Merchant App** through `client.GMA()`, **GoPay Customer Web** through `client.GopayCustomer()`, and **GoBiz Web** through `client.GobizWeb()`. Each service has a separate credential set and its own business operations.

This README explains how to use **every exported service operation**, how the results affect the next business step, and how to handle authentication, transfers, verification, and uncertain financial outcomes. It also documents client configuration, credential events, data models, validation, and the complete exported Go API. Examples use the exact Go method and field names from the supplied implementation.

> **Scope.** This guide covers the supplied standalone Go source (`package gma`), not the terminal example program. Replace `your/module/gma` with your application's actual Go module path. Account eligibility and individual product features depend on the provider and account. No module name or release version is assumed.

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
13. [Exported types and constants](#13-exported-types-and-constants)
14. [License and integration notes](#14-license-and-integration-notes)

## 1. Requirements and first use

The library uses Go's standard library, including `net/http`, `encoding/json`, `crypto`, and `time`. **Go 1.18 or later** is required for its generic response-decoding function. The supplied file declares `package gma`; place it in a package directory within your Go module and import that package using your actual module path. There is no external runtime dependency in this source.

```go
package main

import (
    "fmt"
    "your/module/gma"
)

func main() {
    client := gma.NewGopayClient(gma.GopayClientOptions{})
    merchant := client.GMA()
    customer := client.GopayCustomer()
    business := client.GobizWeb()

    // Accessors do not sign in or perform account operations.
    fmt.Printf("%T / %T / %T\n", merchant, customer, business)
}
```

The three service groups share one client and maintain separate credentials. GoPay Customer Web has an explicit initial credential exchange using GoPay Merchant App credentials, followed by identity linking where applicable. See section 6.

| Service | Accessor | Credential store | Primary responsibility |
| --- | --- | --- | --- |
| GoPay Merchant App | `client.GMA()` | `client.Tokens.GMA` | Merchant sign-in, outlets, QRIS payments, refunds, cancellations, and payouts. |
| GoPay Customer Web | `client.GopayCustomer()` | `client.Tokens.GoPayCustomer` | Balance information, earnings, recipients, identity linking, and transfers. |
| GoBiz Web | `client.GobizWeb()` | `client.Tokens.GoBizWeb` | GoBiz sign-in, session renewal, and business activity. |

The client holds credentials **in memory** and does not save them to disk. For an authenticated operation, the library can renew an expired session and retry the original operation once when the provider returns the precise expired-token response. GoPay Customer Web automatic renewal additionally requires `GoPayCustomerRefresh` configuration and an existing Customer Web refresh token. An outlet-specific payout or refund requires a concrete outlet rather than the shared default `"*"`.

### Choose a service group

Each accessor takes no arguments, returns a service pointer synchronously, and has no authentication side effect.

#### `GMA()` — use GoPay Merchant App operations

**Input:** None. **Returns:** `*GMAService`.

Choose this service for merchant account access, business locations, payment acceptance, payment adjustments, settlement, and receiving-bank setup. Most authenticated operations use `client.Tokens.GMA`; successful sign-in and renewal change the stored tokens and emit credential events.

#### `GopayCustomer()` — use GoPay Customer Web operations

**Input:** None. **Returns:** `*GoPayCustomerService`.

Choose this service for Customer Web account information, recipients, and transfers. These operations use `client.Tokens.GoPayCustomer`. The initial `RefreshWalletSession` exchange receives a **GoPay Merchant App refresh token** in `request.Token`; subsequent renewals receive the latest **Customer Web refresh token**. `ConnectWalletIdentity` uses the **merchant access token**, not the Customer Web token.

#### `GobizWeb()` — use GoBiz Web operations

**Input:** None. **Returns:** `*GoBizWebService`.

Choose this service for GoBiz sign-in, renewal, and journal-based activity searches. `SignIn` and `RefreshSession` update `client.Tokens.GoBizWeb`; `StartSignIn` only initiates the access flow.

### Reading an operation result

Every network operation in this Go library returns `(result, error)`. Check `err` first; where the result also exposes `Success`, check that flag before treating its business data as accepted.

Most Merchant App and all Customer Web business results contain `Data json.RawMessage`. The library intentionally leaves this part flexible; **decode it to the shape relevant to the operation** rather than assuming every result has the same struct. For example:

```go
profile, err := merchant.GetBusinessProfile()
if err != nil { return err }
if !profile.Success { return fmt.Errorf("merchant profile was not available: %v", profile.Errors) }

var data struct {
    User struct { FullName string `json:"full_name"` } `json:"user"`
    Merchant struct { OutletName string `json:"outlet_name"` } `json:"merchant"`
}
if err := json.Unmarshal(profile.Data, &data); err != nil { return err }
fmt.Println(data.User.FullName, data.Merchant.OutletName)
```

The snippet above belongs inside an application function that returns `error`, with `fmt` and `encoding/json` imported. The same convention is used for short excerpts in later sections. Input problems, service failures, timeouts, and missing credentials are returned as errors. A `GMAAPIError` is available for provider refusals.

## 2. Client configuration and session persistence

### Create a client with saved session details

The following uses an application-owned `saved` value loaded from secure persistence. Keep the session and device identifiers stable across restarts, together with all credentials needed for renewal.

```go
// saved is a value loaded by your application; this is not a library type.
client := gma.NewGopayClient(gma.GopayClientOptions{
    SessionID: saved.SessionID,
    UniqueID:  saved.UniqueID,
    OutletID:  saved.OutletID,
    DeviceToken:       saved.DeviceToken,
    NativeDeviceToken: saved.NativeDeviceToken,
    WebDeviceToken:    saved.WebDeviceToken,
    Tokens: gma.ClientTokenOptions{
        GMA: &gma.TokenPair{
            AccessToken: saved.GMAAccessToken,
            RefreshToken: saved.GMARefreshToken,
        },
        GoPayCustomer: &gma.GoPayCustomerTokens{
            AccessToken:   saved.CustomerAccessToken,
            RefreshToken:  saved.CustomerRefreshToken,
            IdentityToken: saved.CustomerIdentityToken,
        },
        GoBizWeb: &gma.TokenPair{
            AccessToken: saved.GoBizAccessToken,
            RefreshToken: saved.GoBizRefreshToken,
        },
    },
    GoPayCustomerRefresh: &gma.GoPayCustomerRefreshCredentials{
        ClientID:          os.Getenv("GOPAY_CUSTOMER_CLIENT_ID"),
        ClientSecret:      os.Getenv("GOPAY_CUSTOMER_CLIENT_SECRET"),
        ExternalUserToken: os.Getenv("GOPAY_CUSTOMER_EXTERNAL_USER_TOKEN"),
    },
    Timeout: 30 * time.Second,
})
```

Import `os` and `time` in the application using this example. If `SessionID` is empty, the constructor creates a UUID; if `UniqueID` is empty, it creates a random eight-byte hexadecimal identifier. **The library does not expose getters for those generated identifiers or persist them.** Applications requiring stable identity should generate and store both values *before* constructing the client. The `saved` record is illustrative and is not provided by the package.

### Configuration reference

All settings below belong to the exported `GopayClientOptions` struct. Go uses exported PascalCase field names and `time.Duration`, rather than TypeScript's camelCase options and millisecond number.

| Option | Purpose | Behavior when omitted |
| --- | --- | --- |
| `Tokens.GMA` | Pointer to merchant `TokenPair`. | Empty merchant credentials. |
| `Tokens.GoPayCustomer` | Pointer to Customer Web `GoPayCustomerTokens`. | Empty Customer Web credentials. |
| `Tokens.GoBizWeb` | Pointer to GoBiz `TokenPair`. | Empty GoBiz credentials. |
| `GoPayCustomerRefresh` | Customer Web client credentials for automatic renewal. | Automatic Customer Web renewal disabled. |
| `OutletID` | Selected Merchant App business location. | `"*"`. |
| `SessionID` | Client session identity. | Random UUID. |
| `UniqueID` | Device identity reused by the client. | Random 8-byte hex string. |
| `DeviceToken` | General device credential. | Empty string. |
| `NativeDeviceToken` | Native merchant device credential. | Empty string. |
| `WebDeviceToken` | Customer Web device credential. | Empty string. |
| `Timeout` | Time limit on each service call. | `DefaultTimeout` (`30 * time.Second`) if zero/negative. |
| `Device` | Optional `*DeviceOverrides` for default device fields. | Built-in device profile. |
| `GMABaseURL` | Alternative Merchant App service location. | `GMABaseURL`. |
| `AuthBaseURL` | Alternative merchant authentication location. | `AuthBaseURL`. |
| `GoBizBaseURL` | Alternative GoBiz Web location. | `GoBizBaseURL`. |
| `CustomerWebBaseURL` | Alternative Customer Web location. | `CustomerWebBaseURL`. |
| `CustomerRefreshTokenBaseURL` | Alternative Customer Web renewal location. | `AuthBaseURL` (or its configured override). |
| `CustomerIdentityBaseURL` | Alternative identity-linking location. | `CustomerIdentityBaseURL`. |
| `CustomerIdentityClientID` | Identity-linking client identifier. | `CustomerIdentityClientID`. |

Use service-location overrides only for an approved deployment. Changing one location does not automatically change the others.

### Device profile

`Device` is a `*DeviceOverrides`, where every field is `*string`. A `nil` pointer **retains the built-in default**, while a pointer to `""` explicitly clears that field. This differs from the top-level device-token options, where an empty string does not override a default.

| Group | `DeviceOverrides` fields |
| --- | --- |
| Application and version | `AcceptLanguage`, `AppType`, `AppID`, `AppVersion`, `AuthSDKVersion`, `CVSDKVersion`, `SourceApp` |
| Device identity | `DeviceOS`, `PhoneModel`, `PhoneMake`, `Platform`, `D1`, `M1`, `E2`, `CodecKey` |
| Locale and context | `Location`, `Timezone`, `GojekTimezone`, `UserType`, `UserLocale`, `GojekCountryCode`, `GojekServiceArea`, `HelpVersion`, `LocationAccuracy` |
| Presentation and notifications | `PushTokenType`, `Theme` |
| Device credentials | `DeviceToken`, `NativeDeviceToken`, `WebDeviceToken` |

```go
locale := "id"
client := gma.NewGopayClient(gma.GopayClientOptions{
    Device: &gma.DeviceOverrides{AcceptLanguage: &locale},
})
_ = client
```

Treat stable device identifiers, signing configuration, and credentials as sensitive. Do not write them into unrestricted operational logs.

### GoPay Merchant App `UseCredentials(tokens)` — restore merchant credentials

**Input:** `TokenPair`. **Returns:** Nothing.

```go
merchant.UseCredentials(gma.TokenPair{
    AccessToken: saved.GMAAccessToken,
    RefreshToken: saved.GMARefreshToken,
})
```

This changes merchant credentials in memory only and emits update events when values differ. Customer Web and GoBiz have distinct `UseCredentials` methods; see sections 7.7 and 8.5.

### Selecting and retaining an outlet

```go
outlets, err := merchant.ListBusinessLocations()
if err != nil { return err }
if !outlets.Success { return fmt.Errorf("outlet list unavailable") }

var data struct {
    Outlets []struct {
        ID   string `json:"id"`
        Name string `json:"outlet_name"`
    } `json:"outlets"`
}
if err := json.Unmarshal(outlets.Data, &data); err != nil { return err }

selectedOutletID := data.Outlets[0].ID // After confirming the user's choice.
merchant.SelectBusinessLocation(selectedOutletID)
// Persist selectedOutletID in your application's own store.
```

The example assumes the returned outlet list is nonempty; check the length and require an explicit selection in production. `SelectBusinessLocation` does not validate the ID or persist it. Per-operation outlet parameters override the default for only that operation. A blank selection, `"null"`, or `"undefined"` resets the default to `"*"`; a payout or refund must use a concrete location.

---

## 3. GoPay Merchant App: sign-in and account access

Use `merchant := client.GMA()`. The staged sign-in sequence checks merchant eligibility, obtains verification methods, sends and verifies a code, lists accounts, and exchanges the selected account for a session. A further verification factor can be required after account selection. `CompleteOTPLogin` instead completes an OTP flow whose OTP token was obtained elsewhere.

The application supplies the appropriate sign-in client credentials. Go's public sign-in methods take request structs and, for certain steps, the transaction ID as a **separate argument**. Keep that ID unchanged for one sign-in attempt.

```go
merchantAuthClientID := os.Getenv("GMA_SIGN_IN_CLIENT_ID")
merchantAuthSecret := os.Getenv("GMA_SIGN_IN_CLIENT_SECRET")
merchantPhone := phoneEnteredByUser
// Obtain the following transaction ID from your application's UUID generator.
transactionID := transactionIDForThisAttempt
```

These variables are provided by the integrating application. `CompleteMerchantSignIn`, `VerifyLoginCode`, and the other sign-in methods do not collect codes or choose accounts for the user. Treat OTPs, passwords, and verification tokens as secrets.

### 3.1 `CheckMerchantLogin(request)` — determine sign-in eligibility

**Signature:** `CheckMerchantLogin(GMAEligibilityRequest) (GMAEligibilityResponse, error)`.

```go
eligibility, err := merchant.CheckMerchantLogin(gma.GMAEligibilityRequest{
    Phone: merchantPhone,
})
if err != nil { return err }
if !eligibility.Success { return fmt.Errorf("merchant sign-in not eligible: %v", eligibility.Errors) }
```

A successful eligibility check only establishes that the attempt may continue. It does **not** send a code or establish a session. The response exposes `Success`, `HTTPStatus`, and `Errors`, with no `Data` field.

### 3.2 `GetMerchantLoginOptions(request, transactionID)` — offer verification methods

**Signature:** `GetMerchantLoginOptions(AuthLoginMethodsRequest, string) (AuthLoginMethodsResponse, error)`.

```go
methods, err := merchant.GetMerchantLoginOptions(gma.AuthLoginMethodsRequest{
    PhoneNumber: merchantPhone,
    CountryCode: "+62",
    Email: "",
    DeviceVerificationTokenID: "",
    ClientID: merchantAuthClientID,
    ClientSecret: merchantAuthSecret,
}, transactionID)
if err != nil { return err }
if !methods.Success { return fmt.Errorf("verification methods unavailable") }

chosenMethod := methods.Data.DefaultMethod
if chosenMethod == "" && len(methods.Data.Methods) > 0 {
    chosenMethod = methods.Data.Methods[0]
}
if chosenMethod == "" { return fmt.Errorf("no available verification method") }
```

Present the returned choices to the user. The provider's `DefaultMethod` can be valid even if it is not repeated in `Methods`. Keep the original `VerificationID` and `transactionID` for the next steps.

### 3.3 `SendLoginCode(request, transactionID)` — begin selected verification

**Signature:** `SendLoginCode(AuthCvsInitiateRequest, string) (AuthCvsInitiateResponse, error)`.

```go
challenge, err := merchant.SendLoginCode(gma.AuthCvsInitiateRequest{
    VerificationID: methods.Data.VerificationID,
    Flow: "login_1fa",
    VerificationMethod: chosenMethod,
    CountryCode: "+62",
    ClientID: merchantAuthClientID,
    PhoneNumber: merchantPhone,
    ClientSecret: merchantAuthSecret,
    IsMultipleMethod: methods.Data.IsMultipleMethod,
}, transactionID)
if err != nil { return err }
if !challenge.Success { return fmt.Errorf("verification code was not sent") }
```

The first factor uses `Flow: "login_1fa"`. The result can supply `OTPToken` or `ChallengeID`. Use **the identifier returned by this attempt** in the verification data; do not combine or fabricate identifiers. `OTPLength` may indicate the expected input length.

### 3.4 `VerifyLoginCode(request, transactionID)` — verify the entered code

**Signature:** `VerifyLoginCode(AuthCvsVerifyRequest, string) (AuthCvsVerifyResponse, error)`.

```go
proof := gma.AuthCvsVerifyData{OTP: codeEnteredByUser}
if challenge.Data.OTPToken != "" {
    proof.OTPToken = &challenge.Data.OTPToken
} else if challenge.Data.ChallengeID != "" {
    proof.ChallengeID = &challenge.Data.ChallengeID
} else {
    return fmt.Errorf("provider supplied no challenge identifier")
}

verification, err := merchant.VerifyLoginCode(gma.AuthCvsVerifyRequest{
    ClientID: merchantAuthClientID,
    ClientSecret: merchantAuthSecret,
    Flow: "login_1fa",
    VerificationMethod: chosenMethod,
    VerificationID: methods.Data.VerificationID,
    Data: proof,
}, transactionID)
if err != nil { return err }
if !verification.Success { return fmt.Errorf("verification was not accepted") }
```

For the first-factor account-list route, retain `verification.Data.VerificationToken`. `TwoFAToken` is a different continuation value and must not be used as an account-list token or authenticated access token.

### 3.5 `ListMerchantAccounts(request, verificationToken, transactionID)` — select an account

**Signature:** `ListMerchantAccounts(AuthAccountListRequest, string, string) (AuthAccountListResponse, error)`.

```go
accounts, err := merchant.ListMerchantAccounts(gma.AuthAccountListRequest{
    ClientID: merchantAuthClientID,
    ClientSecret: merchantAuthSecret,
}, verification.Data.VerificationToken, transactionID)
if err != nil { return err }
if !accounts.Success { return fmt.Errorf("merchant accounts unavailable") }
if len(accounts.Data.AccountList) == 0 { return fmt.Errorf("no eligible account") }

chosenAccountID := accounts.Data.AccountList[0].AccountID // Replace with user's selection.
```

This returns `AccountList` and `OneFAToken` (the Go field for the provider's `"1fa_token"`). Listing accounts is not sign-in. Show all eligible IDs and continue with the account deliberately chosen by the user.

### 3.6 `CompleteMerchantSignIn(request, options)` — establish the merchant session

**Signature:** `CompleteMerchantSignIn(AuthTokenExchangeRequest, AuthTokenExchangeOptions) (AuthTokenExchangeResponse, error)`.

```go
completed, err := merchant.CompleteMerchantSignIn(gma.AuthTokenExchangeRequest{
    GrantType: "cvs",
    AccountID: &chosenAccountID,
    Token: accounts.Data.OneFAToken,
    ClientID: merchantAuthClientID,
    ClientSecret: merchantAuthSecret,
}, gma.AuthTokenExchangeOptions{
    TransactionID: transactionID,
    VerificationToken: verification.Data.VerificationToken,
})
if err == nil {
    if !completed.Success { return fmt.Errorf("merchant sign-in not completed") }
    // Save both returned credentials, including any rotated refresh token.
    saveMerchantTokens(completed.Data.AccessToken, completed.Data.RefreshToken)
    if completed.Data.DeviceToken != "" { saveDeviceToken(completed.Data.DeviceToken) }
}
// If err is non-nil, inspect it before returning: it might require 2FA below.
```

The `saveMerchantTokens` and `saveDeviceToken` calls are placeholders for your own secure persistence implementation. After a successful exchange the library updates `client.Tokens.GMA` automatically and emits events. Do not treat the `OneFAToken` as a session credential.

#### Additional merchant verification (`login_2fa`)

The account-based exchange may instead return a `*GMAAPIError` with `Status == 403` and code `auth:error:need_2fa`. Parse its `Body` into `APIErrorBody`. The additional factor's `VerificationID`, `Methods`, `DefaultMethod`, `IsMultipleMethod`, and `TwoFAToken` come from that error; they are not fields of a successful sign-in response.

```go
var apiErr *gma.GMAAPIError
if errors.As(err, &apiErr) && apiErr.Status == 403 {
    var code string
    _ = json.Unmarshal(apiErr.Code, &code)
    if code == "auth:error:need_2fa" {
        var detail gma.APIErrorBody
        if e := json.Unmarshal(apiErr.Body, &detail); e != nil { return e }
        // Show detail.Data.Methods and select a second verification method.
        // Keep the original transactionID and detail.Data.TwoFAToken.
    }
}
```

If and only if this was the documented challenge, use its exact verification details. The following continues after parsing `detail` from that error; it should execute in the **error branch**, not after a successful first grant:

```go
twoFAToken := detail.Data.TwoFAToken
if twoFAToken == "" { twoFAToken = detail.Data.TwoFATokenAlias }
secondMethod := detail.Data.DefaultMethod
if secondMethod == "" && len(detail.Data.Methods) > 0 {
    secondMethod = detail.Data.Methods[0]
}
if twoFAToken == "" || secondMethod == "" || detail.Data.VerificationID == "" {
    return fmt.Errorf("incomplete additional-verification challenge")
}
// Display the offered methods and let the account owner confirm the choice.
secondCode, err := merchant.SendLoginCode(gma.AuthCvsInitiateRequest{
    VerificationID: detail.Data.VerificationID,
    Flow: "login_2fa",
    VerificationMethod: secondMethod,
    CountryCode: "+62",
    ClientID: merchantAuthClientID,
    PhoneNumber: merchantPhone,
    ClientSecret: merchantAuthSecret,
    IsMultipleMethod: detail.Data.IsMultipleMethod,
    TwoFAToken: &twoFAToken,
}, transactionID)
if err != nil { return err }
if !secondCode.Success { return fmt.Errorf("second code could not be sent") }

secondProof := gma.AuthCvsVerifyData{OTP: codeEnteredForSecondFactor}
if secondCode.Data.OTPToken != "" {
    secondProof.OTPToken = &secondCode.Data.OTPToken
} else if secondCode.Data.ChallengeID != "" {
    secondProof.ChallengeID = &secondCode.Data.ChallengeID
} else { return fmt.Errorf("missing second challenge identifier") }
secondVerification, err := merchant.VerifyLoginCode(gma.AuthCvsVerifyRequest{
    ClientID: merchantAuthClientID,
    ClientSecret: merchantAuthSecret,
    Flow: "login_2fa",
    VerificationMethod: secondMethod,
    VerificationID: detail.Data.VerificationID,
    Data: secondProof,
}, transactionID)
if err != nil { return err }
if !secondVerification.Success { return fmt.Errorf("additional verification failed") }
secondFactorVerificationToken := secondVerification.Data.VerificationToken
```

Use `secondFactorVerificationToken` and the same `twoFAToken` to finish the `challenge` grant:

```go
// These values come from the explicit second-factor challenge and verification.
completed2FA, err := merchant.CompleteMerchantSignIn(gma.AuthTokenExchangeRequest{
    GrantType: "challenge",
    Token: twoFAToken,
    ClientID: merchantAuthClientID,
    ClientSecret: merchantAuthSecret,
}, gma.AuthTokenExchangeOptions{
    TransactionID: transactionID,
    VerificationToken: secondFactorVerificationToken,
})
if err != nil { return err }
if !completed2FA.Success { return fmt.Errorf("second-factor sign-in not completed") }
saveMerchantTokens(completed2FA.Data.AccessToken, completed2FA.Data.RefreshToken)
```

Do **not** restart the first factor or repeat the original `"cvs"` grant to answer a 2FA challenge. Keep the same transaction ID for the entire attempt and persist returned device credentials when present.

### 3.7 `CompleteOTPLogin(request)` — finish an existing OTP-based attempt

**Signature:** `CompleteOTPLogin(GMAOTPTokenRequest) (GMAOTPTokenResponse, error)`.

```go
signedIn, err := merchant.CompleteOTPLogin(gma.GMAOTPTokenRequest{
    OTPToken: otpTokenFromExistingAttempt,
    OTP: codeEnteredByUser,
})
if err != nil { return err }
if !signedIn.Success { return fmt.Errorf("OTP sign-in not completed") }
saveMerchantTokens(signedIn.Data.AccessToken, signedIn.Data.RefreshToken)
if signedIn.Data.DeviceToken != "" { saveDeviceToken(signedIn.Data.DeviceToken) }
```

This completes an OTP attempt initiated elsewhere; it does **not** send an OTP. It updates the in-memory Merchant App credential pair when successful.

### 3.8 `RefreshMerchantSession()` — renew merchant credentials

**Signature:** `RefreshMerchantSession() (AuthRefreshTokenResponse, error)`.

```go
renewed, err := merchant.RefreshMerchantSession()
if err != nil { return err }
saveMerchantTokens(renewed.Data.AccessToken, renewed.Data.RefreshToken)
if renewed.Data.DeviceToken != "" { saveDeviceToken(renewed.Data.DeviceToken) }
```

A merchant refresh token must already exist. Renewal replaces **both** access and refresh credentials, and optionally the device credential. Persist both tokens even if only the access credential seemed expired.

---

## 4. GoPay Merchant App: locations, QRIS, and payments

### 4.1 `ListBusinessLocations()` — discover available outlets

**Signature:** `ListBusinessLocations() (GMASuccessResponse, error)`.

```go
locations, err := merchant.ListBusinessLocations()
if err != nil { return err }
if !locations.Success { return fmt.Errorf("outlet list unavailable") }
var data struct {
    Outlets []struct {
        ID string `json:"id"`
        OutletName string `json:"outlet_name"`
        SuspensionStatus string `json:"suspension_status"`
    } `json:"outlets"`
    Meta json.RawMessage `json:"meta"`
}
if err := json.Unmarshal(locations.Data, &data); err != nil { return err }
for _, outlet := range data.Outlets { fmt.Println(outlet.ID, outlet.OutletName) }
```

The result supplies available locations and list metadata; this method does **not** select an outlet. Save and use the returned `id` rather than deriving an identifier from a display name. Account permissions, category, QR information, and suspension can vary by location.

### 4.2 `GetBusinessProfile(outletIDs ...string)` — inspect business identity

**Signature:** `GetBusinessProfile(...string) (GMASuccessResponse, error)`.

```go
profile, err := merchant.GetBusinessProfile(selectedOutletID)
if err != nil { return err }
if !profile.Success { return fmt.Errorf("business profile unavailable") }
var data struct {
    User json.RawMessage `json:"user"`
    Merchant json.RawMessage `json:"merchant"`
    OnboardingStatus json.RawMessage `json:"onboarding_status"`
}
if err := json.Unmarshal(profile.Data, &data); err != nil { return err }
// Display profile and onboarding data in your application's account view.
```

Omitting the argument uses the current outlet selection. Passing one outlet ID applies to this operation only; passing more than one is an error. The returned business information can include the user, merchant registration, onboarding, location, permissions, and QR setup.

### 4.3 `SelectBusinessLocation(outletID)` — change the working outlet

**Signature:** `SelectBusinessLocation(string)`; no returned value.

```go
merchant.SelectBusinessLocation(selectedOutletID)
// Save the selection in your own store if it must survive restarts.
```

This changes the in-memory default used by subsequent merchant operations. The library does not check whether the supplied outlet actually belongs to the account. Empty, `"null"`, and `"undefined"` values reset the selection to `"*"`; a payout or refund cannot use the shared selection.

### 4.4 `CreateQRISPayment(options)` — create a payable QRIS transaction

**Signature:** `CreateQRISPayment(CreateQRISOptions) (GMASuccessResponse, error)`.

```go
charge, err := merchant.CreateQRISPayment(gma.CreateQRISOptions{
    GrossAmount: json.RawMessage(`125000`),
    Label: "Invoice INV-2026-001",
    OutletID: selectedOutletID,
})
if err != nil { return err }
if !charge.Success { return fmt.Errorf("QRIS payment was not created") }

var data struct {
    TransactionID string `json:"transaction_id"`
    QRString      string `json:"qr_string"`
    PaymentLink   string `json:"payment_link"`
    ExpiryTime    string `json:"expiry_time"`
    TransactionStatus string `json:"transaction_status"`
}
if err := json.Unmarshal(charge.Data, &data); err != nil { return err }
fmt.Println(data.TransactionID, data.PaymentLink)
```

`GrossAmount` is **`json.RawMessage`**, not `int64`: supply a valid JSON integer (`json.RawMessage("125000")`) or a JSON-quoted integer string. The method validates **IDR 1–10,000,000** and limits `Label` to **40 UTF-16 code units**. The outlet defaults to the selected client outlet when omitted. Preserve `transaction_id` and `order_id` in your sale record; the initial `pending` state is **not** proof of payment. Present the QR content or payment link through your own checkout experience and check settlement before marking an invoice paid.

### 4.5 `CheckPaymentStatus(transactionID, options...)` — check the payment outcome

**Signature:** `CheckPaymentStatus(string, ...OutletRequestOptions) (GMASuccessResponse, error)`.

```go
status, err := merchant.CheckPaymentStatus(transactionID,
    gma.OutletRequestOptions{OutletID: selectedOutletID})
if err != nil { return err }
if !status.Success { return fmt.Errorf("payment status unavailable") }
var data struct { TransactionStatus string `json:"transaction_status"` }
if err := json.Unmarshal(status.Data, &data); err != nil { return err }
switch data.TransactionStatus {
case "settlement": fmt.Println("Settled")
case "pending": fmt.Println("Awaiting payment")
case "cancel", "expire": fmt.Println("No longer payable")
case "partial_refund", "refund": fmt.Println("Payment adjusted")
default: fmt.Println("Provider status:", data.TransactionStatus)
}
```

Pass the transaction ID as the first argument. An optional `OutletRequestOptions` overrides the outlet for this check only; supplying more than one is an error. A successful inquiry means the status was obtained, **not** that payment settled. Recognized lifecycle states include `pending`, `settlement`, `cancel`, `expire`, `partial_refund`, and `refund`.

### 4.6 `GetPaymentDetails(transactionID, options...)` — inspect the transaction view

**Signature:** `GetPaymentDetails(string, ...OutletRequestOptions) (GMASuccessResponse, error)`.

```go
details, err := merchant.GetPaymentDetails(transactionID,
    gma.OutletRequestOptions{OutletID: selectedOutletID})
if err != nil { return err }
if !details.Success { return fmt.Errorf("transaction details unavailable") }
var view struct {
    Header json.RawMessage `json:"header"`
    Body struct { Contents json.RawMessage `json:"contents"` } `json:"body"`
}
if err := json.Unmarshal(details.Data, &view); err != nil { return err }
```

The returned `header`, sections, rows, and optional actions are **display-oriented business data**. A visible refund or QR action describes an available next step; it does not execute the action automatically. Retain the original transaction reference when presenting detail screens.

### 4.7 `RefundPayment(transactionID, options)` — return funds to the payer

**Signature:** `RefundPayment(string, RefundTransactionOptions) (GMASuccessResponse, error)`.

```go
refunded, err := merchant.RefundPayment(originalTransactionID,
    gma.RefundTransactionOptions{
        RefundID: refundIDGeneratedAndSavedBeforeSubmission,
        Amount: 25_000,
        OutletID: selectedOutletID,
        Reason: "Customer-approved partial refund",
    })
if err != nil { return err }
if !refunded.Success { return fmt.Errorf("refund not accepted") }
var result struct {
    TransactionStatus string `json:"transaction_status"`
    RefundAmount json.RawMessage `json:"refund_amount"`
}
if err := json.Unmarshal(refunded.Data, &result); err != nil { return err }
fmt.Println(result.TransactionStatus)
```

The transaction ID and refund ID must be nonblank. `Amount` must be a **positive safe integer** (at most `9,007,199,254,740,991`), and `Reason` must not exceed **240 UTF-16 code units**. `MerchantID` resolves from the explicit `MerchantID`, then `OutletID`, then the selected client outlet; it must be concrete. The amount and remaining refundable balance are **not locally checked** against the original transaction. Store the intended refund ID before the operation, confirm the original settlement and refundable amount, and reconcile uncertain results rather than automatically resubmitting.

### 4.8 `CancelPayment(transactionID, options...)` — cancel a transaction

**Signature:** `CancelPayment(string, ...OutletRequestOptions) (GMASuccessResponse, error)`.

```go
cancelled, err := merchant.CancelPayment(originalTransactionID,
    gma.OutletRequestOptions{OutletID: selectedOutletID})
if err != nil { return err }
if !cancelled.Success { return fmt.Errorf("cancellation not accepted") }
```

Cancellation applies only when the transaction is eligible for cancellation; it does **not** replace a refund for a settled payment. Confirm current status if the cancellation outcome is unclear. The transaction ID is mandatory, and the optional outlet argument may be provided at most once.

---

## 5. GoPay Merchant App: payouts and payout accounts

### 5.1 `ReviewPayout(options...)` — review available settlement funds

**Signature:** `ReviewPayout(...PayoutConfirmationOptions) (GMASuccessResponse, error)`.

```go
payoutReview, err := merchant.ReviewPayout(gma.PayoutConfirmationOptions{
    OutletID: selectedOutletID,
    WalletType: "qris",
})
if err != nil { return err }
if !payoutReview.Success { return fmt.Errorf("payout review unavailable") }
var data struct {
    EffectiveBalance int64 `json:"effective_balance"`
    MinSettlementAmount int64 `json:"min_settlement_amount"`
    MaxSettlementAmount int64 `json:"max_settlement_amount"`
    IsAmountEditable bool `json:"is_amount_editable"`
    PayoutAccount struct {
        BankName string `json:"bank_name"`
        OwnerName string `json:"owner_name"`
    } `json:"payout_account"`
}
if err := json.Unmarshal(payoutReview.Data, &data); err != nil { return err }
fmt.Println(data.EffectiveBalance, data.PayoutAccount.BankName)
```

This is a **review**, not a payout instruction. It provides the effective balance, minimum and maximum, editability, registered destination, overflow balance, remaining limit, and wallet type. `WalletType` defaults to `"qris"`. Check the most recent review immediately before asking the owner to approve a payout.

### 5.2 `RequestPayout(options)` — submit a manual QRIS payout

**Signature:** `RequestPayout(SubmitPayoutOptions) (GMASuccessResponse, error)`.

```go
amount := int64(100_000)
if amount < data.MinSettlementAmount || amount > data.MaxSettlementAmount {
    return fmt.Errorf("requested payout falls outside the current limits")
}
submitted, err := merchant.RequestPayout(gma.SubmitPayoutOptions{
    Amount: amount,
    OutletID: selectedOutletID,
})
if err != nil { return err }
if !submitted.Success { return fmt.Errorf("payout not accepted") }
var info struct {
    PayoutID string `json:"payout_id"`
    DetailPath string `json:"detail_path"`
}
if err := json.Unmarshal(submitted.Data, &info); err != nil { return err }
// Persist info.PayoutID alongside the approved payout instruction.
```

The amount must be a positive safe integer. The working outlet must be concrete and cannot be `"*"`. This method submits a **QRIS** payout even if another wallet type was reviewed. There is no caller-supplied idempotency key in the documented implementation; avoid automatic retries after uncertain submission and reconcile against the returned `PayoutID` or provider records.

### 5.3 `GetPayoutDetails(payoutID, options...)` — inspect payout progress

**Signature:** `GetPayoutDetails(string, ...OutletRequestOptions) (GMASuccessResponse, error)`.

```go
payoutDetails, err := merchant.GetPayoutDetails(payoutID,
    gma.OutletRequestOptions{OutletID: selectedOutletID})
if err != nil { return err }
if !payoutDetails.Success { return fmt.Errorf("payout details unavailable") }
var detail struct {
    Header json.RawMessage `json:"header"`
    Body struct { Contents json.RawMessage `json:"contents"` } `json:"body"`
}
if err := json.Unmarshal(payoutDetails.Data, &detail); err != nil { return err }
```

Use the payout ID from the accepted submission. Detail sections and labeled rows are designed for presentation and confirmation; do not rely on localized text labels as the sole accounting record.

### 5.4 `ValidateGoPaySavingsAccount(request)` — check a savings account

**Signature:** `ValidateGoPaySavingsAccount(ValidateGPTUAccountRequest) (GMARawResponse, error)`.

```go
checked, err := merchant.ValidateGoPaySavingsAccount(gma.ValidateGPTUAccountRequest{
    AccountNo: savingsAccountNumber,
})
if err != nil { return err }
if !checked.Success { return fmt.Errorf("savings account validation not accepted") }
```

The account number must be nonblank. Validation does not register a new receiving account and does not complete payout-account confirmation. The response contains flexible business data (`GMARawResponse.Data`), so inspect the values actually returned rather than assuming a fixed verification schema.

### 5.5 `AddPayoutBankAccount(request)` — register a receiving bank

**Signature:** `AddPayoutBankAccount(RegisterBankAccountRequest) (GMARawResponse, error)`.

```go
registration, err := merchant.AddPayoutBankAccount(gma.RegisterBankAccountRequest{
    BankCode: selectedBankCode,
    AccountNo: confirmedAccountNumber,
    AccountName: confirmedAccountHolder,
})
if err != nil { return err }
if !registration.Success { return fmt.Errorf("bank registration not accepted") }
```

All three fields must be nonblank. This operation initiates registration; the returned `Data` is **not** a guaranteed verification-token model. Use `ConfirmPayoutBankAccount` only if the provider returns a valid verification token for this registration. Confirm account ownership and the intended receiving bank with the merchant before enabling payouts.

### 5.6 `ConfirmPayoutBankAccount(request)` — complete receiving-bank setup

**Signature:** `ConfirmPayoutBankAccount(VerifyBankAccountRequest) (GMARawResponse, error)`.

```go
confirmation, err := merchant.ConfirmPayoutBankAccount(gma.VerifyBankAccountRequest{
    VerificationToken: verificationTokenFromRegistration,
})
if err != nil { return err }
if !confirmation.Success { return fmt.Errorf("bank verification not accepted") }
```

The token must be nonblank and must come from the applicable registration flow. This confirms an existing receiving bank; it does not select a new one or move funds.

---
## 6. GoPay Customer Web: account information and recipients

Use `customer := client.GopayCustomer()`. Balance, earnings, recipient, and transfer operations require `client.Tokens.GoPayCustomer.AccessToken`. The library rejects these calls before submission if no Customer Web access token is present. Automatic renewal requires an established Customer Web refresh token and the `GoPayCustomerRefresh` constructor option.

The **initial** Customer Web credential exchange uses the GoPay Merchant App **refresh token**; `ConnectWalletIdentity` uses the GoPay Merchant App **access token**. Keep these token families distinct. For the exchange, your application supplies its authorized client ID, client secret, and external-user token, such as values stored in an environment-backed secret manager.

### 6.1 `RefreshWalletSession(request)` — establish or renew Customer Web credentials

**Signature:** `RefreshWalletSession(GopayCustomerRefreshTokenRequest) (GopayCustomerRefreshTokenResponse, error)`.

For the **initial exchange**, obtain the merchant refresh credential from a completed merchant sign-in:

```go
if client.Tokens.GMA.RefreshToken == "" {
    return fmt.Errorf("merchant refresh credential is required for first Customer Web exchange")
}
customerSession, err := customer.RefreshWalletSession(gma.GopayCustomerRefreshTokenRequest{
    ClientID:     os.Getenv("GOPAY_CUSTOMER_CLIENT_ID"),
    ClientSecret: os.Getenv("GOPAY_CUSTOMER_CLIENT_SECRET"),
    ExtUserToken: os.Getenv("GOPAY_CUSTOMER_EXTERNAL_USER_TOKEN"),
    GrantType:    "refresh_token",
    Token:        client.Tokens.GMA.RefreshToken,
})
if err != nil { return err }
saveCustomerTokens(customerSession.Data.AccessToken, customerSession.Data.RefreshToken)
if customerSession.Data.DeviceToken != "" { saveWebDeviceToken(customerSession.Data.DeviceToken) }
```

For **later renewal**, use the latest Customer Web refresh token rather than falling back to the merchant token:

```go
if client.Tokens.GoPayCustomer.RefreshToken == "" {
    return fmt.Errorf("Customer Web refresh credential is required")
}
renewed, err := customer.RefreshWalletSession(gma.GopayCustomerRefreshTokenRequest{
    ClientID:     os.Getenv("GOPAY_CUSTOMER_CLIENT_ID"),
    ClientSecret: os.Getenv("GOPAY_CUSTOMER_CLIENT_SECRET"),
    ExtUserToken: os.Getenv("GOPAY_CUSTOMER_EXTERNAL_USER_TOKEN"),
    GrantType:    "refresh_token",
    Token:        client.Tokens.GoPayCustomer.RefreshToken,
})
if err != nil { return err }
saveCustomerTokens(renewed.Data.AccessToken, renewed.Data.RefreshToken)
```

`saveCustomerTokens` and `saveWebDeviceToken` are **application functions**, not exported SDK operations. The client replaces its in-memory Customer Web access and refresh tokens, preserves the current identity token, and updates its general and web device credentials if a new device token is returned. The method submits **exactly** `request.Token`; it does not decide the intended token family for you.

Automatic renewal is not a replacement for this first exchange. Configure `GoPayCustomerRefresh` during construction, complete the first exchange, persist the returned Customer Web tokens, and then let later authenticated business operations renew when eligible.

### 6.2 `ConnectWalletIdentity(request, options...)` — link the Customer Web identity

**Signature:** `ConnectWalletIdentity(IdentityTokenRequest, ...IdentityTokenOptions) (IdentityTokenResponse, error)`.

```go
merchantTokenJSON, err := json.Marshal(client.Tokens.GMA.AccessToken)
if err != nil { return err }
identity, err := customer.ConnectWalletIdentity(gma.IdentityTokenRequest{
    Metadata: map[string]json.RawMessage{
        "token": merchantTokenJSON,
    },
    AdditionalData: json.RawMessage("null"),
})
if err != nil { return err }

link := identity.Data.Action
saveCustomerIdentityToken(link.Value.HeadersData.IdentityToken)
fmt.Println(link.Type, link.Value.URL)
```

`Metadata["token"]` must exist and contain a **JSON string** holding the merchant access credential, not plain unquoted bytes. The operation supports at most one optional `IdentityTokenOptions{ClientID: ...}`. It retains a provider-supplied identity token in `client.Tokens.GoPayCustomer.IdentityToken` and returns a redirect action that **your application**, not the Go library, must interpret. If the merchant credential expires, the library can renew that merchant session and repeat identity linking once.

### GoPay Customer Web access for owner-linked accounts

A nonempty Customer Web access token alone does not confirm availability of owner-linked transfer features. Complete the Customer Web exchange and identity linking, then use `ListTransferBanks` as part of normal transfer preparation. A persistent provider response with status `401` and `Invalid/Expired token` may also indicate that the account has no owner-linked access **after** you have confirmed valid restored credentials and completed the identity step. The same message can mean an expired or invalid token, and the returned record does **not** contain a definitive ownership boolean.

A successful `GetWalletBalance` does not prove that transfer-related owner access is available. Do not initiate a transfer merely as an access check.

```mermaid
flowchart TD
    merchant[Merchant App session] --> first[Initial Customer Web exchange]
    first --> identity[Link Customer Web identity]
    identity --> banks[Load transfer bank choices]
    banks -->|choices returned| allowed[Account can use available owner-linked features]
    banks -->|401 access error| check{Was session and identity setup completed?}
    check -->|no| restore[Restore credentials and complete setup]
    restore --> first
    check -->|yes| review[Review account eligibility and persistent access failure]
```

### 6.3 `GetBusinessEarnings(options...)` — review earnings over time

**Signature:** `GetBusinessEarnings(...EarningsOptions) (CustomerResponse, error)`.

```go
earnings, err := customer.GetBusinessEarnings(gma.EarningsOptions{
    StartTime: reportingPeriodStart,
    EndTime: reportingPeriodEnd,
})
if err != nil { return err }
if !earnings.Success { return fmt.Errorf("earnings unavailable: %v", earnings.Errors) }
var data struct { Earnings json.RawMessage `json:"earnings"` }
if err := json.Unmarshal(earnings.Data, &data); err != nil { return err }
```

Both time bounds are optional, independently passed strings; the Go implementation does **not** parse them or guarantee a timestamp format. The returned earnings object may contain monetary fields including `value`, `overall`, `amount`, `currency`, or `display_value`. Do not interpret a missing optional amount as zero without business confirmation.

### 6.4 `GetWalletBalance()` — retrieve balance information

**Signature:** `GetWalletBalance() (CustomerResponse, error)`.

```go
balance, err := customer.GetWalletBalance()
if err != nil { return err }
if !balance.Success { return fmt.Errorf("balance unavailable: %v", balance.Errors) }
var balanceFields map[string]json.RawMessage
if err := json.Unmarshal(balance.Data, &balanceFields); err != nil { return err }
// Select only the fields your balance screen needs; do not log credentials.
```

`Data` is deliberately flexible. Decode only the fields your application's balance view needs from the returned structure; there is no exported typed balance model or guaranteed `Data.Balance` field.

### 6.5 `ListSavedRecipients(options...)` — show saved transfer recipients

**Signature:** `ListSavedRecipients(...BeneficiaryOptions) (CustomerResponse, error)`.

```go
hideSelf := true
saved, err := customer.ListSavedRecipients(gma.BeneficiaryOptions{
    Page: 1,
    PageSize: 20,
    HideSelfBeneficiary: &hideSelf,
})
if err != nil { return err }
if !saved.Success { return fmt.Errorf("saved recipients unavailable") }
var recipients []struct {
    ID string `json:"id"`
    BeneficiaryName string `json:"beneficiary_name"`
    CompanyName string `json:"company_name"`
}
if err := json.Unmarshal(saved.Data, &recipients); err != nil { return err }
```

`Page` defaults to `1` and `PageSize` to `10` for zero or negative values. Optional `HideSelfBeneficiary`, `AccountType`, and `CompanyCode` filters are pointers so the caller can distinguish **not provided** from **provided as false/empty**. This method lists recipients; it does not approve a transfer.

### 6.6 `ListRecentRecipients(options...)` — show recent destinations

**Signature:** `ListRecentRecipients(...BeneficiaryOptions) (CustomerResponse, error)`.

```go
recent, err := customer.ListRecentRecipients(gma.BeneficiaryOptions{
    Page: 1, PageSize: 10,
})
if err != nil { return err }
if !recent.Success { return fmt.Errorf("recent recipients unavailable") }
```

Recent destinations come from transfer history, not the saved-recipient collection. The same pagination and optional filters apply. Present them as choices, not as automatic authorization for another transfer.

### 6.7 `ListEWalletProviders()` — present supported receiving services

**Signature:** `ListEWalletProviders() (CustomerResponse, error)`.

```go
providers, err := customer.ListEWalletProviders()
if err != nil { return err }
if !providers.Success { return fmt.Errorf("receiving providers unavailable") }
var data struct {
    Accounts []struct {
        CompanyCode string `json:"company_code"`
        CompanyName string `json:"company_name"`
        IsActive bool `json:"is_active"`
        IsBlocked bool `json:"is_blocked"`
        AccountID string `json:"account_id"`
    } `json:"accounts"`
}
if err := json.Unmarshal(providers.Data, &data); err != nil { return err }
```

Use `company_name` and `company_code` for the e-wallet provider picker, considering `is_active` and `is_blocked`. Several records can share one company code. A provider's `account_id` is **not** the recipient's phone number, and selecting a provider does not by itself resolve a recipient.

### 6.8 `FindTransferRecipient(beneficiaryIdentifier, options...)` — resolve a selected destination

**Signature:** `FindTransferRecipient(string, ...BeneficiaryProfileOptions) (CustomerResponse, error)`.

For an existing saved recipient:

```go
profile, err := customer.FindTransferRecipient(savedRecipientID,
    gma.BeneficiaryProfileOptions{BeneficiaryType: "BENEFICIARY_ID"})
if err != nil { return err }
if !profile.Success { return fmt.Errorf("saved recipient could not be resolved") }
```

For a newly entered e-wallet number, select the provider **first**, then ask for the new number:

```go
companyCode := selectedProviderCompanyCode
profile, err := customer.FindTransferRecipient(recipientNumberInLocal08Format,
    gma.BeneficiaryProfileOptions{
        BeneficiaryType: "BENEFICIARY_PHONE_NO",
        BeneficiaryName: &companyCode,
    })
if err != nil { return err }
if !profile.Success { return fmt.Errorf("e-wallet recipient not found") }
```

Normalize new Indonesian recipient numbers to local `08...` format **before** the call; this method does not normalize them. The selected provider's company code is passed through the `BeneficiaryName` pointer. Use the returned `preferred_destination` or one of the returned `destinations` and allow the payer to confirm it. Do not fabricate missing `id`, `account_id`, or `company_code` values or replace the entered number with the provider picker's account ID.

### 6.9 `ListTransferBanks(options...)` — show available banks

**Signature:** `ListTransferBanks(...BeneficiaryBanksOptions) (CustomerResponse, error)`.

```go
showStatus := true
banks, err := customer.ListTransferBanks(gma.BeneficiaryBanksOptions{
    Type: "transfer", ShowWithdrawalBlockStatus: &showStatus,
})
if err != nil { return err }
if !banks.Success { return fmt.Errorf("transfer banks unavailable") }
var data struct {
    TopBanks json.RawMessage `json:"top_banks"`
    PartnerBanks json.RawMessage `json:"partner_banks"`
    OurBanks json.RawMessage `json:"our_banks"`
    OtherBanks json.RawMessage `json:"other_banks"`
    Banks json.RawMessage `json:"banks"`
}
if err := json.Unmarshal(banks.Data, &data); err != nil { return err }
```

Defaults are `Type: "transfer"` and showing withdrawal restrictions. A bank can appear in multiple groups. Use the returned `bank_code`, `is_active`, and `is_withdrawal_blocked` details when presenting options. Do not treat a returned bank as unconditionally eligible.

### 6.10 `VerifyBankRecipient(request)` — confirm the receiving account

**Signature:** `VerifyBankRecipient(ValidateBankAccountRequest) (CustomerResponse, error)`.

```go
verified, err := customer.VerifyBankRecipient(gma.ValidateBankAccountRequest{
    BankCode: selectedBankCode,
    AccountNumber: recipientAccountNumber,
})
if err != nil { return err }
if !verified.Success { return fmt.Errorf("bank account not verified") }
var data struct {
    AccountName string `json:"account_name"`
    DisplayAccountName string `json:"display_account_name"`
    BankCode string `json:"bank_code"`
    AccountNumber string `json:"account_number"`
}
if err := json.Unmarshal(verified.Data, &data); err != nil { return err }
fmt.Println(data.DisplayAccountName)
```

`BankCode` and `AccountNumber` must be nonblank. The optional `VerificationToken` and `OwnerName` fields are forwarded when supplied. Present the returned account name to the payer and preserve it when constructing transfer information. **Important:** this method returns a verified bank account number/code, but the direct-destination transfer operations additionally require a provider-supplied `account_id` and `company_code`. The Go library does **not** derive those identifiers from this validation result. Stop if your application cannot obtain the required destination IDs from an authorized provider result.

### 6.11 `FindGoPayRecipient(request)` — find a GoPay account by phone

**Signature:** `FindGoPayRecipient(ValidateGoPayAccountRequest) (CustomerResponse, error)`.

```go
recipient, err := customer.FindGoPayRecipient(gma.ValidateGoPayAccountRequest{
    PhoneNumber: phoneEnteredByUser,
})
if err != nil { return err }
if !recipient.Success { return fmt.Errorf("GoPay recipient not found") }
var data struct {
    Name string `json:"name"`
    KYCName string `json:"kyc_name"`
    IsBlocked bool `json:"is_blocked"`
}
if err := json.Unmarshal(recipient.Data, &data); err != nil { return err }
```

The method removes punctuation, requires **8–15 digits**, and normalizes the number to the Indonesian `+62` form: `0...` becomes `+62...`, `62...` retains its country code, and unprefixed digits receive `+62`. A GoPay-account lookup is different from selecting a provider in `ListEWalletProviders`.

---

## 7. GoPay Customer Web: transfer preparation and execution

A transfer is a **multi-step financial process**, not a single library call. Choose and confirm the destination, review transfer limits, select a funding source, obtain a valid funding option token, calculate charges, request approval, and only then submit. A provider challenge may require additional PIN verification.

```mermaid
flowchart LR
    destination[Choose destination] --> recipient[Confirm recipient]
    recipient --> limit[Review limits and route]
    limit --> funding[Choose funding option]
    funding --> fee[Review fee and total]
    fee --> approval[Approve transfer]
    approval --> pin{PIN required?}
    pin -->|yes| verify[Verify PIN]
    verify --> submit[Resubmit with challenge proof]
    pin -->|no| submit
```

Direct bank transfer requires the provider's exact destination `account_id` and `company_code`, **not** values invented from the typed bank-validation output. The funding option token must also come from a verified source; no exported Go method converts an arbitrary funding account ID into one.

### 7.1 `GetTransferOptions(options)` — review limits and route

**Signature:** `GetTransferOptions(TransferSettingsOptions) (CustomerResponse, error)`.

For a saved beneficiary and selected receiving method:

```go
settings, err := customer.GetTransferOptions(gma.TransferSettingsOptions{
    DestinationID: chosenReceivingMethodID,
    BeneficiaryID: chosenBeneficiaryID,
    DestinationType: "RECEIVING_METHOD_ID",
    Amount: 75_000,
    Currency: "IDR",
})
if err != nil { return err }
if !settings.Success { return fmt.Errorf("transfer route unavailable") }
```

For a provider-supplied **direct destination**:

```go
directSettings, err := customer.GetTransferOptions(gma.TransferSettingsOptions{
    DestinationType: "DESTINATION_ACCOUNT_ID",
    DestinationAccountID: selectedDirectAccountID,
    DestinationCompanyCode: selectedDirectCompanyCode,
    Amount: 75_000,
})
if err != nil { return err }
if !directSettings.Success { return fmt.Errorf("direct transfer unavailable") }
```

`Amount` must be a positive safe integer. For receiving methods, `DestinationID`, `DestinationType`, and `BeneficiaryID` are required; the defaults are `Flow: "UMT"`, `DestinationType: "RECEIVING_METHOD_ID"`, and `BeneficiaryIDType: "BENEFICIARY_ID"`. For direct destinations, the required identifier comes from `DestinationAccountID` (or fallback `DestinationID`), while the provider code comes from `DestinationCompanyCode` (or fallback `DestinationType`); the flow defaults to `"direct_transfer"`. Currency defaults to `"IDR"` and `DisableGiftBanner` defaults to `false`. Review amount limits, any KYC requirement, route, and estimated completion time from `settings.Data` before proceeding.

### 7.2 `ListTransferFundingSources(options)` — choose a funding source

**Signature:** `ListTransferFundingSources(SourceAccountsOptions) (CustomerResponse, error)`.

For a saved beneficiary:

```go
funding, err := customer.ListTransferFundingSources(gma.SourceAccountsOptions{
    BeneficiaryIdentifier: chosenBeneficiaryID,
    ReceivingMethodID: chosenReceivingMethodID,
    Amount: 75_000,
    Intent: "BANK_TRANSFER",
    Type: "source",
})
if err != nil { return err }
if !funding.Success { return fmt.Errorf("funding sources unavailable") }
```

For a newly entered e-wallet number, keep its local `08...` identifier and identify the destination returned by the provider:

```go
eWalletFunding, err := customer.ListTransferFundingSources(gma.SourceAccountsOptions{
    BeneficiaryIdentifier: recipientNumberInLocal08Format,
    BeneficiaryType: "BENEFICIARY_PHONE_NO",
    ReceivingMethodID: selectedReceivingMethodID,
    Amount: 75_000,
})
if err != nil { return err }
if !eWalletFunding.Success { return fmt.Errorf("e-wallet funding unavailable") }
```

For a direct destination:

```go
directFunding, err := customer.ListTransferFundingSources(gma.SourceAccountsOptions{
    DestinationType: "DESTINATION_ACCOUNT_ID",
    AccountID: selectedDirectAccountID,
    CompanyCode: selectedDirectCompanyCode,
    Amount: 75_000,
})
if err != nil { return err }
if !directFunding.Success { return fmt.Errorf("direct funding unavailable") }
```

Amounts must be positive safe integers. Defaults are `Intent: "BANK_TRANSFER"`, `Type: "source"`, and `Currency: "IDR"`. Receiving-method transfers require `BeneficiaryIdentifier` and `ReceivingMethodID`; direct transfers require `AccountID` and `CompanyCode`. The returned groups can contain eligible accounts, methods, and virtual accounts. The library does **not** automatically select one or convert a returned account ID into the required payment option token.

### 7.3 `CalculateTransferFee(options)` — disclose the total charge

**Signature:** `CalculateTransferFee(TransferFeeOptions) (CustomerResponse, error)`.

```go
fee, err := customer.CalculateTransferFee(gma.TransferFeeOptions{
    SourceMethod: "GOPAY_WALLET",
    PaymentOptionToken: selectedPaymentOptionToken,
    Amount: 75_000,
    DestinationID: chosenReceivingMethodID,
    DestinationIDType: "RECEIVING_METHOD_ID",
    AccountID: selectedDestinationAccountID,
    CompanyCode: selectedDestinationCompanyCode,
})
if err != nil { return err }
if !fee.Success { return fmt.Errorf("transfer charges unavailable") }
var pricing struct {
    Amount json.RawMessage `json:"amount"`
    ServiceFee json.RawMessage `json:"service_fee"`
    TotalAmount json.RawMessage `json:"total_amount"`
}
if err := json.Unmarshal(fee.Data, &pricing); err != nil { return err }
```

For a direct destination, pass the same provider-supplied account ID as `DestinationID` and `AccountID`, use `DestinationIDType: "DESTINATION_ACCOUNT_ID"`, and retain the returned company code. `PaymentOptionToken`, `DestinationID`, and `AccountID` must be nonblank; the amount must be a positive safe integer. Defaults are `SourceMethod: "GOPAY_WALLET"`, `Currency: "IDR"`, `DestinationIDType: "RECEIVING_METHOD_ID"`, and `CompanyCode: "gopay"`. **Do not substitute a saved recipient ID or funding account ID for a payment option token.** Recalculate when funding source, amount, or destination changes, and disclose the charge before approval.

### 7.4 `SendTransfer(request)` — submit an approved transfer

**Signature:** `SendTransfer(CustomerTransferRequest) (CustomerResponse, error)`.

For an approved saved-recipient transfer, construct the destination from the provider-returned identifiers:

```go
transfer := gma.CustomerTransferRequest{
    Source: gma.TransferSource{
        PaymentMethod: "GOPAY_WALLET",
        PaymentOptionToken: selectedPaymentOptionToken,
    },
    Destination: gma.TransferDestination{
        ID: &chosenDestinationID,
        IDType: &chosenDestinationIDType,
    },
    Amount: gma.TransferAmount{Value: 75_000, Currency: "IDR"},
    Description: "Approved supplier transfer",
}
sent, err := customer.SendTransfer(transfer)
if err != nil { return err }
if !sent.Success { return fmt.Errorf("transfer was not accepted") }
var receipt struct {
    PaymentID string `json:"payment_id"`
    EnvelopeRequestID string `json:"envelope_request_id"`
    BeneficiaryID string `json:"beneficiary_id"`
}
if err := json.Unmarshal(sent.Data, &receipt); err != nil { return err }
// Store the returned references with the original user-approved instruction.
```

`TransferDestination` contains **pointer fields**. For a new phone-based e-wallet recipient, set `ID` to the selected receiving-method ID, `IDType` to `"RECEIVING_METHOD_ID"`, `ReceiverID` to the provider profile's recipient identifier without a leading `+`, and `ReceiverType` to `"PHONE_NUMBER"`. For a direct bank destination, use the provider-supplied `AccountID` and `CompanyCode`, and the verified bank account holder in both `AccountName` and `CustomerTransferMetadata.ReceiverName`.

```go
receiverType := "PHONE_NUMBER"
receivingMethodType := "RECEIVING_METHOD_ID"
request := gma.CustomerTransferRequest{
    Source: gma.TransferSource{
        PaymentMethod: "GOPAY_WALLET",
        PaymentOptionToken: selectedPaymentOptionToken,
    },
    Destination: gma.TransferDestination{
        ID: &selectedReceivingMethodID,
        IDType: &receivingMethodType,
        ReceiverID: &recipientProfileIDWithoutLeadingPlus,
        ReceiverType: &receiverType,
    },
    Amount: gma.TransferAmount{Value: 75_000, Currency: "IDR"},
}
_ = request // Submit only after reviewing the exact destination and amount.
```

`Source.PaymentMethod` and `Source.PaymentOptionToken` must be nonblank; `Amount.Value` must be a positive safe integer. `Currency` defaults to `"IDR"`. The Go implementation initializes a nil `AdditionalDetails` to an empty map. In Go, `Metadata` is a struct rather than an optional map; when its pointer fields are unset, it serializes as `{}` because those fields have `omitempty` tags. `Description` serializes as an empty string when unset. `Challenge` is an optional `json.RawMessage` omitted when nil. A submitted transfer may yield identifiers for reconciliation, but an accepted submission does **not** by itself prove arrival in the recipient account.

**Do not automatically resubmit an uncertain transfer.** This library exposes no dedicated transfer-status operation or general caller-defined idempotency key. Reconcile the original instruction with approved business records before considering another financial action.

### 7.5 `VerifyTransferPIN(request)` — respond to a required PIN challenge

**Signature:** `VerifyTransferPIN(CustomerPinTokenRequest) (CustomerResponse, error)`.

#### When an additional PIN is required

A rejected `SendTransfer` may return `*GMAAPIError`. Parse `apiErr.Body` into `APIErrorBody` and inspect `Data.Challenge`. Continue **only** when the challenge action is explicitly `"GOPAY_PIN_CHALLENGE"`. The provider supplies the `challenge_id`, `client_id`, and challenge metadata; the application securely collects the PIN.

```go
var apiErr *gma.GMAAPIError
if errors.As(err, &apiErr) {
    var providerError gma.APIErrorBody
    if e := json.Unmarshal(apiErr.Body, &providerError); e != nil { return e }
    var challenge struct {
        Metadata json.RawMessage `json:"metadata"`
        Action struct {
            Type string `json:"type"`
            Value struct {
                ChallengeID string `json:"challenge_id"`
                ClientID string `json:"client_id"`
            } `json:"value"`
        } `json:"action"`
    }
    if e := json.Unmarshal(providerError.Data.Challenge, &challenge); e != nil { return e }
    if challenge.Action.Type != "GOPAY_PIN_CHALLENGE" { return err }

    verifiedPIN, e := customer.VerifyTransferPIN(gma.CustomerPinTokenRequest{
        ChallengeID: challenge.Action.Value.ChallengeID,
        ClientID: challenge.Action.Value.ClientID,
        PIN: pinEnteredThroughSecureInput,
    })
    if e != nil { return e }
    if !verifiedPIN.Success { return fmt.Errorf("PIN verification was refused") }
    var proof struct { Token string `json:"token"` }
    if e := json.Unmarshal(verifiedPIN.Data, &proof); e != nil { return e }

    challengeProof, e := json.Marshal(map[string]any{
        "metadata": challenge.Metadata,
        "type": "GOPAY_PIN_CHALLENGE",
        "value": map[string]string{"pin_token": proof.Token},
    })
    if e != nil { return e }
    transfer.Challenge = challengeProof // 'transfer' is the ORIGINAL approved request.
    sentAfterPIN, e := customer.SendTransfer(transfer)
    if e != nil { return e }
    if !sentAfterPIN.Success { return fmt.Errorf("challenged transfer not accepted") }
}
```

The snippet illustrates the required **decision and data flow**, not a complete user interface. The `err` is the original `SendTransfer` error, `transfer` is the unchanged user-approved request, and `pinEnteredThroughSecureInput` comes from an application-owned secure entry flow. Do not log the PIN or reuse its proof. If the challenge is absent, malformed, or not the explicitly supported type, stop and surface the original error. Do not change the recipient, amount, funding source, or description between the two submissions.

### 7.6 Recommended transfer sequence

| Stage | Library operation | Business decision |
| --- | --- | --- |
| Identify a destination | `ListSavedRecipients`, `ListRecentRecipients`, `ListEWalletProviders`, or `ListTransferBanks` | Let the payer choose deliberately. |
| Confirm recipient | `FindTransferRecipient`, `VerifyBankRecipient`, or `FindGoPayRecipient` | Display the verified receiving identity. |
| Review route and limits | `GetTransferOptions` | Assess amount limits, eligibility, timing, and KYC conditions. |
| Select funding | `ListTransferFundingSources` | Present available options and obtain a valid payment option token. |
| Disclose charges | `CalculateTransferFee` | Show the fee and full payable amount. |
| Submit with approval | `SendTransfer` | Record the approved instruction and returned references. |
| Answer an explicit PIN challenge | `VerifyTransferPIN`, followed by `SendTransfer` with proof | Require secure input and preserve the original approved request. |

The Go library provides operations, not a customer approval screen, payment ledger, PIN-entry UI, or fraud policy. The integrating application owns those decisions and the reconciliation process.

### 7.7 `UseCredentials(tokens)` — restore Customer Web credentials

**Signature:** `UseCredentials(GoPayCustomerTokenUpdate)`; no returned value.

```go
identity := saved.CustomerIdentityToken
customer.UseCredentials(gma.GoPayCustomerTokenUpdate{
    AccessToken: saved.CustomerAccessToken,
    RefreshToken: saved.CustomerRefreshToken,
    IdentityToken: &identity,
})
```

Omitting `IdentityToken` (`nil`) **retains the existing identity token**. Supplying a pointer to `""` clears it. The method updates the in-memory Customer Web token set and emits change events; it does not persist values.

### 7.8 Virtual-account top-up: create an order and read its instructions

The VA top-up methods use the GoPay Customer credentials and Customer Web
headers already held by `client.GopayCustomer()`. The channel listing and
transfer/order routes use `CustomerIdentityBaseURL` (`customer.gopayapi.com`);
recipient lookup uses the existing Customer Web host. Response `Data` remains
the complete provider JSON value.

| Method | Signature | Input and result |
| --- | --- | --- |
| `ListTopupChannels` | `() (CustomerResponse, error)` | Lists top-up channel choices and destination context. |
| `FindTopupRecipient` | `(phoneNumber string) (CustomerResponse, error)` | Resolves an Indonesian phone number and returns the full profile response. |
| `GetTopupSettings` | `(TopupSettingsOptions) (CustomerResponse, error)` | Requires `DestinationID`, `DestinationType`, `BankCode`, and digits-only `PhoneNumber`. |
| `GetTopupFee` | `(TopupFeeOptions) (CustomerResponse, error)` | Requires destination values, `CompanyCode`, `BankCode`, and a positive safe-integer amount. |
| `CreateTopup` | `(TopupOptions) (CustomerResponse, error)` | Requires `PhoneNumber`, positive safe-integer `Amount`, and channel-token `BankCode`; accepts optional `IdempotencyKey`. |
| `GetTopupOrderHistory` | `(...int) (CustomerResponse, error)` | Optional limit from 1 to 100; defaults to 20. |
| `GetTopupOrderStatus` | `(paymentID string) (CustomerResponse, error)` | Reads order details for one payment ID. |

```go
func appendProviderRows(value any, path string, rows *[][2]string) {
    switch item := value.(type) {
    case map[string]any:
        keys := make([]string, 0, len(item))
        for key := range item { keys = append(keys, key) }
        sort.Strings(keys)
        if len(keys) == 0 { *rows = append(*rows, [2]string{path, "{}"}); return }
        for _, key := range keys { appendProviderRows(item[key], path+"."+key, rows) }
    case []any:
        if len(item) == 0 { *rows = append(*rows, [2]string{path, "[]"}); return }
        for index, entry := range item {
            appendProviderRows(entry, fmt.Sprintf("%s[%d]", path, index), rows)
        }
    case nil:
        *rows = append(*rows, [2]string{path, "null"})
    default:
        *rows = append(*rows, [2]string{path, fmt.Sprint(item)})
    }
}

func renderCustomerResponse(response gma.CustomerResponse) error {
    encoded, err := json.Marshal(response)
    if err != nil { return err }
    decoder := json.NewDecoder(bytes.NewReader(encoded))
    decoder.UseNumber()
    var value any
    if err := decoder.Decode(&value); err != nil { return err }
    rows := make([][2]string, 0)
    appendProviderRows(value, "response", &rows)
    for _, row := range rows { fmt.Printf("%s: %s\n", row[0], row[1]) }
    return nil
}

channels, err := customer.ListTopupChannels()
if err != nil { return err }
if err := renderCustomerResponse(channels); err != nil { return err }
if !channels.Success { return fmt.Errorf("VA channels unavailable") }
// The example picker selects a VA tile's selected_id from this full response.
selectedChannelToken := selectedChannelTokenChosenByUser

recipient, err := customer.FindTopupRecipient(phoneNumberSelectedByUser)
if err != nil { return err }
if err := renderCustomerResponse(recipient); err != nil { return err }
if !recipient.Success { return fmt.Errorf("GoPay recipient unavailable") }
var recipientData struct {
    Name *string `json:"name"`
    KYCName *string `json:"kyc_name"`
    PhoneNumber *string `json:"phone_number"`
}
if err := json.Unmarshal(recipient.Data, &recipientData); err != nil { return err }
if recipientData.Name == nil || recipientData.KYCName == nil || recipientData.PhoneNumber == nil {
    return fmt.Errorf("recipient response omitted documented fields")
}
recipientName := *recipientData.Name
if strings.TrimSpace(recipientName) == "" { recipientName = *recipientData.KYCName }
recipientPhone := *recipientData.PhoneNumber
if strings.TrimSpace(recipientName) == "" || strings.TrimSpace(recipientPhone) == "" {
    return fmt.Errorf("recipient details are incomplete")
}
// Confirm recipientName and recipientPhone before creating the top-up.

created, err := customer.CreateTopup(gma.TopupOptions{
    PhoneNumber: phoneNumberSelectedByUser,
    Amount: 50_000,
    BankCode: selectedChannelToken,
})
if err != nil { return err }
if err := renderCustomerResponse(created); err != nil { return err }
if !created.Success { return fmt.Errorf("VA order was not accepted") }
var createdData struct { PaymentID string `json:"payment_id"` }
if err := json.Unmarshal(created.Data, &createdData); err != nil { return err }
if strings.TrimSpace(createdData.PaymentID) == "" {
    return fmt.Errorf("create response omitted payment_id")
}

var order gma.CustomerResponse
for attempt := 0; attempt < 3; attempt++ {
    order, err = customer.GetTopupOrderStatus(createdData.PaymentID)
    if err == nil { break }
    var apiError *gma.GMAAPIError
    if !errors.As(err, &apiError) || apiError.Status != http.StatusNotFound || attempt == 2 {
        return err
    }
    time.Sleep(2 * time.Second)
}
if err := renderCustomerResponse(order); err != nil { return err }
if !order.Success { return fmt.Errorf("VA order details are unavailable") }
var orderData struct {
    PaymentID json.RawMessage `json:"payment_id"`
    Status *string `json:"status"`
}
if err := json.Unmarshal(order.Data, &orderData); err != nil { return err }
if orderData.Status == nil { return fmt.Errorf("provider response omitted status") }
if len(orderData.PaymentID) > 0 {
    var returnedPaymentID string
    if err := json.Unmarshal(orderData.PaymentID, &returnedPaymentID); err != nil { return err }
    if returnedPaymentID != createdData.PaymentID { return fmt.Errorf("order payment_id mismatch") }
}

history, err := customer.GetTopupOrderHistory()
if err != nil { return err }
if err := renderCustomerResponse(history); err != nil { return err }
if !history.Success { return fmt.Errorf("top-up order history is unavailable") }
```

`CreateTopup` resolves the recipient, reads channel context, checks settings and
amount limits, reads the fee, then posts the VA order. `ListTopupChannels` is
available when an application needs to show channel choices before creation;
the create method loads that context again. Pass a stable caller-owned
`IdempotencyKey` when retrying an uncertain create. When omitted, the SDK makes
one for that create call; it does not retry after a timeout. Order details can
take time to appear after creation. The example retries only a `404`, at most
twice after the first read, with a two-second gap. The SDK does not repeat
order-status reads to wait for an order; each call uses the normal customer
session refresh behavior.

The lower-level methods `FindTopupRecipient`, `GetTopupSettings`, and
`GetTopupFee` expose their complete responses for applications that need to
present each preparation step. The full wire contract is in
[the VA top-up API reference](../api/va-topup.md).

---

## 8. GoBiz Web: access and business activity

Use `business := client.GobizWeb()`. GoBiz credentials are separate from Merchant App and Customer Web credentials.

### 8.1 `StartSignIn(email)` — start email-based sign-in

**Signature:** `StartSignIn(string) (GoIDResponse, error)`.

```go
started, err := business.StartSignIn(businessOwnerEmail)
if err != nil { return err }
if !started.Success { return fmt.Errorf("GoBiz sign-in initiation was not accepted") }
```

The email must be nonblank. The operation initiates a password sign-in flow but does not authenticate, save credentials, or require data from its result for `SignIn`. The provider may return the same success response for registered and unknown well-formed email addresses; initiation alone does not establish account ownership.

### 8.2 `SignIn(email, password)` — authenticate to GoBiz Web

**Signature:** `SignIn(string, string) (TokenResponse, error)`.

```go
signedIn, err := business.SignIn(businessOwnerEmail, passwordEnteredSecurely)
if err != nil { return err }
saveGoBizTokens(signedIn.AccessToken, signedIn.RefreshToken)
```

Both email and password must be nonblank. On success, returned credentials replace `client.Tokens.GoBizWeb` and the corresponding token events are emitted. Do not persist the password in logs or operational telemetry.

### 8.3 `RefreshSession()` — renew GoBiz credentials

**Signature:** `RefreshSession() (TokenResponse, error)`.

```go
renewed, err := business.RefreshSession()
if err != nil { return err }
saveGoBizTokens(renewed.AccessToken, renewed.RefreshToken)
```

A GoBiz refresh token must be present in `client.Tokens.GoBizWeb`. Save **both** values because renewal can rotate the refresh token. This does not refresh either of the other product sessions.

### 8.4 `SearchBusinessActivity(request)` — retrieve journal entries

**Signature:** `SearchBusinessActivity(JournalSearchRequest) (JournalSearchResponse, error)`.

```go
query := gma.JournalSearchRequest{From: 0, Size: 25}
query.Sort.Time.Order = "desc"
query.Query = []struct {
    Op string `json:"op"`
    Clauses []gma.JournalClause `json:"clauses"`
}{
    {Op: "and", Clauses: []gma.JournalClause{}},
}
activity, err := business.SearchBusinessActivity(query)
if err != nil { return err }
if !activity.Success { return fmt.Errorf("journal search unavailable") }

var entries []struct {
    ID string `json:"id"`
    Type string `json:"type"`
    Status string `json:"status"`
    Amount float64 `json:"amount"`
}
if err := json.Unmarshal(activity.Hits, &entries); err != nil { return err }
for _, entry := range entries {
    fmt.Println(entry.ID, entry.Type, entry.Status, entry.Amount/100)
}
```

The `Sort` and `Query` fields are nested anonymous structs: the example assigns the exact compatible anonymous slice type rather than inventing a Go `JournalQuery` type. An empty `Clauses` list requests recent activity without additional field filters. To narrow the journal, construct `JournalClause{Field: ..., Op: ..., Value: json.RawMessage(...)}` using the provider's supported field and operator. `Hits` and `Aggregations` are **`json.RawMessage`**, not typed slices. The journal includes `Total` and `TotalRelation`; one page does not necessarily contain every matching record. The reference guide describes top-level journal `amount` as **hundredths of a rupiah**; divide by 100 for display. Interpret `payin` and `payout` as distinct activity categories and do not confuse a journal entry with the confirmed completion of another financial instruction.

### 8.5 `UseCredentials(tokens)` — restore GoBiz credentials

**Signature:** `UseCredentials(TokenPair)`; no returned value.

```go
business.UseCredentials(gma.TokenPair{
    AccessToken: saved.GoBizAccessToken,
    RefreshToken: saved.GoBizRefreshToken,
})
```

This changes GoBiz tokens in memory, emits token events when values differ, and does not write to persistent storage.

---
## 9. Credential events and reliable persistence

### Event catalogue

The client exposes `client.Ev *EventEmitter`. Register a listener with `On(name, handler)` or a one-time listener with `Once(name, handler)`. Both return a **cancellation function**; call it to stop receiving that event. `Emit(TokenEvent)` is also exported, but callers should normally **observe** library updates rather than fabricate them.

Unlike TypeScript's positional listener arguments, a Go listener receives **one `TokenEvent` struct** containing `Name`, `Service`, token fields, and—in the client-wide event—a `Tokens` snapshot.

| Event constant | Event name | Trigger / relevant fields |
| --- | --- | --- |
| `EventGMAAccessTokenUpdate` | `gma:access_token:update` | Merchant access token changes; `AccessToken`. |
| `EventGMARefreshTokenUpdate` | `gma:refresh_token:update` | Merchant refresh token changes; `RefreshToken`. |
| `EventGMATokenUpdate` | `gma:token:update` | Either merchant token changes; access and refresh fields. |
| `EventGoPayCustomerAccessTokenUpdate` | `gopay_customer:access_token:update` | Customer Web access token changes. |
| `EventGoPayCustomerRefreshTokenUpdate` | `gopay_customer:refresh_token:update` | Customer Web refresh token changes. |
| `EventGoPayCustomerIdentityTokenUpdate` | `gopay_customer:identity_token:update` | Linked identity token changes. |
| `EventGoPayCustomerTokenUpdate` | `gopay_customer:token:update` | Any Customer Web token changes; all three fields. |
| `EventGoBizAccessTokenUpdate` | `gobiz:access_token:update` | GoBiz access token changes. |
| `EventGoBizRefreshTokenUpdate` | `gobiz:refresh_token:update` | GoBiz refresh token changes. |
| `EventGoBizTokenUpdate` | `gobiz:token:update` | Either GoBiz token changes. |
| `EventClientTokenUpdate` | `client:token:update` | Any service credential changes; `Service` and `Tokens`. |

`Service` on the client-wide event is `"gma"`, `"gopay_customer"`, or `"gobiz"`. `TokenSnapshot` contains `AccessToken`, `RefreshToken`, and an optional `*string` `IdentityToken`. The active `client.Tokens` values are replaced **before** the events are delivered. Unchanged credentials do not trigger events.

**Device-token updates do not trigger these events.** Persist `DeviceToken` from successful merchant sign-in or renewal and `DeviceToken` from `RefreshWalletSession` separately if you need to reuse those credentials after a restart.

### Persist credential changes

Listeners are invoked **synchronously**, in registration order. Unlike an asynchronous TypeScript event callback, a Go `TokenEventHandler` has no return value or error channel. Either complete a durable write inside the handler (accepting that it blocks the operation), or enqueue a copied snapshot into your application's controlled persistence worker and ensure it is committed before closing the session. Never lose rotated refresh tokens because the application ended before a queued write completed.

```go
unsubscribe := client.Ev.On(gma.EventClientTokenUpdate, func(event gma.TokenEvent) {
    // saveCredentials is your application's durable persistence routine.
    // It should report failures through an application-owned error channel or alert.
    saveCredentials(event.Service, event.Tokens)
})
defer unsubscribe()

// Calls that renew sessions automatically also emit the same events.
```

`saveCredentials` is illustrative and not provided by the library. If using a background worker, make a value copy of the event's token values and coordinate shutdown with that worker. Explicit sign-in and renewal examples also save returned credentials directly, which provides a clear persistence boundary before session handoff.

### Observe a single change

```go
remove := client.Ev.Once(gma.EventClientTokenUpdate, func(event gma.TokenEvent) {
    fmt.Println("Credential family changed:", event.Service) // Never print the tokens.
})
defer remove()
```

`Once` unregisters before invoking the handler; `On` persists until its returned removal function is called. `Emit` returns `true` if one or more handlers were registered for the event at emission time. The emitter guards its handler registry but does **not** make every field of `GopayClient` safe for unrestricted concurrent mutation. Prefer your application's regular session-ownership and synchronization policy.

---

## 10. Data models and interpreting results

Go deliberately differs from the TypeScript library's many strongly typed business-data interfaces. Merchant App results use `GMASuccessResponse` or `GMARawResponse` with `Data json.RawMessage`; Customer Web results use `CustomerResponse` with `Data json.RawMessage`; GoBiz journal results expose `Hits` and `Aggregations` as `json.RawMessage`. Use `encoding/json` to decode the business fields you actually require. There are **no exported Go struct types** named `ProfileResponse`, `QRISChargeResponse`, `TransferFeeData`, or `CustomerMoney` in this supplied file.

### Merchant profile and outlets

| Result | Data location | Business meaning |
| --- | --- | --- |
| `GMASuccessResponse` from `GetBusinessProfile` | `Data.user` | Signed-in user, permissions, and contact details, if returned. |
| `GMASuccessResponse` from `GetBusinessProfile` | `Data.merchant` | Business identity, account status, outlet, QR merchant registration, and permissions. |
| `GMASuccessResponse` from `GetBusinessProfile` | `Data.onboarding_status` | Current onboarding stage. |
| `GMASuccessResponse` from `ListBusinessLocations` | `Data.outlets[]` | Available outlet IDs, names, addresses, status, and product availability. |
| `GMASuccessResponse` from `ListBusinessLocations` | `Data.meta` | Pagination/count and suspension information. |

Use the returned outlet ID to select and submit merchant work. A location's presence in the list is not a guarantee that it can use every financial feature.

### QRIS and transaction lifecycle

| Operation result | Relevant data fields | Business use |
| --- | --- | --- |
| `CreateQRISPayment` | `transaction_id`, `order_id`, `qr_string`, `payment_link`, `expiry_time`, `transaction_status` | Offer payment and preserve identifiers. |
| `CheckPaymentStatus` | `transaction_status`, transaction and order IDs, amount, optional settlement timing | Reconcile the payment state. |
| `GetPaymentDetails` | `header`, `body.contents`, optional footer and action details | Show a detailed transaction view. |
| `RefundPayment` | `order_id`, `gross_amount`, `refund_amount`, `transaction_status` | Record full or partial adjustment. |
| `CancelPayment` | `transaction_id`, `order_id`, `transaction_status` | Record cancellation if accepted. |

The unified transaction view can contain provider-defined row types such as headings, captions, badges, copyable values, and footer actions. An action such as `OPEN_REFUND_PAGE` or `OPEN_DYNAMIC_QRIS_PAGE` is **presentation information**, not an automatic call to another operation.

### Payout data

| Operation result | Relevant data fields | Business use |
| --- | --- | --- |
| `ReviewPayout` | `effective_balance`, `min_settlement_amount`, `max_settlement_amount`, `is_amount_editable` | Decide an eligible settlement amount. |
| `ReviewPayout` | `payout_account`, `odp_overflow_balance`, `odp_remaining_limit`, `wallet_type` | Verify receiving bank and current capacity. |
| `RequestPayout` | `payout_id`, `detail_path` | Retain submission reference. |
| `GetPayoutDetails` | `header`, `body.contents[].rows` | Review completion and presentation details. |
| Bank account operations | `GMARawResponse.Data`, `Success`, `Errors` | Interpret account validation and registration steps. |

A reported receiving account may contain `account_no`, `bank_code`, `bank_name`, `owner_name`, `bank_icon`, and `daily_schedule_time`. Keep account numbers out of unrestricted diagnostic data.

### GoPay Customer Web: earnings, recipients, and transfers

| Operation result | Relevant data fields | Business use |
| --- | --- | --- |
| `GetBusinessEarnings` | `Data.earnings` | Display earnings with the returned currency and monetary representation. |
| `GetWalletBalance` | `Data` | Adapt to the current account-balance structure. |
| `ListSavedRecipients`, `ListRecentRecipients` | Recipient list: `id`, beneficiary name, account and company details | Offer recipient choices. |
| `ListEWalletProviders` | `Data.accounts[]` | Show receiving services and their availability. |
| `FindTransferRecipient` | `preferred_destination`, `destinations`, `is_verified` | Confirm a recipient's selected route. |
| `ListTransferBanks` | Bank groups and `bank_code` | Present banks with restrictions. |
| `VerifyBankRecipient` | `account_name`, `display_account_name`, `bank_code` | Verify account holder and institution. |
| `FindGoPayRecipient` | `name`, `kyc_name`, blocking and connection data | Identify a GoPay recipient. |
| `GetTransferOptions` | Limits, preferred route, KYC requirement, ETA | Evaluate a transfer before submission. |
| `ListTransferFundingSources` | `methods`, `accounts`, `virtual_accounts` | Present eligible funding options. |
| `CalculateTransferFee` | `amount`, `service_fee`, `total_amount` | Disclose charges and total. |
| `SendTransfer` | `payment_id`, `envelope_request_id`, `beneficiary_id`, when present | Record transfer references. |
| `VerifyTransferPIN` | `Data.token` | Supply a challenge-specific PIN proof. |

Monetary records may expose `value`, `overall`, `amount`, `currency`, or a formatted `display_value`. The package does not define a single universal money struct. Distinguish absent information from a confirmed zero, and do not assume every response includes every field illustrated in the TypeScript README.

### GoBiz journal data

`JournalSearchResponse` has typed `Success`, `Total`, and `TotalRelation` fields, with `Hits` and `Aggregations` left as raw JSON. An entry may identify the business, a reference, time, amount, category, and status. `payin`/`incoming` records describe incoming payments; `payout`/`internal` records describe outgoing or internal activity. For reporting, **top-level journal amounts are expressed in hundredths of a rupiah** in the reference format and should be converted for display. Verify the units of any nested monetary field before applying the same conversion.

An application's journal model can decode known details from `Hits` without treating fields as universally mandatory:

```go
var entries []struct {
    ID        string          `json:"id"`
    Type      string          `json:"type"`
    Status    string          `json:"status"`
    Time      string          `json:"time"`
    Amount    json.RawMessage `json:"amount"`
    Metadata  json.RawMessage `json:"metadata"`
}
if err := json.Unmarshal(activity.Hits, &entries); err != nil { return err }
```

Provider categories, statuses, nested payment metadata, and bank information may evolve independently; preserve the original reference and avoid using localized presentation labels as primary accounting keys.

### Return conventions

| Response family | Go representation | Notes |
| --- | --- | --- |
| Merchant profile, QRIS, payments, payout | `GMASuccessResponse` | `Success bool`, `Data json.RawMessage`, `Errors`, `Action`, optional `HTTPStatus`. |
| Account validation and bank setup | `GMARawResponse` | Flexible `Data`, `Metadata`, `AdditionalDetails`, and optional description. |
| Customer Web account and transfers | `CustomerResponse` | `Success bool`, `Data json.RawMessage`, `Errors []CustomerError`. |
| Merchant sign-in stages | `GMAEligibilityResponse`, `Auth*Response` | Typed data for verification, account selection, and credentials. |
| GoBiz sign-in initiation | `GoIDResponse` | `Success`, `Errors`, raw `Data`. |
| GoBiz session | `TokenResponse` | Direct `AccessToken`, `RefreshToken`, optional `DeviceToken` and `DBLEnabled`. |
| GoBiz activity | `JournalSearchResponse` | `Success`, totals, raw `Hits` and `Aggregations`. |

Every network operation returns an additional Go `error`. For a result with `Success`, inspect both: `err == nil` only means the response was decoded without a transport/provider-status error; `Success == false` may still indicate a business-level refusal.

---

## 11. Error handling, validation, and operational safeguards

### Automatic expired-session recovery

Authenticated business operations recognize **only** a provider refusal with status `401` and the exact message `Invalid/Expired token`. The client renews the relevant stored session and repeats the same operation **once** using updated credentials. Merchant App uses `RefreshMerchantSession`; GoBiz uses `RefreshSession`; Customer Web uses `RefreshWalletSession` with the configured `GoPayCustomerRefresh` values and the latest **Customer Web** refresh token. The first Customer Web exchange is never automatic and must use the merchant refresh token explicitly.

When identity linking is retried, only the merchant token inside `Metadata["token"]` is updated. Other request data remains the same. Concurrent expired requests belonging to the same service coordinate one renewal attempt. The timeout applies **to each individual network operation**, including renewal and retry; a complete workflow may therefore last longer than one timeout interval.

When Customer Web refresh configuration is absent, the refresh token is absent, or a different refusal occurs, the library returns the original failure rather than inventing an alternative recovery path. Other `401` messages, permission denials, validation failures, timeouts, and service errors are not automatically replayed. The persistent owner-linked account access case described in section 6 can share the same `401` message and therefore can cause a single renewal/retry before the issue becomes visible to the caller.

### Distinguish invalid input from a provider refusal

Go input validation and local preparation return ordinary `error` values. A refused provider response is represented by the exported **`*GMAAPIError`**, which provides `Status`, `Code json.RawMessage`, `Body json.RawMessage`, `Message`, `Service`, `RequestID`, `ServiceRequestID`, and optional timing/rate-limit information.

```go
result, err := merchant.CheckPaymentStatus(transactionID)
if err != nil {
    var apiErr *gma.GMAAPIError
    if errors.As(err, &apiErr) {
        fmt.Printf("Business operation unavailable (status %d, service %s)\n",
            apiErr.Status, apiErr.Service)
        // Show an approved, non-sensitive explanation to the user.
        return err
    }
    return fmt.Errorf("could not check payment status: %w", err)
}
if !result.Success { return fmt.Errorf("payment status could not be confirmed") }
```

Unlike the TypeScript interface, `GMAAPIError` in Go is a **concrete struct implementing `error`** and can be detected with `errors.As`. Use `json.Unmarshal(apiErr.Body, &parsed)` to inspect an additional 2FA or PIN challenge. Do not include raw credential-bearing payloads or PINs in logs. The `RetryAfter` and rate-limit fields are optional `*float64` values and are not a promise that an automatic retry is safe.

### Local validation rules

| Operation | Library-side rule |
| --- | --- |
| `CreateQRISPayment` | `GrossAmount` is a JSON integer or JSON-quoted integer in IDR `1..10,000,000`; `Label` at most 40 UTF-16 code units. |
| `RequestPayout` | Positive safe integer `Amount`; a concrete outlet, not `"*"`. |
| `RefundPayment` | Nonblank transaction and refund IDs; positive safe integer `Amount`; concrete merchant ID; `Reason` at most 240 UTF-16 code units. |
| `CheckPaymentStatus`, `GetPaymentDetails`, `CancelPayment` | Nonblank transaction ID; at most one optional outlet parameter. |
| `GetBusinessProfile`, `ReviewPayout` | At most one optional parameter; value defaults to stored selection. |
| `GetPayoutDetails` | Nonblank payout ID; at most one optional outlet parameter. |
| `ValidateGoPaySavingsAccount` | Nonblank `AccountNo`. |
| `AddPayoutBankAccount` | Nonblank `BankCode`, `AccountNo`, `AccountName`. |
| `ConfirmPayoutBankAccount` | Nonblank `VerificationToken`. |
| `ConnectWalletIdentity` | `Metadata["token"]` exists and is a JSON string; at most one optional options value. |
| `ListSavedRecipients`, `ListRecentRecipients` | At most one options value; page/page size default to `1`/`10` if nonpositive. |
| `GetBusinessEarnings`, `ListTransferBanks` | At most one options value. |
| `FindTransferRecipient` | Nonblank beneficiary identifier; at most one options value. |
| `GetTransferOptions` | Positive safe integer amount and destination identifiers appropriate to saved/direct route. |
| `ListTransferFundingSources` | Positive safe integer amount; beneficiary + receiving method or direct account + company fields. |
| `CalculateTransferFee` | Nonblank payment option token, destination ID, account ID; positive safe integer amount. |
| `SendTransfer` | Nonblank source payment method/token, positive safe integer amount. |
| `VerifyTransferPIN` | Nonblank challenge ID, client ID, and PIN. |
| `VerifyBankRecipient` | Nonblank bank code and account number. |
| `FindGoPayRecipient` | Nonblank phone; 8–15 digits after filtering punctuation. |
| `CreateTopup` | Positive whole-IDR safe integer and nonblank virtual-account channel token; service amount limits also apply. |
| `GetTopupOrderHistory` | At most one limit; the default is 20 and the supported range is 1–100. |
| `GetTopupOrderStatus` | Nonblank payment ID. |
| `StartSignIn`, `SignIn` | Nonblank email; `SignIn` additionally requires a nonblank password. |
| `RefreshMerchantSession`, GoBiz `RefreshSession` | Existing service-specific refresh token is required. |
| `RefreshWalletSession` | The request struct declares the fields; the implementation does not locally validate every nonempty value. |

These are **local implementation rules**, not exhaustive provider eligibility requirements. A syntactically valid request can still be refused due to limits, access level, account restrictions, suspension, KYC, or available balance. Go's safe-integer limit here is **`9,007,199,254,740,991`** for relevant monetary operations, preserving parity with the JavaScript numeric range used by the related implementation.

### Financial operation safeguards

1. **Get explicit user approval.** Verify receiving account, amount, applicable fees, and business purpose before a transfer, payout, refund, or cancellation.
2. **Reconcile uncertain outcomes.** The library does not expose a general caller-controlled idempotency key. Preserve original transaction, payout, refund, and transfer references before attempting financial recovery.
3. **Protect credentials and account details.** Separate the three token families; never log OTPs, PINs, passwords, access/refresh tokens, identity tokens, or account data beyond approved operational need.
4. **Persist token rotation.** In-memory token updates are not durable. Save both access and refresh credentials and any returned device token before releasing session ownership.
5. **Do not turn display data into accounting policy.** Formatted payout rows, action links, and QR details do not substitute for a transaction ledger or settled status.
6. **Respect product availability and account permissions.** Bank restrictions, KYC conditions, payout limits, transfer routes, and owner-linked capabilities are provider-defined and can vary by account.

---
## 12. Public method index

The library exposes **52 service operations**: 23 for Merchant App, 24 for Customer Web, and 5 for GoBiz Web. The index below follows the service implementations, while sections 2–8 contain the actual use cases, arguments, results, and validation. The service accessors themselves are described in section 1.

### `client.GMA()` — 23 operations

| Operation | Guide |
| --- | --- |
| `CheckMerchantLogin` | [3.1](#31-checkmerchantloginrequest--determine-sign-in-eligibility) |
| `GetMerchantLoginOptions` | [3.2](#32-getmerchantloginoptionsrequest-transactionid--offer-verification-methods) |
| `SendLoginCode` | [3.3](#33-sendlogincoderequest-transactionid--begin-selected-verification) |
| `VerifyLoginCode` | [3.4](#34-verifylogincoderequest-transactionid--verify-the-entered-code) |
| `ListMerchantAccounts` | [3.5](#35-listmerchantaccountsrequest-verificationtoken-transactionid--select-an-account) |
| `CompleteMerchantSignIn` | [3.6](#36-completemerchantsigninrequest-options--establish-the-merchant-session) |
| `CompleteOTPLogin` | [3.7](#37-completeotploginrequest--finish-an-existing-otp-based-attempt) |
| `RefreshMerchantSession` | [3.8](#38-refreshmerchantsession--renew-merchant-credentials) |
| `GetBusinessProfile` | [4.2](#42-getbusinessprofileoutletids-string--inspect-business-identity) |
| `ListBusinessLocations` | [4.1](#41-listbusinesslocations--discover-available-outlets) |
| `CreateQRISPayment` | [4.4](#44-createqrispaymentoptions--create-a-payable-qris-transaction) |
| `ReviewPayout` | [5.1](#51-reviewpayoutoptions--review-available-settlement-funds) |
| `RequestPayout` | [5.2](#52-requestpayoutoptions--submit-a-manual-qris-payout) |
| `GetPayoutDetails` | [5.3](#53-getpayoutdetailspayoutid-options--inspect-payout-progress) |
| `CheckPaymentStatus` | [4.5](#45-checkpaymentstatustransactionid-options--check-the-payment-outcome) |
| `GetPaymentDetails` | [4.6](#46-getpaymentdetailstransactionid-options--inspect-the-transaction-view) |
| `RefundPayment` | [4.7](#47-refundpaymenttransactionid-options--return-funds-to-the-payer) |
| `CancelPayment` | [4.8](#48-cancelpaymenttransactionid-options--cancel-a-transaction) |
| `SelectBusinessLocation` | [4.3](#43-selectbusinesslocationoutletid--change-the-working-outlet) |
| `UseCredentials` | [2 — Merchant credentials](#gopay-merchant-app-usecredentialstokens--restore-merchant-credentials) |
| `ValidateGoPaySavingsAccount` | [5.4](#54-validategopaysavingsaccountrequest--check-a-savings-account) |
| `AddPayoutBankAccount` | [5.5](#55-addpayoutbankaccountrequest--register-a-receiving-bank) |
| `ConfirmPayoutBankAccount` | [5.6](#56-confirmpayoutbankaccountrequest--complete-receiving-bank-setup) |

### `client.GopayCustomer()` — 24 operations

| Operation | Guide |
| --- | --- |
| `RefreshWalletSession` | [6.1](#61-refreshwalletsessionrequest--establish-or-renew-customer-web-credentials) |
| `ConnectWalletIdentity` | [6.2](#62-connectwalletidentityrequest-options--link-the-customer-web-identity) |
| `ListSavedRecipients` | [6.5](#65-listsavedrecipientsoptions--show-saved-transfer-recipients) |
| `ListRecentRecipients` | [6.6](#66-listrecentrecipientsoptions--show-recent-destinations) |
| `ListEWalletProviders` | [6.7](#67-listewalletproviders--present-supported-receiving-services) |
| `GetBusinessEarnings` | [6.3](#63-getbusinessearningsoptions--review-earnings-over-time) |
| `GetWalletBalance` | [6.4](#64-getwalletbalance--retrieve-balance-information) |
| `FindTransferRecipient` | [6.8](#68-findtransferrecipientbeneficiaryidentifier-options--resolve-a-selected-destination) |
| `GetTransferOptions` | [7.1](#71-gettransferoptionsoptions--review-limits-and-route) |
| `ListTransferFundingSources` | [7.2](#72-listtransferfundingsourcesoptions--choose-a-funding-source) |
| `CalculateTransferFee` | [7.3](#73-calculatetransferfeeoptions--disclose-the-total-charge) |
| `SendTransfer` | [7.4](#74-sendtransferrequest--submit-an-approved-transfer) |
| `VerifyTransferPIN` | [7.5](#75-verifytransferpinrequest--respond-to-a-required-pin-challenge) |
| `ListTransferBanks` | [6.9](#69-listtransferbanksoptions--show-available-banks) |
| `VerifyBankRecipient` | [6.10](#610-verifybankrecipientrequest--confirm-the-receiving-account) |
| `FindGoPayRecipient` | [6.11](#611-findgopayrecipientrequest--find-a-gopay-account-by-phone) |
| `UseCredentials` | [7.7](#77-usecredentialstokens--restore-customer-web-credentials) |
| `ListTopupChannels` | [7.8](#78-virtual-account-top-up-create-an-order-and-read-its-instructions) |
| `FindTopupRecipient` | [7.8](#78-virtual-account-top-up-create-an-order-and-read-its-instructions) |
| `GetTopupSettings` | [7.8](#78-virtual-account-top-up-create-an-order-and-read-its-instructions) |
| `GetTopupFee` | [7.8](#78-virtual-account-top-up-create-an-order-and-read-its-instructions) |
| `CreateTopup` | [7.8](#78-virtual-account-top-up-create-an-order-and-read-its-instructions) |
| `GetTopupOrderHistory` | [7.8](#78-virtual-account-top-up-create-an-order-and-read-its-instructions) |
| `GetTopupOrderStatus` | [7.8](#78-virtual-account-top-up-create-an-order-and-read-its-instructions) |

### `client.GobizWeb()` — 5 operations

| Operation | Guide |
| --- | --- |
| `StartSignIn` | [8.1](#81-startsigninemail--start-email-based-sign-in) |
| `SignIn` | [8.2](#82-signinemail-password--authenticate-to-gobiz-web) |
| `RefreshSession` | [8.3](#83-refreshsession--renew-gobiz-credentials) |
| `SearchBusinessActivity` | [8.4](#84-searchbusinessactivityrequest--retrieve-journal-entries) |
| `UseCredentials` | [8.5](#85-usecredentialstokens--restore-gobiz-credentials) |

### Other public entry points

| Name | Role |
| --- | --- |
| `NewGopayClient(GopayClientOptions)` | Construct a client, applying defaults and restored credentials (section 1–2). |
| `(*GopayClient).GMA()` / `GopayCustomer()` / `GobizWeb()` | Access the three service groups without performing an operation (section 1). |
| `(*EventEmitter).On()` / `Once()` | Subscribe to token events; each returns an unsubscribe function (section 9). |
| `(*EventEmitter).Emit()` | Deliver a `TokenEvent` to registered handlers (section 9). |
| `(*GMAAPIError).Error()` | Return the provider failure message as a Go `error` string (section 11). |

---

## 13. Exported types and constants

The supplied `gma` file declares **92 exported Go types**, including service structs, request models, result envelopes, and event models. The sections below enumerate **all 92 by their exact Go identifiers**, rather than inventing TypeScript-only generic or response types.

### Exported constants and constructor

| Name | Role |
| --- | --- |
| `GMABaseURL` | Default Merchant App service location. |
| `AuthBaseURL` | Default sign-in and session-renewal location. |
| `GoBizBaseURL` | Default GoBiz Web location. |
| `CustomerWebBaseURL` | Default Customer Web location. |
| `CustomerIdentityBaseURL` | Default identity-linking location. |
| `CustomerIdentityClientID` | Default identity-linking client identifier. |
| `DefaultOutlet` | Shared outlet selection, equal to `"*"`. |
| `DefaultTimeout` | Default request duration, `30 * time.Second`. |
| `NewGopayClient` | Construct a `*GopayClient` with `GopayClientOptions`. |

### Credential-event constants

| Constant | Value |
| --- | --- |
| `EventGMAAccessTokenUpdate` | `gma:access_token:update` |
| `EventGMARefreshTokenUpdate` | `gma:refresh_token:update` |
| `EventGMATokenUpdate` | `gma:token:update` |
| `EventGoPayCustomerAccessTokenUpdate` | `gopay_customer:access_token:update` |
| `EventGoPayCustomerRefreshTokenUpdate` | `gopay_customer:refresh_token:update` |
| `EventGoPayCustomerIdentityTokenUpdate` | `gopay_customer:identity_token:update` |
| `EventGoPayCustomerTokenUpdate` | `gopay_customer:token:update` |
| `EventGoBizAccessTokenUpdate` | `gobiz:access_token:update` |
| `EventGoBizRefreshTokenUpdate` | `gobiz:refresh_token:update` |
| `EventGoBizTokenUpdate` | `gobiz:token:update` |
| `EventClientTokenUpdate` | `client:token:update` |

### Service identifiers

| Constant | Value |
| --- | --- |
| `ServiceGMA` | `gma` |
| `ServiceGoBiz` | `gobiz` |
| `ServiceAuth` | `auth` |
| `ServiceCustomerWeb` | `customer-web` |
| `ServiceCustomerAuth` | `customer-auth` |
| `ServiceCustomerIdentity` | `customer-identity` |

### Complete exported Go type inventory

#### Core configuration, state, events, and service types

| Exported type | Purpose |
| --- | --- |
| `JSONValue` | Alias for `json.RawMessage` where business data has no fixed schema. |
| `TokenPair` | Access and refresh credentials for one service. |
| `GoPayCustomerTokens` | Customer Web access, refresh, and linked identity tokens. |
| `GoPayCustomerTokenUpdate` | Customer Web token change; optional identity pointer controls preservation. |
| `ClientTokens` | Combined in-memory credential sets for Merchant, Customer Web, and GoBiz. |
| `ClientTokenOptions` | Optional pointers to credential sets when constructing a client. |
| `DeviceConfig` | Effective application, locale, device identity, and credential profile. |
| `DeviceOverrides` | Pointer-based overrides for individual device fields. |
| `GopayClientOptions` | Constructor configuration, credentials, session IDs, and service locations. |
| `GoPayCustomerRefreshCredentials` | Authorized client information for automatic Customer Web renewal. |
| `TokenEvent` | One credential event, including name, service, and changed values or snapshot. |
| `TokenSnapshot` | Credential snapshot for the service-wide client event. |
| `TokenEventHandler` | Callback function signature `func(TokenEvent)`. |
| `GopayClientEvent` | Typed event-name string. |
| `EventEmitter` | Register, remove, and emit credential-change notifications. |
| `GopayClient` | Stateful owner of the three services and credential sets. |
| `GMAService` | Merchant App operations returned from `GMA()`. |
| `GoPayCustomerService` | Customer Web operations returned from `GopayCustomer()`. |
| `GoBizWebService` | GoBiz Web operations returned from `GobizWeb()`. |
| `APIServiceName` | Service identifier included with structured provider failures. |
| `ErrorDetail` | One provider business-error detail and code. |
| `Action` | Optional provider action data, including value, code, title, and subtitle. |
| `APIErrorBody` | Structured provider failure, with optional 2FA or PIN challenge data. |
| `GMAAPIError` | Concrete Go error with status, message, business code, and diagnostic metadata. |

#### Shared response models

| Exported type | Purpose |
| --- | --- |
| `GMASuccessResponse` | Merchant result with `Success`, raw `Data`, and optional action. |
| `GMARawResponse` | Merchant result for flexible account-validation and bank-setup data. |
| `CustomerResponse` | Customer Web result with `Success`, raw `Data`, and optional errors. |
| `CustomerError` | Customer Web business-error code and severity/message details. |
| `GoIDResponse` | GoBiz sign-in initiation result; data remains raw. |
| `GoIDError` | GoBiz sign-in error with code, message, and title. |
| `TokenResponse` | Access/refresh tokens plus optional device and feature flags. |

#### Merchant sign-in and credential models

| Exported type | Purpose |
| --- | --- |
| `GMAEligibilityRequest` | Merchant phone number for sign-in eligibility. |
| `GMAEligibilityResponse` | Eligibility decision with success status and errors. |
| `AuthLoginMethodsRequest` | Merchant sign-in identity and client credentials for verification methods. |
| `AuthLoginMethodsData` | Provider verification methods, default, ID, and multi-method flag. |
| `AuthLoginMethodsResponse` | Result of verification-method selection preparation. |
| `AuthCvsInitiateRequest` | First- or second-factor OTP initiation and challenge context. |
| `AuthCvsInitiateData` | OTP token or challenge ID, with optional code length. |
| `AuthCvsInitiateResponse` | Result of OTP initiation. |
| `AuthCvsVerifyRequest` | OTP verification request with flow and verification identity. |
| `AuthCvsVerifyData` | Entered code and optional pointer to OTP/challenge identifier. |
| `AuthCvsVerifyResponseData` | First-factor verification proof or two-factor continuation token. |
| `AuthCvsVerifyResponse` | Result of verification. |
| `AuthAccountListRequest` | Client credentials for merchant account listing. |
| `AuthAccountListData` | Eligible merchant accounts plus the first-factor token. |
| `AuthAccountListResponse` | Result of merchant account discovery. |
| `AuthTokenExchangeRequest` | Account-based or challenge-based sign-in completion details. |
| `AuthTokenExchangeOptions` | Transaction identity and verification proof for sign-in completion. |
| `AuthTokenExchangeResponse` | Session credentials returned after merchant sign-in. |
| `GMAOTPTokenRequest` | Existing OTP token and entered code for alternate completion. |
| `GMAOTPTokenResponse` | Merchant credentials returned by OTP completion. |
| `AuthRefreshTokenResponse` | Merchant session-renewal result containing `TokenResponse`. |

#### Merchant locations, QRIS, payout, and refund options

| Exported type | Purpose |
| --- | --- |
| `OutletRequestOptions` | Optional outlet override for a particular merchant operation. |
| `CreateQRISOptions` | QRIS amount, optional label, and outlet for payment creation. |
| `PayoutConfirmationOptions` | Outlet and wallet type for settlement review. |
| `SubmitPayoutOptions` | Manual payout amount and outlet. |
| `RefundTransactionOptions` | Refund amount, unique refund ID, reason, and merchant/outlet choice. |
| `GMAQRISRequest` | Typed QRIS creation data model used by the implementation. |
| `GMAPayoutRequest` | Typed payout submission amount and wallet type. |
| `GMARefundRequest` | Typed refund instruction fields. |

#### Customer Web credential exchange and identity

| Exported type | Purpose |
| --- | --- |
| `GopayCustomerRefreshTokenRequest` | Customer Web token exchange or renewal credentials. |
| `GopayCustomerRefreshTokenResponse` | Renewed Customer Web tokens and optional device token. |
| `IdentityTokenRequest` | Merchant credential metadata for identity linking. |
| `IdentityTokenOptions` | Optional identity-linking client ID. |
| `IdentityTokenResponse` | Identity token and provider-supplied redirect action. |

#### Customer Web recipients, account lookup, and transfers

| Exported type | Purpose |
| --- | --- |
| `BeneficiaryOptions` | Saved/recent-recipient pagination and optional filters. |
| `EarningsOptions` | Optional reporting-period start and end strings. |
| `BeneficiaryProfileOptions` | Recipient lookup type, selected destination, and provider identifier. |
| `TransferSettingsOptions` | Destination form, amount, route, currency, and beneficiary context. |
| `SourceAccountsOptions` | Funding-source lookup for beneficiary or direct destination. |
| `TransferFeeOptions` | Funding option token, destination account, source method, and amount. |
| `TopupOptions` | GoPay phone, whole-IDR amount, virtual-account channel token, and optional idempotency key. |
| `TopupSettingsOptions` | Destination, channel token, and phone used for VA top-up limits. |
| `TopupFeeOptions` | Destination, channel token, company code, and amount used for VA top-up fees. |
| `TransferSource` | Transfer funding method and authorized payment option token. |
| `TransferDestination` | Optional pointer fields for beneficiary, phone, or direct-account route. |
| `TransferAmount` | Positive integer amount and currency. |
| `CustomerTransferMetadata` | Optional receiver, Hermes, and payer-merchant reference fields. |
| `CustomerTransferRequest` | Complete transfer instruction and optional PIN challenge. |
| `CustomerPinTokenRequest` | Challenge ID, client ID, and user-provided PIN. |
| `BeneficiaryBanksOptions` | Bank list type and whether to include withdrawal blocks. |
| `ValidateBankAccountRequest` | Bank code, account number, and optional verification data. |
| `ValidateGoPayAccountRequest` | GoPay-recipient phone number to validate and normalize. |
| `ValidateGPTUAccountRequest` | GoPay Savings account number for validation. |
| `RegisterBankAccountRequest` | Receiving bank, account number, and account holder. |
| `VerifyBankAccountRequest` | Verification token for a pending payout-bank registration. |

#### GoBiz and journal search

| Exported type | Purpose |
| --- | --- |
| `GoBizLoginRequest` | GoBiz email sign-in initiation model. |
| `GoBizPasswordTokenRequest` | GoBiz password sign-in model. |
| `GoBizRefreshTokenRequest` | GoBiz session-renewal model. |
| `JournalClause` | One journal search filter with field, operator, and raw value. |
| `JournalSearchRequest` | Pagination, time sort, and nested activity search clauses. |
| `JournalSearchResponse` | Business journal success, totals, raw hits, and aggregations. |

Go does not expose the TypeScript implementation's 221 specialized data interfaces as separate Go types. In the supplied source, the relevant Merchant and Customer data fields are `json.RawMessage`; use application-defined decoding structs for provider-owned business data and keep explicit checks for optional fields.

---

## 14. License and integration notes

The source carries a **Chiwa Workspace (2023)** copyright notice and requires the accompanying `LICENSE` to be retained according to its terms. Keep the original notice and license when copying or distributing the library.

This documentation covers the exported Go types, service operations, credential events, and related business workflows in the uploaded standalone source. It does not imply provider endorsement, universal account eligibility, or guaranteed product availability. The integrating application owns authentication screens, user consent, secure persistence, audit policy, business approval, account access controls, and financial reconciliation.
