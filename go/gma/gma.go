// Copyright (c) 2023 Chiwa Workspace. See LICENSE for terms.
// All rights reserved. Retain this notice and LICENSE in all copies.

// Package gma provides the standalone GoPay Merchant App, GoPay Customer Web, and GoBiz Web client.
package gma

import (
	"bytes"
	"compress/gzip"
	"crypto/hmac"
	"crypto/md5"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf16"
)

const (
	GMABaseURL               = "https://gopaymerchant.midtrans.com"
	AuthBaseURL              = "https://accounts.goto-products.com"
	GoBizBaseURL             = "https://api.gobiz.co.id"
	CustomerWebBaseURL       = "https://customer-web.gopayapi.com"
	CustomerIdentityBaseURL  = "https://customer.gopayapi.com"
	CustomerIdentityClientID = "8dde2d46c4f488c4995ead9acb01812b75b86a3bfc9108e340a7471c578fd557"
	DefaultOutlet            = "*"
	DefaultTimeout           = 30 * time.Second
	maxQRISAmount            = 10_000_000
	topupWebviewAgent        = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1"
	authClientID             = "gopay:gopay-merchant:mobile"
	authClientSecret         = "BnJ7nRdpAQsnfRU0PzlyXpGWKvpK16"
	customerWebUserAgent     = "Mozilla/5.0 (Linux; Android 13; 2201117TY Build/TKQ1.221114.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/155.0.8059.43 Mobile Safari/537.36 GoPayWebkit/0.6.0"
	goBizWebUserAgent        = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1"
)

type JSONValue = json.RawMessage

type TokenPair struct {
	AccessToken  string `json:"accessToken"`
	RefreshToken string `json:"refreshToken"`
}

type GoPayCustomerTokens struct {
	AccessToken   string `json:"accessToken"`
	RefreshToken  string `json:"refreshToken"`
	IdentityToken string `json:"identityToken"`
}

type GoPayCustomerTokenUpdate struct {
	AccessToken   string
	RefreshToken  string
	IdentityToken *string
}

type ClientTokens struct {
	GMA           TokenPair           `json:"gma"`
	GoPayCustomer GoPayCustomerTokens `json:"gopayCustomer"`
	GoBizWeb      TokenPair           `json:"gobizWeb"`
}

type ClientTokenOptions struct {
	GMA           *TokenPair           `json:"gma,omitempty"`
	GoPayCustomer *GoPayCustomerTokens `json:"gopayCustomer,omitempty"`
	GoBizWeb      *TokenPair           `json:"gobizWeb,omitempty"`
}

type DeviceConfig struct {
	AcceptLanguage    string `json:"acceptLanguage"`
	AppType           string `json:"appType"`
	AppID             string `json:"appId"`
	AppVersion        string `json:"appVersion"`
	AuthSDKVersion    string `json:"authSDKVersion"`
	CVSDKVersion      string `json:"cvSDKVersion"`
	DeviceOS          string `json:"deviceOS"`
	PhoneModel        string `json:"phoneModel"`
	PhoneMake         string `json:"phoneMake"`
	Platform          string `json:"platform"`
	D1                string `json:"d1"`
	M1                string `json:"m1"`
	Location          string `json:"location"`
	SourceApp         string `json:"sourceApp"`
	Timezone          string `json:"timezone"`
	GojekTimezone     string `json:"gojekTimezone"`
	PushTokenType     string `json:"pushTokenType"`
	Theme             string `json:"theme"`
	E2                string `json:"e2"`
	CodecKey          string `json:"codecKey"`
	UserType          string `json:"userType"`
	UserLocale        string `json:"userLocale"`
	GojekCountryCode  string `json:"gojekCountryCode"`
	GojekServiceArea  string `json:"gojekServiceArea,omitempty"`
	HelpVersion       string `json:"helpVersion,omitempty"`
	LocationAccuracy  string `json:"locationAccuracy,omitempty"`
	DeviceToken       string `json:"deviceToken"`
	NativeDeviceToken string `json:"nativeDeviceToken"`
	WebDeviceToken    string `json:"webDeviceToken"`
}

// DeviceOverrides mirrors TypeScript's Partial<DeviceConfig>: nil leaves a
// default unchanged, while a pointer to an empty string explicitly clears it.
type DeviceOverrides struct {
	AcceptLanguage    *string `json:"acceptLanguage,omitempty"`
	AppType           *string `json:"appType,omitempty"`
	AppID             *string `json:"appId,omitempty"`
	AppVersion        *string `json:"appVersion,omitempty"`
	AuthSDKVersion    *string `json:"authSDKVersion,omitempty"`
	CVSDKVersion      *string `json:"cvSDKVersion,omitempty"`
	DeviceOS          *string `json:"deviceOS,omitempty"`
	PhoneModel        *string `json:"phoneModel,omitempty"`
	PhoneMake         *string `json:"phoneMake,omitempty"`
	Platform          *string `json:"platform,omitempty"`
	D1                *string `json:"d1,omitempty"`
	M1                *string `json:"m1,omitempty"`
	Location          *string `json:"location,omitempty"`
	SourceApp         *string `json:"sourceApp,omitempty"`
	Timezone          *string `json:"timezone,omitempty"`
	GojekTimezone     *string `json:"gojekTimezone,omitempty"`
	PushTokenType     *string `json:"pushTokenType,omitempty"`
	Theme             *string `json:"theme,omitempty"`
	E2                *string `json:"e2,omitempty"`
	CodecKey          *string `json:"codecKey,omitempty"`
	UserType          *string `json:"userType,omitempty"`
	UserLocale        *string `json:"userLocale,omitempty"`
	GojekCountryCode  *string `json:"gojekCountryCode,omitempty"`
	GojekServiceArea  *string `json:"gojekServiceArea,omitempty"`
	HelpVersion       *string `json:"helpVersion,omitempty"`
	LocationAccuracy  *string `json:"locationAccuracy,omitempty"`
	DeviceToken       *string `json:"deviceToken,omitempty"`
	NativeDeviceToken *string `json:"nativeDeviceToken,omitempty"`
	WebDeviceToken    *string `json:"webDeviceToken,omitempty"`
}

type GopayClientOptions struct {
	Tokens                      ClientTokenOptions
	GoPayCustomerRefresh        *GoPayCustomerRefreshCredentials
	OutletID                    string
	SessionID                   string
	UniqueID                    string
	DeviceToken                 string
	NativeDeviceToken           string
	WebDeviceToken              string
	GMABaseURL                  string
	AuthBaseURL                 string
	GoBizBaseURL                string
	CustomerWebBaseURL          string
	CustomerRefreshTokenBaseURL string
	CustomerIdentityBaseURL     string
	CustomerIdentityClientID    string
	Timeout                     time.Duration
	Device                      *DeviceOverrides
}

// GoPayCustomerRefreshCredentials supplies the client values required to renew
// an established GoPay Customer Web session after an expired access response.
type GoPayCustomerRefreshCredentials struct {
	ClientID          string
	ClientSecret      string
	ExternalUserToken string
	// RecreateFromMerchant allows a merchant refresh token to replace a
	// Customer Web session whose refresh token is missing or rejected.
	RecreateFromMerchant bool
}

type TokenEvent struct {
	Name          GopayClientEvent
	Service       string
	AccessToken   string
	RefreshToken  string
	IdentityToken string
	Tokens        TokenSnapshot
}

type TokenSnapshot struct {
	AccessToken   string  `json:"accessToken"`
	RefreshToken  string  `json:"refreshToken"`
	IdentityToken *string `json:"identityToken,omitempty"`
}

type TokenEventHandler func(TokenEvent)

type GopayClientEvent string

const (
	EventGMAAccessTokenUpdate             GopayClientEvent = "gma:access_token:update"
	EventGMARefreshTokenUpdate            GopayClientEvent = "gma:refresh_token:update"
	EventGMATokenUpdate                   GopayClientEvent = "gma:token:update"
	EventGoPayCustomerAccessTokenUpdate   GopayClientEvent = "gopay_customer:access_token:update"
	EventGoPayCustomerRefreshTokenUpdate  GopayClientEvent = "gopay_customer:refresh_token:update"
	EventGoPayCustomerIdentityTokenUpdate GopayClientEvent = "gopay_customer:identity_token:update"
	EventGoPayCustomerTokenUpdate         GopayClientEvent = "gopay_customer:token:update"
	EventGoBizAccessTokenUpdate           GopayClientEvent = "gobiz:access_token:update"
	EventGoBizRefreshTokenUpdate          GopayClientEvent = "gobiz:refresh_token:update"
	EventGoBizTokenUpdate                 GopayClientEvent = "gobiz:token:update"
	EventClientTokenUpdate                GopayClientEvent = "client:token:update"
)

type EventEmitter struct {
	mu       sync.RWMutex
	nextID   uint64
	handlers map[GopayClientEvent]map[uint64]eventHandler
}

type eventHandler struct {
	callback TokenEventHandler
	once     bool
}

func (e *EventEmitter) On(name GopayClientEvent, handler TokenEventHandler) func() {
	e.mu.Lock()
	if e.handlers == nil {
		e.handlers = make(map[GopayClientEvent]map[uint64]eventHandler)
	}
	e.nextID++
	id := e.nextID
	if e.handlers[name] == nil {
		e.handlers[name] = make(map[uint64]eventHandler)
	}
	e.handlers[name][id] = eventHandler{callback: handler}
	e.mu.Unlock()
	return func() {
		e.mu.Lock()
		delete(e.handlers[name], id)
		e.mu.Unlock()
	}
}

func (e *EventEmitter) Once(name GopayClientEvent, handler TokenEventHandler) func() {
	e.mu.Lock()
	if e.handlers == nil {
		e.handlers = make(map[GopayClientEvent]map[uint64]eventHandler)
	}
	e.nextID++
	id := e.nextID
	if e.handlers[name] == nil {
		e.handlers[name] = make(map[uint64]eventHandler)
	}
	e.handlers[name][id] = eventHandler{callback: handler, once: true}
	e.mu.Unlock()
	return func() {
		e.mu.Lock()
		delete(e.handlers[name], id)
		e.mu.Unlock()
	}
}

func (e *EventEmitter) Emit(event TokenEvent) bool {
	e.mu.Lock()
	callbacks := make([]TokenEventHandler, 0, len(e.handlers[event.Name]))
	ids := make([]uint64, 0, len(e.handlers[event.Name]))
	for id := range e.handlers[event.Name] {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(left, right int) bool { return ids[left] < ids[right] })
	for _, id := range ids {
		entry := e.handlers[event.Name][id]
		callbacks = append(callbacks, entry.callback)
		if entry.once {
			delete(e.handlers[event.Name], id)
		}
	}
	e.mu.Unlock()
	for _, callback := range callbacks {
		callback(event)
	}
	return len(callbacks) > 0
}

type GopayClient struct {
	Ev     *EventEmitter
	Tokens ClientTokens

	httpClient                  *http.Client
	gmaBaseURL                  string
	authBaseURL                 string
	goBizBaseURL                string
	customerWebBaseURL          string
	customerRefreshTokenBaseURL string
	customerIdentityBaseURL     string
	customerIdentityClientID    string
	device                      DeviceConfig
	sessionID                   string
	uniqueID                    string
	outletID                    string
	gopayCustomerRefresh        *GoPayCustomerRefreshCredentials
	refreshMu                   sync.Mutex
	sessionRefreshes            map[string]*sessionRefreshCall
}

type sessionRefreshCall struct {
	done chan struct{}
	err  error
}

func NewGopayClient(options GopayClientOptions) *GopayClient {
	device := defaultDeviceConfig
	if options.DeviceToken != "" {
		device.DeviceToken = options.DeviceToken
	}
	if options.NativeDeviceToken != "" {
		device.NativeDeviceToken = options.NativeDeviceToken
	}
	if options.WebDeviceToken != "" {
		device.WebDeviceToken = options.WebDeviceToken
	}
	if options.Device != nil {
		override := options.Device
		if override.AcceptLanguage != nil {
			device.AcceptLanguage = *override.AcceptLanguage
		}
		if override.AppType != nil {
			device.AppType = *override.AppType
		}
		if override.AppID != nil {
			device.AppID = *override.AppID
		}
		if override.AppVersion != nil {
			device.AppVersion = *override.AppVersion
		}
		if override.AuthSDKVersion != nil {
			device.AuthSDKVersion = *override.AuthSDKVersion
		}
		if override.CVSDKVersion != nil {
			device.CVSDKVersion = *override.CVSDKVersion
		}
		if override.DeviceOS != nil {
			device.DeviceOS = *override.DeviceOS
		}
		if override.PhoneModel != nil {
			device.PhoneModel = *override.PhoneModel
		}
		if override.PhoneMake != nil {
			device.PhoneMake = *override.PhoneMake
		}
		if override.Platform != nil {
			device.Platform = *override.Platform
		}
		if override.D1 != nil {
			device.D1 = *override.D1
		}
		if override.M1 != nil {
			device.M1 = *override.M1
		}
		if override.Location != nil {
			device.Location = *override.Location
		}
		if override.SourceApp != nil {
			device.SourceApp = *override.SourceApp
		}
		if override.Timezone != nil {
			device.Timezone = *override.Timezone
		}
		if override.GojekTimezone != nil {
			device.GojekTimezone = *override.GojekTimezone
		}
		if override.PushTokenType != nil {
			device.PushTokenType = *override.PushTokenType
		}
		if override.Theme != nil {
			device.Theme = *override.Theme
		}
		if override.E2 != nil {
			device.E2 = *override.E2
		}
		if override.CodecKey != nil {
			device.CodecKey = *override.CodecKey
		}
		if override.UserType != nil {
			device.UserType = *override.UserType
		}
		if override.UserLocale != nil {
			device.UserLocale = *override.UserLocale
		}
		if override.GojekCountryCode != nil {
			device.GojekCountryCode = *override.GojekCountryCode
		}
		if override.GojekServiceArea != nil {
			device.GojekServiceArea = *override.GojekServiceArea
		}
		if override.HelpVersion != nil {
			device.HelpVersion = *override.HelpVersion
		}
		if override.LocationAccuracy != nil {
			device.LocationAccuracy = *override.LocationAccuracy
		}
		if override.DeviceToken != nil {
			device.DeviceToken = *override.DeviceToken
		}
		if override.NativeDeviceToken != nil {
			device.NativeDeviceToken = *override.NativeDeviceToken
		}
		if override.WebDeviceToken != nil {
			device.WebDeviceToken = *override.WebDeviceToken
		}
	}
	timeout := options.Timeout
	if timeout <= 0 {
		timeout = DefaultTimeout
	}
	sessionID := options.SessionID
	if sessionID == "" {
		sessionID = randomUUID()
	}
	sessionID = strings.TrimSpace(sessionID)
	uniqueID := options.UniqueID
	if uniqueID == "" {
		uniqueBytes := make([]byte, 8)
		if _, err := rand.Read(uniqueBytes); err == nil {
			uniqueID = hex.EncodeToString(uniqueBytes)
		} else {
			uniqueID = "0000000000000000"
		}
	}
	uniqueID = strings.TrimSpace(uniqueID)
	client := &GopayClient{
		Ev:                          &EventEmitter{},
		Tokens:                      ClientTokens{},
		httpClient:                  &http.Client{Timeout: timeout},
		gmaBaseURL:                  trimBase(options.GMABaseURL, GMABaseURL),
		authBaseURL:                 trimBase(options.AuthBaseURL, AuthBaseURL),
		goBizBaseURL:                trimBase(options.GoBizBaseURL, GoBizBaseURL),
		customerWebBaseURL:          trimBase(options.CustomerWebBaseURL, CustomerWebBaseURL),
		customerRefreshTokenBaseURL: trimBase(options.CustomerRefreshTokenBaseURL, firstNonEmpty(options.AuthBaseURL, AuthBaseURL)),
		customerIdentityBaseURL:     trimBase(options.CustomerIdentityBaseURL, CustomerIdentityBaseURL),
		customerIdentityClientID:    firstNonEmpty(options.CustomerIdentityClientID, CustomerIdentityClientID),
		device:                      device,
		sessionID:                   sessionID,
		uniqueID:                    uniqueID,
		outletID:                    firstNonEmpty(strings.TrimSpace(options.OutletID), DefaultOutlet),
		gopayCustomerRefresh:        options.GoPayCustomerRefresh,
	}
	if options.Tokens.GMA != nil {
		client.Tokens.GMA = *options.Tokens.GMA
	}
	if options.Tokens.GoPayCustomer != nil {
		client.Tokens.GoPayCustomer = *options.Tokens.GoPayCustomer
	}
	if options.Tokens.GoBizWeb != nil {
		client.Tokens.GoBizWeb = *options.Tokens.GoBizWeb
	}
	return client
}

