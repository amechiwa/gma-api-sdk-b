# GoPay App Web endpoint specifications

## GoPay App Web wire endpoints

GoPay App Web responses use the `GoPay App Web envelope` described above. Every
route below requires `Authorization: Bearer <gopay-app-web-access-token>` and may
carry `X-Identity-Token`.

### `GET /api/v2/finance/balance/home`

No query string and no request body.

`data` is the wallet-home JSON object. A wallet balance is represented by the
provider's JSON fields, including `wallet_balance` when that field is present.
The value may be a number, string, object, or null according to the provider's
wallet response. Preserve the complete `data` object without renaming fields.

### `GET /api/v1/finance/earning/home`

Optional query parameters:

| Parameter    | Type   | Meaning                                     |
| ------------ | ------ | ------------------------------------------- |
| `start_time` | string | Inclusive start of the requested time range |
| `end_time`   | string | Inclusive end of the requested time range   |

No request body. The response data contains:

```json
{
  "earnings": {
    "value": 0,
    "overall": 0,
    "amount": 0,
    "currency": "IDR",
    "display_value": "<localized-amount>"
  }
}
```

The fields inside `earnings` are provider-defined and may be omitted.

### `GET /v1/transfers/beneficiaries`

Query parameters:

| Parameter               | Type             | Default |
| ----------------------- | ---------------- | ------- |
| `page`                  | positive integer | `1`     |
| `page_size`             | positive integer | `10`    |
| `hide_self_beneficiary` | boolean          | omitted |
| `account_type`          | string           | omitted |
| `company_code`          | string           | omitted |

No request body. `data` is an array of beneficiary objects. A beneficiary may
contain:

| Field                      | Type                    |
| -------------------------- | ----------------------- |
| `id`                       | string                  |
| `account_type`             | string                  |
| `destination_account_id`   | string                  |
| `image_url`                | string                  |
| `company_icon_url`         | string                  |
| `beneficiary_id`           | string                  |
| `beneficiary_name`         | string                  |
| `beneficiary_phone_no`     | string                  |
| `beneficiary_type`         | string                  |
| `account_id`               | string                  |
| `receiving_method_id`      | string                  |
| `company_name`             | string                  |
| `destination_country_code` | string                  |
| `destination_currency`     | string                  |
| `transferred_at`           | string                  |
| `is_self_account`          | boolean                 |
| `is_self`                  | boolean                 |
| `metadata`                 | object with `accounts` and `latest_company_icon_url` |
| `display`                  | `TransferDisplay`       |
| `trailing_menus`           | JSON array              |

`TransferDisplay` may contain `title`, `sub_title`, `subtitle`, `image_url`,
`company_icon_url`, and `is_enabled`.

The observed beneficiary-list response uses `id` as the beneficiary
identifier. Pass that value unchanged as `beneficiary_identifier` to
`GET /v1/transfers/beneficiary-profile`. A response may also contain
`beneficiary_id`; when both fields are present, use the provider's `id` value
from this list response.

The observed `metadata.accounts` value is a masked account summary string, and
`metadata.latest_company_icon_url` is an icon URL. These fields are
presentation data; `metadata.accounts` is not a transfer account ID.

### `GET /v1/transfers/beneficiary-history`

The query parameters and response shape are identical to
`GET /v1/transfers/beneficiaries`. `data` is an array of the same beneficiary
object shape.

### `GET /v1/transfers/beneficiary-profile`

Query parameters:

| Parameter                | Type   | Required | Default          |
| ------------------------ | ------ | -------- | ---------------- |
| `beneficiary_identifier` | string | Yes      | —                |
| `beneficiary_type`       | string | No       | `BENEFICIARY_ID` |
| `selected_account_id`    | string | No       | omitted          |
| `beneficiary_name`       | string | No       | omitted          |

No request body. `data` is:

```json
{
  "beneficiary_type": "<type>",
  "preferred_destination": {
    "icon_url": "<url>",
    "account_type": "<type>",
    "account_id": "<account-id>",
    "additional_details": {},
    "company_name": "<company>",
    "account_name": "<account-name>",
    "display": {},
    "id_type": "<id-type>",
    "company_code": "<company-code>",
    "id": "<destination-id>",
    "intent": "<intent>"
  },
  "destinations": [],
  "image_url": "<url>",
  "name": "<name>",
  "has_beneficiary_linked": true,
  "id": "<beneficiary-id>",
  "type": "<type>",
  "is_self": false,
  "is_verified": true
}
```

All fields in this response are provider-optional. A destination object uses
the fields shown in `preferred_destination`; `destinations` is an array of the
same object shape.

