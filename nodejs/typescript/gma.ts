/* Copyright (c) 2023 Chiwa Workspace. See LICENSE for terms. */
/* All rights reserved. Retain this notice and LICENSE in all copies. */
import * as crypto from "node:crypto";
import { EventEmitter } from "node:events";

// gma.ts exposes GoPay Merchant App, GoPay Customer Web, and GoBiz Web through
// one client while keeping their credentials and device identity separate.
// Authenticated operations renew an expired session once and replay the same
// endpoint request; callers remain responsible for persisting rotated values.

// These base URLs identify separate products and allow per-client overrides
// when creating a client.
export const GMA_BASE_URL = "https://gopaymerchant.midtrans.com";
export const AUTH_BASE_URL = "https://accounts.goto-products.com";

// These paths are shared by the related GoPay Merchant App sign-in steps.
const AUTH_LOGIN_METHODS_PATH = "/goto-auth/login/methods";
const AUTH_CVS_INITIATE_PATH = "/cvs/v1/initiate";
const AUTH_CVS_VERIFY_PATH = "/cvs/v1/verify";
const AUTH_ACCOUNT_LIST_PATH = "/goto-auth/accountlist";

// These bases and identifiers belong only to the named products' service
// operations.
export const GOBIZ_BASE_URL = "https://api.gobiz.co.id";
export const CUSTOMER_WEB_BASE_URL = "https://customer-web.gopayapi.com";
export const CUSTOMER_IDENTITY_BASE_URL = "https://customer.gopayapi.com";
const AUTH_CLIENT_ID = "gopay:gopay-merchant:mobile";
const AUTH_CLIENT_SECRET = "BnJ7nRdpAQsnfRU0PzlyXpGWKvpK16";
export const CUSTOMER_IDENTITY_CLIENT_ID =
  "8dde2d46c4f488c4995ead9acb01812b75b86a3bfc9108e340a7471c578fd557";

// These defaults select the shared outlet, request timeout, and accepted QRIS
// amount limit.
export const DEFAULT_OUTLET = "*";
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_QRIS_AMOUNT = 10_000_000;

// These user-agent values identify the GoPay Customer Web and GoBiz Web
// clients.
const CUSTOMER_WEB_USER_AGENT =
  "Mozilla/5.0 (Linux; Android 13; 2201117TY Build/TKQ1.221114.001; wv) " +
  "AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 " +
  "Chrome/155.0.8059.43 Mobile Safari/537.36 GoPayWebkit/0.6.0";
const GOBIZ_WEB_USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5_1 like Mac OS X) " +
  "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 " +
  "Mobile/15E148 Safari/604.1";
export function normalizeTopupBankCode(value: string): string {
    const token = value.trim();
    let code = token;
    if (token.startsWith("ey")) {
        let provider;
        try { provider = JSON.parse(Buffer.from(token, "base64").toString("utf8")); }
        catch { throw new TypeError("invalid VA provider token; pass the original catalogue token or bank code"); }
        if (typeof provider.type !== "string" || !["VA", "BILL_PAYMENT"].includes(provider.mode))
            throw new TypeError("invalid VA provider token");
        code = provider.type;
    }
    code = code.toLowerCase();
    if (!/^[a-z0-9_]+$/.test(code)) throw new TypeError("invalid virtual-account bank code");
    return code;
}

const TOPUP_WEBVIEW_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) " +
  "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 " +
  "Mobile/15E148 Safari/604.1";

export type JSONPrimitive = string | number | boolean | null;
export type JSONValue =
  JSONPrimitive | JSONValue[] | { [key: string]: JSONValue };
export type JournalOrder = "asc" | "desc";
export type JournalStatus =
  "init" | "reverse" | "cancel" | "failed" | "success";
export type TransactionStatus =
  "pending" | "settlement" | "cancel" | "expire" | "partial_refund" | "refund";
export type QRISAmount = number | `${bigint}`;

export interface DeviceConfig {
  acceptLanguage: string;
  appType: string;
  appId: string;
  appVersion: string;
  authSDKVersion: string;
  cvSDKVersion: string;
  deviceOS: string;
  phoneModel: string;
  phoneMake: string;
  platform: string;
  d1: string;
  m1: string;
  location: string;
  sourceApp: string;
  timezone: string;
  gojekTimezone: string;
  pushTokenType: string;
  theme: string;
  e2: string;
  codecKey: string;
  userType: string;
  userLocale: string;
  gojekCountryCode: string;
  gojekServiceArea?: string;
  helpVersion?: string;
  locationAccuracy?: string;
  deviceToken: string;
  nativeDeviceToken: string;
  webDeviceToken: string;
}

export interface GopayTokenPair {
  accessToken: string;
  refreshToken: string;
}

export interface GopayClientTokens {
  gma: GopayTokenPair;
  gopayCustomer: GopayCustomerTokens;
  gobizWeb: GopayTokenPair;
}

export interface GopayCustomerTokens extends GopayTokenPair {
  identityToken: string;
}

export interface GopayCustomerTokenUpdate extends GopayTokenPair {
  identityToken?: string;
}

export interface GopayClientTokenOptions {
  gma?: Partial<GopayTokenPair>;
  gopayCustomer?: Partial<GopayCustomerTokens>;
  gobizWeb?: Partial<GopayTokenPair>;
}

/** GopayClientOptions configures saved sessions, device identity, and client behavior. */
export interface GopayClientOptions {
  tokens?: GopayClientTokenOptions;
  /** Supplies credentials for renewing an established GoPay Customer Web session. */
  gopayCustomerRefresh?: {
    clientId: string; // GoPay Customer Web renewal client ID.
    clientSecret: string; // GoPay Customer Web renewal client secret.
    externalUserToken: string; // External user value sent during renewal.
    recreateFromMerchant?: boolean; // Allow replacement using a merchant refresh token.
  };
  outletId?: string;
  sessionId?: string;
  uniqueId?: string;
  deviceToken?: string;
  nativeDeviceToken?: string;
  webDeviceToken?: string;
  gmaBaseUrl?: string;
  authBaseUrl?: string;
  goBizBaseUrl?: string;
  customerWebBaseUrl?: string;
  customerRefreshTokenBaseUrl?: string;
  customerIdentityBaseUrl?: string;
  customerIdentityClientId?: string;
  timeoutMs?: number;
  device?: Partial<DeviceConfig>;
}

export type GMAClientOptions = GopayClientOptions;

export interface GMAErrorDetail {
  entity?: string;
  message?: string;
  error_code?: number;
  code?: string | number;
}

export interface GMAAction {
  value?: string;
  code?: string;
  type?: string;
  title?: string;
  subtitle?: string;
}

export interface GMASuccess<T> {
  success: true;
  http_status?: number;
  errors: GMAErrorDetail[];
  action?: GMAAction;
  data: T;
}

export interface GMAFailure {
  success: false;
  http_status?: number;
  errors: GMAErrorDetail[];
  action?: GMAAction;
}

export interface DirectAuthFailure {
  message: string;
}

export interface GoIDError {
  code: string;
  message: string;
  message_title: string;
}

export interface GoIDResponse<T> {
  data: T | null;
  success: boolean;
  errors: GoIDError[];
}

export interface TokenResponse {
  access_token: string;
  refresh_token: string;
  device_token?: string;
  dbl_enabled?: boolean;
}

export interface ProfilePermission {
  name: string;
  value: boolean;
}

export interface ProfileUser {
  id: number;
  email: string;
  email_verified: boolean;
  full_name: string;
  has_eligible_outlets: boolean;
  onboarding_source: string;
  permissions: ProfilePermission[];
  phone: string;
  phone_verified: boolean;
  roles: string[];
  scopes: Record<string, string[]>;
}

export interface MerchantASPI {
  nmid: string;
  onboarding_status: string;
}

export interface MerchantGopayPOP {
  acquired_by: string;
  aspi_qr_image_url: string;
  aspi_qr_string: string;
  aspi_terminal_id: string;
  gopay_pop_type: string;
  gopay_qr_string: string;
  gopay_receiver_id: string;
  status: string;
}

export interface MerchantPOP {
  pop_id: string;
  qr_type: "PRIMARY" | "SINGLE";
  status: string;
  gopay: MerchantGopayPOP;
}

export interface MerchantTags {
  brand: string[];
  entity: string[];
  generic_internal?: string[];
  gopay_merchant_type?: string[];
  merchant_id?: string[];
  organization?: string[];
}

export interface MerchantProfile {
  id: string;
  email: string;
  phone: string;
  outlet_name: string;
  outlet_address: string;
  outlet_city: string;
  outlet_latitude: string;
  outlet_longitude: string;
  kyc_status: string;
  feature_types: string[];
  aspi: MerchantASPI;
  pops: MerchantPOP[];
  tags: MerchantTags;
}

export interface ProfileData {
  user: ProfileUser;
  merchant: MerchantProfile;
  onboarding_status: string;
}

export type ProfileResponse = GMASuccess<ProfileData>;

export interface OutletProductStatus {
  status: string;
}

export interface OutletProducts {
  cashin_cashout: OutletProductStatus;
  gopay: OutletProductStatus;
  ppob: OutletProductStatus;
}

export interface Outlet extends MerchantProfile {
  business_categories: string[];
  employee_count: number;
  outlet_postal_code: string;
  product: OutletProducts;
  suspension_status: string;
}

export interface OutletsData {
  outlets: Outlet[];
  meta: {
    size: number;
    total: number;
    total_suspended: number;
  };
}

export type OutletsResponse = GMASuccess<OutletsData>;

export interface JournalClause {
  field: string;
  op: string;
  value: JSONValue;
}

export interface JournalSearchRequest {
  from: number;
  size: number;
  sort: { time: { order: JournalOrder } };
  query: [
    { op: "and"; clauses: JournalClause[] },
    ...Array<{ op: string; clauses: JournalClause[] }>,
  ];
}

export interface JournalPaymentDetail {
  amount: number;
  currency: string;
  option: string;
}

export interface JournalGopay {
  gopay_transaction_id: string;
  payment_details: JournalPaymentDetail[];
  payment_option_type: string;
  source: string;
}

export interface JournalAdditionalData {
  additional_consumer_data_request?: string;
  additional_data_national?: string;
  bill_number?: string;
  completion_product_indicator?: string;
  customer_label?: string;
  flow_type?: string;
  loyalty_number?: string;
  merchant_channel?: string;
  mobile_number?: string;
  purpose_of_transaction?: string;
  qr_data?: string;
  reference_label?: string;
  store_label?: string;
  terminal_label: string;
}

export interface JournalASPIData {
  acquirer_id: string;
  additional_data: JournalAdditionalData;
  additional_data_national: string;
  amount: number;
  country_code: string;
  merchant_category_code: string;
  merchant_city: string;
  merchant_criteria: string;
  merchant_id: string;
  merchant_name: string;
  merchant_pan: string;
  postal_code: string;
  transaction_currency_code?: string;
  trx_fee_amount: number;
}

export interface JournalASPI {
  acquirer: string;
  issuer: string;
  transaction_type: string;
  "transaction-type": string;
  data: JournalASPIData;
}

export interface FundFlowAmount {
  currency_code: string;
  value: string;
}

export interface FundFlowInstruction {
  amount: FundFlowAmount;
  id: string;
  is_non_refundable: boolean;
  is_refundable_from_funding_wallet?: boolean;
  metadata: Record<string, never>;
  should_refund_fee_on_full_refund?: boolean;
}

export interface JournalTransactionMetadata {
  account_id?: string;
  acquired_by?: string;
  approval_code?: string;
  aspi_qr_acquirer?: string;
  aspi_qr_data?: string;
  aspi_qr_issuer?: string;
  aspi_qr_off_us_invoice_number?: string;
  aspi_qr_payment_status?: string;
  aspi_qr_transaction_type?: string;
  channel_type?: string;
  checksum?: string;
  customer_flow?: string;
  deeplink_source?: string;
  dynamic_qris_label?: string;
  external_merchant_name?: string;
  fund_flow_instruction?: FundFlowInstruction;
  internal_bucket_identifier?: string;
  INTERNAL_CHALLENGE_ID?: string;
  internal_service?: string;
  issuer_id?: string;
  merchant_cross_reference?: string;
  merchant_cross_reference_id?: string;
  merchant_pan?: string;
  partner_id?: string;
  payment_widget_intent?: string;
  qris_source_info?: string;
  retrieval_reference_number?: string;
  service_id?: string;
  service_type?: string;
  switch_id?: string;
  switch_name?: string;
  tags?: string;
  transaction_type?: string;
  "x-pop-id"?: string;
}

export interface JournalProviderMetadata {
  acquired_by: string;
  aspi?: JournalASPI;
  metadata: JournalTransactionMetadata;
}

export interface JournalCustomer {
  email?: string;
  first_name?: string;
  last_name?: string;
  phone?: string;
}

export interface JournalExternalPromoMetadata {
  brand_id: string;
  cashback_promotion_id: string;
  cashback_sponsors: string;
  custom_variables: { post_calculations: JSONValue[] };
  external_merchant_name: string;
  parent_metadata: string;
  parent_transaction_reference: string;
  parent_transaction_type: string;
  promo_code: string;
  promotion_budget_level: string;
  promotion_source: string;
}

export interface JournalExternalPromoDetail {
  amount: number;
  campaign_id: string;
  code: string;
  currency: string;
  external_id: string;
  id: string;
  metadata: JournalExternalPromoMetadata;
  promo_refunds: JSONValue[];
  promotion_id: string;
  type: string;
}

export interface JournalFDSResult {
  decision: string;
  reasons: string;
  rules: string;
}

export interface JournalRefund {
  amount: number;
  bank_confirmed_at: string;
  bank_response: string;
  created_at: string;
  id: number;
  payment_details: JournalPaymentDetail[];
  provider_refund_id: string;
  reason?: string;
  refund_key: string;
  refund_method: string;
  refund_type: string;
  requested_refund_amount: number;
  uuid: string;
}

export interface JournalTransaction {
  api_response_code: string;
  business_type: string;
  charge_time?: string;
  currency: string;
  customer: JournalCustomer;
  expire_time?: string;
  external_promo_details: JournalExternalPromoDetail[];
  fds_result?: JournalFDSResult;
  fraud_status: string;
  gross_amount: number;
  id: string;
  items: JSONValue[];
  merchant_id: string;
  metadata: JournalTransactionMetadata;
  open_api_transaction?: boolean;
  order_id: string;
  payment_type: string;
  pop?: { id: string };
  real_gross_amount: number;
  refunds: JournalRefund[];
  settlement_time?: string;
  status: TransactionStatus;
  transaction_notification: Record<string, never>;
  transaction_source: { service?: string };
  transaction_time: string;
  transaction_times?: { settlement_time: string };
  version: number;
}

export interface JournalSystem {
  dc: string;
  url: string;
}

export interface JournalPayoutMetadata {
  account_name?: string;
  account_no?: string;
  bank_code?: string;
  bank_name?: string;
  cancelled_at?: string | null;
  failed_at?: string | null;
  features?: string[];
  gross_amount?: number;
  iris_error_code?: string | null;
  iris_status?: string;
  is_auto_payout?: boolean;
  merchant_id?: string;
  metadata?: { is_balance_limited: boolean };
  net_amount?: number;
  paid_at?: string | null;
  payout_id?: string;
  reference_no?: string;
  requested_at?: string;
  source?: string;
  status?: string;
  wallet_id?: string | null;
  [key: string]: JSONValue | undefined;
}

export interface JournalPayinMetadata {
  crc: number;
  event_id: string;
  merchant_type: string;
  midtrans_partner_id: string;
  oms_channel_type: string;
  oms_source: string;
  procedure: string;
  provider_metadata: JournalProviderMetadata;
  system: JournalSystem;
  transaction: JournalTransaction;
  updated_at: string;
  acquirer?: string;
  acquirer_transaction_id?: string;
  external_promo_amount?: number;
  external_promo_campaign_id?: string;
  external_promo_promotion_id?: string;
  external_promo_promotion_source?: string;
  gopay?: JournalGopay;
  gopay_transaction_id?: string;
  issuer?: string;
  merchant_metadata?: { dynamic_qris_label: string };
  on_us?: boolean;
  payment_details?: JournalPaymentDetail[];
  pseudo_qris?: boolean;
}

export interface JournalHitBase {
  amount: number;
  created_at: string;
  currency: string;
  id: string;
  merchant_id: string;
  reference_id: string;
  status: JournalStatus;
  time: string;
  updated_at: string;
  version: number;
}

export interface JournalPayinHit extends JournalHitBase {
  type: "payin";
  category: "incoming";
  metadata: JournalPayinMetadata;
}

export interface JournalPayoutHit extends JournalHitBase {
  type: "payout";
  category: "internal";
  metadata: JournalPayoutMetadata;
}

export type JournalHit = JournalPayinHit | JournalPayoutHit;

export interface JournalSearchResponse {
  success: true;
  total: number;
  total_relation: string;
  hits: JournalHit[];
  aggregations: Record<string, JSONValue>;
}

export interface QRISActionLink {
  name: string;
  method: string;
  url: string;
}

export interface QRISMerchant {
  merchant_name: string;
  merchant_address: string;
  nmid: string;
  merchant_city: string;
  aspi_onboarding_status: string;
}

export interface QRISChargeData {
  status_code: "201";
  status_message: string;
  transaction_id: string;
  order_id: string;
  merchant_id: string;
  gross_amount: string;
  currency: "IDR";
  payment_type: "qris";
  transaction_time: string;
  transaction_status: "pending";
  fraud_status: string;
  actions: QRISActionLink[];
  acquirer: string;
  qr_string: string;
  expiry_time: string;
  merchant: QRISMerchant;
  payment_link: string;
}

export type QRISChargeResponse = GMASuccess<QRISChargeData>;

export interface PayoutAccount {
  account_no: string;
  bank_code: string;
  bank_icon: string;
  bank_name: string;
  daily_schedule_time: string;
  owner_name: string;
}

export interface PayoutConfirmationData {
  effective_balance: number;
  is_amount_editable: boolean;
  max_settlement_amount: number;
  min_settlement_amount: number;
  odp_overflow_balance: number;
  odp_remaining_limit: number;
  payout_account: PayoutAccount;
  wallet_type: string;
}

export type PayoutConfirmationResponse = GMASuccess<PayoutConfirmationData>;

export interface PayoutSubmissionData {
  payout_id: string;
  detail_path: string;
}

export type PayoutSubmissionResponse = GMASuccess<PayoutSubmissionData>;

export interface PayoutDetailRow {
  type:
    | "title"
    | "subtitle"
    | "separator"
    | "color"
    | "copy"
    | "default"
    | "footer";
  label?: string;
  value?: string;
  color?: string;
  icon?: string;
  copy_value?: string;
}

export interface PayoutDetailData {
  header: { label: string };
  body: {
    contents: Array<{
      type: "section";
      rows: PayoutDetailRow[];
    }>;
  };
}

export type PayoutDetailResponse = GMASuccess<PayoutDetailData>;

export interface TransactionStatusData {
  transaction_time: string;
  gross_amount: string;
  currency: "IDR";
  order_id: string;
  payment_type: "qris";
  signature_key: string;
  status_code: string;
  transaction_id: string;
  short_id: string;
  transaction_status: TransactionStatus;
  fraud_status: string;
  expiry_time: string;
  merchant_id: string;
  settlement_time?: string;
  transaction_type?: string;
  issuer?: string;
  acquirer?: string;
}

export type TransactionStatusResponse = GMASuccess<TransactionStatusData>;

export interface UnifiedRow {
  type:
    | "avatar"
    | "title"
    | "caption"
    | "badge"
    | "separator"
    | "footer"
    | "color"
    | "copy"
    | "default"
    | "warning";
  label?: string;
  value?: string;
  color?: string;
  icon?: string;
}

export interface UnifiedSectionContent {
  type: "section";
  label?: string;
  rows: UnifiedRow[];
}