func (c *GopayClient) GMA() *GMAService                     { return &GMAService{client: c} }
func (c *GopayClient) GopayCustomer() *GoPayCustomerService { return &GoPayCustomerService{client: c} }
func (c *GopayClient) GobizWeb() *GoBizWebService           { return &GoBizWebService{client: c} }

type GMAService struct{ client *GopayClient }
type GoPayCustomerService struct{ client *GopayClient }
type GoBizWebService struct{ client *GopayClient }

type APIServiceName string

const (
	ServiceGMA              APIServiceName = "gma"
	ServiceGoBiz            APIServiceName = "gobiz"
	ServiceAuth             APIServiceName = "auth"
	ServiceCustomerWeb      APIServiceName = "customer-web"
	ServiceCustomerAuth     APIServiceName = "customer-auth"
	ServiceCustomerIdentity APIServiceName = "customer-identity"
)

type ErrorDetail struct {
	Entity    string          `json:"entity,omitempty"`
	Message   string          `json:"message,omitempty"`
	ErrorCode json.RawMessage `json:"error_code,omitempty"`
	Code      json.RawMessage `json:"code,omitempty"`
}

type Action struct {
	Value    string `json:"value,omitempty"`
	Code     string `json:"code,omitempty"`
	Type     string `json:"type,omitempty"`
	Title    string `json:"title,omitempty"`
	Subtitle string `json:"subtitle,omitempty"`
}

type APIErrorBody struct {
	Success *bool           `json:"success,omitempty"`
	Message string          `json:"message,omitempty"`
	Code    json.RawMessage `json:"code,omitempty"`
	Errors  []ErrorDetail   `json:"errors,omitempty"`
	Action  *Action         `json:"action,omitempty"`
	Data    struct {
		VerificationID     string          `json:"verification_id,omitempty"`
		VerificationMethod string          `json:"verification_method,omitempty"`
		DefaultMethod      string          `json:"default_method,omitempty"`
		Methods            []string        `json:"methods,omitempty"`
		IsMultipleMethod   *bool           `json:"is_multiple_method,omitempty"`
		TwoFAToken         string          `json:"2fa_token,omitempty"`
		TwoFATokenAlias    string          `json:"two_fa_token,omitempty"`
		Challenge          json.RawMessage `json:"challenge,omitempty"`
	} `json:"data"`
}

type GMAAPIError struct {
	Status             int
	Code               json.RawMessage
	Body               json.RawMessage
	Headers            http.Header
	Method             string
	URL                string
	Service            APIServiceName
	RetryAfter         *float64
	RateLimitReset     *float64
	RateLimitLimit     *float64
	RateLimitRemaining *float64
	RequestID          string
	ServiceRequestID   string
	Message            string
}

func (e *GMAAPIError) Error() string {
	if e.Message == "" {
		return fmt.Sprintf("HTTP %d: request failed", e.Status)
	}
	return fmt.Sprintf("HTTP %d: %s", e.Status, e.Message)
}

func decodeResponse[T interface{}](response *http.Response, method, requestURL string, service APIServiceName, result *T) error {
	defer response.Body.Close()
	var source io.Reader = response.Body
	if strings.EqualFold(response.Header.Get("Content-Encoding"), "gzip") {
		reader, err := gzip.NewReader(response.Body)
		if err != nil {
			return err
		}
		defer reader.Close()
		source = reader
	}
	body, err := io.ReadAll(source)
	if err != nil {
		return err
	}
	if response.StatusCode < http.StatusOK || response.StatusCode >= http.StatusMultipleChoices {
		var parsed APIErrorBody
		_ = json.Unmarshal(body, &parsed)
		message := parsed.Message
		if message == "" && len(parsed.Errors) > 0 {
			message = parsed.Errors[0].Message
		}
		if message == "" && parsed.Action != nil {
			message = parsed.Action.Value
		}
		if message == "" {
			message = "request failed"
		}
		parseNumber := func(value string) *float64 {
			parsed, err := strconv.ParseFloat(value, 64)
			if err != nil || math.IsNaN(parsed) || math.IsInf(parsed, 0) {
				return nil
			}
			return &parsed
		}
		code := parsed.Code
		if len(code) == 0 && len(parsed.Errors) > 0 {
			code = parsed.Errors[0].Code
			if len(code) == 0 {
				code = parsed.Errors[0].ErrorCode
			}
		}
		return &GMAAPIError{
			Status: response.StatusCode, Code: code, Body: append(json.RawMessage(nil), body...),
			Headers: response.Header.Clone(), Method: method, URL: requestURL, Service: service,
			RetryAfter:         parseNumber(response.Header.Get("Retry-After")),
			RateLimitReset:     parseNumber(response.Header.Get("Ratelimit-Reset")),
			RateLimitLimit:     parseNumber(response.Header.Get("Ratelimit-Limit")),
			RateLimitRemaining: parseNumber(response.Header.Get("Ratelimit-Remaining")),
			RequestID:          firstNonEmpty(response.Header.Get("Request-Id"), response.Header.Get("X-Request-Id"), response.Header.Get("X-Correlation-Id"), response.Header.Get("Debug-Id")),
			ServiceRequestID:   firstNonEmpty(response.Header.Get("Service-Request-Id"), response.Header.Get("X-Service-Request-Id")),
			Message:            message,
		}
	}
	if err := json.Unmarshal(body, result); err != nil {
		return fmt.Errorf("decode %s response: %w", service, err)
	}
	return nil
}

func (c *GopayClient) refreshExpiredSession(
	response *http.Response,
	service APIServiceName,
	requestAccessToken string,
) (bool, error) {
	if response.StatusCode != http.StatusUnauthorized || response.Body == nil {
		return false, nil
	}

	body, readErr := io.ReadAll(response.Body)
	_ = response.Body.Close()
	response.Body = io.NopCloser(bytes.NewReader(body))
	if readErr != nil {
		return false, nil
	}
	var errorBody struct {
		Message string `json:"message"`
	}
	if err := json.Unmarshal(body, &errorBody); err != nil || errorBody.Message != "Invalid/Expired token" {
		return false, nil
	}

	var currentAccessToken string
	switch service {
	case ServiceGMA:
		currentAccessToken = c.Tokens.GMA.AccessToken
	case ServiceCustomerWeb:
		currentAccessToken = c.Tokens.GoPayCustomer.AccessToken
	case ServiceGoBiz:
		currentAccessToken = c.Tokens.GoBizWeb.AccessToken
	default:
		return false, nil
	}
	if currentAccessToken != "" && currentAccessToken != requestAccessToken {
		_ = response.Body.Close()
		return true, nil
	}
	if service == ServiceCustomerWeb {
		credentials := c.gopayCustomerRefresh
		if credentials == nil || (c.Tokens.GoPayCustomer.RefreshToken == "" &&
			(!credentials.RecreateFromMerchant || c.Tokens.GMA.RefreshToken == "")) {
			return false, nil
		}
	}

	key := string(service)
	c.refreshMu.Lock()
	if c.sessionRefreshes == nil {
		c.sessionRefreshes = make(map[string]*sessionRefreshCall)
	}
	if call := c.sessionRefreshes[key]; call != nil {
		c.refreshMu.Unlock()
		_ = response.Body.Close()
		<-call.done
		return call.err == nil, call.err
	}
	call := &sessionRefreshCall{done: make(chan struct{})}
	c.sessionRefreshes[key] = call
	c.refreshMu.Unlock()
	_ = response.Body.Close()

	switch service {
	case ServiceGMA:
		_, call.err = c.GMA().RefreshMerchantSession()
	case ServiceCustomerWeb:
		credentials := c.gopayCustomerRefresh
		merchantRefreshToken := c.Tokens.GMA.RefreshToken
		refreshToken := c.Tokens.GoPayCustomer.RefreshToken
		if refreshToken == "" && credentials.RecreateFromMerchant {
			refreshToken = merchantRefreshToken
		}
		request := GopayCustomerRefreshTokenRequest{
			ClientID:     credentials.ClientID,
			ClientSecret: credentials.ClientSecret,
			ExtUserToken: credentials.ExternalUserToken,
			GrantType:    "refresh_token",
			Token:        refreshToken,
		}
		_, call.err = c.GopayCustomer().RefreshWalletSession(request)
		if credentials.RecreateFromMerchant && merchantRefreshToken != "" &&
			refreshToken != merchantRefreshToken && isCustomerRefreshRejected(call.err) {
			request.Token = merchantRefreshToken
			_, call.err = c.GopayCustomer().RefreshWalletSession(request)
		}
	case ServiceGoBiz:
		_, call.err = c.GobizWeb().RefreshSession()
	}

	c.refreshMu.Lock()
	delete(c.sessionRefreshes, key)
	close(call.done)
	c.refreshMu.Unlock()
	return call.err == nil, call.err
}

func isCustomerRefreshRejected(err error) bool {
	var apiError *GMAAPIError
	return errors.As(err, &apiError) && apiError.Service == ServiceCustomerAuth &&
		(apiError.Status == http.StatusBadRequest || apiError.Status == http.StatusUnauthorized)
}

func (c *GopayClient) gmaURL(path string) string {
	return resolveURL(c.gmaBaseURL, path)
}

func (c *GopayClient) authURL(path string) string {
	return resolveURL(c.authBaseURL, path)
}

func (c *GopayClient) goBizURL(path string) string {
	return resolveURL(c.goBizBaseURL, path)
}

func (c *GopayClient) customerURL(path string) string {
	return resolveURL(c.customerWebBaseURL, path)
}

func marshalJSON(value interface{}) ([]byte, error) {
	var body bytes.Buffer
	encoder := json.NewEncoder(&body)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(value); err != nil {
		return nil, err
	}
	return bytes.TrimSuffix(body.Bytes(), []byte{'\n'}), nil
}

func resolveURL(base, path string) string {
	baseURL, err := url.Parse(strings.TrimRight(base, "/") + "/")
	if err != nil {
		return base + path
	}
	reference, err := url.Parse(path)
	if err != nil {
		return base + path
	}
	return baseURL.ResolveReference(reference).String()
}

type queryParameter struct {
	name  string
	value string
}

func appendURLSearchParams(requestURL string, parameters ...queryParameter) string {
	values := make([]string, 0, len(parameters))
	for _, parameter := range parameters {
		name := strings.ReplaceAll(url.QueryEscape(parameter.name), "%2A", "*")
		name = strings.ReplaceAll(name, "~", "%7E")
		value := strings.ReplaceAll(url.QueryEscape(parameter.value), "%2A", "*")
		value = strings.ReplaceAll(value, "~", "%7E")
		values = append(values, name+"="+value)
	}
	separator := "?"
	if strings.Contains(requestURL, "?") {
		separator = "&"
	}
	return requestURL + separator + strings.Join(values, "&")
}
func encodeURIComponent(value string) string {
	encoded := url.QueryEscape(value)
	encoded = strings.ReplaceAll(encoded, "+", "%20")
	encoded = strings.ReplaceAll(encoded, "%21", "!")
	encoded = strings.ReplaceAll(encoded, "%27", "'")
	encoded = strings.ReplaceAll(encoded, "%28", "(")
	encoded = strings.ReplaceAll(encoded, "%29", ")")
	return strings.ReplaceAll(encoded, "%2A", "*")
}

func (c *GopayClient) gmaHeaders(method, requestURL, body, outletID string, withAuth bool) http.Header {
	parsed, _ := url.Parse(requestURL)
	requestURI := parsed.RequestURI()
	authorization := ""
	if withAuth && c.Tokens.GMA.AccessToken != "" {
		authorization = "Bearer " + c.Tokens.GMA.AccessToken
	}
	headers := http.Header{
		"Content-Type": {"application/json"}, "Accept": {"application/json"},
		"X-Request-ID": {randomUUID()}, "X-Source-App": {c.device.SourceApp}, "X-TimeZone": {c.device.Timezone},
		"X-PushTokenType": {c.device.PushTokenType}, "Accept-Language": {c.device.AcceptLanguage},
		"X-Selected-Outlet": {firstNonEmpty(outletID, DefaultOutlet)}, "X-SESSION-ID": {c.sessionID}, "X-THEME": {c.device.Theme},
		"X-AppId": {c.device.AppID}, "X-AppVersion": {c.device.AppVersion}, "X-AppType": {c.device.AppType},
		"X-AuthSDK-Version": {c.device.AuthSDKVersion}, "X-DeviceOS": {c.device.DeviceOS}, "X-PhoneMake": {c.device.PhoneMake},
		"X-PhoneModel": {c.device.PhoneModel}, "X-Platform": {c.device.Platform}, "X-UniqueId": {c.uniqueID},
		"D1": {c.device.D1}, "X-M1": {c.device.M1}, "X-Location": {c.device.Location}, "X-User-Type": {c.device.UserType},
		"X-User-Locale": {c.device.UserLocale}, "Gojek-Country-Code": {c.device.GojekCountryCode}, "X-E2": {c.device.E2},
	}
	headers.Set("X-E1", buildXE1(c.device, c.uniqueID, method, requestURI, body, authorization, ""))
	if authorization != "" {
		headers.Set("Authorization", authorization)
	}
	if token := firstNonEmpty(c.device.NativeDeviceToken, c.device.DeviceToken); token != "" {
		headers["X-DeviceToken"] = []string{token}
	}
	return headers
}

func (c *GopayClient) authHeaders(method, requestURL, body, authSDKVersion string, extra http.Header) http.Header {
	parsed, _ := url.Parse(requestURL)
	requestID := randomUUID()
	headers := http.Header{
		"Content-Type": {"application/json"}, "Accept": {"application/json"}, "Accept-Language": {"id-ID"}, "Accept-Encoding": {"gzip"},
		"User-Agent": {"Dart/3.7 (dart:io)"}, "Gojek-Country-Code": {c.device.GojekCountryCode}, "Country-Code": {"ID"},
		"Gojek-Timezone": {c.device.GojekTimezone}, "X-AppType": {c.device.AppType}, "X-AppId": {c.device.AppID},
		"X-AppVersion": {c.device.AppVersion}, "X-AuthSDK-Version": {authSDKVersion}, "X-CVSDK-Version": {c.device.CVSDKVersion},
		"X-User-Type": {c.device.UserType}, "X-DeviceOS": {c.device.DeviceOS}, "X-PhoneModel": {c.device.PhoneModel},
		"X-PhoneMake": {c.device.PhoneMake}, "X-Platform": {c.device.Platform}, "X-UniqueId": {c.uniqueID},
		"X-User-Locale": {c.device.UserLocale}, "X-M1": {c.device.M1}, "X-Location": {c.device.Location}, "X-E2": {c.device.E2},
		"D1": {c.device.D1}, "X-Selected-Outlet": {firstNonEmpty(c.outletID, DefaultOutlet)}, "X-Source-App": {c.device.SourceApp},
		"X-Pushtokentype": {c.device.PushTokenType}, "X-Theme": {c.device.Theme}, "X-Timezone": {c.device.Timezone},
		"X-SESSION-ID": {c.sessionID}, "X-ClientID": {authClientID}, "X-ClientSecret": {authClientSecret},
		"X-Request-ID": {requestID}, "Transaction-ID": {requestID}, "request-id": {requestID}, "debug-id": {requestID},
	}
	headers.Set("X-E1", buildXE1(c.device, c.uniqueID, method, parsed.RequestURI(), body, "", parsed.Host))
	if token := firstNonEmpty(c.device.NativeDeviceToken, c.device.DeviceToken); token != "" {
		headers["X-DeviceToken"] = []string{token}
	}
	if c.device.GojekServiceArea != "" {
		headers["Gojek-Service-Area"] = []string{c.device.GojekServiceArea}
	}
	if c.device.HelpVersion != "" {
		headers["X-Help-Version"] = []string{c.device.HelpVersion}
	}
	if c.device.LocationAccuracy != "" {
		headers["X-Location-Accuracy"] = []string{c.device.LocationAccuracy}
	}
	for key, values := range extra {
		for existing := range headers {
			if strings.EqualFold(existing, key) {
				delete(headers, existing)
			}
		}
		headers[key] = append([]string(nil), values...)
	}
	return headers
}

