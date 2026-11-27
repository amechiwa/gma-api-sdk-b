# Response envelopes

Each surface wraps responses in its own envelope. Authentication failures at the gateway use a direct body instead of an envelope.

| Surface               | Envelope                                                  | Section                             |
| --------------------- | --------------------------------------------------------- | ----------------------------------- |
| GoPay Merchant App    | Merchant envelope (`success`, `errors`, `action`, `data`) | [Merchant](#gopay-merchant-app)     |
| GoPay App Web         | App Web envelope (`data`, `success`, `errors`)            | [App Web](#gopay-app-web)           |
| GoPay Customer VA top-up | Customer envelope (`data`, `success`, `errors`)         | [Customer VA top-up](#gopay-customer-va-top-up) |
| GoBiz Web login/token | GoID envelope                                             | [GoID](#goid)                       |
| GoBiz Web journals    | Journal validation envelope for validation errors         | [Journals](#journal-validation)     |
| GoTo Auth             | Auth envelope                                             | [Authentication](authentication.md) |

HTTP `401` means the supplied access credential was not accepted. It is distinct from a route-miss `404` and from a business or permission error.

## GoPay Merchant App

### Success envelope

```json
{
  "success": true,
  "http_status": 200,
  "errors": [],
  "action": {},
  "data": {}
}
```

| Field         | Type                     | Presence                                            |
| ------------- | ------------------------ | --------------------------------------------------- |
| `success`     | `true`                   | Always                                              |
| `http_status` | integer                  | Endpoint-dependent                                  |
| `errors`      | empty array              | Always in successful bodies                         |
| `action`      | object                   | Present on most responses; usually empty on success |
| `data`        | endpoint-specific object | Always                                              |

### Failure envelope

```json
{
  "success": false,
  "errors": [
    {
      "entity": "transaction",
      "message": "Data tidak ditemukan",
      "error_code": 400102
    }
  ],
  "action": {
    "value": "Data tidak ditemukan",
    "code": "GENERAL_ERROR_NOT_FOUND",
    "type": "SHOW_ERROR_DIALOG",
    "title": "Ada sedikit masalah",
    "subtitle": "Mohon tunggu sebentar, lalu coba lagi, ya."
  }
}
```

| Field         | Type                | Presence                            |
| ------------- | ------------------- | ----------------------------------- |
| `success`     | `false`             | Always in this envelope             |
| `http_status` | integer             | Optional                            |
| `errors`      | array of `GMAError` | May be empty                        |
| `action`      | `GMAAction`         | May contain only a subset of fields |

`GMAError`:

| Field        | Type    | Presence                                       |
| ------------ | ------- | ---------------------------------------------- |
| `entity`     | string  | Always when an error item exists; may be empty |
| `message`    | string  | Always when an error item exists; may be empty |
| `error_code` | integer | Always when an error item exists               |

`GMAAction`:

| Field      | Type   | Presence |
| ---------- | ------ | -------- |
| `value`    | string | Optional |
| `code`     | string | Optional |
| `type`     | string | Optional |
| `title`    | string | Optional |
| `subtitle` | string | Optional |

### Gateway authentication errors

Authentication can fail before the request reaches the service. Those errors use a direct gateway body instead of the envelope:

```json
{ "message": "Invalid/Expired token" }
```

| Condition                | HTTP  | Message                  |
| ------------------------ | ----- | ------------------------ |
| Authentication missing   | `400` | `Invalid Authentication` |
| Token invalid or expired | `401` | `Invalid/Expired token`  |

## GoPay App Web

Successful and business-error responses use this envelope:

```json
{
  "data": {},
  "success": true,
  "errors": []
}
```

| Field     | Type                         | Presence |
| --------- | ---------------------------- | -------- |
| `data`    | endpoint-specific JSON value | Required |
| `success` | boolean                      | Required |
| `errors`  | array of `GoPayAppWebError`  | Optional |

`GoPayAppWebError`:

| Field              | Type              | Presence |
| ------------------ | ----------------- | -------- |
| `code`             | string or integer | Optional |
| `message`          | string            | Optional |
| `message_title`    | string            | Optional |
| `message_severity` | string            | Optional |

Gateway authentication failures may instead return a direct body such as `{ "message": "Invalid/Expired token" }`.

## GoPay Customer VA top-up

The VA top-up endpoints use the same customer response envelope and return the
provider's complete `data` value. Go's `CustomerResponse.Data` is
`json.RawMessage`; JavaScript returns the parsed object intact; TypeScript uses
`CustomerRawResponse`. The top-up methods inspect only fields needed to build
the next request and leave all other provider fields available to the caller.
See [the VA top-up contract](va-topup.md).

## GoID

Login and token errors on GoBiz Web use this shape:

```json
{
  "data": null,
  "success": false,
  "errors": [
    {
      "code": "goid:error:missing_field",
      "message": "Field yang diminta tidak ditemukan.",
      "message_title": "Yah, infonya belum lengkap"
    }
  ]
}
```

Each GoID error contains the string fields `code`, `message`, and `message_title`.

## Journal validation

Journal request validation uses:

```json
{
  "success": false,
  "message": "data at /sort failed to match the spec."
}
```

Journal authentication errors still use the direct gateway `{ "message": ... }` body.

## Auth (GoTo Auth / CVS)

The success payloads and the `403 auth:error:need_2fa` error envelope are
specified in [Authentication](authentication.md). GoPay Merchant App token
operations place `access_token`, `refresh_token`, and the optional
`device_token` inside `data`.
