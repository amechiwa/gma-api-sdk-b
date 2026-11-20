# GoPay Merchant App endpoint specifications

## GoPay Merchant App bank-account endpoints

### `POST /api/bank-accounts/validate-gptu`

Request body:

```json
{ "account_no": "<gopay-tabungan-account-number>" }
```

The response uses the GoPay Merchant App envelope. `data` is provider-defined;
the endpoint may return a business failure in the same envelope.

### `POST /api/v2/bank-accounts/register`

Request body:

```json
{
  "bank_code": "<bank-code>",
  "account_no": "<account-number>",
  "account_name": "<account-owner>"
}
```

`bank_code`, `account_no`, and `account_name` are strings. The response uses
the GoPay Merchant App envelope with provider-defined `data`.

### `POST /api/v2/bank-accounts/verify`

Request body:

```json
{
  "verification_token": "<verification-token>"
}
```

`verification_token` is the value issued by the provider after registration.
The response uses the GoPay Merchant App envelope with provider-defined
`data`.

## `GET /api/profile`

### Contract

| Property        | Value                                |
| --------------- | ------------------------------------ |
| Host            | GoPay Merchant App                   |
| Header profile  | GoPay Merchant App request headers   |
| Authentication  | Bearer token and signed headers      |
| Selected outlet | `*` or an authorized concrete outlet |
| Success status  | HTTP `200`                           |

### Request

No query string or request body.

### Success response

The response uses the GoPay Merchant App success envelope. `data` contains:

| Field               | Type              |
| ------------------- | ----------------- |
| `user`              | `ProfileUser`     |
| `merchant`          | `MerchantProfile` |
| `onboarding_status` | string            |

`ProfileUser` fields:

| Field                  | Type                                        |
| ---------------------- | ------------------------------------------- |
| `id`                   | integer                                     |
| `email`                | string                                      |
| `email_verified`       | boolean                                     |
| `full_name`            | string                                      |
| `has_eligible_outlets` | boolean                                     |
| `onboarding_source`    | string                                      |
| `permissions`          | array of `{ name: string, value: boolean }` |
| `phone`                | string                                      |
| `phone_verified`       | boolean                                     |
| `roles`                | string array                                |
| `scopes`               | object mapping scope names to string arrays |

`MerchantProfile` fields:

| Field              | Type            |
| ------------------ | --------------- |
| `id`               | string          |
| `email`            | string          |
| `phone`            | string          |
| `outlet_name`      | string          |
| `outlet_address`   | string          |
| `outlet_city`      | string          |
| `outlet_latitude`  | string          |
| `outlet_longitude` | string          |
| `kyc_status`       | string          |
| `feature_types`    | string array    |
| `aspi`             | `MerchantASPI`  |
| `pops`             | `MerchantPOP[]` |
| `tags`             | `MerchantTags`  |

Nested merchant fields:

| Type               | Fields                                                                                                                                                    |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MerchantASPI`     | `nmid: string`, `onboarding_status: string`                                                                                                               |
| `MerchantPOP`      | `pop_id: string`, `qr_type: "PRIMARY" \| "SINGLE"`, `status: string`, `gopay: MerchantGopayPOP`                                                           |
| `MerchantGopayPOP` | `acquired_by`, `aspi_qr_image_url`, `aspi_qr_string`, `aspi_terminal_id`, `gopay_pop_type`, `gopay_qr_string`, `gopay_receiver_id`, `status`; all strings |
| `MerchantTags`     | required string arrays `brand`, `entity`; optional string arrays `generic_internal`, `gopay_merchant_type`, `merchant_id`, `organization`                 |

### Errors

| Condition                | HTTP  | Code or message              | Body                                                    |
| ------------------------ | ----- | ---------------------------- | ------------------------------------------------------- |
| Authentication missing   | `400` | `Invalid Authentication`     | Direct gateway body                                     |
| Token invalid or expired | `401` | `Invalid/Expired token`      | Direct gateway body                                     |
| Outlet not authorized    | `403` | `GENERAL_ERROR_UNAUTHORIZED` | GoPay Merchant App failure envelope with empty `errors` |

### Limits and behavior

With selected outlet `*`, the response still includes one merchant profile in
`data.merchant`. Use the outlet listing when the account may control more than
one outlet.

## `GET /api/outlets`

### Contract

| Property        | Value                              |
| --------------- | ---------------------------------- |
| Host            | GoPay Merchant App                 |
| Header profile  | GoPay Merchant App request headers |
| Authentication  | Bearer token and signed headers    |
| Selected outlet | `*`                                |
| Success status  | HTTP `200`                         |

### Request

No query string or request body.

### Success response

The success envelope includes `http_status`. `data` contains:

| Field                  | Type       |
| ---------------------- | ---------- |
| `outlets`              | `Outlet[]` |
| `meta.size`            | integer    |
| `meta.total`           | integer    |
| `meta.total_suspended` | integer    |

Each `Outlet` contains every `MerchantProfile` field plus:

| Field                           | Type         |
| ------------------------------- | ------------ |
| `business_categories`           | string array |
| `employee_count`                | integer      |
| `outlet_postal_code`            | string       |
| `suspension_status`             | string       |
| `product.gopay.status`          | string       |
| `product.ppob.status`           | string       |
| `product.cashin_cashout.status` | string       |

### Errors

| Condition                | HTTP  | Message                  | Body                |
| ------------------------ | ----- | ------------------------ | ------------------- |
| Authentication missing   | `400` | `Invalid Authentication` | Direct gateway body |
| Token invalid or expired | `401` | `Invalid/Expired token`  | Direct gateway body |

### Limits and behavior

An unknown selected-outlet header does not restrict this endpoint and still
returns HTTP `200`. The wildcard `*` requests the full outlet list.

## `POST /api/transactions/charge/qris-link`

### Contract

| Property        | Value                              |
| --------------- | ---------------------------------- |
| Host            | GoPay Merchant App                 |
| Header profile  | GoPay Merchant App request headers |
| Authentication  | Bearer token and signed headers    |
| Selected outlet | Authorized concrete outlet         |
| Success status  | HTTP `200`                         |
| Money unit      | IDR                                |

### Request

```json
{
  "transaction_details": {
    "gross_amount": 15000
  },
  "qris": {
    "dynamic_qris_label": "Invoice INV-1042"
  }
}
```

| Field                              | Type                                       | Required | Constraint                                            |
| ---------------------------------- | ------------------------------------------ | -------- | ----------------------------------------------------- |
| `transaction_details`              | object                                     | Yes      | Must contain `gross_amount`                           |
| `transaction_details.gross_amount` | integer number or canonical integer string | Yes      | `1` through `10000000`                                |
| `qris`                             | object                                     | Yes      | Required by this contract                             |
| `qris.dynamic_qris_label`          | string                                     | No       | Empty string by default; maximum 40 UTF-16 code units |

### Raw amount behavior

The service parses numeric JSON values before creating the QRIS amount:

| Input                                                                 | Result                                                          |
| --------------------------------------------------------------------- | --------------------------------------------------------------- |
| Number from `1` through `10000000`                                    | Accepted                                                        |
| Positive fractional number                                            | Truncated toward zero before validation and response formatting |
| Number below `1` after truncation                                     | HTTP `400`, error `400105`                                      |
| Number above `10000000` after truncation                              | HTTP `400`, error `400105`                                      |
| Integer string from `"1"` through `"10000000"`                        | Accepted                                                        |
| String with leading zeros, a leading plus sign, or surrounding spaces | Parsed as an integer by the service                             |
| Decimal string such as `"1.0"` or `"1.5"`                             | HTTP `400`, error `400105`                                      |
| Scientific-notation string such as `"1e3"`                            | HTTP `400`, error `400105`                                      |
| Empty or non-numeric string                                           | HTTP `400`                                                      |
| `null`, boolean, object, or array                                     | HTTP `400`                                                      |

The request contract accepts integer numbers and canonical positive integer
strings. Fractional values and permissive string forms are invalid.

### Label behavior

The limit is 40 UTF-16 code units, not 40 grapheme clusters or Unicode code
points. ASCII and characters such as `é` use one code unit. An emoji outside
the Basic Multilingual Plane uses two. A combining sequence such as `e` plus a
combining accent also uses two.

The request requires the `qris` object and a string label when a label is
provided. Objects and arrays are invalid label values.

### Success response

The GoPay Merchant App success envelope contains `data` with these fields:

| Field                | Type                     | Description                                             |
| -------------------- | ------------------------ | ------------------------------------------------------- |
| `status_code`        | string literal `201`     | Upstream creation status                                |
| `status_message`     | string                   | Upstream status text                                    |
| `transaction_id`     | string                   | Transaction UUID                                        |
| `order_id`           | string                   | Generated order identifier                              |
| `merchant_id`        | string                   | Selected outlet ID                                      |
| `gross_amount`       | decimal string           | Truncated integer IDR formatted with two decimal places |
| `currency`           | string literal `IDR`     | Currency                                                |
| `payment_type`       | string literal `qris`    | Payment method                                          |
| `transaction_time`   | string                   | Creation timestamp                                      |
| `transaction_status` | string literal `pending` | Initial transaction state                               |
| `fraud_status`       | string                   | Fraud decision                                          |
| `actions`            | `QRISAction[]`           | QR rendering links                                      |
| `acquirer`           | string                   | Acquirer name                                           |
| `qr_string`          | string                   | QRIS payload                                            |
| `expiry_time`        | string                   | Expiration timestamp                                    |
| `merchant`           | `QRISMerchant`           | Merchant data embedded in the payment page              |
| `payment_link`       | string                   | Hosted payment URL                                      |

Each `QRISAction` contains `name: string`, `method: string`, and `url: string`.

`QRISMerchant` fields:

| Field                    | Type   |
| ------------------------ | ------ |
| `merchant_name`          | string |
| `merchant_address`       | string |
| `nmid`                   | string |
| `merchant_city`          | string |
| `aspi_onboarding_status` | string |

### Errors

| Condition                                 | HTTP  | Code or message              | Body                                |
| ----------------------------------------- | ----- | ---------------------------- | ----------------------------------- |
| Authentication missing                    | `400` | `Invalid Authentication`     | Direct gateway body                 |
| Token invalid or expired                  | `401` | `Invalid/Expired token`      | Direct gateway body                 |
| Unknown outlet                            | `403` | `GENERAL_ERROR_UNAUTHORIZED` | GoPay Merchant App failure envelope |
| Wildcard outlet `*`                       | `404` | error `400103`               | GoPay Merchant App failure envelope |
| Body or `transaction_details` missing     | `400` | error `400104`               | GoPay Merchant App failure envelope |
| `gross_amount` missing, `null`, or empty  | `400` | error `400104`               | GoPay Merchant App failure envelope |
| Amount outside the accepted range or type | `400` | error `400105`               | GoPay Merchant App failure envelope |
| Label exceeds 40 UTF-16 code units        | `400` | error `400105`               | GoPay Merchant App failure envelope |
| Label is an object or array               | `400` | error `400105`               | GoPay Merchant App failure envelope |

Input failures use action code `GENERAL_ERROR_BAD_REQUEST` and action type
`SHOW_ERROR_DIALOG`. The `entity` field varies with the rejected field and can
be `transaction_details`, `transaction_details.gross_amount`, `user`, or
`gopay-merchant-bff`.

### Limits and behavior

- The generated transaction is immediately readable from the status endpoint
  as `pending`.
- Unified detail can return `404` for a short period after creation.
- The QRIS expiry timestamp is 24 hours after `transaction_time` for this flow.
- Do not retry creation automatically after a timeout or connection reset.
  Reconcile journals first because the server may have created the charge.
- Treat `qr_string` and `payment_link` as payment credentials. Do not log them.

The next three routes are one provider operation: confirm the current limits,
submit a manual QRIS settlement, then read its detail. The word `payout` in
these routes means a manual QRIS settlement from GoPay Merchant App. It is
separate from a GoPay App Web bank or e-wallet transfer.

## `GET /api/v1/payout-confirm`

### Contract

| Property        | Value                              |
| --------------- | ---------------------------------- |
| Host            | GoPay Merchant App                 |
| Header profile  | GoPay Merchant App request headers |
| Authentication  | Bearer token and signed headers    |
| Selected outlet | Authorized concrete outlet         |
| Success status  | HTTP `200`                         |
| Money unit      | IDR                                |

### Request

Query string:

| Parameter     | Type   | Required | Value  |
| ------------- | ------ | -------- | ------ |
| `wallet_type` | string | Yes      | `qris` |

The signed `requestURI` must include `?wallet_type=qris` exactly as sent.

### Success response

The success envelope includes `http_status`. `data` contains:

| Field                   | Type            | Description                                  |
| ----------------------- | --------------- | -------------------------------------------- |
| `wallet_type`           | string          | Wallet used for payout                       |
| `effective_balance`     | number          | Balance available under current payout rules |
| `odp_remaining_limit`   | number          | Remaining on-demand payout limit             |
| `odp_overflow_balance`  | number          | Balance above the on-demand limit            |
| `max_settlement_amount` | number          | Maximum amount accepted by payout submission |
| `min_settlement_amount` | number          | Minimum amount accepted by payout submission |
| `is_amount_editable`    | boolean         | Whether the payout UI may edit the amount    |
| `payout_account`        | `PayoutAccount` | Destination bank account                     |

`PayoutAccount` fields:

| Field                 | Type   |
| --------------------- | ------ |
| `bank_code`           | string |
| `account_no`          | string |
| `owner_name`          | string |
| `bank_name`           | string |
| `bank_icon`           | string |
| `daily_schedule_time` | string |

### Errors

| Condition                | HTTP  | Code or message              | Body                                                    |
| ------------------------ | ----- | ---------------------------- | ------------------------------------------------------- |
| Authentication missing   | `400` | `Invalid Authentication`     | Direct gateway body                                     |
| Token invalid or expired | `401` | `Invalid/Expired token`      | Direct gateway body                                     |
| `wallet_type` omitted    | `500` | `GENERAL_ERROR_SYSTEM_ISSUE` | GoPay Merchant App failure envelope with empty `errors` |
| Unsupported wallet type  | `422` | error `400421`               | GoPay Merchant App failure envelope                     |
| Unknown outlet           | `404` | error `400103`               | GoPay Merchant App failure envelope                     |
| Wildcard outlet `*`      | `404` | error `400103`               | GoPay Merchant App failure envelope                     |

### Limits and behavior

The endpoint only reads payout inputs. It does not reserve balance or submit a
payout. Use `min_settlement_amount`, `max_settlement_amount`, and
`is_amount_editable` together when building an amount form. Bank account fields
contain sensitive data and should not be logged.

## `POST /api/payouts/manual`

### Contract

| Property        | Value                              |
| --------------- | ---------------------------------- |
| Host            | GoPay Merchant App                 |
| Header profile  | GoPay Merchant App request headers |
| Authentication  | Bearer token and signed headers    |
| Selected outlet | Authorized concrete outlet         |
| Success status  | HTTP `200`                         |
| Money unit      | IDR                                |

### Request

Serialize this object as compact JSON:

```json
{
  "amount": 10000,
  "wallet_type": "qris"
}
```

| Field         | Type                  | Required | Construction                                                          |
| ------------- | --------------------- | -------- | --------------------------------------------------------------------- |
| `amount`      | positive integer      | Yes      | Whole-IDR amount chosen within the current payout confirmation limits |
| `wallet_type` | string literal `qris` | Yes      | Always send `qris` for the payout balance documented here             |

Set `Content-Length` to the UTF-8 byte length of this exact serialization and
build `X-E1` from the same bytes. `X-Selected-Outlet` and the outlet used for
payout confirmation must identify the same concrete outlet.

### Success response

```json
{
  "success": true,
  "errors": [],
  "action": {},
  "data": {
    "payout_id": "P0123456789abcd",
    "detail_path": "/api/v3/histories/payouts/P0123456789abcd"
  }
}
```

| Field              | Type   | Description                                                            |
| ------------------ | ------ | ---------------------------------------------------------------------- |
| `data.payout_id`   | string | Identifier assigned to the payout                                      |
| `data.detail_path` | string | Relative GoPay Merchant App path for the manual QRIS settlement detail |

The success envelope does not include `http_status`.

### Errors

| Condition                                                                  | HTTP  | Code or message                                     | Body                                |
| -------------------------------------------------------------------------- | ----- | --------------------------------------------------- | ----------------------------------- |
| Authentication missing                                                     | `400` | `Invalid Authentication`                            | Direct gateway body                 |
| Token invalid or expired                                                   | `401` | `Invalid/Expired token`                             | Direct gateway body                 |
| Payout rule rejects an absent, null, zero, negative, or unavailable amount | `422` | error `400424` or `400425`, action `PAYOUT_FAILED`  | GoPay Merchant App failure envelope |
| `amount` has an object shape                                               | `400` | error `400105`, action `GENERAL_ERROR_BAD_REQUEST`  | GoPay Merchant App failure envelope |
| Unknown outlet                                                             | `403` | action `GENERAL_ERROR_UNAUTHORIZED`; empty `errors` | GoPay Merchant App failure envelope |
| Wildcard outlet `*`                                                        | `400` | error `400105` on `x-selected-outlet`               | GoPay Merchant App failure envelope |

Errors `400424` and `400425` use `entity: "payout"` and can use the same
localized message stating that the requested payout exceeds available funds.
Treat the numeric code and current confirmation values as authoritative rather
than classifying the error from its translated message alone.

### Limits and behavior

Read payout confirmation immediately before submission. Require:

- `amount >= min_settlement_amount`
- `amount <= max_settlement_amount`
- `amount <= effective_balance`

The limits can become stale between confirmation and submission. A success
response means the payout was accepted and the available balance can change
immediately. Read `detail_path` or journals to determine the resulting state.

This request has no caller-provided idempotency key. Do not repeat it after a
timeout, connection reset, or lost response until the payout has been
reconciled through payout detail and journals.

## `GET /api/v3/histories/payouts/{payout_id}`

### Contract

| Property        | Value                                |
| --------------- | ------------------------------------ |
| Host            | GoPay Merchant App                   |
| Header profile  | GoPay Merchant App request headers   |
| Authentication  | Bearer token and signed headers      |
| Selected outlet | `*` or an authorized concrete outlet |
| Success status  | HTTP `200`                           |
| Data style      | Localized presentation model         |

### Request

URL-encode the payout ID returned as `data.payout_id`, then append it to the
path. There is no query string or request body. The `detail_path` returned by
payout submission is the same relative path and can be used directly.

### Success response

```json
{
  "success": true,
  "errors": [],
  "action": {},
  "data": {
    "header": {
      "label": "Payout detail"
    },
    "body": {
      "contents": []
    }
  }
}
```

| Field                | Type                    | Description                   |
| -------------------- | ----------------------- | ----------------------------- |
| `data.header.label`  | string                  | Localized page title          |
| `data.body.contents` | `PayoutDetailSection[]` | Ordered presentation sections |

`PayoutDetailSection` fields:

| Field  | Type                     | Value                       |
| ------ | ------------------------ | --------------------------- |
| `type` | string literal `section` | Section discriminator       |
| `rows` | `PayoutDetailRow[]`      | Ordered rows in the section |

`PayoutDetailRow` fields:

| Field        | Type   | Presence                                     |
| ------------ | ------ | -------------------------------------------- |
| `type`       | string | Always                                       |
| `label`      | string | Optional                                     |
| `value`      | string | Optional                                     |
| `color`      | string | Optional hexadecimal display color           |
| `icon`       | string | Optional HTTPS icon URL                      |
| `copy_value` | string | Optional unformatted value for a copy action |

Row `type` values are `title`, `subtitle`, `separator`, `color`, `copy`,
`default`, and `footer`. The rows can contain the formatted amount, short
reference, localized status, payout ID, time, masked destination account,
masked owner name, outlet name, and total amount. Which semantic value appears
in a row is identified by its localized `label`, not by a stable field name.

### Errors

| Condition                | HTTP  | Code or message                                              | Body                                |
| ------------------------ | ----- | ------------------------------------------------------------ | ----------------------------------- |
| Authentication missing   | `400` | `Invalid Authentication`                                     | Direct gateway body                 |
| Token invalid or expired | `401` | `Invalid/Expired token`                                      | Direct gateway body                 |
| Payout ID not found      | `404` | error `400414` on `payout`, action `GENERAL_ERROR_NOT_FOUND` | GoPay Merchant App failure envelope |
| Unknown outlet           | `403` | action `GENERAL_ERROR_UNAUTHORIZED`; empty `errors`          | GoPay Merchant App failure envelope |

### Limits and behavior

The wildcard outlet is accepted. This endpoint is presentation-oriented:
labels, colors, icon URLs, masking, and formatted currency can change without
changing the journal contract. Use the payout journal record for machine
state, timestamps, amounts, and payout metadata.

## `GET /api/transactions/{transaction_id}/status`

### Contract

| Property        | Value                              |
| --------------- | ---------------------------------- |
| Host            | GoPay Merchant App                 |
| Header profile  | GoPay Merchant App request headers |
| Authentication  | Bearer token and signed headers    |
| Selected outlet | Authorized concrete outlet         |
| Success status  | HTTP `200`                         |
| Money unit      | IDR                                |

### Request

Replace `{transaction_id}` with the URL-encoded transaction ID. There is no
query string or request body. Because the request has no body, `X-E1` uses the
MD5 of an empty byte string.

### Success response

The GoPay Merchant App success envelope contains `data` with these fields:

| Field                | Type                  | Presence                                                 |
| -------------------- | --------------------- | -------------------------------------------------------- |
| `transaction_time`   | string                | Always                                                   |
| `gross_amount`       | decimal string        | Always; major-unit IDR                                   |
| `currency`           | string literal `IDR`  | Always                                                   |
| `order_id`           | string                | Always                                                   |
| `payment_type`       | string literal `qris` | Always                                                   |
| `signature_key`      | string                | Always                                                   |
| `status_code`        | string                | Always                                                   |
| `transaction_id`     | string                | Always                                                   |
| `short_id`           | string                | Always                                                   |
| `transaction_status` | string                | Always                                                   |
| `fraud_status`       | string                | Always                                                   |
| `expiry_time`        | string                | Always                                                   |
| `merchant_id`        | string                | Always                                                   |
| `settlement_time`    | string                | Settlement, partial-refund, and current refund responses |
| `transaction_type`   | string                | Settlement, partial-refund, and current refund responses |
| `issuer`             | string                | Settlement, partial-refund, and current refund responses |
| `acquirer`           | string                | Settlement, partial-refund, and current refund responses |

Success bodies are available for these transaction states:

| `transaction_status` | Additional fields                                           |
| -------------------- | ----------------------------------------------------------- |
| `pending`            | None                                                        |
| `settlement`         | `settlement_time`, `transaction_type`, `issuer`, `acquirer` |
| `cancel`             | None                                                        |
| `expire`             | None                                                        |
| `partial_refund`     | `settlement_time`, `transaction_type`, `issuer`, `acquirer` |
| `refund`             | `settlement_time`, `transaction_type`, `issuer`, `acquirer` |

Current fully refunded transactions return `transaction_status: "refund"`.
Some older fully refunded history records fail on this path instead; use
unified detail and journals as the compatibility fallback.

### Errors

| Condition                                                | HTTP  | Code or message                                     | Body                                |
| -------------------------------------------------------- | ----- | --------------------------------------------------- | ----------------------------------- |
| Authentication missing                                   | `400` | `Invalid Authentication`                            | Direct gateway body                 |
| Token invalid or expired                                 | `401` | `Invalid/Expired token`                             | Direct gateway body                 |
| Unknown outlet                                           | `403` | `GENERAL_ERROR_UNAUTHORIZED`                        | GoPay Merchant App failure envelope |
| Wildcard outlet `*`                                      | `404` | error `400103`                                      | GoPay Merchant App failure envelope |
| Transaction not found                                    | `404` | error `400102`, action `GENERAL_ERROR_NOT_FOUND`    | GoPay Merchant App failure envelope |
| Payout ID supplied as transaction ID                     | `404` | error `400102`                                      | GoPay Merchant App failure envelope |
| Fully refunded history record not supported by this path | `500` | error `500101`, action `GENERAL_ERROR_SYSTEM_ISSUE` | GoPay Merchant App failure envelope |

### Limits and behavior

This is the machine-oriented transaction read. It becomes available before
unified detail after QRIS creation. Do not derive refund history or UI actions
from this response; those fields belong to unified detail and journals.

The GoPay Merchant App service can return HTTP `500` with error `500101` for a
fully refunded record even though newly refunded records return a
normal `refund` body. Treat `500101` as a known compatibility limitation, not
as evidence that the refund failed. Read unified detail and journals until the
upstream status service handles those older records.

## `GET /api/v1/unified-histories/transactions/{transaction_id}`

### Contract

| Property        | Value                                |
| --------------- | ------------------------------------ |
| Host            | GoPay Merchant App                   |
| Header profile  | GoPay Merchant App request headers   |
| Authentication  | Bearer token and signed headers      |
| Selected outlet | `*` or an authorized concrete outlet |
| Success status  | HTTP `200`                           |
| Data style      | Presentation model                   |

### Request

Replace `{transaction_id}` with the URL-encoded transaction ID. There is no
query string or request body. The wildcard selected outlet is accepted for
this endpoint.

### Success response

```json
{
  "success": true,
  "errors": [],
  "action": {},
  "data": {
    "header": {
      "label": ""
    },
    "body": {
      "contents": []
    },
    "footer": {
      "rows": []
    }
  }
}
```

Top-level `data` fields:

| Field           | Type                              |
| --------------- | --------------------------------- |
| `header.label`  | string                            |
| `body.contents` | `UnifiedContent[]`                |
| `body.footers`  | optional array of footer sections |
| `footer.rows`   | `UnifiedFooterRow[]`              |

`UnifiedContent` has two forms:

| `type`    | Fields                                                  |
| --------- | ------------------------------------------------------- |
| `section` | optional `label: string`, required `rows: UnifiedRow[]` |
| `notif`   | required `label: string`; no `rows` field               |

`UnifiedRow` fields:

| Field   | Type   | Presence |
| ------- | ------ | -------- |
| `type`  | string | Always   |
| `label` | string | Optional |
| `value` | string | Optional |
| `color` | string | Optional |
| `icon`  | string | Optional |

Row `type` values are `avatar`, `title`, `caption`, `badge`, `separator`,
`footer`, `color`, `copy`, `default`, and `warning`. A body footer section uses
`type: "section"` and contains `rows`; fully refunded detail can place a
`warning` row there.

`UnifiedFooterRow` fields:

| Field                    | Type                                           | Presence                                             |
| ------------------------ | ---------------------------------------------- | ---------------------------------------------------- |
| `type`                   | string literal `button`                        | Always                                               |
| `label`                  | string                                         | Always                                               |
| `status`                 | string                                         | Always; `active` or `disabled` in transaction states |
| `action`                 | `OPEN_REFUND_PAGE` or `OPEN_DYNAMIC_QRIS_PAGE` | Always                                               |
| `arguments`              | `UnifiedFooterArguments`                       | Always                                               |
| `dynamic_qris_arguments` | `DynamicQRISArguments`                         | Pending QRIS action only                             |

`DynamicQRISArguments` fields are all strings:

`amount`, `aspi_onboarding_status`, `dynamic_qris_label`, `expiry_time`,
`merchant_address`, `merchant_city`, `merchant_id`, `merchant_name`, `nmid`,
`payment_link`, `qr_string`, `reference_id`, and `transaction_id`.

`UnifiedFooterArguments` can contain any dynamic QRIS argument plus:

| Field                        | Type                                        |
| ---------------------------- | ------------------------------------------- |
| `icon_url`                   | string                                      |
| `original_amount`            | formatted string                            |
| `refund_histories`           | array of `{ amount: string, time: string }` |
| `refund_id`                  | string                                      |
| `refund_warning_description` | string                                      |
| `refund_warning_title`       | string                                      |
| `remaining_gross_amount`     | formatted string                            |
| `show_refund_warning`        | boolean                                     |
| `transaction_label`          | string                                      |

State-specific presentation behavior:

| Transaction state | Content and action behavior                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------------- |
| `pending`         | Active `OPEN_DYNAMIC_QRIS_PAGE` button with QRIS arguments                                         |
| `settlement`      | Refund notification and active `OPEN_REFUND_PAGE` button                                           |
| `partial_refund`  | Refund notification, `badge` rows, refund history, and active refund button when an amount remains |
| `refund`          | `badge` rows, refund history, warning body footer, and disabled refund button                      |
| `cancel`          | Disabled refund button                                                                             |
| `expire`          | Disabled refund button                                                                             |

### Errors

| Condition                            | HTTP  | Code or message                                  | Body                                |
| ------------------------------------ | ----- | ------------------------------------------------ | ----------------------------------- |
| Authentication missing               | `400` | `Invalid Authentication`                         | Direct gateway body                 |
| Token invalid or expired             | `401` | `Invalid/Expired token`                          | Direct gateway body                 |
| Unknown outlet                       | `403` | `GENERAL_ERROR_UNAUTHORIZED`                     | GoPay Merchant App failure envelope |
| Transaction not found                | `404` | error `400414`, action `GENERAL_ERROR_NOT_FOUND` | GoPay Merchant App failure envelope |
| Payout ID supplied as transaction ID | `404` | error `400414`                                   | GoPay Merchant App failure envelope |
| New QRIS not indexed yet             | `404` | error `400414`                                   | Same not-found envelope             |

### Limits and behavior

This endpoint returns localized, formatted presentation data. Labels, formatted
currency values, colors, and icon URLs may change independently of accounting
fields. Use transaction status and journals for business logic.

The endpoint is eventually consistent after QRIS creation. If the status path
returns `pending` and unified detail returns `404`, poll with bounded backoff.

## `POST /api/transactions/{transaction_id}/cancel`

### Contract

| Property           | Value                              |
| ------------------ | ---------------------------------- |
| Host               | GoPay Merchant App                 |
| Header profile     | GoPay Merchant App request headers |
| Authentication     | Bearer token and signed headers    |
| Selected outlet    | Authorized concrete outlet         |
| Success status     | HTTP `200`                         |
| Valid source state | `pending`                          |

### Request

Replace `{transaction_id}` with the URL-encoded transaction ID. There is no
query string or request body. `Content-Length` is omitted and `X-E1` signs an
empty body.

### Success response

The GoPay Merchant App success envelope contains `data`:

| Field                | Type                    | Value or meaning               |
| -------------------- | ----------------------- | ------------------------------ |
| `status_code`        | string literal `200`    | Upstream cancellation status   |
| `transaction_time`   | string                  | Original transaction timestamp |
| `gross_amount`       | decimal string          | Major-unit IDR                 |
| `currency`           | string literal `IDR`    | Currency                       |
| `order_id`           | string                  | Order identifier               |
| `payment_type`       | string literal `qris`   | Payment method                 |
| `transaction_id`     | string                  | Cancelled transaction ID       |
| `transaction_status` | string literal `cancel` | New state                      |
| `fraud_status`       | string                  | Fraud decision                 |
| `merchant_id`        | string                  | Selected outlet ID             |

### Errors

| Condition                                                      | HTTP  | Code or message                                          | Body                                |
| -------------------------------------------------------------- | ----- | -------------------------------------------------------- | ----------------------------------- |
| Authentication missing                                         | `400` | `Invalid Authentication`                                 | Direct gateway body                 |
| Token invalid or expired                                       | `401` | `Invalid/Expired token`                                  | Direct gateway body                 |
| Unknown outlet                                                 | `403` | `GENERAL_ERROR_UNAUTHORIZED`                             | GoPay Merchant App failure envelope |
| Wildcard outlet `*`                                            | `404` | error `400103`                                           | GoPay Merchant App failure envelope |
| Transaction ID not found                                       | `404` | error `400102`, action `GENERAL_ERROR_NOT_FOUND`         | GoPay Merchant App failure envelope |
| Already cancelled                                              | `412` | error `400113`, action `TRANSACTION_PRECONDITION_FAILED` | GoPay Merchant App failure envelope |
| Expired                                                        | `412` | error `400113`, action `TRANSACTION_PRECONDITION_FAILED` | GoPay Merchant App failure envelope |
| Settled                                                        | `412` | error `400113`, action `TRANSACTION_PRECONDITION_FAILED` | GoPay Merchant App failure envelope |
| Partially refunded                                             | `412` | error `400113`, action `TRANSACTION_PRECONDITION_FAILED` | GoPay Merchant App failure envelope |
| Fully refunded history ID not available on transaction service | `404` | error `400102`                                           | GoPay Merchant App failure envelope |

Error `400113` uses `entity: "transaction"` and message
`Status transaksi tidak dapat diubah`.

### Limits and behavior

Cancellation is not idempotent. A caller that repeats a successful request
receives HTTP `412`, not another success response. Treat a timeout as ambiguous:
read transaction status before deciding whether to report failure or retry.

## `POST /api/transactions/refund`

### Contract

| Property        | Value                              |
| --------------- | ---------------------------------- |
| Host            | GoPay Merchant App                 |
| Header profile  | GoPay Merchant App request headers |
| Authentication  | Bearer token and signed headers    |
| Selected outlet | Authorized concrete outlet         |
| Success status  | HTTP `200`                         |
| Money unit      | IDR                                |

### Request

```json
{
  "transaction_id": "11111111-2222-4333-8444-555555555555",
  "refund_id": "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  "merchant_id": "G000000000",
  "amount": 5000,
  "reason": "Customer refund"
}
```

| Field            | Type             | Required | Construction                                                                               |
| ---------------- | ---------------- | -------- | ------------------------------------------------------------------------------------------ |
| `transaction_id` | non-empty string | Yes      | Full transaction ID from status, unified detail, or the payin journal record               |
| `refund_id`      | non-empty string | Yes      | New application refund-operation ID; use UUID v4 unless an existing stable ID is available |
| `merchant_id`    | non-empty string | Yes      | Merchant ID for the transaction; normally the same concrete value as `X-Selected-Outlet`   |
| `amount`         | positive integer | Yes      | Whole-IDR refund amount, not journal hundredths                                            |
| `reason`         | string           | No       | Application explanation; send an empty string or omit the field when unused                |

The API does not require UUID syntax for `refund_id`, but the value must be
unique to the refund operation. Create it before sending the
request. Do not use the six-character presentation reference shown in unified
detail as `transaction_id`.

Serialize the body once as compact JSON. Set `Content-Length` from those UTF-8
bytes and build `X-E1` from the same serialization.

### Success response

```json
{
  "success": true,
  "errors": [],
  "action": {},
  "data": {
    "status_code": "200",
    "status_message": "Success, refund request is approved",
    "order_id": "merchant-order-11111111-2222-4333-8444-555555555555",
    "gross_amount": "5000.00",
    "transaction_status": "refund",
    "refund_amount": "5000.00"
  }
}
```

| Field                     | Type                         | Description                                    |
| ------------------------- | ---------------------------- | ---------------------------------------------- |
| `data.status_code`        | string literal `200`         | Upstream refund status                         |
| `data.status_message`     | string                       | Upstream approval message                      |
| `data.order_id`           | string                       | Order identifier assigned to the refund result |
| `data.gross_amount`       | decimal string               | Original transaction amount in IDR             |
| `data.transaction_status` | `partial_refund` or `refund` | Transaction state after applying the refund    |
| `data.refund_amount`      | decimal string               | Amount approved by this request in IDR         |

The success envelope does not include `http_status` and does not echo
`refund_id`. Keep the caller-generated ID with the refund operation.

### Errors

| Condition                               | HTTP  | Code or message                                                   | Body                                |
| --------------------------------------- | ----- | ----------------------------------------------------------------- | ----------------------------------- |
| Authentication missing                  | `400` | `Invalid Authentication`                                          | Direct gateway body                 |
| Token invalid or expired                | `401` | `Invalid/Expired token`                                           | Direct gateway body                 |
| Request has no JSON body                | `400` | error `400105`, action `GENERAL_ERROR_BAD_REQUEST`                | GoPay Merchant App failure envelope |
| Required fields missing or null         | `400` | error `400104`, action `GENERAL_ERROR_BAD_REQUEST`                | One error detail per missing field  |
| `amount` is zero or negative            | `400` | error `400105`, action `GENERAL_ERROR_BAD_REQUEST`                | GoPay Merchant App failure envelope |
| A field has an unsupported object shape | `400` | error `400105`, action `GENERAL_ERROR_BAD_REQUEST`                | GoPay Merchant App failure envelope |
| Transaction not found                   | `404` | error `400102` on `transaction`, action `GENERAL_ERROR_NOT_FOUND` | GoPay Merchant App failure envelope |
| Unknown outlet                          | `403` | action `GENERAL_ERROR_UNAUTHORIZED`; empty `errors`               | GoPay Merchant App failure envelope |
| Wildcard outlet `*`                     | `404` | error `400102` on `transaction`                                   | GoPay Merchant App failure envelope |

For an empty object, `errors` contains four `400104` entries. Their entities
are `amount`, `transactionId`, `refundId`, and `merchantId`; the service uses
camelCase entity names even though the request fields are snake_case.

### Limits and behavior

Only allow a refund when unified detail contains an active `OPEN_REFUND_PAGE`
action. The requested amount must not exceed the transaction's remaining
refundable amount. The amount is a positive integer.

`reason` is optional and is a string of at most 240 UTF-16 code units.

A full refund changes status to `refund`, disables the unified refund button,
adds a refund-history row, and reduces the effective payout balance by the
approved amount. Partial refunds use the same endpoint and leave the button
active while a refundable balance remains.

Do not automatically retry a timeout or connection failure. First read status,
unified detail, and journals. If application policy permits a retry of the same
operation, retain the original `refund_id`; generating another ID represents a
new refund request.