func (c *GopayClient) customerWebHeaders(method, requestURL, body string, signed bool) (http.Header, error) {
	if c.Tokens.GoPayCustomer.AccessToken == "" {
		return nil, errors.New("GoPay Customer Web accessToken is required for GoPay Customer Web APIs")
	}
	parsed, _ := url.Parse(requestURL)
	authorization := "Bearer " + c.Tokens.GoPayCustomer.AccessToken
	headers := http.Header{
		"Content-Type": {"application/json"}, "Accept": {"application/json"}, "Accept-Language": {"id-ID"},
		"Gojek-Country-Code": {c.device.GojekCountryCode}, "Gojek-Timezone": {"Asia/Jakarta"}, "Referer": {"https://mweb.gopayapi.com/"},
		"User-Agent": {customerWebUserAgent}, "X-AppId": {c.device.AppID}, "X-AppType": {c.device.AppType},
		"X-AppVersion": {c.device.AppVersion}, "X-AuthSDK-Version": {c.device.AuthSDKVersion}, "X-DeviceOS": {c.device.DeviceOS},
		"X-PhoneMake": {c.device.PhoneMake}, "X-PhoneModel": {c.device.PhoneModel}, "X-Platform": {c.device.Platform},
		"X-Source-App": {c.device.SourceApp}, "X-UniqueId": {c.uniqueID}, "X-User-Locale": {c.device.UserLocale},
		"X-User-Type": {c.device.UserType}, "D1": {c.device.D1}, "Authorization": {authorization},
	}
	if c.Tokens.GoPayCustomer.IdentityToken != "" {
		headers["X-Identity-Token"] = []string{c.Tokens.GoPayCustomer.IdentityToken}
	}
	if token := firstNonEmpty(c.device.WebDeviceToken, c.device.DeviceToken); token != "" {
		headers["X-DeviceToken"] = []string{token}
	}
	if signed {
		headers["X-Request-ID"] = []string{randomUUID()}
		headers["X-SESSION-ID"] = []string{c.sessionID}
		headers["X-TimeZone"] = []string{c.device.Timezone}
		headers["X-PushTokenType"] = []string{c.device.PushTokenType}
		headers["X-Selected-Outlet"] = []string{c.outletID}
		headers["X-THEME"] = []string{c.device.Theme}
		headers["X-M1"] = []string{c.device.M1}
		headers["X-Location"] = []string{c.device.Location}
		headers["X-E2"] = []string{c.device.E2}
		headers["X-E1"] = []string{buildXE1(c.device, c.uniqueID, method, parsed.RequestURI(), body, authorization, parsed.Host)}
		headers["Accept-Language"] = []string{c.device.AcceptLanguage}
		headers["User-Agent"] = []string{"Dart/3.7 (dart:io)"}
		headers.Del("Gojek-Timezone")
		headers.Del("Referer")
		if token := firstNonEmpty(c.device.NativeDeviceToken, c.device.DeviceToken); token != "" {
			headers["X-DeviceToken"] = []string{token}
		} else {
			for name := range headers {
				if strings.EqualFold(name, "X-DeviceToken") {
					delete(headers, name)
				}
			}
		}
	}
	return headers, nil
}

func (c *GopayClient) goBizHeaders(kind, bearer, body string) http.Header {
	origin := "https://portal.gofoodmerchant.co.id"
	accept := "application/json, text/plain, */*"
	if kind == "token" {
		origin = "https://app.gobiz.com"
	}
	if kind == "journals" {
		accept = "application/json, text/plain, */*, application/vnd.journal.v1+json"
	}
	if bearer != "" {
		bearer = "Bearer " + bearer
	} else {
		bearer = "Bearer"
	}
	return http.Header{
		"Accept": {accept}, "Accept-Language": {"id-ID,idq=0.9,en-USq=0.8,enq=0.7"}, "Authentication-Type": {"go-id"},
		"Authorization": {bearer}, "Cache-Control": {"no-cache"}, "Connection": {"keep-alive"}, "Content-Type": {"application/json"},
		"Gojek-Country-Code": {"ID"}, "Gojek-Timezone": {"Asia/Makassar"}, "Origin": {origin}, "Pragma": {"no-cache"},
		"Referer": {origin + "/"}, "Sec-Fetch-Dest": {"empty"}, "Sec-Fetch-Mode": {"cors"}, "Sec-Fetch-Site": {"cross-site"},
		"User-Agent": {goBizWebUserAgent}, "X-Appversion": {"platform-v3.82.1"}, "X-Phonemake": {"Apple"},
		"X-Phonemodel": {"iPhone16,2"}, "X-Platform": {"Web"}, "X-User-Locale": {"id-ID"}, "X-User-Type": {"merchant"},
		"x-DeviceOS": {"Web"}, "x-appId": {"go-biz-web-dashboard"}, "x-uniqueid": {c.uniqueID}, "dnt": {"1"}, "sec-gpc": {"1"},
		"Content-Length": {strconv.Itoa(len(body))},
	}
}

func buildXE1(device DeviceConfig, uniqueID, method, requestURI, body, authorization, host string) string {
	if host == "" {
		host = "gopaymerchant.midtrans.com"
	}
	timestamp := strconv.FormatInt(time.Now().UnixMilli(), 10)
	authValue := strings.TrimSpace(strings.TrimPrefix(strings.TrimPrefix(authorization, "Bearer "), "bearer "))
	bodyDigest := md5.Sum([]byte(body))
	innerBytes := make([]byte, 80)
	if _, err := rand.Read(innerBytes); err != nil {
		innerBytes = make([]byte, 80)
	}
	inner := hex.EncodeToString(innerBytes)
	material := strings.Join([]string{authValue, device.PhoneModel, device.M1, device.AppVersion, hex.EncodeToString(bodyDigest[:]), uniqueID, strings.ToUpper(method), device.DeviceOS, timestamp, device.D1, host + requestURI, device.AppID, inner}, ":")
	mac := hmac.New(sha256.New, []byte(device.CodecKey))
	_, _ = mac.Write([]byte(material))
	return hex.EncodeToString(mac.Sum(nil)) + ":" + inner + ":N:" + timestamp
}

var defaultDeviceConfig = DeviceConfig{
	AcceptLanguage: "id", AppType: "GOPAY-MERCHANT", AppID: "com.gojek.gopaymerchant", AppVersion: "2.7.1",
	AuthSDKVersion: "1.0.0", CVSDKVersion: "1.0.0", DeviceOS: "Android, 13", PhoneModel: "Xiaomi, 2201117TY",
	PhoneMake: "Xiaomi", Platform: "Android", D1: "0E:BA:0E:98:74:FC:91:76:2F:A0:72:B8:69:56:D0:E9:11:84:F1:AA:18:66:7E:2A:43:D1:4F:0F:4F:0C:ED:AD",
	M1:       "2:UNKNOWN,3:1789378164492-4936610938138106332,4:104713,5:bengal|1900|8,6:UNKNOWN,7:\"Chii-5G\",8:1080x2263,9:passive,network,fused,gps,10:0,11:JKD1YXEkWILhEsxovLCmWuFga0ZzRe9rj9qw4dZu2Ro=",
	Location: "-7.6631136,110.4009926", SourceApp: "gopay-merchant", Timezone: "GMT+07:00", GojekTimezone: "Asia/Jakarta",
	PushTokenType: "FCM", Theme: "LIGHT", E2: "62A17EF5237E326321482BE4F7A8D", CodecKey: ".eUeTu(T7w-Ax17&1cj#K|_-}8B[2/E+y~ls'k%z+Z?(r!Bz@^l+h.S6&$?ryGQ",
	UserType: "merchant", UserLocale: "id_ID", GojekCountryCode: "ID",
}

func trimBase(value, fallback string) string {
	return strings.TrimRight(firstNonEmpty(value, fallback), "/")
}
func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if value != "" {
			return value
		}
	}
	return ""
}
func randomUUID() string {
	data := make([]byte, 16)
	if _, err := rand.Read(data); err != nil {
		return "00000000-0000-4000-8000-000000000000"
	}
	data[6] = (data[6] & 0x0f) | 0x40
	data[8] = (data[8] & 0x3f) | 0x80
	encoded := hex.EncodeToString(data)
	return encoded[:8] + "-" + encoded[8:12] + "-" + encoded[12:16] + "-" + encoded[16:20] + "-" + encoded[20:]
}

type GMASuccessResponse struct {
	Success    bool            `json:"success"`
	HTTPStatus *int            `json:"http_status,omitempty"`
	Errors     []ErrorDetail   `json:"errors"`
	Action     *Action         `json:"action,omitempty"`
	Data       json.RawMessage `json:"data"`
}

type GMARawResponse struct {
	Success           bool                       `json:"success"`
	HTTPStatus        *int                       `json:"http_status,omitempty"`
	Errors            []ErrorDetail              `json:"errors"`
	Action            *Action                    `json:"action,omitempty"`
	Data              json.RawMessage            `json:"data"`
	Metadata          map[string]json.RawMessage `json:"metadata,omitempty"`
	AdditionalDetails map[string]json.RawMessage `json:"additional_details,omitempty"`
	Description       *string                    `json:"description,omitempty"`
}

type CustomerResponse struct {
	Data    json.RawMessage `json:"data"`
	Success bool            `json:"success"`
	Errors  []CustomerError `json:"errors,omitempty"`
}

type CustomerError struct {
	Code            json.RawMessage `json:"code,omitempty"`
	Message         string          `json:"message,omitempty"`
	MessageTitle    string          `json:"message_title,omitempty"`
	MessageSeverity string          `json:"message_severity,omitempty"`
}

type GoIDResponse struct {
	Data    json.RawMessage `json:"data"`
	Success bool            `json:"success"`
	Errors  []GoIDError     `json:"errors"`
}

type GoIDError struct {
	Code         string `json:"code"`
	Message      string `json:"message"`
	MessageTitle string `json:"message_title"`
}

type TokenResponse struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token"`
	DeviceToken  string `json:"device_token,omitempty"`
	DBLEnabled   *bool  `json:"dbl_enabled,omitempty"`
}

type GMAEligibilityRequest struct {
	Phone string `json:"phone"`
}

type GMAEligibilityResponse struct {
	Success    bool          `json:"success"`
	HTTPStatus int           `json:"http_status"`
	Errors     []ErrorDetail `json:"errors"`
}

type AuthLoginMethodsRequest struct {
	PhoneNumber               string `json:"phone_number"`
	CountryCode               string `json:"country_code"`
	Email                     string `json:"email"`
	DeviceVerificationTokenID string `json:"device_verification_token_id"`
	ClientID                  string `json:"client_id"`
	ClientSecret              string `json:"client_secret"`
}

type AuthLoginMethodsData struct {
	Methods          []string `json:"methods"`
	DefaultMethod    string   `json:"default_method,omitempty"`
	VerificationID   string   `json:"verification_id"`
	IsMultipleMethod *bool    `json:"is_multiple_method,omitempty"`
}

type AuthLoginMethodsResponse struct {
	Success bool                 `json:"success"`
	Data    AuthLoginMethodsData `json:"data"`
	Errors  []ErrorDetail        `json:"errors,omitempty"`
	Action  *Action              `json:"action,omitempty"`
}

type AuthCvsInitiateRequest struct {
	VerificationID            string  `json:"verification_id"`
	Flow                      string  `json:"flow"`
	VerificationMethod        string  `json:"verification_method"`
	CountryCode               string  `json:"country_code"`
	EmailAddress              *string `json:"email_address"`
	ClientID                  string  `json:"client_id"`
	PhoneNumber               string  `json:"phone_number"`
	ClientSecret              string  `json:"client_secret"`
	IsMultipleMethod          *bool   `json:"is_multiple_method"`
	DeviceVerificationTokenID *string `json:"device_verification_token_id"`
	TwoFAToken                *string `json:"2fa_token,omitempty"`
}

type AuthCvsInitiateData struct {
	OTPToken    string `json:"otp_token,omitempty"`
	ChallengeID string `json:"challenge_id,omitempty"`
	OTPLength   int    `json:"otp_length,omitempty"`
}

type AuthCvsInitiateResponse struct {
	Success bool                `json:"success"`
	Data    AuthCvsInitiateData `json:"data"`
	Errors  []ErrorDetail       `json:"errors,omitempty"`
	Action  *Action             `json:"action,omitempty"`
}

type AuthCvsVerifyRequest struct {
	ClientID           string            `json:"client_id"`
	ClientSecret       string            `json:"client_secret"`
	Flow               string            `json:"flow"`
	VerificationMethod string            `json:"verification_method"`
	VerificationID     string            `json:"verification_id"`
	Data               AuthCvsVerifyData `json:"data"`
}

type AuthCvsVerifyData struct {
	OTP         string  `json:"otp"`
	OTPToken    *string `json:"otp_token,omitempty"`
	ChallengeID *string `json:"challenge_id,omitempty"`
}

type AuthCvsVerifyResponseData struct {
	VerificationToken string `json:"verification_token,omitempty"`
	TwoFAToken        string `json:"2fa_token,omitempty"`
}

type AuthCvsVerifyResponse struct {
	Success bool                      `json:"success"`
	Data    AuthCvsVerifyResponseData `json:"data"`
	Errors  []ErrorDetail             `json:"errors,omitempty"`
	Action  *Action                   `json:"action,omitempty"`
}

type AuthAccountListRequest struct {
	ClientID     string `json:"client_id"`
	ClientSecret string `json:"client_secret"`
}

type AuthAccountListData struct {
	AccountList []struct {
		AccountID string `json:"account_id"`
	} `json:"account_list"`
	OneFAToken string `json:"1fa_token"`
}

type AuthAccountListResponse struct {
	Success bool                `json:"success"`
	Data    AuthAccountListData `json:"data"`
	Errors  []ErrorDetail       `json:"errors,omitempty"`
	Action  *Action             `json:"action,omitempty"`
}

type AuthTokenExchangeRequest struct {
	GrantType    string  `json:"grant_type"`
	AccountID    *string `json:"account_id,omitempty"`
	Token        string  `json:"token"`
	ClientID     string  `json:"client_id"`
	ClientSecret string  `json:"client_secret"`
	ExtUserToken *string `json:"ext_user_token"`
}

type AuthTokenExchangeOptions struct {
	TransactionID     string
	VerificationToken string
}

type AuthTokenExchangeResponse struct {
	Success bool          `json:"success"`
	Data    TokenResponse `json:"data"`
	Errors  []ErrorDetail `json:"errors,omitempty"`
	Action  *Action       `json:"action,omitempty"`
}

type GMAOTPTokenRequest struct {
	OTPToken string `json:"otp_token"`
	OTP      string `json:"otp"`
}

type GMAOTPTokenResponse struct {
	Success bool          `json:"success"`
	Data    TokenResponse `json:"data"`
	Errors  []ErrorDetail `json:"errors,omitempty"`
	Action  *Action       `json:"action,omitempty"`
}

type AuthRefreshTokenResponse struct {
	Data TokenResponse `json:"data"`
}

type OutletRequestOptions struct{ OutletID string }
type CreateQRISOptions struct {
	GrossAmount json.RawMessage
	Label       string
	OutletID    string
}
type PayoutConfirmationOptions struct {
	OutletID   string
	WalletType string
}
type SubmitPayoutOptions struct {
	Amount   int64
	OutletID string
}
type RefundTransactionOptions struct {
	Amount     int64
	RefundID   string
	Reason     string
	MerchantID string
	OutletID   string
}

type GMAQRISRequest struct {
	TransactionDetails struct {
		GrossAmount json.RawMessage `json:"gross_amount"`
	} `json:"transaction_details"`
	QRIS struct {
		DynamicQRISLabel string `json:"dynamic_qris_label"`
	} `json:"qris"`
}

type GMAPayoutRequest struct {
	Amount     int64  `json:"amount"`
	WalletType string `json:"wallet_type"`
}

type GMARefundRequest struct {
	TransactionID string `json:"transaction_id"`
	RefundID      string `json:"refund_id"`
	MerchantID    string `json:"merchant_id"`
	Amount        int64  `json:"amount"`
	Reason        string `json:"reason"`
}

