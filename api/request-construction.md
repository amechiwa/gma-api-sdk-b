# Request construction

GoPay Merchant App requests use the signed GoPay Merchant App header set. GoPay App Web requests use the GoPay App Web header set. GoBiz Web login and journal requests use GoBiz Web headers and their own token family. GoPay Merchant App CVS login and the GoPay App Web token grant use the shared GoTo Auth header profile.

The eligibility request uses the signed GoPay Merchant App profile without a bearer token. CVS verification requests use the transaction ID generated at the start of the login flow. Auth JSON fields contain raw values; `Bearer` is only an HTTP header scheme.

## Contents

- [Runtime transport headers](#runtime-transport-headers)
- [Persistent request identity](#persistent-request-identity)
- [GoPay Merchant App headers](#gopay-merchant-app-request-headers)
- [GoPay App Web headers](#gopay-app-web-request-headers)
- [`X-E1` signature](#x-e1-signature)
- [GoTo Auth and CVS headers](#goto-auth-and-cvs-headers)
- [GoBiz Web headers](#gobiz-web-request-headers)
- [Response headers](#response-headers)

## Runtime transport headers

The tables in this document list headers set explicitly by the request profiles. The HTTP runtime also constructs transport headers:

| Header              | Construction                                                                                                                                       |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Host`              | URL authority of the selected service                                                                                                              |
| `Connection`        | GoPay Merchant App leaves reuse to the runtime; GoBiz Web explicitly sends `keep-alive`                                                            |
| `Accept-Encoding`   | GoTo Auth explicitly requests `gzip`; other profiles may leave negotiation to the HTTP runtime; it is not included in `X-E1`                       |
| `User-Agent`        | GoPay Merchant App leaves it unset or runtime-defined; GoBiz Web sends the explicit browser value in the [GoBiz table](#gobiz-web-request-headers) |
| `Transfer-Encoding` | Not used for documented JSON requests because their byte length is known                                                                           |

Do not include these runtime headers in the `X-E1` material. TLS SNI uses the same hostname as `Host`.

## Persistent request identity

Create these values once per authenticated device session and reuse them with the matching token session. `unique_id` is independent from `session_id`.

| Value          | Format                               | Wire use                               |
| -------------- | ------------------------------------ | -------------------------------------- |
| `session_id`   | UUID v4 string                       | `X-SESSION-ID`                         |
| `outlet_id`    | Authorized merchant outlet ID or `*` | `X-Selected-Outlet`                    |
| `unique_id`    | 16 lowercase hexadecimal characters  | `X-UniqueId`, `x-uniqueid`, and `X-E1` |
| `device_token` | Provider-issued string               | `X-DeviceToken` when available         |

- Generate a new UUID v4 for `X-Request-ID` on every request that uses it.
- Do not rotate `session_id` or `unique_id` per request.
- Keep the CVS transaction ID stable for the complete login flow.

## GoPay Merchant App request headers

The signed GoPay Merchant App header profile. Names are case-insensitive on the wire; the spelling below is the canonical form.

| Header               | Value and construction                                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------------------- |
| `Accept`             | Literal `application/json`                                                                                      |
| `Content-Type`       | Literal `application/json`                                                                                      |
| `Authorization`      | Literal `Bearer`, one ASCII space, then the current access token                                                |
| `X-Request-ID`       | New UUID v4 for this request                                                                                    |
| `X-Selected-Outlet`  | Requested outlet, stored outlet, or `*` for endpoints that permit a wildcard                                    |
| `X-SESSION-ID`       | Persistent `session_id`                                                                                         |
| `X-UniqueId`         | Persistent `unique_id`                                                                                          |
| `X-Source-App`       | `gopay-merchant`                                                                                                |
| `X-TimeZone`         | `GMT+07:00`                                                                                                     |
| `X-PushTokenType`    | `FCM`                                                                                                           |
| `Accept-Language`    | `id`                                                                                                            |
| `X-THEME`            | `LIGHT`                                                                                                         |
| `X-AppId`            | `com.gojek.gopaymerchant`                                                                                       |
| `X-AppVersion`       | `2.7.1`                                                                                                         |
| `X-AppType`          | `GOPAY-MERCHANT`                                                                                                |
| `X-AuthSDK-Version`  | `1.0.0`                                                                                                         |
| `X-DeviceOS`         | `Android, 13`                                                                                                   |
| `X-PhoneMake`        | `Xiaomi`                                                                                                        |
| `X-PhoneModel`       | `Xiaomi, 2201117TY`                                                                                             |
| `X-Platform`         | `Android`                                                                                                       |
| `D1`                 | Opaque device fingerprint                                                                                       |
| `X-M1`               | Opaque device telemetry                                                                                         |
| `X-Location`         | `<latitude>,<longitude>`                                                                                        |
| `X-User-Type`        | `merchant`                                                                                                      |
| `X-User-Locale`      | `id_ID`                                                                                                         |
| `Gojek-Country-Code` | `ID`                                                                                                            |
| `X-E2`               | Opaque device attestation value                                                                                 |
| `X-E1`               | Signature built from the request, token, identity, and device profile (see [`X-E1` signature](#x-e1-signature)) |

### Device profile

`D1`, `X-M1`, `X-Location`, `X-E2`, and the signing key are one device profile. Use values from one compatible profile together. Mixing values from unrelated profiles changes `X-E1` and can cause authentication failure.

The opaque profile fields have no local derivation rule:

| Field       | Format and wire use                                         |
| ----------- | ----------------------------------------------------------- |
| `d1`        | Opaque colon-separated device fingerprint copied to `D1`    |
| `m1`        | Opaque device telemetry copied to `X-M1` and used in `X-E1` |
| `location`  | `<latitude>,<longitude>` copied to `X-Location`             |
| `e2`        | Opaque uppercase hexadecimal value copied to `X-E2`         |
| `codec_key` | HMAC-SHA256 key; never sent in a header or body             |

## GoPay App Web request headers

Header names are case-insensitive on the wire; the spelling below is the canonical form.

| Header               | Value and construction                                                                                                                                                                |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Content-Type`       | Literal `application/json`                                                                                                                                                            |
| `Accept`             | Literal `application/json`                                                                                                                                                            |
| `Accept-Language`    | `id-ID`                                                                                                                                                                               |
| `Gojek-Country-Code` | `ID`                                                                                                                                                                                  |
| `Gojek-Timezone`     | `Asia/Jakarta`                                                                                                                                                                        |
| `Referer`            | `https://mweb.gopayapi.com/`                                                                                                                                                          |
| `User-Agent`         | `Mozilla/5.0 (Linux; Android 13; 2201117TY Build/TKQ1.221114.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/155.0.8059.43 Mobile Safari/537.36 GoPayWebkit/0.6.0` |
| `X-AppId`            | `com.gojek.gopaymerchant`                                                                                                                                                             |
| `X-AppType`          | `GOPAY-MERCHANT`                                                                                                                                                                      |
| `X-AppVersion`       | `2.7.1`                                                                                                                                                                               |
| `X-AuthSDK-Version`  | `1.0.0`                                                                                                                                                                               |
| `X-DeviceOS`         | `Android, 13`                                                                                                                                                                         |
| `X-PhoneMake`        | `Xiaomi`                                                                                                                                                                              |
| `X-PhoneModel`       | `Xiaomi, 2201117TY`                                                                                                                                                                   |
| `X-Platform`         | `Android`                                                                                                                                                                             |
| `X-Source-App`       | `gopay-merchant`                                                                                                                                                                      |
| `X-UniqueId`         | Persistent `unique_id`                                                                                                                                                                |
| `X-User-Locale`      | `id_ID`                                                                                                                                                                               |
| `X-User-Type`        | `merchant`                                                                                                                                                                            |
| `D1`                 | Opaque device fingerprint                                                                                                                                                             |
| `Authorization`      | `Bearer`, one ASCII space, then the GoPay App Web access token                                                                                                                        |
| `X-Identity-Token`   | Provider-issued identity token when available                                                                                                                                         |
| `X-DeviceToken`      | Provider-issued web device token when available                                                                                                                                       |

Signed GoPay App Web requests additionally send `X-Request-ID`, `X-SESSION-ID`, `X-TimeZone`, `X-PushTokenType`, `X-Selected-Outlet`, `X-THEME`, `X-M1`, `X-Location`, `X-E2`, and `X-E1` using the same signature construction below.

## `X-E1` signature

Build the signature from the exact request that will be sent.

1. Serialize the body once as compact JSON. Use an empty string for a request without a body.
2. Set `requestURI` to the URL path followed by the query string, including the leading `/` and `?` when present.
3. Remove the `Bearer` prefix and its following ASCII space from `Authorization`. The remaining access token is `authValue`.
4. Compute lowercase hexadecimal MD5 of the UTF-8 body bytes as `bodyMD5`.
5. Generate 80 cryptographically random bytes and encode them as 160 lowercase hexadecimal characters. Call this value `nonce`.
6. Set `timestamp` to Unix time in milliseconds as a base-10 string.
7. Join the following values, in this order, with a literal colon and no whitespace:

| #   | Value                                       |
| --- | ------------------------------------------- |
| 1   | `authValue`                                 |
| 2   | `phoneModel`                                |
| 3   | `m1`                                        |
| 4   | `appVersion`                                |
| 5   | `bodyMD5`                                   |
| 6   | `uniqueId`                                  |
| 7   | uppercase HTTP method                       |
| 8   | `deviceOS`                                  |
| 9   | `timestamp`                                 |
| 10  | `d1`                                        |
| 11  | `gopaymerchant.midtrans.com` + `requestURI` |
| 12  | `appId`                                     |
| 13  | `nonce`                                     |

The joined value is `material`. Compute lowercase hexadecimal `HMAC-SHA256(codecKey, material)` as `mac`, then format the header:

```text
X-E1 = mac + ":" + nonce + ":N:" + timestamp
```

`codec_key`, `phone_model`, `m1`, `app_version`, `device_os`, `d1`, and `app_id` must come from the same device profile used for the visible headers.

Sign the exact body bytes and exact query ordering that are sent. Re-serializing the body or reordering query parameters after signing invalidates the signature.

Equivalent pseudocode:

```text
bodyText = request.hasBody ? compactJson(request.body) : ""
requestURI = url.pathname + url.search
authValue = authorization.removePrefix("Bearer ")
bodyMD5 = hex(md5(utf8(bodyText)))
nonce = hex(secureRandomBytes(80))
timestamp = unixMilliseconds()

material = joinWithColon([
  authValue,
  device.phoneModel,
  device.m1,
  device.appVersion,
  bodyMD5,
  session.uniqueId,
  upper(method),
  device.deviceOS,
  timestamp,
  device.d1,
  "gopaymerchant.midtrans.com" + requestURI,
  device.appId,
  nonce
])

xE1 = hex(hmacSha256(device.codecKey, material))
      + ":" + nonce + ":N:" + timestamp
```

## GoTo Auth and CVS headers

These routes use a separate auth profile:

- `POST https://accounts.goto-products.com/goto-auth/token`
- `POST /goto-auth/login/methods`
- `POST /cvs/v1/initiate`
- `POST /cvs/v1/verify`
- `POST /goto-auth/accountlist`

Headers sent by the profile:

| Header                                                                                          | Value                                         |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `Content-Type`                                                                                  | `application/json`                            |
| `Accept`                                                                                        | `application/json`                            |
| `Accept-Language`                                                                               | `id-ID`                                       |
| `Accept-Encoding`                                                                               | `gzip`                                        |
| `User-Agent`                                                                                    | `Dart/3.7 (dart:io)`                          |
| `Country-Code`                                                                                  | `ID`                                          |
| `Gojek-Country-Code`                                                                            | `ID`                                          |
| `Gojek-Timezone`                                                                                | `Asia/Jakarta`                                |
| `X-AuthSDK-Version`                                                                             | `1.0.0` for CVS; `1.2.0` for refresh          |
| `X-CVSDK-Version`                                                                               | `1.0.0`                                       |
| `X-ClientID`                                                                                    | Mobile client ID                              |
| `X-ClientSecret`                                                                                | Mobile client secret                          |
| `X-Request-ID`, `request-id`, `debug-id`                                                        | New request ID on each request                |
| `Transaction-ID`                                                                                | Login-flow transaction identifier (see below) |
| App/device identity headers                                                                     | As in the Merchant App profile                |
| `D1`, `X-M1`, `X-Location`, `X-E2`                                                              | Device profile values                         |
| `X-Selected-Outlet`, `X-Source-App`, `X-PushTokenType`, `X-THEME`, `X-TimeZone`, `X-SESSION-ID` | As in the Merchant App profile                |
| `X-E1`                                                                                          | Host-specific signature                       |

Conditional headers:

| Header                                                        | Rule                                                                                                                                              |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Gojek-Service-Area`, `X-Help-Version`, `X-Location-Accuracy` | Sent only when configured                                                                                                                         |
| `Authorization`                                               | Login verification does not use a bearer `Authorization` header. `/cvs/v1/initiate` explicitly sends an empty `Authorization` header              |
| `Verification-Token`                                          | Authentication token requests send exactly `Verification-Token: Bearer <verification-token>`; the option value must not already include `Bearer ` |

Behavior:

- `Transaction-ID` is generated once before `/goto-auth/login/methods` and reused by the subsequent CVS requests. Refresh uses its per-request ID for `Transaction-ID` as well.
- Auth responses may be gzip encoded. Decode the response body before JSON parsing.

## GoBiz Web request headers

Every documented GoBiz Web request is `POST` with a compact JSON body and a `Content-Length` equal to its UTF-8 byte length.

| Header                | Value and construction                                                                                                                              |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Accept`              | Login/token: `application/json, text/plain, */*`; journals append `, application/vnd.journal.v1+json`                                               |
| `Accept-Language`     | Literal `id-ID,idq=0.9,en-USq=0.8,enq=0.7`                                                                                                          |
| `Authentication-Type` | Literal `go-id`                                                                                                                                     |
| `Authorization`       | Journals: `Bearer <go-biz-access-token>`; login/token: literal `Bearer`                                                                             |
| `Cache-Control`       | Literal `no-cache`                                                                                                                                  |
| `Connection`          | Literal `keep-alive`                                                                                                                                |
| `Content-Type`        | Literal `application/json`                                                                                                                          |
| `Content-Length`      | UTF-8 byte length of the compact JSON body                                                                                                          |
| `Gojek-Country-Code`  | Literal `ID`                                                                                                                                        |
| `Gojek-Timezone`      | Literal `Asia/Makassar`, the IANA time zone used for Bali                                                                                           |
| `Origin`              | Login/journals: `https://portal.gofoodmerchant.co.id`; token: `https://app.gobiz.com`                                                               |
| `Pragma`              | Literal `no-cache`                                                                                                                                  |
| `Referer`             | The selected `Origin` followed by `/`                                                                                                               |
| `Sec-Fetch-Dest`      | Literal `empty`                                                                                                                                     |
| `Sec-Fetch-Mode`      | Literal `cors`                                                                                                                                      |
| `Sec-Fetch-Site`      | Literal `cross-site`                                                                                                                                |
| `User-Agent`          | Literal `Mozilla/5.0 (iPhone; CPU iPhone OS 17_5_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1` |
| `X-AppVersion`        | Literal `platform-v3.82.1`                                                                                                                          |
| `X-PhoneMake`         | Literal `Apple`                                                                                                                                     |
| `X-PhoneModel`        | Literal `iPhone16,2`, the hardware identifier for iPhone 15 Pro Max                                                                                 |
| `X-Platform`          | Literal `Web`                                                                                                                                       |
| `X-User-Locale`       | Literal `id-ID`                                                                                                                                     |
| `X-User-Type`         | Literal `merchant`                                                                                                                                  |
| `dnt`                 | Literal `1`                                                                                                                                         |
| `sec-gpc`             | Literal `1`                                                                                                                                         |
| `x-DeviceOS`          | Literal `Web`                                                                                                                                       |
| `x-appId`             | Literal `go-biz-web-dashboard`                                                                                                                      |
| `x-uniqueid`          | Persistent `unique_id`                                                                                                                              |

GoBiz Web requests do not use `X-E1`, `X-SESSION-ID`, or `X-Selected-Outlet`.

## Response headers

| Header                                       | Use                                                              |
| -------------------------------------------- | ---------------------------------------------------------------- |
| `Content-Type`                               | Identifies a JSON response                                       |
| `Request-ID`                                 | Preferred API error request ID when returned by GoTo Auth or CVS |
| `X-Request-ID`                               | API error request ID when `Request-ID` is absent                 |
| `X-Correlation-ID`                           | API error request ID when both request-ID headers are absent     |
| `Debug-ID`                                   | API error request ID fallback when the other IDs are absent      |
| `Service-Request-ID`, `X-Service-Request-ID` | Exposed separately as the service request ID                     |
| `Retry-After`                                | Provider retry delay                                             |
| `RateLimit-Reset`                            | Provider rate-limit reset countdown                              |
| `RateLimit-Limit`                            | Parsed as the current bucket limit                               |
| `RateLimit-Remaining`                        | Parsed as the current bucket's remaining requests                |

Every non-2xx response may include service-specific rate-limit headers such as `X-RateLimit-Limit-Hour`, `X-RateLimit-Remaining-Hour`, `X-RateLimit-Limit-Day`, or `X-RateLimit-Remaining-Day`. Preserve them as raw response headers.