For a new e-wallet transfer, send the entered recipient number as
`beneficiary_identifier`, use `BENEFICIARY_PHONE_NO` as `beneficiary_type`,
and send the selected provider code as `beneficiary_name`. The response is the
source of truth for the destination: use its `id`, `id_type`, `account_id`,
`account_name`, and `company_code` exactly as returned.

Normalize an Indonesian recipient number to local `08…` form before this
request. Inputs beginning with `8`, `62`, or `+62` must be converted to the
same `08…` value. A bare `8…` identifier was rejected with HTTP `404` and
provider code `GoPay-15001`, while the corresponding `08…` identifier reached
the transfer flow successfully.

Do not read a saved destination list after the user selects an e-wallet
provider. `GET /v1/transfers/receiving-methods` supplies the provider picker;
it does not supply the recipient for the new-number flow.

### `GET /v1/transfers/receiving-methods`

No query string and no request body. The response lists receiving providers
that can be shown before the user enters a new recipient number:

```json
{
  "accounts": [
    {
      "id": "<provider-entry-id>",
      "company_name": "<provider-name>",
      "company_code": "<provider-code>",
      "account_name": "<provider-account-name>",
      "account_id": "<provider-account-id>",
      "account_type": "E_WALLET | GOPAY_WALLET",
      "is_active": true,
      "is_preferred": false,
      "is_blocked": false,
      "transfer_block": {
        "block_type": "<type>",
        "block_messages": []
      },
      "company_icon_url": "<url>",
      "additional_details": {},
      "display": {},
      "trailing_menus": []
    }
  ],
  "descriptions": []
}
```

Use `company_code` and `company_name` to build the provider picker. Group
duplicate provider entries by `company_code`, but do not use any returned
`account_id` as the new recipient number. After the user enters the number,
call `GET /v1/transfers/beneficiary-profile` as documented above.

### `GET /v1/transfers/settings`

This endpoint has two request forms. Use the saved-recipient form only after a
beneficiary profile has supplied a receiving-method ID. Use the direct form
when the provider has supplied an account ID and company code for a new
destination.

Saved-recipient query parameters:

| Parameter             | Type             | Required | Default               |
| --------------------- | ---------------- | -------- | --------------------- |
| `flow`                | string           | No       | `UMT`                 |
| `dest_id`             | string           | Yes      | —                     |
| `dest_type`           | string           | No       | `RECEIVING_METHOD_ID` |
| `amount`              | positive integer | Yes      | —                     |
| `currency`            | string           | No       | `IDR`                 |
| `disable_gift_banner` | boolean          | No       | `false`               |
| `beneficiary_id`      | string           | Yes      | —                     |
| `beneficiary_id_type` | string           | No       | `BENEFICIARY_ID`      |

Direct-destination query parameters:

| Parameter             | Type             | Required | Value                                  |
| --------------------- | ---------------- | -------- | -------------------------------------- |
| `flow`                | string           | No       | `direct_transfer`                      |
| `dest_id`             | string           | Yes      | Exact provider-supplied account ID     |
| `dest_type`           | string           | Yes      | Provider-supplied company code         |
| `amount`              | positive integer | Yes      | Whole-IDR transfer amount              |
| `currency`            | string           | No       | `IDR`                                  |
| `disable_gift_banner` | boolean          | No       | `false`                                |
| `beneficiary_id`      | string           | No       | Omit for a new direct destination     |
| `beneficiary_id_type` | string           | No       | `BENEFICIARY_ID` when `beneficiary_id` is sent |

No request body. `data` is an object containing transfer settings. Its keys are
provider-defined JSON values and must be preserved unchanged.

### `GET /v1/transfers/accounts`

This endpoint also has a saved-recipient form and a direct-destination form.

Saved-recipient query parameters:

| Parameter                | Type             | Required | Default             |
| ------------------------ | ---------------- | -------- | ------------------- |
| `intent`                 | string           | No       | `BANK_TRANSFER`     |
| `type`                   | string           | No       | `source`            |
| `amount`                 | positive integer | Yes      | —                   |
| `currency`               | string           | No       | `IDR`               |
| `beneficiary_identifier` | string           | Yes      | —                   |
| `beneficiary_type`       | string           | No       | `BENEFICIARY_ID`    |
| `receiving_method_id`    | string           | Yes      | —                   |

Direct-destination query parameters:

| Parameter                | Type             | Required | Value                              |
| ------------------------ | ---------------- | -------- | ---------------------------------- |
| `intent`                 | string           | No       | `BANK_TRANSFER` unless overridden  |
| `type`                   | string           | No       | `source`                           |
| `amount`                 | positive integer | Yes      | Whole-IDR transfer amount          |
| `currency`               | string           | No       | `IDR`                              |
| `account_id`             | string           | Yes      | Exact provider-supplied account ID |
| `company_code`           | string           | Yes      | Provider-supplied company code     |
| `beneficiary_identifier` | string           | No       | Optional beneficiary context       |
| `beneficiary_type`       | string           | No       | `BENEFICIARY_ID` when sent         |
| `receiving_method_id`    | string           | No       | Omitted for direct destinations    |