type GopayCustomerRefreshTokenRequest struct {
	ClientID     string `json:"client_id"`
	ClientSecret string `json:"client_secret"`
	ExtUserToken string `json:"ext_user_token"`
	GrantType    string `json:"grant_type"`
	Token        string `json:"token"`
}

type GopayCustomerRefreshTokenResponse struct {
	Data struct {
		AccessToken  string `json:"access_token"`
		RefreshToken string `json:"refresh_token"`
		DeviceToken  string `json:"device_token,omitempty"`
	} `json:"data"`
}

type IdentityTokenRequest struct {
	Metadata       map[string]json.RawMessage `json:"metadata"`
	AdditionalData json.RawMessage            `json:"additionalData"`
}

type IdentityTokenOptions struct{ ClientID string }

type IdentityTokenResponse struct {
	Data struct {
		Action struct {
			Type  string `json:"type"`
			Value struct {
				URL         string `json:"url"`
				Message     string `json:"message"`
				HeadersData struct {
					IdentityToken     string `json:"x-identity-token"`
					ContainerUserType string `json:"container_user_type"`
					UserType          string `json:"user_type"`
				} `json:"headers_data"`
			} `json:"value"`
		} `json:"action"`
	} `json:"data"`
}

type BeneficiaryOptions struct {
	Page                int
	PageSize            int
	HideSelfBeneficiary *bool
	AccountType         *string
	CompanyCode         *string
}

type EarningsOptions struct {
	StartTime string
	EndTime   string
}

type BeneficiaryProfileOptions struct {
	BeneficiaryType   string
	SelectedAccountID *string
	BeneficiaryName   *string
}

type TransferSettingsOptions struct {
	Flow                   string
	DestinationID          string
	DestinationType        string
	DestinationAccountID   string
	DestinationCompanyCode string
	Amount                 int64
	Currency               string
	DisableGiftBanner      bool
	BeneficiaryID          string
	BeneficiaryIDType      string
}

type SourceAccountsOptions struct {
	Intent                string
	Type                  string
	Amount                int64
	Currency              string
	BeneficiaryIdentifier string
	BeneficiaryType       string
	ReceivingMethodID     string
	DestinationType       string
	AccountID             string
	CompanyCode           string
}

type TransferFeeOptions struct {
	SourceMethod       string
	PaymentOptionToken string
	Amount             int64
	Currency           string
	DestinationID      string
	DestinationIDType  string
	AccountID          string
	CompanyCode        string
}

// NormalizeTopupBankCode accepts a bank code or an unmodified VA catalogue token.
// Catalogue tokens contain case-sensitive Base64 JSON, not a transfer bank code.
func NormalizeTopupBankCode(value string) (string, error) {
	value = strings.TrimSpace(value)
	code := value
	if strings.HasPrefix(value, "ey") {
		var decoded []byte
		var err error
		for _, encoding := range []*base64.Encoding{base64.StdEncoding, base64.RawStdEncoding, base64.URLEncoding, base64.RawURLEncoding} {
			decoded, err = encoding.DecodeString(value)
			if err == nil {
				break
			}
		}
		var provider struct {
			Type string `json:"type"`
			Mode string `json:"mode"`
		}
		if err != nil || json.Unmarshal(decoded, &provider) != nil || (provider.Mode != "VA" && provider.Mode != "BILL_PAYMENT") {
			return "", errors.New("invalid VA provider token; pass the original catalogue token or bank code")
		}
		code = provider.Type
	}
	code = strings.ToLower(code)
	if code == "" {
		return "", errors.New("a virtual-account bank code is required")
	}
	for _, r := range code {
		if !(r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '_') {
			return "", errors.New("invalid virtual-account bank code")
		}
	}
	return code, nil
}

// TopupOptions describes a virtual-account top-up to a GoPay recipient.
// Amount is expressed in whole IDR and BankCode identifies the VA channel.
type TopupOptions struct {
	PhoneNumber    string
	Amount         int64
	BankCode       string
	IdempotencyKey string
}

// TopupSettingsOptions selects a virtual-account channel and recipient for
// the top-up settings request.
type TopupSettingsOptions struct {
	DestinationID   string
	DestinationType string
	BankCode        string
	PhoneNumber     string
}

// TopupFeeOptions selects the virtual-account channel and destination for a
// top-up fee request.
type TopupFeeOptions struct {
	DestinationID   string
	DestinationType string
	CompanyCode     string
	BankCode        string
	Amount          int64
}

type TransferSource struct {
	PaymentMethod      string `json:"payment_method"`
	PaymentOptionToken string `json:"payment_option_token"`
}

type TransferDestination struct {
	ID           *string `json:"id,omitempty"`
	IDType       *string `json:"id_type,omitempty"`
	ReceiverID   *string `json:"receiver_id,omitempty"`
	ReceiverType *string `json:"receiver_type,omitempty"`
	AccountID    *string `json:"account_id,omitempty"`
	AccountName  *string `json:"account_name,omitempty"`
	CompanyCode  *string `json:"company_code,omitempty"`
}

type TransferAmount struct {
	Value    int64  `json:"value"`
	Currency string `json:"currency"`
}

type CustomerTransferMetadata struct {
	ReceiverName    *string `json:"receiver_name,omitempty"`
	HermesID        *string `json:"hermes_id,omitempty"`
	PayerMerchantID *string `json:"payer_merchant_id,omitempty"`
}

type CustomerTransferRequest struct {
	Source            TransferSource             `json:"source"`
	Destination       TransferDestination        `json:"destination"`
	Amount            TransferAmount             `json:"amount"`
	Metadata          CustomerTransferMetadata   `json:"metadata"`
	AdditionalDetails map[string]json.RawMessage `json:"additional_details"`
	Description       string                     `json:"description"`
	Challenge         json.RawMessage            `json:"challenge,omitempty"`
}

type CustomerPinTokenRequest struct {
	ChallengeID string `json:"challenge_id"`
	ClientID    string `json:"client_id"`
	PIN         string `json:"pin"`
}

type BeneficiaryBanksOptions struct {
	Type                      string
	ShowWithdrawalBlockStatus *bool
}

type ValidateBankAccountRequest struct {
	BankCode          string
	AccountNumber     string
	VerificationToken string
	OwnerName         string
}

type ValidateGoPayAccountRequest struct{ PhoneNumber string }
type ValidateGPTUAccountRequest struct{ AccountNo string }
type RegisterBankAccountRequest struct{ BankCode, AccountNo, AccountName string }
type VerifyBankAccountRequest struct{ VerificationToken string }

type GoBizLoginRequest struct {
	Email     string `json:"email"`
	LoginType string `json:"login_type"`
	ClientID  string `json:"client_id"`
}

type GoBizPasswordTokenRequest struct {
	ClientID  string `json:"client_id"`
	GrantType string `json:"grant_type"`
	Data      struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	} `json:"data"`
}

type GoBizRefreshTokenRequest struct {
	ClientID  string `json:"client_id"`
	GrantType string `json:"grant_type"`
	Data      struct {
		RefreshToken string `json:"refresh_token"`
	} `json:"data"`
}

type JournalClause struct {
	Field string          `json:"field"`
	Op    string          `json:"op"`
	Value json.RawMessage `json:"value"`
}

type JournalSearchRequest struct {
	From int `json:"from"`
	Size int `json:"size"`
	Sort struct {
		Time struct {
			Order string `json:"order"`
		} `json:"time"`
	} `json:"sort"`
	Query []struct {
		Op      string          `json:"op"`
		Clauses []JournalClause `json:"clauses"`
	} `json:"query"`
}

type JournalSearchResponse struct {
	Success       bool            `json:"success"`
	Total         int             `json:"total"`
	TotalRelation string          `json:"total_relation"`
	Hits          json.RawMessage `json:"hits"`
	Aggregations  json.RawMessage `json:"aggregations"`
}

func (c *GopayClient) emitGMATokenUpdates(previous, current TokenPair) {
	if previous.AccessToken != current.AccessToken {
		c.Ev.Emit(TokenEvent{Name: EventGMAAccessTokenUpdate, Service: "gma", AccessToken: current.AccessToken})
	}
	if previous.RefreshToken != current.RefreshToken {
		c.Ev.Emit(TokenEvent{Name: EventGMARefreshTokenUpdate, Service: "gma", RefreshToken: current.RefreshToken})
	}
	if previous != current {
		c.Ev.Emit(TokenEvent{Name: EventGMATokenUpdate, Service: "gma", AccessToken: current.AccessToken, RefreshToken: current.RefreshToken})
		c.Ev.Emit(TokenEvent{Name: EventClientTokenUpdate, Service: "gma", Tokens: TokenSnapshot{AccessToken: current.AccessToken, RefreshToken: current.RefreshToken}})
	}
}

func (c *GopayClient) emitCustomerTokenUpdates(previous, current GoPayCustomerTokens) {
	if previous.AccessToken != current.AccessToken {
		c.Ev.Emit(TokenEvent{Name: EventGoPayCustomerAccessTokenUpdate, Service: "gopay_customer", AccessToken: current.AccessToken})
	}
	if previous.RefreshToken != current.RefreshToken {
		c.Ev.Emit(TokenEvent{Name: EventGoPayCustomerRefreshTokenUpdate, Service: "gopay_customer", RefreshToken: current.RefreshToken})
	}
	if previous.IdentityToken != current.IdentityToken {
		c.Ev.Emit(TokenEvent{Name: EventGoPayCustomerIdentityTokenUpdate, Service: "gopay_customer", IdentityToken: current.IdentityToken})
	}
	if previous != current {
		c.Ev.Emit(TokenEvent{Name: EventGoPayCustomerTokenUpdate, Service: "gopay_customer", AccessToken: current.AccessToken, RefreshToken: current.RefreshToken, IdentityToken: current.IdentityToken})
		identityToken := current.IdentityToken
		c.Ev.Emit(TokenEvent{Name: EventClientTokenUpdate, Service: "gopay_customer", Tokens: TokenSnapshot{AccessToken: current.AccessToken, RefreshToken: current.RefreshToken, IdentityToken: &identityToken}})
	}
}

func (c *GopayClient) emitGoBizTokenUpdates(previous, current TokenPair) {
	if previous.AccessToken != current.AccessToken {
		c.Ev.Emit(TokenEvent{Name: EventGoBizAccessTokenUpdate, Service: "gobiz", AccessToken: current.AccessToken})
	}
	if previous.RefreshToken != current.RefreshToken {
		c.Ev.Emit(TokenEvent{Name: EventGoBizRefreshTokenUpdate, Service: "gobiz", RefreshToken: current.RefreshToken})
	}
	if previous != current {
		c.Ev.Emit(TokenEvent{Name: EventGoBizTokenUpdate, Service: "gobiz", AccessToken: current.AccessToken, RefreshToken: current.RefreshToken})
		c.Ev.Emit(TokenEvent{Name: EventClientTokenUpdate, Service: "gobiz", Tokens: TokenSnapshot{AccessToken: current.AccessToken, RefreshToken: current.RefreshToken}})
	}
}

func (s *GMAService) CheckMerchantLogin(request GMAEligibilityRequest) (GMAEligibilityResponse, error) {
	var result GMAEligibilityResponse
	body, err := marshalJSON(request)
	if err != nil {
		return result, err
	}
	requestURL := s.client.gmaURL("/api/v2/login/eligibility")
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	httpRequest.Header = s.client.gmaHeaders(http.MethodPost, requestURL, string(body), DefaultOutlet, false)
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	err = decodeResponse(response, http.MethodPost, requestURL, ServiceGMA, &result)
	return result, err
}

func (s *GMAService) GetMerchantLoginOptions(request AuthLoginMethodsRequest, transactionID string) (AuthLoginMethodsResponse, error) {
	var result AuthLoginMethodsResponse
	body, err := marshalJSON(request)
	if err != nil {
		return result, err
	}
	requestURL := s.client.authURL("/goto-auth/login/methods")
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	extra := make(http.Header)
	extra.Set("Transaction-ID", transactionID)
	httpRequest.Header = s.client.authHeaders(http.MethodPost, requestURL, string(body), "1.0.0", extra)
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	err = decodeResponse(response, http.MethodPost, requestURL, ServiceAuth, &result)
	return result, err
}

func (s *GMAService) SendLoginCode(request AuthCvsInitiateRequest, transactionID string) (AuthCvsInitiateResponse, error) {
	var result AuthCvsInitiateResponse
	body, err := marshalJSON(request)
	if err != nil {
		return result, err
	}
	requestURL := s.client.authURL("/cvs/v1/initiate")
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	extra := make(http.Header)
	extra.Set("Authorization", "")
	extra.Set("Transaction-ID", transactionID)
	httpRequest.Header = s.client.authHeaders(http.MethodPost, requestURL, string(body), "1.0.0", extra)
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	err = decodeResponse(response, http.MethodPost, requestURL, ServiceAuth, &result)
	return result, err
}

func (s *GMAService) VerifyLoginCode(request AuthCvsVerifyRequest, transactionID string) (AuthCvsVerifyResponse, error) {
	var result AuthCvsVerifyResponse
	body, err := marshalJSON(request)
	if err != nil {
		return result, err
	}
	requestURL := s.client.authURL("/cvs/v1/verify")
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	extra := make(http.Header)
	extra.Set("Transaction-ID", transactionID)
	httpRequest.Header = s.client.authHeaders(http.MethodPost, requestURL, string(body), "1.0.0", extra)
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	err = decodeResponse(response, http.MethodPost, requestURL, ServiceAuth, &result)
	return result, err
}

func (s *GMAService) ListMerchantAccounts(request AuthAccountListRequest, verificationToken, transactionID string) (AuthAccountListResponse, error) {
	var result AuthAccountListResponse
	body, err := marshalJSON(request)
	if err != nil {
		return result, err
	}
	requestURL := s.client.authURL("/goto-auth/accountlist")
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	extra := make(http.Header)
	extra.Set("Verification-Token", "Bearer "+verificationToken)
	extra.Set("Transaction-ID", transactionID)
	httpRequest.Header = s.client.authHeaders(http.MethodPost, requestURL, string(body), "1.0.0", extra)
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	err = decodeResponse(response, http.MethodPost, requestURL, ServiceAuth, &result)
	return result, err
}

func (s *GMAService) CompleteMerchantSignIn(request AuthTokenExchangeRequest, options AuthTokenExchangeOptions) (AuthTokenExchangeResponse, error) {
	var result AuthTokenExchangeResponse
	body, err := marshalJSON(request)
	if err != nil {
		return result, err
	}
	requestURL := s.client.authURL("/goto-auth/token")
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	extra := make(http.Header)
	extra.Set("Transaction-ID", options.TransactionID)
	if options.VerificationToken != "" {
		extra.Set("Verification-Token", "Bearer "+options.VerificationToken)
	}
	httpRequest.Header = s.client.authHeaders(http.MethodPost, requestURL, string(body), "1.0.0", extra)
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	if err = decodeResponse(response, http.MethodPost, requestURL, ServiceAuth, &result); err != nil {
		return result, err
	}
	previous := s.client.Tokens.GMA
	s.client.Tokens.GMA = TokenPair{AccessToken: result.Data.AccessToken, RefreshToken: result.Data.RefreshToken}
	if result.Data.DeviceToken != "" {
		s.client.device.DeviceToken = result.Data.DeviceToken
	}
	s.client.emitGMATokenUpdates(previous, s.client.Tokens.GMA)
	return result, nil
}

func (s *GMAService) CompleteOTPLogin(request GMAOTPTokenRequest) (GMAOTPTokenResponse, error) {
	var result GMAOTPTokenResponse
	body, err := marshalJSON(request)
	if err != nil {
		return result, err
	}
	requestURL := s.client.gmaURL("/api/auth/token")
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	httpRequest.Header = s.client.gmaHeaders(http.MethodPost, requestURL, string(body), DefaultOutlet, false)
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	if err = decodeResponse(response, http.MethodPost, requestURL, ServiceGMA, &result); err != nil {
		return result, err
	}
	previous := s.client.Tokens.GMA
	s.client.Tokens.GMA = TokenPair{AccessToken: result.Data.AccessToken, RefreshToken: result.Data.RefreshToken}
	if result.Data.DeviceToken != "" {
		s.client.device.DeviceToken = result.Data.DeviceToken
	}
	s.client.emitGMATokenUpdates(previous, s.client.Tokens.GMA)
	return result, nil
}