export interface UnifiedNotificationContent {
  type: "notif";
  label: string;
}

export type UnifiedContent = UnifiedSectionContent | UnifiedNotificationContent;

export interface RefundHistoryPresentation {
  amount: string;
  time: string;
}

export interface DynamicQRISArguments {
  amount: string;
  aspi_onboarding_status: string;
  dynamic_qris_label: string;
  expiry_time: string;
  merchant_address: string;
  merchant_city: string;
  merchant_id: string;
  merchant_name: string;
  nmid: string;
  payment_link: string;
  qr_string: string;
  reference_id: string;
  transaction_id: string;
}

export interface UnifiedFooterArguments extends Partial<DynamicQRISArguments> {
  icon_url?: string;
  original_amount?: string;
  refund_histories?: RefundHistoryPresentation[];
  refund_id?: string;
  refund_warning_description?: string;
  refund_warning_title?: string;
  remaining_gross_amount?: string;
  show_refund_warning?: boolean;
  transaction_label?: string;
}

export interface UnifiedFooterRow {
  type: "button";
  label: string;
  status: string;
  action: "OPEN_REFUND_PAGE" | "OPEN_DYNAMIC_QRIS_PAGE";
  arguments: UnifiedFooterArguments;
  dynamic_qris_arguments?: DynamicQRISArguments;
}

export interface UnifiedTransactionData {
  header: { label: string };
  body: {
    contents: UnifiedContent[];
    footers?: Array<{ type: "section"; rows: UnifiedRow[] }>;
  };
  footer: { rows: UnifiedFooterRow[] };
}

export type UnifiedTransactionResponse = GMASuccess<UnifiedTransactionData>;

export interface RefundTransactionData {
  status_code: "200";
  status_message: string;
  order_id: string;
  gross_amount: string;
  transaction_status: "partial_refund" | "refund";
  refund_amount: string;
}

export type RefundTransactionResponse = GMASuccess<RefundTransactionData>;

export interface CancelTransactionData {
  status_code: "200";
  transaction_time: string;
  gross_amount: string;
  currency: "IDR";
  order_id: string;
  payment_type: "qris";
  transaction_id: string;
  transaction_status: "cancel";
  fraud_status: string;
  merchant_id: string;
}

export type CancelTransactionResponse = GMASuccess<CancelTransactionData>;

export interface CreateQRISOptions {
  grossAmount: QRISAmount;
  label?: string;
  outletId?: string;
}

export interface OutletRequestOptions {
  outletId?: string;
}

export interface PayoutConfirmationOptions extends OutletRequestOptions {
  walletType?: string;
}

export interface SubmitPayoutOptions extends OutletRequestOptions {
  amount: number;
}

export interface RefundTransactionOptions extends OutletRequestOptions {
  amount: number;
  refundId: string;
  reason?: string;
  merchantId?: string;
}

export interface RefundPaymentOptions extends RefundTransactionOptions {
  transactionId: string;
}

export interface PayoutDetailsOptions extends OutletRequestOptions {
  payoutId: string;
}

export interface PaymentLookupOptions extends OutletRequestOptions {
  transactionId: string;
}

export interface BusinessProfileOptions {
  outletId?: string;
}

export interface BusinessLocationOptions {
  outletId: string;
}

export interface CustomerError {
  code?: string | number;
  message?: string;
  message_title?: string;
  message_severity?: string;
}

export interface CustomerResponse<T> {
  data: T;
  success: boolean;
  errors?: CustomerError[];
}

export type CustomerRawData =
  JSONValue | JSONValue[] | Record<string, JSONValue> | null;
export type CustomerRawResponse = CustomerResponse<CustomerRawData>;

export interface CustomerMoney {
  value?: number;
  overall?: number;
  amount?: number;
  currency?: string;
  display_value?: string;
}

export interface GoPayEarningData {
  earnings: CustomerMoney;
}

export interface TransferDisplayDescription {
  type?: string;
  value?: string;
  is_emphasized?: boolean;
}

export interface TransferDisplay {
  title?: string;
  sub_title?: string;
  subtitle?: string;
  image_url?: string;
  company_icon_url?: string;
  is_enabled?: boolean;
  descriptions?: TransferDisplayDescription[];
}

export interface TransferBeneficiaryMetadata {
  accounts?: string;
  latest_company_icon_url?: string;
  [key: string]: JSONValue | undefined;
}

export interface TransferBeneficiary {
  id?: string;
  account_type?: string;
  destination_account_id?: string;
  image_url?: string;
  company_icon_url?: string;
  beneficiary_id?: string;
  beneficiary_name?: string;
  beneficiary_phone_no?: string;
  beneficiary_type?: string;
  account_id?: string;
  receiving_method_id?: string;
  company_name?: string;
  destination_country_code?: string;
  destination_currency?: string;
  transferred_at?: string;
  is_self_account?: boolean;
  is_self?: boolean;
  metadata?: TransferBeneficiaryMetadata;
  display?: TransferDisplay;
  trailing_menus?: JSONValue[];
}

export interface TransferDestinationAccount {
  icon_url?: string;
  account_type?: string;
  account_id?: string;
  additional_details?: Record<string, JSONValue>;
  company_name?: string;
  account_name?: string;
  display?: TransferDisplay;
  id_type?: string;
  company_code?: string;
  id?: string;
  intent?: string;
}

export interface TransferBeneficiaryProfileData {
  beneficiary_type?: string;
  preferred_destination?: TransferDestinationAccount;
  destinations?: TransferDestinationAccount[];
  image_url?: string;
  name?: string;
  has_beneficiary_linked?: boolean;
  id?: string;
  type?: string;
  is_self?: boolean;
  is_verified?: boolean;
}

export interface TransferReceivingMethodBlock {
  block_type?: string;
  block_messages?: JSONValue[];
}

export interface TransferReceivingMethodAccount {
  id: string;
  company_name: string;
  company_code: string;
  account_name: string;
  account_id: string;
  account_type: string;
  is_active: boolean;
  is_preferred: boolean;
  is_blocked: boolean;
  transfer_block?: TransferReceivingMethodBlock;
  company_icon_url?: string;
  additional_details?: Record<string, JSONValue>;
  display?: TransferDisplay;
  trailing_menus?: JSONValue[];
}

export interface TransferReceivingMethodsData {
  accounts: TransferReceivingMethodAccount[];
  descriptions?: TransferDisplayDescription[];
}

export interface TransferAmountLimit {
  min_amount?: CustomerMoney;
  max_amount?: CustomerMoney;
}

export interface TransferRoutePreferred {
  source_bank_code?: string;
  transfer_type?: string;
}

export interface TransferRoute {
  preferred_route?: TransferRoutePreferred;
}

export interface TransferEta {
  display_value?: string;
  value?: number;
}

export interface TransferSettingsData {
  amount_limit?: TransferAmountLimit;
  transfer_route?: TransferRoute;
  available_insurances?: JSONValue[];
  is_kyc_required?: boolean;
  eta_in_minutes?: TransferEta;
}

export interface TransferBeneficiaryListOptions {
  page?: number;
  pageSize?: number;
  hideSelfBeneficiary?: boolean;
  accountType?: string;
  companyCode?: string;
}

export interface TransferBeneficiaryProfileOptions {
  beneficiaryType?: string;
  selectedAccountId?: string;
  beneficiaryName?: string;
}

export interface TransferRecipientLookupOptions
  extends TransferBeneficiaryProfileOptions {
  beneficiaryIdentifier: string;
}

export interface TransferSettingsSavedRecipientOptions {
  flow?: string;
  destinationId: string;
  destinationType?: string;
  amount: number;
  currency?: string;
  disableGiftBanner?: boolean;
  beneficiaryId: string;
  beneficiaryIdType?: string;
  destinationAccountId?: never;
  destinationCompanyCode?: never;
}

export interface TransferSettingsDirectDestinationOptions {
  flow?: "direct_transfer";
  destinationId?: string;
  destinationType: "DESTINATION_ACCOUNT_ID";
  destinationAccountId: string;
  destinationCompanyCode: string;
  amount: number;
  currency?: string;
  disableGiftBanner?: boolean;
  beneficiaryId?: string;
  beneficiaryIdType?: string;
}

export type TransferSettingsOptions =
  | TransferSettingsSavedRecipientOptions
  | TransferSettingsDirectDestinationOptions;

export interface TransferSourceAccountsSavedRecipientOptions {
  intent?: string;
  type?: string;
  amount: number;
  currency?: string;
  beneficiaryIdentifier: string;
  beneficiaryType?: string;
  receivingMethodId: string;
  destinationType?: "RECEIVING_METHOD_ID";
  accountId?: never;
  companyCode?: never;
}

export interface TransferSourceAccountsDirectDestinationOptions {
  intent?: string;
  type?: string;
  amount: number;
  currency?: string;
  beneficiaryIdentifier?: string;
  beneficiaryType?: string;
  receivingMethodId?: never;
  destinationType: "DESTINATION_ACCOUNT_ID";
  accountId: string;
  companyCode: string;
}

export type TransferSourceAccountsOptions =
  | TransferSourceAccountsSavedRecipientOptions
  | TransferSourceAccountsDirectDestinationOptions;

export interface TransferDirectDestination {
  account_id: string;
  account_name: string;
  company_code: string;
}

export interface TransferFeeOptions {
  sourceMethod?: string;
  paymentOptionToken: string;
  amount: number;
  currency?: string;
  destinationId: string;
  destinationIdType?: string;
  accountId: string;
  companyCode?: string;
}

/** Inputs for the virtual-account GoPay top-up flow. */
export interface TopupOptions {
  phoneNumber: string;
  amount: number;
  bankCode: string;
  idempotencyKey?: string;
}

/** Inputs for looking up limits for one top-up destination and channel. */
export interface TopupSettingsOptions {
  destinationId: string;
  destinationType: string;
  bankCode: string;
  phoneNumber: string;
}

/** Inputs for looking up the fee for one virtual-account top-up. */
export interface TopupFeeOptions {
  destinationId: string;
  destinationType: string;
  companyCode: string;
  bankCode: string;
  amount: number;
}

export interface TransferSource {
  payment_method: string;
  payment_option_token: string;
}

export interface TransferProfileDestination {
  id: string;
  id_type: string;
  receiver_id?: string;
  receiver_type?: string;
}

export type TransferBankAccountDestination = TransferDirectDestination;

export type TransferDestination =
  TransferProfileDestination | TransferBankAccountDestination;

export interface TransferAmount {
  value: number;
  currency?: string;
}

export interface TransferChallengeValue {
  challenge_id: string;
  client_id: string;
}

export interface TransferChallengeAction {
  type: "GOPAY_PIN_CHALLENGE";
  value: TransferChallengeValue;
}

export interface TransferChallenge {
  provider_type: string;
  action: TransferChallengeAction;
  metadata: TransferChallengeMetadata;
}

export interface TransferChallengeMetadata {
  provider_type: string;
  challenge_id: string;
  client_id: string;
}

export interface TransferChallengePayloadValue {
  pin_token: string;
}

export interface TransferChallengePayload {
  metadata: TransferChallengeMetadata;
  type: "GOPAY_PIN_CHALLENGE";
  value: TransferChallengePayloadValue;
}

export interface CustomerTransferMetadata {
  receiver_name?: string;
  hermes_id?: string;
  payer_merchant_id?: string;
}

export interface PinTokenData {
  token: string;
}

export interface CustomerTransferRequest {
  source: TransferSource;
  destination: TransferDestination;
  amount: TransferAmount;
  metadata?: CustomerTransferMetadata;
  additional_details?: Record<string, JSONValue>;
  description?: string;
  challenge?: TransferChallengePayload;
}

export interface GMARawResponse {
  success: boolean;
  http_status?: number;
  errors: GMAErrorDetail[];
  action?: GMAAction;
  data: JSONValue;
  metadata?: Record<string, JSONValue>;
  additional_details?: Record<string, JSONValue>;
  description?: string;
}

export interface CustomerTransferResponseData {
  payment_id?: string;
  envelope_request_id?: string;
  beneficiary_id?: string;
}

export interface TransferFeeData {
  amount: CustomerMoney;
  total_amount: CustomerMoney;
  service_fee: CustomerMoney;
}

export interface TransferAccountGroup {
  section_title?: string;
  section_subtitle?: string;
  data?: TransferAccount[];
}

export interface TransferAccount {
  id?: string;
  id_type?: string;
  type?: string;
  code?: string;
  priority?: number;
  is_available?: boolean;
  is_balance_supported?: boolean;
  is_default?: boolean;
  is_last_used?: boolean;
  display?: TransferDisplay;
  balance?: CustomerMoney;
  additional_details?: Record<string, JSONValue>;
  transaction_type?: string;
  channel_type?: string;
  is_promo_supported?: boolean;
}

export interface TransferAccountsData {
  has_gopay_savings?: boolean;
  methods?: TransferAccountGroup[];
  subtitle?: string;
  accounts?: TransferAccountGroup[];
  virtual_accounts?: TransferAccountGroup[];
}

export interface BeneficiaryBank {
  bank_code?: string;
  bank_name?: string;
  bank_short_name?: string;
  icon_url?: string;
  bank_icon_url?: string;
  category?: string;
  is_active?: boolean;
  is_withdrawal_blocked?: boolean;
  metadata?: Record<string, JSONValue>;
}

export interface BeneficiaryBanksData {
  intent?: string;
  top_banks?: BeneficiaryBank[];
  partner_banks?: BeneficiaryBank[];
  our_banks?: BeneficiaryBank[];
  other_banks?: BeneficiaryBank[];
  banks?: BeneficiaryBank[];
}

export interface BeneficiaryBanksOptions {
  type?: "transfer";
  showWithdrawalBlockStatus?: boolean;
}

export interface ValidateBankAccountRequest {
  bankCode: string;
  accountNumber: string;
  verificationToken?: string;
  ownerName?: string;
}

export interface ValidateBankAccountData {
  account_name: string;
  account_number: string;
  bank_name: string;
  bank_code: string;
  bank_icon_url: string;
  account_type: string;
  total_amount: CustomerMoney;
  display_account_name: string;
}

export type ValidateBankAccountResponse =
  CustomerResponse<ValidateBankAccountData>;

export interface ValidateGoPayAccountRequest {
  phoneNumber: string;
}

export interface ValidateGoPayAccountData {
  kyc_status: string;
  is_blocked: boolean;
  qr_id: string;
  connection_type: string;
  connection_status: string;
  name: string;
  kyc_name: string;
  phone_number: string;
}

export type ValidateGoPayAccountResponse =
  CustomerResponse<ValidateGoPayAccountData>;

export interface ValidateGPTUAccountRequest {
  accountNo: string;
}

export interface RegisterBankAccountRequest {
  bankCode: string;
  accountNo: string;
  accountName: string;
}

export interface VerifyBankAccountRequest {
  verificationToken: string;
}

export interface GopayClientEventMap {
  "gma:access_token:update": [accessToken: string];
  "gma:refresh_token:update": [refreshToken: string];
  "gma:token:update": [accessToken: string, refreshToken: string];
  "gopay_customer:access_token:update": [accessToken: string];
  "gopay_customer:refresh_token:update": [refreshToken: string];
  "gopay_customer:identity_token:update": [identityToken: string];
  "gopay_customer:token:update": [
    accessToken: string,
    refreshToken: string,
    identityToken: string,
  ];
  "client:token:update": [
    service: "gma" | "gopay_customer" | "gobiz",
    tokens: GopayTokenPair & { identityToken?: string },
  ];
  "gobiz:access_token:update": [accessToken: string];
  "gobiz:refresh_token:update": [refreshToken: string];
  "gobiz:token:update": [accessToken: string, refreshToken: string];
}

export type GopayClientEvent = keyof GopayClientEventMap;

export interface GopayClientEventEmitter {
  on<Event extends GopayClientEvent>(
    event: Event,
    listener: (...args: GopayClientEventMap[Event]) => void,
  ): this;
  once<Event extends GopayClientEvent>(
    event: Event,
    listener: (...args: GopayClientEventMap[Event]) => void,
  ): this;
  off<Event extends GopayClientEvent>(
    event: Event,
    listener: (...args: GopayClientEventMap[Event]) => void,
  ): this;
  emit<Event extends GopayClientEvent>(
    event: Event,
    ...args: GopayClientEventMap[Event]
  ): boolean;
}

export interface APIErrorBody {
  success?: boolean;
  message?: string;
  code?: string | number;
  errors?: GMAErrorDetail[];
  action?: GMAAction;
  data: {
    verification_id?: string;
    verification_method?: string;
    default_method?: string;
    methods?: string[];
    is_multiple_method?: boolean | null;
    "2fa_token"?: string;
    two_fa_token?: string;
    challenge?: TransferChallenge;
  };
}

export interface GMAEligibilityRequest {
  phone: string;
}

/**
 * GMAEligibilityResponse represents the provider's eligibility result envelope
 * returned by the check.
 */
export interface GMAEligibilityResponse {
  success: boolean; // Reports whether the eligibility request succeeded.
  http_status: number; // Records the provider response status.
  errors: GMAErrorDetail[]; // Lists provider errors returned by the eligibility check.
}

export interface AuthLoginMethodsRequest {
  phone_number: string;
  country_code: "+62";
  email: string;
  device_verification_token_id: string;
  client_id: string;
  client_secret: string;
}

export interface AuthLoginMethodsResponseData {
  methods: string[];
  default_method?: string;
  verification_id: string;
  is_multiple_method?: boolean | null;
}

export interface AuthLoginMethodsResponse {
  success: boolean;
  data: AuthLoginMethodsResponseData;
  errors?: GMAErrorDetail[];
  action?: GMAAction;
}

export interface AuthCvsInitiateRequest {
  verification_id: string;
  flow: "login_1fa" | "login_2fa";
  verification_method: string;
  country_code: "+62";
  email_address: null;
  client_id: string;
  phone_number: string;
  client_secret: string;
  is_multiple_method: boolean | null;
  device_verification_token_id: null;
  "2fa_token"?: string;
}

export interface AuthCvsInitiateResponseData {
  otp_token?: string;
  challenge_id?: string;
  otp_length?: number;
}

export interface AuthCvsInitiateResponse {
  success: boolean;
  data: AuthCvsInitiateResponseData;
  errors?: GMAErrorDetail[];
  action?: GMAAction;
}

export interface AuthCvsVerifyRequest {
  client_id: string;
  client_secret: string;
  flow: "login_1fa" | "login_2fa";
  verification_method: string;
  verification_id: string;
  data: {
    otp: string;
    otp_token?: string;
    challenge_id?: string;
  };
}

export type AuthCvsVerifyResponseData =
  | { verification_token: string; "2fa_token"?: never }
  | { verification_token?: never; "2fa_token": string };

export interface AuthCvsVerifyResponse {
  success: boolean;
  data: AuthCvsVerifyResponseData;
  errors?: GMAErrorDetail[];
  action?: GMAAction;
}

export interface AuthAccountListRequest {
  client_id: string;
  client_secret: string;
}

export interface AuthAccountListResponseData {
  account_list: Array<{ account_id: string }>;
  "1fa_token": string;
}

export interface AuthAccountListResponse {
  success: boolean;
  data: AuthAccountListResponseData;
  errors?: GMAErrorDetail[];
  action?: GMAAction;
}

export interface AuthCvsTokenRequest {
  grant_type: "cvs";
  account_id: string;
  token: string;
  client_id: string;
  client_secret: string;
  ext_user_token: null;
}

export interface AuthChallengeTokenRequest {
  grant_type: "challenge";
  token: string;
  client_id: string;
  client_secret: string;
  ext_user_token: null;
}

export interface AuthTokenExchangeOptions {
  transactionId: string;
  verificationToken?: string;
}

export interface MerchantLoginMethodsOptions {
  request: AuthLoginMethodsRequest;
  transactionId: string;
}

