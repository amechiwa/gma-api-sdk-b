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

The landing, settings, fee, create, history, and order-detail requests use
`https://customer.gopayapi.com`. Recipient lookup uses
`https://customer-web.gopayapi.com`. Both use the GoPay Customer Web header
profile from this SDK.

## Flow endpoints

| Step | Method and path | Host | Data used by the SDK |
| --- | --- | --- | --- |
| List VA channels | `GET /v2/transfers/landing-page?type=topup` | `customer.gopayapi.com` | `data.destination_context.destination_id`, `destination_id_type`, and `company_code`; channel choices remain provider-defined. |
| Resolve recipient | `GET /v1/users/p2p-profile?phone_number=<+62-number>` | `customer-web.gopayapi.com` | `data.name` or `data.kyc_name`, and `data.phone_number`. |
| Check limits | `GET /v1/transfers/settings` | `customer.gopayapi.com` | `data.amount_limit.min_amount.value` and `max_amount.value`. |
| Read fee | `GET /v1/transfers/fee` | `customer.gopayapi.com` | The full response is returned; the create flow waits for this request before submitting. |
| Create VA order | `POST /v1/transfers` | `customer.gopayapi.com` | The complete create response is returned. `payment_id` can be used to request order details. |
| List orders | `GET /v2/users/order-history?country_code=ID&limit=<1..100>` | `customer.gopayapi.com` | Complete provider response. The default limit is 20. |
| Read order | `GET /v2/users/order-history/<payment-id>/details?country_code=ID` | `customer.gopayapi.com` | Complete order details and any payment instructions returned by the provider. |

The SDK reads the listed fields to prepare the flow and passes each successful
response through without reconstructing it. Other provider fields and nested
values stay in the response. Do not treat the fields above as an exhaustive
schema.

### VA channel selection observed in the landing response

The example reads the full landing response for display. To populate the VA
picker, it selects tiles in `data.divs` (including nested `content.divs`) whose
`view_id` is `virtual-accounts`. An available tile has `is_available: true` and
a `cta` whose `type` is `DEEPLINK`. The observed `cta.value` uses the
`gopay://unified-transfers/enteramount` route with
`selected_method_code=VIRTUAL_ACCOUNT` and `selected_id=<channel-token>`.
`title.text` supplies the tile label and `subtitle.text`, when present, remains
the provider's help text. The example passes `selected_id` as the channel token;
it does not derive missing response values or deduplicate returned tiles.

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

### VA channel landing response

```text
data:
  is_upgraded_to_gopay_savings: boolean
  has_gopay_savings: boolean
  header:
    title: StyledText
  destination_context:
    destination_id: string
    destination_id_type: string
    company_code: string
    account_id: string
  divs: [LandingDiv]

StyledText:
  text: string
  style_token?:
    color: string
    typography: string

LandingIcon:
  type: string
  value: string
  color?: string

LandingAction:
  id?: string
  type: string
  value: string
  secondary_value?: string
  state?: string
  title?: StyledText
  icon?: LandingIcon

LandingTag:
  text: string
  style_token:
    color: string
    typography: string

LandingTile:
  additional_details?:
    payment_method: string
    payment_option_token: string
  cta?: LandingAction
  is_available: boolean
  is_free: boolean
  logo: LandingIcon
  priority?: number
  subtitle?: StyledText
  tag?: LandingTag
  title: StyledText
  type: string

LandingItem:
  cta?: LandingAction
  logo?: LandingIcon
  subtitle?: StyledText
  title: StyledText

LandingFilterPill:
  category_id: string
  icon: LandingIcon
  target_view_ids: [string]
  title: StyledText

LandingContentHeader:
  title: StyledText
  expired_at?:
    milliseconds_epoch: number
  cta?: LandingAction
  is_free?: boolean
  pill?: LandingTag
  subtitle?: StyledText

LandingDiv:
  view_id: string
  view_type: string
  content:
    header?: LandingContentHeader
    items?: [LandingItem]
    tiles?: [LandingTile]
    divs?: [LandingDiv]
    filter_pills?:
      pills: [LandingFilterPill]
    search_field?:
      placeholder: StyledText
    tile_style?: string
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
```

### Order history and order detail responses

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

OrderSummary:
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

GET /v2/users/order-history data:
  in_progress: [OrderSummary]
  completed: [
    {
      group_key: string
      items: [OrderSummary]
    }
  ]
  next: string
  info_cards: [any JSON]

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
  all OrderSummary fields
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
settings limits. It performs recipient lookup, channel context, settings, and
fee reads before posting the order. A timeout after the create request is
uncertain; the SDK does not automatically replay a timed-out create.

## Response envelope

Successful endpoints return the provider's complete response object, commonly
with `success`, `data`, and optional `errors`. `data` varies by endpoint and
may contain fields beyond those the create flow reads. The SDK preserves the
complete `data` value and does not rename, discard, or rebuild provider data.

## Recorded observation

The research flow using the GMA session, GoPay Customer Web headers, and the
`customer.gopayapi.com` transfer host returned a successful VA order response.
The order was pending. The first order-details read returned `404`; a later
read returned the order and bank payment instructions. The SDK surfaces that
first response as an error and leaves any later retry or polling interval to
the caller. No bank payment was made. Account identifiers, phone numbers,
tokens, VA numbers, and response bodies are not stored in this repository.
