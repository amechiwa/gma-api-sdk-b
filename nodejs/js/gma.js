"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.GopayClient = exports.DEFAULT_OUTLET = exports.CUSTOMER_IDENTITY_CLIENT_ID = exports.CUSTOMER_IDENTITY_BASE_URL = exports.CUSTOMER_WEB_BASE_URL = exports.GOBIZ_BASE_URL = exports.AUTH_BASE_URL = exports.GMA_BASE_URL = void 0;
/* Copyright (c) 2023 Chiwa Workspace. See LICENSE for terms. */
/* All rights reserved. Retain this notice and LICENSE in all copies. */
const crypto = __importStar(require("node:crypto"));
const node_events_1 = require("node:events");
// gma.ts exposes GoPay Merchant App, GoPay Customer Web, and GoBiz Web through
// one client while keeping their credentials and device identity separate.
// Authenticated operations renew an expired session once and replay the same
// endpoint request; callers remain responsible for persisting rotated values.
// These base URLs identify separate products and allow per-client overrides
// when creating a client.
exports.GMA_BASE_URL = "https://gopaymerchant.midtrans.com";
exports.AUTH_BASE_URL = "https://accounts.goto-products.com";
// These paths are shared by the related GoPay Merchant App sign-in steps.
const AUTH_LOGIN_METHODS_PATH = "/goto-auth/login/methods";
const AUTH_CVS_INITIATE_PATH = "/cvs/v1/initiate";
const AUTH_CVS_VERIFY_PATH = "/cvs/v1/verify";
const AUTH_ACCOUNT_LIST_PATH = "/goto-auth/accountlist";
// These bases and identifiers belong only to the named products' service
// operations.
exports.GOBIZ_BASE_URL = "https://api.gobiz.co.id";
exports.CUSTOMER_WEB_BASE_URL = "https://customer-web.gopayapi.com";
exports.CUSTOMER_IDENTITY_BASE_URL = "https://customer.gopayapi.com";
const AUTH_CLIENT_ID = "gopay:gopay-merchant:mobile";
const AUTH_CLIENT_SECRET = "BnJ7nRdpAQsnfRU0PzlyXpGWKvpK16";
exports.CUSTOMER_IDENTITY_CLIENT_ID = "8dde2d46c4f488c4995ead9acb01812b75b86a3bfc9108e340a7471c578fd557";
// These defaults select the shared outlet, request timeout, and accepted QRIS
// amount limit.
exports.DEFAULT_OUTLET = "*";
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_QRIS_AMOUNT = 10_000_000;
// These user-agent values identify the GoPay Customer Web and GoBiz Web
// clients.
const CUSTOMER_WEB_USER_AGENT = "Mozilla/5.0 (Linux; Android 13; 2201117TY Build/TKQ1.221114.001; wv) " +
    "AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 " +
    "Chrome/155.0.8059.43 Mobile Safari/537.36 GoPayWebkit/0.6.0";
const GOBIZ_WEB_USER_AGENT = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5_1 like Mac OS X) " +
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 " +
    "Mobile/15E148 Safari/604.1";
function normalizeTopupBankCode(value) {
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
exports.normalizeTopupBankCode = normalizeTopupBankCode;

const TOPUP_WEBVIEW_AGENT = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) " +
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 " +
    "Mobile/15E148 Safari/604.1";
/**
 * GopayClient owns separate in-memory credentials and service state for three
 * product service groups.
 */