func (s *GMAService) RefreshMerchantSession() (AuthRefreshTokenResponse, error) {
	var result AuthRefreshTokenResponse
	if s.client.Tokens.GMA.RefreshToken == "" {
		return result, fmt.Errorf("refreshToken is required")
	}
	request := struct {
		GrantType    string `json:"grant_type"`
		Token        string `json:"token"`
		ClientID     string `json:"client_id"`
		ClientSecret string `json:"client_secret"`
		ExtUserToken string `json:"ext_user_token"`
	}{"refresh_token", s.client.Tokens.GMA.RefreshToken, authClientID, authClientSecret, ""}
	body, err := marshalJSON(request)
	if err != nil {
		return result, err
	}
	requestURL := s.client.authURL("/goto-auth/token")
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	httpRequest.Header = s.client.authHeaders(http.MethodPost, requestURL, string(body), "1.2.0", nil)
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	if err = decodeResponse(response, http.MethodPost, requestURL, ServiceAuth, &result); err != nil {
		return result, err
	}
	previous := s.client.Tokens.GMA
	s.client.Tokens.GMA = TokenPair{AccessToken: result.Data.AccessToken, RefreshToken: result.Data.RefreshToken}
	if result.Data.DeviceToken != "" {
		s.client.device.DeviceToken = result.Data.DeviceToken
	}
	s.client.emitGMATokenUpdates(previous, s.client.Tokens.GMA)
	return result, nil
}

func (s *GMAService) GetBusinessProfile(outletIDs ...string) (GMASuccessResponse, error) {
	var result GMASuccessResponse
	if len(outletIDs) > 1 {
		return result, fmt.Errorf("GetBusinessProfile accepts at most one outletID")
	}
	outletID := s.client.outletID
	if len(outletIDs) == 1 {
		outletID = firstNonEmpty(outletIDs[0], s.client.outletID)
	}
	requestAccessToken := s.client.Tokens.GMA.AccessToken
	requestURL := s.client.gmaURL("/api/profile")
	httpRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
	if err != nil {
		return result, err
	}
	httpRequest.Header = s.client.gmaHeaders(http.MethodGet, requestURL, "", outletID, true)
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceGMA, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
		if err != nil {
			return result, err
		}
		retryRequest.Header = s.client.gmaHeaders(http.MethodGet, requestURL, "", outletID, true)
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodGet, requestURL, ServiceGMA, &result)
	return result, err
}

func (s *GMAService) ListBusinessLocations() (GMASuccessResponse, error) {
	var result GMASuccessResponse
	requestURL := s.client.gmaURL("/api/outlets")
	requestAccessToken := s.client.Tokens.GMA.AccessToken
	httpRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
	if err != nil {
		return result, err
	}
	httpRequest.Header = s.client.gmaHeaders(http.MethodGet, requestURL, "", DefaultOutlet, true)
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceGMA, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
		if err != nil {
			return result, err
		}
		retryRequest.Header = s.client.gmaHeaders(http.MethodGet, requestURL, "", DefaultOutlet, true)
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodGet, requestURL, ServiceGMA, &result)
	return result, err
}

func (s *GMAService) CreateQRISPayment(options CreateQRISOptions) (GMASuccessResponse, error) {
	var result GMASuccessResponse
	if len(utf16.Encode([]rune(options.Label))) > 40 {
		return result, fmt.Errorf("label must be a string with at most 40 UTF-16 code units")
	}
	amountText := strings.TrimSpace(string(options.GrossAmount))
	if amountText == "" {
		return result, fmt.Errorf("grossAmount must be an integer from 1 through %d", maxQRISAmount)
	}
	if strings.HasPrefix(amountText, "\"") {
		_ = json.Unmarshal(options.GrossAmount, &amountText)
	}
	amount, err := strconv.ParseInt(amountText, 10, 64)
	if err != nil || amount < 1 || amount > maxQRISAmount || float64(amount) > 9007199254740991 || math.Trunc(float64(amount)) != float64(amount) {
		return result, fmt.Errorf("grossAmount must be an integer from 1 through %d", maxQRISAmount)
	}
	var request GMAQRISRequest
	request.TransactionDetails.GrossAmount = options.GrossAmount
	request.QRIS.DynamicQRISLabel = options.Label
	body, err := marshalJSON(request)
	if err != nil {
		return result, err
	}
	requestURL := s.client.gmaURL("/api/transactions/charge/qris-link")
	requestAccessToken := s.client.Tokens.GMA.AccessToken
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	httpRequest.Header = s.client.gmaHeaders(http.MethodPost, requestURL, string(body), firstNonEmpty(options.OutletID, s.client.outletID), true)
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceGMA, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
		if err != nil {
			return result, err
		}
		retryRequest.Header = s.client.gmaHeaders(http.MethodPost, requestURL, string(body), firstNonEmpty(options.OutletID, s.client.outletID), true)
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodPost, requestURL, ServiceGMA, &result)
	return result, err
}

func (s *GMAService) ReviewPayout(optionValues ...PayoutConfirmationOptions) (GMASuccessResponse, error) {
	var result GMASuccessResponse
	if len(optionValues) > 1 {
		return result, fmt.Errorf("ReviewPayout accepts at most one options value")
	}
	var options PayoutConfirmationOptions
	if len(optionValues) == 1 {
		options = optionValues[0]
	}
	requestURL := appendURLSearchParams(
		s.client.gmaURL("/api/v1/payout-confirm"),
		queryParameter{name: "wallet_type", value: firstNonEmpty(options.WalletType, "qris")},
	)
	requestAccessToken := s.client.Tokens.GMA.AccessToken
	httpRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
	if err != nil {
		return result, err
	}
	httpRequest.Header = s.client.gmaHeaders(http.MethodGet, requestURL, "", firstNonEmpty(options.OutletID, s.client.outletID), true)
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceGMA, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
		if err != nil {
			return result, err
		}
		retryRequest.Header = s.client.gmaHeaders(http.MethodGet, requestURL, "", firstNonEmpty(options.OutletID, s.client.outletID), true)
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodGet, requestURL, ServiceGMA, &result)
	return result, err
}

func (s *GMAService) RequestPayout(options SubmitPayoutOptions) (GMASuccessResponse, error) {
	var result GMASuccessResponse
	if options.Amount <= 0 || options.Amount > 9007199254740991 {
		return result, fmt.Errorf("amount must be a positive safe integer")
	}
	outletID := firstNonEmpty(options.OutletID, s.client.outletID)
	if strings.TrimSpace(outletID) == "" || outletID == DefaultOutlet {
		return result, fmt.Errorf("outletId must identify one outlet")
	}
	body, err := marshalJSON(GMAPayoutRequest{Amount: options.Amount, WalletType: "qris"})
	if err != nil {
		return result, err
	}
	requestURL := s.client.gmaURL("/api/payouts/manual")
	requestAccessToken := s.client.Tokens.GMA.AccessToken
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	httpRequest.Header = s.client.gmaHeaders(http.MethodPost, requestURL, string(body), outletID, true)
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceGMA, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
		if err != nil {
			return result, err
		}
		retryRequest.Header = s.client.gmaHeaders(http.MethodPost, requestURL, string(body), outletID, true)
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodPost, requestURL, ServiceGMA, &result)
	return result, err
}

func (s *GMAService) GetPayoutDetails(payoutID string, optionValues ...OutletRequestOptions) (GMASuccessResponse, error) {
	var result GMASuccessResponse
	if len(optionValues) > 1 {
		return result, fmt.Errorf("GetPayoutDetails accepts at most one options value")
	}
	var options OutletRequestOptions
	if len(optionValues) == 1 {
		options = optionValues[0]
	}
	if strings.TrimSpace(payoutID) == "" {
		return result, fmt.Errorf("payoutId is required")
	}
	requestURL := s.client.gmaURL("/api/v3/histories/payouts/" + encodeURIComponent(payoutID))
	requestAccessToken := s.client.Tokens.GMA.AccessToken
	httpRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
	if err != nil {
		return result, err
	}
	httpRequest.Header = s.client.gmaHeaders(http.MethodGet, requestURL, "", firstNonEmpty(options.OutletID, s.client.outletID), true)
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceGMA, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
		if err != nil {
			return result, err
		}
		retryRequest.Header = s.client.gmaHeaders(http.MethodGet, requestURL, "", firstNonEmpty(options.OutletID, s.client.outletID), true)
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodGet, requestURL, ServiceGMA, &result)
	return result, err
}

func (s *GMAService) CheckPaymentStatus(transactionID string, optionValues ...OutletRequestOptions) (GMASuccessResponse, error) {
	var result GMASuccessResponse
	if len(optionValues) > 1 {
		return result, fmt.Errorf("CheckPaymentStatus accepts at most one options value")
	}
	var options OutletRequestOptions
	if len(optionValues) == 1 {
		options = optionValues[0]
	}
	if strings.TrimSpace(transactionID) == "" {
		return result, fmt.Errorf("transactionId is required")
	}
	requestURL := s.client.gmaURL("/api/transactions/" + encodeURIComponent(transactionID) + "/status")
	requestAccessToken := s.client.Tokens.GMA.AccessToken
	httpRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
	if err != nil {
		return result, err
	}
	httpRequest.Header = s.client.gmaHeaders(http.MethodGet, requestURL, "", firstNonEmpty(options.OutletID, s.client.outletID), true)
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceGMA, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
		if err != nil {
			return result, err
		}
		retryRequest.Header = s.client.gmaHeaders(http.MethodGet, requestURL, "", firstNonEmpty(options.OutletID, s.client.outletID), true)
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodGet, requestURL, ServiceGMA, &result)
	return result, err
}

func (s *GMAService) GetPaymentDetails(transactionID string, optionValues ...OutletRequestOptions) (GMASuccessResponse, error) {
	var result GMASuccessResponse
	if len(optionValues) > 1 {
		return result, fmt.Errorf("GetPaymentDetails accepts at most one options value")
	}
	var options OutletRequestOptions
	if len(optionValues) == 1 {
		options = optionValues[0]
	}
	if strings.TrimSpace(transactionID) == "" {
		return result, fmt.Errorf("transactionId is required")
	}
	requestURL := s.client.gmaURL("/api/v1/unified-histories/transactions/" + encodeURIComponent(transactionID))
	requestAccessToken := s.client.Tokens.GMA.AccessToken
	httpRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
	if err != nil {
		return result, err
	}
	httpRequest.Header = s.client.gmaHeaders(http.MethodGet, requestURL, "", firstNonEmpty(options.OutletID, s.client.outletID), true)
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceGMA, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
		if err != nil {
			return result, err
		}
		retryRequest.Header = s.client.gmaHeaders(http.MethodGet, requestURL, "", firstNonEmpty(options.OutletID, s.client.outletID), true)
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodGet, requestURL, ServiceGMA, &result)
	return result, err
}

func (s *GMAService) RefundPayment(transactionID string, options RefundTransactionOptions) (GMASuccessResponse, error) {
	var result GMASuccessResponse
	if strings.TrimSpace(transactionID) == "" {
		return result, fmt.Errorf("transactionId is required")
	}
	if strings.TrimSpace(options.RefundID) == "" {
		return result, fmt.Errorf("refundId is required")
	}
	if options.Amount <= 0 || options.Amount > 9007199254740991 {
		return result, fmt.Errorf("amount must be a positive safe integer")
	}
	if len(utf16.Encode([]rune(options.Reason))) > 240 {
		return result, fmt.Errorf("reason must not exceed 240 characters")
	}
	merchantID := firstNonEmpty(options.MerchantID, options.OutletID, s.client.outletID)
	if strings.TrimSpace(merchantID) == "" || merchantID == DefaultOutlet {
		return result, fmt.Errorf("merchantId must identify one outlet")
	}
	body, err := marshalJSON(GMARefundRequest{TransactionID: transactionID, RefundID: options.RefundID, MerchantID: merchantID, Amount: options.Amount, Reason: options.Reason})
	if err != nil {
		return result, err
	}
	requestURL := s.client.gmaURL("/api/transactions/refund")
	requestAccessToken := s.client.Tokens.GMA.AccessToken
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	httpRequest.Header = s.client.gmaHeaders(http.MethodPost, requestURL, string(body), firstNonEmpty(options.OutletID, s.client.outletID), true)
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceGMA, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
		if err != nil {
			return result, err
		}
		retryRequest.Header = s.client.gmaHeaders(http.MethodPost, requestURL, string(body), firstNonEmpty(options.OutletID, s.client.outletID), true)
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodPost, requestURL, ServiceGMA, &result)
	return result, err
}

func (s *GMAService) CancelPayment(transactionID string, optionValues ...OutletRequestOptions) (GMASuccessResponse, error) {
	var result GMASuccessResponse
	if len(optionValues) > 1 {
		return result, fmt.Errorf("CancelPayment accepts at most one options value")
	}
	var options OutletRequestOptions
	if len(optionValues) == 1 {
		options = optionValues[0]
	}
	if strings.TrimSpace(transactionID) == "" {
		return result, fmt.Errorf("transactionId is required")
	}
	requestURL := s.client.gmaURL("/api/transactions/" + encodeURIComponent(transactionID) + "/cancel")
	requestAccessToken := s.client.Tokens.GMA.AccessToken
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, nil)
	if err != nil {
		return result, err
	}
	httpRequest.Header = s.client.gmaHeaders(http.MethodPost, requestURL, "", firstNonEmpty(options.OutletID, s.client.outletID), true)
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceGMA, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryRequest, err := http.NewRequest(http.MethodPost, requestURL, nil)
		if err != nil {
			return result, err
		}
		retryRequest.Header = s.client.gmaHeaders(http.MethodPost, requestURL, "", firstNonEmpty(options.OutletID, s.client.outletID), true)
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodPost, requestURL, ServiceGMA, &result)
	return result, err
}

func (s *GMAService) SelectBusinessLocation(outletID string) {
	next := strings.TrimSpace(outletID)
	if next == "" || next == "null" || next == "undefined" {
		next = DefaultOutlet
	}
	s.client.outletID = next
}

func (s *GMAService) UseCredentials(tokens TokenPair) {
	previous := s.client.Tokens.GMA
	s.client.Tokens.GMA = tokens
	s.client.emitGMATokenUpdates(previous, tokens)
}

func (s *GoPayCustomerService) RefreshWalletSession(request GopayCustomerRefreshTokenRequest) (GopayCustomerRefreshTokenResponse, error) {
	var result GopayCustomerRefreshTokenResponse
	body, err := marshalJSON(request)
	if err != nil {
		return result, err
	}
	requestURL := resolveURL(s.client.customerRefreshTokenBaseURL, "/goto-auth/token")
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	extra := make(http.Header)
	extra.Set("X-ClientID", request.ClientID)
	extra.Set("X-ClientSecret", request.ClientSecret)
	httpRequest.Header = s.client.authHeaders(http.MethodPost, requestURL, string(body), "1.2.0", extra)
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	if err = decodeResponse(response, http.MethodPost, requestURL, ServiceCustomerAuth, &result); err != nil {
		return result, err
	}
	if result.Data.AccessToken == "" || result.Data.RefreshToken == "" {
		return result, errors.New("GoPay Customer Web token response omitted access_token or refresh_token")
	}
	previous := s.client.Tokens.GoPayCustomer
	s.client.Tokens.GoPayCustomer.AccessToken = result.Data.AccessToken
	s.client.Tokens.GoPayCustomer.RefreshToken = result.Data.RefreshToken
	if result.Data.DeviceToken != "" {
		s.client.device.DeviceToken = result.Data.DeviceToken
		s.client.device.WebDeviceToken = result.Data.DeviceToken
	}
	s.client.emitCustomerTokenUpdates(previous, s.client.Tokens.GoPayCustomer)
	return result, nil
}