export interface MerchantLoginCodeOptions {
  request: AuthCvsInitiateRequest;
  transactionId: string;
}

export interface VerifyMerchantLoginCodeOptions {
  request: AuthCvsVerifyRequest;
  transactionId: string;
}

export interface MerchantAccountSelectionOptions {
  request: AuthAccountListRequest;
  verificationToken: string;
  transactionId: string;
}

export interface CompleteMerchantSignInOptions {
  request: AuthCvsTokenRequest | AuthChallengeTokenRequest;
  options: AuthTokenExchangeOptions;
}

export interface AuthTokenExchangeResponse {
  success: boolean;
  data: TokenResponse;
  errors?: GMAErrorDetail[];
  action?: GMAAction;
}

export interface GMAOTPTokenRequest {
  otp_token: string;
  otp: string;
}

export interface GMAOTPTokenResponse {
  success: boolean;
  data: TokenResponse;
  errors?: GMAErrorDetail[];
  action?: GMAAction;
}

export interface GopayCustomerRefreshTokenRequest {
  client_id: string;
  client_secret: string;
  ext_user_token: string;
  grant_type: "refresh_token";
  token: string;
}

export interface GopayCustomerRefreshTokenResponse {
  data: {
    access_token: string;
    refresh_token: string;
    device_token?: string;
  };
}

export interface GopayCustomerIdentityTokenRequest {
  metadata: {
    token: string;
    [key: string]: JSONValue;
  };
  additionalData: JSONValue | null;
}

export interface GopayCustomerIdentityTokenOptions {
  clientId?: string;
}

export interface ConnectWalletIdentityOptions
  extends GopayCustomerIdentityTokenOptions {
  request: GopayCustomerIdentityTokenRequest;
}

export interface GopayCustomerIdentityTokenResponse {
  data: {
    action: {
      type: "REDIRECT_WEBVIEW";
      value: {
        url: string;
        message: string;
        headers_data: {
          "x-identity-token": string;
          container_user_type: "customer";
          user_type: "merchant";
        };
      };
    };
  };
}

export interface AuthRefreshTokenRequest {
  grant_type: "refresh_token";
  token: string;
  client_id: string;
  client_secret: string;
  ext_user_token: string;
}

export interface AuthRefreshTokenResponse {
  data: TokenResponse;
}

export interface GoBizLoginRequest {
  email: string;
  login_type: "password";
  client_id: "go-biz-web-new";
}

export interface StartGoBizSignInOptions {
  email: string;
}

export interface GoBizSignInOptions {
  email: string;
  password: string;
}

export type GoBizLoginResponse = GoIDResponse<Record<string, never>>;

export interface GoBizPasswordTokenRequest {
  client_id: "go-biz-web-new";
  grant_type: "password";
  data: {
    email: string;
    password: string;
  };
}

export interface GoBizRefreshTokenRequest {
  client_id: "go-biz-web-new";
  grant_type: "refresh_token";
  data: {
    refresh_token: string;
  };
}

export interface TransferBeneficiaryQuery {
  page: number;
  page_size: number;
  hide_self_beneficiary?: boolean;
  account_type?: string;
  company_code?: string;
}

export interface TransferBeneficiaryProfileQuery {
  beneficiary_identifier: string;
  beneficiary_type: string;
  selected_account_id?: string;
  beneficiary_name?: string;
}

export interface TransferSettingsQuery {
  flow: string;
  dest_id: string;
  dest_type: string;
  amount: number;
  currency: string;
  disable_gift_banner: boolean;
  beneficiary_id?: string;
  beneficiary_id_type?: string;
}

export interface TransferSourceAccountsQuery {
  intent: string;
  type: string;
  amount: number;
  currency: string;
  beneficiary_identifier?: string;
  beneficiary_type?: string;
  receiving_method_id?: string;
  account_id?: string;
  company_code?: string;
}

export interface TransferFeeQuery {
  source_method: string;
  payment_option_token: string;
  amount: number;
  currency: string;
  destination_id: string;
  destination_id_type: string;
  account_id: string;
  company_code: string;
}

export interface CustomerPinTokenRequest {
  challenge_id: string;
  client_id: string;
  pin: string;
}

export interface GMAQRISRequest {
  transaction_details: {
    gross_amount: QRISAmount;
  };
  qris: {
    dynamic_qris_label: string;
  };
}

export interface GMAPayoutRequest {
  amount: number;
  wallet_type: "qris";
}

export interface GMAPayoutConfirmationQuery {
  wallet_type: string;
}

export interface GMARefundRequest {
  transaction_id: string;
  refund_id: string;
  merchant_id: string;
  amount: number;
  reason: string;
}

export interface JournalEndpointRequest {
  from: number;
  size: number;
  sort: {
    time: {
      order: JournalOrder;
    };
  };
  query: JournalClause[];
}

export type APIServiceName =
  | "gma"
  | "gobiz"
  | "auth"
  | "customer-web"
  | "customer-auth"
  | "customer-identity";

export interface GMAAPIError extends Error {
  status: number;
  code?: string | number;
  body: APIErrorBody;
  headers: Record<string, string>;
  method: string;
  url: string;
  service: APIServiceName;
  retryAfter?: number;
  rateLimitReset?: number;
  rateLimitLimit?: number;
  rateLimitRemaining?: number;
  requestId?: string;
  serviceRequestId?: string;
}

/**
 * GopayClient owns separate in-memory credentials and service state for three
 * product service groups.
 */
export class GopayClient {
  // Default device values supply the client profile when callers omit
  // overrides for each service call.
  private static readonly DEFAULT_DEVICE: Readonly<DeviceConfig> =
    Object.freeze({
      acceptLanguage: "id",
      appType: "GOPAY-MERCHANT",
      appId: "com.gojek.gopaymerchant",
      appVersion: "2.7.1",
      authSDKVersion: "1.0.0",
      cvSDKVersion: "1.0.0",
      deviceOS: "Android, 13",
      phoneModel: "Xiaomi, 2201117TY",
      phoneMake: "Xiaomi",
      platform: "Android",
      d1: "0E:BA:0E:98:74:FC:91:76:2F:A0:72:B8:69:56:D0:E9:11:84:F1:AA:18:66:7E:2A:43:D1:4F:0F:4F:0C:ED:AD",
      m1:
        "2:UNKNOWN,3:1789378164492-4936610938138106332," +
        "4:104713,5:bengal|1900|8,6:UNKNOWN," +
        '7:"Chii-5G",8:1080x2263,9:passive,network,fused,gps,' +
        "10:0,11:JKD1YXEkWILhEsxovLCmWuFga0ZzRe9rj9qw4dZu2Ro=",
      location: "-7.6631136,110.4009926",
      sourceApp: "gopay-merchant",
      timezone: "GMT+07:00",
      gojekTimezone: "Asia/Jakarta",
      pushTokenType: "FCM",
      theme: "LIGHT",
      e2: "62A17EF5237E326321482BE4F7A8D",
      codecKey:
        ".eUeTu(T7w-Ax17&1cj#K|_-}8B[2/E+y~ls'k%z+Z?(r!Bz@^l+h.S6&$?ryGQ",
      userType: "merchant",
      userLocale: "id_ID",
      gojekCountryCode: "ID",
      deviceToken: "",
      nativeDeviceToken: "",
      webDeviceToken: "",
    });

  // The emitter reports access, refresh, and identity-token changes after
  // their values are stored.
  public readonly ev: GopayClientEventEmitter =
    new EventEmitter() as GopayClientEventEmitter;

  private readonly gmaBaseUrl: string; // GoPay Merchant App service base
  private readonly authBaseUrl: string; // GoPay Merchant App sign-in base
  private readonly goBizBaseUrl: string; // GoBiz Web service base
  // customerWebBaseUrl, customerRefreshTokenBaseUrl, and
  // customerIdentityBaseUrl route GoPay Customer Web APIs, renewal, and
  // identity linking separately. Overrides must preserve each operation's
  // service.
  private readonly customerWebBaseUrl: string; // GoPay Customer Web API base
  // GoPay Customer Web refresh service base.
  private readonly customerRefreshTokenBaseUrl: string;
  // GoPay Customer Web identity service base.
  private readonly customerIdentityBaseUrl: string;
  // Client ID used for GoPay Customer Web identity linking.
  private readonly customerIdentityClientId: string;
  // Caller-supplied renewal credentials stay separate from session tokens and
  // remain in memory for this client.
  private readonly gopayCustomerRefresh:
    GopayClientOptions["gopayCustomerRefresh"];
  // These promises coalesce overlapping refreshes so concurrent calls do not
  // rotate one service's refresh token more than once.
  private readonly sessionRefreshes: {
    gma?: Promise<void>;
    gopayCustomer?: Promise<void>;
    gobizWeb?: Promise<void>;
  } = {};
  private readonly timeoutMs: number; // Maximum wait for each HTTP attempt
  private readonly device: DeviceConfig; // Request device profile
  private readonly sessionId: string; // Reused session identifier
  private readonly uniqueId: string; // Reused device identifier for this client
  // Each product's credential set stays separate and is available for
  // caller-managed persistence.
  public readonly tokens: GopayClientTokens;
  private outletId: string; // Default business location for merchant operations

  /**
   * GopayClient stores supplied credential sets and applies device, location,
   * timeout defaults, and optional GoPay Customer Web renewal credentials.
   * Restore saved sessions, device tokens, and identifiers after a restart;
   * supply gopayCustomerRefresh to enable automatic GoPay Customer Web renewal.
   * Missing session identifiers are generated, and an invalid or absent
   * timeout selects 30,000 milliseconds.
   */
  public constructor(options: GopayClientOptions = {}) {
    this.tokens = {
      gma: {
        accessToken: options.tokens?.gma?.accessToken || "",
        refreshToken: options.tokens?.gma?.refreshToken || "",
      },
      gopayCustomer: {
        accessToken: options.tokens?.gopayCustomer?.accessToken || "",
        refreshToken: options.tokens?.gopayCustomer?.refreshToken || "",
        identityToken: options.tokens?.gopayCustomer?.identityToken || "",
      },
      gobizWeb: {
        accessToken: options.tokens?.gobizWeb?.accessToken || "",
        refreshToken: options.tokens?.gobizWeb?.refreshToken || "",
      },
    };
    this.outletId =
      (options.outletId || DEFAULT_OUTLET).trim() || DEFAULT_OUTLET;
    this.sessionId = (options.sessionId || crypto.randomUUID()).trim();
    this.uniqueId = (
      options.uniqueId || crypto.randomBytes(8).toString("hex")
    ).trim();
    this.gmaBaseUrl = (options.gmaBaseUrl || GMA_BASE_URL).replace(/\/+$/, "");
    this.authBaseUrl = (options.authBaseUrl || AUTH_BASE_URL).replace(
      /\/+$/,
      "",
    );
    this.goBizBaseUrl = (options.goBizBaseUrl || GOBIZ_BASE_URL).replace(
      /\/+$/,
      "",
    );
    this.customerWebBaseUrl = (
      options.customerWebBaseUrl || CUSTOMER_WEB_BASE_URL
    ).replace(/\/+$/, "");
    this.customerRefreshTokenBaseUrl = (
      options.customerRefreshTokenBaseUrl || this.authBaseUrl
    ).replace(/\/+$/, "");
    this.customerIdentityBaseUrl = (
      options.customerIdentityBaseUrl || CUSTOMER_IDENTITY_BASE_URL
    ).replace(/\/+$/, "");
    this.customerIdentityClientId =
      options.customerIdentityClientId || CUSTOMER_IDENTITY_CLIENT_ID;
    this.gopayCustomerRefresh = options.gopayCustomerRefresh;
    const configuredTimeout = options.timeoutMs || 0;
    this.timeoutMs =
      Number.isSafeInteger(configuredTimeout) && configuredTimeout > 0
        ? configuredTimeout
        : DEFAULT_TIMEOUT_MS;
    this.device = {
      ...GopayClient.DEFAULT_DEVICE,
      deviceToken:
        options.deviceToken || GopayClient.DEFAULT_DEVICE.deviceToken,
      nativeDeviceToken:
        options.nativeDeviceToken ||
        GopayClient.DEFAULT_DEVICE.nativeDeviceToken,
      webDeviceToken:
        options.webDeviceToken || GopayClient.DEFAULT_DEVICE.webDeviceToken,
      ...(options.device || {}),
    };
  }

