# GoBiz Web endpoint specifications

## `POST /goid/login/request`

### Contract

| Property       | Value                   |
| -------------- | ----------------------- |
| Host           | GoBiz Web               |
| Header profile | GoBiz Web login headers |
| Authentication | None                    |
| Success status | HTTP `201`              |

### Request

```json
{
  "email": "merchant@example.com",
  "login_type": "password",
  "client_id": "go-biz-web-new"
}
```

| Field        | Type   | Required | Constraint                             |
| ------------ | ------ | -------- | -------------------------------------- |
| `email`      | string | Yes      | Must use email syntax accepted by GoID |
| `login_type` | string | Yes      | `password`                             |
| `client_id`  | string | Yes      | `go-biz-web-new`                       |

### Success response

```json
{
  "data": {},
  "success": true,
  "errors": []
}
```

The same success body is returned for a registered email and an unknown but
well-formed email. The response cannot be used for account discovery.

### Errors

| Condition               | HTTP  | `errors[0].code`                               | Body          |
| ----------------------- | ----- | ---------------------------------------------- | ------------- |
| Required fields missing | `400` | `goid:error:missing_field`                     | GoID envelope |
| Email syntax rejected   | `400` | `goid:error:validation:incorrect_email_format` | GoID envelope |

### Limits and behavior

This call starts the password login flow but does not return tokens. The token
request is a separate operation.

## `POST /goid/token`

### Contract

| Property       | Value                   |
| -------------- | ----------------------- |
| Host           | GoBiz Web               |
| Header profile | GoBiz Web token headers |
| Authentication | None                    |
| Success status | HTTP `200`              |

Both grant types return the token response shown below. A token pair obtained
elsewhere has the same wire shape.

### Request: password grant

```json
{
  "client_id": "go-biz-web-new",
  "grant_type": "password",
  "data": {
    "email": "merchant@example.com",
    "password": "merchant-password"
  }
}
```

### Request: refresh grant

```json
{
  "client_id": "go-biz-web-new",
  "grant_type": "refresh_token",
  "data": {
    "refresh_token": "stored-refresh-token"
  }
}
```

Password-grant fields:

| Field           | Type   | Required | Construction                                                            |
| --------------- | ------ | -------- | ----------------------------------------------------------------------- |
| `client_id`     | string | Yes      | Literal `go-biz-web-new`                                                |
| `grant_type`    | string | Yes      | Literal `password`                                                      |
| `data`          | object | Yes      | Password credential object                                              |
| `data.email`    | string | Yes      | Merchant login email supplied by the account owner                      |
| `data.password` | string | Yes      | Merchant login password; do not log or retain it with the token session |

Refresh-grant fields:

| Field                | Type   | Required | Construction                                                   |
| -------------------- | ------ | -------- | -------------------------------------------------------------- |
| `client_id`          | string | Yes      | Literal `go-biz-web-new`                                       |
| `grant_type`         | string | Yes      | Literal `refresh_token`                                        |
| `data`               | object | Yes      | Refresh credential object                                      |
| `data.refresh_token` | string | Yes      | Latest refresh token returned by login or the previous refresh |

### Success response

Password grant:

```json
{
  "access_token": "new-access-token",
  "refresh_token": "new-refresh-token",
  "dbl_enabled": true
}
```

Refresh grant:

```json
{
  "access_token": "new-access-token",
  "refresh_token": "new-refresh-token"
}
```

`access_token` and `refresh_token` are non-empty strings. `dbl_enabled` is a
boolean returned by the password grant and is absent from the refresh-grant
response. It is a service-provided DBL feature flag.

| Field           | Type    | Presence            | Use                                                    |
| --------------- | ------- | ------------------- | ------------------------------------------------------ |
| `access_token`  | string  | Both grants         | Send as the bearer token on GoBiz Web journal requests |
| `refresh_token` | string  | Both grants         | Supply it to the next refresh grant                    |
| `dbl_enabled`   | boolean | Password grant only | Service-provided DBL feature flag                      |

### Errors

| Condition                        | HTTP  | `errors[0].code`                                           | Body          |
| -------------------------------- | ----- | ---------------------------------------------------------- | ------------- |
| Empty body                       | `400` | `goid:error:missing_field`                                 | GoID envelope |
| Unknown `grant_type`             | `400` | `goid:error:validation`                                    | GoID envelope |
| Wrong email/password combination | `401` | `goid:error:unauthorized:wrong_email_password_combination` | GoID envelope |
| Invalid refresh token            | `401` | `goid:error:unauthorized`                                  | GoID envelope |

### Limits and behavior

A successful GoBiz Web refresh rotates both GoBiz Web tokens. Apply the two
returned values as one session update.

## `POST /journals/search`

