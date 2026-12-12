# GoPay Customer virtual-account top-up

This contract records the VA top-up flow implemented by the GoPay Customer
service in this SDK. Top-up responses remain provider-defined JSON. The SDK
does not filter response fields: Go returns `CustomerResponse.Data` as
`json.RawMessage`, and JavaScript and TypeScript return the parsed response
object intact (`CustomerRawResponse` in TypeScript).
The runnable examples render provider responses as path/value rows, including
additional fields and empty, `false`, or `null` values. They read and validate
the documented `status` and `payment_id` fields without mapping status values
to an assumed lifecycle.

## Credentials and headers

Use the `tokens.gopayCustomer` session already managed by the GMA SDK:

- `accessToken` is sent as the bearer token.
- `identityToken`, when present, is sent as `X-Identity-Token`.
- Device, locale, unique ID, and optional web device token values come from
  the existing client configuration.
- Requests use the existing `customerWebHeaders` profile and its existing
  GoPay Customer session refresh behavior.

All VA requests below use `https://customer-web.gopayapi.com`. Identity renewal
uses the separate Customer Web identity service.

## Flow endpoints

| Step | Method and path | Data used by the SDK |
| --- | --- | --- |
| List VA providers | `GET /v1/customer/payment-options/va-providers` | Catalogue in `data.section_items`. |
| Resolve recipient | `GET /v1/users/p2p-profile?phone_number=<+62-number>` | Display name and normalized phone. |
| Resolve destination | `GET /v1/transfers/beneficiary-profile` | The preferred `CUSTOMER_TOPUP` destination supplies ID, ID type, account ID, and company code. |
| List funding methods | `GET /v1/transfers/accounts` | Available methods for the selected recipient and amount. |
| Check limits | `GET /v1/transfers/settings` | `data.amount_limit.min_amount.value` and `max_amount.value`. |
| Read fee | `GET /v1/transfers/fee` | Complete fee response. |
| Create VA order | `POST /v1/transfers` | `payment_id` and, when returned, `va_number` and `va_expire_at`. |
| Read order | `GET /v2/users/order-history/<payment-id>/details?country_code=ID` | Live status and payment instructions. |

Order details can briefly return `404 GoPay-14001` immediately after creation.
`WaitTopupOrderStatus` (Go) and
`waitTopupOrderStatus` (JavaScript/TypeScript) retry that exact temporary
response at three-second intervals, up to three requests over six seconds.
Other 404 responses are returned without retrying. A successful create remains
successful if the detail lookup is still unavailable.

The destination lookup uses the local phone number, `BENEFICIARY_PHONE_NO`, and
provider `gopay`. Funding uses `CUSTOMER_TOPUP`, the preferred destination's
account ID and company code, and the requested amount in IDR. The funding
response confirms that `VIRTUAL_ACCOUNT` is available; the separate VA
provider catalogue supplies the bank labels and `token` values used when
creating the order. Entries such as OneKlik and direct debit under `methods`
are not VA banks.

## Documented response fields

These are the known response fields for this flow, recorded from the companion
GoPay API contract. They describe fields the service returns; they are not
closed SDK response types. `CustomerResponse.Data` and `CustomerRawResponse`
continue to carry the provider response intact, including any additional
fields.

All operations use this envelope:

```text
success: boolean
data: operation-specific object
errors?: [
  {
    code: string | number
    message: string
    message_title: string
    message_severity: string
  }
] | null
```

Money objects have this shape:

```text
value: number
currency: string
display_value: string
signed_display_value?: string
```

### Recipient lookup response

```text
data:
  kyc_status: string
  is_blocked: boolean
  qr_id: string
  connection_type: string
  connection_status: string
  name: string
  kyc_name: string
  phone_number: string
```

### Transfer settings, fee, and create responses

```text
GET /v1/transfers/settings data:
  amount_limit:
    min_amount:
      value: number
      currency: string
    max_amount:
      value: number
      currency: string
  available_insurances: [any JSON]
  is_kyc_required: boolean
  eta_in_minutes:
    display_value: string
    value: number

GET /v1/transfers/fee data:
  default_fee: Money
  amount: Money
  total_amount: Money
  service_fee: Money

POST /v1/transfers data:
  beneficiary_id: string
  destination_id: string
  destination_id_type: string
  payment_id: string
  va_number?: string
  va_expire_at?: string
```

### VA provider catalogue and funding response

`GET /v1/customer/payment-options/va-providers` returns bank choices under
`data.section_items[].data[]`. Each item contains a provider `type`, a `token`
containing Base64-encoded JSON, and a display label at
`display.title_v1.value`. Decode the token without changing case, read its
`type`, and lowercase that bank name for the transfer API. For example, a
provider with `type: "BCA_VA"` has token JSON `{ "type": "BCA", "mode": "VA", ... }`
and the transfer request uses `payment_option_token: "bca"`. The SDK
normalizes original catalogue tokens and plain bank codes through
`NormalizeTopupBankCode` / `normalizeTopupBankCode`.

