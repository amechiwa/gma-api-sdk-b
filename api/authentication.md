# Authentication

Three token families exist and they are not interchangeable. See [Architecture](architecture.md#token-families).

## Contents

- [GoPay Merchant App CVS login](#gopay-merchant-app-cvs-login)
  - [Step 1: eligibility](#step-1-eligibility)
  - [Step 2: login methods](#step-2-login-methods)
  - [Step 3: initiate OTP](#step-3-initiate-otp)
  - [Step 4: verify OTP](#step-4-verify-otp)
  - [Step 5: account list](#step-5-account-list)
  - [Step 6: token](#step-6-token)
  - [2FA branch](#2fa-branch)
  - [Token refresh](#token-refresh)
  - [Supplied OTP token exchange](#supplied-otp-token-exchange)
  - [Token response shape](#token-response-shape)
- [GoPay App Web authentication](#gopay-app-web-authentication)
  - [Session exchange](#post-goto-authtoken-gopay-app-web-session-exchange)
  - [Identity token](#post-v2identitytoken)
  - [Determining GoPay App Web access](#determining-gopay-app-web-access)
- [GoBiz Web authentication](#gobiz-web-authentication)

---

## GoPay Merchant App CVS login

The login contract is a CVS (Customer Verification Service) flow. The provider may return more method identifiers than a particular integration supports. The complete `methods` array and `default_method` value are provider data and must be preserved exactly.

Overview:

| Step | Request                                         | Result                                         |
| ---- | ----------------------------------------------- | ---------------------------------------------- |
| 1    | `POST /api/v2/login/eligibility` (Merchant App) | Phone eligibility                              |
| 2    | `POST /goto-auth/login/methods`                 | `methods`, `default_method`, `verification_id` |
| 3    | `POST /cvs/v1/initiate`                         | `otp_token` or `challenge_id`                  |
| 4    | `POST /cvs/v1/verify`                           | `verification_token` (or `2fa_token`)          |
| 5    | `POST /goto-auth/accountlist`                   | `account_list`, `1fa_token`                    |
| 6    | `POST /goto-auth/token` (`grant_type: "cvs"`)   | Token pair, or `403 auth:error:need_2fa`       |

Steps 2 to 6 use the [GoTo Auth header profile](request-construction.md#goto-auth-and-cvs-headers) with one shared `Transaction-ID`.

### Step 1: eligibility

`POST /api/v2/login/eligibility` (GoPay Merchant App, signed profile, no bearer token)

```json
{ "phone": "81234567890" }
```

Success response:

```json
{
  "success": true,
  "http_status": 200,
  "errors": []
}
```

### Step 2: login methods

`POST /goto-auth/login/methods` with one shared `Transaction-ID`.

```json
{
  "phone_number": "81234567890",
  "country_code": "+62",
  "email": "",
  "device_verification_token_id": "",
  "client_id": "gopay:gopay-merchant:mobile",
  "client_secret": "<client-secret>"
}
```

Raw success payload:

```json
{
  "success": true,
  "data": {
    "methods": ["otp_wa", "otp_sms"],
    "default_method": "otp_wa",
    "verification_id": "<verification-id>"
  }
}
```

### Step 3: initiate OTP

`POST /cvs/v1/initiate`

```json
{
  "verification_id": "<verification-id>",
  "flow": "login_1fa",
  "verification_method": "otp_wa",
  "country_code": "+62",
  "email_address": null,
  "client_id": "gopay:gopay-merchant:mobile",
  "phone_number": "81234567890",
  "client_secret": "<client-secret>",
  "is_multiple_method": null,
  "device_verification_token_id": null
}
```

The raw success payload contains either `data.otp_token` or `data.challenge_id`; `otp_length` is optional. When the service returns `is_multiple_method`, preserve its boolean value; use `null` only when the field is absent.

**When a challenge exists**

The challenge exists only when this request succeeds and returns a challenge identifier. A selected verification method from `/goto-auth/login/methods` does not confirm that an OTP was sent.

**Failure handling**

- A non-2xx response from this endpoint is returned as an auth API error with its status and response details. There is no usable OTP challenge, and the caller must not proceed to `/cvs/v1/verify` for that attempt.
- A temporary HTTP `400` response means initiation did not return a successful result. The response alone does not establish whether the service dispatched a notification before returning the error.
- Do not retry initiation automatically.
- The raw error body is service-defined; any JSON envelope added by an integrating application is not part of this CVS wire contract.
- HTTP `429` with `scp-cvs:error:ratelimit:init_verification` is a rejected initiation. The caller must expose or schedule from `RateLimit-Reset` when present. Changing the device profile, recreating the session, or selecting another OTP channel does not turn that response into a successful challenge.
- A limit can be scoped by the service to a phone or verification bucket, so a different phone succeeding does not clear the restricted phone.

### Step 4: verify OTP

`POST /cvs/v1/verify`

```json
{
  "client_id": "gopay:gopay-merchant:mobile",
  "client_secret": "<client-secret>",
  "flow": "login_1fa",
  "verification_method": "otp_wa",
  "verification_id": "<verification-id>",
  "data": { "otp": "123456", "otp_token": "<otp-token>" }
}
```

For a challenge-ID response, `data` is instead:

```json
{ "otp": "123456", "challenge_id": "<challenge-id>" }
```

The raw response contains `verification_token` (or the documented equivalent `2fa_token`) under the response data.

**Failure handling**

A non-2xx response from `/cvs/v1/verify` produces no verification token and must not be passed to `/goto-auth/accountlist` or `/goto-auth/token`. Classify the response from its explicit error contract and preserve the raw status, body, and headers; HTTP status alone is not an OTP classification.

| Response                                                                                                                                                          | Classification                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| HTTP `400` with a temporary-provider message such as `Tunggu sebentar`, `Mohon tunggu`, `Coba lagi`, `Try again`, `Come back later`, or `Temporarily unavailable` | Temporary upstream rejection. It is not an invalid OTP, an expired challenge, a successful verification, or a 2FA challenge. It must remain observable as a temporary provider error |
| Explicit invalid-code response                                                                                                                                    | Invalid OTP (only this response may be classified as invalid OTP)                                                                                                                    |
| Explicit expiry response                                                                                                                                          | Expired (only this response may be classified as expired)                                                                                                                            |
| HTTP `429`                                                                                                                                                        | Rate limiting; preserve reset/counter headers                                                                                                                                        |

### Step 5: account list

`POST /goto-auth/accountlist`

Requires the header `Verification-Token: Bearer <verification-token>`.

```json
{
  "client_id": "gopay:gopay-merchant:mobile",
  "client_secret": "<client-secret>"
}
```

Response:

```json
{
  "success": true,
  "data": {
    "account_list": [{ "account_id": "<account-id>" }],
    "1fa_token": "<1fa-token>"
  }
}
```

### Step 6: token

`POST /goto-auth/token` with the raw CVS values:

```json
{
  "grant_type": "cvs",
  "account_id": "<account-id>",
  "token": "<1fa-token>",
  "client_id": "gopay:gopay-merchant:mobile",
  "client_secret": "<client-secret>",
  "ext_user_token": null
}
```

### 2FA branch

If token issuance responds with HTTP `403` and `errors[0].code: "auth:error:need_2fa"`, the raw error envelope is:

```json
{
  "data": {
    "default_method": "<server-selected-method>",
    "methods": ["<server-selected-method>", "<other-server-method>"],
    "verification_id": "<2fa-verification-id>",
    "2fa_token": "<2fa-token>"
  },
  "success": false,
  "errors": [
    {
      "code": "auth:error:need_2fa",
      "message": "Forbidden request, user needs to answer 2fa challenge",
      "message_title": "Forbidden"
    }
  ]
}
```

The `data` object holds the raw 2FA contract: `default_method`, `methods`, `verification_id` and `2fa_token`.

**Interpreting the response**

- `methods` is provider data, not a fixed local enum: it may contain one or more methods.
- Preserve the complete array, select the provider's `default_method` (or an explicitly chosen entry from that array), and pass the selected value unchanged as `verification_method`.
- For this 2FA branch, `verification_method` is the provider's `default_method` when present, otherwise the first provider method. It is never rewritten to `otp_email`, `otp_sms`, or `otp_wa` merely because those values are known to another login path.
- This `403 auth:error:need_2fa` response is an expected intermediate branch of the CVS login contract. The preceding first-factor `/cvs/v1/verify` may have succeeded; the rejection occurs at the subsequent `/goto-auth/token` call with `grant_type: "cvs"`.
- It is not an invalid first OTP, an expired challenge, a refresh-token error, or permission to retry the same token request.
- Text such as `Coba lagi dalam kurang dari 1 menit` does not make this a rate limit; only HTTP `429` plus the provider's rate-limit metadata does.
- If the `auth:error:need_2fa` error has no challenge data, preserve and return it as an ordinary authentication error.
- An application wrapper may display the same branch as `GoPay requires an additional verification code` or map it to a local error status; it must preserve the upstream code and challenge data.

**Procedure**

Keep the same session and use the challenge fields from the error response. Do not start a new login flow or repeat the `grant_type: "cvs"` request for this error.

1. Read `data.default_method` and `data.methods` from the error. Do not infer or hardcode a method; pass the selected value back unchanged.
2. Send the returned method to `/cvs/v1/initiate` with `flow: "login_2fa"` and obtain the second OTP challenge.
3. Collect that new OTP through the application's secure input flow.
4. Send the second OTP to `/cvs/v1/verify`, then use the returned verification token for the final `grant_type: "challenge"` token request.

**2FA initiate**: `POST /cvs/v1/initiate` with `flow: "login_2fa"` and the raw `2fa_token`:

```json
{
  "verification_id": "<2fa-verification-id>",
  "flow": "login_2fa",
  "verification_method": "<server-selected-method>",
  "country_code": "+62",
  "email_address": null,
  "client_id": "gopay:gopay-merchant:mobile",
  "phone_number": "81234567890",
  "client_secret": "<client-secret>",
  "is_multiple_method": null,
  "device_verification_token_id": null,
  "2fa_token": "<2fa-token>"
}
```

**2FA verify**: `POST /cvs/v1/verify`

```json
{
  "client_id": "gopay:gopay-merchant:mobile",
  "client_secret": "<client-secret>",
  "flow": "login_2fa",
  "verification_method": "<server-selected-method>",
  "verification_id": "<2fa-verification-id>",
  "data": { "otp": "123456", "otp_token": "<2fa-otp-token>" }
}
```

If initiation returned `challenge_id` instead of `otp_token`, `data` is:

```json
{ "otp": "123456", "challenge_id": "<challenge-id>" }
```

**Final token request**: `POST /goto-auth/token`. The resulting verification token is sent in the `Verification-Token` header.

```json
{
  "grant_type": "challenge",
  "token": "<2fa-token>",
  "client_id": "gopay:gopay-merchant:mobile",
  "client_secret": "<client-secret>",
  "ext_user_token": null
}
```

The value supplied to the library as `verificationToken` is scheme-free. If
the second `/cvs/v1/verify` response already includes a leading `Bearer `
prefix, remove that prefix once before passing it to the token exchange. The
library adds exactly one `Bearer ` prefix when it constructs the HTTP header:

```http
Verification-Token: Bearer <verification-token>
```

Do not send `Bearer Bearer <verification-token>`. The `Bearer ` scheme belongs
to the HTTP header, not to the token value stored in the request options.

### Token refresh

```text
POST https://accounts.goto-products.com/goto-auth/token
X-AuthSDK-Version: 1.2.0
```

Body: `grant_type: "refresh_token"`, the raw refresh token, and `ext_user_token: ""`.

### Supplied OTP token exchange

`POST /api/auth/token` (GoPay Merchant App) accepts:

```json
{ "otp_token": "<otp-token>", "otp": "123456" }
```

### Token response shapes

The GoPay Merchant App token operations return their token pair inside `data`:

```json
{
  "data": {
    "access_token": "<access-token>",
    "refresh_token": "<refresh-token>",
    "device_token": "<optional-device-token>"
  }
}
```

The CVS and challenge grants may also include the documented `success`,
`errors`, and `action` envelope fields. `device_token` is optional. Keep
transient CVS challenges in memory and do not send them as refresh credentials.

---

## GoPay App Web authentication

This is separate from GoPay Merchant App authentication and GoBiz Web authentication. The GoTo Auth host is shared, but the token grant and token family determine which surface is being authenticated.

For the merchant-linked GoPay App Web flow, the initial `token` value is the raw `refresh_token` already issued by the GoPay Merchant App token flow. This exchange returns the separate GoPay App Web token pair. A GoPay Merchant App access token is not a GoPay App Web access token and must not be sent as the GoPay App Web `Authorization` value.

### Complete sequence

1. Obtain the GoPay Merchant App token pair through the GoPay Merchant App CVS flow.
2. Send the GoPay Merchant App `refresh_token` to the `refresh_token` grant below.
3. Keep the returned GoPay App Web `access_token` and `refresh_token` as a separate token pair.
4. Exchange the accepted host token at `POST /v2/identity/token`.
5. Send the returned `x-identity-token` as `X-Identity-Token` on GoPay App Web requests when the route requires it.
6. Call a normal GoPay App Web route with the GoPay App Web access token.

Do not send the GoPay Merchant App access token as the GoPay App Web bearer credential in step 6. Do not treat the WebView URL in the identity response as an API route.

### `POST /goto-auth/token` GoPay App Web session exchange

Sent to `https://accounts.goto-products.com` with the GoTo Auth headers and `X-AuthSDK-Version: 1.2.0`.

```json
{
  "client_id": "<gopay-merchant-client-id>",
  "client_secret": "<gopay-merchant-client-secret>",
  "ext_user_token": "",
  "grant_type": "refresh_token",
  "token": "<gopay-merchant-refresh-token>"
}
```

The success response is not an envelope:

```json
{
  "data": {
    "access_token": "<gopay-app-web-access-token>",
    "refresh_token": "<gopay-app-web-refresh-token>",
    "device_token": "<optional-device-token>"
  }
}
```

- `device_token` is optional.
- A successful refresh rotates the GoPay App Web token pair; the returned refresh token is the value for the next refresh.
- Keep this pair separate from the GoPay Merchant App pair.
- Use `data.access_token` as `Authorization: Bearer <gopay-app-web-access-token>` on GoPay App Web routes.
- Use `data.refresh_token` only for the next `grant_type: "refresh_token"` request.

### `POST /v2/identity/token`

Sent to `https://customer.gopayapi.com`.

Headers:

```text
Content-Type: application/json
Accept: application/json
Authorization: Bearer <gopay-merchant-access-token>
Client-ID: <customer-identity-client-id>
```

Request body:

```json
{
  "metadata": {
    "token": "<gopay-merchant-access-token>",
    "<provider-metadata-key>": "<provider-metadata-value>"
  },
  "additionalData": null
}
```

`metadata` is an object whose required field is `token`; provider metadata fields are passed with their original names and JSON values. `additionalData` is either `null` or a provider-defined JSON value.

The successful identity response used by the GoPay App WebView flow:

```json
{
  "data": {
    "action": {
      "type": "REDIRECT_WEBVIEW",
      "value": {
        "url": "https://app.react-gwk.gopayapi.com",
        "message": "",
        "headers_data": {
          "x-identity-token": "<identity-token>",
          "container_user_type": "customer",
          "user_type": "merchant"
        }
      }
    }
  }
}
```

- Send the exact value of `data.action.value.headers_data.x-identity-token` as `X-Identity-Token` on subsequent GoPay App Web requests.
- The WebView URL is navigation data, not an API base URL.
- Preserve the complete response and all header names and values exactly.

The identity service does not accept an arbitrary token family. The request
therefore carries the GoPay Merchant App access token explicitly as the host
token in `metadata.token`; a GoPay App Web access token is not silently
substituted and is not a second GoPay App Web access token.

### Determining GoPay App Web access

There is no capability-probe route in this contract. Use the normal
`GET /v1/banks?type=transfer&show_withdrawal_block_status=true` business
request after the GoPay App Web token exchange and identity-header step.

Observed access behavior:

| Account type                                      | Authentication steps                                                                                                                     | Bank-list result                                                       | Interpretation                                                                                 |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Account without owner-linked GoPay App Web access | GoPay App Web token exchange succeeded; identity exchange succeeded; returned identity header was sent                                   | HTTP `401`, direct body `{ "message": "Invalid/Expired token" }`       | The account is not an owner account and cannot use MWeb transfers or related transfer features |
| Account with owner-linked GoPay App Web access    | Existing GoPay App Web session was accepted; identity exchange with the accepted host token succeeded; returned identity header was sent | HTTP `200`, response data contained `top_banks`, `banks`, and `intent` | The account is an owner account and can use MWeb transfers and related transfer features       |

The API does not return an explicit `owner` or `transfer_enabled` boolean. The
observable classification is the result of the completed authentication
sequence followed by the normal bank-list request:

```mermaid
flowchart TD
  start[GoPay Merchant App token pair]
  exchange[POST /goto-auth/token<br/>grant_type: refresh_token]
  identity[POST /v2/identity/token<br/>using the accepted host token]
  header[Send returned x-identity-token<br/>as X-Identity-Token]
  banks[GET /v1/banks<br/>type=transfer<br/>show_withdrawal_block_status=true]
  noAccess["HTTP 401<br/>message: Invalid/Expired token<br/>No MWeb transfer access"]
  owner[HTTP 200<br/>data contains top_banks, banks, intent<br/>MWeb transfer access available]
  start --> exchange --> identity --> header --> banks
  banks -->|non-owner account| noAccess
  banks -->|owner account| owner
```

Do not use the wallet-balance route as the discriminator: both account types
returned a successful response from `GET /api/v2/finance/balance/home`. Do not call
`POST /v1/transfers` merely to discover access. After the bank-list check
returns the MWeb transfer-access result, transfer routes still follow their own
request and PIN-token contracts; see [GoPay App Web endpoints](api-app-web.md#post-v1transfers).

- A route-miss `404`, an isolated `401`, or a failed identity exchange outside this sequence does not establish the account comparison above. Preserve the exact status, body, and headers for those failures.
- Do not invent a separate MWeb capability endpoint. The access check is the normal bank-list request with the completed authentication material described above.

---

## GoBiz Web authentication

GoBiz Web uses a separate GoID token family and no signature. See [GoBiz Web endpoints](api-gobiz.md#post-goidloginrequest) for `POST /goid/login/request` and `POST /goid/token`.