  /**
   * GMA returns GoPay Merchant App sign-in, payment, payout, and business
   * location operations, including payout bank setup and GoPay Savings checks.
   */
  public GMA(): GMAService {
    const checkMerchantLogin = async (
      request: GMAEligibilityRequest,
    ): Promise<GMAEligibilityResponse> => {
      const url = new URL("/api/v2/login/eligibility", this.gmaBaseUrl + "/");
      const body = JSON.stringify(request);
      const httpResponse = await fetch(url, {
        method: "POST",
        headers: this.gmaHeaders("POST", url, body, DEFAULT_OUTLET, false),
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        throw this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "gma",
        );
      }

      return (await httpResponse.json()) as GMAEligibilityResponse;
    };

    const getMerchantLoginOptions = async (
      options: MerchantLoginMethodsOptions,
    ): Promise<AuthLoginMethodsResponse> => {
      const request = options.request;
      const url = new URL(AUTH_LOGIN_METHODS_PATH, this.authBaseUrl + "/");
      const body = JSON.stringify(request);
      const httpResponse = await fetch(url, {
        method: "POST",
        headers: this.authHeaders("POST", url, body, "1.0.0", {
          "Transaction-ID": options.transactionId,
        }),
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        throw this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "auth",
        );
      }

      return (await httpResponse.json()) as AuthLoginMethodsResponse;
    };

    const sendLoginCode = async (
      options: MerchantLoginCodeOptions,
    ): Promise<AuthCvsInitiateResponse> => {
      const request = options.request;
      const url = new URL(AUTH_CVS_INITIATE_PATH, this.authBaseUrl + "/");
      const body = JSON.stringify(request);
      const httpResponse = await fetch(url, {
        method: "POST",
        headers: this.authHeaders("POST", url, body, "1.0.0", {
          Authorization: "",
          "Transaction-ID": options.transactionId,
        }),
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        throw this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "auth",
        );
      }

      return (await httpResponse.json()) as AuthCvsInitiateResponse;
    };

    const verifyLoginCode = async (
      options: VerifyMerchantLoginCodeOptions,
    ): Promise<AuthCvsVerifyResponse> => {
      const request = options.request;
      const url = new URL(AUTH_CVS_VERIFY_PATH, this.authBaseUrl + "/");
      const body = JSON.stringify(request);
      const httpResponse = await fetch(url, {
        method: "POST",
        headers: this.authHeaders("POST", url, body, "1.0.0", {
          "Transaction-ID": options.transactionId,
        }),
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        throw this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "auth",
        );
      }

      return (await httpResponse.json()) as AuthCvsVerifyResponse;
    };

    const listMerchantAccounts = async (
      options: MerchantAccountSelectionOptions,
    ): Promise<AuthAccountListResponse> => {
      const request = options.request;
      const url = new URL(AUTH_ACCOUNT_LIST_PATH, this.authBaseUrl + "/");
      const body = JSON.stringify(request);
      const httpResponse = await fetch(url, {
        method: "POST",
        headers: this.authHeaders("POST", url, body, "1.0.0", {
          "Verification-Token": "Bearer " + options.verificationToken,
          "Transaction-ID": options.transactionId,
        }),
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        throw this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "auth",
        );
      }

      return (await httpResponse.json()) as AuthAccountListResponse;
    };

    const completeMerchantSignIn = async (
      options: CompleteMerchantSignInOptions,
    ): Promise<AuthTokenExchangeResponse> => {
      const request = options.request;
      const url = new URL("/goto-auth/token", this.authBaseUrl + "/");
      const body = JSON.stringify(request);
      const headers: Record<string, string> = {
        "Transaction-ID": options.options.transactionId,
      };

      if (options.options.verificationToken) {
        headers["Verification-Token"] =
          "Bearer " + options.options.verificationToken;
      }

      const httpResponse = await fetch(url, {
        method: "POST",
        headers: this.authHeaders("POST", url, body, "1.0.0", headers),
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        throw this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "auth",
        );
      }

      const tokenResponse =
        (await httpResponse.json()) as AuthTokenExchangeResponse;
      const previousAccessToken = this.tokens.gma.accessToken;
      const previousRefreshToken = this.tokens.gma.refreshToken;
      this.tokens.gma.accessToken = tokenResponse.data.access_token;
      this.tokens.gma.refreshToken = tokenResponse.data.refresh_token;
      if (tokenResponse.data.device_token) {
        this.device.deviceToken = tokenResponse.data.device_token;
      }
      if (previousAccessToken !== this.tokens.gma.accessToken) {
        this.ev.emit("gma:access_token:update", this.tokens.gma.accessToken);
      }
      if (previousRefreshToken !== this.tokens.gma.refreshToken) {
        this.ev.emit("gma:refresh_token:update", this.tokens.gma.refreshToken);
      }
      if (
        previousAccessToken !== this.tokens.gma.accessToken ||
        previousRefreshToken !== this.tokens.gma.refreshToken
      ) {
        this.ev.emit(
          "gma:token:update",
          this.tokens.gma.accessToken,
          this.tokens.gma.refreshToken,
        );
        this.ev.emit("client:token:update", "gma", { ...this.tokens.gma });
      }
      return tokenResponse;
    };

    const completeOtpLogin = async (
      request: GMAOTPTokenRequest,
    ): Promise<GMAOTPTokenResponse> => {
      const url = new URL("/api/auth/token", this.gmaBaseUrl + "/");
      const body = JSON.stringify(request);
      const httpResponse = await fetch(url, {
        method: "POST",
        headers: this.gmaHeaders("POST", url, body, DEFAULT_OUTLET, false),
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        throw this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "gma",
        );
      }

      const tokenResponse = (await httpResponse.json()) as GMAOTPTokenResponse;
      const previousAccessToken = this.tokens.gma.accessToken;
      const previousRefreshToken = this.tokens.gma.refreshToken;
      this.tokens.gma.accessToken = tokenResponse.data.access_token;
      this.tokens.gma.refreshToken = tokenResponse.data.refresh_token;
      if (tokenResponse.data.device_token) {
        this.device.deviceToken = tokenResponse.data.device_token;
      }
      if (previousAccessToken !== this.tokens.gma.accessToken) {
        this.ev.emit("gma:access_token:update", this.tokens.gma.accessToken);
      }
      if (previousRefreshToken !== this.tokens.gma.refreshToken) {
        this.ev.emit("gma:refresh_token:update", this.tokens.gma.refreshToken);
      }
      if (
        previousAccessToken !== this.tokens.gma.accessToken ||
        previousRefreshToken !== this.tokens.gma.refreshToken
      ) {
        this.ev.emit(
          "gma:token:update",
          this.tokens.gma.accessToken,
          this.tokens.gma.refreshToken,
        );
        this.ev.emit("client:token:update", "gma", { ...this.tokens.gma });
      }
      return tokenResponse;
    };

    const refreshMerchantSession = async (): Promise<AuthRefreshTokenResponse> => {
      if (!this.tokens.gma.refreshToken) {
        throw new Error("refreshToken is required");
      }

      const request: AuthRefreshTokenRequest = {
        grant_type: "refresh_token",
        token: this.tokens.gma.refreshToken,
        client_id: AUTH_CLIENT_ID,
        client_secret: AUTH_CLIENT_SECRET,
        ext_user_token: "",
      };
      const url = new URL("/goto-auth/token", this.authBaseUrl + "/");
      const body = JSON.stringify(request);
      const httpResponse = await fetch(url, {
        method: "POST",
        headers: this.authHeaders("POST", url, body, "1.2.0"),
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        throw this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "auth",
        );
      }

      const response = (await httpResponse.json()) as AuthRefreshTokenResponse;
      const previousAccessToken = this.tokens.gma.accessToken;
      const previousRefreshToken = this.tokens.gma.refreshToken;
      this.tokens.gma.accessToken = response.data.access_token;
      this.tokens.gma.refreshToken = response.data.refresh_token;
      if (response.data.device_token) {
        this.device.deviceToken = response.data.device_token;
      }
      if (previousAccessToken !== this.tokens.gma.accessToken) {
        this.ev.emit("gma:access_token:update", this.tokens.gma.accessToken);
      }
      if (previousRefreshToken !== this.tokens.gma.refreshToken) {
        this.ev.emit("gma:refresh_token:update", this.tokens.gma.refreshToken);
      }
      if (
        previousAccessToken !== this.tokens.gma.accessToken ||
        previousRefreshToken !== this.tokens.gma.refreshToken
      ) {
        this.ev.emit(
          "gma:token:update",
          this.tokens.gma.accessToken,
          this.tokens.gma.refreshToken,
        );
        this.ev.emit("client:token:update", "gma", { ...this.tokens.gma });
      }
      return response;
    };

    // These merchant profile, outlet, payment, payout, refund, cancellation,
    // savings-account, and payout-bank calls renew only an exact expired-token
    // rejection, then replay that same endpoint once with freshly signed headers.
    const getBusinessProfile = async (
      options: BusinessProfileOptions = {},
    ): Promise<ProfileResponse> => {
      const url = new URL("/api/profile", this.gmaBaseUrl + "/");
      const requestAccessToken = this.tokens.gma.accessToken;
      let httpResponse = await fetch(url, {
        method: "GET",
        headers: this.gmaHeaders(
          "GET",
          url,
          "",
          options.outletId || this.outletId,
          true,
        ),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gma",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "GET",
          headers: this.gmaHeaders(
            "GET",
            url,
            "",
            options.outletId || this.outletId,
            true,
          ),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "GET",
          url,
          "gma",
        );
        throw apiError;
      }
      const endpointResponse: ProfileResponse =
        (await httpResponse.json()) as ProfileResponse;
      return endpointResponse;
    };

    const listBusinessLocations = async (): Promise<OutletsResponse> => {
      const url = new URL("/api/outlets", this.gmaBaseUrl + "/");
      const requestAccessToken = this.tokens.gma.accessToken;
      let httpResponse = await fetch(url, {
        method: "GET",
        headers: this.gmaHeaders("GET", url, "", DEFAULT_OUTLET, true),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gma",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "GET",
          headers: this.gmaHeaders("GET", url, "", DEFAULT_OUTLET, true),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "GET",
          url,
          "gma",
        );
        throw apiError;
      }
      const endpointResponse: OutletsResponse =
        (await httpResponse.json()) as OutletsResponse;
      return endpointResponse;
    };

    const createQRISPayment = async (
      options: CreateQRISOptions,
    ): Promise<QRISChargeResponse> => {
      const label = options.label || "";
      // Enforce the 40 UTF-16 code-unit limit before sending the payment.
      if (label.length > 40)
        throw new TypeError(
          "label must be a string with at most 40 UTF-16 code units",
        );
      // QRISAmount permits numeric strings, so validate their value without
      // changing the caller's representation in the request body.
      const grossAmount = Number(options.grossAmount);
      // Reject out-of-range IDR amounts before sending a charge request.
      if (
        !Number.isSafeInteger(grossAmount) ||
        grossAmount < 1 ||
        grossAmount > MAX_QRIS_AMOUNT
      ) {
        throw new RangeError(
          "grossAmount must be an integer from 1 through " + MAX_QRIS_AMOUNT,
        );
      }
      const request: GMAQRISRequest = {
        transaction_details: { gross_amount: options.grossAmount },
        qris: { dynamic_qris_label: label },
      };
      const url = new URL(
        "/api/transactions/charge/qris-link",
        this.gmaBaseUrl + "/",
      );
      const body = JSON.stringify(request);
      const requestAccessToken = this.tokens.gma.accessToken;
      let httpResponse = await fetch(url, {
        method: "POST",
        headers: this.gmaHeaders(
          "POST",
          url,
          body,
          options.outletId || this.outletId,
          true,
        ),
        body: body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gma",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "POST",
          headers: this.gmaHeaders(
            "POST",
            url,
            body,
            options.outletId || this.outletId,
            true,
          ),
          body: body,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "gma",
        );
        throw apiError;
      }
      const response: QRISChargeResponse =
        (await httpResponse.json()) as QRISChargeResponse;
      return response;
    };

    const reviewPayout = async (
      options: PayoutConfirmationOptions = {},
    ): Promise<PayoutConfirmationResponse> => {
      const url = new URL("/api/v1/payout-confirm", this.gmaBaseUrl + "/");
      url.searchParams.set("wallet_type", options.walletType || "qris");
      const requestAccessToken = this.tokens.gma.accessToken;
      let httpResponse = await fetch(url, {
        method: "GET",
        headers: this.gmaHeaders(
          "GET",
          url,
          "",
          options.outletId || this.outletId,
          true,
        ),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gma",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "GET",
          headers: this.gmaHeaders(
            "GET",
            url,
            "",
            options.outletId || this.outletId,
            true,
          ),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "GET",
          url,
          "gma",
        );
        throw apiError;
      }
      const endpointResponse: PayoutConfirmationResponse =
        (await httpResponse.json()) as PayoutConfirmationResponse;
      return endpointResponse;
    };

    const requestPayout = async (
      options: SubmitPayoutOptions,
    ): Promise<PayoutSubmissionResponse> => {
      if (!Number.isSafeInteger(options.amount) || options.amount <= 0)
        throw new TypeError("amount must be a positive safe integer");
      const outletId = options.outletId || this.outletId;
      if (!outletId.trim() || outletId === DEFAULT_OUTLET)
        throw new TypeError("outletId must identify one outlet");
      const request: GMAPayoutRequest = {
        amount: options.amount,
        wallet_type: "qris",
      };
      const url = new URL("/api/payouts/manual", this.gmaBaseUrl + "/");
      const body = JSON.stringify(request);
      const requestAccessToken = this.tokens.gma.accessToken;
      let httpResponse = await fetch(url, {
        method: "POST",
        headers: this.gmaHeaders("POST", url, body, outletId, true),
        body: body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gma",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "POST",
          headers: this.gmaHeaders("POST", url, body, outletId, true),
          body: body,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "gma",
        );
        throw apiError;
      }
      const endpointResponse: PayoutSubmissionResponse =
        (await httpResponse.json()) as PayoutSubmissionResponse;
      return endpointResponse;
    };

    const getPayoutDetails = async (
      options: PayoutDetailsOptions,
    ): Promise<PayoutDetailResponse> => {
      if (!options.payoutId.trim())
        throw new TypeError("payoutId is required");
      const url = new URL(
        "/api/v3/histories/payouts/" + encodeURIComponent(options.payoutId),
        this.gmaBaseUrl + "/",
      );
      const requestAccessToken = this.tokens.gma.accessToken;
      let httpResponse = await fetch(url, {
        method: "GET",
        headers: this.gmaHeaders(
          "GET",
          url,
          "",
          options.outletId || this.outletId,
          true,
        ),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gma",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "GET",
          headers: this.gmaHeaders(
            "GET",
            url,
            "",
            options.outletId || this.outletId,
            true,
          ),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "GET",
          url,
          "gma",
        );
        throw apiError;
      }
      const endpointResponse: PayoutDetailResponse =
        (await httpResponse.json()) as PayoutDetailResponse;
      return endpointResponse;
    };

    const checkPaymentStatus = async (
      options: PaymentLookupOptions,
    ): Promise<TransactionStatusResponse> => {
      if (!options.transactionId.trim())
        throw new TypeError("transactionId is required");
      const url = new URL(
        "/api/transactions/" +
          encodeURIComponent(options.transactionId) +
          "/status",
        this.gmaBaseUrl + "/",
      );
      const requestAccessToken = this.tokens.gma.accessToken;
      let httpResponse = await fetch(url, {
        method: "GET",
        headers: this.gmaHeaders(
          "GET",
          url,
          "",
          options.outletId || this.outletId,
          true,
        ),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gma",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "GET",
          headers: this.gmaHeaders(
            "GET",
            url,
            "",
            options.outletId || this.outletId,
            true,
          ),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "GET",
          url,
          "gma",
        );
        throw apiError;
      }
      const endpointResponse: TransactionStatusResponse =
        (await httpResponse.json()) as TransactionStatusResponse;
      return endpointResponse;
    };

    const getPaymentDetails = async (
      options: PaymentLookupOptions,
    ): Promise<UnifiedTransactionResponse> => {
      if (!options.transactionId.trim())
        throw new TypeError("transactionId is required");
      const url = new URL(
        "/api/v1/unified-histories/transactions/" +
          encodeURIComponent(options.transactionId),
        this.gmaBaseUrl + "/",
      );
      const requestAccessToken = this.tokens.gma.accessToken;
      let httpResponse = await fetch(url, {
        method: "GET",
        headers: this.gmaHeaders(
          "GET",
          url,
          "",
          options.outletId || this.outletId,
          true,
        ),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gma",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "GET",
          headers: this.gmaHeaders(
            "GET",
            url,
            "",
            options.outletId || this.outletId,
            true,
          ),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "GET",
          url,
          "gma",
        );
        throw apiError;
      }
      const endpointResponse: UnifiedTransactionResponse =
        (await httpResponse.json()) as UnifiedTransactionResponse;
      return endpointResponse;
    };

    const refundPayment = async (
      options: RefundPaymentOptions,
    ): Promise<RefundTransactionResponse> => {
      if (!options.transactionId.trim())
        throw new TypeError("transactionId is required");
      if (!options.refundId.trim()) throw new TypeError("refundId is required");
      if (!Number.isSafeInteger(options.amount) || options.amount <= 0)
        throw new TypeError("amount must be a positive safe integer");
      // Reject reasons above 240 UTF-16 code units before sending the refund.
      if (options.reason && options.reason.length > 240)
        throw new TypeError("reason must not exceed 240 characters");
      const merchantId =
        options.merchantId || options.outletId || this.outletId;
      if (!merchantId.trim() || merchantId === DEFAULT_OUTLET)
        throw new TypeError("merchantId must identify one outlet");
      const request: GMARefundRequest = {
        transaction_id: options.transactionId,
        refund_id: options.refundId,
        merchant_id: merchantId,
        amount: options.amount,
        reason: options.reason || "",
      };
      const url = new URL("/api/transactions/refund", this.gmaBaseUrl + "/");
      const body = JSON.stringify(request);
      const requestAccessToken = this.tokens.gma.accessToken;
      let httpResponse = await fetch(url, {
        method: "POST",
        headers: this.gmaHeaders(
          "POST",
          url,
          body,
          options.outletId || this.outletId,
          true,
        ),
        body: body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gma",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "POST",
          headers: this.gmaHeaders(
            "POST",
            url,
            body,
            options.outletId || this.outletId,
            true,
          ),
          body: body,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "gma",
        );
        throw apiError;
      }
      const endpointResponse: RefundTransactionResponse =
        (await httpResponse.json()) as RefundTransactionResponse;
      return endpointResponse;
    };

    const cancelPayment = async (
      options: PaymentLookupOptions,
    ): Promise<CancelTransactionResponse> => {
      if (!options.transactionId.trim())
        throw new TypeError("transactionId is required");
      const url = new URL(
        "/api/transactions/" +
          encodeURIComponent(options.transactionId) +
          "/cancel",
        this.gmaBaseUrl + "/",
      );
      const requestAccessToken = this.tokens.gma.accessToken;
      let httpResponse = await fetch(url, {
        method: "POST",
        headers: this.gmaHeaders(
          "POST",
          url,
          "",
          options.outletId || this.outletId,
          true,
        ),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gma",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "POST",
          headers: this.gmaHeaders(
            "POST",
            url,
            "",
            options.outletId || this.outletId,
            true,
          ),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "gma",
        );
        throw apiError;
      }
      const endpointResponse: CancelTransactionResponse =
        (await httpResponse.json()) as CancelTransactionResponse;
      return endpointResponse;
    };

    const validateGoPaySavingsAccount = async (
      request: ValidateGPTUAccountRequest,
    ): Promise<GMARawResponse> => {
      if (!request.accountNo.trim())
        throw new TypeError("accountNo is required");
      const url = new URL(
        "/api/bank-accounts/validate-gptu",
        this.gmaBaseUrl + "/",
      );
      const body = JSON.stringify({ account_no: request.accountNo });
      const requestAccessToken = this.tokens.gma.accessToken;
      let httpResponse = await fetch(url, {
        method: "POST",
        headers: this.gmaHeaders("POST", url, body, this.outletId, true),
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gma",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "POST",
          headers: this.gmaHeaders("POST", url, body, this.outletId, true),
          body,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "gma",
        );
        throw apiError;
      }
      const endpointResponse: GMARawResponse =
        (await httpResponse.json()) as GMARawResponse;
      return endpointResponse;
    };

    const addPayoutBankAccount = async (
      request: RegisterBankAccountRequest,
    ): Promise<GMARawResponse> => {
      if (!request.bankCode.trim()) throw new TypeError("bankCode is required");
      if (!request.accountNo.trim())
        throw new TypeError("accountNo is required");
      if (!request.accountName.trim())
        throw new TypeError("accountName is required");
      const body = {
        bank_code: request.bankCode,
        account_no: request.accountNo,
        account_name: request.accountName,
      };
      const url = new URL(
        "/api/v2/bank-accounts/register",
        this.gmaBaseUrl + "/",
      );
      const bodyText = JSON.stringify(body);
      const requestAccessToken = this.tokens.gma.accessToken;
      let httpResponse = await fetch(url, {
        method: "POST",
        headers: this.gmaHeaders("POST", url, bodyText, this.outletId, true),
        body: bodyText,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gma",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "POST",
          headers: this.gmaHeaders(
            "POST",
            url,
            bodyText,
            this.outletId,
            true,
          ),
          body: bodyText,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "gma",
        );
        throw apiError;
      }
      const endpointResponse: GMARawResponse =
        (await httpResponse.json()) as GMARawResponse;
      return endpointResponse;
    };

    const confirmPayoutBankAccount = async (
      request: VerifyBankAccountRequest,
    ): Promise<GMARawResponse> => {
      if (!request.verificationToken.trim())
        throw new TypeError("verificationToken is required");
      const body = {
        verification_token: request.verificationToken,
      };
      const url = new URL(
        "/api/v2/bank-accounts/verify",
        this.gmaBaseUrl + "/",
      );
      const bodyText = JSON.stringify(body);
      const requestAccessToken = this.tokens.gma.accessToken;
      let httpResponse = await fetch(url, {
        method: "POST",
        headers: this.gmaHeaders("POST", url, bodyText, this.outletId, true),
        body: bodyText,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gma",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "POST",
          headers: this.gmaHeaders(
            "POST",
            url,
            bodyText,
            this.outletId,
            true,
          ),
          body: bodyText,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "gma",
        );
        throw apiError;
      }
      const endpointResponse: GMARawResponse =
        (await httpResponse.json()) as GMARawResponse;
      return endpointResponse;
    };

    const selectBusinessLocation = (options: BusinessLocationOptions): void => {
      const nextOutletId = options.outletId.trim();
      this.outletId =
        nextOutletId && nextOutletId !== "null" && nextOutletId !== "undefined"
          ? nextOutletId
          : DEFAULT_OUTLET;
    };

    const useCredentials = (tokens: GopayTokenPair): void => {
      const previousAccessToken = this.tokens.gma.accessToken;
      const previousRefreshToken = this.tokens.gma.refreshToken;
      this.tokens.gma.accessToken = tokens.accessToken;
      this.tokens.gma.refreshToken = tokens.refreshToken;
      if (previousAccessToken !== this.tokens.gma.accessToken) {
        this.ev.emit("gma:access_token:update", this.tokens.gma.accessToken);
      }
      if (previousRefreshToken !== this.tokens.gma.refreshToken) {
        this.ev.emit("gma:refresh_token:update", this.tokens.gma.refreshToken);
      }
      if (
        previousAccessToken !== this.tokens.gma.accessToken ||
        previousRefreshToken !== this.tokens.gma.refreshToken
      ) {
        this.ev.emit(
          "gma:token:update",
          this.tokens.gma.accessToken,
          this.tokens.gma.refreshToken,
        );
        this.ev.emit("client:token:update", "gma", { ...this.tokens.gma });
      }
    };
    return {
      checkMerchantLogin,
      getMerchantLoginOptions,
      sendLoginCode,
      verifyLoginCode,
      listMerchantAccounts,
      completeMerchantSignIn,
      completeOtpLogin,
      refreshMerchantSession,
      getBusinessProfile,
      listBusinessLocations,
      createQRISPayment,
      reviewPayout,
      requestPayout,
      getPayoutDetails,
      checkPaymentStatus,
      getPaymentDetails,
      refundPayment,
      cancelPayment,
      validateGoPaySavingsAccount,
      addPayoutBankAccount,
      confirmPayoutBankAccount,
      selectBusinessLocation,
      useCredentials,
    };
  }

  /**
   * GopayCustomer returns GoPay Customer Web wallet, transfer, and identity
   * operations. Signed-in calls use client.tokens.gopayCustomer.accessToken.
   * Identity linking also requires the GoPay Merchant App access token in its
   * request.
   */
  public GopayCustomer(): GopayCustomerService {
    const refreshWalletSession = async (
      request: GopayCustomerRefreshTokenRequest,
    ): Promise<GopayCustomerRefreshTokenResponse> => {
      const url = new URL(
        "/goto-auth/token",
        this.customerRefreshTokenBaseUrl + "/",
      );
      const body = JSON.stringify(request);
      const headers = this.authHeaders("POST", url, body, "1.2.0", {
        "X-ClientID": request.client_id,
        "X-ClientSecret": request.client_secret,
      });
      const httpResponse = await fetch(url, {
        method: "POST",
        headers,
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });

      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        throw this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "customer-auth",
        );
      }