No request body. `data` may contain:

```json
{
  "has_gopay_savings": true,
  "methods": [{ "section_title": "<title>", "data": [] }],
  "subtitle": "<subtitle>",
  "accounts": [{ "section_title": "<title>", "data": [] }],
  "virtual_accounts": [{ "section_title": "<title>", "data": [] }]
}
```

Each account group may contain `section_title`, `section_subtitle`, and a
`data` array. Each account may contain `id`, `id_type`, `type`, `code`,
`priority`, `is_available`, `is_balance_supported`, `is_default`,
`is_last_used`, `display`, `balance`, `additional_details`, `transaction_type`,
`channel_type`, and `is_promo_supported`. `balance` may contain `value`,
`overall`, `amount`, `currency`, and `display_value`.

For the transfer flow, the client uses `BANK_TRANSFER` unless the caller
explicitly supplies another `intent`. The same source-account request shape is
used after a phone-based e-wallet profile returns either a direct destination
or a receiving-method destination.

### `GET /v1/transfers/fee`

Query parameters:

| Parameter              | Type             | Required | Default               |
| ---------------------- | ---------------- | -------- | --------------------- |
| `source_method`        | string           | No       | `GOPAY_WALLET`        |
| `payment_option_token` | string           | Yes      | —                     |
| `amount`               | positive integer | Yes      | —                     |
| `currency`             | string           | No       | `IDR`                 |
| `destination_id`       | string           | Yes      | —                     |
| `destination_id_type`  | string           | No       | `RECEIVING_METHOD_ID` |
| `account_id`           | string           | Yes      | —                     |
| `company_code`         | string           | No       | `gopay`               |

No request body. `data` contains:

```json
{
  "amount": { "value": 0, "currency": "IDR" },
  "total_amount": { "value": 0, "currency": "IDR" },
  "service_fee": { "value": 0, "currency": "IDR" }
}
```

For a direct destination, `destination_id` is the same provider-supplied
destination ID used by the direct settings request, and
`destination_id_type` is `DESTINATION_ACCOUNT_ID`. `account_id` and
`company_code` remain the direct destination fields.

### `POST /v1/transfers`

Request body:

```json
{
  "source": {
    "payment_method": "GOPAY_WALLET",
    "payment_option_token": "<payment-option-token>"
  },
  "destination": {
    "id": "<destination-id>",
    "id_type": "<id-type>",
    "receiver_id": "<receiver-id>",
    "receiver_type": "<receiver-type>"
  },
  "amount": {
    "value": 10000,
    "currency": "IDR"
  },
  "metadata": {
    "receiver_name": "<receiver-name>",
    "hermes_id": "<user-identifier>",
    "payer_merchant_id": "<selected-outlet-id>"
  },
  "additional_details": {},
  "description": ""
}
```

`source`, `destination`, and `amount` are required. Both
`source.payment_method` and `source.payment_option_token` are required;
`amount.currency` defaults to `IDR`.
`metadata`, `additional_details`, `description`, and `challenge` are optional.
The response data may contain:
`payment_id`, `envelope_request_id`, and `beneficiary_id`.

#### PIN challenge response

HTTP `461` with error code `GoPay-125`:

```json
{
  "data": {
    "challenge": {
      "provider_type": "INTERNAL",
      "action": {
        "type": "GOPAY_PIN_CHALLENGE",
        "value": {
          "challenge_id": "<challenge-id>",
          "client_id": "<client-id>"
        }
      },
      "metadata": {
        "provider_type": "INTERNAL",
        "challenge_id": "<challenge-id>",
        "client_id": "<client-id>"
      }
    }
  },
  "success": false,
  "errors": [
    {
      "code": "GoPay-125",
      "message": "<provider-message>",
      "message_title": "<provider-title>"
    }
  ]
}
```

For a destination account selected directly from a provider, `destination` is
instead:

```json
{
  "account_id": "<account-id>",
  "account_name": "<account-name>",
  "company_code": "<company-code>"
}
```

The direct form is a complete destination object. Do not add
`receiver_id` or `receiver_type` to it, and do not substitute a raw phone
number or an unvalidated bank-account input for the provider-supplied
`account_id`. For a bank transfer, `account_name` is the value returned by
`GET /v1/bank-accounts/validate`; the same value is sent as
`metadata.receiver_name`.

For a phone-based e-wallet profile whose `type` is
`BENEFICIARY_PHONE_NO` and whose selected destination has
`id_type=RECEIVING_METHOD_ID`, construct the saved/profile destination as:

