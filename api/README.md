# GoPay Ecosystem HTTP API Contract

## 📚 Documentation

|                                                    |                                                                                                           |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| [⚙️ Architecture](architecture.md)                 | API surfaces, supporting services, token families and how they relate                                     |
| [🔌 API reference](api.md)                         | Full endpoint index with links to each endpoint specification                                             |
| [🔐 Authentication](authentication.md)             | CVS OTP login, 2FA, token refresh, GoPay App Web session, identity exchange and owner-linked access check |
| [🧾 Request construction](request-construction.md) | Header profiles, persistent identity, `X-E1` signature, response headers                                  |
| [📦 Response envelopes](responses.md)              | Success and error body shapes for every surface                                                           |
| [🏪 GoPay Merchant App endpoints](api-merchant.md) | Profile, outlets, bank accounts, QRIS charge, settlement, status, cancel, refund                          |
| [💸 GoPay App Web endpoints](api-app-web.md)       | Wallet, earnings, transfers, banks, validation, PIN token                                                 |
| [🏦 GoPay Customer VA top-up](va-topup.md)         | VA channels, recipient lookup, limits, fee, order creation, and order details                            |
| [📒 GoBiz Web endpoints](api-gobiz.md)             | GoID login/token and journal search                                                                       |

---

## Description

This is the wire-level contract for the provider APIs of the GoPay ecosystem. It is self-contained: every request and response can be constructed from these documents alone.

Field names, casing, HTTP methods, query names, body shapes, header values and response envelopes are shown as they appear on the wire. Values containing credentials or personal data are placeholders.

Routes that are not listed in the [endpoint index](api.md) are outside this contract.

## How to read this contract

| Convention              | Meaning                                                                                                                                                                                             |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provider-defined JSON` | The complete JSON value returned by the provider. It may be a scalar, array, object, or `null`. Preserve its keys, casing and value types exactly; do not infer fields or substitute a local shape. |
| `<placeholder>`         | A value you must supply or that the provider issues (credentials, IDs, tokens).                                                                                                                     |
| `Bearer`                | An HTTP header scheme only. Credentials inside JSON bodies are raw values without `Bearer`.                                                                                                         |
| Money units             | Stated per endpoint. GoPay Merchant App endpoints use whole IDR; GoBiz journal amounts use 1/100 IDR.                                                                                               |
| Header names            | Case-insensitive on the wire. The spelling in these documents is the canonical form.                                                                                                                |

## Surfaces at a glance

| Surface            | Base URL                             | Authentication                                                          |
| ------------------ | ------------------------------------ | ----------------------------------------------------------------------- |
| GoPay Merchant App | `https://gopaymerchant.midtrans.com` | Signed device headers and a bearer access token on authenticated routes |
| GoPay App Web      | `https://customer-web.gopayapi.com`  | GoPay App Web bearer access token and optional `X-Identity-Token`       |
| GoPay Customer VA top-up | `https://customer-web.gopayapi.com` | Existing GoPay Customer Web header profile and credentials              |
| GoBiz Web          | `https://api.gobiz.co.id`            | Separate GoID bearer token for journals                                 |

Supporting services (not application surfaces):

| Service                        | Base URL                             | Role                                                                 |
| ------------------------------ | ------------------------------------ | -------------------------------------------------------------------- |
| Shared GoTo Auth               | `https://accounts.goto-products.com` | CVS login flow for GoPay Merchant App; token grant for GoPay App Web |
| GoPay App Web identity service | `https://customer.gopayapi.com`      | Identity-token exchange for GoPay App Web                            |

Tokens issued for one surface are **not interchangeable** with tokens for another. See [Architecture](architecture.md).

## Quick start

The shortest authenticated path for each surface:

**GoPay Merchant App**

1. Create the persistent identity values (`session_id`, `unique_id`) and pick a device profile. See [Request construction](request-construction.md#persistent-request-identity).
2. `POST /api/v2/login/eligibility` with the phone number.
3. Run the CVS flow on GoTo Auth: `login/methods` → `initiate` → `verify` → `accountlist` → `token` (`grant_type: "cvs"`). If token issuance returns `403 auth:error:need_2fa`, complete the 2FA branch. See [Authentication](authentication.md#gopay-merchant-app-cvs-login).
4. Call a signed route, for example `GET /api/profile`, with `Authorization: Bearer <access-token>` and `X-E1`. See [Merchant endpoints](api-merchant.md#get-apiprofile).

**GoPay App Web** (merchant-linked)

1. Obtain the Merchant App token pair (above).
2. Exchange the Merchant App `refresh_token` at `POST /goto-auth/token` (`grant_type: "refresh_token"`).
3. Exchange the host token at `POST /v2/identity/token` and keep `x-identity-token`.
4. Call `GET /v1/banks` or any other App Web route with the App Web access token. See [Authentication](authentication.md#gopay-app-web-authentication).

**GoBiz Web**

1. `POST /goid/login/request`, then `POST /goid/token` (`grant_type: "password"`).
2. Call `POST /journals/search` with the returned access token. See [GoBiz endpoints](api-gobiz.md).

## Contract notes that apply everywhere

- HTTP `401` means the supplied access credential was not accepted. It is distinct from a route-miss `404` and from a business or permission error.
- Do not include runtime-managed transport headers (`Host`, `Connection`, `Accept-Encoding`, `User-Agent`, `Transfer-Encoding`) in the `X-E1` material.
- Sign the exact body bytes and exact query ordering that are sent. Re-serializing the body or reordering query parameters after signing invalidates the signature.
- Several write operations have no idempotency key and must not be retried automatically after a timeout. This is stated on each endpoint.