class GopayClient {
    // Default device values supply the client profile when callers omit
    // overrides for each service call.
    static DEFAULT_DEVICE = Object.freeze({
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
        m1: "2:UNKNOWN,3:1789378164492-4936610938138106332," +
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
        codecKey: ".eUeTu(T7w-Ax17&1cj#K|_-}8B[2/E+y~ls'k%z+Z?(r!Bz@^l+h.S6&$?ryGQ",
        userType: "merchant",
        userLocale: "id_ID",
        gojekCountryCode: "ID",
        deviceToken: "",
        nativeDeviceToken: "",
        webDeviceToken: "",
    });
    // The emitter reports access, refresh, and identity-token changes after
    // their values are stored.
    ev = new node_events_1.EventEmitter();
    gmaBaseUrl; // GoPay Merchant App service base
    authBaseUrl; // GoPay Merchant App sign-in base
    goBizBaseUrl; // GoBiz Web service base
    // customerWebBaseUrl, customerRefreshTokenBaseUrl, and
    // customerIdentityBaseUrl route GoPay Customer Web APIs, renewal, and
    // identity linking separately. Overrides must preserve each operation's
    // service.
    customerWebBaseUrl; // GoPay Customer Web API base
    // GoPay Customer Web refresh service base.
    customerRefreshTokenBaseUrl;
    // GoPay Customer Web identity service base.
    customerIdentityBaseUrl;
    // Client ID used for GoPay Customer Web identity linking.
    customerIdentityClientId;
    // Caller-supplied renewal credentials stay separate from session tokens and
    // remain in memory for this client.
    gopayCustomerRefresh;
    // These promises coalesce overlapping refreshes so concurrent calls do not
    // rotate one service's refresh token more than once.
    sessionRefreshes = {};
    timeoutMs; // Maximum wait for each HTTP attempt
    device; // Request device profile
    sessionId; // Reused session identifier
    uniqueId; // Reused device identifier for this client
    // Each product's credential set stays separate and is available for
    // caller-managed persistence.
    tokens;
    outletId; // Default business location for merchant operations
    /**
     * GopayClient stores supplied credential sets and applies device, location,
     * timeout defaults, and optional GoPay Customer Web renewal credentials.
     * Restore saved sessions, device tokens, and identifiers after a restart;
     * supply gopayCustomerRefresh to enable automatic GoPay Customer Web renewal.
     * Missing session identifiers are generated, and an invalid or absent
     * timeout selects 30,000 milliseconds.
     */
    constructor(options = {}) {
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
            (options.outletId || exports.DEFAULT_OUTLET).trim() || exports.DEFAULT_OUTLET;
        this.sessionId = (options.sessionId || crypto.randomUUID()).trim();
        this.uniqueId = (options.uniqueId || crypto.randomBytes(8).toString("hex")).trim();
        this.gmaBaseUrl = (options.gmaBaseUrl || exports.GMA_BASE_URL).replace(/\/+$/, "");
        this.authBaseUrl = (options.authBaseUrl || exports.AUTH_BASE_URL).replace(/\/+$/, "");
        this.goBizBaseUrl = (options.goBizBaseUrl || exports.GOBIZ_BASE_URL).replace(/\/+$/, "");
        this.customerWebBaseUrl = (options.customerWebBaseUrl || exports.CUSTOMER_WEB_BASE_URL).replace(/\/+$/, "");
        this.customerRefreshTokenBaseUrl = (options.customerRefreshTokenBaseUrl || this.authBaseUrl).replace(/\/+$/, "");
        this.customerIdentityBaseUrl = (options.customerIdentityBaseUrl || exports.CUSTOMER_IDENTITY_BASE_URL).replace(/\/+$/, "");
        this.customerIdentityClientId =
            options.customerIdentityClientId || exports.CUSTOMER_IDENTITY_CLIENT_ID;
        this.gopayCustomerRefresh = options.gopayCustomerRefresh;
        const configuredTimeout = options.timeoutMs || 0;
        this.timeoutMs =
            Number.isSafeInteger(configuredTimeout) && configuredTimeout > 0
                ? configuredTimeout
                : DEFAULT_TIMEOUT_MS;
        this.device = {
            ...GopayClient.DEFAULT_DEVICE,
            deviceToken: options.deviceToken || GopayClient.DEFAULT_DEVICE.deviceToken,
            nativeDeviceToken: options.nativeDeviceToken ||
                GopayClient.DEFAULT_DEVICE.nativeDeviceToken,
            webDeviceToken: options.webDeviceToken || GopayClient.DEFAULT_DEVICE.webDeviceToken,
            ...(options.device || {}),
        };
    }
    /**
     * GMA returns GoPay Merchant App sign-in, payment, payout, and business
     * location operations, including payout bank setup and GoPay Savings checks.
     */
    GMA() {
        const checkMerchantLogin = async (request) => {
            const url = new URL("/api/v2/login/eligibility", this.gmaBaseUrl + "/");
            const body = JSON.stringify(request);
            const httpResponse = await fetch(url, {
                method: "POST",
                headers: this.gmaHeaders("POST", url, body, exports.DEFAULT_OUTLET, false),
                body,
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                throw this.createResponseError(httpResponse, errorBody, "POST", url, "gma");
            }
            return (await httpResponse.json());
        };
        const getMerchantLoginOptions = async (options) => {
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
                throw this.createResponseError(httpResponse, errorBody, "POST", url, "auth");
            }
            return (await httpResponse.json());
        };
        const sendLoginCode = async (options) => {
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
                throw this.createResponseError(httpResponse, errorBody, "POST", url, "auth");
            }
            return (await httpResponse.json());
        };
        const verifyLoginCode = async (options) => {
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
                throw this.createResponseError(httpResponse, errorBody, "POST", url, "auth");
            }
            return (await httpResponse.json());
        };
        const listMerchantAccounts = async (options) => {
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
                throw this.createResponseError(httpResponse, errorBody, "POST", url, "auth");
            }
            return (await httpResponse.json());
        };
        const completeMerchantSignIn = async (options) => {
            const request = options.request;
            const url = new URL("/goto-auth/token", this.authBaseUrl + "/");
            const body = JSON.stringify(request);
            const headers = {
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
                throw this.createResponseError(httpResponse, errorBody, "POST", url, "auth");
            }
            const tokenResponse = (await httpResponse.json());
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
            if (previousAccessToken !== this.tokens.gma.accessToken ||
                previousRefreshToken !== this.tokens.gma.refreshToken) {
                this.ev.emit("gma:token:update", this.tokens.gma.accessToken, this.tokens.gma.refreshToken);
                this.ev.emit("client:token:update", "gma", { ...this.tokens.gma });
            }
            return tokenResponse;
        };
        const completeOtpLogin = async (request) => {
            const url = new URL("/api/auth/token", this.gmaBaseUrl + "/");
            const body = JSON.stringify(request);
            const httpResponse = await fetch(url, {
                method: "POST",
                headers: this.gmaHeaders("POST", url, body, exports.DEFAULT_OUTLET, false),
                body,
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                throw this.createResponseError(httpResponse, errorBody, "POST", url, "gma");
            }
            const tokenResponse = (await httpResponse.json());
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
            if (previousAccessToken !== this.tokens.gma.accessToken ||
                previousRefreshToken !== this.tokens.gma.refreshToken) {
                this.ev.emit("gma:token:update", this.tokens.gma.accessToken, this.tokens.gma.refreshToken);
                this.ev.emit("client:token:update", "gma", { ...this.tokens.gma });
            }
            return tokenResponse;
        };
        const refreshMerchantSession = async () => {
            if (!this.tokens.gma.refreshToken) {
                throw new Error("refreshToken is required");
            }
            const request = {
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
                throw this.createResponseError(httpResponse, errorBody, "POST", url, "auth");
            }
            const response = (await httpResponse.json());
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
            if (previousAccessToken !== this.tokens.gma.accessToken ||
                previousRefreshToken !== this.tokens.gma.refreshToken) {
                this.ev.emit("gma:token:update", this.tokens.gma.accessToken, this.tokens.gma.refreshToken);
                this.ev.emit("client:token:update", "gma", { ...this.tokens.gma });
            }
            return response;
        };
        // These merchant profile, outlet, payment, payout, refund, cancellation,
        // savings-account, and payout-bank calls renew only an exact expired-token
        // rejection, then replay that same endpoint once with freshly signed headers.
        const getBusinessProfile = async (options = {}) => {
            const url = new URL("/api/profile", this.gmaBaseUrl + "/");
            const requestAccessToken = this.tokens.gma.accessToken;
            let httpResponse = await fetch(url, {
                method: "GET",
                headers: this.gmaHeaders("GET", url, "", options.outletId || this.outletId, true),
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gma", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "GET",
                    headers: this.gmaHeaders("GET", url, "", options.outletId || this.outletId, true),
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "GET", url, "gma");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const listBusinessLocations = async () => {
            const url = new URL("/api/outlets", this.gmaBaseUrl + "/");
            const requestAccessToken = this.tokens.gma.accessToken;
            let httpResponse = await fetch(url, {
                method: "GET",
                headers: this.gmaHeaders("GET", url, "", exports.DEFAULT_OUTLET, true),
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gma", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "GET",
                    headers: this.gmaHeaders("GET", url, "", exports.DEFAULT_OUTLET, true),
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "GET", url, "gma");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const createQRISPayment = async (options) => {
            const label = options.label || "";
            // Enforce the 40 UTF-16 code-unit limit before sending the payment.
            if (label.length > 40)
                throw new TypeError("label must be a string with at most 40 UTF-16 code units");
            // QRISAmount permits numeric strings, so validate their value without
            // changing the caller's representation in the request body.
            const grossAmount = Number(options.grossAmount);
            // Reject out-of-range IDR amounts before sending a charge request.
            if (!Number.isSafeInteger(grossAmount) ||
                grossAmount < 1 ||
                grossAmount > MAX_QRIS_AMOUNT) {
                throw new RangeError("grossAmount must be an integer from 1 through " + MAX_QRIS_AMOUNT);
            }
            const request = {
                transaction_details: { gross_amount: options.grossAmount },
                qris: { dynamic_qris_label: label },
            };
            const url = new URL("/api/transactions/charge/qris-link", this.gmaBaseUrl + "/");
            const body = JSON.stringify(request);
            const requestAccessToken = this.tokens.gma.accessToken;
            let httpResponse = await fetch(url, {
                method: "POST",
                headers: this.gmaHeaders("POST", url, body, options.outletId || this.outletId, true),
                body: body,
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gma", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "POST",
                    headers: this.gmaHeaders("POST", url, body, options.outletId || this.outletId, true),
                    body: body,
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "POST", url, "gma");
                throw apiError;
            }
            const response = (await httpResponse.json());
            return response;
        };
        const reviewPayout = async (options = {}) => {
            const url = new URL("/api/v1/payout-confirm", this.gmaBaseUrl + "/");
            url.searchParams.set("wallet_type", options.walletType || "qris");
            const requestAccessToken = this.tokens.gma.accessToken;
            let httpResponse = await fetch(url, {
                method: "GET",
                headers: this.gmaHeaders("GET", url, "", options.outletId || this.outletId, true),
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gma", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "GET",
                    headers: this.gmaHeaders("GET", url, "", options.outletId || this.outletId, true),
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "GET", url, "gma");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const requestPayout = async (options) => {
            if (!Number.isSafeInteger(options.amount) || options.amount <= 0)
                throw new TypeError("amount must be a positive safe integer");
            const outletId = options.outletId || this.outletId;
            if (!outletId.trim() || outletId === exports.DEFAULT_OUTLET)
                throw new TypeError("outletId must identify one outlet");
            const request = {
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
            if (await this.refreshExpiredSession(httpResponse, "gma", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "POST",
                    headers: this.gmaHeaders("POST", url, body, outletId, true),
                    body: body,
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "POST", url, "gma");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const getPayoutDetails = async (options) => {
            if (!options.payoutId.trim())
                throw new TypeError("payoutId is required");
            const url = new URL("/api/v3/histories/payouts/" + encodeURIComponent(options.payoutId), this.gmaBaseUrl + "/");
            const requestAccessToken = this.tokens.gma.accessToken;
            let httpResponse = await fetch(url, {
                method: "GET",
                headers: this.gmaHeaders("GET", url, "", options.outletId || this.outletId, true),
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gma", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "GET",
                    headers: this.gmaHeaders("GET", url, "", options.outletId || this.outletId, true),
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "GET", url, "gma");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const checkPaymentStatus = async (options) => {
            if (!options.transactionId.trim())
                throw new TypeError("transactionId is required");
            const url = new URL("/api/transactions/" +
                encodeURIComponent(options.transactionId) +
                "/status", this.gmaBaseUrl + "/");
            const requestAccessToken = this.tokens.gma.accessToken;
            let httpResponse = await fetch(url, {
                method: "GET",
                headers: this.gmaHeaders("GET", url, "", options.outletId || this.outletId, true),
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gma", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "GET",
                    headers: this.gmaHeaders("GET", url, "", options.outletId || this.outletId, true),
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "GET", url, "gma");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const getPaymentDetails = async (options) => {
            if (!options.transactionId.trim())
                throw new TypeError("transactionId is required");
            const url = new URL("/api/v1/unified-histories/transactions/" +
                encodeURIComponent(options.transactionId), this.gmaBaseUrl + "/");
            const requestAccessToken = this.tokens.gma.accessToken;
            let httpResponse = await fetch(url, {
                method: "GET",
                headers: this.gmaHeaders("GET", url, "", options.outletId || this.outletId, true),
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gma", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "GET",
                    headers: this.gmaHeaders("GET", url, "", options.outletId || this.outletId, true),
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "GET", url, "gma");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const refundPayment = async (options) => {
            if (!options.transactionId.trim())
                throw new TypeError("transactionId is required");
            if (!options.refundId.trim())
                throw new TypeError("refundId is required");
            if (!Number.isSafeInteger(options.amount) || options.amount <= 0)
                throw new TypeError("amount must be a positive safe integer");
            // Reject reasons above 240 UTF-16 code units before sending the refund.
            if (options.reason && options.reason.length > 240)
                throw new TypeError("reason must not exceed 240 characters");
            const merchantId = options.merchantId || options.outletId || this.outletId;
            if (!merchantId.trim() || merchantId === exports.DEFAULT_OUTLET)
                throw new TypeError("merchantId must identify one outlet");
            const request = {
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
                headers: this.gmaHeaders("POST", url, body, options.outletId || this.outletId, true),
                body: body,
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gma", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "POST",
                    headers: this.gmaHeaders("POST", url, body, options.outletId || this.outletId, true),
                    body: body,
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "POST", url, "gma");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const cancelPayment = async (options) => {
            if (!options.transactionId.trim())
                throw new TypeError("transactionId is required");
            const url = new URL("/api/transactions/" +
                encodeURIComponent(options.transactionId) +
                "/cancel", this.gmaBaseUrl + "/");
            const requestAccessToken = this.tokens.gma.accessToken;
            let httpResponse = await fetch(url, {
                method: "POST",
                headers: this.gmaHeaders("POST", url, "", options.outletId || this.outletId, true),
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gma", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "POST",
                    headers: this.gmaHeaders("POST", url, "", options.outletId || this.outletId, true),
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "POST", url, "gma");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const validateGoPaySavingsAccount = async (request) => {
            if (!request.accountNo.trim())
                throw new TypeError("accountNo is required");
            const url = new URL("/api/bank-accounts/validate-gptu", this.gmaBaseUrl + "/");
            const body = JSON.stringify({ account_no: request.accountNo });
            const requestAccessToken = this.tokens.gma.accessToken;
            let httpResponse = await fetch(url, {
                method: "POST",
                headers: this.gmaHeaders("POST", url, body, this.outletId, true),
                body,
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gma", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "POST",
                    headers: this.gmaHeaders("POST", url, body, this.outletId, true),
                    body,
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "POST", url, "gma");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const addPayoutBankAccount = async (request) => {
            if (!request.bankCode.trim())
                throw new TypeError("bankCode is required");
            if (!request.accountNo.trim())
                throw new TypeError("accountNo is required");
            if (!request.accountName.trim())
                throw new TypeError("accountName is required");
            const body = {
                bank_code: request.bankCode,
                account_no: request.accountNo,
                account_name: request.accountName,
            };
            const url = new URL("/api/v2/bank-accounts/register", this.gmaBaseUrl + "/");
            const bodyText = JSON.stringify(body);
            const requestAccessToken = this.tokens.gma.accessToken;
            let httpResponse = await fetch(url, {
                method: "POST",
                headers: this.gmaHeaders("POST", url, bodyText, this.outletId, true),
                body: bodyText,
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gma", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "POST",
                    headers: this.gmaHeaders("POST", url, bodyText, this.outletId, true),
                    body: bodyText,
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "POST", url, "gma");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const confirmPayoutBankAccount = async (request) => {
            if (!request.verificationToken.trim())
                throw new TypeError("verificationToken is required");
            const body = {
                verification_token: request.verificationToken,
            };
            const url = new URL("/api/v2/bank-accounts/verify", this.gmaBaseUrl + "/");
            const bodyText = JSON.stringify(body);
            const requestAccessToken = this.tokens.gma.accessToken;
            let httpResponse = await fetch(url, {
                method: "POST",
                headers: this.gmaHeaders("POST", url, bodyText, this.outletId, true),
                body: bodyText,
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gma", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "POST",
                    headers: this.gmaHeaders("POST", url, bodyText, this.outletId, true),
                    body: bodyText,
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "POST", url, "gma");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const selectBusinessLocation = (options) => {
            const nextOutletId = options.outletId.trim();
            this.outletId =
                nextOutletId && nextOutletId !== "null" && nextOutletId !== "undefined"
                    ? nextOutletId
                    : exports.DEFAULT_OUTLET;
        };
        const useCredentials = (tokens) => {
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
            if (previousAccessToken !== this.tokens.gma.accessToken ||
                previousRefreshToken !== this.tokens.gma.refreshToken) {
                this.ev.emit("gma:token:update", this.tokens.gma.accessToken, this.tokens.gma.refreshToken);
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
    GopayCustomer() {
        const refreshWalletSession = async (request) => {
            const url = new URL("/goto-auth/token", this.customerRefreshTokenBaseUrl + "/");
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
                throw this.createResponseError(httpResponse, errorBody, "POST", url, "customer-auth");
            }
            const response = (await httpResponse.json());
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
                this.ev.emit("gopay_customer:access_token:update", this.tokens.gopayCustomer.accessToken);
            }
            if (previousRefreshToken !== this.tokens.gopayCustomer.refreshToken) {
                this.ev.emit("gopay_customer:refresh_token:update", this.tokens.gopayCustomer.refreshToken);
            }
            if (previousAccessToken !== this.tokens.gopayCustomer.accessToken ||
                previousRefreshToken !== this.tokens.gopayCustomer.refreshToken) {
                this.ev.emit("gopay_customer:token:update", this.tokens.gopayCustomer.accessToken, this.tokens.gopayCustomer.refreshToken, this.tokens.gopayCustomer.identityToken);
                this.ev.emit("client:token:update", "gopay_customer", {
                    ...this.tokens.gopayCustomer,
                });
            }
            return response;
        };
        // These GoPay Customer Web account, recipient, bank, and transfer calls use
        // the same one-refresh rule; identity linking instead renews the explicit
        // GoPay Merchant App access value in request.metadata.token.
        const connectWalletIdentity = async (options) => {
            const request = options.request;
            const url = new URL("/v2/identity/token", this.customerIdentityBaseUrl + "/");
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
            if (await this.refreshExpiredSession(httpResponse, "gma", request.metadata.token)) {
                // Keep the replay body and bearer header on the renewed token supplied to identity linking.
                const retryRequest = {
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
                throw this.createResponseError(httpResponse, errorBody, "POST", url, "customer-identity");
            }
            const endpointResponse = (await httpResponse.json());
            const identityToken = endpointResponse.data?.action?.value?.headers_data?.["x-identity-token"];
            if (!identityToken)
              throw new Error("GoPay Customer Web identity response omitted x-identity-token");
            const previousIdentityToken = this.tokens.gopayCustomer.identityToken;
            this.tokens.gopayCustomer.identityToken = identityToken;
            if (previousIdentityToken !== this.tokens.gopayCustomer.identityToken) {
                this.ev.emit("gopay_customer:identity_token:update", this.tokens.gopayCustomer.identityToken);
                this.ev.emit("gopay_customer:token:update", this.tokens.gopayCustomer.accessToken, this.tokens.gopayCustomer.refreshToken, this.tokens.gopayCustomer.identityToken);
                this.ev.emit("client:token:update", "gopay_customer", {
                    ...this.tokens.gopayCustomer,
                });
            }
            return endpointResponse;
        };
        const listSavedRecipients = async (options = {}) => {
            const query = {
                page: options.page && options.page > 0 ? options.page : 1,
                page_size: options.pageSize && options.pageSize > 0 ? options.pageSize : 10,
                hide_self_beneficiary: options.hideSelfBeneficiary,
                account_type: options.accountType,
                company_code: options.companyCode,
            };
            const url = new URL("/v1/transfers/beneficiaries", this.customerWebBaseUrl + "/");
            for (const [key, value] of Object.entries(query))
                if (value !== undefined)
                    url.searchParams.set(key, String(value));
            const requestAccessToken = this.tokens.gopayCustomer.accessToken;
            let httpResponse = await fetch(url, {
                method: "GET",
                headers: this.customerWebHeaders("GET", url, "", false),
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gopay_customer", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "GET",
                    headers: this.customerWebHeaders("GET", url, "", false),
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "GET", url, "customer-web");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const listRecentRecipients = async (options = {}) => {
            const query = {
                page: options.page && options.page > 0 ? options.page : 1,
                page_size: options.pageSize && options.pageSize > 0 ? options.pageSize : 10,
                hide_self_beneficiary: options.hideSelfBeneficiary,
                account_type: options.accountType,
                company_code: options.companyCode,
            };
            const url = new URL("/v1/transfers/beneficiary-history", this.customerWebBaseUrl + "/");
            for (const [key, value] of Object.entries(query))
                if (value !== undefined)
                    url.searchParams.set(key, String(value));
            const requestAccessToken = this.tokens.gopayCustomer.accessToken;
            let httpResponse = await fetch(url, {
                method: "GET",
                headers: this.customerWebHeaders("GET", url, "", false),
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gopay_customer", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "GET",
                    headers: this.customerWebHeaders("GET", url, "", false),
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "GET", url, "customer-web");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const listEWalletProviders = async () => {
            const url = new URL("/v1/transfers/receiving-methods", this.customerWebBaseUrl + "/");
            const requestAccessToken = this.tokens.gopayCustomer.accessToken;
            let httpResponse = await fetch(url, {
                method: "GET",
                headers: this.customerWebHeaders("GET", url, "", false),
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gopay_customer", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "GET",
                    headers: this.customerWebHeaders("GET", url, "", false),
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "GET", url, "customer-web");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const getBusinessEarnings = async (options = {}) => {
            const url = new URL("/api/v1/finance/earning/home", this.customerWebBaseUrl + "/");
            if (options.startTime)
                url.searchParams.set("start_time", options.startTime);
            if (options.endTime)
                url.searchParams.set("end_time", options.endTime);
            const requestAccessToken = this.tokens.gopayCustomer.accessToken;
            let httpResponse = await fetch(url, {
                method: "GET",
                headers: this.customerWebHeaders("GET", url, "", true),
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gopay_customer", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "GET",
                    headers: this.customerWebHeaders("GET", url, "", true),
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "GET", url, "customer-web");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const getWalletBalance = async () => {
            const url = new URL("/api/v2/finance/balance/home", this.customerWebBaseUrl + "/");
            const requestAccessToken = this.tokens.gopayCustomer.accessToken;
            let httpResponse = await fetch(url, {
                method: "GET",
                headers: this.customerWebHeaders("GET", url, "", false),
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gopay_customer", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "GET",
                    headers: this.customerWebHeaders("GET", url, "", false),
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "GET", url, "customer-web");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const findTransferRecipient = async (options) => {
            if (!options.beneficiaryIdentifier.trim())
                throw new TypeError("beneficiaryIdentifier is required");
            const query = {
                beneficiary_identifier: options.beneficiaryIdentifier,
                beneficiary_type: options.beneficiaryType || "BENEFICIARY_ID",
                selected_account_id: options.selectedAccountId,
                beneficiary_name: options.beneficiaryName,
            };
            const url = new URL("/v1/transfers/beneficiary-profile", this.customerWebBaseUrl + "/");
            for (const [key, value] of Object.entries(query))
                if (value !== undefined)
                    url.searchParams.set(key, String(value));
            const requestAccessToken = this.tokens.gopayCustomer.accessToken;
            let httpResponse = await fetch(url, {
                method: "GET",
                headers: this.customerWebHeaders("GET", url, "", false),
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gopay_customer", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "GET",
                    headers: this.customerWebHeaders("GET", url, "", false),
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "GET", url, "customer-web");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const getTransferOptions = async (options) => {
            if (!Number.isSafeInteger(options.amount) || options.amount <= 0)
                throw new TypeError("amount must be a positive safe integer");
            const directDestination = options.flow === "direct_transfer" ||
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
            const query = {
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
            const url = new URL("/v1/transfers/settings", this.customerWebBaseUrl + "/");
            for (const [key, value] of Object.entries(query))
                url.searchParams.set(key, String(value));
            const requestAccessToken = this.tokens.gopayCustomer.accessToken;
            let httpResponse = await fetch(url, {
                method: "GET",
                headers: this.customerWebHeaders("GET", url, "", false),
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gopay_customer", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "GET",
                    headers: this.customerWebHeaders("GET", url, "", false),
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "GET", url, "customer-web");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const listTransferFundingSources = async (options) => {
            if (!Number.isSafeInteger(options.amount) || options.amount <= 0)
                throw new TypeError("amount must be a positive safe integer");
            const directDestination = options.destinationType === "DESTINATION_ACCOUNT_ID";
            const query = {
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
            }
            else {
                if (!options.beneficiaryIdentifier?.trim())
                    throw new TypeError("beneficiaryIdentifier is required");
                if (!options.receivingMethodId?.trim())
                    throw new TypeError("receivingMethodId is required");
                query.receiving_method_id = options.receivingMethodId;
            }
            const url = new URL("/v1/transfers/accounts", this.customerWebBaseUrl + "/");
            for (const [key, value] of Object.entries(query))
                url.searchParams.set(key, String(value));
            const requestAccessToken = this.tokens.gopayCustomer.accessToken;
            let httpResponse = await fetch(url, {
                method: "GET",
                headers: this.customerWebHeaders("GET", url, "", false),
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gopay_customer", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "GET",
                    headers: this.customerWebHeaders("GET", url, "", false),
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "GET", url, "customer-web");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const calculateTransferFee = async (options) => {
            if (!options.paymentOptionToken.trim())
                throw new TypeError("paymentOptionToken is required");
            if (!options.destinationId.trim())
                throw new TypeError("destinationId is required");
            if (!options.accountId.trim())
                throw new TypeError("accountId is required");
            if (!Number.isSafeInteger(options.amount) || options.amount <= 0)
                throw new TypeError("amount must be a positive safe integer");
            const query = {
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
            if (await this.refreshExpiredSession(httpResponse, "gopay_customer", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "GET",
                    headers: this.customerWebHeaders("GET", url, "", false),
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "GET", url, "customer-web");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const sendTransfer = async (request) => {
            if (!request.source.payment_method.trim())
                throw new TypeError("source.payment_method is required");
            if (!request.source.payment_option_token.trim())
                throw new TypeError("source.payment_option_token is required");
            if (!Number.isSafeInteger(request.amount.value) ||
                request.amount.value <= 0)
                throw new TypeError("amount.value must be a positive safe integer");
            const body = {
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
            if (await this.refreshExpiredSession(httpResponse, "gopay_customer", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "POST",
                    headers: this.customerWebHeaders("POST", url, bodyText, false),
                    body: bodyText,
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "POST", url, "customer-web");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const verifyTransferPIN = async (request) => {
            if (!request.challenge_id.trim())
                throw new TypeError("challenge_id is required");
            if (!request.client_id.trim())
                throw new TypeError("client_id is required");
            if (!request.pin.trim())
                throw new TypeError("pin is required");
            const url = new URL("/api/v1/users/pin/tokens", this.customerWebBaseUrl + "/");
            const body = JSON.stringify(request);
            const requestAccessToken = this.tokens.gopayCustomer.accessToken;
            let httpResponse = await fetch(url, {
                method: "POST",
                headers: this.customerWebHeaders("POST", url, body, false),
                body: body,
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gopay_customer", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "POST",
                    headers: this.customerWebHeaders("POST", url, body, false),
                    body: body,
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "POST", url, "customer-web");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const listTransferBanks = async (options = {}) => {
            const url = new URL("/v1/banks", this.customerWebBaseUrl + "/");
            url.searchParams.set("type", options.type || "transfer");
            url.searchParams.set("show_withdrawal_block_status", String(options.showWithdrawalBlockStatus ?? true));
            const requestAccessToken = this.tokens.gopayCustomer.accessToken;
            let httpResponse = await fetch(url, {
                method: "GET",
                headers: this.customerWebHeaders("GET", url, "", false),
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gopay_customer", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "GET",
                    headers: this.customerWebHeaders("GET", url, "", false),
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "GET", url, "customer-web");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const verifyBankRecipient = async (request) => {
            if (!request.bankCode.trim())
                throw new TypeError("bankCode is required");
            if (!request.accountNumber.trim())
                throw new TypeError("accountNumber is required");
            const url = new URL("/v1/bank-accounts/validate", this.customerWebBaseUrl + "/");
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
            if (await this.refreshExpiredSession(httpResponse, "gopay_customer", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "GET",
                    headers: this.customerWebHeaders("GET", url, "", false),
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "GET", url, "customer-web");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const findGoPayRecipient = async (request) => {
            if (!request.phoneNumber.trim())
                throw new TypeError("phoneNumber is required");
            const url = new URL("/v1/users/p2p-profile", this.customerWebBaseUrl + "/");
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
            if (await this.refreshExpiredSession(httpResponse, "gopay_customer", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "GET",
                    headers: this.customerWebHeaders("GET", url, "", false),
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "GET", url, "customer-web");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const requireTopupRecord = (value, field) => {
            if (typeof value !== "object" || value === null || Array.isArray(value))
                throw new TypeError(`${field} must be an object`);
            return value;
        };
        const requireTopupString = (value, field) => {
            if (typeof value !== "string")
                throw new TypeError(`${field} must be a string`);
            return value;
        };
        const requestTopup = async (method, url, body = "", idempotencyKey = "") => {
            const identityParts = this.tokens.gopayCustomer.identityToken.split(".");
            if (this.tokens.gopayCustomer.accessToken && identityParts.length === 3) {
                  let expiresAt;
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
            const makeHeaders = () => {
                const headers = this.customerWebHeaders(method, url, body, false);
                if (idempotencyKey)
                    headers["Idempotency-Key"] = idempotencyKey;
                return headers;
            };
            const makeRequest = () => ({
                method,
                headers: makeHeaders(),
                ...(body ? { body } : {}),
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            let httpResponse = await fetch(url, makeRequest());
            if (await this.refreshExpiredSession(httpResponse, "gopay_customer", requestAccessToken)) {
                httpResponse = await fetch(url, makeRequest());
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                throw this.createResponseError(httpResponse, errorBody, method, url, "customer-web");
            }
            return (await httpResponse.json());
        };
        const listTopupChannels = async () => {
              const url = new URL("/v1/customer/payment-options/va-providers", this.customerWebBaseUrl + "/");
              try {
                    return await requestTopup("GET", url);
              } catch (error) {
                    const failure = error;
                    if (failure?.service !== "customer-web" || failure.url !== url.toString() ||
                                !(failure.status === 500 && failure.code === "GoPay-900" || [502, 503, 504].includes(failure.status ?? 0))) {
                          throw error;
                    }
                    await new Promise((resolve) => setTimeout(resolve, 1000));
                    return requestTopup("GET", url);
              }
        };

        const findTopupRecipient = async (phoneNumber) => {
            if (!phoneNumber.trim())
                throw new TypeError("phoneNumber is required");
            const digits = phoneNumber.replace(/\D/g, "");
            if (!/^\d{8,15}$/.test(digits))
                throw new TypeError("phoneNumber must be an Indonesian mobile number");
            const normalizedPhone = digits.startsWith("62")
                ? "+" + digits
                : digits.startsWith("0")
                    ? "+62" + digits.slice(1)
                    : "+62" + digits;
            const url = new URL("/v1/users/p2p-profile", this.customerWebBaseUrl + "/");
            url.searchParams.set("phone_number", normalizedPhone);
            return requestTopup("GET", url);
        };
        const findTopupDestination = async (phoneNumber) => {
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

        const listTopupFundingSources = async (phoneNumber, amount) => {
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

        const getTopupSettings = async (options) => {
            if (!options.destinationId.trim())
                throw new TypeError("destinationId is required");
            if (!options.destinationType.trim())
                throw new TypeError("destinationType is required");
            if (!options.bankCode.trim())
                throw new TypeError("bankCode is required");
            if (!options.phoneNumber.trim())
                throw new TypeError("phoneNumber is required");
            const url = new URL("/v1/transfers/settings", this.customerWebBaseUrl + "/");
            const query = [
                ["flow", "UMT"],
                ["dest_id", options.destinationId],
                ["dest_type", options.destinationType],
                ["src_method", "VIRTUAL_ACCOUNT"],
                ["src_token", normalizeTopupBankCode(options.bankCode)],
                ["beneficiary_id", options.phoneNumber],
                ["beneficiary_id_type", "PHONE_NUMBER"],
                ["disable_gift_banner", "false"],
            ];
            for (const [key, value] of query)
                url.searchParams.set(key, value);
            return requestTopup("GET", url);
        };
        const getTopupFee = async (options) => {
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
            const url = new URL("/v1/transfers/fee", this.customerWebBaseUrl + "/");
            const query = [
                ["source_method", "VIRTUAL_ACCOUNT"],
                ["payment_option_token", normalizeTopupBankCode(options.bankCode)],
                ["destination_id", options.destinationId],
                ["destination_id_type", options.destinationType],
                ["company_code", options.companyCode],
                ["amount", String(options.amount)],
                ["currency", "IDR"],
            ];
            for (const [key, value] of query)
                url.searchParams.set(key, value);
            return requestTopup("GET", url);
        };
        const createTopup = async (options) => {
            if (!Number.isSafeInteger(options.amount) || options.amount <= 0)
                throw new TypeError("amount must be a positive whole IDR value");
            const bankCode = normalizeTopupBankCode(options.bankCode);
            if (!bankCode)
                throw new TypeError("a virtual-account channel is required");
            const recipient = await findTopupRecipient(options.phoneNumber);
            if (!recipient.success)
                throw new Error("top-up recipient lookup was not successful");
            const recipientData = requireTopupRecord(recipient.data, "recipient.data");
            const name = requireTopupString(recipientData.name, "recipient.data.name");
            const kycName = requireTopupString(recipientData.kyc_name, "recipient.data.kyc_name");
            const recipientName = name.trim() ? name : kycName;
            const beneficiaryId = requireTopupString(recipientData.phone_number, "recipient.data.phone_number").replace(/\D/g, "");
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
            const amountLimit = requireTopupRecord(settingsData.amount_limit, "settings.data.amount_limit");
            const minimumAmount = requireTopupRecord(amountLimit.min_amount, "settings.data.amount_limit.min_amount");
            const maximumAmount = requireTopupRecord(amountLimit.max_amount, "settings.data.amount_limit.max_amount");
            const minimum = minimumAmount.value;
            const maximum = maximumAmount.value;
            if (typeof minimum !== "number" || !Number.isFinite(minimum) || typeof maximum !== "number" || !Number.isFinite(maximum))
                throw new TypeError("top-up settings amount limits must be JSON numbers");
            if (!(minimum > 0) || !(maximum > 0))
                throw new Error("top-up settings amount limits must be positive");
            if (options.amount < minimum || options.amount > maximum)
                throw new RangeError(`amount must be between IDR ${minimum} and IDR ${maximum}`);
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
        const getTopupOrderStatus = async (paymentId) => {
            paymentId = paymentId.trim();
          if (!paymentId)
                throw new TypeError("paymentId is required");
            const url = new URL(`/v2/users/order-history/${encodeURIComponent(paymentId)}/details`, this.customerWebBaseUrl + "/");
            url.searchParams.set("country_code", "ID");
            return requestTopup("GET", url);
        };
        const waitTopupOrderStatus = async (paymentId) => {
            for (let attempt = 1; attempt <= 3; attempt++) {
                try {
                    return await getTopupOrderStatus(paymentId);
                } catch (error) {
                    const failure = error;
                    if (failure?.status !== 404 || failure?.code !== "GoPay-14001" || attempt === 3)
                        throw error;
                    await new Promise((resolve) => setTimeout(resolve, 3000));
                }
            }
            throw new Error("top-up order details did not become available");
        };
        const useCredentials = (tokens) => {
            const previousAccessToken = this.tokens.gopayCustomer.accessToken;
            const previousRefreshToken = this.tokens.gopayCustomer.refreshToken;
            const previousIdentityToken = this.tokens.gopayCustomer.identityToken;
            this.tokens.gopayCustomer.accessToken = tokens.accessToken;
            this.tokens.gopayCustomer.refreshToken = tokens.refreshToken;
            this.tokens.gopayCustomer.identityToken =
                tokens.identityToken ?? previousIdentityToken;
            if (previousAccessToken !== this.tokens.gopayCustomer.accessToken) {
                this.ev.emit("gopay_customer:access_token:update", this.tokens.gopayCustomer.accessToken);
            }
            if (previousRefreshToken !== this.tokens.gopayCustomer.refreshToken) {
                this.ev.emit("gopay_customer:refresh_token:update", this.tokens.gopayCustomer.refreshToken);
            }
            if (previousIdentityToken !== this.tokens.gopayCustomer.identityToken) {
                this.ev.emit("gopay_customer:identity_token:update", this.tokens.gopayCustomer.identityToken);
            }
            if (previousAccessToken !== this.tokens.gopayCustomer.accessToken ||
                previousRefreshToken !== this.tokens.gopayCustomer.refreshToken ||
                previousIdentityToken !== this.tokens.gopayCustomer.identityToken) {
                this.ev.emit("gopay_customer:token:update", this.tokens.gopayCustomer.accessToken, this.tokens.gopayCustomer.refreshToken, this.tokens.gopayCustomer.identityToken);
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
    GobizWeb() {
        const startSignIn = async (options) => {
            const email = options.email;
            if (!email.trim())
                throw new TypeError("email is required");
            const request = {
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
                const apiError = this.createResponseError(httpResponse, errorBody, "POST", url, "gobiz");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const signIn = async (options) => {
            const { email, password } = options;
            if (!email.trim())
                throw new TypeError("email is required");
            if (!password.trim())
                throw new TypeError("password is required");
            const request = {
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
                const apiError = this.createResponseError(httpResponse, errorBody, "POST", url, "gobiz");
                throw apiError;
            }
            const response = (await httpResponse.json());
            const previousAccessToken = this.tokens.gobizWeb.accessToken;
            const previousRefreshToken = this.tokens.gobizWeb.refreshToken;
            this.tokens.gobizWeb.accessToken = response.access_token;
            this.tokens.gobizWeb.refreshToken = response.refresh_token;
            if (previousAccessToken !== this.tokens.gobizWeb.accessToken) {
                this.ev.emit("gobiz:access_token:update", this.tokens.gobizWeb.accessToken);
            }
            if (previousRefreshToken !== this.tokens.gobizWeb.refreshToken) {
                this.ev.emit("gobiz:refresh_token:update", this.tokens.gobizWeb.refreshToken);
            }
            if (previousAccessToken !== this.tokens.gobizWeb.accessToken ||
                previousRefreshToken !== this.tokens.gobizWeb.refreshToken) {
                this.ev.emit("gobiz:token:update", this.tokens.gobizWeb.accessToken, this.tokens.gobizWeb.refreshToken);
                this.ev.emit("client:token:update", "gobiz", {
                    ...this.tokens.gobizWeb,
                });
            }
            return response;
        };
        const refreshSession = async () => {
            if (!this.tokens.gobizWeb.refreshToken)
                throw new Error("goBizRefreshToken is required");
            const request = {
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
                const apiError = this.createResponseError(httpResponse, errorBody, "POST", url, "gobiz");
                throw apiError;
            }
            const response = (await httpResponse.json());
            const previousAccessToken = this.tokens.gobizWeb.accessToken;
            const previousRefreshToken = this.tokens.gobizWeb.refreshToken;
            this.tokens.gobizWeb.accessToken = response.access_token;
            this.tokens.gobizWeb.refreshToken = response.refresh_token;
            if (previousAccessToken !== this.tokens.gobizWeb.accessToken) {
                this.ev.emit("gobiz:access_token:update", this.tokens.gobizWeb.accessToken);
            }
            if (previousRefreshToken !== this.tokens.gobizWeb.refreshToken) {
                this.ev.emit("gobiz:refresh_token:update", this.tokens.gobizWeb.refreshToken);
            }
            if (previousAccessToken !== this.tokens.gobizWeb.accessToken ||
                previousRefreshToken !== this.tokens.gobizWeb.refreshToken) {
                this.ev.emit("gobiz:token:update", this.tokens.gobizWeb.accessToken, this.tokens.gobizWeb.refreshToken);
                this.ev.emit("client:token:update", "gobiz", {
                    ...this.tokens.gobizWeb,
                });
            }
            return response;
        };
        // Journal searches repeat once with a renewed GoBiz Web access token only
        // when the first response carries the exact expired-token gateway message.
        const searchBusinessActivity = async (request) => {
            const url = new URL("/journals/search", this.goBizBaseUrl + "/");
            const body = JSON.stringify(request);
            const requestAccessToken = this.tokens.gobizWeb.accessToken;
            let httpResponse = await fetch(url, {
                method: "POST",
                headers: this.goBizHeaders("journals", this.tokens.gobizWeb.accessToken, body),
                body: body,
                signal: AbortSignal.timeout(this.timeoutMs),
            });
            if (await this.refreshExpiredSession(httpResponse, "gobiz", requestAccessToken)) {
                httpResponse = await fetch(url, {
                    method: "POST",
                    headers: this.goBizHeaders("journals", this.tokens.gobizWeb.accessToken, body),
                    body: body,
                    signal: AbortSignal.timeout(this.timeoutMs),
                });
            }
            if (!httpResponse.ok) {
                const errorBody = await this.readErrorBody(httpResponse);
                const apiError = this.createResponseError(httpResponse, errorBody, "POST", url, "gobiz");
                throw apiError;
            }
            const endpointResponse = (await httpResponse.json());
            return endpointResponse;
        };
        const useCredentials = (tokens) => {
            const previousAccessToken = this.tokens.gobizWeb.accessToken;
            const previousRefreshToken = this.tokens.gobizWeb.refreshToken;
            this.tokens.gobizWeb.accessToken = tokens.accessToken;
            this.tokens.gobizWeb.refreshToken = tokens.refreshToken;
            if (previousAccessToken !== this.tokens.gobizWeb.accessToken) {
                this.ev.emit("gobiz:access_token:update", this.tokens.gobizWeb.accessToken);
            }
            if (previousRefreshToken !== this.tokens.gobizWeb.refreshToken) {
                this.ev.emit("gobiz:refresh_token:update", this.tokens.gobizWeb.refreshToken);
            }
            if (previousAccessToken !== this.tokens.gobizWeb.accessToken ||
                previousRefreshToken !== this.tokens.gobizWeb.refreshToken) {
                this.ev.emit("gobiz:token:update", this.tokens.gobizWeb.accessToken, this.tokens.gobizWeb.refreshToken);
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
    async readErrorBody(response) {
        return (await response.json().catch(() => ({ data: {} })));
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
    async refreshExpiredSession(response, service, requestAccessToken) {
        if (response.status !== 401)
            return false;
        const errorBody = await this.readErrorBody(response.clone());
        if (errorBody.message !== "Invalid/Expired token")
            return false;
        if (service === "gma") {
            if (this.tokens.gma.accessToken !== requestAccessToken &&
                this.tokens.gma.accessToken) {
                return true;
            }
            if (!this.tokens.gma.refreshToken)
                return false;
            let refresh = this.sessionRefreshes.gma;
            if (!refresh) {
                refresh = this.GMA().refreshMerchantSession().then(() => undefined);
                this.sessionRefreshes.gma = refresh;
            }
            try {
                await refresh;
            }
            finally {
                if (this.sessionRefreshes.gma === refresh) {
                    delete this.sessionRefreshes.gma;
                }
            }
            return true;
        }
        if (service === "gopay_customer") {
            if (this.tokens.gopayCustomer.accessToken !== requestAccessToken &&
                this.tokens.gopayCustomer.accessToken) {
                return true;
            }
            const customerRefresh = this.gopayCustomerRefresh;
            if (!customerRefresh) return false;
            const merchantToken = customerRefresh.recreateFromMerchant ? this.tokens.gma.refreshToken : "";
            const token = this.tokens.gopayCustomer.refreshToken || merchantToken;
            if (!token) return false;

            let refresh = this.sessionRefreshes.gopayCustomer;
            if (!refresh) {
                  const request = {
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
                              const failure = error;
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
            }
            finally {
                if (this.sessionRefreshes.gopayCustomer === refresh) {
                    delete this.sessionRefreshes.gopayCustomer;
                }
            }
            return true;
        }
        if (this.tokens.gobizWeb.accessToken !== requestAccessToken &&
            this.tokens.gobizWeb.accessToken) {
            return true;
        }
        if (!this.tokens.gobizWeb.refreshToken)
            return false;
        let refresh = this.sessionRefreshes.gobizWeb;
        if (!refresh) {
            refresh = this.GobizWeb().refreshSession().then(() => undefined);
            this.sessionRefreshes.gobizWeb = refresh;
        }
        try {
            await refresh;
        }
        finally {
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
    createResponseError(response, errorBody, method, url, service) {
        const responseHeaders = Object.fromEntries(response.headers.entries());
        const detail = errorBody.errors?.[0];
        // Prefer the response's top-level message, then its first error, action
        // text, and generic fallback in that order.
        const message = errorBody.message ||
            detail?.message ||
            errorBody.action?.value ||
            "request failed";
        // Leave absent or nonnumeric retry and rate-limit values out of optional
        // metadata so callers do not mistake missing limits for zero.
        const retryAfter = Number(responseHeaders["retry-after"]);
        const rateLimitReset = Number(responseHeaders["ratelimit-reset"]);
        const rateLimitLimit = Number(responseHeaders["ratelimit-limit"]);
        const rateLimitRemaining = Number(responseHeaders["ratelimit-remaining"]);
        return Object.assign(new Error("HTTP " + response.status + ": " + message), {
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
            requestId: responseHeaders["request-id"] ||
                responseHeaders["x-request-id"] ||
                responseHeaders["x-correlation-id"] || responseHeaders["debug-id"],
            // Keep one serviceRequestId field for either service-request header
            // spelling so callers can correlate returned errors.
            serviceRequestId: responseHeaders["service-request-id"] ||
                responseHeaders["x-service-request-id"],
        });
    }
    /**
     * gmaHeaders builds headers for GoPay Merchant App operations. It adds
     * client.tokens.gma.accessToken only when requested and present. A missing
     * GoPay Merchant App access token is left for the provider to reject.
     */
    gmaHeaders(method, url, body, outletId, withAuth) {
        const authorization = withAuth && this.tokens.gma.accessToken
            ? "Bearer " + this.tokens.gma.accessToken
            : "";
        const requestUri = url.pathname + url.search;
        const headers = {
            "Content-Type": "application/json",
            Accept: "application/json",
            "X-Request-ID": crypto.randomUUID(),
            "X-Source-App": this.device.sourceApp,
            "X-TimeZone": this.device.timezone,
            "X-PushTokenType": this.device.pushTokenType,
            "Accept-Language": this.device.acceptLanguage,
            "X-Selected-Outlet": outletId || exports.DEFAULT_OUTLET,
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
            "X-E1": GopayClient.buildXE1(this.device, this.uniqueId, method, requestUri, body, authorization),
        };
        if (authorization)
            headers.Authorization = authorization;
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
    authHeaders(method, url, body, authSDKVersion, extra = {}) {
        const requestId = crypto.randomUUID();
        const headers = {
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
            "X-Selected-Outlet": this.outletId || exports.DEFAULT_OUTLET,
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
            "X-E1": GopayClient.buildXE1(this.device, this.uniqueId, method, url.pathname + url.search, body, "", url.host),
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
    customerWebHeaders(method, url, body, signed) {
        const authorization = this.tokens.gopayCustomer.accessToken
            ? "Bearer " + this.tokens.gopayCustomer.accessToken
            : "";
        if (!authorization)
            throw new Error("GoPay Customer Web accessToken is required for GoPay Customer Web APIs");
        const headers = {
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
            headers["X-E1"] = GopayClient.buildXE1(this.device, this.uniqueId, method, url.pathname + url.search, body, authorization, url.host);
            headers["Accept-Language"] = this.device.acceptLanguage;
            headers["User-Agent"] = "Dart/3.7 (dart:io)";
            delete headers["Gojek-Timezone"];
            delete headers.Referer;
            if (this.device.nativeDeviceToken || this.device.deviceToken)
                headers["X-DeviceToken"] =
                    this.device.nativeDeviceToken || this.device.deviceToken;
            else
                delete headers["X-DeviceToken"];
        }
        return headers;
    }
    /**
     * goBizHeaders selects the GoBiz Web profile for sign-in, refresh, or
     * activity operations.
     * Activity searches use client.tokens.gobizWeb.accessToken for that call.
     * The operation kind selects the service origin and journal response format.
     */
    goBizHeaders(kind, bearer, body) {
        const origin = kind === "token"
            ? "https://app.gobiz.com"
            : "https://portal.gofoodmerchant.co.id";
        return {
            Accept: kind === "journals"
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
    static buildXE1(device, uniqueId, method, requestUri, body, authorization, host = "gopaymerchant.midtrans.com") {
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
exports.GopayClient = GopayClient;