func (s *GoPayCustomerService) ConnectWalletIdentity(request IdentityTokenRequest, optionValues ...IdentityTokenOptions) (IdentityTokenResponse, error) {
	var result IdentityTokenResponse
	if len(optionValues) > 1 {
		return result, fmt.Errorf("ConnectWalletIdentity accepts at most one options value")
	}
	var options IdentityTokenOptions
	if len(optionValues) == 1 {
		options = optionValues[0]
	}
	tokenJSON, exists := request.Metadata["token"]
	if !exists {
		return result, fmt.Errorf("metadata.token is required")
	}
	var token string
	if err := json.Unmarshal(tokenJSON, &token); err != nil {
		return result, fmt.Errorf("metadata.token must be a string: %w", err)
	}
	body, err := marshalJSON(request)
	if err != nil {
		return result, err
	}
	requestURL := resolveURL(s.client.customerIdentityBaseURL, "/v2/identity/token")
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	httpRequest.Header = http.Header{
		"Content-Type": {"application/json"}, "Accept": {"application/json"},
		"Authorization": {"Bearer " + token}, "Client-ID": {firstNonEmpty(options.ClientID, s.client.customerIdentityClientID)},
	}
	requestAccessToken := token
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceGMA, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		updatedRequest := request
		updatedRequest.Metadata = make(map[string]json.RawMessage, len(request.Metadata))
		for key, value := range request.Metadata {
			updatedRequest.Metadata[key] = append(json.RawMessage(nil), value...)
		}
		updatedToken := s.client.Tokens.GMA.AccessToken
		updatedTokenJSON, err := json.Marshal(updatedToken)
		if err != nil {
			return result, err
		}
		updatedRequest.Metadata["token"] = updatedTokenJSON
		updatedBody, err := marshalJSON(updatedRequest)
		if err != nil {
			return result, err
		}
		retryRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(updatedBody))
		if err != nil {
			return result, err
		}
		retryRequest.Header = http.Header{
			"Content-Type": {"application/json"}, "Accept": {"application/json"},
			"Authorization": {"Bearer " + updatedToken}, "Client-ID": {firstNonEmpty(options.ClientID, s.client.customerIdentityClientID)},
		}
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	if err = decodeResponse(response, http.MethodPost, requestURL, ServiceCustomerIdentity, &result); err != nil {
		return result, err
	}
	identityToken := result.Data.Action.Value.HeadersData.IdentityToken
	if identityToken == "" {
		return result, errors.New("GoPay Customer Web identity response omitted x-identity-token")
	}
	previous := s.client.Tokens.GoPayCustomer
	s.client.Tokens.GoPayCustomer.IdentityToken = identityToken
	s.client.emitCustomerTokenUpdates(previous, s.client.Tokens.GoPayCustomer)
	return result, nil
}

func (s *GoPayCustomerService) ListSavedRecipients(optionValues ...BeneficiaryOptions) (CustomerResponse, error) {
	var result CustomerResponse
	if len(optionValues) > 1 {
		return result, fmt.Errorf("ListSavedRecipients accepts at most one options value")
	}
	var options BeneficiaryOptions
	if len(optionValues) == 1 {
		options = optionValues[0]
	}
	page, pageSize := options.Page, options.PageSize
	if page <= 0 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = 10
	}
	query := []queryParameter{
		{name: "page", value: fmt.Sprint(page)},
		{name: "page_size", value: fmt.Sprint(pageSize)},
	}
	if options.HideSelfBeneficiary != nil {
		query = append(query, queryParameter{name: "hide_self_beneficiary", value: fmt.Sprint(*options.HideSelfBeneficiary)})
	}
	if options.AccountType != nil {
		query = append(query, queryParameter{name: "account_type", value: *options.AccountType})
	}
	if options.CompanyCode != nil {
		query = append(query, queryParameter{name: "company_code", value: *options.CompanyCode})
	}
	requestURL := appendURLSearchParams(s.client.customerURL("/v1/transfers/beneficiaries"), query...)
	requestAccessToken := s.client.Tokens.GoPayCustomer.AccessToken
	headers, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", false)
	if err != nil {
		return result, err
	}
	httpRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
	if err != nil {
		return result, err
	}
	httpRequest.Header = headers
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceCustomerWeb, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryHeaders, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", false)
		if err != nil {
			return result, err
		}
		retryRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
		if err != nil {
			return result, err
		}
		retryRequest.Header = retryHeaders
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodGet, requestURL, ServiceCustomerWeb, &result)
	return result, err
}

func (s *GoPayCustomerService) ListRecentRecipients(optionValues ...BeneficiaryOptions) (CustomerResponse, error) {
	var result CustomerResponse
	if len(optionValues) > 1 {
		return result, fmt.Errorf("ListRecentRecipients accepts at most one options value")
	}
	var options BeneficiaryOptions
	if len(optionValues) == 1 {
		options = optionValues[0]
	}
	page, pageSize := options.Page, options.PageSize
	if page <= 0 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = 10
	}
	query := []queryParameter{
		{name: "page", value: fmt.Sprint(page)},
		{name: "page_size", value: fmt.Sprint(pageSize)},
	}
	if options.HideSelfBeneficiary != nil {
		query = append(query, queryParameter{name: "hide_self_beneficiary", value: fmt.Sprint(*options.HideSelfBeneficiary)})
	}
	if options.AccountType != nil {
		query = append(query, queryParameter{name: "account_type", value: *options.AccountType})
	}
	if options.CompanyCode != nil {
		query = append(query, queryParameter{name: "company_code", value: *options.CompanyCode})
	}
	requestURL := appendURLSearchParams(s.client.customerURL("/v1/transfers/beneficiary-history"), query...)
	requestAccessToken := s.client.Tokens.GoPayCustomer.AccessToken
	headers, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", false)
	if err != nil {
		return result, err
	}
	httpRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
	if err != nil {
		return result, err
	}
	httpRequest.Header = headers
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceCustomerWeb, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryHeaders, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", false)
		if err != nil {
			return result, err
		}
		retryRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
		if err != nil {
			return result, err
		}
		retryRequest.Header = retryHeaders
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodGet, requestURL, ServiceCustomerWeb, &result)
	return result, err
}

func (s *GoPayCustomerService) ListEWalletProviders() (CustomerResponse, error) {
	var result CustomerResponse
	requestURL := s.client.customerURL("/v1/transfers/receiving-methods")
	requestAccessToken := s.client.Tokens.GoPayCustomer.AccessToken
	headers, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", false)
	if err != nil {
		return result, err
	}
	httpRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
	if err != nil {
		return result, err
	}
	httpRequest.Header = headers
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceCustomerWeb, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryHeaders, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", false)
		if err != nil {
			return result, err
		}
		retryRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
		if err != nil {
			return result, err
		}
		retryRequest.Header = retryHeaders
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodGet, requestURL, ServiceCustomerWeb, &result)
	return result, err
}

func (s *GoPayCustomerService) GetBusinessEarnings(optionValues ...EarningsOptions) (CustomerResponse, error) {
	var result CustomerResponse
	if len(optionValues) > 1 {
		return result, fmt.Errorf("GetBusinessEarnings accepts at most one options value")
	}
	var options EarningsOptions
	if len(optionValues) == 1 {
		options = optionValues[0]
	}
	query := make([]queryParameter, 0, 2)
	if options.StartTime != "" {
		query = append(query, queryParameter{name: "start_time", value: options.StartTime})
	}
	if options.EndTime != "" {
		query = append(query, queryParameter{name: "end_time", value: options.EndTime})
	}
	requestURL := s.client.customerURL("/api/v1/finance/earning/home")
	if len(query) > 0 {
		requestURL = appendURLSearchParams(requestURL, query...)
	}
	requestAccessToken := s.client.Tokens.GoPayCustomer.AccessToken
	headers, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", true)
	if err != nil {
		return result, err
	}
	httpRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
	if err != nil {
		return result, err
	}
	httpRequest.Header = headers
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceCustomerWeb, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryHeaders, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", true)
		if err != nil {
			return result, err
		}
		retryRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
		if err != nil {
			return result, err
		}
		retryRequest.Header = retryHeaders
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodGet, requestURL, ServiceCustomerWeb, &result)
	return result, err
}

func (s *GoPayCustomerService) GetWalletBalance() (CustomerResponse, error) {
	var result CustomerResponse
	requestURL := s.client.customerURL("/api/v2/finance/balance/home")
	requestAccessToken := s.client.Tokens.GoPayCustomer.AccessToken
	headers, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", false)
	if err != nil {
		return result, err
	}
	httpRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
	if err != nil {
		return result, err
	}
	httpRequest.Header = headers
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceCustomerWeb, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryHeaders, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", false)
		if err != nil {
			return result, err
		}
		retryRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
		if err != nil {
			return result, err
		}
		retryRequest.Header = retryHeaders
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodGet, requestURL, ServiceCustomerWeb, &result)
	return result, err
}

func (s *GoPayCustomerService) FindTransferRecipient(beneficiaryIdentifier string, optionValues ...BeneficiaryProfileOptions) (CustomerResponse, error) {
	var result CustomerResponse
	if len(optionValues) > 1 {
		return result, fmt.Errorf("FindTransferRecipient accepts at most one options value")
	}
	var options BeneficiaryProfileOptions
	if len(optionValues) == 1 {
		options = optionValues[0]
	}
	if strings.TrimSpace(beneficiaryIdentifier) == "" {
		return result, fmt.Errorf("beneficiaryIdentifier is required")
	}
	query := []queryParameter{
		{name: "beneficiary_identifier", value: beneficiaryIdentifier},
		{name: "beneficiary_type", value: firstNonEmpty(options.BeneficiaryType, "BENEFICIARY_ID")},
	}
	if options.SelectedAccountID != nil {
		query = append(query, queryParameter{name: "selected_account_id", value: *options.SelectedAccountID})
	}
	if options.BeneficiaryName != nil {
		query = append(query, queryParameter{name: "beneficiary_name", value: *options.BeneficiaryName})
	}
	requestURL := appendURLSearchParams(s.client.customerURL("/v1/transfers/beneficiary-profile"), query...)
	requestAccessToken := s.client.Tokens.GoPayCustomer.AccessToken
	headers, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", false)
	if err != nil {
		return result, err
	}
	httpRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
	if err != nil {
		return result, err
	}
	httpRequest.Header = headers
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceCustomerWeb, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryHeaders, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", false)
		if err != nil {
			return result, err
		}
		retryRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
		if err != nil {
			return result, err
		}
		retryRequest.Header = retryHeaders
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodGet, requestURL, ServiceCustomerWeb, &result)
	return result, err
}

func (s *GoPayCustomerService) GetTransferOptions(options TransferSettingsOptions) (CustomerResponse, error) {
	var result CustomerResponse
	if options.Amount <= 0 || options.Amount > 9007199254740991 {
		return result, fmt.Errorf("amount must be a positive safe integer")
	}
	direct := options.Flow == "direct_transfer" || options.DestinationType == "DESTINATION_ACCOUNT_ID"
	destinationID, destinationType := options.DestinationID, options.DestinationType
	if direct {
		destinationID = firstNonEmpty(options.DestinationAccountID, options.DestinationID)
		destinationType = firstNonEmpty(options.DestinationCompanyCode, options.DestinationType)
	} else {
		destinationType = firstNonEmpty(options.DestinationType, "RECEIVING_METHOD_ID")
	}
	if strings.TrimSpace(destinationID) == "" {
		return result, fmt.Errorf("destinationId is required")
	}
	if strings.TrimSpace(destinationType) == "" {
		return result, fmt.Errorf("destinationType is required")
	}
	if !direct && strings.TrimSpace(options.BeneficiaryID) == "" {
		return result, fmt.Errorf("beneficiaryId is required")
	}
	flow := firstNonEmpty(options.Flow, map[bool]string{true: "direct_transfer", false: "UMT"}[direct])
	query := []queryParameter{
		{name: "flow", value: flow},
		{name: "dest_id", value: destinationID},
		{name: "dest_type", value: destinationType},
		{name: "amount", value: fmt.Sprint(options.Amount)},
		{name: "currency", value: firstNonEmpty(options.Currency, "IDR")},
		{name: "disable_gift_banner", value: fmt.Sprint(options.DisableGiftBanner)},
	}
	if options.BeneficiaryID != "" {
		query = append(query,
			queryParameter{name: "beneficiary_id", value: options.BeneficiaryID},
			queryParameter{name: "beneficiary_id_type", value: firstNonEmpty(options.BeneficiaryIDType, "BENEFICIARY_ID")},
		)
	}
	requestURL := appendURLSearchParams(s.client.customerURL("/v1/transfers/settings"), query...)
	requestAccessToken := s.client.Tokens.GoPayCustomer.AccessToken
	headers, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", false)
	if err != nil {
		return result, err
	}
	httpRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
	if err != nil {
		return result, err
	}
	httpRequest.Header = headers
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceCustomerWeb, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryHeaders, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", false)
		if err != nil {
			return result, err
		}
		retryRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
		if err != nil {
			return result, err
		}
		retryRequest.Header = retryHeaders
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodGet, requestURL, ServiceCustomerWeb, &result)
	return result, err
}

func (s *GoPayCustomerService) ListTransferFundingSources(options SourceAccountsOptions) (CustomerResponse, error) {
	var result CustomerResponse
	if options.Amount <= 0 || options.Amount > 9007199254740991 {
		return result, fmt.Errorf("amount must be a positive safe integer")
	}
	direct := options.DestinationType == "DESTINATION_ACCOUNT_ID"
	query := []queryParameter{
		{name: "intent", value: firstNonEmpty(options.Intent, "BANK_TRANSFER")},
		{name: "type", value: firstNonEmpty(options.Type, "source")},
		{name: "amount", value: fmt.Sprint(options.Amount)},
		{name: "currency", value: firstNonEmpty(options.Currency, "IDR")},
	}
	if options.BeneficiaryIdentifier != "" {
		query = append(query,
			queryParameter{name: "beneficiary_identifier", value: options.BeneficiaryIdentifier},
			queryParameter{name: "beneficiary_type", value: firstNonEmpty(options.BeneficiaryType, "BENEFICIARY_ID")},
		)
	}
	if direct {
		if strings.TrimSpace(options.AccountID) == "" {
			return result, fmt.Errorf("accountId is required")
		}
		if strings.TrimSpace(options.CompanyCode) == "" {
			return result, fmt.Errorf("companyCode is required")
		}
		query = append(query,
			queryParameter{name: "account_id", value: options.AccountID},
			queryParameter{name: "company_code", value: options.CompanyCode},
		)
	} else {
		if strings.TrimSpace(options.BeneficiaryIdentifier) == "" {
			return result, fmt.Errorf("beneficiaryIdentifier is required")
		}
		if strings.TrimSpace(options.ReceivingMethodID) == "" {
			return result, fmt.Errorf("receivingMethodId is required")
		}
		query = append(query, queryParameter{name: "receiving_method_id", value: options.ReceivingMethodID})
	}
	requestURL := appendURLSearchParams(s.client.customerURL("/v1/transfers/accounts"), query...)
	requestAccessToken := s.client.Tokens.GoPayCustomer.AccessToken
	headers, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", false)
	if err != nil {
		return result, err
	}
	httpRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
	if err != nil {
		return result, err
	}
	httpRequest.Header = headers
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceCustomerWeb, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryHeaders, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", false)
		if err != nil {
			return result, err
		}
		retryRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
		if err != nil {
			return result, err
		}
		retryRequest.Header = retryHeaders
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodGet, requestURL, ServiceCustomerWeb, &result)
	return result, err
}

func (s *GoPayCustomerService) CalculateTransferFee(options TransferFeeOptions) (CustomerResponse, error) {
	var result CustomerResponse
	if strings.TrimSpace(options.PaymentOptionToken) == "" {
		return result, fmt.Errorf("paymentOptionToken is required")
	}
	if strings.TrimSpace(options.DestinationID) == "" {
		return result, fmt.Errorf("destinationId is required")
	}
	if strings.TrimSpace(options.AccountID) == "" {
		return result, fmt.Errorf("accountId is required")
	}
	if options.Amount <= 0 || options.Amount > 9007199254740991 {
		return result, fmt.Errorf("amount must be a positive safe integer")
	}
	requestURL := appendURLSearchParams(
		s.client.customerURL("/v1/transfers/fee"),
		queryParameter{name: "source_method", value: firstNonEmpty(options.SourceMethod, "GOPAY_WALLET")},
		queryParameter{name: "payment_option_token", value: options.PaymentOptionToken},
		queryParameter{name: "amount", value: fmt.Sprint(options.Amount)},
		queryParameter{name: "currency", value: firstNonEmpty(options.Currency, "IDR")},
		queryParameter{name: "destination_id", value: options.DestinationID},
		queryParameter{name: "destination_id_type", value: firstNonEmpty(options.DestinationIDType, "RECEIVING_METHOD_ID")},
		queryParameter{name: "account_id", value: options.AccountID},
		queryParameter{name: "company_code", value: firstNonEmpty(options.CompanyCode, "gopay")},
	)
	requestAccessToken := s.client.Tokens.GoPayCustomer.AccessToken
	headers, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", false)
	if err != nil {
		return result, err
	}
	httpRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
	if err != nil {
		return result, err
	}
	httpRequest.Header = headers
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceCustomerWeb, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryHeaders, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", false)
		if err != nil {
			return result, err
		}
		retryRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
		if err != nil {
			return result, err
		}
		retryRequest.Header = retryHeaders
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodGet, requestURL, ServiceCustomerWeb, &result)
	return result, err
}