      const response =
        (await httpResponse.json()) as GopayCustomerRefreshTokenResponse;
      if (!response.data?.access_token || !response.data?.refresh_token)
        throw new Error("GoPay Customer Web token response omitted access_token or refresh_token");
      const previousAccessToken = this.tokens.gopayCustomer.accessToken;
      const previousRefreshToken = this.tokens.gopayCustomer.refreshToken;
      this.tokens.gopayCustomer.accessToken = response.data.access_token;
      this.tokens.gopayCustomer.refreshToken = response.data.refresh_token;
      if (response.data.device_token) {
        this.device.deviceToken = response.data.device_token;
        this.device.webDeviceToken = response.data.device_token;
      }
      if (previousAccessToken !== this.tokens.gopayCustomer.accessToken) {
        this.ev.emit(
          "gopay_customer:access_token:update",
          this.tokens.gopayCustomer.accessToken,
        );
      }
      if (previousRefreshToken !== this.tokens.gopayCustomer.refreshToken) {
        this.ev.emit(
          "gopay_customer:refresh_token:update",
          this.tokens.gopayCustomer.refreshToken,
        );
      }
      if (
        previousAccessToken !== this.tokens.gopayCustomer.accessToken ||
        previousRefreshToken !== this.tokens.gopayCustomer.refreshToken
      ) {
        this.ev.emit(
          "gopay_customer:token:update",
          this.tokens.gopayCustomer.accessToken,
          this.tokens.gopayCustomer.refreshToken,
          this.tokens.gopayCustomer.identityToken,
        );
        this.ev.emit("client:token:update", "gopay_customer", {
          ...this.tokens.gopayCustomer,
        });
      }
      return response;
    };

    // These GoPay Customer Web account, recipient, bank, and transfer calls use
    // the same one-refresh rule; identity linking instead renews the explicit
    // GoPay Merchant App access value in request.metadata.token.
    const connectWalletIdentity = async (
      options: ConnectWalletIdentityOptions,
    ): Promise<GopayCustomerIdentityTokenResponse> => {
      const request = options.request;
      const url = new URL(
        "/v2/identity/token",
        this.customerIdentityBaseUrl + "/",
      );
      const body = JSON.stringify(request);
      let httpResponse = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          Authorization: "Bearer " + request.metadata.token,
          "Client-ID": options.clientId || this.customerIdentityClientId,
        },
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gma",
          request.metadata.token,
        )
      ) {
        // Keep the replay body and bearer header on the renewed token supplied to identity linking.
        const retryRequest: GopayCustomerIdentityTokenRequest = {
          ...request,
          metadata: {
            ...request.metadata,
            token: this.tokens.gma.accessToken,
          },
        };
        const retryBody = JSON.stringify(retryRequest);
        httpResponse = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            Authorization: "Bearer " + retryRequest.metadata.token,
            "Client-ID": options.clientId || this.customerIdentityClientId,
          },
          body: retryBody,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }

      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        throw this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "customer-identity",
        );
      }

      const endpointResponse: GopayCustomerIdentityTokenResponse =
        (await httpResponse.json()) as GopayCustomerIdentityTokenResponse;
      const identityToken = endpointResponse.data?.action?.value?.headers_data?.["x-identity-token"];
      if (!identityToken)
        throw new Error("GoPay Customer Web identity response omitted x-identity-token");
      const previousIdentityToken = this.tokens.gopayCustomer.identityToken;
      this.tokens.gopayCustomer.identityToken = identityToken;
      if (previousIdentityToken !== this.tokens.gopayCustomer.identityToken) {
        this.ev.emit(
          "gopay_customer:identity_token:update",
          this.tokens.gopayCustomer.identityToken,
        );
        this.ev.emit(
          "gopay_customer:token:update",
          this.tokens.gopayCustomer.accessToken,
          this.tokens.gopayCustomer.refreshToken,
          this.tokens.gopayCustomer.identityToken,
        );
        this.ev.emit("client:token:update", "gopay_customer", {
          ...this.tokens.gopayCustomer,
        });
      }
      return endpointResponse;
    };

    const listSavedRecipients = async (
      options: TransferBeneficiaryListOptions = {},
    ): Promise<CustomerResponse<TransferBeneficiary[]>> => {
      const query: TransferBeneficiaryQuery = {
        page: options.page && options.page > 0 ? options.page : 1,
        page_size:
          options.pageSize && options.pageSize > 0 ? options.pageSize : 10,
        hide_self_beneficiary: options.hideSelfBeneficiary,
        account_type: options.accountType,
        company_code: options.companyCode,
      };
      const url = new URL(
        "/v1/transfers/beneficiaries",
        this.customerWebBaseUrl + "/",
      );
      for (const [key, value] of Object.entries(query))
        if (value !== undefined) url.searchParams.set(key, String(value));
      const requestAccessToken = this.tokens.gopayCustomer.accessToken;
      let httpResponse = await fetch(url, {
        method: "GET",
        headers: this.customerWebHeaders("GET", url, "", false),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gopay_customer",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "GET",
          headers: this.customerWebHeaders("GET", url, "", false),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "GET",
          url,
          "customer-web",
        );
        throw apiError;
      }
      const endpointResponse: CustomerResponse<TransferBeneficiary[]> =
        (await httpResponse.json()) as CustomerResponse<TransferBeneficiary[]>;
      return endpointResponse;
    };

    const listRecentRecipients = async (
      options: TransferBeneficiaryListOptions = {},
    ): Promise<CustomerResponse<TransferBeneficiary[]>> => {
      const query: TransferBeneficiaryQuery = {
        page: options.page && options.page > 0 ? options.page : 1,
        page_size:
          options.pageSize && options.pageSize > 0 ? options.pageSize : 10,
        hide_self_beneficiary: options.hideSelfBeneficiary,
        account_type: options.accountType,
        company_code: options.companyCode,
      };
      const url = new URL(
        "/v1/transfers/beneficiary-history",
        this.customerWebBaseUrl + "/",
      );
      for (const [key, value] of Object.entries(query))
        if (value !== undefined) url.searchParams.set(key, String(value));
      const requestAccessToken = this.tokens.gopayCustomer.accessToken;
      let httpResponse = await fetch(url, {
        method: "GET",
        headers: this.customerWebHeaders("GET", url, "", false),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gopay_customer",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "GET",
          headers: this.customerWebHeaders("GET", url, "", false),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "GET",
          url,
          "customer-web",
        );
        throw apiError;
      }
      const endpointResponse: CustomerResponse<TransferBeneficiary[]> =
        (await httpResponse.json()) as CustomerResponse<TransferBeneficiary[]>;
      return endpointResponse;
    };

    const listEWalletProviders = async (): Promise<
      CustomerResponse<TransferReceivingMethodsData>
    > => {
      const url = new URL(
        "/v1/transfers/receiving-methods",
        this.customerWebBaseUrl + "/",
      );
      const requestAccessToken = this.tokens.gopayCustomer.accessToken;
      let httpResponse = await fetch(url, {
        method: "GET",
        headers: this.customerWebHeaders("GET", url, "", false),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gopay_customer",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "GET",
          headers: this.customerWebHeaders("GET", url, "", false),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "GET",
          url,
          "customer-web",
        );
        throw apiError;
      }
      const endpointResponse: CustomerResponse<TransferReceivingMethodsData> =
        (await httpResponse.json()) as CustomerResponse<
          TransferReceivingMethodsData
        >;
      return endpointResponse;
    };

    const getBusinessEarnings = async (
      options: { startTime?: string; endTime?: string } = {},
    ): Promise<CustomerResponse<GoPayEarningData>> => {
      const url = new URL(
        "/api/v1/finance/earning/home",
        this.customerWebBaseUrl + "/",
      );
      if (options.startTime)
        url.searchParams.set("start_time", options.startTime);
      if (options.endTime) url.searchParams.set("end_time", options.endTime);
      const requestAccessToken = this.tokens.gopayCustomer.accessToken;
      let httpResponse = await fetch(url, {
        method: "GET",
        headers: this.customerWebHeaders("GET", url, "", true),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gopay_customer",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "GET",
          headers: this.customerWebHeaders("GET", url, "", true),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "GET",
          url,
          "customer-web",
        );
        throw apiError;
      }
      const endpointResponse: CustomerResponse<GoPayEarningData> =
        (await httpResponse.json()) as CustomerResponse<GoPayEarningData>;
      return endpointResponse;
    };

    const getWalletBalance = async (): Promise<CustomerRawResponse> => {
      const url = new URL(
        "/api/v2/finance/balance/home",
        this.customerWebBaseUrl + "/",
      );
      const requestAccessToken = this.tokens.gopayCustomer.accessToken;
      let httpResponse = await fetch(url, {
        method: "GET",
        headers: this.customerWebHeaders("GET", url, "", false),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gopay_customer",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "GET",
          headers: this.customerWebHeaders("GET", url, "", false),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "GET",
          url,
          "customer-web",
        );
        throw apiError;
      }
      const endpointResponse: CustomerRawResponse =
        (await httpResponse.json()) as CustomerRawResponse;
      return endpointResponse;
    };

    const findTransferRecipient = async (
      options: TransferRecipientLookupOptions,
    ): Promise<CustomerResponse<TransferBeneficiaryProfileData>> => {
      if (!options.beneficiaryIdentifier.trim())
        throw new TypeError("beneficiaryIdentifier is required");
      const query: TransferBeneficiaryProfileQuery = {
        beneficiary_identifier: options.beneficiaryIdentifier,
        beneficiary_type: options.beneficiaryType || "BENEFICIARY_ID",
        selected_account_id: options.selectedAccountId,
        beneficiary_name: options.beneficiaryName,
      };
      const url = new URL(
        "/v1/transfers/beneficiary-profile",
        this.customerWebBaseUrl + "/",
      );
      for (const [key, value] of Object.entries(query))
        if (value !== undefined) url.searchParams.set(key, String(value));
      const requestAccessToken = this.tokens.gopayCustomer.accessToken;
      let httpResponse = await fetch(url, {
        method: "GET",
        headers: this.customerWebHeaders("GET", url, "", false),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gopay_customer",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "GET",
          headers: this.customerWebHeaders("GET", url, "", false),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "GET",
          url,
          "customer-web",
        );
        throw apiError;
      }
      const endpointResponse: CustomerResponse<TransferBeneficiaryProfileData> =
        (await httpResponse.json()) as CustomerResponse<TransferBeneficiaryProfileData>;
      return endpointResponse;
    };

    const getTransferOptions = async (
      options: TransferSettingsOptions,
    ): Promise<CustomerResponse<TransferSettingsData>> => {
      if (!Number.isSafeInteger(options.amount) || options.amount <= 0)
        throw new TypeError("amount must be a positive safe integer");

      const directDestination =
        options.flow === "direct_transfer" ||
        options.destinationType === "DESTINATION_ACCOUNT_ID";
      const destinationId = directDestination
        ? options.destinationAccountId || options.destinationId || ""
        : options.destinationId || "";
      const destinationType = directDestination
        ? options.destinationCompanyCode || options.destinationType || ""
        : options.destinationType || "RECEIVING_METHOD_ID";

      if (!destinationId.trim())
        throw new TypeError("destinationId is required");
      if (!destinationType.trim())
        throw new TypeError("destinationType is required");
      if (!directDestination && !options.beneficiaryId?.trim())
        throw new TypeError("beneficiaryId is required");

      const query: TransferSettingsQuery = {
        flow: options.flow || (directDestination ? "direct_transfer" : "UMT"),
        dest_id: destinationId,
        dest_type: destinationType,
        amount: options.amount,
        currency: options.currency || "IDR",
        disable_gift_banner: options.disableGiftBanner || false,
      };
      if (options.beneficiaryId) {
        query.beneficiary_id = options.beneficiaryId;
        query.beneficiary_id_type =
          options.beneficiaryIdType || "BENEFICIARY_ID";
      }
      const url = new URL(
        "/v1/transfers/settings",
        this.customerWebBaseUrl + "/",
      );
      for (const [key, value] of Object.entries(query))
        url.searchParams.set(key, String(value));
      const requestAccessToken = this.tokens.gopayCustomer.accessToken;
      let httpResponse = await fetch(url, {
        method: "GET",
        headers: this.customerWebHeaders("GET", url, "", false),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gopay_customer",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "GET",
          headers: this.customerWebHeaders("GET", url, "", false),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "GET",
          url,
          "customer-web",
        );
        throw apiError;
      }
      const endpointResponse: CustomerResponse<TransferSettingsData> =
        (await httpResponse.json()) as CustomerResponse<TransferSettingsData>;
      return endpointResponse;
    };

    const listTransferFundingSources = async (
      options: TransferSourceAccountsOptions,
    ): Promise<CustomerResponse<TransferAccountsData>> => {
      if (!Number.isSafeInteger(options.amount) || options.amount <= 0)
        throw new TypeError("amount must be a positive safe integer");

      const directDestination =
        options.destinationType === "DESTINATION_ACCOUNT_ID";
      const query: TransferSourceAccountsQuery = {
        intent: options.intent || "BANK_TRANSFER",
        type: options.type || "source",
        amount: options.amount,
        currency: options.currency || "IDR",
      };
      if (options.beneficiaryIdentifier) {
        query.beneficiary_identifier = options.beneficiaryIdentifier;
        query.beneficiary_type =
          options.beneficiaryType || "BENEFICIARY_ID";
      }
      if (directDestination) {
        if (!options.accountId?.trim())
          throw new TypeError("accountId is required");
        if (!options.companyCode?.trim())
          throw new TypeError("companyCode is required");
        query.account_id = options.accountId;
        query.company_code = options.companyCode;
      } else {
        if (!options.beneficiaryIdentifier?.trim())
          throw new TypeError("beneficiaryIdentifier is required");
        if (!options.receivingMethodId?.trim())
          throw new TypeError("receivingMethodId is required");
        query.receiving_method_id = options.receivingMethodId;
      }
      const url = new URL(
        "/v1/transfers/accounts",
        this.customerWebBaseUrl + "/",
      );
      for (const [key, value] of Object.entries(query))
        url.searchParams.set(key, String(value));
      const requestAccessToken = this.tokens.gopayCustomer.accessToken;
      let httpResponse = await fetch(url, {
        method: "GET",
        headers: this.customerWebHeaders("GET", url, "", false),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gopay_customer",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "GET",
          headers: this.customerWebHeaders("GET", url, "", false),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "GET",
          url,
          "customer-web",
        );
        throw apiError;
      }
      const endpointResponse: CustomerResponse<TransferAccountsData> =
        (await httpResponse.json()) as CustomerResponse<TransferAccountsData>;
      return endpointResponse;
    };

    const calculateTransferFee = async (
      options: TransferFeeOptions,
    ): Promise<CustomerResponse<TransferFeeData>> => {
      if (!options.paymentOptionToken.trim())
        throw new TypeError("paymentOptionToken is required");
      if (!options.destinationId.trim())
        throw new TypeError("destinationId is required");
      if (!options.accountId.trim())
        throw new TypeError("accountId is required");
      if (!Number.isSafeInteger(options.amount) || options.amount <= 0)
        throw new TypeError("amount must be a positive safe integer");
      const query: TransferFeeQuery = {
        source_method: options.sourceMethod || "GOPAY_WALLET",
        payment_option_token: options.paymentOptionToken,
        amount: options.amount,
        currency: options.currency || "IDR",
        destination_id: options.destinationId,
        destination_id_type: options.destinationIdType || "RECEIVING_METHOD_ID",
        account_id: options.accountId,
        company_code: options.companyCode || "gopay",
      };
      const url = new URL("/v1/transfers/fee", this.customerWebBaseUrl + "/");
      for (const [key, value] of Object.entries(query))
        url.searchParams.set(key, String(value));
      const requestAccessToken = this.tokens.gopayCustomer.accessToken;
      let httpResponse = await fetch(url, {
        method: "GET",
        headers: this.customerWebHeaders("GET", url, "", false),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gopay_customer",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "GET",
          headers: this.customerWebHeaders("GET", url, "", false),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "GET",
          url,
          "customer-web",
        );
        throw apiError;
      }
      const endpointResponse: CustomerResponse<TransferFeeData> =
        (await httpResponse.json()) as CustomerResponse<TransferFeeData>;
      return endpointResponse;
    };

    const sendTransfer = async (
      request: CustomerTransferRequest,
    ): Promise<CustomerResponse<CustomerTransferResponseData>> => {
      if (!request.source.payment_method.trim())
        throw new TypeError("source.payment_method is required");
      if (!request.source.payment_option_token.trim())
        throw new TypeError("source.payment_option_token is required");
      if (
        !Number.isSafeInteger(request.amount.value) ||
        request.amount.value <= 0
      )
        throw new TypeError("amount.value must be a positive safe integer");
      const body: CustomerTransferRequest = {
        ...request,
        source: {
          ...request.source,
          payment_method: request.source.payment_method || "GOPAY_WALLET",
        },
        amount: {
          ...request.amount,
          currency: request.amount.currency || "IDR",
        },
        metadata: request.metadata || {},
        additional_details: request.additional_details || {},
        description: request.description || "",
      };
      const url = new URL("/v1/transfers", this.customerWebBaseUrl + "/");
      const bodyText = JSON.stringify(body);
      const requestAccessToken = this.tokens.gopayCustomer.accessToken;
      let httpResponse = await fetch(url, {
        method: "POST",
        headers: this.customerWebHeaders("POST", url, bodyText, false),
        body: bodyText,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gopay_customer",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "POST",
          headers: this.customerWebHeaders("POST", url, bodyText, false),
          body: bodyText,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "customer-web",
        );
        throw apiError;
      }
      const endpointResponse: CustomerResponse<CustomerTransferResponseData> =
        (await httpResponse.json()) as CustomerResponse<CustomerTransferResponseData>;
      return endpointResponse;
    };

    const verifyTransferPIN = async (
      request: CustomerPinTokenRequest,
    ): Promise<CustomerResponse<PinTokenData>> => {
      if (!request.challenge_id.trim())
        throw new TypeError("challenge_id is required");
      if (!request.client_id.trim())
        throw new TypeError("client_id is required");
      if (!request.pin.trim()) throw new TypeError("pin is required");
      const url = new URL(
        "/api/v1/users/pin/tokens",
        this.customerWebBaseUrl + "/",
      );
      const body = JSON.stringify(request);
      const requestAccessToken = this.tokens.gopayCustomer.accessToken;
      let httpResponse = await fetch(url, {
        method: "POST",
        headers: this.customerWebHeaders("POST", url, body, false),
        body: body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gopay_customer",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "POST",
          headers: this.customerWebHeaders("POST", url, body, false),
          body: body,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "customer-web",
        );
        throw apiError;
      }
      const endpointResponse: CustomerResponse<PinTokenData> =
        (await httpResponse.json()) as CustomerResponse<PinTokenData>;
      return endpointResponse;
    };

    const listTransferBanks = async (
      options: BeneficiaryBanksOptions = {},
    ): Promise<CustomerResponse<BeneficiaryBanksData>> => {
      const url = new URL("/v1/banks", this.customerWebBaseUrl + "/");
      url.searchParams.set("type", options.type || "transfer");
      url.searchParams.set(
        "show_withdrawal_block_status",
        String(options.showWithdrawalBlockStatus ?? true),
      );
      const requestAccessToken = this.tokens.gopayCustomer.accessToken;
      let httpResponse = await fetch(url, {
        method: "GET",
        headers: this.customerWebHeaders("GET", url, "", false),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gopay_customer",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "GET",
          headers: this.customerWebHeaders("GET", url, "", false),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "GET",
          url,
          "customer-web",
        );
        throw apiError;
      }
      const endpointResponse: CustomerResponse<BeneficiaryBanksData> =
        (await httpResponse.json()) as CustomerResponse<BeneficiaryBanksData>;
      return endpointResponse;
    };

    const verifyBankRecipient = async (
      request: ValidateBankAccountRequest,
    ): Promise<ValidateBankAccountResponse> => {
      if (!request.bankCode.trim()) throw new TypeError("bankCode is required");
      if (!request.accountNumber.trim())
        throw new TypeError("accountNumber is required");
      const url = new URL(
        "/v1/bank-accounts/validate",
        this.customerWebBaseUrl + "/",
      );
      url.searchParams.set("bank_code", request.bankCode);
      url.searchParams.set("account_number", request.accountNumber);
      if (request.verificationToken)
        url.searchParams.set("verification_token", request.verificationToken);
      if (request.ownerName)
        url.searchParams.set("owner_name", request.ownerName);
      const requestAccessToken = this.tokens.gopayCustomer.accessToken;
      let httpResponse = await fetch(url, {
        method: "GET",
        headers: this.customerWebHeaders("GET", url, "", false),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gopay_customer",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "GET",
          headers: this.customerWebHeaders("GET", url, "", false),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "GET",
          url,
          "customer-web",
        );
        throw apiError;
      }
      const endpointResponse: ValidateBankAccountResponse =
        (await httpResponse.json()) as ValidateBankAccountResponse;
      return endpointResponse;
    };

    const findGoPayRecipient = async (
      request: ValidateGoPayAccountRequest,
    ): Promise<ValidateGoPayAccountResponse> => {
      if (!request.phoneNumber.trim())
        throw new TypeError("phoneNumber is required");
      const url = new URL(
        "/v1/users/p2p-profile",
        this.customerWebBaseUrl + "/",
      );
      // Convert formatted phone input to the query's +62 form, then validate
      // its 8–15 digits after removing punctuation.
      const digits = request.phoneNumber.replace(/\D/g, "");
      if (!/^\d{8,15}$/.test(digits))
        throw new TypeError("accountNo must be an Indonesian mobile number");
      const phoneNumber = digits.startsWith("62")
        ? "+" + digits
        : digits.startsWith("0")
          ? "+62" + digits.slice(1)
          : "+62" + digits;
      url.searchParams.set("phone_number", phoneNumber);
      const requestAccessToken = this.tokens.gopayCustomer.accessToken;
      let httpResponse = await fetch(url, {
        method: "GET",
        headers: this.customerWebHeaders("GET", url, "", false),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gopay_customer",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "GET",
          headers: this.customerWebHeaders("GET", url, "", false),
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "GET",
          url,
          "customer-web",
        );
        throw apiError;
      }
      const endpointResponse: ValidateGoPayAccountResponse =
        (await httpResponse.json()) as ValidateGoPayAccountResponse;
      return endpointResponse;
    };

    const requireTopupRecord = (
      value: unknown,
      field: string,
    ): Record<string, unknown> => {
      if (typeof value !== "object" || value === null || Array.isArray(value))
        throw new TypeError(`${field} must be an object`);
      return value as Record<string, unknown>;
    };
    const requireTopupString = (value: unknown, field: string): string => {
      if (typeof value !== "string")
        throw new TypeError(`${field} must be a string`);
      return value;
    };

    const requestTopup = async (
      method: "GET" | "POST",
      url: URL,
      body = "",
      idempotencyKey = "",
    ): Promise<CustomerRawResponse> => {
      const identityParts = this.tokens.gopayCustomer.identityToken.split(".");
      if (this.tokens.gopayCustomer.accessToken && identityParts.length === 3) {
        let expiresAt: unknown;
        try {
          const claims = JSON.parse(Buffer.from(identityParts[1], "base64url").toString("utf8"));
          expiresAt = claims?.exp;
        } catch {
          // Opaque identity tokens have no locally readable expiry.
        }
        if (typeof expiresAt === "number" && expiresAt !== 0 && Date.now() >= expiresAt * 1000) {
          if (!this.tokens.gma.accessToken)
            throw new Error("GoPay Merchant access token is required to renew the expired GoPay Customer Web identity");
          await connectWalletIdentity({
            request: { metadata: { token: this.tokens.gma.accessToken }, additionalData: null },
          });
        }
      }
      const requestAccessToken = this.tokens.gopayCustomer.accessToken;
      const makeHeaders = (): Record<string, string> => {
        const headers = this.customerWebHeaders(method, url, body, false);
        if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
        return headers;
      };
      const makeRequest = (): RequestInit => ({
        method,
        headers: makeHeaders(),
        ...(body ? { body } : {}),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      let httpResponse = await fetch(url, makeRequest());
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gopay_customer",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, makeRequest());
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        throw this.createResponseError(
          httpResponse,
          errorBody,
          method,
          url,
          "customer-web",
        );
      }
      return (await httpResponse.json()) as CustomerRawResponse;
    };

    const listTopupChannels = async (): Promise<CustomerRawResponse> => {
      const url = new URL("/v1/customer/payment-options/va-providers", this.customerWebBaseUrl + "/");
      try {
        return await requestTopup("GET", url);
      } catch (error) {
        const failure = error as Partial<GMAAPIError> | null;
        if (failure?.service !== "customer-web" || failure.url !== url.toString() ||
            !(failure.status === 500 && failure.code === "GoPay-900" || [502, 503, 504].includes(failure.status ?? 0))) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
        return requestTopup("GET", url);
      }
    };

    const findTopupRecipient = async (
      phoneNumber: string,
    ): Promise<CustomerRawResponse> => {
      if (!phoneNumber.trim()) throw new TypeError("phoneNumber is required");
      const digits = phoneNumber.replace(/\D/g, "");
      if (!/^\d{8,15}$/.test(digits))
        throw new TypeError("phoneNumber must be an Indonesian mobile number");
      const normalizedPhone = digits.startsWith("62")
        ? "+" + digits
        : digits.startsWith("0")
          ? "+62" + digits.slice(1)
          : "+62" + digits;
      const url = new URL(
        "/v1/users/p2p-profile",
        this.customerWebBaseUrl + "/",
      );
      url.searchParams.set("phone_number", normalizedPhone);
      return requestTopup("GET", url);
    };

    const findTopupDestination = async (phoneNumber: string) => {
      const digits = phoneNumber.replace(/\D/g, "");
      if (!/^\d{8,15}$/.test(digits))
        throw new TypeError("phoneNumber must be an Indonesian mobile number");
      const profile = await findTransferRecipient({
        beneficiaryIdentifier: "0" + digits.replace(/^62/, "").replace(/^0/, ""),
        beneficiaryType: "BENEFICIARY_PHONE_NO",
        beneficiaryName: "gopay",
      });
      if (!profile.success)
        throw new Error("top-up beneficiary profile was not successful");
      const destination = profile.data?.preferred_destination;
      if (destination?.intent !== "CUSTOMER_TOPUP" || !destination.id ||
          !destination.id_type || !destination.account_id || !destination.company_code)
        throw new Error("beneficiary profile did not provide a GoPay top-up destination");
      return {
        id: destination.id,
        id_type: destination.id_type,
        account_id: destination.account_id,
        company_code: destination.company_code,
        intent: destination.intent,
      };
    };

    const listTopupFundingSources = async (phoneNumber: string, amount: number): Promise<CustomerResponse<TransferAccountsData>> => {
      if (!Number.isSafeInteger(amount) || amount <= 0)
        throw new TypeError("amount must be a positive whole IDR value");
      const destination = await findTopupDestination(phoneNumber);
      return listTransferFundingSources({
        intent: destination.intent,
        amount,
        destinationType: "DESTINATION_ACCOUNT_ID",
        accountId: destination.account_id,
        companyCode: destination.company_code,
      });
    };

    const getTopupSettings = async (
      options: TopupSettingsOptions,
    ): Promise<CustomerRawResponse> => {
      if (!options.destinationId.trim())
        throw new TypeError("destinationId is required");
      if (!options.destinationType.trim())
        throw new TypeError("destinationType is required");
      if (!options.bankCode.trim())
        throw new TypeError("bankCode is required");
      if (!options.phoneNumber.trim())
        throw new TypeError("phoneNumber is required");
      const url = new URL(
        "/v1/transfers/settings",
        this.customerWebBaseUrl + "/",
      );
      const query: Array<[string, string]> = [
        ["flow", "UMT"],
        ["dest_id", options.destinationId],
        ["dest_type", options.destinationType],
        ["src_method", "VIRTUAL_ACCOUNT"],
        ["src_token", normalizeTopupBankCode(options.bankCode)],
        ["beneficiary_id", options.phoneNumber],
        ["beneficiary_id_type", "PHONE_NUMBER"],
        ["disable_gift_banner", "false"],
      ];
      for (const [key, value] of query) url.searchParams.set(key, value);
      return requestTopup("GET", url);
    };

    const getTopupFee = async (
      options: TopupFeeOptions,
    ): Promise<CustomerRawResponse> => {
      if (!options.destinationId.trim())
        throw new TypeError("destinationId is required");
      if (!options.destinationType.trim())
        throw new TypeError("destinationType is required");
      if (!options.bankCode.trim())
        throw new TypeError("bankCode is required");
      if (!options.companyCode.trim())
        throw new TypeError("companyCode is required");
      if (!Number.isSafeInteger(options.amount) || options.amount <= 0)
        throw new TypeError("amount must be a positive safe integer");
      const url = new URL(
        "/v1/transfers/fee",
        this.customerWebBaseUrl + "/",
      );
      const query: Array<[string, string]> = [
        ["source_method", "VIRTUAL_ACCOUNT"],
        ["payment_option_token", normalizeTopupBankCode(options.bankCode)],
        ["destination_id", options.destinationId],
        ["destination_id_type", options.destinationType],
        ["company_code", options.companyCode],
        ["amount", String(options.amount)],
        ["currency", "IDR"],
      ];
      for (const [key, value] of query) url.searchParams.set(key, value);
      return requestTopup("GET", url);
    };

    const createTopup = async (
      options: TopupOptions,
    ): Promise<CustomerRawResponse> => {
      if (!Number.isSafeInteger(options.amount) || options.amount <= 0)
        throw new TypeError("amount must be a positive whole IDR value");
      const bankCode = normalizeTopupBankCode(options.bankCode);
      if (!bankCode) throw new TypeError("a virtual-account channel is required");

      const recipient = await findTopupRecipient(options.phoneNumber);
      if (!recipient.success)
        throw new Error("top-up recipient lookup was not successful");
      const recipientData = requireTopupRecord(recipient.data, "recipient.data");
      const name = requireTopupString(recipientData.name, "recipient.data.name");
      const kycName = requireTopupString(
        recipientData.kyc_name,
        "recipient.data.kyc_name",
      );
      const recipientName = name.trim() ? name : kycName;
      const beneficiaryId = requireTopupString(
        recipientData.phone_number,
        "recipient.data.phone_number",
      ).replace(/\D/g, "");
      if (!recipientName.trim() || !beneficiaryId)
        throw new Error("top-up recipient response omitted name or phone_number");

      const { id: destinationId, id_type: destinationType, company_code: companyCode } =
        await findTopupDestination(beneficiaryId);

      const settings = await getTopupSettings({
        destinationId,
        destinationType,
        bankCode,
        phoneNumber: beneficiaryId,
      });
      if (!settings.success)
        throw new Error("top-up settings request was not successful");
      const settingsData = requireTopupRecord(settings.data, "settings.data");
      const amountLimit = requireTopupRecord(
        settingsData.amount_limit,
        "settings.data.amount_limit",
      );
      const minimumAmount = requireTopupRecord(
        amountLimit.min_amount,
        "settings.data.amount_limit.min_amount",
      );
      const maximumAmount = requireTopupRecord(
        amountLimit.max_amount,
        "settings.data.amount_limit.max_amount",
      );
      const minimum = minimumAmount.value;
      const maximum = maximumAmount.value;
      if (
        typeof minimum !== "number" ||
        !Number.isFinite(minimum) ||
        typeof maximum !== "number" ||
        !Number.isFinite(maximum)
      )
        throw new TypeError("top-up settings amount limits must be JSON numbers");
      if (!(minimum > 0) || !(maximum > 0))
        throw new Error("top-up settings amount limits must be positive");
      if (options.amount < minimum || options.amount > maximum)
        throw new RangeError(
          `amount must be between IDR ${minimum} and IDR ${maximum}`,
        );

      const fee = await getTopupFee({
        destinationId,
        destinationType,
        companyCode,
        bankCode,
        amount: options.amount,
      });
      if (!fee.success)
        throw new Error("top-up fee request was not successful");
      const body = JSON.stringify({
        source: {
          payment_method: "VIRTUAL_ACCOUNT",
          payment_option_token: bankCode,
        },
        destination: {
          id: destinationId,
          id_type: destinationType,
          receiver_id: beneficiaryId,
          receiver_type: "PHONE_NUMBER",
        },
        amount: { value: options.amount, currency: "IDR" },
        metadata: { receiver_name: recipientName },
        additional_details: {
          device_info: `${this.uniqueId}||${TOPUP_WEBVIEW_AGENT}||`,
        },
      });
      const idempotencyKey = options.idempotencyKey?.trim() || crypto.randomUUID();
      const url = new URL("/v1/transfers", this.customerWebBaseUrl + "/");
      return requestTopup("POST", url, body, idempotencyKey);
    };

    const getTopupOrderStatus = async (
      paymentId: string,
    ): Promise<CustomerRawResponse> => {
      paymentId = paymentId.trim();
      if (!paymentId) throw new TypeError("paymentId is required");
      const url = new URL(
        `/v2/users/order-history/${encodeURIComponent(paymentId)}/details`,
        this.customerWebBaseUrl + "/",
      );
      url.searchParams.set("country_code", "ID");
      return requestTopup("GET", url);
    };

    const waitTopupOrderStatus = async (
      paymentId: string,
    ): Promise<CustomerRawResponse> => {
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          return await getTopupOrderStatus(paymentId);
        } catch (error) {
          const failure = error as Partial<GMAAPIError> | null;
          if (failure?.status !== 404 || failure?.code !== "GoPay-14001" || attempt === 3)
            throw error;
          await new Promise((resolve) => setTimeout(resolve, 3000));
        }
      }
      throw new Error("top-up order details did not become available");
    };

    const useCredentials = (tokens: GopayCustomerTokenUpdate): void => {
      const previousAccessToken = this.tokens.gopayCustomer.accessToken;
      const previousRefreshToken = this.tokens.gopayCustomer.refreshToken;
      const previousIdentityToken = this.tokens.gopayCustomer.identityToken;
      this.tokens.gopayCustomer.accessToken = tokens.accessToken;
      this.tokens.gopayCustomer.refreshToken = tokens.refreshToken;
      this.tokens.gopayCustomer.identityToken =
        tokens.identityToken ?? previousIdentityToken;
      if (previousAccessToken !== this.tokens.gopayCustomer.accessToken) {
        this.ev.emit(
          "gopay_customer:access_token:update",
          this.tokens.gopayCustomer.accessToken,
        );
      }
      if (previousRefreshToken !== this.tokens.gopayCustomer.refreshToken) {
        this.ev.emit(
          "gopay_customer:refresh_token:update",
          this.tokens.gopayCustomer.refreshToken,
        );
      }
      if (previousIdentityToken !== this.tokens.gopayCustomer.identityToken) {
        this.ev.emit(
          "gopay_customer:identity_token:update",
          this.tokens.gopayCustomer.identityToken,
        );
      }
      if (
        previousAccessToken !== this.tokens.gopayCustomer.accessToken ||
        previousRefreshToken !== this.tokens.gopayCustomer.refreshToken ||
        previousIdentityToken !== this.tokens.gopayCustomer.identityToken
      ) {
        this.ev.emit(
          "gopay_customer:token:update",
          this.tokens.gopayCustomer.accessToken,
          this.tokens.gopayCustomer.refreshToken,
          this.tokens.gopayCustomer.identityToken,
        );
        this.ev.emit("client:token:update", "gopay_customer", {
          ...this.tokens.gopayCustomer,
        });
      }
    };
    return {
      refreshWalletSession,
      connectWalletIdentity,
      getBusinessEarnings,
      getWalletBalance,
      listSavedRecipients,
      listRecentRecipients,
      findTransferRecipient,
      listEWalletProviders,
      getTransferOptions,
      listTransferFundingSources,
      calculateTransferFee,
      sendTransfer,
      verifyTransferPIN,
      listTransferBanks,
      verifyBankRecipient,
      findGoPayRecipient,
      listTopupChannels,
      listTopupFundingSources,
      findTopupRecipient,
      getTopupSettings,
      getTopupFee,
      createTopup,
      getTopupOrderStatus,
      waitTopupOrderStatus,
      useCredentials,
    };
  }

  /**
   * GobizWeb returns GoBiz Web sign-in, session refresh, and business
   * activity operations.
   */
  public GobizWeb(): GobizWebService {
    const startSignIn = async (
      options: StartGoBizSignInOptions,
    ): Promise<GoBizLoginResponse> => {
      const email = options.email;
      if (!email.trim()) throw new TypeError("email is required");
      const request: GoBizLoginRequest = {
        email,
        login_type: "password",
        client_id: "go-biz-web-new",
      };
      const url = new URL("/goid/login/request", this.goBizBaseUrl + "/");
      const body = JSON.stringify(request);
      const httpResponse = await fetch(url, {
        method: "POST",
        headers: this.goBizHeaders("login", "", body),
        body: body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "gobiz",
        );
        throw apiError;
      }
      const endpointResponse: GoBizLoginResponse =
        (await httpResponse.json()) as GoBizLoginResponse;
      return endpointResponse;
    };

    const signIn = async (options: GoBizSignInOptions): Promise<TokenResponse> => {
      const { email, password } = options;
      if (!email.trim()) throw new TypeError("email is required");
      if (!password.trim()) throw new TypeError("password is required");
      const request: GoBizPasswordTokenRequest = {
        client_id: "go-biz-web-new",
        grant_type: "password",
        data: { email, password },
      };
      const url = new URL("/goid/token", this.goBizBaseUrl + "/");
      const body = JSON.stringify(request);
      const httpResponse = await fetch(url, {
        method: "POST",
        headers: this.goBizHeaders("token", "", body),
        body: body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "gobiz",
        );
        throw apiError;
      }
      const response: TokenResponse =
        (await httpResponse.json()) as TokenResponse;
      const previousAccessToken = this.tokens.gobizWeb.accessToken;
      const previousRefreshToken = this.tokens.gobizWeb.refreshToken;
      this.tokens.gobizWeb.accessToken = response.access_token;
      this.tokens.gobizWeb.refreshToken = response.refresh_token;
      if (previousAccessToken !== this.tokens.gobizWeb.accessToken) {
        this.ev.emit(
          "gobiz:access_token:update",
          this.tokens.gobizWeb.accessToken,
        );
      }
      if (previousRefreshToken !== this.tokens.gobizWeb.refreshToken) {
        this.ev.emit(
          "gobiz:refresh_token:update",
          this.tokens.gobizWeb.refreshToken,
        );
      }
      if (
        previousAccessToken !== this.tokens.gobizWeb.accessToken ||
        previousRefreshToken !== this.tokens.gobizWeb.refreshToken
      ) {
        this.ev.emit(
          "gobiz:token:update",
          this.tokens.gobizWeb.accessToken,
          this.tokens.gobizWeb.refreshToken,
        );
        this.ev.emit("client:token:update", "gobiz", {
          ...this.tokens.gobizWeb,
        });
      }
      return response;
    };

    const refreshSession = async (): Promise<TokenResponse> => {
      if (!this.tokens.gobizWeb.refreshToken)
        throw new Error("goBizRefreshToken is required");
      const request: GoBizRefreshTokenRequest = {
        client_id: "go-biz-web-new",
        grant_type: "refresh_token",
        data: { refresh_token: this.tokens.gobizWeb.refreshToken },
      };
      const url = new URL("/goid/token", this.goBizBaseUrl + "/");
      const body = JSON.stringify(request);
      const httpResponse = await fetch(url, {
        method: "POST",
        headers: this.goBizHeaders("token", "", body),
        body: body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "gobiz",
        );
        throw apiError;
      }
      const response: TokenResponse =
        (await httpResponse.json()) as TokenResponse;
      const previousAccessToken = this.tokens.gobizWeb.accessToken;
      const previousRefreshToken = this.tokens.gobizWeb.refreshToken;
      this.tokens.gobizWeb.accessToken = response.access_token;
      this.tokens.gobizWeb.refreshToken = response.refresh_token;
      if (previousAccessToken !== this.tokens.gobizWeb.accessToken) {
        this.ev.emit(
          "gobiz:access_token:update",
          this.tokens.gobizWeb.accessToken,
        );
      }
      if (previousRefreshToken !== this.tokens.gobizWeb.refreshToken) {
        this.ev.emit(
          "gobiz:refresh_token:update",
          this.tokens.gobizWeb.refreshToken,
        );
      }
      if (
        previousAccessToken !== this.tokens.gobizWeb.accessToken ||
        previousRefreshToken !== this.tokens.gobizWeb.refreshToken
      ) {
        this.ev.emit(
          "gobiz:token:update",
          this.tokens.gobizWeb.accessToken,
          this.tokens.gobizWeb.refreshToken,
        );
        this.ev.emit("client:token:update", "gobiz", {
          ...this.tokens.gobizWeb,
        });
      }
      return response;
    };

    // Journal searches repeat once with a renewed GoBiz Web access token only
    // when the first response carries the exact expired-token gateway message.
    const searchBusinessActivity = async (
      request: JournalSearchRequest,
    ): Promise<JournalSearchResponse> => {
      const url = new URL("/journals/search", this.goBizBaseUrl + "/");
      const body = JSON.stringify(request);
      const requestAccessToken = this.tokens.gobizWeb.accessToken;
      let httpResponse = await fetch(url, {
        method: "POST",
        headers: this.goBizHeaders(
          "journals",
          this.tokens.gobizWeb.accessToken,
          body,
        ),
        body: body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (
        await this.refreshExpiredSession(
          httpResponse,
          "gobiz",
          requestAccessToken,
        )
      ) {
        httpResponse = await fetch(url, {
          method: "POST",
          headers: this.goBizHeaders(
            "journals",
            this.tokens.gobizWeb.accessToken,
            body,
          ),
          body: body,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      }
      if (!httpResponse.ok) {
        const errorBody = await this.readErrorBody(httpResponse);
        const apiError = this.createResponseError(
          httpResponse,
          errorBody,
          "POST",
          url,
          "gobiz",
        );
        throw apiError;
      }
      const endpointResponse: JournalSearchResponse =
        (await httpResponse.json()) as JournalSearchResponse;
      return endpointResponse;
    };

    const useCredentials = (tokens: GopayTokenPair): void => {
      const previousAccessToken = this.tokens.gobizWeb.accessToken;
      const previousRefreshToken = this.tokens.gobizWeb.refreshToken;
      this.tokens.gobizWeb.accessToken = tokens.accessToken;
      this.tokens.gobizWeb.refreshToken = tokens.refreshToken;
      if (previousAccessToken !== this.tokens.gobizWeb.accessToken) {
        this.ev.emit(
          "gobiz:access_token:update",
          this.tokens.gobizWeb.accessToken,
        );
      }
      if (previousRefreshToken !== this.tokens.gobizWeb.refreshToken) {
        this.ev.emit(
          "gobiz:refresh_token:update",
          this.tokens.gobizWeb.refreshToken,
        );
      }
      if (
        previousAccessToken !== this.tokens.gobizWeb.accessToken ||
        previousRefreshToken !== this.tokens.gobizWeb.refreshToken
      ) {
        this.ev.emit(
          "gobiz:token:update",
          this.tokens.gobizWeb.accessToken,
          this.tokens.gobizWeb.refreshToken,
        );
        this.ev.emit("client:token:update", "gobiz", {
          ...this.tokens.gobizWeb,
        });
      }
    };
    return {
      startSignIn,
      signIn,
      refreshSession,
      searchBusinessActivity,
      useCredentials,
    };
  }

  /**
   * readErrorBody decodes a failed provider response into a typed error body.
   * When JSON decoding fails, it supplies an empty data object so the original
   * status and response metadata remain available to createResponseError.
   */
  private async readErrorBody(response: Response): Promise<APIErrorBody> {
    return (await response.json().catch(() => ({ data: {} }))) as APIErrorBody;
  }

  /**
   * refreshExpiredSession renews a rejected access-token session before its
   * caller repeats the same endpoint once. It accepts only HTTP 401 with the
   * gateway's exact Invalid/Expired token message.
   *
   * Concurrent calls share one refresh per service, so overlapping failures
   * cannot race the same rotating refresh token. A request made with older
   * access credentials reuses values already rotated by another call.
   *
   * GoPay Customer Web uses its stored refresh token. The optional
   * recreateFromMerchant setting allows replacement using a merchant refresh
   * token when Customer Web has no refresh token or the auth service rejects it.
   */
  private async refreshExpiredSession(
    response: Response,
    service: "gma" | "gopay_customer" | "gobiz",
    requestAccessToken: string,
  ): Promise<boolean> {
    if (response.status !== 401) return false;

    const errorBody = await this.readErrorBody(response.clone());
    if (errorBody.message !== "Invalid/Expired token") return false;

    if (service === "gma") {
      if (
        this.tokens.gma.accessToken !== requestAccessToken &&
        this.tokens.gma.accessToken
      ) {
        return true;
      }
      if (!this.tokens.gma.refreshToken) return false;

      let refresh = this.sessionRefreshes.gma;
      if (!refresh) {
        refresh = this.GMA().refreshMerchantSession().then(() => undefined);
        this.sessionRefreshes.gma = refresh;
      }
      try {
        await refresh;
      } finally {
        if (this.sessionRefreshes.gma === refresh) {
          delete this.sessionRefreshes.gma;
        }
      }
      return true;
    }

    if (service === "gopay_customer") {
      if (
        this.tokens.gopayCustomer.accessToken !== requestAccessToken &&
        this.tokens.gopayCustomer.accessToken
      ) {
        return true;
      }
      const customerRefresh = this.gopayCustomerRefresh;
      if (!customerRefresh) return false;
      const merchantToken = customerRefresh.recreateFromMerchant ? this.tokens.gma.refreshToken : "";
      const token = this.tokens.gopayCustomer.refreshToken || merchantToken;
      if (!token) return false;

      let refresh = this.sessionRefreshes.gopayCustomer;
      if (!refresh) {
        const request: GopayCustomerRefreshTokenRequest = {
          client_id: customerRefresh.clientId,
          client_secret: customerRefresh.clientSecret,
          ext_user_token: customerRefresh.externalUserToken,
          grant_type: "refresh_token",
          token,
        };
        const customer = this.GopayCustomer();
        refresh = (async () => {
          try {
            await customer.refreshWalletSession(request);
          } catch (error) {
            const failure = error as Partial<GMAAPIError> | null;
            if (!merchantToken || merchantToken === token ||
                failure?.service !== "customer-auth" || (failure.status !== 400 && failure.status !== 401)) {
              throw error;
            }
            await customer.refreshWalletSession({ ...request, token: merchantToken });
          }
        })();
        this.sessionRefreshes.gopayCustomer = refresh;
      }
      try {
        await refresh;
      } finally {
        if (this.sessionRefreshes.gopayCustomer === refresh) {
          delete this.sessionRefreshes.gopayCustomer;
        }
      }
      return true;
    }

    if (
      this.tokens.gobizWeb.accessToken !== requestAccessToken &&
      this.tokens.gobizWeb.accessToken
    ) {
      return true;
    }
    if (!this.tokens.gobizWeb.refreshToken) return false;

    let refresh = this.sessionRefreshes.gobizWeb;
    if (!refresh) {
      refresh = this.GobizWeb().refreshSession().then(() => undefined);
      this.sessionRefreshes.gobizWeb = refresh;
    }
    try {
      await refresh;
    } finally {
      if (this.sessionRefreshes.gobizWeb === refresh) {
        delete this.sessionRefreshes.gobizWeb;
      }
    }
    return true;
  }

  /**
   * createResponseError turns a failed provider response into a GMAAPIError
   * with its request and service details. It keeps the response body, status,
   * headers, request IDs, and finite rate-limit values so callers can inspect
   * failures without reparsing the response.
   */
  private createResponseError(
    response: Response,
    errorBody: APIErrorBody,
    method: string,
    url: URL,
    service: APIServiceName,
  ): GMAAPIError {
    const responseHeaders: Record<string, string> = Object.fromEntries(
      response.headers.entries(),
    );
    const detail = errorBody.errors?.[0];
    // Prefer the response's top-level message, then its first error, action
    // text, and generic fallback in that order.
    const message =
      errorBody.message ||
      detail?.message ||
      errorBody.action?.value ||
      "request failed";
    // Leave absent or nonnumeric retry and rate-limit values out of optional
    // metadata so callers do not mistake missing limits for zero.
    const retryAfter = Number(responseHeaders["retry-after"]);
    const rateLimitReset = Number(responseHeaders["ratelimit-reset"]);
    const rateLimitLimit = Number(responseHeaders["ratelimit-limit"]);
    const rateLimitRemaining = Number(responseHeaders["ratelimit-remaining"]);
    return Object.assign(
      new Error("HTTP " + response.status + ": " + message),
      {
        name: "GMAAPIError",
        status: response.status,
        // Use the top-level code first, then the first error code or error_code
        // when the response has no top-level code.
        code: errorBody.code || detail?.code || detail?.error_code,
        body: errorBody,
        headers: responseHeaders,
        method,
        url: url.toString(),
        service,
        retryAfter: Number.isFinite(retryAfter) ? retryAfter : undefined,
        rateLimitReset: Number.isFinite(rateLimitReset)
          ? rateLimitReset
          : undefined,
        rateLimitLimit: Number.isFinite(rateLimitLimit)
          ? rateLimitLimit
          : undefined,
        rateLimitRemaining: Number.isFinite(rateLimitRemaining)
          ? rateLimitRemaining
          : undefined,
        // Keep one requestId field available when a provider uses any of the
        // listed header names.
        requestId:
          responseHeaders["request-id"] ||
          responseHeaders["x-request-id"] ||
          responseHeaders["x-correlation-id"] || responseHeaders["debug-id"],
        // Keep one serviceRequestId field for either service-request header
        // spelling so callers can correlate returned errors.
        serviceRequestId:
          responseHeaders["service-request-id"] ||
          responseHeaders["x-service-request-id"],
      },
    );
  }

  /**
   * gmaHeaders builds headers for GoPay Merchant App operations. It adds
   * client.tokens.gma.accessToken only when requested and present. A missing
   * GoPay Merchant App access token is left for the provider to reject.
   */
  private gmaHeaders(
    method: string,
    url: URL,
    body: string,
    outletId: string,
    withAuth: boolean,
  ): Record<string, string> {
    const authorization =
      withAuth && this.tokens.gma.accessToken
        ? "Bearer " + this.tokens.gma.accessToken
        : "";
    const requestUri = url.pathname + url.search;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Request-ID": crypto.randomUUID(),
      "X-Source-App": this.device.sourceApp,
      "X-TimeZone": this.device.timezone,
      "X-PushTokenType": this.device.pushTokenType,
      "Accept-Language": this.device.acceptLanguage,
      "X-Selected-Outlet": outletId || DEFAULT_OUTLET,
      "X-SESSION-ID": this.sessionId,
      "X-THEME": this.device.theme,
      "X-AppId": this.device.appId,
      "X-AppVersion": this.device.appVersion,
      "X-AppType": this.device.appType,
      "X-AuthSDK-Version": this.device.authSDKVersion,
      "X-DeviceOS": this.device.deviceOS,
      "X-PhoneMake": this.device.phoneMake,
      "X-PhoneModel": this.device.phoneModel,
      "X-Platform": this.device.platform,
      "X-UniqueId": this.uniqueId,
      D1: this.device.d1,
      "X-M1": this.device.m1,
      "X-Location": this.device.location,
      "X-User-Type": this.device.userType,
      "X-User-Locale": this.device.userLocale,
      "Gojek-Country-Code": this.device.gojekCountryCode,
      "X-E2": this.device.e2,
      "X-E1": GopayClient.buildXE1(
        this.device,
        this.uniqueId,
        method,
        requestUri,
        body,
        authorization,
      ),
    };
    if (authorization) headers.Authorization = authorization;
    if (this.device.nativeDeviceToken || this.device.deviceToken)
      headers["X-DeviceToken"] =
        this.device.nativeDeviceToken || this.device.deviceToken;
    return headers;
  }

  /**
   * authHeaders builds headers for GoPay sign-in and refresh operations.
   * It provides shared authentication values, while callers add transaction
   * and verification context required by a specific sign-in step.
   */
  private authHeaders(
    method: string,
    url: URL,
    body: string,
    authSDKVersion: string,
    extra: Record<string, string> = {},
  ): Record<string, string> {
    const requestId = crypto.randomUUID();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
      "Accept-Language": "id-ID",
      "Accept-Encoding": "gzip",
      "User-Agent": "Dart/3.7 (dart:io)",
      "Gojek-Country-Code": this.device.gojekCountryCode,
      "Country-Code": "ID",
      "Gojek-Timezone": this.device.gojekTimezone,
      "X-AppType": this.device.appType,
      "X-AppId": this.device.appId,
      "X-AppVersion": this.device.appVersion,
      "X-AuthSDK-Version": authSDKVersion,
      "X-CVSDK-Version": this.device.cvSDKVersion,
      "X-User-Type": this.device.userType,
      "X-DeviceOS": this.device.deviceOS,
      "X-PhoneModel": this.device.phoneModel,
      "X-PhoneMake": this.device.phoneMake,
      "X-Platform": this.device.platform,
      "X-UniqueId": this.uniqueId,
      "X-User-Locale": this.device.userLocale,
      "X-M1": this.device.m1,
      "X-Location": this.device.location,
      "X-E2": this.device.e2,
      D1: this.device.d1,
      "X-Selected-Outlet": this.outletId || DEFAULT_OUTLET,
      "X-Source-App": this.device.sourceApp,
      "X-PushTokenType": this.device.pushTokenType,
      "X-THEME": this.device.theme,
      "X-TimeZone": this.device.timezone,
      "X-SESSION-ID": this.sessionId,
      "X-ClientID": AUTH_CLIENT_ID,
      "X-ClientSecret": AUTH_CLIENT_SECRET,
      "X-Request-ID": requestId,
      "Transaction-ID": requestId,
      "request-id": requestId,
      "debug-id": requestId,
      "X-E1": GopayClient.buildXE1(
        this.device,
        this.uniqueId,
        method,
        url.pathname + url.search,
        body,
        "",
        url.host,
      ),
      ...extra,
    };
    if (this.device.nativeDeviceToken || this.device.deviceToken)
      headers["X-DeviceToken"] =
        this.device.nativeDeviceToken || this.device.deviceToken;
    if (this.device.gojekServiceArea)
      headers["Gojek-Service-Area"] = this.device.gojekServiceArea;
    if (this.device.helpVersion)
      headers["X-Help-Version"] = this.device.helpVersion;
    if (this.device.locationAccuracy)
      headers["X-Location-Accuracy"] = this.device.locationAccuracy;
    return headers;
  }

  /**
   * customerWebHeaders builds GoPay Customer Web headers and throws before
   * fetch when client.tokens.gopayCustomer.accessToken is missing. Signed
   * calls add the session profile and include
   * client.tokens.gopayCustomer.identityToken when available.
   */
  private customerWebHeaders(
    method: string,
    url: URL,
    body: string,
    signed: boolean,
  ): Record<string, string> {
    const authorization = this.tokens.gopayCustomer.accessToken
      ? "Bearer " + this.tokens.gopayCustomer.accessToken
      : "";
    if (!authorization)
      throw new Error(
        "GoPay Customer Web accessToken is required for GoPay Customer Web APIs",
      );
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
      "Accept-Language": "id-ID",
      "Gojek-Country-Code": this.device.gojekCountryCode,
      "Gojek-Timezone": "Asia/Jakarta",
      Referer: "https://mweb.gopayapi.com/",
      "User-Agent": CUSTOMER_WEB_USER_AGENT,
      "X-AppId": this.device.appId,
      "X-AppType": this.device.appType,
      "X-AppVersion": this.device.appVersion,
      "X-AuthSDK-Version": this.device.authSDKVersion,
      "X-DeviceOS": this.device.deviceOS,
      "X-PhoneMake": this.device.phoneMake,
      "X-PhoneModel": this.device.phoneModel,
      "X-Platform": this.device.platform,
      "X-Source-App": this.device.sourceApp,
      "X-UniqueId": this.uniqueId,
      "X-User-Locale": this.device.userLocale,
      "X-User-Type": this.device.userType,
      D1: this.device.d1,
      Authorization: authorization,
    };
    if (this.tokens.gopayCustomer.identityToken) {
      headers["X-Identity-Token"] = this.tokens.gopayCustomer.identityToken;
    }
    if (this.device.webDeviceToken || this.device.deviceToken)
      headers["X-DeviceToken"] =
        this.device.webDeviceToken || this.device.deviceToken;
    if (signed) {
      headers["X-Request-ID"] = crypto.randomUUID();
      headers["X-SESSION-ID"] = this.sessionId;
      headers["X-TimeZone"] = this.device.timezone;
      headers["X-PushTokenType"] = this.device.pushTokenType;
      headers["X-Selected-Outlet"] = this.outletId;
      headers["X-THEME"] = this.device.theme;
      headers["X-M1"] = this.device.m1;
      headers["X-Location"] = this.device.location;
      headers["X-E2"] = this.device.e2;
      headers["X-E1"] = GopayClient.buildXE1(
        this.device,
        this.uniqueId,
        method,
        url.pathname + url.search,
        body,
        authorization,
        url.host,
      );
      headers["Accept-Language"] = this.device.acceptLanguage;
      headers["User-Agent"] = "Dart/3.7 (dart:io)";
      delete headers["Gojek-Timezone"];
      delete headers.Referer;
      if (this.device.nativeDeviceToken || this.device.deviceToken)
        headers["X-DeviceToken"] =
          this.device.nativeDeviceToken || this.device.deviceToken;
      else delete headers["X-DeviceToken"];
    }
    return headers;
  }

  /**
   * goBizHeaders selects the GoBiz Web profile for sign-in, refresh, or
   * activity operations.
   * Activity searches use client.tokens.gobizWeb.accessToken for that call.
   * The operation kind selects the service origin and journal response format.
   */
  private goBizHeaders(
    kind: "login" | "token" | "journals",
    bearer: string,
    body: string,
  ): Record<string, string> {
    const origin =
      kind === "token"
        ? "https://app.gobiz.com"
        : "https://portal.gofoodmerchant.co.id";
    return {
      Accept:
        kind === "journals"
          ? "application/json, text/plain, */*, application/vnd.journal.v1+json"
          : "application/json, text/plain, */*",
      "Accept-Language": "id-ID,idq=0.9,en-USq=0.8,enq=0.7",
      "Authentication-Type": "go-id",
      Authorization: bearer ? "Bearer " + bearer : "Bearer",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "Content-Type": "application/json",
      "Content-Length": String(Buffer.byteLength(body)),
      "Gojek-Country-Code": "ID",
      "Gojek-Timezone": "Asia/Makassar",
      Origin: origin,
      Pragma: "no-cache",
      Referer: origin + "/",
      "Sec-Fetch-Dest": "empty",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Site": "cross-site",
      "User-Agent": GOBIZ_WEB_USER_AGENT,
      "X-AppVersion": "platform-v3.82.1",
      "X-PhoneMake": "Apple",
      "X-PhoneModel": "iPhone16,2",
      "X-Platform": "Web",
      "X-User-Locale": "id-ID",
      "X-User-Type": "merchant",
      "x-DeviceOS": "Web",
      "x-appId": "go-biz-web-dashboard",
      "x-uniqueid": this.uniqueId,
      dnt: "1",
      "sec-gpc": "1",
    };
  }

  /**
   * buildXE1 produces the provider signature from authorization, device
   * identity, request body, method, timestamp, and the full host plus path.
   * It strips a Bearer prefix, joins the values in a fixed order, and computes
   * HMAC-SHA256 with device.codecKey. Each result includes a fresh random inner
   * value and timestamp, so callers cannot reuse a signature across requests.
   * Rebuild the signature after any signed input changes.
   */
  private static buildXE1(
    device: DeviceConfig,
    uniqueId: string,
    method: string,
    requestUri: string,
    body: string,
    authorization: string,
    host = "gopaymerchant.midtrans.com",
  ): string {
    const timestamp = String(Date.now());
    const authValue = authorization.replace(/^Bearer\s+/i, "");
    const bodyMD5 = crypto
      .createHash("md5")
      .update(body || "")
      .digest("hex");
    const inner = crypto.randomBytes(80).toString("hex");
    const material = [
      authValue,
      device.phoneModel,
      device.m1,
      device.appVersion,
      bodyMD5,
      uniqueId,
      method.toUpperCase(),
      device.deviceOS,
      timestamp,
      device.d1,
      host + requestUri,
      device.appId,
      inner,
    ].join(":");
    const mac = crypto
      .createHmac("sha256", device.codecKey)
      .update(material)
      .digest("hex");
    return mac + ":" + inner + ":N:" + timestamp;
  }
}