Requires an authenticated GoBiz Web session. GoPay Merchant App tokens are not
sent to this host.

### Contract

| Property       | Value                                   |
| -------------- | --------------------------------------- |
| Host           | GoBiz Web                               |
| Header profile | GoBiz Web journal headers               |
| Authentication | Bearer token                            |
| Success status | HTTP `200`                              |
| Money unit     | 1/100 IDR for all journal amount fields |

### Request

```json
{
  "from": 0,
  "size": 50,
  "sort": {
    "time": {
      "order": "desc"
    }
  },
  "query": [
    {
      "op": "and",
      "clauses": [
        {
          "field": "type",
          "op": "in",
          "value": ["payin"]
        },
        {
          "field": "time",
          "op": "gte",
          "value": "2026-07-01T00:00:00Z"
        }
      ]
    }
  ]
}
```

| Field                     | Type                 | Required | Constraint                                       |
| ------------------------- | -------------------- | -------- | ------------------------------------------------ |
| `from`                    | integer              | Yes      | Pagination offset; zero is the normal first page |
| `size`                    | non-negative integer | Yes      | `0` returns only the total                       |
| `sort.time.order`         | string               | Yes      | `asc` or `desc`                                  |
| `query`                   | non-empty array      | Yes      | Each item has `op` and `clauses`                 |
| `query[].op`              | string               | Yes      | Provider boolean operator; `and` is supported    |
| `query[].clauses`         | array                | Yes      | May be empty                                     |
| `query[].clauses[].field` | string               | Yes      | Field selected by the journal service            |
| `query[].clauses[].op`    | string               | Yes      | Comparison operator                              |
| `query[].clauses[].value` | JSON value           | Yes      | Value appropriate for the field and operator     |

Time clauses support `gte` and `lte`; type clauses support `in`. Date-only
values are interpreted as midnight UTC.

### Success response

```json
{
  "success": true,
  "total": 0,
  "total_relation": "eq",
  "hits": [],
  "aggregations": {}
}
```

| Field            | Type           | Description                                        |
| ---------------- | -------------- | -------------------------------------------------- |
| `success`        | `true`         | Request result                                     |
| `total`          | integer        | Number of matching records                         |
| `total_relation` | string         | Relation used for `total`                          |
| `hits`           | `JournalHit[]` | Current page                                       |
| `aggregations`   | object         | Aggregation data; empty for the documented request |

### Journal hit fields

Every hit contains:

| Field          | Type                                                | Description                                 |
| -------------- | --------------------------------------------------- | ------------------------------------------- |
| `id`           | string                                              | Journal record ID                           |
| `reference_id` | string                                              | Related transaction or payout reference     |
| `merchant_id`  | string                                              | Merchant outlet ID                          |
| `type`         | `payin` or `payout`                                 | Record discriminator                        |
| `category`     | `incoming` or `internal`                            | `incoming` for payin, `internal` for payout |
| `status`       | `init`, `reverse`, `cancel`, `failed`, or `success` | Journal-layer state                         |
| `amount`       | number                                              | 1/100 IDR                                   |
| `currency`     | string                                              | Currency code                               |
| `time`         | string                                              | Event timestamp                             |
| `created_at`   | string                                              | Creation timestamp                          |
| `updated_at`   | string                                              | Last update timestamp                       |
| `version`      | integer                                             | Record version                              |
| `metadata`     | object                                              | Shape selected by `type`                    |

The journal-layer `status` is not the QRIS transaction state. For payins, read
`metadata.transaction.status` for `pending`, `settlement`, `cancel`, `expire`,
`partial_refund`, or `refund`.

### Payin metadata

Required payin metadata fields:

| Field                 | Type                          |
| --------------------- | ----------------------------- |
| `crc`                 | integer                       |
| `event_id`            | string                        |
| `merchant_type`       | string                        |
| `midtrans_partner_id` | string                        |
| `oms_channel_type`    | string                        |
| `oms_source`          | string                        |
| `procedure`           | string                        |
| `provider_metadata`   | `JournalProviderMetadata`     |
| `system`              | `{ dc: string, url: string }` |
| `transaction`         | `JournalTransaction`          |
| `updated_at`          | string                        |

Optional payin metadata fields:

| Field                                  | Type                     |
| -------------------------------------- | ------------------------ |
| `acquirer`                             | string                   |
| `acquirer_transaction_id`              | string                   |
| `external_promo_amount`                | number                   |
| `external_promo_campaign_id`           | string                   |
| `external_promo_promotion_id`          | string                   |
| `external_promo_promotion_source`      | string                   |
| `gopay`                                | `JournalGopay`           |
| `gopay_transaction_id`                 | string                   |
| `issuer`                               | string                   |
| `merchant_metadata.dynamic_qris_label` | string                   |
| `on_us`                                | boolean                  |
| `payment_details`                      | `JournalPaymentDetail[]` |
| `pseudo_qris`                          | boolean                  |