```json
{
  "id": "<destination.id>",
  "id_type": "RECEIVING_METHOD_ID",
  "receiver_id": "<profile.id without a leading plus sign>",
  "receiver_type": "PHONE_NUMBER"
}
```

For a phone profile whose selected destination has `account_type=BANK_ACCOUNT`
and a non-empty profile ID, MWeb instead uses the destination `id` as the
account identifier and preserves the destination `company_code`. If the
profile type is not `BENEFICIARY_PHONE_NO`, use the profile identifier and
profile type for `receiver_id` and `receiver_type`.

### `POST /api/v1/users/pin/tokens`

Request body:

```json
{
  "challenge_id": "<challenge-id>",
  "client_id": "<client-id>",
  "pin": "<pin>"
}
```

The response data is:

```json
{ "token": "<pin-token>" }
```

The request uses `challenge.action.value.challenge_id` and
`challenge.action.value.client_id` from the `GoPay-125` response.

The transfer retry uses the original transfer request with this additional
`challenge` field:

```json
{
  "challenge": {
    "metadata": {
      "provider_type": "INTERNAL",
      "challenge_id": "<challenge-id>",
      "client_id": "<client-id>"
    },
    "type": "GOPAY_PIN_CHALLENGE",
    "value": {
      "pin_token": "<pin-token>"
    }
  }
}
```

Field mapping:

| Retry field                          | Source                                      |
| ------------------------------------ | ------------------------------------------- |
| `challenge.metadata.provider_type`   | Response `challenge.metadata.provider_type` |
| `challenge.metadata.challenge_id`    | Response `challenge.metadata.challenge_id`  |
| `challenge.metadata.client_id`       | Response `challenge.metadata.client_id`     |
| `challenge.type`                     | Response `challenge.action.type`            |
| `challenge.value.pin_token`          | PIN-token response `data.token`             |

`source`, `destination`, `amount`, `metadata`, `additional_details`, and
`description` retain their original transfer-request values.

### `GET /v1/banks`

Query parameters:

| Parameter                      | Type    | Required | Transfer-screen value |
| ------------------------------ | ------- | -------- | --------------------- |
| `type`                         | string  | Yes      | `transfer`            |
| `show_withdrawal_block_status` | boolean | Yes      | `true`                |

No request body. The response data may contain these bank arrays:

```json
{
  "intent": "<intent>",
  "top_banks": [],
  "partner_banks": [],
  "our_banks": [],
  "other_banks": [],
  "banks": []
}
```

Each bank object may contain `bank_code`, `bank_name`, `bank_short_name`,
`icon_url`, `bank_icon_url`, `category`, `is_active`,
`is_withdrawal_blocked`, and provider-defined `metadata`.
The same bank may appear in more than one response array; use `bank_code` as
the provider identity when building a single picker. Do not deduplicate by
display name.

### `GET /v1/bank-accounts/validate`

Query parameters:

| Parameter            | Type   | Required |
| -------------------- | ------ | -------- |
| `bank_code`          | string | Yes      |
| `account_number`     | string | Yes      |
| `verification_token` | string | No       |
| `owner_name`         | string | No       |

No request body. Response data:

```json
{
  "account_name": "<account-name>",
  "account_number": "<account-number>",
  "bank_name": "<bank-name>",
  "bank_code": "<bank-code>",
  "bank_icon_url": "<url>",
  "account_type": "<account-type>",
  "total_amount": {
    "currency": "<currency>",
    "value": 0
  },
  "display_account_name": "<display-account-name>"
}
```

`account_name` supplies `destination.account_name` and
`metadata.receiver_name` for `POST /v1/transfers`.

### `GET /v1/users/p2p-profile`

Query parameter:

| Parameter      | Type   | Required |
| -------------- | ------ | -------- |
| `phone_number` | string | Yes      |

No request body. The observed response data is:

```json
{
  "kyc_status": "<status>",
  "is_blocked": false,
  "qr_id": "<provider-recipient-id>",
  "connection_type": "<type>",
  "connection_status": "<status>",
  "name": "<display-name>",
  "kyc_name": "<verified-name>",
  "phone_number": "<normalized-phone-number>"
}
```

The response uses the GoPay App Web envelope and the standard `CustomerError`
array. This endpoint is a standalone GoPay profile check. It is not the
provider-selection flow for a new e-wallet transfer; that flow uses
`GET /v1/transfers/beneficiary-profile` with
`beneficiary_type=BENEFICIARY_PHONE_NO` and the selected provider code.

## Transfer recipient presentation

After `GET /v1/transfers/beneficiary-profile` succeeds, an integration reads
these fields from the verified destination object:

```text
Penerima     : <account_name>
E-wallet     : <company_name>
Nomor tujuan : <masked account_id>
```

For a bank destination, the last two labels are `Bank` and `Rekening`.
`display.title` is not used as `Penerima`.