`GET /v1/transfers/accounts` is recipient and amount specific. Its
`data.methods` can contain non-VA options such as debit methods as well as an
`is_available` entry whose `code` is `VIRTUAL_ACCOUNT`. The examples check that
entry, then build the bank menu from the separate VA provider catalogue.

### Order detail response

```text
OrderStatusInfo:
  color_token: string
  icon: string

PaymentMethodBreakup:
  payment_method: string
  payment_method_name: string
  payment_method_image: string
  amount: Money
  payment_type: string

OrderFields:
  order_id: string
  payment_id?: string
  id?: string
  service_type: string
  status: string
  display_status: string
  status_info: OrderStatusInfo
  order_timestamp: string
  order_image: string
  description?: string
  payment_type: string
  amount: Money
  payment_method_breakup: [PaymentMethodBreakup]
  list_notes?: string
  not_have_details: boolean
  render_amount: boolean
  payment_transfer_type: string

OrderDetailViewItem:
  label: string
  value: string
  separator: boolean
  copyable: boolean
  row_type: string
  icon_url?: string
  discount_node?:
    strike_through: boolean
    value: string

OrderDetailCTA:
  title: string
  action: string
  url: string
  section_clicked: string
  style: string
  action_image?: string
  icon?: string

OrderInformationSection:
  title?: string
  notes?: [
    {
      key: string
      value: string
    }
  ]
  cta?: [OrderDetailCTA]
  transaction_highlights?:
    template_key: string
    items: [
      {
        description: string
        value?: string
        action?:
          copyable: boolean
          title: string
      }
    ]

GET /v2/users/order-history/{paymentId}/details data:
  all OrderFields fields
  total_amount?: Money
  service_fee?: Money
  detail_description: string
  detail_notes: string
  detail_view_items: [OrderDetailViewItem]
  information_sections: [OrderInformationSection]
  status_timeline:
    type: string
    description: string
    title: string
    items: [
      {
        type: string
        description: string
        icon: string
      }
    ]
  cta?: [OrderDetailCTA]
  is_share_cta_visible: boolean
  updated_at: string
```

`status` and `display_status` are returned as strings. No status enum or
completion meaning is asserted here. Examples display the provider strings
unchanged and check that `status` is a string; they do not require a nonempty
value or map it to an assumed lifecycle.

### Transfer settings query

The query is sent in this order:

```text
flow=UMT
dest_id=<destination_id>
dest_type=<destination_id_type>
src_method=VIRTUAL_ACCOUNT
src_token=<lowercase-channel-token>
beneficiary_id=<recipient-phone-digits>
beneficiary_id_type=PHONE_NUMBER
disable_gift_banner=false
```

### Fee query

```text
source_method=VIRTUAL_ACCOUNT
payment_option_token=<lowercase-channel-token>
destination_id=<destination_id>
destination_id_type=<destination_id_type>
company_code=<company_code>
amount=<whole-IDR-amount>
currency=IDR
```

### Create request

The transfer body has this shape:

```json
{
  "source": {
    "payment_method": "VIRTUAL_ACCOUNT",
    "payment_option_token": "<channel-token>"
  },
  "destination": {
    "id": "<destination-id>",
    "id_type": "<destination-id-type>",
    "receiver_id": "<recipient-phone-digits>",
    "receiver_type": "PHONE_NUMBER"
  },
  "amount": {
    "value": 50000,
    "currency": "IDR"
  },
  "metadata": {
    "receiver_name": "<resolved-recipient-name>"
  },
  "additional_details": {
    "device_info": "<unique-id>||<top-up-webview-user-agent>||"
  }
}
```

The request includes an `Idempotency-Key`. A caller may supply one; otherwise
the SDK generates a UUID for that create operation. The SDK validates that the
amount is a positive whole-IDR safe integer and falls within the returned
settings limits. It performs recipient and destination lookup, settings, and
fee reads before posting the order. A timeout after the create request is
uncertain; the SDK does not automatically replay a timed-out create.

## Response envelope

Successful endpoints return the provider's complete response object, commonly
with `success`, `data`, and optional `errors`. `data` varies by endpoint and
may contain fields beyond those the create flow reads. The SDK preserves the
complete `data` value and does not rename, discard, or rebuild provider data.

## Recorded observation

The Customer Web flow returned HTTP 200 for an unpaid BCA VA order and its
detail. The create response included payment instructions and the detail
reported `PENDING`.