`JournalTransaction` fields:

| Field                               | Type                           | Presence             |
| ----------------------------------- | ------------------------------ | -------------------- |
| `api_response_code`                 | string                         | Always               |
| `business_type`                     | string                         | Always               |
| `charge_time`                       | string                         | Optional             |
| `currency`                          | string                         | Always               |
| `customer`                          | `JournalCustomer`              | Always               |
| `expire_time`                       | string                         | Optional             |
| `external_promo_details`            | `JournalExternalPromoDetail[]` | Always; may be empty |
| `fds_result`                        | `JournalFDSResult`             | Optional             |
| `fraud_status`                      | string                         | Always               |
| `gross_amount`                      | number                         | Always; 1/100 IDR    |
| `id`                                | string                         | Always               |
| `items`                             | JSON array                     | Always               |
| `merchant_id`                       | string                         | Always               |
| `metadata`                          | `JournalTransactionMetadata`   | Always               |
| `open_api_transaction`              | boolean                        | Optional             |
| `order_id`                          | string                         | Always               |
| `payment_type`                      | string                         | Always               |
| `pop.id`                            | string                         | Optional             |
| `real_gross_amount`                 | number                         | Always; 1/100 IDR    |
| `refunds`                           | `JournalRefund[]`              | Always; may be empty |
| `settlement_time`                   | string                         | Optional             |
| `status`                            | transaction status string      | Always               |
| `transaction_notification`          | object                         | Always               |
| `transaction_source.service`        | string                         | Optional             |
| `transaction_time`                  | string                         | Always               |
| `transaction_times.settlement_time` | string                         | Optional             |
| `version`                           | integer                        | Always               |

`JournalCustomer` contains optional string fields `email`, `first_name`,
`last_name`, and `phone`.

`JournalTransactionMetadata` is provider-dependent. These string fields may be
present:

`account_id`, `acquired_by`, `approval_code`, `aspi_qr_acquirer`,
`aspi_qr_data`, `aspi_qr_issuer`, `aspi_qr_off_us_invoice_number`,
`aspi_qr_payment_status`, `aspi_qr_transaction_type`, `channel_type`,
`checksum`, `customer_flow`, `deeplink_source`, `dynamic_qris_label`,
`external_merchant_name`, `internal_bucket_identifier`,
`INTERNAL_CHALLENGE_ID`, `internal_service`, `issuer_id`,
`merchant_cross_reference`, `merchant_cross_reference_id`, `merchant_pan`,
`partner_id`, `payment_widget_intent`, `qris_source_info`,
`retrieval_reference_number`, `service_id`, `service_type`, `switch_id`,
`switch_name`, `tags`, `transaction_type`, and `x-pop-id`.

It may also contain `fund_flow_instruction`:

| Field                               | Type             |
| ----------------------------------- | ---------------- |
| `id`                                | string           |
| `amount.currency_code`              | string           |
| `amount.value`                      | string           |
| `is_non_refundable`                 | boolean          |
| `is_refundable_from_funding_wallet` | optional boolean |
| `should_refund_fee_on_full_refund`  | optional boolean |
| `metadata`                          | object           |

`JournalProviderMetadata` contains `acquired_by: string`,
`metadata: JournalTransactionMetadata`, and optional `aspi` data.

`aspi` fields:

| Field              | Type              |
| ------------------ | ----------------- |
| `acquirer`         | string            |
| `issuer`           | string            |
| `transaction_type` | string            |
| `transaction-type` | string            |
| `data`             | `JournalASPIData` |

`JournalASPIData` fields:

| Field                       | Type                    |
| --------------------------- | ----------------------- |
| `acquirer_id`               | string                  |
| `additional_data`           | `JournalAdditionalData` |
| `additional_data_national`  | string                  |
| `amount`                    | number                  |
| `country_code`              | string                  |
| `merchant_category_code`    | string                  |
| `merchant_city`             | string                  |
| `merchant_criteria`         | string                  |
| `merchant_id`               | string                  |
| `merchant_name`             | string                  |
| `merchant_pan`              | string                  |
| `postal_code`               | string                  |
| `transaction_currency_code` | optional string         |
| `trx_fee_amount`            | number                  |

`JournalAdditionalData` requires `terminal_label: string`. Optional string
fields are `additional_consumer_data_request`, `additional_data_national`,
`bill_number`, `completion_product_indicator`, `customer_label`, `flow_type`,
`loyalty_number`, `merchant_channel`, `mobile_number`,
`purpose_of_transaction`, `qr_data`, `reference_label`, and `store_label`.

