# Architecture

## Overview

The contract covers three application surfaces and two supporting services. Each surface has its own base URL, header profile and token family.

| Surface or service             | Base URL                             | Type                | Authentication                                                          |
| ------------------------------ | ------------------------------------ | ------------------- | ----------------------------------------------------------------------- |
| GoPay Merchant App             | `https://gopaymerchant.midtrans.com` | Application surface | Signed device headers and a bearer access token on authenticated routes |
| GoPay App Web                  | `https://customer-web.gopayapi.com`  | Application surface | GoPay App Web bearer access token and optional `X-Identity-Token`       |
| GoBiz Web                      | `https://api.gobiz.co.id`            | Application surface | Separate GoID bearer token for journals                                 |
| Shared GoTo Auth               | `https://accounts.goto-products.com` | Supporting service  | Auth header profile; no bearer on login verification                    |
| GoPay App Web identity service | `https://customer.gopayapi.com`      | Supporting service  | Bearer header with the GoPay Merchant App access token                  |

## Supporting services

GoTo Auth is shared by two flows:

- the GoPay Merchant App CVS login flow
- the GoPay App Web token grant

The GoPay App Web identity service is a supporting identity service for GoPay App Web.

These supporting services are **not additional application surfaces**, and their tokens are **not interchangeable** with the access tokens issued for the three surfaces.

## Token families

| Token family                                      | Issued by                                                                     | Used on                                           |
| ------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------- |
| GoPay Merchant App access/refresh pair            | GoTo Auth (`grant_type: "cvs"`, `"challenge"`, `"refresh_token"`)             | GoPay Merchant App routes                         |
| GoPay App Web access/refresh pair                 | GoTo Auth (`grant_type: "refresh_token"` with the Merchant App refresh token) | GoPay App Web routes                              |
| GoPay App Web identity token (`x-identity-token`) | `POST /v2/identity/token`                                                     | `X-Identity-Token` header on GoPay App Web routes |
| GoBiz Web (GoID) access/refresh pair              | `POST /goid/token`                                                            | `POST /journals/search`                           |

Rules that follow from this separation:

- A GoPay Merchant App access token must not be sent as the GoPay App Web `Authorization` value.
- GoPay Merchant App tokens are not sent to the GoBiz Web host.
- The identity service accepts the GoPay Merchant App access token as its host token. A GoPay App Web access token is not a substitute for that host token in `metadata.token`. The client does not substitute a token silently, and `metadata.token` is not a second GoPay App Web access token.
- A GoPay App Web refresh rotates the GoPay App Web token pair. The returned refresh token is the value for the next refresh.
- A GoBiz Web refresh rotates both GoBiz Web tokens. Apply the two returned values as one session update.

## Authentication flows

```mermaid
flowchart TD
  subgraph GMA[GoPay Merchant App]
    eligibility[POST /api/v2/login/eligibility]
    methods[POST /goto-auth/login/methods]
    initiate[POST /cvs/v1/initiate]
    verify[POST /cvs/v1/verify]
    accounts[POST /goto-auth/accountlist]
    token[POST /goto-auth/token<br/>grant_type: cvs]
    merchantPair[GoPay Merchant App token pair]
    twofa[403 auth:error:need_2fa]
    challenge[POST /cvs/v1/initiate<br/>flow: login_2fa]
    verify2[POST /cvs/v1/verify<br/>flow: login_2fa]
    challengeToken[POST /goto-auth/token<br/>grant_type: challenge]
    eligibility --> methods --> initiate --> verify --> accounts --> token
    token -->|200| merchantPair
    token -->|403 auth:error:need_2fa| twofa --> challenge --> verify2 --> challengeToken --> merchantPair
  end

  subgraph MWEB[GoPay App Web]
    merchantRefresh[Merchant App refresh_token]
    sessionExchange[POST /goto-auth/token<br/>grant_type: refresh_token]
    appPair[GoPay App Web token pair]
    identity[POST /v2/identity/token<br/>Merchant App access_token]
    identityHeader[x-identity-token]
    appRoutes[GoPay App Web routes<br/>access_token + X-Identity-Token]
    merchantRefresh --> sessionExchange --> appPair --> appRoutes
    merchantPair --> merchantRefresh
    merchantPair --> identity --> identityHeader --> appRoutes
  end

  subgraph GOBIZ[GoBiz Web]
    login[POST /goid/login/request]
    goid[POST /goid/token<br/>grant_type: password]
    goBizPair[GoBiz token pair]
    journals[POST /journals/search]
    login --> goid --> goBizPair --> journals
  end
```

Detailed steps and bodies: [Authentication](authentication.md).

## Request signing

GoPay Merchant App requests, and the signed GoPay App Web requests, carry an `X-E1` signature built from the request, the token, the persistent identity and one device profile. GoBiz Web does not use `X-E1`.

Details: [Request construction](request-construction.md#x-e1-signature).

## Persistent identity

Per authenticated device session, the client creates `session_id`, `outlet_id`, `unique_id` and (when issued) `device_token` once and reuses them with the matching token session. `X-Request-ID` is new on every request that uses it. Details: [Request construction](request-construction.md#persistent-request-identity).

## Error classes

| Class                        | Meaning                                                                                                       |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------- |
| HTTP `401`                   | The supplied access credential was not accepted                                                               |
| Route-miss `404`             | The route is not served; distinct from a business `404` such as "transaction not found"                       |
| Business or permission error | Returned in the surface's envelope with an error code. See [Response envelopes](responses.md)                 |
| Gateway error                | Direct body such as `{ "message": "Invalid/Expired token" }`, returned before the request reaches the service |

## Merchant payment lifecycle

The GoPay Merchant App routes form a QRIS lifecycle:

```mermaid
flowchart LR
  charge[POST /api/transactions/charge/qris-link] --> pending[pending]
  pending -->|cancel| cancelled[cancel]
  pending -->|expiry| expired[expire]
  pending -->|paid| settlement[settlement]
  settlement --> refund[POST /api/transactions/refund<br/>partial_refund or refund]
  payoutConfirm[GET /api/v1/payout-confirm] --> payout[POST /api/payouts/manual]
  payout --> payoutDetail["GET /api/v3/histories/payouts/{payout_id}"]
```

Reading state:

| Need                                             | Source                                                        |
| ------------------------------------------------ | ------------------------------------------------------------- |
| Machine-oriented transaction state               | `GET /api/transactions/{transaction_id}/status`               |
| Presentation, refund eligibility, refund history | `GET /api/v1/unified-histories/transactions/{transaction_id}` |
| Accounting, payout state, timestamps, amounts    | `POST /journals/search` on GoBiz Web                          |

The word `payout` in the manual QRIS settlement routes means a manual QRIS settlement from GoPay Merchant App. It is separate from a GoPay App Web bank or e-wallet transfer.