/**
 * GMAService groups GoPay Merchant App sign-in, payment, payout, and location
 * operations. Authenticated calls read client.tokens.gma.accessToken, while
 * completed credential exchanges remain in memory until the caller persists
 * them. Authenticated business calls renew and retry once on the exact
 * expired-token gateway response; sign-in and manual refresh calls do not.
 */
export interface GMAService {
  /**
   * Checks a phone number and returns the provider's eligibility envelope; it
   * does not send a code or create credentials. The response contains
   * success, http_status, and errors, with no data or flow selection.
   */
  checkMerchantLogin(
    request: GMAEligibilityRequest,
  ): Promise<GMAEligibilityResponse>;
  /**
   * getMerchantLoginOptions returns verification choices for this sign-in
   * attempt. Reuse its transactionId in later steps, present only returned
   * choices, and keep the provider's suggested default visible.
   */
  getMerchantLoginOptions(
    options: MerchantLoginMethodsOptions,
  ): Promise<AuthLoginMethodsResponse>;
  /**
   * sendLoginCode starts the selected verification challenge and returns its
   * OTP or challenge data. Use login_1fa for the initial factor and login_2fa
   * only for the server-requested second factor. Use verification_id and
   * is_multiple_method from getMerchantLoginOptions, select a returned method,
   * and reuse transactionId throughout the attempt. Pass the returned
   * otp_token or challenge_id to verifyLoginCode with the entered code.
   */
  sendLoginCode(
    options: MerchantLoginCodeOptions,
  ): Promise<AuthCvsInitiateResponse>;
  /**
   * verifyLoginCode checks the entered code and returns login verification
   * data. Reuse transactionId and the flow, verification_method, and
   * verification_id from the code request. Its response supplies
   * verification_token or 2fa_token for the next applicable sign-in step.
   */
  verifyLoginCode(
    options: VerifyMerchantLoginCodeOptions,
  ): Promise<AuthCvsVerifyResponse>;
  /**
   * listMerchantAccounts lists accounts available to the verified identity.
   * Set verificationToken to the verification_token from verifyLoginCode and
   * reuse transactionId from that sign-in attempt before choosing an account.
   */
  listMerchantAccounts(
    options: MerchantAccountSelectionOptions,
  ): Promise<AuthAccountListResponse>;
  /**
   * completeMerchantSignIn exchanges an account choice or challenge for
   * GoPay Merchant App credentials. Reuse options.options.transactionId and
   * set options.options.verificationToken to the login verification value
   * when required. It stores client.tokens.gma and emits token events when
   * either credential changes. Persist the updated values after success.
   */
  completeMerchantSignIn(
    options: CompleteMerchantSignInOptions,
  ): Promise<AuthTokenExchangeResponse>;
  /**
   * completeOtpLogin finishes GoPay Merchant App OTP sign-in. Supply otp_token
   * and the entered otp for that attempt. This method does not request a code.
   * It stores the GoPay Merchant App access and refresh tokens in
   * client.tokens.gma. Changed values emit GoPay Merchant App token events.
   * Persist both values before the next signed-in operation.
   */
  completeOtpLogin(request: GMAOTPTokenRequest): Promise<GMAOTPTokenResponse>;
  /**
   * refreshMerchantSession reads client.tokens.gma.refreshToken and replaces
   * the GoPay Merchant App access and refresh tokens after success. Changed
   * values emit GoPay Merchant App token events. Restore the refresh token
   * through the constructor or useCredentials after restart, then persist the
   * new values.
   */
  refreshMerchantSession(): Promise<AuthRefreshTokenResponse>;
  /**
   * getBusinessProfile returns details for a business location. Pass outletId
   * to select a location for this call, or omit it to use the current selection
   * and retrieve that location's profile.
   */
  getBusinessProfile(options?: BusinessProfileOptions): Promise<ProfileResponse>;
  /**
   * Lists business locations available to the authenticated merchant account.
   * Select the intended location with selectBusinessLocation before a
   * location-scoped payment or payout. Listing locations does not change the
   * active selection.
   */
  listBusinessLocations(): Promise<OutletsResponse>;
  /**
   * Creates a QRIS charge and returns its QR string, payment link, and payer
   * details. grossAmount must be a positive whole IDR value up to 10,000,000,
   * and label is limited to 40 UTF-16 code units. An omitted label is sent
   * empty. Treat the QR and link as payment credentials, expect the charge to
   * begin pending, and check its status before retrying an unclear result.
   */
  createQRISPayment(options: CreateQRISOptions): Promise<QRISChargeResponse>;
  /**
   * reviewPayout returns the current payout account and amount limits for the
   * selected location. walletType defaults to qris, and this method does not
   * submit a payout. Read it immediately before requestPayout and use its
   * minimum, maximum, editable, and effective-balance values when collecting
   * the amount.
   */
  reviewPayout(
    options?: PayoutConfirmationOptions,
  ): Promise<PayoutConfirmationResponse>;
  /**
   * requestPayout submits a QRIS payout for a positive safe-integer IDR amount.
   * Supply outletId or select one concrete business location first, then stay
   * within the latest reviewPayout limits. This request has no idempotency key.
   * Reconcile an unclear result with getPayoutDetails before retrying.
   */
  requestPayout(options: SubmitPayoutOptions): Promise<PayoutSubmissionResponse>;
  /**
   * getPayoutDetails retrieves the presentation details for payoutId. Use the
   * ID returned by requestPayout to inspect an accepted payout. Labels and
   * formatted rows may change, so treat this response as presentation data.
   */
  getPayoutDetails(
    options: PayoutDetailsOptions,
  ): Promise<PayoutDetailResponse>;
  /**
   * checkPaymentStatus returns the current status for transactionId. Supply a
   * nonempty transactionId and optionally outletId. When the payment result is
   * unclear, inspect this status before asking the user to repeat the payment.
   */
  checkPaymentStatus(
    options: PaymentLookupOptions,
  ): Promise<TransactionStatusResponse>;
  /**
   * getPaymentDetails returns the fuller transaction record for transactionId.
   * Supply a nonempty transactionId and optionally outletId to select a
   * business location. Use this when the compact payment status lacks details
   * needed to reconcile the transaction.
   */
  getPaymentDetails(
    options: PaymentLookupOptions,
  ): Promise<UnifiedTransactionResponse>;
  /**
   * refundPayment submits a positive safe-integer IDR amount with refundId and
   * transactionId. Provide one concrete merchantId or outletId. Keep refundId
   * for reconciliation, keep reason within 240 UTF-16 code units, and do not
   * retry an unclear result automatically.
   */
  refundPayment(options: RefundPaymentOptions): Promise<RefundTransactionResponse>;
  /**
   * Requests cancellation for a transaction using its nonempty transactionId
   * and optional outletId. If the result is unclear, checkPaymentStatus can
   * reconcile the transaction before another cancellation is submitted.
   */
  cancelPayment(options: PaymentLookupOptions): Promise<CancelTransactionResponse>;
  /**
   * Checks a GoPay Savings account number with the signed-in GoPay Merchant
   * App account. Supply the number as accountNo. The response reports the
   * provider's validation result without registering a payout destination.
   */
  validateGoPaySavingsAccount(
    request: ValidateGPTUAccountRequest,
  ): Promise<GMARawResponse>;
  /**
   * Starts payout bank registration for the signed-in GoPay Merchant App
   * account. Supply bankCode, accountNo, and accountName. Keep the provider's
   * returned verification_token for confirmPayoutBankAccount.
   */
  addPayoutBankAccount(
    request: RegisterBankAccountRequest,
  ): Promise<GMARawResponse>;
  /**
   * Confirms a payout bank account after registration. Pass the
   * verificationToken returned by addPayoutBankAccount to complete setup.
   * This uses the current GoPay Merchant App credentials and does not register
   * another account.
   */
  confirmPayoutBankAccount(
    request: VerifyBankAccountRequest,
  ): Promise<GMARawResponse>;
  /**
   * selectBusinessLocation changes the location used by later merchant
   * operations and keeps that selection in memory. Pass an outletId to select
   * it. Empty or whitespace-only text and the strings "null" or "undefined"
   * reset the shared outlet selection.
   */
  selectBusinessLocation(options: BusinessLocationOptions): void;
  /**
   * useCredentials replaces client.tokens.gma.accessToken and refreshToken in
   * memory. Changed values emit GoPay Merchant App token events. This method
   * does not persist them. Save both values after this call when they must
   * survive a restart.
   */
  useCredentials(tokens: GopayTokenPair): void;
}