func (s *GoPayCustomerService) SendTransfer(request CustomerTransferRequest) (CustomerResponse, error) {
	var result CustomerResponse
	if strings.TrimSpace(request.Source.PaymentMethod) == "" {
		return result, fmt.Errorf("source.payment_method is required")
	}
	if strings.TrimSpace(request.Source.PaymentOptionToken) == "" {
		return result, fmt.Errorf("source.payment_option_token is required")
	}
	if request.Amount.Value <= 0 || request.Amount.Value > 9007199254740991 {
		return result, fmt.Errorf("amount.value must be a positive safe integer")
	}
	request.Amount.Currency = firstNonEmpty(request.Amount.Currency, "IDR")
	if request.AdditionalDetails == nil {
		request.AdditionalDetails = map[string]json.RawMessage{}
	}
	body, err := marshalJSON(request)
	if err != nil {
		return result, err
	}
	requestURL := s.client.customerURL("/v1/transfers")
	requestAccessToken := s.client.Tokens.GoPayCustomer.AccessToken
	headers, err := s.client.customerWebHeaders(http.MethodPost, requestURL, string(body), false)
	if err != nil {
		return result, err
	}
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	httpRequest.Header = headers
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceCustomerWeb, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryHeaders, err := s.client.customerWebHeaders(http.MethodPost, requestURL, string(body), false)
		if err != nil {
			return result, err
		}
		retryRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
		if err != nil {
			return result, err
		}
		retryRequest.Header = retryHeaders
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodPost, requestURL, ServiceCustomerWeb, &result)
	return result, err
}

func (s *GoPayCustomerService) VerifyTransferPIN(request CustomerPinTokenRequest) (CustomerResponse, error) {
	var result CustomerResponse
	if strings.TrimSpace(request.ChallengeID) == "" {
		return result, fmt.Errorf("challenge_id is required")
	}
	if strings.TrimSpace(request.ClientID) == "" {
		return result, fmt.Errorf("client_id is required")
	}
	if strings.TrimSpace(request.PIN) == "" {
		return result, fmt.Errorf("pin is required")
	}
	body, err := marshalJSON(request)
	if err != nil {
		return result, err
	}
	requestURL := s.client.customerURL("/api/v1/users/pin/tokens")
	requestAccessToken := s.client.Tokens.GoPayCustomer.AccessToken
	headers, err := s.client.customerWebHeaders(http.MethodPost, requestURL, string(body), false)
	if err != nil {
		return result, err
	}
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	httpRequest.Header = headers
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceCustomerWeb, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryHeaders, err := s.client.customerWebHeaders(http.MethodPost, requestURL, string(body), false)
		if err != nil {
			return result, err
		}
		retryRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
		if err != nil {
			return result, err
		}
		retryRequest.Header = retryHeaders
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodPost, requestURL, ServiceCustomerWeb, &result)
	return result, err
}

func (s *GoPayCustomerService) ListTransferBanks(optionValues ...BeneficiaryBanksOptions) (CustomerResponse, error) {
	var result CustomerResponse
	if len(optionValues) > 1 {
		return result, fmt.Errorf("ListTransferBanks accepts at most one options value")
	}
	var options BeneficiaryBanksOptions
	if len(optionValues) == 1 {
		options = optionValues[0]
	}
	showBlockStatus := true
	if options.ShowWithdrawalBlockStatus != nil {
		showBlockStatus = *options.ShowWithdrawalBlockStatus
	}
	requestURL := appendURLSearchParams(
		s.client.customerURL("/v1/banks"),
		queryParameter{name: "type", value: firstNonEmpty(options.Type, "transfer")},
		queryParameter{name: "show_withdrawal_block_status", value: fmt.Sprint(showBlockStatus)},
	)
	requestAccessToken := s.client.Tokens.GoPayCustomer.AccessToken
	headers, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", false)
	if err != nil {
		return result, err
	}
	httpRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
	if err != nil {
		return result, err
	}
	httpRequest.Header = headers
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceCustomerWeb, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryHeaders, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", false)
		if err != nil {
			return result, err
		}
		retryRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
		if err != nil {
			return result, err
		}
		retryRequest.Header = retryHeaders
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodGet, requestURL, ServiceCustomerWeb, &result)
	return result, err
}

func (s *GoPayCustomerService) VerifyBankRecipient(request ValidateBankAccountRequest) (CustomerResponse, error) {
	var result CustomerResponse
	if strings.TrimSpace(request.BankCode) == "" {
		return result, fmt.Errorf("bankCode is required")
	}
	if strings.TrimSpace(request.AccountNumber) == "" {
		return result, fmt.Errorf("accountNumber is required")
	}
	query := []queryParameter{
		{name: "bank_code", value: request.BankCode},
		{name: "account_number", value: request.AccountNumber},
	}
	if request.VerificationToken != "" {
		query = append(query, queryParameter{name: "verification_token", value: request.VerificationToken})
	}
	if request.OwnerName != "" {
		query = append(query, queryParameter{name: "owner_name", value: request.OwnerName})
	}
	requestURL := appendURLSearchParams(s.client.customerURL("/v1/bank-accounts/validate"), query...)
	requestAccessToken := s.client.Tokens.GoPayCustomer.AccessToken
	headers, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", false)
	if err != nil {
		return result, err
	}
	httpRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
	if err != nil {
		return result, err
	}
	httpRequest.Header = headers
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceCustomerWeb, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryHeaders, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", false)
		if err != nil {
			return result, err
		}
		retryRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
		if err != nil {
			return result, err
		}
		retryRequest.Header = retryHeaders
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodGet, requestURL, ServiceCustomerWeb, &result)
	return result, err
}

func (s *GoPayCustomerService) FindGoPayRecipient(request ValidateGoPayAccountRequest) (CustomerResponse, error) {
	var result CustomerResponse
	if strings.TrimSpace(request.PhoneNumber) == "" {
		return result, fmt.Errorf("phoneNumber is required")
	}
	digits := strings.Map(func(value rune) rune {
		if value >= '0' && value <= '9' {
			return value
		}
		return -1
	}, request.PhoneNumber)
	if len(digits) < 8 || len(digits) > 15 {
		return result, fmt.Errorf("accountNo must be an Indonesian mobile number")
	}
	phoneNumber := digits
	if strings.HasPrefix(digits, "62") {
		phoneNumber = "+" + digits
	} else if strings.HasPrefix(digits, "0") {
		phoneNumber = "+62" + digits[1:]
	} else {
		phoneNumber = "+62" + digits
	}
	requestURL := appendURLSearchParams(
		s.client.customerURL("/v1/users/p2p-profile"),
		queryParameter{name: "phone_number", value: phoneNumber},
	)
	requestAccessToken := s.client.Tokens.GoPayCustomer.AccessToken
	headers, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", false)
	if err != nil {
		return result, err
	}
	httpRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
	if err != nil {
		return result, err
	}
	httpRequest.Header = headers
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceCustomerWeb, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryHeaders, err := s.client.customerWebHeaders(http.MethodGet, requestURL, "", false)
		if err != nil {
			return result, err
		}
		retryRequest, err := http.NewRequest(http.MethodGet, requestURL, nil)
		if err != nil {
			return result, err
		}
		retryRequest.Header = retryHeaders
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodGet, requestURL, ServiceCustomerWeb, &result)
	return result, err
}

// refreshExpiredTopupIdentity uses the JWT expiry only to schedule renewal.
// The provider remains responsible for validating the identity token.
func (s *GoPayCustomerService) refreshExpiredTopupIdentity() error {
	parts := strings.Split(s.client.Tokens.GoPayCustomer.IdentityToken, ".")
	if len(parts) != 3 {
		return nil
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil
	}
	var claims struct {
		ExpiresAt int64 `json:"exp"`
	}
	if json.Unmarshal(payload, &claims) != nil || claims.ExpiresAt == 0 || time.Now().Unix() < claims.ExpiresAt {
		return nil
	}
	merchantToken := s.client.Tokens.GMA.AccessToken
	if merchantToken == "" {
		return errors.New("GoPay Merchant access token is required to renew the expired GoPay Customer Web identity")
	}
	tokenJSON, err := json.Marshal(merchantToken)
	if err != nil {
		return err
	}
	_, err = s.ConnectWalletIdentity(IdentityTokenRequest{
		Metadata:       map[string]json.RawMessage{"token": tokenJSON},
		AdditionalData: json.RawMessage("null"),
	})
	return err
}

// requestTopupCustomer sends a top-up request with the existing GoPay
// Customer Web header and session-refresh behavior. Top-up routes that use the
// customer.gopayapi.com host pass their complete URL to this helper.
func (s *GoPayCustomerService) requestTopupCustomer(method, requestURL, body, idempotencyKey string) (CustomerResponse, error) {
	var result CustomerResponse
	requestAccessToken := s.client.Tokens.GoPayCustomer.AccessToken
	if requestAccessToken != "" {
		if err := s.refreshExpiredTopupIdentity(); err != nil {
			return result, err
		}
	}
	newRequest := func() (*http.Request, error) {
		var requestBody io.Reader
		if body != "" {
			requestBody = strings.NewReader(body)
		}
		request, err := http.NewRequest(method, requestURL, requestBody)
		if err != nil {
			return nil, err
		}
		headers, err := s.client.customerWebHeaders(method, requestURL, body, false)
		if err != nil {
			return nil, err
		}
		if idempotencyKey != "" {
			headers.Set("Idempotency-Key", idempotencyKey)
		}
		request.Header = headers
		return request, nil
	}
	request, err := newRequest()
	if err != nil {
		return result, err
	}
	response, err := s.client.httpClient.Do(request)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceCustomerWeb, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		request, err = newRequest()
		if err != nil {
			return result, err
		}
		response, err = s.client.httpClient.Do(request)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, method, requestURL, ServiceCustomerWeb, &result)
	return result, err
}

// ListTopupChannels returns the VA provider catalogue from Customer Web.
// Use ListTopupFundingSources for a specific recipient and amount.
func (s *GoPayCustomerService) ListTopupChannels() (CustomerResponse, error) {
	requestURL := s.client.customerURL("/v1/customer/payment-options/va-providers")
	result, err := s.requestTopupCustomer(http.MethodGet, requestURL, "", "")
	var apiError *GMAAPIError
	if !errors.As(err, &apiError) || apiError.Service != ServiceCustomerWeb || apiError.URL != requestURL {
		return result, err
	}
	switch apiError.Status {
	case http.StatusInternalServerError:
		if string(apiError.Code) != `"GoPay-900"` {
			return result, err
		}
	case http.StatusBadGateway, http.StatusServiceUnavailable, http.StatusGatewayTimeout:
	default:
		return result, err
	}
	time.Sleep(time.Second)
	return s.requestTopupCustomer(http.MethodGet, requestURL, "", "")
}

// FindTopupRecipient resolves the phone number through the existing GoPay
// Customer recipient lookup and preserves its complete response data.
func (s *GoPayCustomerService) FindTopupRecipient(phoneNumber string) (CustomerResponse, error) {
	return s.FindGoPayRecipient(ValidateGoPayAccountRequest{PhoneNumber: phoneNumber})
}

type topupDestination struct {
	ID          string `json:"id"`
	IDType      string `json:"id_type"`
	AccountID   string `json:"account_id"`
	CompanyCode string `json:"company_code"`
	Intent      string `json:"intent"`
}

func (s *GoPayCustomerService) findTopupDestination(phoneNumber string) (topupDestination, error) {
	var profile struct {
		PreferredDestination topupDestination `json:"preferred_destination"`
	}
	digits := strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' {
			return r
		}
		return -1
	}, phoneNumber)
	local := "0" + strings.TrimPrefix(strings.TrimPrefix(digits, "62"), "0")
	if len(digits) < 8 || len(digits) > 15 {
		return profile.PreferredDestination, errors.New("phoneNumber must be an Indonesian mobile number")
	}
	company := "gopay"
	response, err := s.FindTransferRecipient(local, BeneficiaryProfileOptions{
		BeneficiaryType: "BENEFICIARY_PHONE_NO", BeneficiaryName: &company,
	})
	if err != nil {
		return profile.PreferredDestination, err
	}
	if !response.Success {
		return profile.PreferredDestination, errors.New("top-up beneficiary profile was not successful")
	}
	if err := json.Unmarshal(response.Data, &profile); err != nil {
		return profile.PreferredDestination, fmt.Errorf("decode top-up beneficiary profile: %w", err)
	}
	destination := profile.PreferredDestination
	if destination.Intent != "CUSTOMER_TOPUP" || destination.ID == "" || destination.IDType == "" ||
		destination.AccountID == "" || destination.CompanyCode == "" {
		return destination, errors.New("beneficiary profile did not provide a GoPay top-up destination")
	}
	return destination, nil
}

// ListTopupFundingSources returns the Customer Web payment methods for a
// specific top-up recipient and amount.
func (s *GoPayCustomerService) ListTopupFundingSources(phoneNumber string, amount int64) (CustomerResponse, error) {
	if amount <= 0 || amount > 9007199254740991 {
		return CustomerResponse{}, errors.New("amount must be a positive whole IDR value")
	}
	destination, err := s.findTopupDestination(phoneNumber)
	if err != nil {
		return CustomerResponse{}, err
	}
	return s.ListTransferFundingSources(SourceAccountsOptions{
		Intent: destination.Intent, Amount: amount, DestinationType: "DESTINATION_ACCOUNT_ID",
		AccountID: destination.AccountID, CompanyCode: destination.CompanyCode,
	})
}

// GetTopupSettings returns provider-defined transfer limits and settings for
// the selected virtual-account channel and recipient.
func (s *GoPayCustomerService) GetTopupSettings(options TopupSettingsOptions) (CustomerResponse, error) {
	if strings.TrimSpace(options.DestinationID) == "" {
		return CustomerResponse{}, fmt.Errorf("destinationId is required")
	}
	if strings.TrimSpace(options.DestinationType) == "" {
		return CustomerResponse{}, fmt.Errorf("destinationType is required")
	}
	if strings.TrimSpace(options.BankCode) == "" {
		return CustomerResponse{}, fmt.Errorf("bankCode is required")
	}
	if strings.TrimSpace(options.PhoneNumber) == "" {
		return CustomerResponse{}, fmt.Errorf("phoneNumber is required")
	}
	bankCode, err := NormalizeTopupBankCode(options.BankCode)
	if err != nil {
		return CustomerResponse{}, err
	}
	requestURL := appendURLSearchParams(
		s.client.customerURL("/v1/transfers/settings"),
		queryParameter{name: "flow", value: "UMT"},
		queryParameter{name: "dest_id", value: options.DestinationID},
		queryParameter{name: "dest_type", value: options.DestinationType},
		queryParameter{name: "src_method", value: "VIRTUAL_ACCOUNT"},
		queryParameter{name: "src_token", value: bankCode},
		queryParameter{name: "beneficiary_id", value: options.PhoneNumber},
		queryParameter{name: "beneficiary_id_type", value: "PHONE_NUMBER"},
		queryParameter{name: "disable_gift_banner", value: "false"},
	)
	return s.requestTopupCustomer(http.MethodGet, requestURL, "", "")
}