`JournalGopay` fields:

| Field                  | Type                     |
| ---------------------- | ------------------------ |
| `gopay_transaction_id` | string                   |
| `payment_details`      | `JournalPaymentDetail[]` |
| `payment_option_type`  | string                   |
| `source`               | string                   |

Each `JournalPaymentDetail` contains `amount: number`, `currency: string`, and
`option: string`.

`JournalFDSResult` contains the string fields `decision`, `reasons`, and
`rules`.

`JournalExternalPromoDetail` fields:

| Field           | Type                           |
| --------------- | ------------------------------ |
| `amount`        | number                         |
| `campaign_id`   | string                         |
| `code`          | string                         |
| `currency`      | string                         |
| `external_id`   | string                         |
| `id`            | string                         |
| `metadata`      | `JournalExternalPromoMetadata` |
| `promo_refunds` | JSON array                     |
| `promotion_id`  | string                         |
| `type`          | string                         |

`JournalExternalPromoMetadata` contains the string fields `brand_id`,
`cashback_promotion_id`, `cashback_sponsors`, `external_merchant_name`,
`parent_metadata`, `parent_transaction_reference`, `parent_transaction_type`,
`promo_code`, `promotion_budget_level`, and `promotion_source`. It also contains
`custom_variables.post_calculations`, a JSON array.

`JournalRefund` fields:

| Field                     | Type                     |
| ------------------------- | ------------------------ |
| `amount`                  | number; 1/100 IDR        |
| `bank_confirmed_at`       | string                   |
| `bank_response`           | string                   |
| `created_at`              | string                   |
| `id`                      | integer                  |
| `payment_details`         | `JournalPaymentDetail[]` |
| `provider_refund_id`      | string                   |
| `reason`                  | optional string          |
| `refund_key`              | string                   |
| `refund_method`           | string                   |
| `refund_type`             | string                   |
| `requested_refund_amount` | number; 1/100 IDR        |
| `uuid`                    | string                   |

### Payout metadata

Successful payout records use `type: "payout"`, `category: "internal"`, and
contain these metadata fields:

| Field                         | Type                                                             |
| ----------------------------- | ---------------------------------------------------------------- |
| `account_name`                | string                                                           |
| `account_no`                  | string                                                           |
| `bank_code`                   | string                                                           |
| `bank_name`                   | string                                                           |
| `cancelled_at`                | `null` on successful payouts; may be a string for another state  |
| `failed_at`                   | `null` on successful payouts; may be a string for another state  |
| `features`                    | string array                                                     |
| `gross_amount`                | number; 1/100 IDR                                                |
| `iris_error_code`             | `null` on successful payouts; may be a string for an error state |
| `iris_status`                 | string                                                           |
| `is_auto_payout`              | boolean                                                          |
| `merchant_id`                 | string                                                           |
| `metadata.is_balance_limited` | boolean                                                          |
| `net_amount`                  | number; 1/100 IDR                                                |
| `paid_at`                     | string on successful payouts                                     |
| `payout_id`                   | string                                                           |
| `reference_no`                | string                                                           |
| `requested_at`                | string                                                           |
| `source`                      | string                                                           |
| `status`                      | string                                                           |
| `wallet_id`                   | string or `null`                                                 |

Applications must treat payout state-dependent fields as optional. A failed or
cancelled payout can omit `paid_at` and populate its corresponding timestamp or
error field.

### Errors

| Condition                                             | HTTP  | Message or body                                                              |
| ----------------------------------------------------- | ----- | ---------------------------------------------------------------------------- |
| Authentication header missing or malformed            | `401` | Direct body with `invalid auth header`                                       |
| Token invalid or expired                              | `401` | Direct body with `Invalid/Expired token`                                     |
| Body or `query` missing                               | `400` | Journal validation envelope: `param is missing or the value is empty: query` |
| `query` is an empty array                             | `400` | Same missing-query message                                                   |
| `from`, `size`, `query`, or `sort` has the wrong type | `400` | Journal validation envelope listing each failed JSON path                    |
| Sort shape or order invalid                           | `400` | Journal validation envelope: `data at /sort failed to match the spec.`       |

### Limits and behavior

- `size: 0` returns `total` with an empty `hits` array.
- Page sizes of 200 and 201 are accepted. The service may support additional
  page sizes.
- A negative `from` offset is accepted by the service, but applications should
  use zero or a positive offset.
- Sort order is applied before pagination, not only within the current page.
- Type filters return `payin` or `payout` records. Without a type clause, both
  families can appear in the same page.
- Amounts remain numeric JSON values. Successful payout amounts may be encoded
  with a decimal suffix such as `.0`.