/**
 * GopayCustomerService groups GoPay Customer Web identity, wallet, recipient,
 * and transfer operations. Authenticated calls use
 * client.tokens.gopayCustomer.accessToken, while identity linking also
 * requires the GoPay Merchant App access token in its request. Account and
 * transfer calls renew once when gopayCustomerRefresh is configured; identity
 * linking renews the GoPay Merchant App session instead.
 */
export interface GopayCustomerService {
  /**
   * refreshWalletSession stores the returned GoPay Customer Web access and
   * refresh tokens while preserving its current identity token. Put the GoPay
   * Merchant App refresh token in request.token on the first call, then use
   * the newest response.data.refresh_token on later calls. Supply client_id,
   * client_secret, and ext_user_token each time. Changed values emit GoPay
   * Customer Web token events. Persist the updated values after success.
   */
  refreshWalletSession(
    request: GopayCustomerRefreshTokenRequest,
  ): Promise<GopayCustomerRefreshTokenResponse>;
  /**
   * connectWalletIdentity links the GoPay Customer Web identity and stores the
   * returned identity credential in
   * client.tokens.gopayCustomer.identityToken.
   * Set request.metadata.token to the GoPay Merchant App access token. A
   * changed identity value emits GoPay Customer Web token events. Persist the
   * changed credential state. The response contains a REDIRECT_WEBVIEW action
   * for the caller to handle.
   */
  connectWalletIdentity(
    options: ConnectWalletIdentityOptions,
  ): Promise<GopayCustomerIdentityTokenResponse>;
  /**
   * getBusinessEarnings returns GoPay Customer Web earnings for optional time
   * bounds. Each bound may be omitted and is applied independently. startTime
   * and endTime are inclusive timestamp strings.
   */
  getBusinessEarnings(options?: {
    startTime?: string;
    endTime?: string;
  }): Promise<CustomerResponse<GoPayEarningData>>;
  /**
   * Returns the wallet balance view exposed to the current GoPay Customer Web
   * session. The response keeps the provider's fields intact for the caller to
   * decide which balance information belongs in its interface.
   */
  getWalletBalance(): Promise<CustomerRawResponse>;
  /**
   * listSavedRecipients returns saved recipients without selecting one for a
   * transfer. Page defaults to 1 and pageSize to 10 when omitted or
   * nonpositive.
   * hideSelfBeneficiary, accountType, and companyCode are passed through when
   * supplied.
   */
  listSavedRecipients(
    options?: TransferBeneficiaryListOptions,
  ): Promise<CustomerResponse<TransferBeneficiary[]>>;
  /**
   * listRecentRecipients returns recipients from transfer history without
   * selecting one for a new transfer. Page defaults to 1 and pageSize to 10
   * when omitted or nonpositive. Optional hideSelfBeneficiary, accountType,
   * and companyCode filters are passed through.
   */
  listRecentRecipients(
    options?: TransferBeneficiaryListOptions,
  ): Promise<CustomerResponse<TransferBeneficiary[]>>;
  /**
   * findTransferRecipient resolves a saved recipient or a newly entered
   * destination. Saved recipients default to BENEFICIARY_ID and use their
   * returned id. For a new e-wallet recipient, pass the selected provider's
   * company code as beneficiaryName, set beneficiaryType to
   * BENEFICIARY_PHONE_NO, and normalize the number to local 08… form. Use the
   * returned destination fields unchanged for the next transfer step.
   */
  findTransferRecipient(
    options: TransferRecipientLookupOptions,
  ): Promise<CustomerResponse<TransferBeneficiaryProfileData>>;
  /**
   * listEWalletProviders returns provider choices for a new-number transfer.
   * Display company_name and company_code, grouping duplicate entries by
   * company_code. After provider selection, collect a new recipient number
   * separately and never use a returned account_id as that number.
   */
  listEWalletProviders(): Promise<
    CustomerResponse<TransferReceivingMethodsData>
  >;
  /**
   * getTransferOptions returns routes, limits, and timing for the chosen
   * transfer. Pass a positive safe-integer amount. Saved-recipient calls need
   * destinationId from the selected receiving method and beneficiaryId, then
   * default to UMT and RECEIVING_METHOD_ID. Direct calls need
   * destinationAccountId, destinationCompanyCode, and
   * destinationType DESTINATION_ACCOUNT_ID. Their flow defaults to
   * direct_transfer. Currency defaults to IDR in both forms.
   */
  getTransferOptions(
    options: TransferSettingsOptions,
  ): Promise<CustomerResponse<TransferSettingsData>>;
  /**
   * listTransferFundingSources returns funding sources for a selected
   * destination. Pass a positive safe-integer amount. Currency defaults to
   * IDR, intent to BANK_TRANSFER, and type to source. Saved-recipient calls
   * require beneficiaryIdentifier and receivingMethodId. Direct calls require
   * accountId and companyCode. The provider picker does not supply intent, so
   * this method does not infer an e-wallet intent.
   */
  listTransferFundingSources(
    options: TransferSourceAccountsOptions,
  ): Promise<CustomerResponse<TransferAccountsData>>;
  /**
   * calculateTransferFee returns the fee and total for the chosen funding
   * source and destination. Before confirmation, supply paymentOptionToken,
   * accountId, destinationId, and a positive safe-integer amount.
   * Defaults are GOPAY_WALLET, IDR, RECEIVING_METHOD_ID, and companyCode
   * gopay. For a direct destination, set destinationIdType to
   * DESTINATION_ACCOUNT_ID.
   */
  calculateTransferFee(
    options: TransferFeeOptions,
  ): Promise<CustomerResponse<TransferFeeData>>;
  /**
   * sendTransfer submits one destination and funding option approved by the
   * user. Supply payment_method, payment_option_token, and a positive
   * safe-integer amount. Omitted currency becomes IDR, metadata and
   * additional_details become empty objects, and description becomes empty.
   * If the provider returns a PIN challenge in the error body, verify it and
   * resubmit the original transfer with challenge only after confirmation.
   */
  sendTransfer(
    request: CustomerTransferRequest,
  ): Promise<CustomerResponse<CustomerTransferResponseData>>;
  /**
   * verifyTransferPIN checks a PIN for a transfer challenge and returns its
   * token in data.token. Provide challenge_id and client_id from the challenge
   * plus the user's pin. Retain the original challenge metadata and put the
   * returned token in challenge.value.pin_token when resubmitting the transfer.
   */
  verifyTransferPIN(
    request: CustomerPinTokenRequest,
  ): Promise<CustomerResponse<PinTokenData>>;
  /**
   * listTransferBanks returns grouped banks for transfer selection. The type
   * defaults to transfer and showWithdrawalBlockStatus to true. A bank can
   * appear in multiple groups, so use bank_code as its identity when building
   * one picker. Do not deduplicate by display name.
   */
  listTransferBanks(
    options?: BeneficiaryBanksOptions,
  ): Promise<CustomerResponse<BeneficiaryBanksData>>;
  /**
   * verifyBankRecipient checks a bank account and returns its account name for
   * confirmation. bankCode and accountNumber are required. verificationToken
   * and ownerName are passed through when supplied. Show the returned name for
   * confirmation instead of asking the user to enter it.
   */
  verifyBankRecipient(
    request: ValidateBankAccountRequest,
  ): Promise<ValidateBankAccountResponse>;
  /**
   * findGoPayRecipient looks up a GoPay profile using an 8–15 digit phone
   * number. It removes punctuation, replaces a leading 0 with +62, and adds +62
   * to unprefixed digits. Existing 62 prefixes are retained. This GoPay lookup
   * does not select a provider for general e-wallet transfers.
   */
  findGoPayRecipient(
    request: ValidateGoPayAccountRequest,
  ): Promise<ValidateGoPayAccountResponse>;
  /**
   * Lists the VA provider catalogue. The complete response is returned as CustomerRawResponse so
   * callers keep all provider fields.
   */
  listTopupChannels(): Promise<CustomerRawResponse>;
  /** Reads the funding methods for this top-up recipient and amount. */
  listTopupFundingSources(phoneNumber: string, amount: number): Promise<CustomerResponse<TransferAccountsData>>;
  /**
   * Resolves a phone number for a top-up and returns the complete provider
   * response. Formatted Indonesian phone numbers are normalized to +62 form.
   */
  findTopupRecipient(phoneNumber: string): Promise<CustomerRawResponse>;
  /**
   * Reads provider-defined limits for the selected top-up channel and
   * recipient. phoneNumber is digits only; bankCode accepts a bank code or
   * the original, case-sensitive catalogue token.
   */
  getTopupSettings(
    options: TopupSettingsOptions,
  ): Promise<CustomerRawResponse>;
  /**
   * Reads the complete provider fee response for the selected top-up.
   */
  getTopupFee(options: TopupFeeOptions): Promise<CustomerRawResponse>;
  /**
   * Runs recipient and destination lookup, settings, fee, and transfer creation for
   * one VA top-up. amount is a positive whole-IDR safe integer; bankCode is
   * a bank code or the original catalogue token. The complete provider response is
   * returned without filtering fields.
   */
  createTopup(options: TopupOptions): Promise<CustomerRawResponse>;
  /**
   * Reads the complete order details and payment instructions for paymentId.
   */
  getTopupOrderStatus(paymentId: string): Promise<CustomerRawResponse>;
  /**
   * Retries a transient 404 GoPay-14001 response up to three times, three
   * seconds apart, for orders whose details are briefly delayed after create.
   */
  waitTopupOrderStatus(paymentId: string): Promise<CustomerRawResponse>;
  /**
   * Replaces the in-memory GoPay Customer Web access and refresh tokens after
   * loading a saved session. Omit identityToken to preserve its current value.
   * Changed values emit GoPay Customer Web token events, but the application
   * must save them to keep the session usable after a restart.
   */
  useCredentials(tokens: GopayCustomerTokenUpdate): void;
}