// GetTopupFee returns the provider-defined fee response for a virtual-account
// top-up.
func (s *GoPayCustomerService) GetTopupFee(options TopupFeeOptions) (CustomerResponse, error) {
	if strings.TrimSpace(options.DestinationID) == "" {
		return CustomerResponse{}, fmt.Errorf("destinationId is required")
	}
	if strings.TrimSpace(options.DestinationType) == "" {
		return CustomerResponse{}, fmt.Errorf("destinationType is required")
	}
	if strings.TrimSpace(options.BankCode) == "" {
		return CustomerResponse{}, fmt.Errorf("bankCode is required")
	}
	if strings.TrimSpace(options.CompanyCode) == "" {
		return CustomerResponse{}, fmt.Errorf("companyCode is required")
	}
	if options.Amount <= 0 || options.Amount > 9007199254740991 {
		return CustomerResponse{}, fmt.Errorf("amount must be a positive safe integer")
	}
	bankCode, err := NormalizeTopupBankCode(options.BankCode)
	if err != nil {
		return CustomerResponse{}, err
	}
	requestURL := appendURLSearchParams(
		s.client.customerURL("/v1/transfers/fee"),
		queryParameter{name: "source_method", value: "VIRTUAL_ACCOUNT"},
		queryParameter{name: "payment_option_token", value: bankCode},
		queryParameter{name: "destination_id", value: options.DestinationID},
		queryParameter{name: "destination_id_type", value: options.DestinationType},
		queryParameter{name: "company_code", value: options.CompanyCode},
		queryParameter{name: "amount", value: strconv.FormatInt(options.Amount, 10)},
		queryParameter{name: "currency", value: "IDR"},
	)
	return s.requestTopupCustomer(http.MethodGet, requestURL, "", "")
}

// CreateTopup resolves the recipient and top-up destination, checks limits
// and fees, and creates the VA order through Customer Web. The response keeps
// all provider data in json.RawMessage.
func (s *GoPayCustomerService) CreateTopup(options TopupOptions) (CustomerResponse, error) {
	var empty CustomerResponse
	if options.Amount <= 0 || options.Amount > 9007199254740991 {
		return empty, fmt.Errorf("amount must be a positive whole IDR value")
	}
	bankCode, err := NormalizeTopupBankCode(options.BankCode)
	if err != nil {
		return empty, err
	}

	recipient, err := s.FindTopupRecipient(options.PhoneNumber)
	if err != nil {
		return empty, err
	}
	if !recipient.Success {
		return empty, fmt.Errorf("top-up recipient lookup was not successful")
	}
	var recipientData struct {
		Name        *string `json:"name"`
		KYCName     *string `json:"kyc_name"`
		PhoneNumber *string `json:"phone_number"`
	}
	if err := json.Unmarshal(recipient.Data, &recipientData); err != nil {
		return empty, fmt.Errorf("decode top-up recipient data: %w", err)
	}
	if recipientData.Name == nil || recipientData.KYCName == nil || recipientData.PhoneNumber == nil {
		return empty, fmt.Errorf("top-up recipient response omitted required name or phone_number fields")
	}
	recipientName := *recipientData.Name
	if strings.TrimSpace(recipientName) == "" {
		recipientName = *recipientData.KYCName
	}
	beneficiaryID := strings.Map(func(value rune) rune {
		if value >= '0' && value <= '9' {
			return value
		}
		return -1
	}, *recipientData.PhoneNumber)
	if strings.TrimSpace(recipientName) == "" || beneficiaryID == "" {
		return empty, fmt.Errorf("top-up recipient response omitted name or phone_number")
	}

	destination, err := s.findTopupDestination(*recipientData.PhoneNumber)
	if err != nil {
		return empty, err
	}

	settings, err := s.GetTopupSettings(TopupSettingsOptions{
		DestinationID: destination.ID, DestinationType: destination.IDType,
		BankCode: bankCode, PhoneNumber: beneficiaryID,
	})
	if err != nil {
		return empty, err
	}
	if !settings.Success {
		return empty, fmt.Errorf("top-up settings request was not successful")
	}
	var settingsData struct {
		AmountLimit struct {
			MinAmount struct {
				Value float64 `json:"value"`
			} `json:"min_amount"`
			MaxAmount struct {
				Value float64 `json:"value"`
			} `json:"max_amount"`
		} `json:"amount_limit"`
	}
	if err := json.Unmarshal(settings.Data, &settingsData); err != nil {
		return empty, fmt.Errorf("decode top-up settings data: %w", err)
	}
	minimum, maximum := settingsData.AmountLimit.MinAmount.Value, settingsData.AmountLimit.MaxAmount.Value
	if minimum <= 0 || maximum <= 0 {
		return empty, fmt.Errorf("top-up settings amount limits must be positive")
	}
	if float64(options.Amount) < minimum || float64(options.Amount) > maximum {
		return empty, fmt.Errorf("amount must be between IDR %g and IDR %g", minimum, maximum)
	}
	fee, err := s.GetTopupFee(TopupFeeOptions{
		DestinationID: destination.ID, DestinationType: destination.IDType,
		CompanyCode: destination.CompanyCode, BankCode: bankCode, Amount: options.Amount,
	})
	if err != nil {
		return empty, err
	}
	if !fee.Success {
		return empty, fmt.Errorf("top-up fee request was not successful")
	}

	receiverName := recipientName
	receiverType := "PHONE_NUMBER"
	deviceInfo, _ := json.Marshal(s.client.uniqueID + "||" + topupWebviewAgent + "||")
	body, err := marshalJSON(struct {
		Source            TransferSource             `json:"source"`
		Destination       TransferDestination        `json:"destination"`
		Amount            TransferAmount             `json:"amount"`
		Metadata          CustomerTransferMetadata   `json:"metadata"`
		AdditionalDetails map[string]json.RawMessage `json:"additional_details"`
	}{
		Source: TransferSource{PaymentMethod: "VIRTUAL_ACCOUNT", PaymentOptionToken: bankCode},
		Destination: TransferDestination{
			ID: &destination.ID, IDType: &destination.IDType,
			ReceiverID: &beneficiaryID, ReceiverType: &receiverType,
		},
		Amount:            TransferAmount{Value: options.Amount, Currency: "IDR"},
		Metadata:          CustomerTransferMetadata{ReceiverName: &receiverName},
		AdditionalDetails: map[string]json.RawMessage{"device_info": deviceInfo},
	})
	if err != nil {
		return empty, err
	}
	idempotencyKey := strings.TrimSpace(options.IdempotencyKey)
	if idempotencyKey == "" {
		idempotencyKey = randomUUID()
	}
	requestURL := s.client.customerURL("/v1/transfers")
	return s.requestTopupCustomer(http.MethodPost, requestURL, string(body), idempotencyKey)
}

// GetTopupOrderStatus returns provider-defined details and payment
// instructions for a top-up payment ID.
func (s *GoPayCustomerService) GetTopupOrderStatus(paymentID string) (CustomerResponse, error) {
	paymentID = strings.TrimSpace(paymentID)
	if paymentID == "" {
		return CustomerResponse{}, fmt.Errorf("paymentID is required")
	}
	requestURL := appendURLSearchParams(
		s.client.customerURL("/v2/users/order-history/"+encodeURIComponent(paymentID)+"/details"),
		queryParameter{name: "country_code", value: "ID"},
	)
	return s.requestTopupCustomer(http.MethodGet, requestURL, "", "")
}

// WaitTopupOrderStatus retries the order-details lookup when the provider
// briefly returns GoPay-14001 immediately after a successful VA creation.
// It makes at most three requests, three seconds apart (six seconds total).
func (s *GoPayCustomerService) WaitTopupOrderStatus(paymentID string) (CustomerResponse, error) {
	var result CustomerResponse
	for attempt := 1; attempt <= 3; attempt++ {
		response, err := s.GetTopupOrderStatus(paymentID)
		if err == nil {
			return response, nil
		}
		result = response
		var apiError *GMAAPIError
		if !errors.As(err, &apiError) || apiError.Status != http.StatusNotFound ||
			string(apiError.Code) != `"GoPay-14001"` || attempt == 3 {
			return result, err
		}
		time.Sleep(3 * time.Second)
	}
	return result, errors.New("top-up order details did not become available")
}

func (s *GMAService) ValidateGoPaySavingsAccount(request ValidateGPTUAccountRequest) (GMARawResponse, error) {
	var result GMARawResponse
	if strings.TrimSpace(request.AccountNo) == "" {
		return result, fmt.Errorf("accountNo is required")
	}
	body, err := marshalJSON(struct {
		AccountNo string `json:"account_no"`
	}{request.AccountNo})
	if err != nil {
		return result, err
	}
	requestURL := s.client.gmaURL("/api/bank-accounts/validate-gptu")
	requestAccessToken := s.client.Tokens.GMA.AccessToken
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	httpRequest.Header = s.client.gmaHeaders(http.MethodPost, requestURL, string(body), s.client.outletID, true)
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceGMA, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
		if err != nil {
			return result, err
		}
		retryRequest.Header = s.client.gmaHeaders(http.MethodPost, requestURL, string(body), s.client.outletID, true)
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodPost, requestURL, ServiceGMA, &result)
	return result, err
}

func (s *GMAService) AddPayoutBankAccount(request RegisterBankAccountRequest) (GMARawResponse, error) {
	var result GMARawResponse
	if strings.TrimSpace(request.BankCode) == "" {
		return result, fmt.Errorf("bankCode is required")
	}
	if strings.TrimSpace(request.AccountNo) == "" {
		return result, fmt.Errorf("accountNo is required")
	}
	if strings.TrimSpace(request.AccountName) == "" {
		return result, fmt.Errorf("accountName is required")
	}
	body, err := marshalJSON(struct {
		BankCode    string `json:"bank_code"`
		AccountNo   string `json:"account_no"`
		AccountName string `json:"account_name"`
	}{request.BankCode, request.AccountNo, request.AccountName})
	if err != nil {
		return result, err
	}
	requestURL := s.client.gmaURL("/api/v2/bank-accounts/register")
	requestAccessToken := s.client.Tokens.GMA.AccessToken
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	httpRequest.Header = s.client.gmaHeaders(http.MethodPost, requestURL, string(body), s.client.outletID, true)
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceGMA, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
		if err != nil {
			return result, err
		}
		retryRequest.Header = s.client.gmaHeaders(http.MethodPost, requestURL, string(body), s.client.outletID, true)
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodPost, requestURL, ServiceGMA, &result)
	return result, err
}

func (s *GMAService) ConfirmPayoutBankAccount(request VerifyBankAccountRequest) (GMARawResponse, error) {
	var result GMARawResponse
	if strings.TrimSpace(request.VerificationToken) == "" {
		return result, fmt.Errorf("verificationToken is required")
	}
	body, err := marshalJSON(struct {
		VerificationToken string `json:"verification_token"`
	}{request.VerificationToken})
	if err != nil {
		return result, err
	}
	requestURL := s.client.gmaURL("/api/v2/bank-accounts/verify")
	requestAccessToken := s.client.Tokens.GMA.AccessToken
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	httpRequest.Header = s.client.gmaHeaders(http.MethodPost, requestURL, string(body), s.client.outletID, true)
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceGMA, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
		if err != nil {
			return result, err
		}
		retryRequest.Header = s.client.gmaHeaders(http.MethodPost, requestURL, string(body), s.client.outletID, true)
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodPost, requestURL, ServiceGMA, &result)
	return result, err
}

func (s *GoPayCustomerService) UseCredentials(tokens GoPayCustomerTokenUpdate) {
	previous := s.client.Tokens.GoPayCustomer
	s.client.Tokens.GoPayCustomer.AccessToken = tokens.AccessToken
	s.client.Tokens.GoPayCustomer.RefreshToken = tokens.RefreshToken
	if tokens.IdentityToken != nil {
		s.client.Tokens.GoPayCustomer.IdentityToken = *tokens.IdentityToken
	}
	s.client.emitCustomerTokenUpdates(previous, s.client.Tokens.GoPayCustomer)
}

func (s *GoBizWebService) StartSignIn(email string) (GoIDResponse, error) {
	var result GoIDResponse
	if strings.TrimSpace(email) == "" {
		return result, fmt.Errorf("email is required")
	}
	request := GoBizLoginRequest{Email: email, LoginType: "password", ClientID: "go-biz-web-new"}
	body, err := marshalJSON(request)
	if err != nil {
		return result, err
	}
	requestURL := s.client.goBizURL("/goid/login/request")
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	httpRequest.Header = s.client.goBizHeaders("login", "", string(body))
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	err = decodeResponse(response, http.MethodPost, requestURL, ServiceGoBiz, &result)
	return result, err
}

func (s *GoBizWebService) SignIn(email, password string) (TokenResponse, error) {
	var result TokenResponse
	if strings.TrimSpace(email) == "" {
		return result, fmt.Errorf("email is required")
	}
	if strings.TrimSpace(password) == "" {
		return result, fmt.Errorf("password is required")
	}
	request := GoBizPasswordTokenRequest{ClientID: "go-biz-web-new", GrantType: "password"}
	request.Data.Email = email
	request.Data.Password = password
	body, err := marshalJSON(request)
	if err != nil {
		return result, err
	}
	requestURL := s.client.goBizURL("/goid/token")
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	httpRequest.Header = s.client.goBizHeaders("token", "", string(body))
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	if err = decodeResponse(response, http.MethodPost, requestURL, ServiceGoBiz, &result); err != nil {
		return result, err
	}
	previous := s.client.Tokens.GoBizWeb
	s.client.Tokens.GoBizWeb = TokenPair{AccessToken: result.AccessToken, RefreshToken: result.RefreshToken}
	s.client.emitGoBizTokenUpdates(previous, s.client.Tokens.GoBizWeb)
	return result, nil
}

func (s *GoBizWebService) RefreshSession() (TokenResponse, error) {
	var result TokenResponse
	if s.client.Tokens.GoBizWeb.RefreshToken == "" {
		return result, fmt.Errorf("GoBiz Web refresh credential is required")
	}
	request := GoBizRefreshTokenRequest{ClientID: "go-biz-web-new", GrantType: "refresh_token"}
	request.Data.RefreshToken = s.client.Tokens.GoBizWeb.RefreshToken
	body, err := marshalJSON(request)
	if err != nil {
		return result, err
	}
	requestURL := s.client.goBizURL("/goid/token")
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	httpRequest.Header = s.client.goBizHeaders("token", "", string(body))
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	if err = decodeResponse(response, http.MethodPost, requestURL, ServiceGoBiz, &result); err != nil {
		return result, err
	}
	previous := s.client.Tokens.GoBizWeb
	s.client.Tokens.GoBizWeb = TokenPair{AccessToken: result.AccessToken, RefreshToken: result.RefreshToken}
	s.client.emitGoBizTokenUpdates(previous, s.client.Tokens.GoBizWeb)
	return result, nil
}

func (s *GoBizWebService) SearchBusinessActivity(request JournalSearchRequest) (JournalSearchResponse, error) {
	var result JournalSearchResponse
	body, err := marshalJSON(request)
	if err != nil {
		return result, err
	}
	requestURL := s.client.goBizURL("/journals/search")
	requestAccessToken := s.client.Tokens.GoBizWeb.AccessToken
	httpRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
	if err != nil {
		return result, err
	}
	httpRequest.Header = s.client.goBizHeaders("journals", s.client.Tokens.GoBizWeb.AccessToken, string(body))
	response, err := s.client.httpClient.Do(httpRequest)
	if err != nil {
		return result, err
	}
	retry, refreshErr := s.client.refreshExpiredSession(response, ServiceGoBiz, requestAccessToken)
	if refreshErr != nil {
		return result, refreshErr
	}
	if retry {
		retryRequest, err := http.NewRequest(http.MethodPost, requestURL, bytes.NewReader(body))
		if err != nil {
			return result, err
		}
		retryRequest.Header = s.client.goBizHeaders("journals", s.client.Tokens.GoBizWeb.AccessToken, string(body))
		response, err = s.client.httpClient.Do(retryRequest)
		if err != nil {
			return result, err
		}
	}
	err = decodeResponse(response, http.MethodPost, requestURL, ServiceGoBiz, &result)
	return result, err
}

func (s *GoBizWebService) UseCredentials(tokens TokenPair) {
	previous := s.client.Tokens.GoBizWeb
	s.client.Tokens.GoBizWeb = tokens
	s.client.emitGoBizTokenUpdates(previous, tokens)
}