/**
 * GobizWebService groups GoBiz Web sign-in, refresh, and activity operations.
 * Activity searches use client.tokens.gobizWeb.accessToken. Credential updates
 * remain in memory until the application persists them. An expired access
 * response renews the GoBiz Web session and retries the search once.
 */
export interface GobizWebService {
  /**
   * signIn authenticates GoBiz Web with an email address and password. It
   * stores the returned access and refresh tokens in client.tokens.gobizWeb.
   * Changed values emit GoBiz Web token events. Persist both values before
   * restarting or sharing the application session.
   */
  signIn(options: GoBizSignInOptions): Promise<TokenResponse>;
  /**
   * startSignIn starts GoBiz Web password sign-in using an email address. It
   * returns the provider's response without creating or storing GoBiz Web
   * credentials. A successful response only advances the sign-in flow.
   */
  startSignIn(options: StartGoBizSignInOptions): Promise<GoBizLoginResponse>;
  /**
   * refreshSession reads client.tokens.gobizWeb.refreshToken and replaces the
   * GoBiz Web access and refresh tokens. It throws when the refresh token is
   * missing and emits GoBiz Web token events for changed values. Restore the
   * refresh token after restart and persist the updated values.
   */
  refreshSession(): Promise<TokenResponse>;
  /**
   * searchBusinessActivity returns matching GoBiz Web activity for the supplied
   * filters and paging. Journal amount values are hundredths of an IDR, so
   * divide them by 100 for rupiah display.
   */
  searchBusinessActivity(
    request: JournalSearchRequest,
  ): Promise<JournalSearchResponse>;
  /**
   * useCredentials replaces the in-memory GoBiz Web access and refresh tokens.
   * Changed values emit GoBiz Web token events. The application owns durable
   * storage, so save both values after restoring them to preserve the session
   * after restart.
   */
  useCredentials(tokens: GopayTokenPair): void;
}
