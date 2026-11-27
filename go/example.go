package main

import (
	"bytes"
	"compress/gzip"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode"
	"unicode/utf8"

	sdk "example.com/gma-api-sdk/gma"
)

const (
	demoAuthClientID     = "gopay:gopay-merchant:mobile"
	demoAuthClientSecret = "BnJ7nRdpAQsnfRU0PzlyXpGWKvpK16"
	ansiReset            = "\x1b[0m"
	ansiBold             = "\x1b[1m"
	ansiCyan             = "\x1b[36m"
	ansiGreen            = "\x1b[32m"
	ansiYellow           = "\x1b[33m"
	ansiRed              = "\x1b[31m"
	ansiBlue             = "\x1b[34m"
	ansiMagenta          = "\x1b[38;2;199;146;234m"
	ansiDim              = "\x1b[2m"
	ansiInfo             = "\x1b[38;2;108;182;255m"
	ansiJSONDim          = "\x1b[38;2;122;134;150m"
	ansiJSONString       = "\x1b[38;2;165;214;167m"
	ansiOrange           = "\x1b[38;2;255;166;87m"
	ansiAccent2          = "\x1b[38;2;92;225;198m"
	ansiFaint            = "\x1b[38;2;74;85;101m"
)

type demoSession struct {
	Tokens            sdk.ClientTokens `json:"tokens"`
	OutletID          string           `json:"outletId"`
	SessionID         string           `json:"sessionId"`
	UniqueID          string           `json:"uniqueId"`
	DeviceToken       string           `json:"deviceToken"`
	NativeDeviceToken string           `json:"nativeDeviceToken"`
	WebDeviceToken    string           `json:"webDeviceToken"`
}

type httpMessage struct {
	Method  string      `json:"method,omitempty"`
	URL     string      `json:"url,omitempty"`
	Headers http.Header `json:"headers,omitempty"`
	Body    string      `json:"body,omitempty"`
}

type httpResponse struct {
	Status     int         `json:"status"`
	StatusText string      `json:"statusText"`
	Headers    http.Header `json:"headers,omitempty"`
	Body       string      `json:"body,omitempty"`
}

type httpExchange struct {
	ID         int           `json:"id"`
	Title      string        `json:"title,omitempty"`
	Details    string        `json:"-"`
	StartedAt  time.Time     `json:"startedAt"`
	FinishedAt time.Time     `json:"-"`
	DurationMS int64         `json:"durationMs"`
	Request    httpMessage   `json:"request"`
	Response   *httpResponse `json:"response,omitempty"`
	Failure    string        `json:"failure,omitempty"`
}

type displayCard struct {
	ExchangeID int
	Title      string
	Details    string
	Body       string
	Review     bool
	ReviewTone string
	ReviewRows [][2]string
	Warning    bool
	Status     int
	DurationMS int64
	Pending    bool
	Failed     bool
	StartedAt  time.Time
}

type displayLine struct {
	text       string
	exchangeID int
}

type uiToast struct {
	text string
	tone string
	born time.Time
}

type httpInspector struct {
	base  http.RoundTripper
	mu    sync.Mutex
	items []httpExchange
	path  string
	ui    *terminalUI
}

type demoApp struct {
	ui          *terminalUI
	client      *sdk.GopayClient
	merchant    *sdk.GMAService
	customer    *sdk.GoPayCustomerService
	business    *sdk.GoBizWebService
	session     demoSession
	sessionPath string
	loaded      bool
	inspector   *httpInspector
}

type eWalletProvider struct {
	CompanyCode string `json:"company_code"`
	CompanyName string `json:"company_name"`
}

type receivingMethod struct {
	CompanyCode string `json:"company_code"`
	CompanyName string `json:"company_name"`
	AccountType string `json:"account_type"`
	IsActive    bool   `json:"is_active"`
	IsBlocked   bool   `json:"is_blocked"`
}

type receivingMethodsData struct {
	Accounts []receivingMethod `json:"accounts"`
}

type transferDestinationData struct {
	IconURL           string                     `json:"icon_url"`
	AccountType       string                     `json:"account_type"`
	AccountID         string                     `json:"account_id"`
	AdditionalDetails map[string]json.RawMessage `json:"additional_details"`
	Display           fundingAccountDisplay      `json:"display"`
	CompanyName       string                     `json:"company_name"`
	AccountName       string                     `json:"account_name"`
	IDType            string                     `json:"id_type"`
	CompanyCode       string                     `json:"company_code"`
	ID                string                     `json:"id"`
	Intent            string                     `json:"intent"`
}

type transferProfileData struct {
	PreferredDestination *transferDestinationData  `json:"preferred_destination"`
	Destinations         []transferDestinationData `json:"destinations"`
	Name                 string                    `json:"name"`
	ID                   string                    `json:"id"`
	Type                 string                    `json:"type"`
	IsVerified           bool                      `json:"is_verified"`
}

type beneficiaryDisplay struct {
	Title    string `json:"title"`
	SubTitle string `json:"sub_title"`
	Subtitle string `json:"subtitle"`
}

type beneficiaryMetadata struct {
	Accounts string `json:"accounts"`
}

type transferBeneficiary struct {
	ID                   string              `json:"id"`
	AccountType          string              `json:"account_type"`
	DestinationAccountID string              `json:"destination_account_id"`
	BeneficiaryID        string              `json:"beneficiary_id"`
	BeneficiaryName      string              `json:"beneficiary_name"`
	BeneficiaryPhoneNo   string              `json:"beneficiary_phone_no"`
	BeneficiaryType      string              `json:"beneficiary_type"`
	AccountID            string              `json:"account_id"`
	ReceivingMethodID    string              `json:"receiving_method_id"`
	CompanyName          string              `json:"company_name"`
	Display              beneficiaryDisplay  `json:"display"`
	Metadata             beneficiaryMetadata `json:"metadata"`
}

type transferBeneficiaryList []transferBeneficiary

type bankOption struct {
	BankCode            string `json:"bank_code"`
	BankName            string `json:"bank_name"`
	BankShortName       string `json:"bank_short_name"`
	IsActive            bool   `json:"is_active"`
	IsWithdrawalBlocked bool   `json:"is_withdrawal_blocked"`
}

type transferBanksData struct {
	TopBanks     []bankOption `json:"top_banks"`
	PartnerBanks []bankOption `json:"partner_banks"`
	OurBanks     []bankOption `json:"our_banks"`
	OtherBanks   []bankOption `json:"other_banks"`
	Banks        []bankOption `json:"banks"`
}

type fundingAccountDisplay struct {
	Title string `json:"title"`
}

type fundingAccount struct {
	ID          string                `json:"id"`
	Code        string                `json:"code"`
	IsAvailable bool                  `json:"is_available"`
	Display     fundingAccountDisplay `json:"display"`
}

type fundingAccountGroup struct {
	Data []fundingAccount `json:"data"`
}

type transferFundingData struct {
	Accounts        []fundingAccountGroup `json:"accounts"`
	Methods         []fundingAccountGroup `json:"methods"`
	VirtualAccounts []fundingAccountGroup `json:"virtual_accounts"`
}

type moneyData struct {
	Value        json.RawMessage `json:"value"`
	Overall      json.RawMessage `json:"overall"`
	Amount       json.RawMessage `json:"amount"`
	Currency     string          `json:"currency"`
	DisplayValue string          `json:"display_value"`
}

type payoutConfirmationData struct {
	EffectiveBalance    int64             `json:"effective_balance"`
	IsAmountEditable    bool              `json:"is_amount_editable"`
	MaxSettlementAmount int64             `json:"max_settlement_amount"`
	MinSettlementAmount int64             `json:"min_settlement_amount"`
	ODPOverflowBalance  int64             `json:"odp_overflow_balance"`
	ODPRemainingLimit   int64             `json:"odp_remaining_limit"`
	PayoutAccount       payoutAccountData `json:"payout_account"`
	WalletType          string            `json:"wallet_type"`
}

type payoutAccountData struct {
	AccountNo         string `json:"account_no"`
	BankCode          string `json:"bank_code"`
	BankIcon          string `json:"bank_icon"`
	BankName          string `json:"bank_name"`
	DailyScheduleTime string `json:"daily_schedule_time"`
	OwnerName         string `json:"owner_name"`
}

type payoutDetailData struct {
	Header struct {
		Label string `json:"label"`
	} `json:"header"`
	Body struct {
		Contents []payoutDetailSection `json:"contents"`
	} `json:"body"`
}

type payoutDetailSection struct {
	Type string            `json:"type"`
	Rows []payoutDetailRow `json:"rows"`
}

type payoutDetailRow struct {
	Type      string `json:"type"`
	Label     string `json:"label"`
	Value     string `json:"value"`
	Color     string `json:"color"`
	Icon      string `json:"icon"`
	CopyValue string `json:"copy_value"`
}

type transactionSummaryData struct {
	OrderID           string          `json:"order_id"`
	Currency          string          `json:"currency"`
	GrossAmount       json.RawMessage `json:"gross_amount"`
	TransactionStatus string          `json:"transaction_status"`
	TransactionTime   string          `json:"transaction_time"`
	ExpiryTime        string          `json:"expiry_time"`
	PaymentLink       string          `json:"payment_link"`
	QRString          string          `json:"qr_string"`
	RefundAmount      json.RawMessage `json:"refund_amount"`
}

type transferFeeData struct {
	Amount      moneyData `json:"amount"`
	TotalAmount moneyData `json:"total_amount"`
	ServiceFee  moneyData `json:"service_fee"`
}

type transferPINChallenge struct {
	Data struct {
		Challenge struct {
			ProviderType string `json:"provider_type"`
			Action       struct {
				Type  string `json:"type"`
				Value struct {
					ChallengeID string `json:"challenge_id"`
					ClientID    string `json:"client_id"`
				} `json:"value"`
			} `json:"action"`
			Metadata struct {
				ProviderType string `json:"provider_type"`
				ChallengeID  string `json:"challenge_id"`
				ClientID     string `json:"client_id"`
			} `json:"metadata"`
		} `json:"challenge"`
	} `json:"data"`
}

type transferPINSubmission struct {
	Metadata struct {
		ProviderType string `json:"provider_type"`
		ChallengeID  string `json:"challenge_id"`
		ClientID     string `json:"client_id"`
	} `json:"metadata"`
	Type  string `json:"type"`
	Value struct {
		PINToken string `json:"pin_token,omitempty"`
	} `json:"value"`
}

type outletSummary struct {
	ID         string `json:"id"`
	OutletName string `json:"outlet_name"`
	OutletCity string `json:"outlet_city"`
}

type outletListData struct {
	Outlets []outletSummary `json:"outlets"`
}

type merchantProfileData struct {
	User struct {
		FullName string `json:"full_name"`
		Email    string `json:"email"`
	} `json:"user"`
	Merchant struct {
		OutletName string `json:"outlet_name"`
		OutletCity string `json:"outlet_city"`
		KYCStatus  string `json:"kyc_status"`
	} `json:"merchant"`
}

type journalActivity struct {
	Type        string          `json:"type"`
	Status      string          `json:"status"`
	Time        string          `json:"time"`
	Amount      json.RawMessage `json:"amount"`
	ReferenceID string          `json:"reference_id"`
}

type pinTokenData struct {
	Token string `json:"token"`
}

type simpleMenuItem struct {
	Title   string
	Help    string
	NoPause bool
}

type inputOptions struct {
	Label          string
	Default        string
	Secret         bool
	Hint           string
	Validate       func(string) string
	Preview        func(string) string
	Record         func(string) string
	SuppressResult bool
}

type terminalKey struct {
	name        string
	text        string
	mouseX      int
	mouseY      int
	mouseButton int
	mouseWheel  int
	mouseAction string
}

const (
	uiBG        = 0xfff3f8
	uiPanel     = 0xffe9f2
	uiBar       = 0xffcfe2
	uiBar2      = 0xffdbea
	uiLineColor = 0xf5bcd3
	uiText      = 0x5b3a55
	uiDim       = 0x9a7a90
	uiFaint     = 0xbf9db3
	uiAccent    = 0xf0509a
	uiAccent2   = 0xa07bf0
	uiOK        = 0x2fb380
	uiWarn      = 0xe89a1f
	uiErr       = 0xe5486b
	uiInfo      = 0x5b9bf5
	uiMagenta   = 0xc66bd6
	uiOrange    = 0xf0885a
	uiString    = 0x2a9d8f
	uiDark      = 0xffffff
	uiStar      = 0xffd34d
	uiBold      = 1
	uiDimAttr   = 2
	uiItalic    = 4
	uiUnderline = 8
	uiInverse   = 16
)

var (
	uiSpinners    = []string{"✿", "❀", "✾", "❁", "✾", "❀"}
	uiPetals      = []string{"✿", "❀", "♡", "✧", "❁", "♥", "·", "✦"}
	uiPetalColors = []int{uiAccent, uiAccent2, uiOrange, uiInfo, uiMagenta, uiOK}
	uiBars        = []rune("▁▂▃▄▅▆▇█")
)

type uiRect struct{ x, y, w, h int }

func (r uiRect) contains(x, y int) bool { return x >= r.x && x < r.x+r.w && y >= r.y && y < r.y+r.h }

type uiStyle struct {
	fg, bg int
	attr   uint8
}

func us(fg int) uiStyle                  { return uiStyle{fg: fg, bg: -1} }
func usb(fg, bg int, attr uint8) uiStyle { return uiStyle{fg: fg, bg: bg, attr: attr} }
func mixUI(a, b int, t float64) int {
	if t < 0 {
		t = 0
	}
	if t > 1 {
		t = 1
	}
	r := int(math.Round(float64((a>>16)&255)*(1-t) + float64((b>>16)&255)*t))
	g := int(math.Round(float64((a>>8)&255)*(1-t) + float64((b>>8)&255)*t))
	bl := int(math.Round(float64(a&255)*(1-t) + float64(b&255)*t))
	return r<<16 | g<<8 | bl
}
func clampUI(v, lo, hi int) int {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}
func clampFUI(v, lo, hi float64) float64 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}
func uirunes(s string) int { return utf8.RuneCountInString(s) }
func uiTrunc(s string, n int) string {
	if n <= 0 {
		return ""
	}
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	if n == 1 {
		return string(r[:1])
	}
	return string(r[:n-1]) + "…"
}
func uiSpin(t time.Time) string { return uiSpinners[(t.UnixMilli()/120)%int64(len(uiSpinners))] }
func uiTone(tone string) int {
	switch tone {
	case "ok", "success":
		return uiOK
	case "warn", "warning":
		return uiWarn
	case "err", "error":
		return uiErr
	case "info":
		return uiInfo
	case "dim":
		return uiDim
	default:
		return uiText
	}
}
func toANSI256(c int) int {
	r, g, b := (c>>16)&255, (c>>8)&255, c&255
	if r == g && g == b {
		if r < 8 {
			return 16
		}
		if r > 248 {
			return 231
		}
		return 232 + int(math.Round(float64(r-8)*24/247))
	}
	return 16 + 36*int(math.Round(float64(r)*5/255)) + 6*int(math.Round(float64(g)*5/255)) + int(math.Round(float64(b)*5/255))
}

type uiScreen struct {
	w, h                   int
	ch, prevCh             []string
	fg, bg, prevFg, prevBg []int
	at, prevAt             []uint8
	clip                   uiRect
	truecolor              bool
}

func (s *uiScreen) resize(w, h int) {
	s.w, s.h = w, h
	n := w * h
	s.ch = make([]string, n)
	s.prevCh = make([]string, n)
	s.fg = make([]int, n)
	s.bg = make([]int, n)
	s.at = make([]uint8, n)
	s.prevFg = make([]int, n)
	s.prevBg = make([]int, n)
	s.prevAt = make([]uint8, n)
	for i := 0; i < n; i++ {
		s.prevCh[i] = "\x00"
		s.prevFg[i] = -1
		s.prevBg[i] = -1
	}
	s.clip = uiRect{0, 0, w, h}
}
func (s *uiScreen) invalidate() {
	for i := range s.prevCh {
		s.prevCh[i] = "\x00"
		s.prevFg[i] = -1
		s.prevBg[i] = -1
	}
}
func (s *uiScreen) begin() {
	for i := range s.ch {
		s.ch[i] = " "
		s.fg[i] = uiText
		s.bg[i] = uiBG
		s.at[i] = 0
	}
	s.clip = uiRect{0, 0, s.w, s.h}
}
func (s *uiScreen) fill(r uiRect, bg int, ch string, fg int) {
	c := s.clip
	x0 := maxUI(r.x, c.x)
	x1 := minUI(r.x+r.w, c.x+c.w)
	y0 := maxUI(r.y, c.y)
	y1 := minUI(r.y+r.h, c.y+c.h)
	for y := y0; y < y1; y++ {
		for x := x0; x < x1; x++ {
			i := y*s.w + x
			s.ch[i] = ch
			s.bg[i] = bg
			s.fg[i] = fg
			s.at[i] = 0
		}
	}
}
func maxUI(a, b int) int {
	if a > b {
		return a
	}
	return b
}
func minUI(a, b int) int {
	if a < b {
		return a
	}
	return b
}
func (s *uiScreen) text(x, y int, t string, style uiStyle) int {
	c := s.clip
	if y < c.y || y >= c.y+c.h {
		return x + uirunes(t)
	}
	for _, ch := range t {
		if x >= c.x && x < c.x+c.w && x >= 0 && x < s.w {
			i := y*s.w + x
			s.ch[i] = string(ch)
			if style.fg >= 0 {
				s.fg[i] = style.fg
			}
			if style.bg >= 0 {
				s.bg[i] = style.bg
			}
			s.at[i] = style.attr
		}
		x++
	}
	return x
}
func (s *uiScreen) tint(x, y, color int, ratio float64) {
	if x < 0 || y < 0 || x >= s.w || y >= s.h {
		return
	}
	i := y*s.w + x
	s.bg[i] = mixUI(s.bg[i], color, ratio)
}
func (s *uiScreen) clipped(r uiRect, fn func()) {
	p := s.clip
	x0 := maxUI(p.x, r.x)
	y0 := maxUI(p.y, r.y)
	x1 := minUI(p.x+p.w, r.x+r.w)
	y1 := minUI(p.y+p.h, r.y+r.h)
	s.clip = uiRect{x0, y0, maxUI(0, x1-x0), maxUI(0, y1-y0)}
	defer func() { s.clip = p }()
	fn()
}
func (s *uiScreen) flush(out io.Writer) {
	var b strings.Builder
	lastX, lastY := -2, -2
	fgl, bgl, atl := -2, -2, -1
	for y := 0; y < s.h; y++ {
		for x := 0; x < s.w; x++ {
			i := y*s.w + x
			ch, fg, bg, at := s.ch[i], s.fg[i], s.bg[i], s.at[i]
			if ch == s.prevCh[i] && fg == s.prevFg[i] && bg == s.prevBg[i] && at == s.prevAt[i] {
				continue
			}
			if y != lastY || x != lastX+1 {
				fmt.Fprintf(&b, "\x1b[%d;%dH", y+1, x+1)
			}
			if fg != fgl || bg != bgl || int(at) != atl {
				b.WriteString("\x1b[0")
				if at&uiBold != 0 {
					b.WriteString(";1")
				}
				if at&uiDimAttr != 0 {
					b.WriteString(";2")
				}
				if at&uiItalic != 0 {
					b.WriteString(";3")
				}
				if at&uiUnderline != 0 {
					b.WriteString(";4")
				}
				if at&uiInverse != 0 {
					b.WriteString(";7")
				}
				if s.truecolor {
					fmt.Fprintf(&b, ";38;2;%d;%d;%d;48;2;%d;%d;%dm", (fg>>16)&255, (fg>>8)&255, fg&255, (bg>>16)&255, (bg>>8)&255, bg&255)
				} else {
					fmt.Fprintf(&b, ";38;5;%d;48;5;%dm", toANSI256(fg), toANSI256(bg))
				}
				fgl, bgl, atl = fg, bg, int(at)
			}
			b.WriteString(ch)
			lastX, lastY = x, y
			s.prevCh[i] = ch
			s.prevFg[i] = fg
			s.prevBg[i] = bg
			s.prevAt[i] = at
		}
	}
	if b.Len() > 0 {
		_, _ = io.WriteString(out, "\x1b[?2026h"+b.String()+"\x1b[0m\x1b[?2026l")
	}
}

type uiSpan struct {
	text  string
	style uiStyle
}
type uiLine []uiSpan
type uiFlat struct {
	line       uiLine
	born       time.Time
	exchangeID int
}

func uiPlain(s string) uiSpan             { return uiSpan{s, us(uiText)} }
func uiColored(s string, col int) uiSpan  { return uiSpan{s, us(col)} }
func uiBoldSpan(s string, col int) uiSpan { return uiSpan{s, usb(col, -1, uiBold)} }
func uiLineWidth(line uiLine) int {
	n := 0
	for _, p := range line {
		n += uirunes(p.text)
	}
	return n
}
func uiWrap(line uiLine, width int, cont uiLine) []uiLine {
	width = maxUI(8, width)
	out := make([]uiLine, 0, 2)
	cur := uiLine{}
	used := 0
	for _, sp := range line {
		chars := []rune(sp.text)
		for len(chars) > 0 {
			room := width - used
			if room <= 0 {
				out = append(out, cur)
				cur = append(uiLine{}, cont...)
				used = uiLineWidth(cur)
				continue
			}
			n := minUI(room, len(chars))
			cur = append(cur, uiSpan{string(chars[:n]), sp.style})
			used += n
			chars = chars[n:]
			if len(chars) > 0 {
				out = append(out, cur)
				cur = append(uiLine{}, cont...)
				used = uiLineWidth(cur)
			}
		}
	}
	return append(out, cur)
}
func (ui *terminalUI) drawLine(x, y int, line uiLine, fade float64, base int) int {
	for _, p := range line {
		style := p.style
		if fade < 1 {
			fg := style.fg
			if fg < 0 {
				fg = uiText
			}
			style.fg = mixUI(base, fg, fade)
		}
		x = ui.screen.text(x, y, p.text, style)
	}
	return x
}

type uiHit struct {
	rect  uiRect
	kind  string
	index int
}
type uiRipple struct {
	x, y int
	born time.Time
}
type uiClickResult struct {
	kind  string
	index int
}

type terminalUI struct {
	output, savedStdout, savedStderr, pipeReader, pipeWriter *os.File
	ttyState                                                 string
	mu, outputMu                                             sync.Mutex
	screen                                                   uiScreen
	lines                                                    []string
	partial                                                  string
	blocks                                                   []uiBlockRef
	cards                                                    []displayCard
	toasts                                                   []uiToast
	pageTitle, pageSubtitle, httpTitle, httpDetails          string
	crumbs                                                   []string
	menuItems, menuHelp                                      []string
	menuBackLabel                                            string
	menuActive, menuCards                                    bool
	menuSelected, menuTop                                    int
	menuFilter                                               string
	helpActive                                               bool
	pauseActive, pauseFailed, pauseChosen                    bool
	buttonsActive, buttonsChosen                             bool
	buttonsLabel                                             string
	buttonsChoice                                            int
	inputActive                                              bool
	inputError                                               string
	inputLastKey                                             time.Time
	inputOptions                                             inputOptions
	inputValue                                               []rune
	inputCursor                                              int
	focusHTTP                                                bool
	eventIndex, eventTab, eventScroll, displayScroll, pageH  int
	eventTail                                                bool
	showcaseMode                                             bool
	merchantReady, walletReady, gobizReady                   bool
	outlet                                                   string
	width, height                                            int
	ratio                                                    float64
	started, mouseDragging                                   bool
	mouseX, mouseY                                           int
	clickables                                               []uiHit
	ripples                                                  []uiRipple
	lastTone                                                 string
	lastResult                                               time.Time
	activeHTTP                                               bool
	activeCardIndex                                          int
	stop, captureDone, renderDone                            chan struct{}
	inspector                                                *httpInspector
	saveEvents                                               func(bool) error
	eventPath                                                string
	displayRect, dividerRect, inspectorRect                  uiRect
	menuListH                                                int
}
type uiBlockRef struct {
	kind  string
	index int
	value string
	born  time.Time
	tone  string
}

var (
	errInputCancelled = errors.New("input cancelled")
	errNotTerminal    = errors.New("interactive example requires a terminal")
)

func runTerminalCommand(args ...string) (string, error) {
	cmd := exec.Command("stty", args...)
	cmd.Stdin = os.Stdin
	body, err := cmd.Output()
	return string(body), err
}
func terminalSize() (int, int) {
	v, err := runTerminalCommand("size")
	if err == nil {
		a := strings.Fields(v)
		if len(a) == 2 {
			h, e1 := strconv.Atoi(a[0])
			w, e2 := strconv.Atoi(a[1])
			if e1 == nil && e2 == nil && w > 0 && h > 0 {
				return w, h
			}
		}
	}
	w, _ := strconv.Atoi(os.Getenv("COLUMNS"))
	h, _ := strconv.Atoi(os.Getenv("LINES"))
	if w < 1 {
		w = 80
	}
	if h < 1 {
		h = 24
	}
	return w, h
}
func (ui *terminalUI) start() error {
	in, err := os.Stdin.Stat()
	if err != nil || in.Mode()&os.ModeCharDevice == 0 {
		return errNotTerminal
	}
	ui.savedStdout, ui.savedStderr = os.Stdout, os.Stderr
	ui.output = ui.savedStdout
	st, err := runTerminalCommand("-g")
	if err != nil {
		return fmt.Errorf("read terminal settings: %w", err)
	}
	ui.ttyState = strings.TrimSpace(st)
	if _, err = runTerminalCommand("raw", "-echo", "min", "0", "time", "1"); err != nil {
		return fmt.Errorf("enable interactive terminal input: %w", err)
	}
	reader, writer, err := os.Pipe()
	if err != nil {
		_, _ = runTerminalCommand(ui.ttyState)
		return err
	}
	ui.pipeReader, ui.pipeWriter = reader, writer
	os.Stdout, os.Stderr = writer, writer
	ui.width, ui.height = terminalSize()
	ui.ratio = 0.46
	ui.eventTail = true
	ui.mouseX, ui.mouseY = -1, -1
	colorterm := strings.ToLower(os.Getenv("COLORTERM"))
	termprogram := strings.ToLower(os.Getenv("TERM_PROGRAM"))
	term := strings.ToLower(os.Getenv("TERM"))
	ui.screen.truecolor = strings.Contains(colorterm, "truecolor") || strings.Contains(colorterm, "24bit")
	for _, p := range []string{"iterm", "wezterm", "vscode", "ghostty", "kitty", "alacritty"} {
		if strings.Contains(termprogram, p) || strings.Contains(term, p) {
			ui.screen.truecolor = true
		}
	}
	ui.started = true
	ui.stop = make(chan struct{})
	ui.captureDone = make(chan struct{})
	ui.renderDone = make(chan struct{})
	ui.outputMu.Lock()
	_, _ = ui.output.WriteString("\x1b[?1049h\x1b[?25l\x1b[?1000h\x1b[?1002h\x1b[?1003h\x1b[?1006h\x1b[?2004h\x1b]0;♡ GoPay Merchant Desk ♡\a")
	ui.outputMu.Unlock()
	go ui.captureOutput()
	go ui.renderLoop()
	return nil
}
func (ui *terminalUI) stopUI() {
	if !ui.started {
		return
	}
	ui.started = false
	close(ui.stop)
	<-ui.renderDone
	os.Stdout, os.Stderr = ui.savedStdout, ui.savedStderr
	_ = ui.pipeWriter.Close()
	<-ui.captureDone
	_ = ui.pipeReader.Close()
	_, _ = runTerminalCommand(ui.ttyState)
	ui.outputMu.Lock()
	_, _ = ui.output.WriteString("\x1b[?2004l\x1b[?1006l\x1b[?1003l\x1b[?1002l\x1b[?1000l\x1b[?25h\x1b[0m\x1b[?1049l")
	ui.outputMu.Unlock()
}
func (ui *terminalUI) captureOutput() {
	defer close(ui.captureDone)
	buf := make([]byte, 4096)
	for {
		n, err := ui.pipeReader.Read(buf)
		if n > 0 {
			ui.appendOutput(buf[:n])
		}
		if err != nil {
			return
		}
	}
}
func (ui *terminalUI) appendOutput(content []byte) {
	ui.mu.Lock()
	defer ui.mu.Unlock()
	s := strings.ReplaceAll(string(content), "\r", "")
	for _, r := range s {
		if r == '\n' {
			line := stripANSI(ui.partial)
			ui.lines = append(ui.lines, line)
			tone := "plain"
			if strings.Contains(line, "✕") || strings.HasPrefix(line, "Error:") {
				tone = "err"
			} else if strings.Contains(line, "✓") {
				tone = "ok"
			} else if strings.HasPrefix(line, "· ") {
				tone = "dim"
			}
			ui.blocks = append(ui.blocks, uiBlockRef{kind: "note", value: line, born: time.Now(), tone: tone})
			ui.partial = ""
		} else {
			ui.partial += string(r)
		}
	}
	ui.displayScroll = 0
}
func (ui *terminalUI) renderLoop() {
	defer close(ui.renderDone)
	ticker := time.NewTicker(50 * time.Millisecond)
	resizer := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	defer resizer.Stop()
	for {
		select {
		case <-ui.stop:
			return
		case <-resizer.C:
			w, h := terminalSize()
			ui.mu.Lock()
			ui.width, ui.height = w, h
			ui.mu.Unlock()
		case <-ticker.C:
			ui.renderFrame()
		}
	}
}

func (ui *terminalUI) setPage(title, subtitle string) {
	ui.mu.Lock()
	ui.pageTitle, ui.pageSubtitle = title, subtitle
	ui.mu.Unlock()
}
func (ui *terminalUI) setHTTPEvent(title, details string) {
	ui.mu.Lock()
	ui.httpTitle, ui.httpDetails = title, details
	now := time.Now()
	ui.cards = append(ui.cards, displayCard{Title: title, Details: details, Pending: true, StartedAt: now})
	ui.activeCardIndex = len(ui.cards) - 1
	ui.blocks = append(ui.blocks, uiBlockRef{kind: "card", index: ui.activeCardIndex, born: now})
	ui.activeHTTP = true
	ui.displayScroll = 0
	ui.mu.Unlock()
}
func (ui *terminalUI) pushCrumb(title string) {
	ui.mu.Lock()
	if n := len(ui.crumbs); n == 0 || ui.crumbs[n-1] != title {
		ui.crumbs = append(ui.crumbs, title)
	}
	ui.mu.Unlock()
}
func (ui *terminalUI) popCrumb(title string) {
	ui.mu.Lock()
	if n := len(ui.crumbs); n > 0 && ui.crumbs[n-1] == title {
		ui.crumbs = ui.crumbs[:n-1]
	}
	ui.mu.Unlock()
}
func (ui *terminalUI) beginTask(item simpleMenuItem) {
	ui.mu.Lock()
	ui.lines = nil
	ui.partial = ""
	ui.blocks = nil
	ui.cards = nil
	ui.displayScroll = 0
	ui.pageTitle = item.Title
	ui.pageSubtitle = item.Help
	ui.activeHTTP = false
	ui.activeCardIndex = -1
	ui.mu.Unlock()
	if !item.NoPause {
		ui.pushCrumb(item.Title)
	}
}
func statusOfExchange(ex httpExchange) int {
	if ex.Response == nil {
		return 0
	}
	return ex.Response.Status
}
func (ui *terminalUI) showExchange(ex httpExchange) {
	ui.mu.Lock()
	defer ui.mu.Unlock()
	target := -1
	for i := range ui.cards {
		if ui.cards[i].ExchangeID == ex.ID {
			target = i
			break
		}
	}
	if target < 0 && ui.activeCardIndex >= 0 && ui.activeCardIndex < len(ui.cards) && ui.activeHTTP {
		target = ui.activeCardIndex
	}
	if target < 0 {
		now := ex.StartedAt
		if now.IsZero() {
			now = time.Now()
		}
		title := ex.Title
		if title == "" {
			title = ui.pageTitle
		}
		ui.cards = append(ui.cards, displayCard{Title: title, Details: ex.Details, Pending: true, StartedAt: now})
		target = len(ui.cards) - 1
		ui.blocks = append(ui.blocks, uiBlockRef{kind: "card", index: target, born: now})
	}
	card := &ui.cards[target]
	card.ExchangeID = ex.ID
	if ex.Title != "" {
		card.Title = ex.Title
	}
	if ex.Details != "" {
		card.Details = ex.Details
	}
	card.Status = statusOfExchange(ex)
	card.DurationMS = ex.DurationMS
	if ex.Failure != "" {
		card.Pending = false
		card.Failed = true
		card.Body = ex.Failure
	}
	if ex.Response == nil && ex.Failure == "" {
		ui.eventIndex = ex.ID - 1
		ui.eventTail = true
		ui.eventScroll = 0
	}
	ui.displayScroll = 0
}
func (ui *terminalUI) presentLatestCardText(title, details string, success bool, body string) {
	ui.mu.Lock()
	defer ui.mu.Unlock()
	idx := ui.activeCardIndex
	if idx < 0 || idx >= len(ui.cards) {
		idx = len(ui.cards) - 1
	}
	if idx < 0 {
		now := time.Now()
		ui.cards = append(ui.cards, displayCard{StartedAt: now})
		idx = 0
		ui.blocks = append(ui.blocks, uiBlockRef{kind: "card", index: idx, born: now})
	}
	card := &ui.cards[idx]
	card.Title = title
	card.Details = details
	card.Pending = false
	card.Failed = !success
	card.Body = body
	ui.activeHTTP = false
	ui.activeCardIndex = -1
	ui.displayScroll = 0
}
func (ui *terminalUI) presentReview(title, subtitle string, rows [][2]string, tone string) {
	ui.mu.Lock()
	defer ui.mu.Unlock()
	ui.lines = nil
	ui.partial = ""
	ui.cards = []displayCard{{Title: title, Review: true, ReviewTone: tone, ReviewRows: append([][2]string(nil), rows...), StartedAt: time.Now()}}
	ui.blocks = []uiBlockRef{{kind: "review", index: 0, born: time.Now()}}
	ui.pageTitle = title
	ui.pageSubtitle = subtitle
	ui.displayScroll = 0
	ui.activeHTTP = false
	ui.activeCardIndex = -1
}
func (ui *terminalUI) setSessionStatus(merchant, wallet, gobiz bool, outlet string) {
	ui.mu.Lock()
	ui.merchantReady, ui.walletReady, ui.gobizReady, ui.outlet = merchant, wallet, gobiz, outlet
	ui.mu.Unlock()
}
func (ui *terminalUI) showToast(message, tone string) {
	ui.mu.Lock()
	defer ui.mu.Unlock()
	v := ui.toasts[:0]
	for _, t := range ui.toasts {
		if time.Since(t.born) < 2600*time.Millisecond {
			v = append(v, t)
		}
	}
	ui.toasts = append(v, uiToast{text: message, tone: tone, born: time.Now()})
	if len(ui.toasts) > 4 {
		ui.toasts = ui.toasts[len(ui.toasts)-4:]
	}
}
func (ui *terminalUI) appendNotice(message string) { ui.appendOutput([]byte(message + "\n")) }
func (ui *terminalUI) selectExchange(id int) {
	ui.mu.Lock()
	ui.eventIndex = id - 1
	ui.eventScroll = 0
	ui.eventTail = true
	ui.mu.Unlock()
}

func (ui *terminalUI) addHit(r uiRect, kind string, index int) {
	ui.clickables = append(ui.clickables, uiHit{r, kind, index})
}
func (ui *terminalUI) hovering(r uiRect) bool { return r.contains(ui.mouseX, ui.mouseY) }
func (ui *terminalUI) drawScrollbar(x, y, h, total, top int) {
	if total <= h || h < 2 {
		return
	}
	thumb := maxUI(1, int(math.Round(float64(h*h)/float64(total))))
	pos := int(math.Round(float64(h-thumb) * float64(top) / float64(maxUI(1, total-h))))
	for i := 0; i < h; i++ {
		ch, col := "┊", uiLineColor
		if i >= pos && i < pos+thumb {
			ch, col = "┃", uiAccent
		}
		ui.screen.text(x, y+i, ch, us(col))
	}
}
func uiMetaSpans(raw string) uiLine {
	k := strings.Index(raw, ": ")
	if k < 1 || k > 30 || strings.Contains(raw[:k], "\n") {
		return uiLine{uiPlain(raw)}
	}
	return uiLine{uiColored(raw[:k], uiDim), uiColored(": ", uiFaint), uiBoldSpan(raw[k+2:], uiText)}
}
func (ui *terminalUI) flattenBlocks(width int, now time.Time) []uiFlat {
	out := make([]uiFlat, 0, len(ui.blocks)*5+10)
	for _, ref := range ui.blocks {
		if ref.kind == "note" {
			prefix := ""
			switch ref.tone {
			case "dim":
				prefix = "· "
			case "ok":
				prefix = "♡ "
			case "err":
				prefix = "✗ "
			case "warn":
				prefix = "✧ "
			}
			value := ref.value
			if strings.HasPrefix(value, "· ") || strings.HasPrefix(value, "✓ ") || strings.HasPrefix(value, "✕ ") {
				value = strings.TrimSpace(strings.TrimPrefix(strings.TrimPrefix(strings.TrimPrefix(value, "· "), "✓ "), "✕ "))
			}
			for _, raw := range strings.Split(value, "\n") {
				for _, line := range uiWrap(uiLine{uiColored(prefix+raw, uiTone(ref.tone))}, width, uiLine{uiPlain("  ")}) {
					out = append(out, uiFlat{line: line, born: ref.born})
				}
			}
			continue
		}
		if ref.index < 0 || ref.index >= len(ui.cards) {
			continue
		}
		card := ui.cards[ref.index]
		if ref.kind == "review" || card.Review {
			c := uiTone(card.ReviewTone)
			maxKey := 4
			for _, kv := range card.ReviewRows {
				maxKey = maxUI(maxKey, uirunes(kv[0]))
			}
			out = append(out, uiFlat{line: uiLine{uiColored("╭─ ♡ ", c), uiBoldSpan(card.Title, c), uiColored(" ♡", c)}, born: ref.born})
			for _, kv := range card.ReviewRows {
				line := uiLine{uiColored("│ ", c), uiColored(kv[0]+strings.Repeat(" ", maxUI(0, maxKey-uirunes(kv[0])))+"  ", uiDim), uiBoldSpan(kv[1], uiText)}
				cont := uiLine{uiColored("│ ", c), uiPlain(strings.Repeat(" ", maxKey+2))}
				for _, wrapped := range uiWrap(line, width, cont) {
					out = append(out, uiFlat{line: wrapped, born: ref.born})
				}
			}
			out = append(out, uiFlat{line: uiLine{uiColored("╰─✿", c)}, born: ref.born}, uiFlat{born: ref.born})
			continue
		}
		col, ico := uiAccent, uiSpin(now)
		if !card.Pending {
			switch {
			case card.Warning:
				col, ico = uiWarn, "!"
			case card.Failed:
				col, ico = uiErr, "✗"
			default:
				col, ico = uiOK, "♥"
			}
		}
		meta := ""
		if card.Pending {
			meta = fmt.Sprintf("  %.1fs", now.Sub(card.StartedAt).Seconds())
		} else if card.Status != 0 {
			meta = fmt.Sprintf("  HTTP %d · %d ms", card.Status, card.DurationMS)
		} else {
			meta = fmt.Sprintf("  %d ms", card.DurationMS)
		}
		bar := uiColored("┃ ", col)
		out = append(out, uiFlat{born: ref.born, exchangeID: card.ExchangeID, line: uiLine{bar, uiBoldSpan(ico+" ", col), uiBoldSpan(card.Title, uiText), uiColored(meta, uiDim)}})
		body := card.Body
		if card.Pending {
			body = card.Details
		}
		if body == "" {
			body = " "
		}
		for _, raw := range strings.Split(stripANSI(body), "\n") {
			line := append(uiLine{bar}, uiMetaSpans(raw)...)
			for _, wrapped := range uiWrap(line, width, uiLine{bar, uiPlain("  ")}) {
				out = append(out, uiFlat{line: wrapped, born: ref.born, exchangeID: card.ExchangeID})
			}
		}
		out = append(out, uiFlat{born: ref.born})
	}
	if ui.partial != "" {
		out = append(out, uiFlat{line: uiLine{uiPlain(stripANSI(ui.partial))}, born: now})
	}
	return out
}

func (ui *terminalUI) layoutRects() {
	w, h := ui.width, ui.height
	avail := h - 2
	disp := clampUI(int(math.Round(float64(avail)*ui.ratio)), 7, maxUI(7, avail-1-7))
	ui.displayRect = uiRect{0, 1, w, disp}
	ui.dividerRect = uiRect{0, 1 + disp, w, 1}
	ui.inspectorRect = uiRect{0, 2 + disp, w, maxUI(0, avail-disp-1)}
}
func (ui *terminalUI) twinkles(y, xEnd, xMin int, now time.Time) {
	marks := []string{"✧", "·", "✦", "·", "✧"}
	for i, m := range marks {
		x := xEnd - 2 - i*4
		if x < xMin {
			break
		}
		v := (math.Sin(float64(now.UnixMilli())/350+float64(i)*1.7) + 1) / 2
		if v <= 0.35 {
			m = " "
		}
		col := uiStar
		if i%2 != 0 {
			col = uiAccent2
		}
		ui.screen.text(x, y, m, us(mixUI(uiBar2, col, 0.4+v*0.6)))
	}
}
func (ui *terminalUI) drawDisplay(now time.Time) {
	r := ui.displayRect
	s := &ui.screen
	s.fill(r, uiPanel, " ", uiText)
	focused := !ui.focusHTTP
	s.fill(uiRect{r.x, r.y, r.w, 1}, uiBar2, " ", uiText)
	col := uiAccent
	if !focused {
		col = uiFaint
	}
	x := s.text(r.x+1, r.y, "♡ ", usb(col, -1, uiBold))
	x = s.text(x, r.y, ui.pageTitle, usb(uiText, -1, uiBold))
	if ui.pageSubtitle != "" {
		s.text(x+2, r.y, "· "+uiTrunc(ui.pageSubtitle, maxUI(0, r.w-x-6)), us(uiDim))
	}
	ui.twinkles(r.y, r.x+r.w, x+20, now)
	body := uiRect{r.x + 1, r.y + 1, r.w - 2, r.h - 1}
	innerW := body.w - 2
	lines := ui.flattenBlocks(innerW, now)
	desired := 0
	switch {
	case ui.menuActive && ui.menuCards:
		desired = len(ui.menuItems) * 3
	case ui.menuActive:
		desired = 1 + len(ui.menuItems)
		if len(ui.menuItems) > 8 || ui.menuFilter != "" {
			desired++
		}
	case ui.inputActive:
		desired = 4
	case ui.buttonsActive, ui.pauseActive:
		desired = 3
	}
	reserve := minUI(len(lines), body.h/3)
	widgetH := 0
	if desired > 0 {
		widgetH = minUI(desired, maxUI(1, body.h-reserve))
	}
	blocksH := minUI(len(lines), maxUI(0, body.h-widgetH))
	maxScroll := maxUI(0, len(lines)-blocksH)
	ui.displayScroll = clampUI(ui.displayScroll, 0, maxScroll)
	start := len(lines) - blocksH - ui.displayScroll
	s.clipped(body, func() {
		for i := 0; i < blocksH; i++ {
			fl := lines[start+i]
			row := uiRect{body.x, body.y + i, body.w, 1}
			fade := clampFUI(float64(now.Sub(fl.born).Milliseconds())/280, 0, 1)
			if fl.exchangeID > 0 {
				if ui.hovering(row) {
					s.fill(row, mixUI(uiPanel, uiAccent, 0.08), " ", uiText)
				}
				ui.addHit(row, "exchange", fl.exchangeID)
			}
			ui.drawLine(body.x+1, row.y, fl.line, fade, uiPanel)
		}
		if len(lines) > blocksH {
			ui.drawScrollbar(r.x+r.w-1, body.y, blocksH, len(lines), start)
		}
		if widgetH > 0 {
			gap := 0
			if blocksH > 0 && body.h-blocksH-widgetH > 0 {
				gap = 1
			}
			wr := uiRect{body.x + 1, body.y + blocksH + gap, innerW, widgetH}
			s.clipped(wr, func() {
				switch {
				case ui.menuActive && ui.menuCards:
					ui.drawCardMenu(wr, now)
				case ui.menuActive:
					ui.drawListMenu(wr, now)
				case ui.inputActive:
					ui.drawInput(wr, now)
				case ui.buttonsActive:
					ui.drawButtons(wr, now)
				case ui.pauseActive:
					ui.drawPause(wr, now)
				}
			})
		} else if len(lines) == 0 {
			s.text(body.x+2, body.y+1, "Belum ada apa-apa nih (•‿•) ♡", usb(uiFaint, -1, uiItalic))
		}
	})
	if !focused {
		s.fill(uiRect{r.x, r.y, 1, r.h}, uiLineColor, "┊", uiLineColor)
	}
}

func (ui *terminalUI) drawCardMenu(r uiRect, now time.Time) {
	n := len(ui.menuItems)
	if n == 0 {
		return
	}
	mode := 1
	if r.h >= n*3 {
		mode = 3
	} else if r.h >= n*2 {
		mode = 2
	}
	visible := maxUI(1, r.h/mode)
	if ui.menuSelected < ui.menuTop {
		ui.menuTop = ui.menuSelected
	}
	if ui.menuSelected >= ui.menuTop+visible {
		ui.menuTop = ui.menuSelected - visible + 1
	}
	ui.menuListH = visible
	pulse := (math.Sin(float64(now.UnixMilli())/300) + 1) / 2
	for j := 0; j < visible; j++ {
		idx := ui.menuTop + j
		if idx >= n {
			break
		}
		isBack := idx == n-1
		y := r.y + j*mode
		h := mode
		if mode == 3 {
			h = 2
		}
		rect := uiRect{r.x, y, r.w - 1, h}
		sel := idx == ui.menuSelected
		hover := ui.hovering(rect)
		if sel {
			ui.screen.fill(rect, mixUI(uiPanel, uiAccent, 0.2+pulse*0.07), " ", uiText)
		} else if hover {
			ui.screen.fill(rect, mixUI(uiPanel, uiAccent, 0.1), " ", uiText)
		}
		for yy := 0; yy < h; yy++ {
			chr := " "
			if sel {
				chr = "┊"
				if yy == 0 {
					chr = "♥"
				}
			}
			ui.screen.text(r.x, y+yy, chr, us(uiAccent))
		}
		num := strconv.Itoa(idx + 1)
		if isBack {
			num = "0"
		}
		fg, bg := uiDim, uiBar
		if sel {
			fg, bg = uiDark, uiAccent
		}
		ui.screen.text(r.x+2, y, " "+num+" ", usb(fg, bg, uiBold))
		title := ui.menuItems[idx]
		col := uiText
		attr := uint8(uiBold)
		if isBack {
			col = uiDim
			attr = 0
		}
		ui.screen.text(r.x+7, y, title, usb(col, -1, attr))
		if !isBack && idx < len(ui.menuHelp) {
			desc := ui.menuHelp[idx]
			if mode >= 2 {
				c := uiDim
				if sel {
					c = mixUI(uiDim, uiText, 0.5)
				}
				ui.screen.text(r.x+7, y+1, uiTrunc(desc, r.w-10), us(c))
			} else if desc != "" {
				ui.screen.text(r.x+7+uirunes(title)+2, y, uiTrunc(desc, maxUI(0, r.w-uirunes(title)-12)), us(uiFaint))
			}
		}
		ui.addHit(rect, "menu", idx)
	}
}
func (ui *terminalUI) filteredMenu() []int {
	filtered := []int{}
	q := strings.ToLower(ui.menuFilter)
	for i, title := range ui.menuItems {
		description := ""
		if i < len(ui.menuHelp) {
			description = ui.menuHelp[i]
		}
		if q == "" || strings.Contains(strings.ToLower(title+" "+description), q) {
			filtered = append(filtered, i)
		}
	}
	return filtered
}
func (ui *terminalUI) drawListMenu(r uiRect, now time.Time) {
	v := ui.filteredMenu()
	s := &ui.screen
	s.text(r.x, r.y, "♡ ", usb(uiAccent, -1, uiBold))
	s.text(r.x+2, r.y, ui.pageTitle, usb(uiText, -1, uiBold))
	count := fmt.Sprintf("%d/%d", 0, len(v))
	if len(v) > 0 {
		count = fmt.Sprintf("%d/%d", ui.menuSelected+1, len(v))
	}
	s.text(r.x+r.w-uirunes(count)-1, r.y, count, us(uiDim))
	y0 := r.y + 1
	if len(ui.menuItems) > 8 || ui.menuFilter != "" {
		cursor := " "
		if now.UnixMilli()/530%2 == 0 {
			cursor = "▌"
		}
		s.text(r.x+2, y0, "✧ Cari ", us(uiDim))
		x := s.text(r.x+9, y0, ui.menuFilter, us(uiAccent2))
		s.text(x, y0, cursor, us(uiAccent2))
		y0++
	}
	listH := maxUI(1, r.y+r.h-y0)
	ui.menuListH = listH
	if len(v) == 0 {
		ui.menuSelected = 0
	} else {
		ui.menuSelected = clampUI(ui.menuSelected, 0, len(v)-1)
	}
	if ui.menuSelected < ui.menuTop {
		ui.menuTop = ui.menuSelected
	}
	if ui.menuSelected >= ui.menuTop+listH {
		ui.menuTop = ui.menuSelected - listH + 1
	}
	ui.menuTop = clampUI(ui.menuTop, 0, maxUI(0, len(v)-listH))
	pulse := (math.Sin(float64(now.UnixMilli())/300) + 1) / 2
	if len(v) == 0 {
		s.text(r.x+2, y0, "Yah, nggak ada yang cocok (╥_╥)", usb(uiDim, -1, uiItalic))
	}
	for n := 0; n < listH; n++ {
		idx := ui.menuTop + n
		if idx >= len(v) {
			break
		}
		original := v[idx]
		row := uiRect{r.x, y0 + n, r.w - 1, 1}
		sel := idx == ui.menuSelected
		if sel {
			s.fill(row, mixUI(uiPanel, uiAccent, 0.22+pulse*0.06), " ", uiText)
		} else if ui.hovering(row) {
			s.fill(row, mixUI(uiPanel, uiAccent, 0.1), " ", uiText)
		}
		if sel {
			s.text(row.x, row.y, "♥", us(uiAccent))
		}
		c := uiFaint
		attr := uint8(0)
		if sel {
			c = uiAccent2
			attr = uiBold
		}
		s.text(row.x+2, row.y, fmt.Sprintf("%02d", idx+1), usb(c, -1, attr))
		segments := strings.Split(ui.menuItems[original], " · ")
		x := row.x + 6
		for n, segment := range segments {
			if n > 0 {
				x = s.text(x, row.y, " · ", us(uiFaint))
			}
			color := uiDim
			bold := uint8(0)
			if n == 0 {
				color = mixUI(uiText, uiDim, 0.3)
				if sel {
					color = uiText
					bold = uiBold
				}
			} else if segment == "disarankan" {
				color = uiAccent2
			}
			x = s.text(x, row.y, segment, usb(color, -1, bold))
		}
		ui.addHit(row, "menu", idx)
	}
	if len(v) > listH {
		ui.drawScrollbar(r.x+r.w-1, y0, listH, len(v), ui.menuTop)
	}
}
func (ui *terminalUI) drawInput(r uiRect, now time.Time) {
	s := &ui.screen
	s.text(r.x, r.y, "♡ ", usb(uiAccent, -1, uiBold))
	s.text(r.x+2, r.y, ui.inputOptions.Label, usb(uiText, -1, uiBold))
	bw := minUI(r.w, 66)
	box := uiRect{r.x, r.y + 1, bw, 1}
	focus := !ui.focusHTTP
	fraction := 0.06
	if focus {
		fraction = 0.16
	}
	col := uiAccent
	if ui.inputError != "" {
		col = uiErr
	}
	s.fill(box, mixUI(uiPanel, col, fraction), " ", uiText)
	s.text(box.x, box.y, "❥", us(col))
	inner := bw - 3
	value := string(ui.inputValue)
	shown := value
	if ui.inputOptions.Secret {
		shown = strings.Repeat("♥", len(ui.inputValue))
	}
	if len(ui.inputValue) == 0 && ui.inputOptions.Default != "" && !ui.inputOptions.Secret {
		s.text(box.x+2, box.y, uiTrunc(ui.inputOptions.Default, inner), usb(uiFaint, -1, uiItalic))
	}
	start := maxUI(0, ui.inputCursor-inner+1)
	chars := []rune(shown)
	if start < len(chars) {
		s.text(box.x+2, box.y, string(chars[start:minUI(len(chars), start+inner)]), us(uiText))
	}
	solid := now.Sub(ui.inputLastKey) < 600*time.Millisecond
	if focus && (solid || now.UnixMilli()/530%2 == 0) {
		ch := " "
		if ui.inputCursor < len(chars) {
			ch = string(chars[ui.inputCursor])
		}
		s.text(box.x+2+ui.inputCursor-start, box.y, ch, usb(uiText, -1, uiInverse))
	}
	candidate := trimJSWhitespace(value)
	if candidate == "" {
		candidate = ui.inputOptions.Default
	}
	if ui.inputError != "" {
		s.text(r.x, r.y+2, "✗ "+ui.inputError, us(uiErr))
	} else if candidate != "" && ui.inputOptions.Preview != nil {
		if preview := ui.inputOptions.Preview(candidate); preview != "" {
			s.text(r.x, r.y+2, "≈ "+preview, us(uiInfo))
		} else if ui.inputOptions.Hint != "" {
			s.text(r.x, r.y+2, "✧ "+ui.inputOptions.Hint, us(uiDim))
		}
	} else if ui.inputOptions.Hint != "" {
		s.text(r.x, r.y+2, "✧ "+ui.inputOptions.Hint, us(uiDim))
	}
}
func (ui *terminalUI) drawButtons(r uiRect, now time.Time) {
	s := &ui.screen
	s.text(r.x, r.y, "♡ ", usb(uiInfo, -1, uiBold))
	s.text(r.x+2, r.y, ui.buttonsLabel, us(uiText))
	x := r.x
	labels := []string{"Ya (y) ♡", "Tidak (n)"}
	tones := []int{uiOK, uiErr}
	for i, label := range labels {
		t := " " + label + " "
		rect := uiRect{x, r.y + 2, uirunes(t), 1}
		c := tones[i]
		fg, bg := c, mixUI(uiPanel, c, 0.12)
		if ui.hovering(rect) {
			bg = mixUI(uiPanel, c, 0.28)
		}
		if i == ui.buttonsChoice {
			fg, bg = uiDark, c
		}
		s.text(x, rect.y, t, usb(fg, bg, uiBold))
		ui.addHit(rect, "button", i)
		x += uirunes(t) + 2
	}
}
func (ui *terminalUI) drawPause(r uiRect, now time.Time) {
	tone, label := uiOK, "Yeay, selesai! (◕‿◕)♡"
	if ui.pauseFailed {
		tone, label = uiErr, "Aduh, ada kendala (╥_╥)"
	}
	ui.screen.text(r.x, r.y, "♡ ", usb(tone, -1, uiBold))
	ui.screen.text(r.x+2, r.y, label, usb(tone, -1, uiBold))
	t := " Kembali ⏎ "
	rect := uiRect{r.x, r.y + 2, uirunes(t), 1}
	col := uiInfo
	bg := mixUI(uiPanel, col, 0.12)
	if ui.hovering(rect) {
		bg = mixUI(uiPanel, col, 0.28)
	}
	ui.screen.text(rect.x, rect.y, t, usb(uiDark, col, uiBold))
	ui.addHit(rect, "pause", 0)
	_ = bg
}

func uiStatusColor(ex httpExchange) int {
	if ex.Failure != "" {
		return uiErr
	}
	if ex.Response == nil {
		return uiInfo
	}
	s := ex.Response.Status
	if s < 300 {
		return uiOK
	}
	if s < 400 {
		return uiInfo
	}
	if s < 500 {
		return uiWarn
	}
	return uiErr
}
func uiStatusText(res *httpResponse) string {
	if res == nil {
		return ""
	}
	s := strings.TrimSpace(res.StatusText)
	prefix := strconv.Itoa(res.Status)
	if strings.HasPrefix(s, prefix) {
		s = strings.TrimSpace(strings.TrimPrefix(s, prefix))
	}
	if s == "" {
		s = http.StatusText(res.Status)
	}
	return s
}
func uiFmtBytes(n int) string {
	if n < 1024 {
		return fmt.Sprintf("%d B", n)
	}
	return fmt.Sprintf("%.1f KB", float64(n)/1024)
}
func uiMethodColor(method string) int {
	switch method {
	case "GET":
		return uiInfo
	case "POST":
		return uiOK
	case "DELETE":
		return uiErr
	default:
		return uiWarn
	}
}
func uiMaskKey(k string) bool {
	name := strings.ToLower(strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return r
		}
		return -1
	}, k))
	for _, sensitive := range []string{
		"token", "secret", "authorization", "password", "otp", "cookie", "pin", "key",
		"phone", "mobile", "email", "account", "iban",
		"destinationaccountid", "beneficiaryid", "userid", "customerid", "merchantid",
		"outletid", "sessionid", "uniqueid", "devicetoken", "challengeid", "clientid",
		"identity", "nik", "ktp",
		"birth", "address", "balance", "amount", "fee", "money", "paymentid", "transactionid",
		"recipient", "beneficiary", "ownername", "fullname", "customername", "username",
		"name", "paymentlink", "deeplink", "qr", "url",
	} {
		if strings.Contains(name, sensitive) {
			return true
		}
	}
	return name == "id" || name == "displayname"
}
func uiMaskJSON(v any) any {
	switch x := v.(type) {
	case map[string]any:
		for k, val := range x {
			if uiMaskKey(k) {
				x[k] = "[disamarkan]"
				continue
			}
			x[k] = uiMaskJSON(val)
		}
		return x
	case []any:
		for i, val := range x {
			x[i] = uiMaskJSON(val)
		}
		return x
	case string:
		if uiSensitiveValue(x) {
			return "[disamarkan]"
		}
		return x
	default:
		return v
	}
}
func uiSensitiveValue(value string) bool {
	trimmed := strings.TrimSpace(value)
	lower := strings.ToLower(trimmed)
	if strings.HasPrefix(lower, "bearer ") || (len(trimmed) >= 48 && strings.Count(trimmed, ".") >= 2) {
		return true
	}
	digits := 0
	formattedNumber := true
	for _, r := range trimmed {
		if r >= '0' && r <= '9' {
			digits++
			continue
		}
		if r != '+' && r != '-' && r != '(' && r != ')' && !unicode.IsSpace(r) {
			formattedNumber = false
		}
	}
	if formattedNumber && digits >= 9 {
		return true
	}
	return len(trimmed) >= 80 && !strings.ContainsAny(trimmed, " \t\r\n")
}
func uiJSONSpans(s string) uiLine {
	out := make(uiLine, 0, 10)
	for i := 0; i < len(s); {
		if s[i] == '"' {
			start := i
			i++
			for i < len(s) {
				if s[i] == '\\' {
					i += minUI(2, len(s)-i)
					continue
				}
				if s[i] == '"' {
					i++
					break
				}
				i++
			}
			j := i
			for j < len(s) && (s[j] == ' ' || s[j] == '\t') {
				j++
			}
			col := uiString
			if j < len(s) && s[j] == ':' {
				col = uiAccent2
			}
			out = append(out, uiColored(s[start:i], col))
			continue
		}
		if s[i] == '-' || (s[i] >= '0' && s[i] <= '9') {
			start := i
			i++
			for i < len(s) && strings.ContainsRune("0123456789.eE+-", rune(s[i])) {
				i++
			}
			out = append(out, uiColored(s[start:i], uiOrange))
			continue
		}
		matched := false
		for _, lit := range []string{"true", "false", "null"} {
			if strings.HasPrefix(s[i:], lit) {
				out = append(out, uiColored(lit, uiMagenta))
				i += len(lit)
				matched = true
				break
			}
		}
		if matched {
			continue
		}
		if strings.ContainsRune("{}[],", rune(s[i])) {
			out = append(out, uiColored(string(s[i]), uiDim))
			i++
			continue
		}
		start := i
		for i < len(s) && s[i] != '"' && s[i] != '-' && !(s[i] >= '0' && s[i] <= '9') && !strings.ContainsRune("{}[],", rune(s[i])) && !(strings.HasPrefix(s[i:], "true") || strings.HasPrefix(s[i:], "false") || strings.HasPrefix(s[i:], "null")) {
			i++
		}
		if i == start {
			i++
		}
		out = append(out, uiPlain(s[start:i]))
	}
	return out
}
func uiBodyLines(body string, showcase bool, width int) []uiLine {
	if body == "" {
		return []uiLine{{uiSpan{"<empty body>", usb(uiFaint, -1, uiItalic)}}}
	}
	text := body
	isJSON := false
	if showcase {
		if json.Valid([]byte(body)) {
			var value any
			if json.Unmarshal([]byte(body), &value) == nil {
				if sanitized, err := json.MarshalIndent(uiMaskJSON(value), "", "  "); err == nil {
					text = string(sanitized)
					isJSON = true
				}
			}
		}
		if !isJSON {
			text = "[isi body disembunyikan di mode showcase]"
		}
	} else if json.Valid([]byte(body)) {
		var buf bytes.Buffer
		if json.Indent(&buf, []byte(body), "", "  ") == nil {
			text = buf.String()
			isJSON = true
		}
	}
	out := []uiLine{}
	for _, raw := range strings.Split(text, "\n") {
		spans := uiLine{uiPlain(raw)}
		if isJSON {
			spans = uiJSONSpans(raw)
		}
		indent := minUI(12, uirunes(raw)-uirunes(strings.TrimLeft(raw, " \t"))) + 2
		out = append(out, uiWrap(spans, width, uiLine{uiPlain(strings.Repeat(" ", indent))})...)
	}
	return out
}
func uiHeaderLines(headers http.Header, showcase bool, width int) []uiLine {
	if showcase || len(headers) == 0 {
		return nil
	}
	names := make([]string, 0, len(headers))
	for k := range headers {
		names = append(names, k)
	}
	sort.Strings(names)
	out := []uiLine{}
	for _, name := range names {
		for _, value := range headers.Values(name) {
			out = append(out, uiWrap(uiLine{uiColored(strings.ToLower(name), uiAccent2), uiColored(": ", uiFaint), uiPlain(value)}, width, uiLine{uiPlain("    ")})...)
		}
	}
	return out
}
func uiSection(label, extra string, col, width int) uiLine {
	value := uiTrunc(" ✿ "+label+"  "+extra, width)
	value += strings.Repeat(" ", maxUI(0, width-uirunes(value)))
	return uiLine{uiSpan{value, usb(mixUI(col, uiText, 0.45), mixUI(uiBG, col, 0.22), uiBold)}}
}
func businessPathLabel(ex httpExchange) string {
	title := strings.Join(strings.Fields(strings.ReplaceAll(ex.Title, "\n", " ")), " ")
	if title == "" {
		return "Operasi bisnis"
	}
	return title
}
func uiRequestLines(ex httpExchange, showcase bool, w int) []uiLine {
	out := []uiLine{uiSection("REQUEST", ex.Title, uiAccent, w)}
	if showcase {
		out = append(out, uiWrap(uiLine{
			uiSpan{" " + ex.Request.Method + " ", usb(uiDark, uiMethodColor(ex.Request.Method), uiBold)},
			uiBoldSpan(businessPathLabel(ex), uiAccent2),
		}, w, uiLine{uiPlain("    ")})...)
	} else {
		host, path := ex.Request.URL, ""
		if u, err := url.Parse(ex.Request.URL); err == nil && u.Scheme != "" && u.Host != "" {
			host = u.Scheme + "://" + u.Host
			path = u.EscapedPath()
			if path == "" {
				path = "/"
			}
			if u.RawQuery != "" {
				path += "?" + u.RawQuery
			}
		}
		out = append(out, uiWrap(uiLine{
			uiSpan{" " + ex.Request.Method + " ", usb(uiDark, uiMethodColor(ex.Request.Method), uiBold)}, uiPlain(" "), uiColored(host, uiDim), uiBoldSpan(path, uiAccent2),
		}, w, uiLine{uiPlain("    ")})...)
	}
	out = append(out, uiHeaderLines(ex.Request.Headers, showcase, w)...)
	out = append(out, uiLine{})
	out = append(out, uiBodyLines(ex.Request.Body, showcase, w)...)
	out = append(out, uiLine{})
	return out
}
func uiResponseLines(ex httpExchange, showcase bool, w int) []uiLine {
	if ex.Response == nil {
		return nil
	}
	res := ex.Response
	size := uiFmtBytes(len(res.Body))
	label := fmt.Sprintf("%d %s  ·  %d ms  ·  %s", res.Status, uiStatusText(res), ex.DurationMS, size)
	out := []uiLine{uiSection("RESPONSE", label, uiStatusColor(ex), w)}
	out = append(out, uiHeaderLines(res.Headers, showcase, w)...)
	out = append(out, uiLine{})
	out = append(out, uiBodyLines(res.Body, showcase, w)...)
	return out
}
func (ui *terminalUI) inspectorLines(ex httpExchange, w int, now time.Time) []uiLine {
	out := []uiLine{}
	if ui.eventTab != 2 {
		req := uiRequestLines(ex, ui.showcaseMode, w)
		n := int(math.Ceil(float64(len(req)) * clampFUI(float64(now.Sub(ex.StartedAt).Milliseconds())/320, 0, 1)))
		out = append(out, req[:clampUI(n, 0, len(req))]...)
		if n < len(req) {
			return out
		}
	}
	if ui.eventTab != 1 {
		if ex.Response != nil {
			res := uiResponseLines(ex, ui.showcaseMode, w)
			end := ex.StartedAt.Add(time.Duration(ex.DurationMS) * time.Millisecond)
			if !ex.FinishedAt.IsZero() {
				end = ex.FinishedAt
			}
			p := clampFUI(float64(now.Sub(end).Milliseconds())/600, 0, 1)
			n := int(math.Ceil(float64(len(res)) * p))
			out = append(out, res[:clampUI(n, 0, len(res))]...)
		} else if ex.Failure != "" {
			out = append(out, uiSection("RESPONSE", "GAGAL (╥_╥)", uiErr, w))
			failure := ex.Failure
			if ui.showcaseMode {
				failure = "Detail error disembunyikan di mode showcase."
			}
			out = append(out, uiWrap(uiLine{uiColored(failure, uiErr)}, w, uiLine{uiPlain("  ")})...)
		} else {
			out = append(out, uiSection("RESPONSE", "menunggu…", uiInfo, w))
			out = append(out, uiLine{uiBoldSpan(uiSpin(now)+" ", uiAccent), uiColored(fmt.Sprintf("Menunggu response… %.1fs (ﾉ◕‿◕)ﾉ", now.Sub(ex.StartedAt).Seconds()), uiDim)})
		}
	}
	return out
}
func (ui *terminalUI) drawDivider(items []httpExchange, now time.Time) {
	r := ui.dividerRect
	s := &ui.screen
	pending := false
	for _, ex := range items {
		if ex.Response == nil && ex.Failure == "" {
			pending = true
			break
		}
	}
	grab := ui.mouseDragging || ui.hovering(r)
	head := math.Mod(float64(now.UnixMilli())/16, float64(r.w+40)) - 10
	for x := 0; x < r.w; x++ {
		col := uiLineColor
		if grab {
			col = uiAccent
		}
		chr := "┈"
		if pending {
			d := head - float64(x)
			if d >= 0 && d < 24 {
				col = mixUI(col, uiAccent2, math.Pow(1-d/24, 1.5))
			}
			if math.Abs(d) < 1.2 {
				col = uiAccent
				chr = "♥"
			} else if d >= 1.2 && d < 5 {
				chr = "✧"
			}
		}
		if !ui.lastResult.IsZero() && now.Sub(ui.lastResult) < 800*time.Millisecond {
			col = mixUI(col, uiTone(ui.lastTone), (1-now.Sub(ui.lastResult).Seconds()/0.8)*0.85)
			chr = "━"
		}
		s.text(r.x+x, r.y, chr, usb(col, uiBG, 0))
	}
	fg, bg := uiText, uiBar
	if ui.focusHTTP {
		fg, bg = uiDark, uiAccent
	}
	x := s.text(r.x+2, r.y, " ✿ INTIP HTTP ✿ ", usb(fg, bg, uiBold))
	var selected *httpExchange
	if ui.eventIndex >= 0 && ui.eventIndex < len(items) {
		selected = &items[ui.eventIndex]
	}
	info := " tidur zzZ "
	if selected != nil {
		info = fmt.Sprintf(" %d request ", len(items))
	}
	if pending {
		info = " " + uiSpin(now) + " HTTP berjalan… "
	}
	col := uiDim
	if pending {
		col = uiAccent
	}
	x = s.text(x+1, r.y, info, usb(col, uiBG, 0))
	ms := []int64{}
	for _, ex := range items {
		if ex.Response != nil || ex.Failure != "" {
			ms = append(ms, ex.DurationMS)
		}
	}
	if len(ms) > 18 {
		ms = ms[len(ms)-18:]
	}
	if len(ms) > 0 {
		mx := int64(1)
		for _, v := range ms {
			if v > mx {
				mx = v
			}
		}
		var spark strings.Builder
		for _, v := range ms {
			idx := minUI(7, int(float64(v)/float64(mx)*7.99))
			spark.WriteRune(uiBars[idx])
		}
		sx := r.x + r.w - uirunes(spark.String()) - 12
		if sx > x+2 {
			s.text(sx, r.y, "latensi ", usb(uiFaint, uiBG, 0))
			s.text(sx+8, r.y, spark.String(), usb(uiAccent, uiBG, 0))
		}
	}
}
func (ui *terminalUI) drawInspector(items []httpExchange, now time.Time) {
	r := ui.inspectorRect
	s := &ui.screen
	s.fill(r, uiBG, " ", uiText)
	if r.h < 3 {
		return
	}
	var ex *httpExchange
	if ui.eventIndex >= 0 && ui.eventIndex < len(items) {
		ex = &items[ui.eventIndex]
	}
	if ex == nil {
		for i := 0; i < 14; i++ {
			x := r.x + 1 + (i*37+11)%maxUI(1, r.w-2)
			speed := int64(380 + (i%5)*120)
			y := r.y + int((now.UnixMilli()/speed+int64(i*3))%int64(maxUI(1, r.h)))
			s.text(x, y, uiPetals[i%len(uiPetals)], us(mixUI(uiBG, uiPetalColors[i%len(uiPetalColors)], 0.55)))
		}
		cy := r.y + r.h/2 - 1
		msg := "(◕‿◕)  Menunggu aktivitas HTTP — semua request & response akan muncul di sini ♡"
		s.text(r.x+maxUI(1, (r.w-uirunes(msg))/2), cy, msg, us(uiDim))
		for i := 0; i < r.w-4; i++ {
			v := (math.Sin(float64(i)/3-float64(now.UnixMilli())/200) + 1) / 2
			s.text(r.x+2+i, cy+2, string(uiBars[clampUI(int(math.Floor(v*7.99)), 0, 7)]), us(mixUI(uiFaint, uiAccent, v*0.8)))
		}
		return
	}
	type chip struct {
		index int
		text  string
		color int
	}
	chips := make([]chip, len(items))
	for i, item := range items {
		st := uiSpin(now)
		if item.Failure != "" {
			st = "ERR"
		} else if item.Response != nil {
			st = strconv.Itoa(item.Response.Status)
		}
		path := item.Request.URL
		if ui.showcaseMode {
			path = businessPathLabel(item)
		} else if u, err := url.Parse(path); err == nil && u.Host != "" {
			path = u.Path
			if path == "" {
				path = "/"
			}
		}
		chips[i] = chip{i, fmt.Sprintf(" #%d %s %s %s ", item.ID, item.Request.Method, uiTrunc(path, 22), st), uiStatusColor(item)}
	}
	first := ui.eventIndex
	used := uirunes(chips[first].text)
	avail := r.w - 2
	for first > 0 && used+uirunes(chips[first-1].text)+1 <= avail {
		first--
		used += uirunes(chips[first].text) + 1
	}
	cx := r.x + 1
	for i := first; i < len(chips); i++ {
		c := chips[i]
		w := uirunes(c.text)
		if cx+w > r.x+r.w-1 {
			break
		}
		rect := uiRect{cx, r.y, w, 1}
		fg, bg := c.color, mixUI(uiBG, c.color, 0.14)
		if ui.hovering(rect) {
			bg = mixUI(uiBG, c.color, 0.3)
		}
		attr := uint8(0)
		if i == ui.eventIndex {
			fg, bg, attr = uiDark, c.color, uiBold
		}
		s.text(cx, r.y, c.text, usb(fg, bg, attr))
		ui.addHit(rect, "exchangeIndex", i)
		cx += w + 1
	}
	row1 := r.y + 1
	x := r.x + 1
	tabNames := []string{"Semua", "Request", "Response"}
	for i, name := range tabNames {
		label := fmt.Sprintf(" %d %s ", i+1, name)
		rect := uiRect{x, row1, uirunes(label), 1}
		fg, bg := uiDim, uiBar
		if ui.hovering(rect) {
			fg, bg = uiText, uiBar2
		}
		attr := uint8(0)
		if ui.eventTab == i {
			fg, bg, attr = uiDark, uiAccent, uiBold
		}
		s.text(x, row1, label, usb(fg, bg, attr))
		ui.addHit(rect, "tab", i)
		x += uirunes(label) + 1
	}
	x++
	col := uiStatusColor(*ex)
	badge := " " + uiSpin(now) + " PENDING "
	if ex.Failure != "" {
		badge = " GAGAL "
	} else if ex.Response != nil {
		badge = fmt.Sprintf(" %d %s ", ex.Response.Status, uiStatusText(ex.Response))
	}
	x = s.text(x, row1, badge, usb(uiDark, col, uiBold))
	if ex.Response != nil || ex.Failure != "" {
		x = s.text(x+1, row1, fmt.Sprintf("%d ms", ex.DurationMS), us(uiText))
	}
	if ex.Response != nil {
		x = s.text(x+2, row1, uiFmtBytes(len(ex.Response.Body)), us(uiDim))
	}
	s.text(x+2, row1, uiTrunc(ex.Title, maxUI(0, r.w-x-34)), us(uiFaint))
	chipX := r.x + r.w - 1
	mkChip := func(label, kind string, index int, on bool) {
		value := " " + label + " "
		w := uirunes(value)
		chipX -= w + 1
		rect := uiRect{chipX, row1, w, 1}
		fg, bg := uiDim, uiBar
		if ui.hovering(rect) {
			fg, bg = uiText, uiBar2
		}
		if on {
			fg, bg = uiDark, uiAccent2
		}
		s.text(chipX, row1, value, usb(fg, bg, 0))
		ui.addHit(rect, kind, index)
	}
	mkChip("y salin", "copy", 0, false)
	showcase := "OFF"
	if ui.showcaseMode {
		showcase = "ON"
	}
	mkChip("m showcase "+showcase, "showcase", 0, ui.showcaseMode)
	mkChip("s simpan", "save", 0, false)
	body := uiRect{r.x, r.y + 2, r.w - 1, r.h - 2}
	lines := ui.inspectorLines(*ex, body.w-2, now)
	ui.pageH = body.h
	maxScroll := maxUI(0, len(lines)-body.h)
	if ui.eventTail {
		ui.eventScroll = maxScroll
	}
	ui.eventScroll = clampUI(ui.eventScroll, 0, maxScroll)
	if ui.eventScroll >= maxScroll {
		ui.eventTail = true
	}
	s.clipped(body, func() {
		for i := 0; i < body.h; i++ {
			idx := ui.eventScroll + i
			if idx < len(lines) {
				ui.drawLine(body.x+1, body.y+i, lines[idx], 1, uiBG)
			}
		}
		if ex.Response != nil && !ex.FinishedAt.IsZero() && now.Sub(ex.FinishedAt) < 650*time.Millisecond && now.UnixMilli()/90%2 == 0 {
			cy := minUI(body.h-1, len(lines)-ui.eventScroll)
			s.text(body.x+1, body.y+maxUI(0, cy), "♥", us(uiAccent))
		}
	})
	ui.drawScrollbar(r.x+r.w-1, body.y, body.h, len(lines), ui.eventScroll)
}
func (ui *terminalUI) mascot(now time.Time, items []httpExchange) string {
	for _, ex := range items {
		if ex.Response == nil && ex.Failure == "" {
			if now.UnixMilli()/160%2 == 0 {
				return "(ﾉ◕‿◕)ﾉ*✧"
			}
			return "(ﾉ◕‿◕)ﾉ ✦"
		}
	}
	if ui.activeHTTP {
		return "(ﾉ◕‿◕)ﾉ*✧"
	}
	if !ui.lastResult.IsZero() && now.Sub(ui.lastResult) < 2600*time.Millisecond {
		if ui.lastTone == "ok" {
			return "(◕‿◕)♡"
		}
		return "(╥_╥)"
	}
	if now.UnixMilli()%3200 < 160 {
		return "(-‿-)"
	}
	return "(◕‿◕)"
}
func (ui *terminalUI) drawTopBar(items []httpExchange, now time.Time) {
	s := &ui.screen
	w := ui.width
	s.fill(uiRect{0, 0, w, 1}, uiBar, " ", uiText)
	brand := []rune(" ♡ GOPAY ♡ ")
	head := math.Mod(float64(now.UnixMilli())/70, float64(len(brand)+16)) - 4
	x := 0
	for i, r := range brand {
		glow := math.Max(0, 1-math.Abs(float64(i)-head)/3)
		x = s.text(x, 0, string(r), usb(uiDark, mixUI(uiAccent, 0xfff2a8, glow*0.7), uiBold))
	}
	x = s.text(x, 0, " Merchant Desk ✿ ", usb(uiText, -1, uiBold))
	x++
	for i, c := range ui.crumbs {
		last := i == len(ui.crumbs)-1
		col := uiDim
		attr := uint8(0)
		if last {
			col, attr = uiAccent, uiBold
		}
		x = s.text(x, 0, c, usb(col, -1, attr))
		if !last {
			x = s.text(x, 0, " ❯ ", us(uiFaint))
		}
	}
	clock := now.Format("15:04:05")
	pulse := (math.Sin(float64(now.UnixMilli())/380) + 1) / 2
	rx := w - uirunes(clock) - 2
	s.text(rx, 0, clock, us(uiDim))
	pills := []struct {
		name  string
		ready bool
	}{{"Merchant", ui.merchantReady}, {"Wallet", ui.walletReady}, {"GoBiz", ui.gobizReady}}
	for i := len(pills) - 1; i >= 0; i-- {
		p := pills[i]
		rx -= uirunes(p.name) + 4
		if rx > x+2 {
			char, col, attr := "♡", uiFaint, uint8(0)
			if p.ready {
				char, col, attr = "♥", mixUI(uiOK, uiAccent, pulse*0.6), uiBold
			}
			s.text(rx, 0, char+" "+p.name, usb(col, -1, attr))
		}
	}
	rx -= 18
	if rx > x+2 {
		s.text(rx, 0, "Lokasi "+uiTrunc(ui.outlet, 9), us(uiDim))
	}
	rx -= 12
	if rx > x+2 {
		s.text(rx, 0, ui.mascot(now, items), usb(uiAccent, -1, uiBold))
	}
}
func (ui *terminalUI) drawFooter() {
	s := &ui.screen
	y := ui.height - 1
	s.fill(uiRect{0, y, ui.width, 1}, uiBar, " ", uiText)
	type hint struct{ k, label, action string }
	hints := []hint{}
	if ui.focusHTTP {
		hints = []hint{{"↑↓", "scroll", ""}, {"←→", "riwayat", ""}, {"1-3", "tab", ""}, {"m", "showcase", "showcase"}, {"y", "salin", "copy"}, {"s", "simpan", "save"}, {"Esc", "ke display", "display"}}
	} else {
		switch {
		case ui.inputActive:
			hints = []hint{{"⏎", "kirim", ""}, {"Esc", "batal", ""}, {"^U", "hapus", ""}, {"-", "kosongkan", ""}}
		case ui.menuActive && ui.menuCards:
			hints = []hint{{"↑↓", "pilih", ""}, {"⏎", "buka", ""}, {"1-9", "pintasan", ""}, {"Esc", strings.ToLower(ui.menuBackLabel), ""}}
		case ui.menuActive:
			hints = []hint{{"↑↓", "pilih", ""}, {"⏎", "ok", ""}, {"ketik", "cari", ""}, {"Esc", "batal", ""}}
		case ui.buttonsActive, ui.pauseActive:
			hints = []hint{{"←→", "pilih", ""}, {"⏎", "ok", ""}, {"Esc", "kembali", ""}}
		}
	}
	label := "intip"
	if ui.focusHTTP {
		label = "display"
	}
	hints = append(hints, hint{"Tab", label, "focus"}, hint{"F1", "bantuan", "help"}, hint{"^C", "keluar", ""})
	x := 1
	for _, h := range hints {
		kw := uirunes(h.k) + 2
		total := kw + 1 + uirunes(h.label)
		if x+total > ui.width-2 {
			break
		}
		rect := uiRect{x, y, total, 1}
		hover := h.action != "" && ui.hovering(rect)
		fg, bg := uiText, uiLineColor
		if hover {
			fg, bg = uiDark, uiAccent
		}
		s.text(x, y, " "+h.k+" ", usb(fg, bg, uiBold))
		labelColor := uiDim
		if hover {
			labelColor = uiAccent
		}
		s.text(x+kw, y, " "+h.label, us(labelColor))
		if h.action != "" {
			ui.addHit(rect, h.action, 0)
		}
		x += total + 2
	}
}
func (ui *terminalUI) drawToasts(now time.Time) {
	alive := ui.toasts[:0]
	for _, t := range ui.toasts {
		if now.Sub(t.born) < 2600*time.Millisecond {
			alive = append(alive, t)
		}
	}
	ui.toasts = alive
	for i, t := range ui.toasts {
		glyph := "♥"
		if t.tone == "err" {
			glyph = "✗"
		} else if t.tone == "warn" {
			glyph = "!"
		}
		message := " " + glyph + " " + t.text + " "
		age := float64(now.Sub(t.born).Milliseconds())
		slide := int(math.Round(math.Max(0, 1-age/220) * float64(uirunes(message)+2)))
		color := uiTone(t.tone)
		if t.tone == "dim" {
			color = uiInfo
		}
		fade := 1.0
		if age > 2200 {
			fade = 1 - (age-2200)/400
		}
		ui.screen.text(ui.width-uirunes(message)-2+slide, ui.displayRect.y+1+i, message, usb(mixUI(uiPanel, mixUI(color, uiText, 0.35), fade), mixUI(uiPanel, color, 0.25*fade), uiBold))
	}
}
func (ui *terminalUI) drawRipples(now time.Time) {
	alive := ui.ripples[:0]
	for _, r := range ui.ripples {
		if now.Sub(r.born) < 420*time.Millisecond {
			alive = append(alive, r)
		}
	}
	ui.ripples = alive
	for _, rp := range ui.ripples {
		a := float64(now.Sub(rp.born).Milliseconds()) / 420
		rad := a * 7
		for dy := -5; dy <= 5; dy++ {
			for dx := -12; dx <= 12; dx++ {
				d := math.Sqrt(math.Pow(float64(dx)/2, 2) + float64(dy*dy))
				if math.Abs(d-rad) < 0.9 {
					ui.screen.tint(rp.x+dx, rp.y+dy, uiAccent2, 0.5*(1-a))
				}
			}
		}
		if a < 0.7 {
			hx, hy := rp.x, rp.y-int(math.Floor(a*3))
			if hx >= 0 && hy >= 0 && hx < ui.width && hy < ui.height {
				idx := hy*ui.width + hx
				ui.screen.ch[idx] = "♥"
				ui.screen.fg[idx] = mixUI(uiAccent, uiBG, a)
			}
		}
	}
}
func (ui *terminalUI) drawHelp() {
	rows := [][2]string{
		{"Navigasi", "↑↓ / j k pilih · ⏎ buka · Esc kembali · 1-9 pintasan menu"},
		{"Fokus", "Tab pindah Display ⇄ Intip · klik panel untuk fokus"},
		{"Input", "ketik langsung · ^U/^W/^A/^E edit · paste didukung · Esc batal"},
		{"Intip", "↑↓ PgUp PgDn Home End scroll · ←→ riwayat · 1 2 3 tab"},
		{"", "m showcase (sembunyikan header, sensor data, ganti path) · y salin · s simpan HTTP events"},
		{"Layout", "seret garis pemisah dengan mouse · Ctrl/Alt+↑↓ ubah ukuran"},
		{"Mouse", "klik · hover · roda scroll (di panel yang dikursori) · klik kartu = buka di panel intip"},
		{"Terminal", "Shift+drag = seleksi teks bawaan terminal · ^L gambar ulang"},
	}
	w := minUI(ui.width-4, 92)
	h := len(rows) + 4
	x := (ui.width - w) / 2
	y := maxUI(1, (ui.height-h)/2)
	s := &ui.screen
	s.fill(uiRect{x, y, w, h}, uiBar2, " ", uiText)
	s.text(x, y, "╭"+strings.Repeat("─", maxUI(0, w-2))+"╮", us(uiAccent))
	for i := 1; i < h-1; i++ {
		s.text(x, y+i, "│", us(uiAccent))
		s.text(x+w-1, y+i, "│", us(uiAccent))
	}
	s.text(x, y+h-1, "╰"+strings.Repeat("─", maxUI(0, w-2))+"╯", us(uiAccent))
	s.text(x+2, y+1, "♡ BANTUAN · tekan tombol apa saja untuk menutup (◕‿◕)", usb(uiAccent, -1, uiBold))
	for i, r := range rows {
		key := r[0] + strings.Repeat(" ", maxUI(0, 10-uirunes(r[0])))
		s.text(x+2, y+3+i, key, usb(uiAccent2, -1, uiBold))
		s.text(x+13, y+3+i, uiTrunc(r[1], w-15), us(uiText))
	}
}
func (ui *terminalUI) renderFrame() {
	items := []httpExchange{}
	if ui.inspector != nil {
		ui.inspector.mu.Lock()
		items = append(items, ui.inspector.items...)
		ui.inspector.mu.Unlock()
	}
	ui.mu.Lock()
	defer ui.mu.Unlock()
	w, h := ui.width, ui.height
	if w < 1 || h < 1 {
		return
	}
	if ui.screen.w != w || ui.screen.h != h {
		ui.screen.resize(w, h)
		ui.outputMu.Lock()
		_, _ = ui.output.WriteString("\x1b[2J")
		ui.outputMu.Unlock()
	}
	now := time.Now()
	ui.screen.begin()
	ui.clickables = ui.clickables[:0]
	if w < 64 || h < 18 {
		msg := "Terminalnya kekecilan nih (min 64×18) (╥_╥)"
		ui.screen.text(maxUI(0, (w-uirunes(msg))/2), h/2, msg, usb(uiAccent, -1, uiBold))
	} else {
		ui.layoutRects()
		ui.drawTopBar(items, now)
		ui.drawDisplay(now)
		ui.drawDivider(items, now)
		ui.drawInspector(items, now)
		ui.drawFooter()
		ui.drawToasts(now)
		if ui.helpActive {
			ui.drawHelp()
		}
	}
	ui.drawRipples(now)
	ui.outputMu.Lock()
	ui.screen.flush(ui.output)
	ui.outputMu.Unlock()
}

func readTerminalByte() (byte, bool, error) {
	var c [1]byte
	n, err := syscall.Read(int(os.Stdin.Fd()), c[:])
	if errors.Is(err, syscall.EINTR) {
		return 0, false, nil
	}
	if err != nil {
		return 0, false, err
	}
	return c[0], n > 0, nil
}
func readBracketedPaste() (string, error) {
	var buf strings.Builder
	const end = "\x1b[201~"
	idle := 0
	for {
		b, ok, err := readTerminalByte()
		if err != nil {
			return "", err
		}
		if !ok {
			idle++
			if idle > 8 {
				return buf.String(), nil
			}
			continue
		}
		idle = 0
		buf.WriteByte(b)
		if strings.HasSuffix(buf.String(), end) {
			return strings.TrimSuffix(buf.String(), end), nil
		}
	}
}
func decodeTerminalSequence(sequence string) (terminalKey, error) {
	if sequence == "" {
		return terminalKey{name: "escape"}, nil
	}
	if strings.HasPrefix(sequence, "<") && (strings.HasSuffix(sequence, "M") || strings.HasSuffix(sequence, "m")) {
		pieces := strings.Split(sequence[1:len(sequence)-1], ";")
		if len(pieces) != 3 {
			return terminalKey{name: "unknown"}, nil
		}
		code, err1 := strconv.Atoi(pieces[0])
		x, err2 := strconv.Atoi(pieces[1])
		y, err3 := strconv.Atoi(pieces[2])
		if err1 != nil || err2 != nil || err3 != nil {
			return terminalKey{name: "unknown"}, nil
		}
		result := terminalKey{name: "mouse", mouseX: x - 1, mouseY: y - 1, mouseButton: code & 3, mouseAction: "down"}
		if strings.HasSuffix(sequence, "m") {
			result.mouseAction = "up"
		} else if code&64 != 0 {
			result.mouseAction = "wheel"
			result.mouseWheel = 1
			if code&1 == 0 {
				result.mouseWheel = -1
			}
		} else if code&32 != 0 {
			if code&3 == 3 {
				result.mouseAction = "move"
			} else {
				result.mouseAction = "drag"
			}
		}
		return result, nil
	}
	fin := sequence[len(sequence)-1]
	params := sequence[:len(sequence)-1]
	mod := 0
	if i := strings.IndexByte(params, ';'); i >= 0 {
		parts := strings.Split(params, ";")
		if len(parts) > 1 {
			n, _ := strconv.Atoi(parts[1])
			mod = n - 1
		}
	}
	key := terminalKey{}
	switch fin {
	case 'A':
		key.name = "up"
	case 'B':
		key.name = "down"
	case 'C':
		key.name = "right"
	case 'D':
		key.name = "left"
	case 'H':
		key.name = "home"
	case 'F':
		key.name = "end"
	case 'Z':
		key.name = "shift-tab"
	case 'P':
		key.name = "f1"
	case '~':
		switch params {
		case "1", "7":
			key.name = "home"
		case "4", "8":
			key.name = "end"
		case "2":
			key.name = "insert"
		case "3":
			key.name = "delete"
		case "5":
			key.name = "pageup"
		case "6":
			key.name = "pagedown"
		case "11":
			key.name = "f1"
		case "200":
			paste, err := readBracketedPaste()
			return terminalKey{name: "paste", text: paste}, err
		}
	}
	if key.name == "" {
		return terminalKey{name: "unknown"}, nil
	}
	if mod&4 != 0 {
		if key.name == "up" || key.name == "down" {
			key.name = "ctrl-" + key.name
		}
	}
	if mod&2 != 0 {
		if key.name == "up" || key.name == "down" {
			key.name = "ctrl-" + key.name
		}
	}
	return key, nil
}
func readTerminalKey() (terminalKey, error) {
	b, ok, err := readTerminalByte()
	if err != nil {
		return terminalKey{}, err
	}
	if !ok {
		return terminalKey{name: "idle"}, nil
	}
	if b == 0x1b {
		next, ok, err := readTerminalByte()
		if err != nil {
			return terminalKey{}, err
		}
		if !ok {
			return terminalKey{name: "escape"}, nil
		}
		if next == '[' || next == 'O' {
			var buf strings.Builder
			for i := 0; i < 48; i++ {
				p, available, e := readTerminalByte()
				if e != nil {
					return terminalKey{}, e
				}
				if !available {
					break
				}
				buf.WriteByte(p)
				if p >= 0x40 && p <= 0x7e {
					break
				}
			}
			return decodeTerminalSequence(buf.String())
		}
		return terminalKey{name: "alt", text: strings.ToLower(string(next))}, nil
	}
	switch b {
	case 3:
		return terminalKey{name: "ctrl-c"}, nil
	case 9:
		return terminalKey{name: "tab"}, nil
	case 10, 13:
		return terminalKey{name: "enter"}, nil
	case 8, 127:
		return terminalKey{name: "backspace"}, nil
	case 1:
		return terminalKey{name: "ctrl-a"}, nil
	case 5:
		return terminalKey{name: "ctrl-e"}, nil
	case 11:
		return terminalKey{name: "ctrl-k"}, nil
	case 12:
		return terminalKey{name: "ctrl-l"}, nil
	case 21:
		return terminalKey{name: "ctrl-u"}, nil
	case 23:
		return terminalKey{name: "ctrl-w"}, nil
	}
	if b < 0x20 {
		return terminalKey{name: "control"}, nil
	}
	n := 1
	if b&0xe0 == 0xc0 {
		n = 2
	} else if b&0xf0 == 0xe0 {
		n = 3
	} else if b&0xf8 == 0xf0 {
		n = 4
	}
	encoded := []byte{b}
	for i := 1; i < n; i++ {
		next, ok, e := readTerminalByte()
		if e != nil {
			return terminalKey{}, e
		}
		if !ok {
			break
		}
		encoded = append(encoded, next)
	}
	return terminalKey{name: "text", text: string(encoded)}, nil
}
func (ui *terminalUI) handleGlobalKey(k terminalKey) bool {
	ui.mu.Lock()
	defer ui.mu.Unlock()
	if ui.helpActive {
		ui.helpActive = false
		return true
	}
	if k.name == "f1" || (k.name == "alt" && k.text == "h") {
		ui.helpActive = true
		return true
	}
	if k.name == "ctrl-l" {
		ui.screen.invalidate()
		ui.outputMu.Lock()
		_, _ = ui.output.WriteString("\x1b[2J")
		ui.outputMu.Unlock()
		return true
	}
	if k.name == "ctrl-up" || k.name == "ctrl-down" {
		step := 0.04
		if k.name == "ctrl-up" {
			step = -0.04
		}
		ui.ratio = clampFUI(ui.ratio+step, 0.2, 0.8)
		return true
	}
	if k.name == "tab" || k.name == "shift-tab" {
		ui.focusHTTP = !ui.focusHTTP
		return true
	}
	if ui.focusHTTP {
		ui.inspectorKeyLocked(k)
		return true
	}
	return false
}
func (ui *terminalUI) inspectorKeyLocked(k terminalKey) {
	by := func(d int) { ui.eventTail = false; ui.eventScroll = maxUI(0, ui.eventScroll+d) }
	text := ""
	if k.name == "text" {
		text = k.text
	}
	switch {
	case k.name == "up" || text == "k":
		by(-1)
	case k.name == "down" || text == "j":
		by(1)
	case k.name == "pageup":
		by(-ui.pageH + 1)
	case k.name == "pagedown" || text == " ":
		by(ui.pageH - 1)
	case k.name == "home" || text == "g":
		ui.eventTail = false
		ui.eventScroll = 0
	case k.name == "end":
		ui.eventTail = true
	case k.name == "left" || text == "h":
		ui.eventIndex = maxUI(0, ui.eventIndex-1)
		ui.eventTail = false
		ui.eventScroll = 0
	case k.name == "right" || text == "l":
		ui.eventIndex++
		ui.eventTail = false
		ui.eventScroll = 0
	case text == "1" || text == "2" || text == "3":
		ui.eventTab = int(text[0] - '1')
		ui.eventScroll = 0
		ui.eventTail = true
	case text == "m":
		ui.showcaseMode = !ui.showcaseMode
	case text == "y":
		go ui.copySelectedExchange()
	case text == "s":
		go ui.saveEventsClicked()
	case k.name == "escape" || k.name == "enter":
		ui.focusHTTP = false
	}
}
func (ui *terminalUI) saveEventsClicked() {
	if ui.saveEvents == nil {
		return
	}
	ui.mu.Lock()
	showcase := ui.showcaseMode
	ui.mu.Unlock()
	if err := ui.saveEvents(showcase); err != nil {
		ui.showToast("Tidak bisa menyimpan HTTP event: "+ui.eventPath, "err")
	} else {
		ui.showToast("HTTP event tersimpan: "+ui.eventPath, "ok")
	}
}
func (ui *terminalUI) copySelectedExchange() {
	if ui.inspector == nil {
		return
	}
	ui.inspector.mu.Lock()
	items := append([]httpExchange(nil), ui.inspector.items...)
	ui.inspector.mu.Unlock()
	ui.mu.Lock()
	index, showcase := ui.eventIndex, ui.showcaseMode
	ui.mu.Unlock()
	if index < 0 || index >= len(items) {
		return
	}
	ex := items[index]
	if showcase {
		ex = showcaseExchange(ex)
	}
	headers := func(h http.Header) []string {
		names := make([]string, 0, len(h))
		for k := range h {
			names = append(names, k)
		}
		sort.Strings(names)
		lines := []string{}
		for _, k := range names {
			for _, v := range h[k] {
				lines = append(lines, strings.ToLower(k)+": "+v)
			}
		}
		return lines
	}
	lines := []string{"# " + ex.Title, ex.Request.Method + " " + ex.Request.URL}
	lines = append(lines, headers(ex.Request.Headers)...)
	body := ex.Request.Body
	if body == "" {
		body = "<empty>"
	}
	lines = append(lines, "", body, "")
	if ex.Response != nil {
		lines = append(lines, fmt.Sprintf("HTTP %d %s", ex.Response.Status, uiStatusText(ex.Response)))
		lines = append(lines, headers(ex.Response.Headers)...)
		body := ex.Response.Body
		if body == "" {
			body = "<empty>"
		}
		lines = append(lines, "", body)
	} else if ex.Failure != "" {
		lines = append(lines, ex.Failure)
	} else {
		lines = append(lines, "<no response>")
	}
	text := strings.Join(lines, "\n")
	ui.outputMu.Lock()
	_, _ = ui.output.WriteString("\x1b]52;c;" + base64.StdEncoding.EncodeToString([]byte(text)) + "\a")
	ui.outputMu.Unlock()
	ui.showToast("Exchange disalin ke clipboard (OSC52)", "ok")
}
func stripANSI(value string) string {
	var b strings.Builder
	for i := 0; i < len(value); {
		if value[i] == 0x1b && i+1 < len(value) && value[i+1] == '[' {
			i += 2
			for i < len(value) {
				ch := value[i]
				i++
				if ch >= 0x40 && ch <= 0x7e {
					break
				}
			}
			continue
		}
		b.WriteByte(value[i])
		i++
	}
	return b.String()
}
func removeLastRune(s string) string {
	_, n := utf8.DecodeLastRuneInString(s)
	if n == 0 {
		return s
	}
	return s[:len(s)-n]
}

func (ui *terminalUI) handleMouseKey(k terminalKey) uiClickResult {
	ui.mu.Lock()
	ui.mouseX, ui.mouseY = k.mouseX, k.mouseY
	var result uiClickResult
	if ui.helpActive {
		if k.mouseAction == "down" {
			ui.helpActive = false
		}
		ui.mu.Unlock()
		return result
	}
	if k.mouseAction == "down" && k.mouseButton == 0 {
		ui.ripples = append(ui.ripples, uiRipple{k.mouseX, k.mouseY, time.Now()})
		if ui.dividerRect.contains(k.mouseX, k.mouseY) {
			ui.mouseDragging = true
			ui.mu.Unlock()
			return result
		}
		for i := len(ui.clickables) - 1; i >= 0; i-- {
			h := ui.clickables[i]
			if !h.rect.contains(k.mouseX, k.mouseY) {
				continue
			}
			switch h.kind {
			case "menu":
				ui.menuSelected = h.index
				result = uiClickResult{"menu", h.index}
			case "button":
				ui.buttonsChoice = h.index
				ui.buttonsChosen = true
				result = uiClickResult{"button", h.index}
			case "pause":
				ui.pauseChosen = true
				result = uiClickResult{"pause", 0}
			case "exchange":
				ui.eventIndex = h.index - 1
				ui.eventScroll = 0
				ui.eventTail = false
				ui.focusHTTP = true
			case "exchangeIndex":
				ui.eventIndex = h.index
				ui.eventScroll = 0
				ui.eventTail = false
			case "tab":
				ui.eventTab = h.index
				ui.eventScroll = 0
				ui.eventTail = true
			case "showcase":
				ui.showcaseMode = !ui.showcaseMode
			case "display":
				ui.focusHTTP = false
			case "focus":
				ui.focusHTTP = !ui.focusHTTP
			case "help":
				ui.helpActive = true
			case "copy", "save":
				result = uiClickResult{h.kind, 0}
			}
			ui.mu.Unlock()
			if result.kind == "copy" {
				ui.copySelectedExchange()
			} else if result.kind == "save" {
				ui.saveEventsClicked()
			}
			return result
		}
		ui.focusHTTP = ui.inspectorRect.contains(k.mouseX, k.mouseY)
	} else if k.mouseAction == "up" {
		ui.mouseDragging = false
	} else if k.mouseAction == "drag" || k.mouseAction == "move" {
		if ui.mouseDragging && k.mouseAction == "drag" {
			ui.ratio = clampFUI(float64(k.mouseY-1)/float64(maxUI(1, ui.height-2)), 0.2, 0.8)
		} else if ui.menuActive {
			for _, h := range ui.clickables {
				if h.kind == "menu" && h.rect.contains(k.mouseX, k.mouseY) {
					ui.menuSelected = h.index
					break
				}
			}
		}
	} else if k.mouseAction == "wheel" {
		if ui.inspectorRect.contains(k.mouseX, k.mouseY) || ui.dividerRect.contains(k.mouseX, k.mouseY) {
			ui.eventTail = false
			ui.eventScroll = maxUI(0, ui.eventScroll+k.mouseWheel*3)
		} else if ui.menuActive {
			step := k.mouseWheel
			if !ui.menuCards {
				step *= 2
			}
			maxChoice := len(ui.menuItems) - 1
			if !ui.menuCards {
				maxChoice = len(ui.filteredMenu()) - 1
			}
			ui.menuSelected = clampUI(ui.menuSelected+step, 0, maxUI(0, maxChoice))
		} else {
			ui.displayScroll = maxUI(0, ui.displayScroll-k.mouseWheel*3)
		}
	}
	ui.mu.Unlock()
	return result
}
func (ui *terminalUI) choose(title string, items []string) (int, error) {
	return ui.chooseItems(title, "", items, nil, false, "")
}
func (ui *terminalUI) chooseMenu(title, subtitle string, items []simpleMenuItem, backLabel string) (int, error) {
	labels := make([]string, len(items)+1)
	helps := make([]string, len(items)+1)
	for i, it := range items {
		labels[i], helps[i] = it.Title, it.Help
	}
	labels[len(items)] = backLabel
	n, err := ui.chooseItems(title, subtitle, labels, helps, true, backLabel)
	if err == nil && n == len(items) {
		return -1, nil
	}
	return n, err
}
func (ui *terminalUI) chooseItems(title, subtitle string, items, helps []string, cards bool, backLabel string) (int, error) {
	if len(items) == 0 {
		return -1, errors.New("Belum ada pilihan yang bisa digunakan.")
	}
	ui.mu.Lock()
	ui.pageTitle, ui.pageSubtitle = title, subtitle
	ui.menuItems = append([]string(nil), items...)
	ui.menuHelp = append([]string(nil), helps...)
	ui.menuBackLabel = backLabel
	ui.menuActive = true
	ui.menuCards = cards
	ui.menuSelected, ui.menuTop = 0, 0
	ui.menuFilter = ""
	ui.displayScroll = 0
	ui.focusHTTP = false
	ui.mu.Unlock()
	defer func() {
		ui.mu.Lock()
		ui.menuActive = false
		ui.menuCards = false
		ui.menuItems = nil
		ui.menuHelp = nil
		ui.menuBackLabel = ""
		ui.menuFilter = ""
		ui.menuTop = 0
		ui.mu.Unlock()
	}()
	for {
		k, err := readTerminalKey()
		if err != nil {
			return -1, err
		}
		if k.name == "idle" {
			continue
		}
		if k.name == "ctrl-c" {
			return -1, io.EOF
		}
		if k.name == "mouse" {
			hit := ui.handleMouseKey(k)
			if hit.kind == "menu" {
				if cards {
					return hit.index, nil
				}
				ui.mu.Lock()
				filtered := ui.filteredMenu()
				ui.mu.Unlock()
				if hit.index >= 0 && hit.index < len(filtered) {
					return filtered[hit.index], nil
				}
			}
			continue
		}
		if ui.handleGlobalKey(k) {
			continue
		}
		ui.mu.Lock()
		filtered := ui.filteredMenu()
		selected := ui.menuSelected
		text := ""
		if k.name == "text" {
			text = k.text
		}
		choose := -2
		if cards {
			n := len(items)
			switch {
			case k.name == "up" || text == "k":
				ui.menuSelected = (selected - 1 + n) % n
			case k.name == "down" || text == "j":
				ui.menuSelected = (selected + 1) % n
			case k.name == "home":
				ui.menuSelected = 0
			case k.name == "end":
				ui.menuSelected = n - 1
			case k.name == "enter" || k.name == "right" || text == "l" || text == " ":
				choose = selected
			case k.name == "escape" || k.name == "left" || k.name == "backspace" || text == "0" || text == "q":
				choose = n - 1
			case len(text) == 1 && text[0] >= '1' && text[0] <= '9':
				i := int(text[0] - '1')
				if i < n-1 {
					choose = i
				}
			}
		} else {
			n := len(filtered)
			switch {
			case k.name == "up":
				ui.menuSelected = maxUI(0, selected-1)
			case k.name == "down":
				ui.menuSelected = minUI(maxUI(0, n-1), selected+1)
			case k.name == "pageup":
				ui.menuSelected = maxUI(0, selected-maxUI(1, ui.menuListH))
			case k.name == "pagedown":
				ui.menuSelected = minUI(maxUI(0, n-1), selected+maxUI(1, ui.menuListH))
			case k.name == "home":
				ui.menuSelected = 0
			case k.name == "end":
				ui.menuSelected = maxUI(0, n-1)
			case k.name == "enter":
				if selected < n {
					choose = filtered[selected]
				}
			case k.name == "escape":
				if ui.menuFilter != "" {
					ui.menuFilter = ""
					ui.menuSelected = 0
				} else {
					choose = -1
				}
			case k.name == "backspace":
				ui.menuFilter = removeLastRune(ui.menuFilter)
				ui.menuSelected = 0
			case k.name == "paste":
				ui.menuFilter += strings.NewReplacer("\r", "", "\n", "").Replace(k.text)
				ui.menuSelected = 0
			case len(text) > 0 && uirunes(text) == 1:
				if ui.menuFilter == "" && len(items) <= 9 && text[0] >= '1' && text[0] <= '9' {
					i := int(text[0] - '1')
					if i < len(items) {
						choose = i
					}
				}
				if choose == -2 {
					ui.menuFilter += text
					ui.menuSelected = 0
				}
			}
		}
		ui.mu.Unlock()
		if choose >= -1 {
			return choose, nil
		}
	}
}
func (ui *terminalUI) chooseYesNo(label string, defaultValue bool) (bool, error) {
	ui.mu.Lock()
	ui.buttonsActive = true
	ui.buttonsLabel = label
	ui.buttonsChoice = 1
	if defaultValue {
		ui.buttonsChoice = 0
	}
	ui.buttonsChosen = false
	ui.displayScroll = 0
	ui.focusHTTP = false
	ui.mu.Unlock()
	defer func() {
		ui.mu.Lock()
		ui.buttonsActive = false
		ui.buttonsLabel = ""
		ui.buttonsChosen = false
		ui.mu.Unlock()
	}()
	for {
		k, err := readTerminalKey()
		if err != nil {
			return false, err
		}
		if k.name == "idle" {
			continue
		}
		if k.name == "ctrl-c" {
			return false, io.EOF
		}
		if k.name == "mouse" {
			hit := ui.handleMouseKey(k)
			if hit.kind == "button" {
				return hit.index == 0, nil
			}
			continue
		}
		if ui.handleGlobalKey(k) {
			continue
		}
		ui.mu.Lock()
		text := ""
		if k.name == "text" {
			text = k.text
		}
		done := false
		ans := false
		cancel := false
		switch {
		case k.name == "left" || text == "h":
			ui.buttonsChoice = maxUI(0, ui.buttonsChoice-1)
		case k.name == "right" || text == "l":
			ui.buttonsChoice = minUI(1, ui.buttonsChoice+1)
		case k.name == "enter" || text == " ":
			ans = ui.buttonsChoice == 0
			done = true
		case k.name == "escape":
			cancel = true
		case text == "y":
			ans, done = true, true
		case text == "n":
			done = true
		}
		ui.mu.Unlock()
		if cancel {
			return false, errInputCancelled
		}
		if done {
			return ans, nil
		}
	}
}
func (ui *terminalUI) readLine(o inputOptions) (string, error) {
	ui.mu.Lock()
	ui.inputActive = true
	ui.inputOptions = o
	ui.inputError = ""
	ui.inputLastKey = time.Now()
	ui.inputValue = nil
	ui.inputCursor = 0
	ui.displayScroll = 0
	ui.focusHTTP = false
	ui.mu.Unlock()
	defer func() {
		ui.mu.Lock()
		ui.inputActive = false
		ui.inputOptions = inputOptions{}
		ui.inputValue = nil
		ui.inputError = ""
		ui.inputCursor = 0
		ui.mu.Unlock()
	}()
	for {
		k, err := readTerminalKey()
		if err != nil {
			return "", err
		}
		if k.name == "idle" {
			continue
		}
		if k.name == "ctrl-c" {
			return "", io.EOF
		}
		if k.name == "mouse" {
			ui.handleMouseKey(k)
			continue
		}
		if ui.handleGlobalKey(k) {
			continue
		}
		ui.mu.Lock()
		ui.inputLastKey = time.Now()
		value := ui.inputValue
		pos := ui.inputCursor
		candidate := ""
		accepted := false
		switch k.name {
		case "enter":
			candidate = trimJSWhitespace(string(value))
			if candidate == "" {
				candidate = o.Default
			}
			if o.Validate != nil {
				if problem := o.Validate(candidate); problem != "" {
					ui.inputError = problem
					ui.mu.Unlock()
					continue
				}
			}
			if candidate == "-" {
				candidate = ""
			}
			accepted = true
		case "escape":
			ui.mu.Unlock()
			return "", errInputCancelled
		case "left":
			ui.inputCursor = maxUI(0, pos-1)
		case "right":
			ui.inputCursor = minUI(len(value), pos+1)
		case "home", "ctrl-a":
			ui.inputCursor = 0
		case "end", "ctrl-e":
			ui.inputCursor = len(value)
		case "backspace":
			if pos > 0 {
				ui.inputValue = append(append([]rune(nil), value[:pos-1]...), value[pos:]...)
				ui.inputCursor--
			}
		case "delete":
			if pos < len(value) {
				ui.inputValue = append(append([]rune(nil), value[:pos]...), value[pos+1:]...)
			}
		case "ctrl-u":
			ui.inputValue = append([]rune(nil), value[pos:]...)
			ui.inputCursor = 0
		case "ctrl-k":
			ui.inputValue = append([]rune(nil), value[:pos]...)
		case "ctrl-w":
			start := pos
			for start > 0 && unicode.IsSpace(value[start-1]) {
				start--
			}
			for start > 0 && !unicode.IsSpace(value[start-1]) {
				start--
			}
			ui.inputValue = append(append([]rune(nil), value[:start]...), value[pos:]...)
			ui.inputCursor = start
		case "text", "paste":
			insert := k.text
			if k.name == "paste" {
				insert = strings.NewReplacer("\r", "", "\n", "").Replace(insert)
			}
			addition := []rune(insert)
			ui.inputValue = append(append(append([]rune(nil), value[:pos]...), addition...), value[pos:]...)
			ui.inputCursor += len(addition)
		}
		if k.name == "text" || k.name == "paste" || k.name == "backspace" || k.name == "delete" || k.name == "ctrl-u" || k.name == "ctrl-k" || k.name == "ctrl-w" {
			ui.inputError = ""
		}
		if accepted {
			if !o.SuppressResult {
				shown := candidate
				if o.Record != nil && candidate != "" {
					shown = o.Record(candidate)
				}
				if o.Preview != nil && candidate != "" {
					if p := o.Preview(candidate); p != "" {
						shown = p
					}
				}
				if o.Secret {
					shown = "♥♥♥♥♥♥"
				} else if shown == "" {
					shown = "—"
				}
				msg := o.Label + ": " + shown
				ui.lines = append(ui.lines, msg)
				ui.blocks = append(ui.blocks, uiBlockRef{kind: "note", value: msg, tone: "dim", born: time.Now()})
			}
			ui.displayScroll = 0
			ui.mu.Unlock()
			return candidate, nil
		}
		ui.mu.Unlock()
	}
}
func (ui *terminalUI) waitForTaskReturn(failed bool) error {
	ui.mu.Lock()
	ui.pauseActive, ui.pauseFailed = true, failed
	ui.pauseChosen = false
	ui.focusHTTP = false
	ui.mu.Unlock()
	defer func() { ui.mu.Lock(); ui.pauseActive = false; ui.pauseChosen = false; ui.mu.Unlock() }()
	for {
		k, err := readTerminalKey()
		if err != nil {
			return err
		}
		if k.name == "idle" {
			continue
		}
		if k.name == "ctrl-c" {
			return io.EOF
		}
		if k.name == "mouse" {
			if hit := ui.handleMouseKey(k); hit.kind == "pause" {
				return nil
			}
			continue
		}
		if ui.handleGlobalKey(k) {
			continue
		}
		if k.name == "enter" || k.name == "escape" || (k.name == "text" && k.text == " ") {
			return nil
		}
	}
}

func (ex httpExchange) MarshalJSON() ([]byte, error) {
	type message struct {
		Method  string   `json:"Method"`
		URL     string   `json:"URL"`
		Headers []string `json:"Headers,omitempty"`
		Body    string   `json:"Body"`
	}
	type response struct {
		Status     int      `json:"status"`
		StatusText string   `json:"statusText"`
		Headers    []string `json:"headers,omitempty"`
		Body       string   `json:"body"`
	}
	type item struct {
		ID       int       `json:"id"`
		Title    string    `json:"title"`
		Request  message   `json:"request"`
		Response *response `json:"response,omitempty"`
		Failure  string    `json:"failure,omitempty"`
		Wall0    int64     `json:"wall0"`
		Wall1    *int64    `json:"wall1,omitempty"`
		MS       *int64    `json:"ms,omitempty"`
	}
	pairs := func(h http.Header) []string {
		out := []string{}
		keys := make([]string, 0, len(h))
		for k := range h {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			for _, v := range h.Values(k) {
				out = append(out, strings.ToLower(k)+": "+v)
			}
		}
		return out
	}
	result := item{ID: ex.ID, Title: ex.Title, Request: message{Method: ex.Request.Method, URL: ex.Request.URL, Headers: pairs(ex.Request.Headers), Body: ex.Request.Body}, Wall0: ex.StartedAt.UnixMilli(), Failure: ex.Failure}
	if ex.Response != nil {
		result.Response = &response{Status: ex.Response.Status, StatusText: uiStatusText(ex.Response), Headers: pairs(ex.Response.Headers), Body: ex.Response.Body}
	}
	if !ex.FinishedAt.IsZero() {
		v := ex.FinishedAt.UnixMilli()
		result.Wall1 = &v
		ms := ex.DurationMS
		result.MS = &ms
	}
	return json.Marshal(result)
}

func (inspector *httpInspector) RoundTrip(request *http.Request) (*http.Response, error) {
	started := time.Now()
	var requestBody []byte
	if request.Body != nil {
		var readErr error
		requestBody, readErr = io.ReadAll(request.Body)
		if readErr != nil {
			return nil, readErr
		}
		request.Body = io.NopCloser(bytes.NewReader(requestBody))
	}

	exchange := httpExchange{
		StartedAt: started,
		Request: httpMessage{
			Method: request.Method,
			URL:    request.URL.String(),
			Body:   string(requestBody),
		},
	}
	if inspector.ui != nil {
		inspector.ui.mu.Lock()
		exchange.Title = inspector.ui.httpTitle
		exchange.Details = inspector.ui.httpDetails
		if exchange.Title == "" {
			exchange.Title = inspector.ui.pageTitle
		}
		if exchange.Details == "" {
			exchange.Details = inspector.ui.pageSubtitle
		}
		inspector.ui.mu.Unlock()
	}
	exchange.Request.Headers = request.Header.Clone()
	inspector.mu.Lock()
	exchange.ID = len(inspector.items) + 1
	inspector.items = append(inspector.items, exchange)
	inspector.mu.Unlock()
	inspector.render(exchange)

	response, err := inspector.base.RoundTrip(request)
	if err != nil {
		exchange.Failure = err.Error()
	} else if response != nil {
		var responseBody []byte
		var bodyErr error
		if response.Body != nil {
			responseBody, bodyErr = io.ReadAll(response.Body)
			response.Body = io.NopCloser(bytes.NewReader(responseBody))
		}
		if bodyErr != nil {
			exchange.Failure = bodyErr.Error()
		} else {
			inspectedBody := responseBody
			if strings.EqualFold(response.Header.Get("Content-Encoding"), "gzip") {
				reader, gzipErr := gzip.NewReader(bytes.NewReader(responseBody))
				if gzipErr == nil {
					decodedBody, decodeErr := io.ReadAll(reader)
					_ = reader.Close()
					if decodeErr == nil {
						inspectedBody = decodedBody
					}
				}
			}
			exchange.Response = &httpResponse{
				Status:     response.StatusCode,
				StatusText: response.Status,
				Headers:    response.Header.Clone(),
				Body:       string(inspectedBody),
			}
		}
	}

	exchange.FinishedAt = time.Now()
	exchange.DurationMS = exchange.FinishedAt.Sub(started).Milliseconds()
	inspector.mu.Lock()
	inspector.items[exchange.ID-1] = exchange
	inspector.mu.Unlock()
	inspector.render(exchange)
	return response, err
}

func (inspector *httpInspector) render(exchange httpExchange) {
	if inspector.ui != nil {
		inspector.ui.showExchange(exchange)
		if !exchange.FinishedAt.IsZero() {
			inspector.ui.mu.Lock()
			inspector.ui.lastResult = exchange.FinishedAt
			inspector.ui.lastTone = "ok"
			if exchange.Failure != "" || (exchange.Response != nil && exchange.Response.Status >= 400) {
				inspector.ui.lastTone = "err"
			}
			inspector.ui.mu.Unlock()
		}
	}
}

func printHTTPBody(writer io.Writer, body string) {
	var formatted bytes.Buffer
	if json.Indent(&formatted, []byte(body), "", "  ") == nil {
		fmt.Fprintln(writer, colorJSON(formatted.String()))
		return
	}
	fmt.Fprintln(writer, body)
}

func colorJSON(body string) string {
	var output strings.Builder
	for index := 0; index < len(body); {
		current := body[index]
		switch current {
		case '"':
			start := index
			index++
			for index < len(body) {
				if body[index] == '\\' {
					index += 2
					continue
				}
				if body[index] == '"' {
					index++
					break
				}
				index++
			}
			lookAhead := index
			for lookAhead < len(body) && (body[lookAhead] == ' ' || body[lookAhead] == '\n' || body[lookAhead] == '\t') {
				lookAhead++
			}
			color := ansiJSONString
			if lookAhead < len(body) && body[lookAhead] == ':' {
				color = ansiInfo
			}
			output.WriteString(color)
			output.WriteString(body[start:index])
			output.WriteString(ansiReset)
			if color == ansiInfo {
				output.WriteString(ansiJSONDim)
				output.WriteString(body[index : lookAhead+1])
				output.WriteString(ansiReset)
				index = lookAhead + 1
			}
		case 't', 'f', 'n':
			end := index
			for end < len(body) && ((body[end] >= 'a' && body[end] <= 'z') || (body[end] >= 'A' && body[end] <= 'Z')) {
				end++
			}
			output.WriteString(ansiMagenta)
			output.WriteString(body[index:end])
			output.WriteString(ansiReset)
			index = end
		case '-', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9':
			end := index + 1
			for end < len(body) &&
				((body[end] >= '0' && body[end] <= '9') || body[end] == '.' ||
					body[end] == 'e' || body[end] == 'E' || body[end] == '+' || body[end] == '-') {
				end++
			}
			output.WriteString(ansiOrange)
			output.WriteString(body[index:end])
			output.WriteString(ansiReset)
			index = end
		case '{', '}', '[', ']', ',':
			output.WriteString(ansiJSONDim)
			output.WriteByte(current)
			output.WriteString(ansiReset)
			index++
		default:
			output.WriteByte(current)
			index++
		}
	}
	return output.String()
}

func showcaseBody(body string) string {
	if body == "" {
		return ""
	}
	if !json.Valid([]byte(body)) {
		return "[isi body disembunyikan di mode showcase]"
	}
	var value any
	if err := json.Unmarshal([]byte(body), &value); err != nil {
		return "[isi body disembunyikan di mode showcase]"
	}
	sanitized, err := json.MarshalIndent(uiMaskJSON(value), "", "  ")
	if err != nil {
		return "[isi body disembunyikan di mode showcase]"
	}
	return string(sanitized)
}

func showcaseExchange(exchange httpExchange) httpExchange {
	exchange.Request.URL = businessPathLabel(exchange)
	exchange.Request.Headers = nil
	exchange.Request.Body = showcaseBody(exchange.Request.Body)
	if exchange.Response != nil {
		response := *exchange.Response
		response.Headers = nil
		response.Body = showcaseBody(response.Body)
		exchange.Response = &response
	}
	if exchange.Failure != "" {
		exchange.Failure = "Request gagal; detail error disembunyikan di mode showcase."
	}
	return exchange
}

func (inspector *httpInspector) save(showcase bool) error {
	inspector.mu.Lock()
	items := append([]httpExchange(nil), inspector.items...)
	inspector.mu.Unlock()
	if len(items) == 0 {
		return errors.New("belum ada HTTP event untuk disimpan")
	}
	if showcase {
		for index := range items {
			items[index] = showcaseExchange(items[index])
		}
	}
	content, err := json.MarshalIndent(items, "", "  ")
	if err != nil {
		return err
	}
	return writePrivateFile(inspector.path, append(content, '\n'))
}

func writePrivateFile(path string, content []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	temporaryPath := path + ".tmp"
	if err := os.WriteFile(temporaryPath, content, 0o600); err != nil {
		return err
	}
	if err := os.Chmod(temporaryPath, 0o600); err != nil {
		return err
	}
	return os.Rename(temporaryPath, path)
}

func newDemoApp(ui *terminalUI) (*demoApp, error) {
	sessionPath := os.Getenv("GOPAY_SESSION_PATH")
	if sessionPath == "" {
		sessionPath = filepath.Join(".", ".gopay-session.json")
	}
	eventPath := os.Getenv("GOPAY_HTTP_EVENTS_PATH")
	if eventPath == "" {
		eventPath = filepath.Join(".", "gopay-http-events.json")
	}
	session := demoSession{OutletID: sdk.DefaultOutlet, SessionID: demoUUID(), UniqueID: demoUniqueID()}
	loaded := false
	if content, err := os.ReadFile(sessionPath); err == nil {
		if err := json.Unmarshal(content, &session); err != nil {
			return nil, fmt.Errorf("membaca sesi %s: %w", sessionPath, err)
		}
		loaded = true
	} else if !errors.Is(err, os.ErrNotExist) {
		return nil, fmt.Errorf("membaca sesi %s: %w", sessionPath, err)
	}
	if session.SessionID == "" {
		session.SessionID = demoUUID()
	}
	if session.UniqueID == "" {
		session.UniqueID = demoUniqueID()
	}
	if session.OutletID == "" {
		session.OutletID = sdk.DefaultOutlet
	}

	inspector := &httpInspector{base: http.DefaultTransport, path: eventPath, ui: ui}
	http.DefaultTransport = inspector

	options := sdk.GopayClientOptions{
		OutletID:                    session.OutletID,
		SessionID:                   session.SessionID,
		UniqueID:                    session.UniqueID,
		DeviceToken:                 session.DeviceToken,
		NativeDeviceToken:           session.NativeDeviceToken,
		WebDeviceToken:              session.WebDeviceToken,
		GMABaseURL:                  os.Getenv("GMA_BASE_URL"),
		AuthBaseURL:                 os.Getenv("AUTH_BASE_URL"),
		GoBizBaseURL:                os.Getenv("GOBIZ_BASE_URL"),
		CustomerWebBaseURL:          os.Getenv("CUSTOMER_WEB_BASE_URL"),
		CustomerRefreshTokenBaseURL: os.Getenv("CUSTOMER_REFRESH_TOKEN_BASE_URL"),
		CustomerIdentityBaseURL:     os.Getenv("CUSTOMER_IDENTITY_BASE_URL"),
	}
	clientID := os.Getenv("GOPAY_CUSTOMER_CLIENT_ID")
	clientSecret := os.Getenv("GOPAY_CUSTOMER_CLIENT_SECRET")
	externalUserToken := os.Getenv("GOPAY_CUSTOMER_EXTERNAL_USER_TOKEN")
	if clientID != "" && clientSecret != "" && externalUserToken != "" {
		options.GoPayCustomerRefresh = &sdk.GoPayCustomerRefreshCredentials{
			ClientID:          clientID,
			ClientSecret:      clientSecret,
			ExternalUserToken: externalUserToken,
		}
	}
	client := sdk.NewGopayClient(options)
	ui.inspector = inspector
	ui.saveEvents = inspector.save
	ui.eventPath = eventPath
	app := &demoApp{
		ui:          ui,
		client:      client,
		merchant:    client.GMA(),
		customer:    client.GopayCustomer(),
		business:    client.GobizWeb(),
		session:     session,
		sessionPath: sessionPath,
		loaded:      loaded,
		inspector:   inspector,
	}
	client.Ev.On(sdk.EventClientTokenUpdate, func(sdk.TokenEvent) {
		ui.setSessionStatus(
			client.Tokens.GMA.AccessToken != "",
			client.Tokens.GoPayCustomer.AccessToken != "",
			client.Tokens.GoBizWeb.AccessToken != "",
			app.session.OutletID,
		)
		if err := app.saveSession(); err != nil {
			fmt.Fprintf(os.Stderr, "%sTidak bisa menyimpan sesi: %v%s\n", ansiRed, err, ansiReset)
		}
	})
	app.merchant.UseCredentials(session.Tokens.GMA)
	app.customer.UseCredentials(sdk.GoPayCustomerTokenUpdate{
		AccessToken:   session.Tokens.GoPayCustomer.AccessToken,
		RefreshToken:  session.Tokens.GoPayCustomer.RefreshToken,
		IdentityToken: &session.Tokens.GoPayCustomer.IdentityToken,
	})
	app.business.UseCredentials(session.Tokens.GoBizWeb)
	ui.setSessionStatus(
		client.Tokens.GMA.AccessToken != "",
		client.Tokens.GoPayCustomer.AccessToken != "",
		client.Tokens.GoBizWeb.AccessToken != "",
		session.OutletID,
	)
	return app, nil
}

func (app *demoApp) saveSession() error {
	app.session.Tokens = app.client.Tokens
	if err := writePrivateJSON(app.sessionPath, app.session); err != nil {
		app.ui.showToast("Tidak bisa menyimpan sesi: "+app.sessionPath, "err")
		return nil
	}
	app.loaded = true
	app.ui.showToast("Sesi tersimpan", "ok")
	return nil
}

func writePrivateJSON(path string, value demoSession) error {
	content, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	return writePrivateFile(path, append(content, '\n'))
}

func stringPointer(value string) *string {
	return &value
}

func boolPointer(value bool) *bool {
	return &value
}

func digitsOnly(value string) string {
	var digits strings.Builder
	for _, character := range value {
		if character >= '0' && character <= '9' {
			digits.WriteRune(character)
		}
	}
	return digits.String()
}

func normalizeIndonesianPhone(value string) (string, error) {
	digits := digitsOnly(value)
	switch {
	case strings.HasPrefix(digits, "62"):
		digits = digits[2:]
	case strings.HasPrefix(digits, "0"):
		digits = digits[1:]
	}
	if len(digits) < 8 || len(digits) > 15 {
		return "", errors.New("Masukkan nomor ponsel Indonesia yang valid.")
	}
	return digits, nil
}

func verificationToken(response sdk.AuthCvsVerifyResponse) string {
	value := response.Data.VerificationToken
	if value == "" {
		value = response.Data.TwoFAToken
	}
	if len(value) >= len("Bearer") && strings.EqualFold(value[:len("Bearer")], "Bearer") {
		remainder := value[len("Bearer"):]
		if remainder != "" {
			first, _ := utf8.DecodeRuneInString(remainder)
			if unicode.IsSpace(first) || first == '\uFEFF' {
				return strings.TrimLeftFunc(remainder, func(character rune) bool {
					return unicode.IsSpace(character) || character == '\uFEFF'
				})
			}
		}
	}
	return value
}

func (app *demoApp) presentCustomerSummary(title, details string, _ sdk.CustomerResponse, body string) {
	app.ui.presentLatestCardText(title, details, true, body)
}

func (app *demoApp) presentGMASummary(title, details string, _ sdk.GMASuccessResponse, body string) {
	app.ui.presentLatestCardText(title, details, true, body)
}

func rawScalarText(value json.RawMessage) string {
	var text string
	if json.Unmarshal(value, &text) == nil {
		return text
	}
	return strings.TrimSpace(string(value))
}

func (app *demoApp) connectMerchant() error {
	phoneInput, err := app.ask("Nomor ponsel GoPay Merchant (boleh 08…, 8…, atau +62…)")
	if err != nil {
		return err
	}
	phone, err := normalizeIndonesianPhone(phoneInput)
	if err != nil {
		return err
	}
	app.ui.setHTTPEvent("Memeriksa akun merchant", "Nomor ponsel: disembunyikan")
	eligibility, err := app.merchant.CheckMerchantLogin(sdk.GMAEligibilityRequest{Phone: phone})
	if err != nil {
		return err
	}
	eligibilityStatus := "tidak"
	if eligibility.Success {
		eligibilityStatus = "ya"
	}
	app.ui.presentLatestCardText("Memeriksa akun merchant", "Nomor ponsel: disembunyikan", true, "Akun dapat melanjutkan: "+eligibilityStatus)
	if !eligibility.Success {
		return errors.New("Akun ini belum bisa melanjutkan proses masuk.")
	}

	transactionID := demoUUID()
	app.ui.setHTTPEvent("Menyiapkan kode masuk", "Nomor ponsel: disembunyikan")
	methods, err := app.merchant.GetMerchantLoginOptions(sdk.AuthLoginMethodsRequest{
		PhoneNumber:               phone,
		CountryCode:               "+62",
		Email:                     "",
		DeviceVerificationTokenID: "",
		ClientID:                  demoAuthClientID,
		ClientSecret:              demoAuthClientSecret,
	}, transactionID)
	if err != nil {
		return err
	}
	methodNames := map[string]string{"otp_wa": "WhatsApp (kode via WA)", "otp_sms": "SMS", "otp_email": "Email"}
	methodNamesFromService := make([]string, len(methods.Data.Methods))
	for index, method := range methods.Data.Methods {
		methodNamesFromService[index] = firstNonEmptyDemo(methodNames[method], method)
	}
	suggestedMethod := "tidak ditentukan layanan"
	if methods.Data.DefaultMethod != "" {
		suggestedMethod = firstNonEmptyDemo(methodNames[methods.Data.DefaultMethod], methods.Data.DefaultMethod)
	}
	app.ui.presentLatestCardText(
		"Menyiapkan kode masuk",
		"Nomor ponsel: disembunyikan",
		true,
		"Metode dari layanan: "+strings.Join(methodNamesFromService, ", ")+"\nDisarankan: "+suggestedMethod,
	)
	if !methods.Success {
		return errors.New("Metode masuk tidak tersedia untuk akun ini.")
	}
	choices := append([]string(nil), methods.Data.Methods...)
	if methods.Data.DefaultMethod != "" {
		found := false
		for _, method := range choices {
			if method == methods.Data.DefaultMethod {
				found = true
			}
		}
		if !found {
			choices = append([]string{methods.Data.DefaultMethod}, choices...)
		}
	}
	labels := make([]string, len(choices))
	for index, method := range choices {
		labels[index] = methodNames[method]
		if labels[index] == "" {
			labels[index] = method
		}
		if method == methods.Data.DefaultMethod {
			labels[index] += " · disarankan"
		}
	}
	methodIndex, err := app.choose("Pilih cara menerima kode masuk:", labels)
	if err != nil {
		return err
	}
	if methodIndex < 0 {
		return nil
	}
	selectedMethod := choices[methodIndex]
	var multipleMethods *bool
	if methods.Data.IsMultipleMethod != nil {
		multipleMethods = methods.Data.IsMultipleMethod
	}
	app.ui.setHTTPEvent(
		"Mengirim kode masuk",
		fmt.Sprintf("Nomor ponsel: disembunyikan\nCara menerima kode: %s", firstNonEmptyDemo(methodNames[selectedMethod], selectedMethod)),
	)
	initiation, err := app.merchant.SendLoginCode(sdk.AuthCvsInitiateRequest{
		VerificationID:            methods.Data.VerificationID,
		Flow:                      "login_1fa",
		VerificationMethod:        selectedMethod,
		CountryCode:               "+62",
		EmailAddress:              nil,
		ClientID:                  demoAuthClientID,
		PhoneNumber:               phone,
		ClientSecret:              demoAuthClientSecret,
		IsMultipleMethod:          multipleMethods,
		DeviceVerificationTokenID: nil,
	}, transactionID)
	if err != nil {
		return err
	}
	otpLength := "sesuai pesan yang diterima"
	if initiation.Data.OTPLength > 0 {
		otpLength = strconv.Itoa(initiation.Data.OTPLength)
	}
	app.ui.presentLatestCardText(
		"Mengirim kode masuk",
		fmt.Sprintf("Nomor ponsel: disembunyikan\nCara menerima kode: %s", firstNonEmptyDemo(methodNames[selectedMethod], selectedMethod)),
		true,
		"Kode masuk dikirim.\nPanjang kode: "+otpLength,
	)
	if initiation.Data.OTPToken == "" && initiation.Data.ChallengeID == "" {
		return errors.New("Layanan tidak mengirim detail kode masuk yang diperlukan.")
	}
	otp, err := app.askSecret("Masukkan kode yang kamu terima")
	if err != nil {
		return err
	}
	verificationData := sdk.AuthCvsVerifyData{OTP: otp}
	if initiation.Data.OTPToken != "" {
		verificationData.OTPToken = stringPointer(initiation.Data.OTPToken)
	} else {
		verificationData.ChallengeID = stringPointer(initiation.Data.ChallengeID)
	}
	app.ui.setHTTPEvent("Memeriksa kode masuk", "Nomor ponsel dan kode: disembunyikan")
	verified, err := app.merchant.VerifyLoginCode(sdk.AuthCvsVerifyRequest{
		ClientID:           demoAuthClientID,
		ClientSecret:       demoAuthClientSecret,
		Flow:               "login_1fa",
		VerificationMethod: selectedMethod,
		VerificationID:     methods.Data.VerificationID,
		Data:               verificationData,
	}, transactionID)
	if err != nil {
		return err
	}
	app.ui.presentLatestCardText("Memeriksa kode masuk", "Nomor ponsel dan kode: disembunyikan", true, "Kode diterima. Melanjutkan proses masuk.")
	verifiedWith := verificationToken(verified)
	if verifiedWith == "" {
		return errors.New("respons verifikasi tidak menyertakan token untuk melanjutkan")
	}
	app.ui.setHTTPEvent("Memuat profil usaha", "Mencari profil usaha yang terhubung dengan akun ini.")
	accounts, err := app.merchant.ListMerchantAccounts(sdk.AuthAccountListRequest{
		ClientID:     demoAuthClientID,
		ClientSecret: demoAuthClientSecret,
	}, verifiedWith, transactionID)
	if err != nil {
		return err
	}
	app.ui.presentLatestCardText(
		"Memuat profil usaha",
		"Mencari profil usaha yang terhubung dengan akun ini.",
		true,
		fmt.Sprintf("Profil usaha tersedia: %d\nKode verifikasi: disembunyikan", len(accounts.Data.AccountList)),
	)
	if len(accounts.Data.AccountList) == 0 {
		return errors.New("Belum ada pilihan yang bisa digunakan.")
	}
	accountLabels := make([]string, len(accounts.Data.AccountList))
	for index, account := range accounts.Data.AccountList {
		accountLabels[index] = "Profil " + account.AccountID
	}
	accountIndex, err := app.choose("Pilih profil usaha:", accountLabels)
	if err != nil {
		return err
	}
	if accountIndex < 0 {
		return nil
	}
	accountID := accounts.Data.AccountList[accountIndex].AccountID
	app.ui.setHTTPEvent(
		"Menyelesaikan proses masuk",
		"Profil usaha: "+accountID+"\nAkses akun: disembunyikan",
	)
	exchanged, err := app.merchant.CompleteMerchantSignIn(sdk.AuthTokenExchangeRequest{
		GrantType:    "cvs",
		AccountID:    stringPointer(accountID),
		Token:        accounts.Data.OneFAToken,
		ClientID:     demoAuthClientID,
		ClientSecret: demoAuthClientSecret,
		ExtUserToken: nil,
	}, sdk.AuthTokenExchangeOptions{TransactionID: transactionID})
	if err != nil {
		var apiError *sdk.GMAAPIError
		if !errors.As(err, &apiError) || apiError.Service != sdk.ServiceAuth ||
			apiError.Status != http.StatusForbidden ||
			string(apiError.Code) != `"auth:error:need_2fa"` {
			return err
		}
		app.ui.presentLatestCardText(
			"Menyelesaikan proses masuk",
			"Profil usaha: "+accountID+"\nAkses akun: disembunyikan",
			true,
			"Akun meminta satu langkah keamanan tambahan.\nLanjutkan dengan kode yang dikirim.",
		)
		app.ui.mu.Lock()
		if len(app.ui.cards) > 0 {
			app.ui.cards[len(app.ui.cards)-1].Failed = false
			app.ui.cards[len(app.ui.cards)-1].Warning = true
		}
		app.ui.mu.Unlock()
		return app.finishMerchantSecondFactor(apiError, phone, transactionID)
	}
	app.ui.presentLatestCardText(
		"Menyelesaikan proses masuk",
		"Profil usaha: "+accountID+"\nAkses akun: disembunyikan",
		true,
		"Akun merchant tersambung.\nNilai akses disimpan dengan aman.",
	)
	if exchanged.Data.DeviceToken != "" {
		app.session.DeviceToken = exchanged.Data.DeviceToken
		app.session.NativeDeviceToken = exchanged.Data.DeviceToken
	}
	app.customer.UseCredentials(sdk.GoPayCustomerTokenUpdate{IdentityToken: stringPointer("")})
	app.session.Tokens = app.client.Tokens
	app.saveSession()
	return nil
}

func (app *demoApp) finishMerchantSecondFactor(apiError *sdk.GMAAPIError, phone, transactionID string) error {
	var challenge sdk.APIErrorBody
	if err := json.Unmarshal(apiError.Body, &challenge); err != nil {
		return apiError
	}
	twoFactorToken := challenge.Data.TwoFAToken
	if twoFactorToken == "" {
		twoFactorToken = challenge.Data.TwoFATokenAlias
	}
	defaultMethod := challenge.Data.DefaultMethod
	if defaultMethod == "" && len(challenge.Data.Methods) > 0 {
		defaultMethod = challenge.Data.Methods[0]
	}
	if defaultMethod == "" || challenge.Data.VerificationID == "" || twoFactorToken == "" {
		return apiError
	}
	choices := append([]string(nil), challenge.Data.Methods...)
	if defaultMethod != "" {
		found := false
		for _, method := range choices {
			if method == defaultMethod {
				found = true
			}
		}
		if !found {
			choices = append([]string{defaultMethod}, choices...)
		}
	}
	names := make([]string, len(choices))
	methodNames := map[string]string{"otp_wa": "WhatsApp (kode via WA)", "otp_sms": "SMS", "otp_email": "Email"}
	for index, method := range choices {
		names[index] = firstNonEmptyDemo(methodNames[method], method)
		if method == defaultMethod {
			names[index] += " · disarankan"
		}
	}
	choice, err := app.choose("Pilih cara menerima kode keamanan tambahan:", names)
	if err != nil || choice < 0 {
		return err
	}
	selectedMethod := choices[choice]
	isMultipleMethod := challenge.Data.IsMultipleMethod
	if isMultipleMethod == nil && len(challenge.Data.Methods) > 1 {
		isMultipleMethod = boolPointer(true)
	}
	app.ui.setHTTPEvent("Mengirim kode keamanan tambahan", "Nomor ponsel: disembunyikan\nKode keamanan: dikirim")
	initiation, err := app.merchant.SendLoginCode(sdk.AuthCvsInitiateRequest{
		VerificationID:            challenge.Data.VerificationID,
		Flow:                      "login_2fa",
		VerificationMethod:        selectedMethod,
		CountryCode:               "+62",
		ClientID:                  demoAuthClientID,
		PhoneNumber:               phone,
		ClientSecret:              demoAuthClientSecret,
		IsMultipleMethod:          isMultipleMethod,
		DeviceVerificationTokenID: nil,
		TwoFAToken:                stringPointer(twoFactorToken),
	}, transactionID)
	if err != nil {
		return err
	}
	otpLength := "sesuai pesan yang diterima"
	if initiation.Data.OTPLength > 0 {
		otpLength = strconv.Itoa(initiation.Data.OTPLength)
	}
	app.ui.presentLatestCardText(
		"Mengirim kode keamanan tambahan",
		"Nomor ponsel: disembunyikan\nKode keamanan: dikirim",
		true,
		"Kode tambahan dikirim.\nPanjang kode: "+otpLength,
	)
	if initiation.Data.OTPToken == "" && initiation.Data.ChallengeID == "" {
		return errors.New("Layanan tidak mengirim detail kode keamanan tambahan.")
	}
	otp, err := app.askSecret("Masukkan kode keamanan tambahan")
	if err != nil {
		return err
	}
	data := sdk.AuthCvsVerifyData{OTP: otp}
	if initiation.Data.OTPToken != "" {
		data.OTPToken = stringPointer(initiation.Data.OTPToken)
	} else {
		data.ChallengeID = stringPointer(initiation.Data.ChallengeID)
	}
	app.ui.setHTTPEvent("Memeriksa kode keamanan tambahan", "Kode: disembunyikan")
	verified, err := app.merchant.VerifyLoginCode(sdk.AuthCvsVerifyRequest{
		ClientID:           demoAuthClientID,
		ClientSecret:       demoAuthClientSecret,
		Flow:               "login_2fa",
		VerificationMethod: selectedMethod,
		VerificationID:     challenge.Data.VerificationID,
		Data:               data,
	}, transactionID)
	if err != nil {
		return err
	}
	app.ui.presentLatestCardText("Memeriksa kode keamanan tambahan", "Kode: disembunyikan", true, "Kode keamanan diterima.")
	verifiedWith := verificationToken(verified)
	app.ui.setHTTPEvent("Menyelesaikan proses masuk", "Menyelesaikan verifikasi keamanan akun.")
	exchanged, err := app.merchant.CompleteMerchantSignIn(sdk.AuthTokenExchangeRequest{
		GrantType:    "challenge",
		Token:        twoFactorToken,
		ClientID:     demoAuthClientID,
		ClientSecret: demoAuthClientSecret,
		ExtUserToken: nil,
	}, sdk.AuthTokenExchangeOptions{TransactionID: transactionID, VerificationToken: verifiedWith})
	if err != nil {
		return err
	}
	app.ui.presentLatestCardText(
		"Menyelesaikan proses masuk",
		"Menyelesaikan verifikasi keamanan akun.",
		true,
		"Akun merchant tersambung.\nNilai akses disimpan dengan aman.",
	)
	if exchanged.Data.DeviceToken != "" {
		app.session.DeviceToken = exchanged.Data.DeviceToken
		app.session.NativeDeviceToken = exchanged.Data.DeviceToken
	}
	app.customer.UseCredentials(sdk.GoPayCustomerTokenUpdate{IdentityToken: stringPointer("")})
	app.session.Tokens = app.client.Tokens
	if err := app.saveSession(); err != nil {
		return err
	}
	return nil
}

func (app *demoApp) completeOTPLogin() error {
	otpToken, err := app.ask("OTP token dari alur OTP yang sudah dimulai")
	if err != nil {
		return err
	}
	otp, err := app.askSecret("Kode OTP")
	if err != nil {
		return err
	}
	app.ui.setHTTPEvent("Menyelesaikan proses masuk", "OTP token dan kode: disembunyikan")
	response, err := app.merchant.CompleteOTPLogin(sdk.GMAOTPTokenRequest{OTPToken: otpToken, OTP: otp})
	if err != nil {
		return err
	}
	if response.Data.DeviceToken != "" {
		app.session.DeviceToken = response.Data.DeviceToken
		app.session.NativeDeviceToken = response.Data.DeviceToken
	}
	if err := app.saveSession(); err != nil {
		return err
	}
	printSuccess("Masuk GoPay Merchant selesai.")
	return nil
}

func (app *demoApp) refreshMerchant() error {
	if app.client.Tokens.GMA.RefreshToken == "" {
		return app.connectMerchant()
	}
	app.ui.setHTTPEvent("Memperbarui akun merchant", "Memperbarui koneksi GoPay Merchant yang tersimpan.")
	response, err := app.merchant.RefreshMerchantSession()
	if err != nil {
		return err
	}
	app.ui.presentLatestCardText(
		"Memperbarui akun merchant",
		"Memperbarui koneksi GoPay Merchant yang tersimpan.",
		true,
		"Akun merchant berhasil diperbarui.\nNilai akses disimpan dengan aman.",
	)
	if response.Data.DeviceToken != "" {
		app.session.DeviceToken = response.Data.DeviceToken
		app.session.NativeDeviceToken = response.Data.DeviceToken
	}
	if err := app.saveSession(); err != nil {
		return err
	}
	return nil
}

func (app *demoApp) showMerchantAndLocations() error {
	if err := app.ensureMerchant(); err != nil {
		return err
	}
	app.ui.setHTTPEvent("Ringkasan usaha", "Outlet aktif: "+app.session.OutletID)
	profile, err := app.merchant.GetBusinessProfile(app.session.OutletID)
	if err != nil {
		return err
	}
	var profileData merchantProfileData
	if err := json.Unmarshal(profile.Data, &profileData); err != nil {
		return err
	}
	app.presentGMASummary(
		"Ringkasan usaha",
		"Outlet aktif: "+app.session.OutletID,
		profile,
		fmt.Sprintf("Usaha: %s\nPemilik: %s\nEmail: %s\nLokasi: %s\nStatus verifikasi: %s",
			profileData.Merchant.OutletName,
			profileData.User.FullName,
			profileData.User.Email,
			profileData.Merchant.OutletCity,
			profileData.Merchant.KYCStatus,
		),
	)
	app.ui.setHTTPEvent("Lokasi usaha", "Memuat lokasi usaha yang tersedia untuk akun ini.")
	outlets, err := app.merchant.ListBusinessLocations()
	if err != nil {
		return err
	}
	var outletData outletListData
	if err := json.Unmarshal(outlets.Data, &outletData); err != nil {
		return err
	}
	outletLines := make([]string, len(outletData.Outlets))
	for index, outlet := range outletData.Outlets {
		outletLines[index] = fmt.Sprintf("%s · %s · %s", outlet.OutletName, outlet.OutletCity, outlet.ID)
	}
	outletBody := strings.Join(outletLines, "\n")
	if outletBody == "" {
		outletBody = "Belum ada lokasi usaha."
	}
	app.presentGMASummary("Lokasi usaha", "Memuat lokasi usaha yang tersedia untuk akun ini.", outlets, outletBody)
	switch len(outletData.Outlets) {
	case 0:
		fmt.Printf("%s· Profil usaha: %s%s\n", ansiGreen, profileData.Merchant.OutletName, ansiReset)
		return nil
	case 1:
		selected := outletData.Outlets[0]
		app.merchant.SelectBusinessLocation(selected.ID)
		app.session.OutletID = selected.ID
		app.ui.setSessionStatus(
			app.client.Tokens.GMA.AccessToken != "",
			app.client.Tokens.GoPayCustomer.AccessToken != "",
			app.client.Tokens.GoBizWeb.AccessToken != "",
			selected.ID,
		)
		return app.saveSession()
	}
	labels := make([]string, len(outletData.Outlets))
	for index, outlet := range outletData.Outlets {
		labels[index] = fmt.Sprintf("%s · %s", outlet.OutletName, outlet.OutletCity)
	}
	choice, err := app.choose("Pilih lokasi usaha yang aktif:", labels)
	if err != nil || choice < 0 {
		return err
	}
	selected := outletData.Outlets[choice]
	app.merchant.SelectBusinessLocation(selected.ID)
	app.session.OutletID = selected.ID
	app.ui.setSessionStatus(
		app.client.Tokens.GMA.AccessToken != "",
		app.client.Tokens.GoPayCustomer.AccessToken != "",
		app.client.Tokens.GoBizWeb.AccessToken != "",
		selected.ID,
	)
	if err := app.saveSession(); err != nil {
		return err
	}
	printSuccess("Lokasi aktif: " + selected.OutletName)
	return nil
}

func (app *demoApp) createQRISPayment() error {
	if err := app.ensureMerchant(); err != nil {
		return err
	}
	amount, err := app.askAmount("Nominal pembayaran")
	if err != nil {
		return err
	}
	label, err := app.ask("Catatan untuk pembayaran (opsional)")
	if err != nil {
		return err
	}
	app.ui.setHTTPEvent(
		"Membuat pembayaran QRIS",
		fmt.Sprintf("Nominal: %s\nCatatan: %s\nLokasi usaha: %s", formatIDRDemo(amount), firstNonEmptyDemo(label, "tanpa catatan"), app.session.OutletID),
	)
	response, err := app.merchant.CreateQRISPayment(sdk.CreateQRISOptions{
		GrossAmount: json.RawMessage(strconv.FormatInt(amount, 10)),
		Label:       label,
		OutletID:    app.session.OutletID,
	})
	if err != nil {
		return err
	}
	var payment transactionSummaryData
	if err := json.Unmarshal(response.Data, &payment); err != nil {
		return err
	}
	parsedAmount, parseErr := strconv.ParseFloat(rawScalarText(payment.GrossAmount), 64)
	if parseErr != nil {
		return parseErr
	}
	app.presentGMASummary(
		"Membuat pembayaran QRIS",
		fmt.Sprintf("Nominal: %s\nCatatan: %s\nLokasi usaha: %s", formatIDRDemo(int64(amount)), firstNonEmptyDemo(label, "tanpa catatan"), app.session.OutletID),
		response,
		fmt.Sprintf(
			"Nominal: %s\nNomor pembayaran: %s\nStatus: %s\nBerlaku sampai: %s\nLink pembayaran: %s\nKode QR: %s",
			formatIDRDemo(int64(parsedAmount)), payment.OrderID, payment.TransactionStatus, payment.ExpiryTime, payment.PaymentLink, payment.QRString,
		),
	)
	fmt.Printf("%s✓ Pembayaran %s siap dibagikan.%s\n", ansiGreen, payment.OrderID, ansiReset)
	return nil
}

func (app *demoApp) transactionMenu() error {
	app.ui.pushCrumb("Transaksi")
	defer app.ui.popCrumb("Transaksi")
	for {
		items := []simpleMenuItem{
			{Title: "Cari pembayaran", Help: "Lihat status dan rincian pembayaran."},
			{Title: "Kembalikan dana", Help: "Kirim pengembalian dana ke pelanggan."},
			{Title: "Batalkan pembayaran", Help: "Batalkan pembayaran QRIS yang belum selesai."},
		}
		choice, err := app.menu("Transaksi", items, "Pembayaran QRIS dan pengembalian dana ♡")
		if err != nil || choice < 0 {
			return err
		}
		actions := []func() error{app.checkPayment, app.refundPayment, app.cancelPayment}
		if err := app.runMenuTask(items[choice], actions[choice]); err != nil {
			return err
		}
	}
}

func (app *demoApp) checkPayment() error {
	if err := app.ensureMerchant(); err != nil {
		return err
	}
	transactionID, err := app.ask("Nomor transaksi")
	if err != nil {
		return err
	}
	app.ui.setHTTPEvent("Status pembayaran", fmt.Sprintf("Nomor transaksi: %s\nLokasi usaha: %s", transactionID, app.session.OutletID))
	status, err := app.merchant.CheckPaymentStatus(transactionID, sdk.OutletRequestOptions{OutletID: app.session.OutletID})
	if err != nil {
		return err
	}
	var payment transactionSummaryData
	if err := json.Unmarshal(status.Data, &payment); err != nil {
		return err
	}
	app.presentGMASummary(
		"Status pembayaran",
		fmt.Sprintf("Nomor transaksi: %s\nLokasi usaha: %s", transactionID, app.session.OutletID),
		status,
		fmt.Sprintf("Nomor pesanan: %s\nNominal: %s %s\nStatus: %s\nWaktu: %s\nBerlaku sampai: %s",
			payment.OrderID, payment.Currency, rawScalarText(payment.GrossAmount), payment.TransactionStatus, payment.TransactionTime, payment.ExpiryTime),
	)
	app.ui.setHTTPEvent("Rincian pembayaran", fmt.Sprintf("Nomor transaksi: %s\nLokasi usaha: %s", transactionID, app.session.OutletID))
	details, err := app.merchant.GetPaymentDetails(transactionID, sdk.OutletRequestOptions{OutletID: app.session.OutletID})
	if err != nil {
		return err
	}
	var detailData struct {
		Header struct {
			Label string `json:"label"`
		} `json:"header"`
		Body struct {
			Contents []struct {
				Type  string `json:"type"`
				Label string `json:"label"`
				Rows  []struct {
					Label string `json:"label"`
					Type  string `json:"type"`
					Value string `json:"value"`
				} `json:"rows"`
			} `json:"contents"`
		} `json:"body"`
	}
	if err := json.Unmarshal(details.Data, &detailData); err != nil {
		return err
	}
	lines := []string{"Ringkasan: " + detailData.Header.Label}
	for _, content := range detailData.Body.Contents {
		if content.Type == "notif" {
			lines = append(lines, content.Label)
			continue
		}
		lines = append(lines, firstNonEmptyDemo(content.Label, "Rincian"))
		for _, row := range content.Rows {
			lines = append(lines, firstNonEmptyDemo(row.Label, row.Type)+": "+row.Value)
		}
	}
	app.presentGMASummary("Rincian pembayaran", fmt.Sprintf("Nomor transaksi: %s\nLokasi usaha: %s", transactionID, app.session.OutletID), details, strings.Join(lines, "\n"))
	return nil
}

func (app *demoApp) refundPayment() error {
	if err := app.ensureMerchant(); err != nil {
		return err
	}
	transactionID, err := app.ask("Nomor transaksi yang akan dikembalikan")
	if err != nil {
		return err
	}
	amount, err := app.askAmount("Nominal pengembalian")
	if err != nil {
		return err
	}
	reason, err := app.ask("Alasan pengembalian")
	if err != nil {
		return err
	}
	app.ui.presentReview(
		"Periksa pengembalian",
		"Dana akan dikembalikan ke pelanggan",
		[][2]string{
			{"Nomor transaksi", transactionID},
			{"Nominal", formatIDRDemo(amount)},
			{"Alasan", firstNonEmptyDemo(reason, "—")},
		},
		"err",
	)
	approved, err := app.confirm("REFUND")
	if err != nil || !approved {
		return err
	}
	app.ui.setHTTPEvent(
		"Mengembalikan pembayaran",
		fmt.Sprintf("Nomor transaksi: %s\nNominal: %s\nAlasan: %s", transactionID, formatIDRDemo(amount), firstNonEmptyDemo(reason, "—")),
	)
	response, err := app.merchant.RefundPayment(transactionID, sdk.RefundTransactionOptions{
		Amount:     amount,
		RefundID:   demoUUID(),
		Reason:     reason,
		MerchantID: app.session.OutletID,
		OutletID:   app.session.OutletID,
	})
	if err != nil {
		return err
	}
	var result transactionSummaryData
	if err := json.Unmarshal(response.Data, &result); err != nil {
		return err
	}
	app.presentGMASummary(
		"Mengembalikan pembayaran",
		fmt.Sprintf("Nomor transaksi: %s\nNominal: %s\nAlasan: %s", transactionID, formatIDRDemo(amount), firstNonEmptyDemo(reason, "—")),
		response,
		fmt.Sprintf("Nomor pesanan: %s\nNominal dikembalikan: %s\nStatus pembayaran: %s", result.OrderID, rawScalarText(result.RefundAmount), result.TransactionStatus),
	)
	return nil
}

func (app *demoApp) cancelPayment() error {
	if err := app.ensureMerchant(); err != nil {
		return err
	}
	transactionID, err := app.ask("Nomor transaksi yang akan dibatalkan")
	if err != nil {
		return err
	}
	app.ui.presentReview(
		"Batalkan pembayaran",
		"Gunakan untuk pembayaran QRIS yang belum selesai",
		[][2]string{{"Nomor pembayaran", transactionID}},
		"warn",
	)
	approved, err := app.confirm("BATAL")
	if err != nil || !approved {
		return err
	}
	app.ui.setHTTPEvent("Membatalkan pembayaran", fmt.Sprintf("Nomor pembayaran: %s\nLokasi usaha: %s", transactionID, app.session.OutletID))
	response, err := app.merchant.CancelPayment(transactionID, sdk.OutletRequestOptions{OutletID: app.session.OutletID})
	if err != nil {
		return err
	}
	var result transactionSummaryData
	if err := json.Unmarshal(response.Data, &result); err != nil {
		return err
	}
	app.presentGMASummary(
		"Membatalkan pembayaran",
		fmt.Sprintf("Nomor pembayaran: %s\nLokasi usaha: %s", transactionID, app.session.OutletID),
		response,
		fmt.Sprintf("Nomor pesanan: %s\nStatus: %s", result.OrderID, result.TransactionStatus),
	)
	return nil
}

func (app *demoApp) payoutMenu() error {
	app.ui.pushCrumb("Pencairan")
	defer app.ui.popCrumb("Pencairan")
	for {
		items := []simpleMenuItem{
			{Title: "Ajukan pencairan", Help: "Periksa saldo dan rekening, lalu kirim permintaan."},
			{Title: "Lihat status pencairan", Help: "Cari rincian pencairan yang sudah dibuat."},
			{Title: "Tambahkan rekening pencairan", Help: "Periksa lalu daftarkan rekening untuk pencairan."},
			{Title: "Periksa GoPay Tabungan", Help: "Pastikan rekening GoPay Tabungan dapat digunakan."},
		}
		choice, err := app.menu("Pencairan", items, "Kelola saldo hasil pembayaran ✿")
		if err != nil || choice < 0 {
			return err
		}
		actions := []func() error{app.requestPayout, app.getPayoutDetails, app.addPayoutBankAccount, app.validateSavingsAccount}
		if err := app.runMenuTask(items[choice], actions[choice]); err != nil {
			return err
		}
	}
}

func (app *demoApp) requestPayout() error {
	if err := app.ensureMerchant(); err != nil {
		return err
	}
	app.ui.setHTTPEvent(
		"Saldo dan batas pencairan",
		"Lokasi usaha: "+app.session.OutletID+"\nJenis saldo: QRIS",
	)
	review, err := app.merchant.ReviewPayout(sdk.PayoutConfirmationOptions{OutletID: app.session.OutletID, WalletType: "qris"})
	if err != nil {
		return err
	}
	var payout payoutConfirmationData
	if err := json.Unmarshal(review.Data, &payout); err != nil {
		return err
	}
	app.ui.presentLatestCardText(
		"Saldo dan batas pencairan",
		"Lokasi usaha: "+app.session.OutletID+"\nJenis saldo: "+payout.WalletType,
		true,
		fmt.Sprintf(
			"Saldo tersedia: %s\nMinimum pencairan: %s\nMaksimum pencairan: %s\nRekening tujuan: %s · %s\nPemilik rekening: %s\nJadwal: %s",
			formatIDRDemo(payout.EffectiveBalance),
			formatIDRDemo(payout.MinSettlementAmount),
			formatIDRDemo(payout.MaxSettlementAmount),
			payout.PayoutAccount.BankName,
			payout.PayoutAccount.AccountNo,
			payout.PayoutAccount.OwnerName,
			payout.PayoutAccount.DailyScheduleTime,
		),
	)
	amount, err := app.askAmount("Nominal pencairan", payout.MaxSettlementAmount)
	if err != nil {
		return err
	}
	if amount < payout.MinSettlementAmount || amount > payout.MaxSettlementAmount {
		return errors.New("Nominal berada di luar batas pencairan yang ditampilkan.")
	}
	app.ui.presentReview(
		"Periksa pencairan",
		"Dana akan dikirim ke rekening terdaftar",
		[][2]string{
			{"Nominal", formatIDRDemo(amount)},
			{"Rekening tujuan", payout.PayoutAccount.BankName},
			{"Nomor rekening", payout.PayoutAccount.AccountNo},
			{"Pemilik rekening", payout.PayoutAccount.OwnerName},
		},
		"warn",
	)
	approved, err := app.confirm(fmt.Sprintf("CAIRKAN %d", amount))
	if err != nil || !approved {
		return err
	}
	app.ui.setHTTPEvent("Mengajukan pencairan", "Nominal: "+formatIDRDemo(amount)+"\nLokasi usaha: "+app.session.OutletID)
	response, err := app.merchant.RequestPayout(sdk.SubmitPayoutOptions{Amount: amount, OutletID: app.session.OutletID})
	if err != nil {
		return err
	}
	var submitted struct {
		PayoutID string `json:"payout_id"`
	}
	if err := json.Unmarshal(response.Data, &submitted); err != nil {
		return err
	}
	app.presentGMASummary(
		"Mengajukan pencairan",
		"Nominal: "+formatIDRDemo(amount)+"\nLokasi usaha: "+app.session.OutletID,
		response,
		"Permintaan pencairan dibuat.\nNomor pencairan: "+submitted.PayoutID,
	)
	return app.loadPayoutDetails(submitted.PayoutID, "Rincian pencairan")
}

func (app *demoApp) getPayoutDetails() error {
	if err := app.ensureMerchant(); err != nil {
		return err
	}
	payoutID, err := app.ask("Nomor pencairan")
	if err != nil {
		return err
	}
	return app.loadPayoutDetails(payoutID, "Status pencairan")
}

func (app *demoApp) loadPayoutDetails(payoutID, title string) error {
	app.ui.setHTTPEvent(title, "Nomor pencairan: "+payoutID)
	response, err := app.merchant.GetPayoutDetails(payoutID, sdk.OutletRequestOptions{OutletID: app.session.OutletID})
	if err != nil {
		return err
	}
	var detail payoutDetailData
	if err := json.Unmarshal(response.Data, &detail); err != nil {
		return err
	}
	lines := []string{detail.Header.Label}
	for _, section := range detail.Body.Contents {
		for _, row := range section.Rows {
			label := firstNonEmptyDemo(row.Label, row.Type)
			lines = append(lines, label+": "+row.Value)
		}
	}
	app.ui.presentLatestCardText(title, "Nomor pencairan: "+payoutID, true, strings.Join(lines, "\n"))
	return nil
}

func (app *demoApp) addPayoutBankAccount() error {
	if err := app.ensureMerchant(); err != nil {
		return err
	}
	if err := app.ensureWallet(); err != nil {
		return err
	}
	app.ui.setHTTPEvent("Daftar bank", "Memuat bank yang bisa digunakan untuk rekening tujuan.")
	banks, err := app.customer.ListTransferBanks(sdk.BeneficiaryBanksOptions{
		Type:                      "transfer",
		ShowWithdrawalBlockStatus: boolPointer(true),
	})
	if err != nil {
		return err
	}
	var bankData transferBanksData
	if err := json.Unmarshal(banks.Data, &bankData); err != nil {
		return err
	}
	availableBanks := uniqueBankOptionsDemo(
		bankData.TopBanks,
		bankData.PartnerBanks,
		bankData.OurBanks,
		bankData.OtherBanks,
		bankData.Banks,
	)
	bankLabels := make([]string, len(availableBanks))
	for index, bank := range availableBanks {
		name := firstNonEmptyDemo(bank.BankName, bank.BankShortName, "Bank")
		code := firstNonEmptyDemo(bank.BankCode, "—")
		bankLabels[index] = name + " · " + code
	}
	app.ui.presentLatestCardText(
		"Daftar bank",
		"Memuat bank yang bisa digunakan untuk rekening tujuan.",
		true,
		fmt.Sprintf("%d bank tersedia (lihat inspector untuk daftar lengkap).", len(availableBanks)),
	)
	bankIndex, err := app.choose("Pilih bank (ketik untuk mencari):", bankLabels)
	if err != nil || bankIndex < 0 {
		return err
	}
	bank := availableBanks[bankIndex]
	if bank.BankCode == "" {
		return errors.New("Bank ini belum menyediakan kode yang diperlukan.")
	}
	accountNo, err := app.ask("Nomor rekening")
	if err != nil {
		return err
	}
	accountName, err := app.ask("Nama pemilik rekening")
	if err != nil {
		return err
	}
	app.ui.setHTTPEvent(
		"Memeriksa rekening",
		fmt.Sprintf("Bank: %s\nNomor rekening: %s\nPemilik: %s", firstNonEmptyDemo(bank.BankName, bank.BankShortName, "Bank"), accountNo, accountName),
	)
	validation, err := app.customer.VerifyBankRecipient(sdk.ValidateBankAccountRequest{
		BankCode:      bank.BankCode,
		AccountNumber: accountNo,
		OwnerName:     accountName,
	})
	if err != nil {
		return err
	}
	var validationData struct {
		AccountName string `json:"account_name"`
	}
	if err := json.Unmarshal(validation.Data, &validationData); err != nil {
		return err
	}
	validationText := "Pemeriksaan rekening selesai.\nPeriksa kembali detail rekening."
	if validation.Success {
		validationText = "Pemeriksaan rekening selesai.\nRekening dapat digunakan."
	}
	validationText += "\n" + validationData.AccountName
	validationErrors := make([]string, len(validation.Errors))
	for index, detail := range validation.Errors {
		validationErrors[index] = detail.Message
	}
	validationText += "\n" + strings.Join(validationErrors, "; ")
	app.ui.presentLatestCardText(
		"Memeriksa rekening",
		fmt.Sprintf("Bank: %s\nNomor rekening: %s\nPemilik: %s", firstNonEmptyDemo(bank.BankName, bank.BankShortName, "Bank"), accountNo, accountName),
		true,
		validationText,
	)
	if !validation.Success {
		return errors.New("Rekening belum lolos pemeriksaan. Periksa detailnya sebelum mencoba lagi.")
	}
	approved, err := app.askYesNo("Tambahkan rekening ini ke akun GoPay?")
	if err != nil || !approved {
		return err
	}
	app.ui.presentReview(
		"Tambahkan rekening",
		"Rekening akan ditautkan ke akun GoPay",
		[][2]string{
			{"Bank", firstNonEmptyDemo(bank.BankName, bank.BankShortName, "Bank")},
			{"Nomor rekening", accountNo},
			{"Pemilik", accountName},
		},
		"warn",
	)
	approved, err = app.confirm("TAMBAHKAN")
	if err != nil || !approved {
		return err
	}
	app.ui.setHTTPEvent(
		"Menambahkan rekening bank",
		fmt.Sprintf("Bank: %s\nNomor rekening: %s\nPemilik: %s", firstNonEmptyDemo(bank.BankName, bank.BankShortName, "Bank"), accountNo, accountName),
	)
	response, err := app.merchant.AddPayoutBankAccount(sdk.RegisterBankAccountRequest{
		BankCode: bank.BankCode, AccountNo: accountNo, AccountName: accountName,
	})
	if err != nil {
		return err
	}
	status := "perlu diperiksa"
	if response.Success {
		status = "diterima"
	}
	app.ui.presentLatestCardText(
		"Menambahkan rekening bank",
		fmt.Sprintf("Bank: %s\nNomor rekening: %s\nPemilik: %s", firstNonEmptyDemo(bank.BankName, bank.BankShortName, "Bank"), accountNo, accountName),
		true,
		"Permintaan penambahan rekening dikirim.\nStatus: "+status+"\nRincian rekening disembunyikan.",
	)
	received, err := app.askYesNo("Apakah kamu menerima kode verifikasi rekening?")
	if err != nil || !received {
		return err
	}
	token, err := app.askSecret("Masukkan kode verifikasi")
	if err != nil {
		return err
	}
	app.ui.setHTTPEvent("Memverifikasi rekening bank", "Bank: "+firstNonEmptyDemo(bank.BankName, bank.BankShortName, "Bank")+"\nKode verifikasi: disembunyikan")
	verified, err := app.merchant.ConfirmPayoutBankAccount(sdk.VerifyBankAccountRequest{VerificationToken: token})
	if err != nil {
		return err
	}
	status = "perlu diperiksa"
	if verified.Success {
		status = "diterima"
	}
	app.ui.presentLatestCardText(
		"Memverifikasi rekening bank",
		"Bank: "+firstNonEmptyDemo(bank.BankName, bank.BankShortName, "Bank")+"\nKode verifikasi: disembunyikan",
		true,
		"Verifikasi selesai.\nStatus: "+status,
	)
	return nil
}

func (app *demoApp) validateSavingsAccount() error {
	if err := app.ensureMerchant(); err != nil {
		return err
	}
	accountNo, err := app.ask("Nomor rekening GoPay Tabungan")
	if err != nil {
		return err
	}
	app.ui.setHTTPEvent("Memeriksa GoPay Tabungan", "Nomor rekening: "+accountNo)
	response, err := app.merchant.ValidateGoPaySavingsAccount(sdk.ValidateGPTUAccountRequest{AccountNo: accountNo})
	if err != nil {
		return err
	}
	status := "perlu diperiksa"
	if response.Success {
		status = "rekening dapat digunakan"
	}
	body := "Pemeriksaan GoPay Tabungan selesai: " + status
	errorMessages := make([]string, len(response.Errors))
	for index, detail := range response.Errors {
		errorMessages[index] = detail.Message
	}
	body += "\n" + strings.Join(errorMessages, "; ")
	app.ui.presentLatestCardText("Memeriksa GoPay Tabungan", "Nomor rekening: "+accountNo, true, body)
	return nil
}

func (app *demoApp) walletMenu() error {
	app.ui.pushCrumb("GoPay Wallet")
	defer app.ui.popCrumb("GoPay Wallet")
	for {
		items := []simpleMenuItem{
			{Title: "Ringkasan saldo", Help: "Lihat saldo GoPay Wallet dan pendapatan usaha."},
			{Title: "Lihat daftar bank", Help: "Lihat bank yang tersedia untuk tujuan transfer."},
			{Title: "Periksa akun GoPay", Help: "Pastikan nomor tujuan GoPay dapat digunakan."},
		}
		choice, err := app.menu("GoPay Wallet", items, "Saldo, transfer, dan verifikasi tujuan ♡")
		if err != nil || choice < 0 {
			return err
		}
		actions := []func() error{
			func() error {
				if err := app.ensureWallet(); err != nil {
					return err
				}
				return app.showWalletSummary()
			},
			func() error {
				if err := app.ensureWallet(); err != nil {
					return err
				}
				return app.showTransferBanks()
			},
			func() error {
				if err := app.ensureWallet(); err != nil {
					return err
				}
				return app.findGoPayRecipient()
			},
		}
		if err := app.runMenuTask(items[choice], actions[choice]); err != nil {
			return err
		}
	}
}

func (app *demoApp) showWalletSummary() error {
	app.ui.setHTTPEvent("Saldo GoPay Wallet", "Saldo GoPay Wallet yang terhubung.")
	_, err := app.customer.GetWalletBalance()
	if err != nil {
		return err
	}
	app.inspector.mu.Lock()
	balanceBody := ""
	if count := len(app.inspector.items); count > 0 && app.inspector.items[count-1].Response != nil {
		balanceBody = app.inspector.items[count-1].Response.Body
	}
	app.inspector.mu.Unlock()
	var formattedBalance bytes.Buffer
	if err := json.Indent(&formattedBalance, []byte(balanceBody), "", "  "); err != nil {
		return err
	}
	app.ui.presentLatestCardText("Saldo GoPay Wallet", "Saldo GoPay Wallet yang terhubung.", true, colorJSON(formattedBalance.String()))
	app.ui.setHTTPEvent("Pendapatan usaha", "Pendapatan GoPay untuk akun merchant.")
	earnings, err := app.customer.GetBusinessEarnings()
	if err != nil {
		return err
	}
	var earningsData struct {
		Earnings moneyData `json:"earnings"`
	}
	if err := json.Unmarshal(earnings.Data, &earningsData); err != nil {
		return err
	}
	formattedEarnings := formatMoneyDemo(earningsData.Earnings)
	app.presentCustomerSummary("Pendapatan usaha", "Pendapatan GoPay untuk akun merchant.", earnings, "Pendapatan: "+formattedEarnings)
	fmt.Printf("%s✓ Pendapatan tercatat: %s%s\n", ansiGreen, formattedEarnings, ansiReset)
	return nil
}

func (app *demoApp) showTransferBanks() error {
	app.ui.setHTTPEvent("Daftar bank", "Memuat bank yang bisa digunakan untuk rekening tujuan.")
	response, err := app.customer.ListTransferBanks(sdk.BeneficiaryBanksOptions{
		Type:                      "transfer",
		ShowWithdrawalBlockStatus: boolPointer(true),
	})
	if err != nil {
		return err
	}
	var bankData transferBanksData
	if err := json.Unmarshal(response.Data, &bankData); err != nil {
		return err
	}
	available := uniqueBankOptionsDemo(bankData.TopBanks, bankData.PartnerBanks, bankData.OurBanks, bankData.OtherBanks, bankData.Banks)
	app.presentCustomerSummary(
		"Daftar bank",
		"Memuat bank yang bisa digunakan untuk rekening tujuan.",
		response,
		fmt.Sprintf("%d bank tersedia (lihat inspector untuk daftar lengkap).", len(available)),
	)
	return nil
}

func (app *demoApp) findGoPayRecipient() error {
	phone, err := app.ask("Nomor ponsel akun GoPay")
	if err != nil {
		return err
	}
	app.ui.setHTTPEvent("Memeriksa akun GoPay", "Akun GoPay: "+phone)
	response, err := app.customer.FindGoPayRecipient(sdk.ValidateGoPayAccountRequest{PhoneNumber: phone})
	if err != nil {
		return err
	}
	status := "perlu diperiksa"
	if response.Success {
		status = "akun dapat digunakan"
	}
	errorMessages := make([]string, len(response.Errors))
	for index, detail := range response.Errors {
		errorMessages[index] = detail.Message
	}
	app.presentCustomerSummary(
		"Memeriksa akun GoPay",
		"Akun GoPay: "+phone,
		response,
		"Pemeriksaan GoPay selesai: "+status+"\n"+strings.Join(errorMessages, "; "),
	)
	return nil
}

func (app *demoApp) showRecentRecipients() error {
	if err := app.ensureWallet(); err != nil {
		return err
	}
	app.ui.setHTTPEvent("Penerima terakhir", "Memuat penerima yang pernah digunakan.")
	response, err := app.customer.ListRecentRecipients(sdk.BeneficiaryOptions{Page: 1, PageSize: 10})
	if err != nil {
		return err
	}
	var recipients transferBeneficiaryList
	if err := json.Unmarshal(response.Data, &recipients); err != nil {
		return err
	}
	lines := make([]string, 0, len(recipients))
	for _, recipient := range recipients {
		name := firstNonEmptyDemo(recipient.BeneficiaryName, recipient.Display.Title, "Penerima")
		account := firstNonEmptyDemo(recipient.CompanyName, recipient.AccountType, "Akun")
		destination := firstNonEmptyDemo(recipient.BeneficiaryPhoneNo, recipient.DestinationAccountID)
		lines = append(lines, name+" · "+account+" · "+destination)
	}
	body := strings.Join(lines, "\n")
	if body == "" {
		body = "Belum ada penerima sebelumnya."
	}
	app.presentCustomerSummary("Penerima terakhir", "Memuat penerima yang pernah digunakan.", response, body)
	return nil
}

func (app *demoApp) goBizMenu() error {
	if app.client.Tokens.GoBizWeb.AccessToken == "" {
		return app.connectGoBiz()
	}
	app.ui.pushCrumb("GoBiz")
	defer app.ui.popCrumb("GoBiz")
	for {
		items := []simpleMenuItem{
			{Title: "Aktivitas terbaru", Help: "Masuk otomatis bila perlu, lalu lihat transaksi terbaru."},
			{Title: "Hubungkan akun GoBiz", Help: "Masuk dengan email dan kata sandi GoBiz."},
			{Title: "Perbarui koneksi GoBiz", Help: "Masuk kembali menggunakan sesi yang tersimpan."},
		}
		choice, err := app.menu("GoBiz", items, "Laporan dan koneksi akun ✿")
		if err != nil || choice < 0 {
			return err
		}
		actions := []func() error{app.showGoBizActivity, app.connectGoBiz, app.refreshGoBiz}
		if err := app.runMenuTask(items[choice], actions[choice]); err != nil {
			return err
		}
	}
}

func (app *demoApp) connectGoBiz() error {
	email, err := app.ask("Email akun GoBiz")
	if err != nil {
		return err
	}
	app.ui.setHTTPEvent("Memulai proses masuk GoBiz", "Email: disembunyikan")
	requested, err := app.business.StartSignIn(email)
	if err != nil {
		return err
	}
	requestMessages := make([]string, len(requested.Errors))
	for index, detail := range requested.Errors {
		requestMessages[index] = detail.Message
	}
	requestNote := strings.Join(requestMessages, "; ")
	if requestNote == "" {
		requestNote = "tidak ada"
	}
	accepted := "tidak"
	if requested.Success {
		accepted = "ya"
	}
	app.ui.presentLatestCardText(
		"Memulai proses masuk GoBiz",
		"Email: disembunyikan",
		true,
		"Permintaan diterima: "+accepted+"\nCatatan: "+requestNote,
	)
	if !requested.Success {
		return errors.New("GoBiz belum bisa melanjutkan proses masuk.")
	}
	password, err := app.askSecret("Kata sandi GoBiz")
	if err != nil {
		return err
	}
	app.ui.setHTTPEvent("Menghubungkan akun GoBiz", "Email dan kata sandi: disembunyikan")
	_, err = app.business.SignIn(email, password)
	if err != nil {
		return err
	}
	app.ui.presentLatestCardText(
		"Menghubungkan akun GoBiz",
		"Email dan kata sandi: disembunyikan",
		true,
		"Akun GoBiz tersambung.\nNilai akses disimpan dengan aman.",
	)
	app.session.Tokens = app.client.Tokens
	if err := app.saveSession(); err != nil {
		return err
	}
	return nil
}

func (app *demoApp) refreshGoBiz() error {
	if app.client.Tokens.GoBizWeb.RefreshToken == "" {
		return app.connectGoBiz()
	}
	app.ui.setHTTPEvent("Memperbarui akun GoBiz", "Memperbarui koneksi GoBiz yang tersimpan.")
	_, err := app.business.RefreshSession()
	if err != nil {
		return err
	}
	app.ui.presentLatestCardText(
		"Memperbarui akun GoBiz",
		"Memperbarui koneksi GoBiz yang tersimpan.",
		true,
		"Akun GoBiz berhasil diperbarui.\nNilai akses disimpan dengan aman.",
	)
	app.session.Tokens = app.client.Tokens
	if err := app.saveSession(); err != nil {
		return err
	}
	return nil
}

func (app *demoApp) showGoBizActivity() error {
	if err := app.ensureGoBiz(); err != nil {
		return err
	}
	request := sdk.JournalSearchRequest{From: 0, Size: 20}
	request.Sort.Time.Order = "desc"
	request.Query = []struct {
		Op      string              `json:"op"`
		Clauses []sdk.JournalClause `json:"clauses"`
	}{{Op: "and", Clauses: []sdk.JournalClause{}}}
	app.ui.setHTTPEvent("Aktivitas GoBiz terbaru", "Menampilkan hingga 20 aktivitas terbaru.")
	response, err := app.business.SearchBusinessActivity(request)
	if err != nil {
		return err
	}
	var hits []journalActivity
	if err := json.Unmarshal(response.Hits, &hits); err != nil {
		return err
	}
	lines := []string{fmt.Sprintf("Aktivitas ditemukan: %d", response.Total)}
	for _, hit := range hits {
		lines = append(lines, fmt.Sprintf("%s · %s · %s\n%s · %s",
			hit.Type,
			hit.Status,
			hit.Time,
			formatBusinessAmount(hit.Amount),
			hit.ReferenceID,
		))
	}
	app.ui.presentLatestCardText(
		"Aktivitas GoBiz terbaru",
		"Menampilkan hingga 20 aktivitas terbaru.",
		true,
		strings.Join(lines, "\n"),
	)
	return nil
}

func formatBusinessAmount(raw json.RawMessage) string {
	var minorUnits float64
	if err := json.Unmarshal(raw, &minorUnits); err != nil {
		return "Rp NaN"
	}
	return formatIDRNumberDemo(minorUnits / 100)
}

func (app *demoApp) accountMenu() error {
	app.ui.pushCrumb("Akun & koneksi")
	defer app.ui.popCrumb("Akun & koneksi")
	for {
		merchantTitle := "Hubungkan GoPay Merchant"
		if app.client.Tokens.GMA.AccessToken != "" {
			merchantTitle = "Masuk ulang GoPay Merchant"
		}
		walletTitle := "Hubungkan GoPay Wallet"
		if app.client.Tokens.GoPayCustomer.AccessToken != "" {
			walletTitle = "Hubungkan ulang GoPay Wallet"
		}
		gobizTitle := "Hubungkan GoBiz"
		if app.client.Tokens.GoBizWeb.AccessToken != "" {
			gobizTitle = "Masuk ulang GoBiz"
		}
		items := []simpleMenuItem{
			{Title: merchantTitle, Help: "Masuk dengan nomor ponsel dan kode yang dikirim."},
			{Title: "Perbarui GoPay Merchant", Help: "Segarkan koneksi merchant yang sudah tersimpan."},
			{Title: walletTitle, Help: "Wallet disiapkan dari akun merchant yang terhubung."},
			{Title: "Perbarui GoPay Wallet", Help: "Coba perbarui koneksi wallet yang tersimpan."},
			{Title: "Perbarui identitas GoPay", Help: "Segarkan tautan identitas akun GoPay."},
			{Title: gobizTitle, Help: "Masuk dengan email dan kata sandi GoBiz."},
			{Title: "Status akun", Help: "Lihat layanan yang sudah terhubung."},
		}
		choice, err := app.menu("Akun & koneksi", items, "Sesi disimpan otomatis di perangkat ini ♡")
		if err != nil || choice < 0 {
			return err
		}
		actions := []func() error{
			app.connectMerchant,
			app.refreshMerchant,
			app.connectCustomerWallet,
			app.refreshWalletSession,
			app.connectWalletIdentity,
			app.connectGoBiz,
			func() error {
				merchantStatus := "○ Belum terhubung"
				if app.client.Tokens.GMA.AccessToken != "" {
					merchantStatus = "● Terhubung"
				}
				walletStatus := "○ Disiapkan saat dibutuhkan"
				if app.client.Tokens.GoPayCustomer.AccessToken != "" {
					walletStatus = "● Siap digunakan"
				}
				gobizStatus := "○ Belum terhubung"
				if app.client.Tokens.GoBizWeb.AccessToken != "" {
					gobizStatus = "● Terhubung"
				}
				loadedStatus := "belum"
				if app.loaded {
					loadedStatus = "ya"
				}
				app.ui.presentReview(
					"Status akun",
					"Kredensial tidak ditampilkan",
					[][2]string{
						{"GoPay Merchant", merchantStatus},
						{"GoPay Wallet", walletStatus},
						{"GoBiz", gobizStatus},
						{"File sesi", app.sessionPath},
						{"Sesi dimuat", loadedStatus},
					},
					"info",
				)
				return nil
			},
		}
		if err := app.runMenuTask(items[choice], actions[choice]); err != nil {
			return err
		}
	}
}

func (app *demoApp) refreshWalletSession() error {
	if app.client.Tokens.GoPayCustomer.RefreshToken == "" {
		return app.connectCustomerWallet()
	}
	if err := app.ensureMerchant(); err != nil {
		return err
	}
	app.ui.setHTTPEvent("Memperbarui GoPay Wallet", "Memperbarui koneksi GoPay Wallet yang tersimpan.")
	response, err := app.customer.RefreshWalletSession(sdk.GopayCustomerRefreshTokenRequest{
		ClientID:     demoAuthClientID,
		ClientSecret: demoAuthClientSecret,
		ExtUserToken: "",
		GrantType:    "refresh_token",
		Token:        app.client.Tokens.GoPayCustomer.RefreshToken,
	})
	if err != nil {
		return err
	}
	app.ui.presentLatestCardText(
		"Memperbarui GoPay Wallet",
		"Memperbarui koneksi GoPay Wallet yang tersimpan.",
		true,
		"GoPay Wallet berhasil diperbarui.\nNilai akses disimpan dengan aman.",
	)
	if response.Data.DeviceToken != "" {
		app.session.DeviceToken = response.Data.DeviceToken
		app.session.WebDeviceToken = response.Data.DeviceToken
	}
	if err := app.saveSession(); err != nil {
		return err
	}
	return nil
}

func (app *demoApp) connectCustomerWallet() error {
	if err := app.ensureMerchant(); err != nil {
		return err
	}
	if app.client.Tokens.GMA.RefreshToken == "" {
		return errors.New("Hubungkan ulang GoPay Merchant untuk menyiapkan GoPay Wallet.")
	}
	app.ui.setHTTPEvent(
		"Menghubungkan GoPay Wallet",
		"Menyiapkan Wallet dari akun merchant yang sudah terhubung. Nilai akses disembunyikan.",
	)
	response, err := app.customer.RefreshWalletSession(sdk.GopayCustomerRefreshTokenRequest{
		ClientID:     demoAuthClientID,
		ClientSecret: demoAuthClientSecret,
		ExtUserToken: "",
		GrantType:    "refresh_token",
		Token:        app.client.Tokens.GMA.RefreshToken,
	})
	if err != nil {
		return err
	}
	app.ui.presentLatestCardText(
		"Menghubungkan GoPay Wallet",
		"Menyiapkan Wallet dari akun merchant yang sudah terhubung. Nilai akses disembunyikan.",
		true,
		"GoPay Wallet siap digunakan.\nNilai akses disimpan dengan aman.",
	)
	if response.Data.DeviceToken != "" {
		app.session.DeviceToken = response.Data.DeviceToken
		app.session.WebDeviceToken = response.Data.DeviceToken
	}
	if err := app.saveSession(); err != nil {
		return err
	}
	return nil
}

func (app *demoApp) connectWalletIdentity() error {
	if err := app.ensureMerchant(); err != nil {
		return err
	}
	if err := app.ensureWallet(); err != nil {
		return err
	}
	merchantAccessJSON, err := json.Marshal(app.client.Tokens.GMA.AccessToken)
	if err != nil {
		return err
	}
	app.ui.setHTTPEvent(
		"Memperbarui identitas GoPay",
		"Memperbarui tautan identitas untuk GoPay Wallet yang tersambung.",
	)
	_, err = app.customer.ConnectWalletIdentity(sdk.IdentityTokenRequest{
		Metadata:       map[string]json.RawMessage{"token": merchantAccessJSON},
		AdditionalData: json.RawMessage("null"),
	})
	if err != nil {
		return err
	}
	app.ui.presentLatestCardText(
		"Memperbarui identitas GoPay",
		"Memperbarui tautan identitas untuk GoPay Wallet yang tersambung.",
		true,
		"Layanan identitas memberikan respons.\nNilai akses disembunyikan.",
	)
	if err := app.saveSession(); err != nil {
		return err
	}
	return nil
}

type transferPlan struct {
	Amount               int64
	RecipientName        string
	MetadataReceiverName string
	DestinationName      string
	Destination          sdk.TransferDestination
	DestinationID        string
	DestinationIDType    string
	AccountID            string
	CompanyCode          string
	Settings             sdk.TransferSettingsOptions
	Funding              sdk.SourceAccountsOptions
}

func (app *demoApp) transferMenu() error {
	app.ui.pushCrumb("Transfer")
	defer app.ui.popCrumb("Transfer")
	for {
		items := []simpleMenuItem{
			{Title: "Top-up GoPay via Virtual Account", Help: "Lihat channel VA, lalu buat pesanan top-up untuk nomor GoPay."},
			{Title: "Riwayat order GoPay", Help: "Pilih order untuk melihat status dan instruksi pembayarannya."},
			{Title: "Transfer ke e-wallet", Help: "Pilih provider e-wallet, lalu pilih tujuannya."},
			{Title: "Transfer ke rekening bank baru", Help: "Pilih bank, masukkan rekening, lalu verifikasi tujuan."},
			{Title: "Gunakan penerima tersimpan", Help: "Pilih dari daftar tujuan yang sudah pernah digunakan."},
		}
		choice, err := app.menu("Transfer", items, "Mulai transfer ke tujuan baru atau tersimpan ✿")
		if err != nil || choice < 0 {
			return err
		}
		actions := []func() error{
			app.topupVirtualAccount,
			app.topupOrderHistory,
			app.transferToNewEWallet,
			app.transferToNewBank,
			app.savedRecipientTransferMenu,
		}
		if err := app.runMenuTask(items[choice], actions[choice]); err != nil {
			return err
		}
	}
}

func providerResponseRows(value any, path string, rows *[][2]string) {
	switch item := value.(type) {
	case map[string]any:
		keys := make([]string, 0, len(item))
		for key := range item {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		if len(keys) == 0 {
			*rows = append(*rows, [2]string{path, "{}"})
			return
		}
		for _, key := range keys {
			providerResponseRows(item[key], path+"."+key, rows)
		}
	case []any:
		if len(item) == 0 {
			*rows = append(*rows, [2]string{path, "[]"})
			return
		}
		for index, value := range item {
			providerResponseRows(value, fmt.Sprintf("%s[%d]", path, index), rows)
		}
	case nil:
		*rows = append(*rows, [2]string{path, "null"})
	default:
		*rows = append(*rows, [2]string{path, fmt.Sprint(item)})
	}
}

func customerResponseRows(response sdk.CustomerResponse) ([][2]string, error) {
	encoded, err := json.Marshal(response)
	if err != nil {
		return nil, err
	}
	decoder := json.NewDecoder(bytes.NewReader(encoded))
	decoder.UseNumber()
	var value any
	if err := decoder.Decode(&value); err != nil {
		return nil, err
	}
	rows := make([][2]string, 0)
	providerResponseRows(value, "response", &rows)
	return rows, nil
}

func (app *demoApp) topupOrderHistory() error {
	if err := app.ensureWallet(); err != nil {
		return err
	}
	app.ui.setHTTPEvent("Riwayat order GoPay", "Memuat hingga 20 order terbaru.")
	response, err := app.customer.GetTopupOrderHistory()
	if err != nil {
		return err
	}
	allRows, err := customerResponseRows(response)
	if err != nil {
		return err
	}
	app.ui.presentReview("Riwayat order GoPay", "Field respons provider ditampilkan apa adanya", allRows, "info")
	if !response.Success {
		return errors.New("riwayat order GoPay tidak tersedia")
	}
	var history struct {
		InProgress []json.RawMessage `json:"in_progress"`
		Completed  []struct {
			Items []json.RawMessage `json:"items"`
		} `json:"completed"`
	}
	if err := json.Unmarshal(response.Data, &history); err != nil {
		return err
	}
	if history.InProgress == nil || history.Completed == nil {
		return errors.New("provider response omitted in_progress or completed")
	}
	items := append([]json.RawMessage(nil), history.InProgress...)
	for _, group := range history.Completed {
		if group.Items == nil {
			return errors.New("provider response omitted completed.items")
		}
		items = append(items, group.Items...)
	}
	type historyChoice struct {
		PaymentID *string
		Label     string
		Rows      [][2]string
	}
	choices := make([]historyChoice, 0, len(items))
	labels := make([]string, 0, len(items))
	for _, raw := range items {
		var item struct {
			PaymentID json.RawMessage `json:"payment_id"`
		}
		if err := json.Unmarshal(raw, &item); err != nil {
			return err
		}
		var paymentID *string
		if len(item.PaymentID) > 0 {
			if bytes.Equal(bytes.TrimSpace(item.PaymentID), []byte("null")) {
				return errors.New("provider returned null payment_id in order history")
			}
			var value string
			if err := json.Unmarshal(item.PaymentID, &value); err != nil {
				return fmt.Errorf("decode order-history payment_id: %w", err)
			}
			paymentID = &value
		}
		var rawItem any
		itemDecoder := json.NewDecoder(bytes.NewReader(raw))
		itemDecoder.UseNumber()
		if err := itemDecoder.Decode(&rawItem); err != nil {
			return err
		}
		itemRows := make([][2]string, 0)
		providerResponseRows(rawItem, "order", &itemRows)
		labelParts := make([]string, 0, len(itemRows))
		for _, row := range itemRows {
			labelParts = append(labelParts, row[0]+": "+row[1])
		}
		label := strings.Join(labelParts, " · ")
		choices = append(choices, historyChoice{PaymentID: paymentID, Label: label, Rows: itemRows})
		labels = append(labels, label)
	}
	if len(choices) == 0 {
		return nil
	}
	choice, err := app.choose("Pilih order GoPay:", labels)
	if err != nil {
		return err
	}
	if choice < 0 || choice >= len(choices) {
		return nil
	}
	selected := choices[choice]
	app.ui.presentReview("Order dari riwayat GoPay", "Field respons provider ditampilkan apa adanya", selected.Rows, "info")
	if selected.PaymentID == nil || strings.TrimSpace(*selected.PaymentID) == "" {
		app.ui.presentReview("Riwayat order GoPay", "Provider tidak mengirim payment_id untuk membuka detail", selected.Rows, "info")
		return nil
	}
	selectedPaymentID := *selected.PaymentID
	var order sdk.CustomerResponse
	for attempt := 0; attempt < 3; attempt++ {
		app.ui.setHTTPEvent("Detail order GoPay", fmt.Sprintf("Memeriksa status order %s (percobaan %d/3).", selectedPaymentID, attempt+1))
		order, err = app.customer.GetTopupOrderStatus(selectedPaymentID)
		if err == nil {
			break
		}
		var apiError *sdk.GMAAPIError
		if !errors.As(err, &apiError) || apiError.Status != http.StatusNotFound || attempt == 2 {
			return err
		}
		time.Sleep(2 * time.Second)
	}
	return app.presentVATopupOrder(order, selectedPaymentID)
}

type vaTopupChannel struct {
	Label string
	Code  string
	Help  string
}

type vaTopupLandingDiv struct {
	ViewID  string                `json:"view_id"`
	Content vaTopupLandingContent `json:"content"`
}

type vaTopupLandingContent struct {
	Divs  []vaTopupLandingDiv  `json:"divs"`
	Tiles []vaTopupLandingTile `json:"tiles"`
}

type vaTopupLandingTile struct {
	IsAvailable *bool `json:"is_available"`
	CTA         *struct {
		Type  string `json:"type"`
		Value string `json:"value"`
	} `json:"cta"`
	Title struct {
		Text string `json:"text"`
	} `json:"title"`
	Subtitle struct {
		Text string `json:"text"`
	} `json:"subtitle"`
}

func (app *demoApp) presentVATopupOrder(response sdk.CustomerResponse, expectedPaymentID string) error {
	rows, err := customerResponseRows(response)
	if err != nil {
		return err
	}
	app.ui.presentReview("Detail order GoPay", "Semua field respons provider ditampilkan apa adanya", rows, "info")
	if !response.Success {
		return errors.New("provider tidak mengembalikan detail order yang berhasil")
	}
	var order struct {
		Status    *string         `json:"status"`
		PaymentID json.RawMessage `json:"payment_id"`
	}
	if err := json.Unmarshal(response.Data, &order); err != nil {
		return fmt.Errorf("decode VA order status: %w", err)
	}
	if order.Status == nil {
		return errors.New("provider response omitted status")
	}
	if len(order.PaymentID) > 0 {
		var paymentID string
		if err := json.Unmarshal(order.PaymentID, &paymentID); err != nil {
			return fmt.Errorf("decode VA order payment_id: %w", err)
		}
		if paymentID != expectedPaymentID {
			return errors.New("detail response payment_id does not match the requested order")
		}
	}
	return nil
}

func parseVATopupChannels(data json.RawMessage) ([]vaTopupChannel, error) {
	var landing struct {
		Divs []vaTopupLandingDiv `json:"divs"`
	}
	if err := json.Unmarshal(data, &landing); err != nil {
		return nil, fmt.Errorf("decode VA channel list: %w", err)
	}
	if landing.Divs == nil {
		return nil, errors.New("provider response omitted landing divs")
	}
	channels := make([]vaTopupChannel, 0)
	var visit func([]vaTopupLandingDiv) error
	visit = func(divs []vaTopupLandingDiv) error {
		for _, div := range divs {
			if div.ViewID == "virtual-accounts" {
				if div.Content.Tiles == nil {
					return errors.New("provider response omitted virtual-accounts tiles")
				}
				for _, tile := range div.Content.Tiles {
					if tile.IsAvailable == nil {
						return errors.New("provider response omitted tile is_available")
					}
					if !*tile.IsAvailable {
						continue
					}
					if tile.CTA == nil {
						return errors.New("provider response omitted available VA tile cta")
					}
					if tile.CTA.Type != "DEEPLINK" {
						return fmt.Errorf("unexpected VA tile cta type %q", tile.CTA.Type)
					}
					target, err := url.Parse(tile.CTA.Value)
					if err != nil {
						return fmt.Errorf("parse VA tile cta: %w", err)
					}
					query := target.Query()
					code := query.Get("selected_id")
					label := tile.Title.Text
					if target.Scheme != "gopay" || target.Host != "unified-transfers" || target.Path != "/enteramount" || query.Get("selected_method_code") != "VIRTUAL_ACCOUNT" || strings.TrimSpace(code) == "" || strings.TrimSpace(label) == "" {
						return errors.New("provider response contains an unexpected VA tile deeplink")
					}
					channels = append(channels, vaTopupChannel{
						Label: label,
						Code:  code,
						Help:  tile.Subtitle.Text,
					})
				}
			}
			if err := visit(div.Content.Divs); err != nil {
				return err
			}
		}
		return nil
	}
	if err := visit(landing.Divs); err != nil {
		return nil, err
	}
	return channels, nil
}

func (app *demoApp) fetchVATopupChannels() ([]vaTopupChannel, error) {
	app.ui.setHTTPEvent("Daftar channel VA top-up", "Memuat channel virtual account yang tersedia.")
	response, err := app.customer.ListTopupChannels()
	if err != nil {
		return nil, err
	}
	rows, err := customerResponseRows(response)
	if err != nil {
		return nil, err
	}
	app.ui.presentReview("Landing top-up GoPay", "Field respons provider ditampilkan apa adanya", rows, "info")
	if !response.Success {
		return nil, errors.New("channel VA top-up tidak tersedia")
	}
	channels, err := parseVATopupChannels(response.Data)
	if err != nil {
		return nil, err
	}
	if len(channels) == 0 {
		return nil, errors.New("respons landing tidak berisi channel VA yang bisa dipilih")
	}
	return channels, nil
}

func (app *demoApp) topupVirtualAccount() error {
	if err := app.ensureWallet(); err != nil {
		return err
	}
	phoneNumber, err := app.ask("Nomor GoPay penerima top-up")
	if err != nil {
		return err
	}
	app.ui.setHTTPEvent("Memeriksa penerima top-up", "Memastikan nomor tujuan terdaftar sebagai akun GoPay.")
	recipient, err := app.customer.FindTopupRecipient(phoneNumber)
	if err != nil {
		return err
	}
	recipientRows, err := customerResponseRows(recipient)
	if err != nil {
		return err
	}
	app.ui.presentReview("Respons penerima top-up", "Field respons provider ditampilkan apa adanya", recipientRows, "info")
	if !recipient.Success {
		return errors.New("nomor tersebut tidak dapat digunakan sebagai penerima top-up")
	}
	var recipientData struct {
		Name        *string `json:"name"`
		KYCName     *string `json:"kyc_name"`
		PhoneNumber *string `json:"phone_number"`
	}
	if err := json.Unmarshal(recipient.Data, &recipientData); err != nil {
		return err
	}
	if recipientData.Name == nil || recipientData.KYCName == nil || recipientData.PhoneNumber == nil {
		return errors.New("recipient response omitted required name or phone_number fields")
	}
	recipientName := *recipientData.Name
	if strings.TrimSpace(recipientName) == "" {
		recipientName = *recipientData.KYCName
	}
	recipientPhone := *recipientData.PhoneNumber
	if strings.TrimSpace(recipientName) == "" || strings.TrimSpace(recipientPhone) == "" {
		return errors.New("respons penerima tidak berisi nama atau nomor GoPay")
	}
	confirmed, err := app.askYesNo(fmt.Sprintf("Lanjutkan top-up ke %s (%s)?", recipientName, recipientPhone))
	if err != nil {
		return err
	}
	if !confirmed {
		return nil
	}

	channels, err := app.fetchVATopupChannels()
	if err != nil {
		return err
	}
	channelLabels := make([]string, len(channels))
	for i, channel := range channels {
		channelLabels[i] = channel.Label
		if channel.Help != "" {
			channelLabels[i] += " · " + channel.Help
		}
	}
	channelIndex, err := app.choose("Pilih channel VA:", channelLabels)
	if err != nil {
		return err
	}
	if channelIndex < 0 || channelIndex >= len(channels) {
		return nil
	}
	channel := channels[channelIndex]
	amount, err := app.askAmount("Nominal top-up")
	if err != nil {
		return err
	}
	app.ui.presentReview("Konfirmasi top-up VA", "Pesanan dibuat setelah konfirmasi", [][2]string{
		{"Nomor GoPay", recipientPhone},
		{"Penerima", recipientName},
		{"Channel VA", channel.Label},
		{"Nominal", formatIDRDemo(amount)},
	}, "warn")
	confirmed, err = app.askYesNo(fmt.Sprintf("Buat top-up %s melalui %s?", formatIDRDemo(amount), channel.Label))
	if err != nil || !confirmed {
		return err
	}
	app.ui.setHTTPEvent("Membuat VA top-up", fmt.Sprintf("%s melalui %s untuk %s. Mengecek batas nominal dan biaya sebelum membuat order.", formatIDRDemo(amount), channel.Label, recipientPhone))
	created, err := app.customer.CreateTopup(sdk.TopupOptions{
		PhoneNumber: phoneNumber,
		Amount:      amount,
		BankCode:    channel.Code,
	})
	if err != nil {
		return err
	}
	createdRows, err := customerResponseRows(created)
	if err != nil {
		return err
	}
	app.ui.presentReview("Respons pembuatan VA", "Field respons provider ditampilkan apa adanya", createdRows, "info")
	if !created.Success {
		return errors.New("provider tidak menerima pembuatan VA top-up")
	}
	var createdData struct {
		PaymentID *string `json:"payment_id"`
	}
	if err := json.Unmarshal(created.Data, &createdData); err != nil {
		return err
	}
	if createdData.PaymentID == nil || strings.TrimSpace(*createdData.PaymentID) == "" {
		return errors.New("respons pembuatan VA tidak berisi payment_id")
	}
	createdPaymentID := *createdData.PaymentID
	var order sdk.CustomerResponse
	for attempt := 0; attempt < 3; attempt++ {
		app.ui.setHTTPEvent("Instruksi pembayaran VA", fmt.Sprintf("Memuat status order dari payment_id (percobaan %d/3).", attempt+1))
		order, err = app.customer.GetTopupOrderStatus(createdPaymentID)
		if err == nil {
			break
		}
		var apiError *sdk.GMAAPIError
		if !errors.As(err, &apiError) || apiError.Status != http.StatusNotFound || attempt == 2 {
			return err
		}
		time.Sleep(2 * time.Second)
	}
	return app.presentVATopupOrder(order, createdPaymentID)
}

func (app *demoApp) savedRecipientTransferMenu() error {
	app.ui.pushCrumb("Penerima tersimpan")
	defer app.ui.popCrumb("Penerima tersimpan")
	for {
		items := []simpleMenuItem{
			{Title: "Penerima tersimpan", Help: "Pilih penerima dan provider tujuan dari data yang tersedia."},
			{Title: "Penerima terakhir", Help: "Lihat tujuan yang pernah digunakan sebelumnya."},
		}
		choice, err := app.menu("Penerima tersimpan", items, "Gunakan tujuan yang sudah pernah disimpan ♡")
		if err != nil || choice < 0 {
			return err
		}
		actions := []func() error{
			app.transferToRecipient,
			app.showRecentRecipients,
		}
		if err := app.runMenuTask(items[choice], actions[choice]); err != nil {
			return err
		}
	}
}

func (app *demoApp) transferToNewEWallet() error {
	if err := app.ensureWallet(); err != nil {
		return err
	}
	app.ui.setHTTPEvent("Pilihan e-wallet", "Memuat provider e-wallet yang bisa dipilih.")
	response, err := app.customer.ListEWalletProviders()
	if err != nil {
		return err
	}
	var providerData receivingMethodsData
	if err := json.Unmarshal(response.Data, &providerData); err != nil {
		return err
	}
	providers := make([]eWalletProvider, 0, len(providerData.Accounts))
	seen := make(map[string]bool)
	for _, account := range providerData.Accounts {
		if (account.AccountType != "E_WALLET" && account.AccountType != "GOPAY_WALLET") ||
			!account.IsActive || account.IsBlocked || seen[account.CompanyCode] {
			continue
		}
		seen[account.CompanyCode] = true
		name := account.CompanyName
		if name == "" {
			name = account.CompanyCode
		}
		providers = append(providers, eWalletProvider{CompanyCode: account.CompanyCode, CompanyName: name})
	}
	app.presentCustomerSummary("Pilihan e-wallet", "Memuat provider e-wallet yang bisa dipilih.", response, fmt.Sprintf("%d provider e-wallet tersedia.", len(providers)))
	if len(providers) == 0 {
		return errors.New("Belum ada provider e-wallet yang tersedia.")
	}
	providerLabels := make([]string, len(providers))
	for index, provider := range providers {
		providerLabels[index] = provider.CompanyName
	}
	providerIndex, err := app.choose("Pilih provider e-wallet:", providerLabels)
	if err != nil || providerIndex < 0 {
		return err
	}
	provider := providers[providerIndex]
	phoneLabel := "Nomor ponsel penerima " + provider.CompanyName
	phoneInput, err := app.ui.readLine(inputOptions{
		Label: phoneLabel,
		Hint:  "Boleh 08…, 8…, 62…, atau +62…",
		Validate: func(value string) string {
			digits := digitsOnly(value)
			switch {
			case strings.HasPrefix(digits, "62"):
				digits = digits[2:]
			case strings.HasPrefix(digits, "0"):
				digits = digits[1:]
			}
			if len(digits) < 8 || len(digits) > 15 {
				return "Masukkan nomor ponsel Indonesia yang valid."
			}
			return ""
		},
		Record: func(value string) string {
			phone, _ := normalizeIndonesianPhone(value)
			return "0" + phone
		},
	})
	if err != nil {
		return err
	}
	phoneDigits, err := normalizeIndonesianPhone(phoneInput)
	if err != nil {
		return err
	}
	localPhone := "0" + phoneDigits
	app.ui.setHTTPEvent(
		"Memeriksa nomor penerima",
		"Provider: "+provider.CompanyName+"\nNomor ponsel: "+localPhone,
	)
	profile, err := app.customer.FindTransferRecipient(localPhone, sdk.BeneficiaryProfileOptions{
		BeneficiaryType: "BENEFICIARY_PHONE_NO",
		BeneficiaryName: stringPointer(provider.CompanyCode),
	})
	if err != nil {
		return err
	}
	var profileData transferProfileData
	if err := json.Unmarshal(profile.Data, &profileData); err != nil {
		return err
	}
	profileStatus := "perlu diperiksa"
	if profile.Success {
		profileStatus = "diterima"
	}
	app.ui.presentLatestCardText(
		"Memeriksa nomor penerima",
		"Provider: "+provider.CompanyName+"\nNomor ponsel: "+localPhone,
		true,
		fmt.Sprintf("Pemeriksaan penerima selesai: %s\nTujuan provider: %d", profileStatus, len(profileData.Destinations)),
	)
	destination := transferDestinationData{}
	if profileData.PreferredDestination != nil {
		destination = *profileData.PreferredDestination
	} else {
		for _, candidate := range profileData.Destinations {
			if candidate.ID != "" {
				destination = candidate
				break
			}
		}
	}
	if destination.ID == "" || destination.IDType == "" {
		return errors.New("Respons penerima belum menyediakan metode transfer.")
	}
	profileID := profileData.ID
	if profileID == "" {
		profileID = localPhone
	}
	profileType := profileData.Type
	if profileType == "" {
		profileType = "BENEFICIARY_PHONE_NO"
	}
	directDestination := destination.IDType == "DESTINATION_ACCOUNT_ID"
	accountID := destination.AccountID
	companyCode := destination.CompanyCode
	if profileType == "BENEFICIARY_PHONE_NO" {
		if destination.AccountType == "BANK_ACCOUNT" && profileID != "" {
			accountID = destination.ID
		} else {
			accountID = strings.Replace(profileID, "+", "", 1)
		}
		if destination.AccountType != "BANK_ACCOUNT" || profileID == "" {
			companyCode = "PHONE_NUMBER"
		}
	}
	if accountID == "" || companyCode == "" {
		return errors.New("Respons penerima belum menyediakan identitas tujuan transfer.")
	}
	amount, err := app.askAmount("Nominal transfer")
	if err != nil {
		return err
	}
	var transferDestination sdk.TransferDestination
	if profileType != "BENEFICIARY_PHONE_NO" {
		transferDestination = sdk.TransferDestination{
			ID: stringPointer(destination.ID), IDType: stringPointer(destination.IDType),
			ReceiverID: stringPointer(profileID), ReceiverType: stringPointer(profileType),
		}
	} else if directDestination {
		accountName := destination.AccountName
		if accountName == "" {
			accountName = profileData.Name
		}
		transferDestination = sdk.TransferDestination{
			AccountID:   stringPointer(accountID),
			AccountName: stringPointer(accountName),
			CompanyCode: stringPointer(companyCode),
		}
	} else {
		transferDestination = sdk.TransferDestination{
			ID: stringPointer(destination.ID), IDType: stringPointer(destination.IDType),
			ReceiverID: stringPointer(accountID), ReceiverType: stringPointer(companyCode),
		}
	}
	destinationID := destination.ID
	destinationIDType := destination.IDType
	settings := sdk.TransferSettingsOptions{
		DestinationID: destinationID, DestinationType: destinationIDType,
		Amount: amount, BeneficiaryID: profileID, BeneficiaryIDType: profileType,
	}
	funding := sdk.SourceAccountsOptions{
		Intent: destination.Intent, Amount: amount, Currency: "IDR",
		BeneficiaryIdentifier: profileID, BeneficiaryType: profileType,
		ReceivingMethodID: destination.ID,
	}
	if directDestination {
		destinationID = accountID
		destinationIDType = "DESTINATION_ACCOUNT_ID"
		settings = sdk.TransferSettingsOptions{
			Flow: "direct_transfer", DestinationType: "DESTINATION_ACCOUNT_ID",
			DestinationAccountID: accountID, DestinationCompanyCode: companyCode,
			Amount: amount, BeneficiaryID: profileID, BeneficiaryIDType: profileType,
		}
		funding = sdk.SourceAccountsOptions{
			Intent: destination.Intent, Amount: amount, Currency: "IDR",
			DestinationType: "DESTINATION_ACCOUNT_ID", AccountID: accountID, CompanyCode: companyCode,
		}
	}
	recipientName := destination.AccountName
	if recipientName == "" {
		recipientName = profileData.Name
	}
	destinationName := destination.CompanyName
	if destinationName == "" {
		destinationName = provider.CompanyName
	}
	return app.executeTransfer(transferPlan{
		Amount:               amount,
		RecipientName:        recipientName,
		MetadataReceiverName: firstNonEmptyDemo(destination.AccountName, profileData.Name),
		DestinationName:      destinationName,
		Destination:          transferDestination, DestinationID: destinationID, DestinationIDType: destinationIDType,
		AccountID: accountID, CompanyCode: companyCode, Settings: settings, Funding: funding,
	})
}

func (app *demoApp) transferToNewBank() error {
	if err := app.ensureWallet(); err != nil {
		return err
	}
	app.ui.setHTTPEvent("Daftar bank", "Memuat bank yang bisa digunakan untuk rekening tujuan.")
	response, err := app.customer.ListTransferBanks(sdk.BeneficiaryBanksOptions{
		Type: "transfer", ShowWithdrawalBlockStatus: boolPointer(true),
	})
	if err != nil {
		return err
	}
	var bankData transferBanksData
	if err := json.Unmarshal(response.Data, &bankData); err != nil {
		return err
	}
	banks := uniqueBankOptionsDemo(
		bankData.TopBanks,
		bankData.PartnerBanks,
		bankData.OurBanks,
		bankData.OtherBanks,
		bankData.Banks,
	)
	app.presentCustomerSummary("Daftar bank", "Memuat bank yang bisa digunakan untuk rekening tujuan.", response, fmt.Sprintf("%d bank tersedia (lihat inspector untuk daftar lengkap).", len(banks)))
	labels := make([]string, len(banks))
	for index, bank := range banks {
		labels[index] = fmt.Sprintf("%s · %s", firstNonEmptyDemo(bank.BankName, bank.BankShortName, "Bank"), firstNonEmptyDemo(bank.BankCode, "—"))
	}
	bankIndex, err := app.choose("Pilih bank tujuan:", labels)
	if err != nil || bankIndex < 0 {
		return err
	}
	bank := banks[bankIndex]
	if bank.BankCode == "" {
		return errors.New("Bank ini belum menyediakan kode yang diperlukan.")
	}
	accountNumber, err := app.ask("Nomor rekening tujuan")
	if err != nil {
		return err
	}
	app.ui.setHTTPEvent(
		"Memeriksa rekening tujuan",
		fmt.Sprintf("Bank: %s\nNomor rekening: %s", firstNonEmptyDemo(bank.BankName, bank.BankShortName, "Bank"), accountNumber),
	)
	validation, err := app.customer.VerifyBankRecipient(sdk.ValidateBankAccountRequest{
		BankCode: bank.BankCode, AccountNumber: accountNumber,
	})
	if err != nil {
		return err
	}
	var validated struct {
		AccountName        string `json:"account_name"`
		DisplayAccountName string `json:"display_account_name"`
	}
	if err := json.Unmarshal(validation.Data, &validated); err != nil {
		return err
	}
	validationText := "Pemeriksaan rekening selesai.\nPeriksa kembali detail rekening."
	if validation.Success {
		validationText = "Pemeriksaan rekening selesai.\nRekening dapat digunakan."
	}
	validationText += "\n" + validated.AccountName
	validationErrors := make([]string, len(validation.Errors))
	for index, detail := range validation.Errors {
		validationErrors[index] = detail.Message
	}
	validationText += "\n" + strings.Join(validationErrors, "; ")
	app.presentCustomerSummary("Memeriksa rekening tujuan", fmt.Sprintf("Bank: %s\nNomor rekening: %s", firstNonEmptyDemo(bank.BankName, bank.BankShortName, "Bank"), accountNumber), validation, validationText)
	if !validation.Success {
		return errors.New("Rekening belum lolos pemeriksaan. Periksa detailnya sebelum mencoba lagi.")
	}
	amount, err := app.askAmount("Nominal transfer")
	if err != nil {
		return err
	}
	return app.executeTransfer(transferPlan{
		Amount:               amount,
		RecipientName:        validated.DisplayAccountName,
		MetadataReceiverName: validated.AccountName,
		DestinationName:      firstNonEmptyDemo(bank.BankName, bank.BankShortName, "Bank"),
		Destination: sdk.TransferDestination{
			AccountID:   stringPointer(accountNumber),
			AccountName: stringPointer(validated.AccountName),
			CompanyCode: stringPointer(bank.BankCode),
		},
		DestinationID:     accountNumber,
		DestinationIDType: "DESTINATION_ACCOUNT_ID",
		AccountID:         accountNumber,
		CompanyCode:       bank.BankCode,
		Settings: sdk.TransferSettingsOptions{
			DestinationType:      "DESTINATION_ACCOUNT_ID",
			DestinationAccountID: accountNumber, DestinationCompanyCode: bank.BankCode,
			Amount: amount,
		},
		Funding: sdk.SourceAccountsOptions{
			Intent: "BANK_TRANSFER", Amount: amount, Currency: "IDR",
			DestinationType: "DESTINATION_ACCOUNT_ID", AccountID: accountNumber, CompanyCode: bank.BankCode,
		},
	})
}

func (app *demoApp) transferToRecipient() error {
	if err := app.ensureWallet(); err != nil {
		return err
	}
	app.ui.setHTTPEvent(
		"Penerima tersimpan",
		"Pilih penerima yang sudah tersimpan, lalu pilih tujuan dari data provider.",
	)
	response, err := app.customer.ListSavedRecipients(sdk.BeneficiaryOptions{Page: 1, PageSize: 20})
	if err != nil {
		return err
	}
	var recipients transferBeneficiaryList
	if err := json.Unmarshal(response.Data, &recipients); err != nil {
		return err
	}
	recipientLines := make([]string, 0, len(recipients))
	for _, recipient := range recipients {
		name := firstNonEmptyDemo(recipient.BeneficiaryName, recipient.Display.Title, "Penerima")
		account := firstNonEmptyDemo(recipient.Metadata.Accounts, recipient.CompanyName, recipient.AccountType, "Akun")
		recipientLines = append(recipientLines, name+" · "+account)
	}
	recipientBody := strings.Join(recipientLines, "\n")
	if recipientBody == "" {
		recipientBody = "Belum ada penerima tersimpan."
	}
	app.ui.presentLatestCardText("Penerima tersimpan", "Pilih penerima yang sudah tersimpan, lalu pilih tujuan dari data provider.", true, recipientBody)
	labels := make([]string, len(recipients))
	for index, recipient := range recipients {
		name := recipient.BeneficiaryName
		if name == "" {
			name = recipient.Display.Title
		}
		if name == "" {
			name = "Penerima"
		}
		account := firstNonEmptyDemo(recipient.Metadata.Accounts, recipient.CompanyName, recipient.AccountType, "Akun")
		labels[index] = name + " · " + account
	}
	recipientIndex, err := app.choose("Kirim ke siapa?", labels)
	if err != nil || recipientIndex < 0 {
		return err
	}
	selected := recipients[recipientIndex]
	beneficiaryID := selected.ID
	if beneficiaryID == "" {
		beneficiaryID = selected.BeneficiaryID
	}
	if beneficiaryID == "" {
		return errors.New("Penerima ini belum memiliki identitas yang bisa digunakan untuk transfer.")
	}
	amount, err := app.askAmount("Nominal transfer")
	if err != nil {
		return err
	}
	beneficiaryType := selected.BeneficiaryType
	if beneficiaryType == "" {
		beneficiaryType = "BENEFICIARY_ID"
	}
	app.ui.setHTTPEvent("Memeriksa detail penerima", "Penerima: "+firstNonEmptyDemo(selected.BeneficiaryName, "akun tersimpan"))
	profile, err := app.customer.FindTransferRecipient(
		beneficiaryID,
		sdk.BeneficiaryProfileOptions{BeneficiaryType: beneficiaryType},
	)
	if err != nil {
		return err
	}
	var profileData transferProfileData
	if err := json.Unmarshal(profile.Data, &profileData); err != nil {
		return err
	}
	profileName := firstNonEmptyDemo(profileData.Name, selected.BeneficiaryName, "—")
	verified := "belum"
	if profileData.IsVerified {
		verified = "ya"
	}
	app.ui.presentLatestCardText(
		"Memeriksa detail penerima",
		"Penerima: "+firstNonEmptyDemo(selected.BeneficiaryName, "akun tersimpan"),
		true,
		fmt.Sprintf("Nama: %s\nTujuan tersedia: %d\nAkun terverifikasi: %s", profileName, len(profileData.Destinations), verified),
	)
	destinations := make([]transferDestinationData, 0, len(profileData.Destinations)+1)
	if profileData.PreferredDestination != nil {
		destinations = append(destinations, *profileData.PreferredDestination)
	}
	destinations = append(destinations, profileData.Destinations...)
	if len(destinations) == 0 {
		return errors.New("Penerima ini belum memiliki tujuan transfer yang tersimpan.")
	}
	destinationLabels := make([]string, len(destinations))
	for index, destination := range destinations {
		name := destination.AccountName
		if name == "" {
			name = destination.CompanyName
		}
		if name == "" {
			name = destination.Display.Title
		}
		if name == "" {
			name = "Tujuan"
		}
		account := firstNonEmptyDemo(destination.CompanyName, destination.AccountType, destination.CompanyCode, "Akun")
		destinationLabels[index] = name + " · " + account
	}
	destinationIndex, err := app.choose("Pilih tujuan transfer:", destinationLabels)
	if err != nil || destinationIndex < 0 {
		return err
	}
	destination := destinations[destinationIndex]
	if destination.ID == "" || destination.IDType == "" || destination.AccountID == "" || destination.CompanyCode == "" {
		if destination.ID == "" || destination.IDType == "" || destination.AccountID == "" {
			return errors.New("Detail tujuan belum lengkap untuk melanjutkan transfer.")
		}
		return errors.New("Provider belum mengirim company_code untuk tujuan transfer ini.")
	}
	return app.executeTransfer(transferPlan{
		Amount:               amount,
		RecipientName:        firstNonEmptyDemo(destination.AccountName, selected.BeneficiaryName, "akun tersimpan"),
		MetadataReceiverName: firstNonEmptyDemo(destination.AccountName, selected.BeneficiaryName),
		DestinationName:      firstNonEmptyDemo(destination.CompanyName, destination.AccountType, destination.CompanyCode, "Tujuan provider"),
		Destination: sdk.TransferDestination{
			ID: stringPointer(destination.ID), IDType: stringPointer(destination.IDType),
			ReceiverID: stringPointer(beneficiaryID), ReceiverType: stringPointer(beneficiaryType),
		},
		DestinationID: destination.ID, DestinationIDType: destination.IDType,
		AccountID: destination.AccountID, CompanyCode: destination.CompanyCode,
		Settings: sdk.TransferSettingsOptions{
			DestinationID: destination.ID, DestinationType: destination.IDType, Amount: amount,
			BeneficiaryID: beneficiaryID, BeneficiaryIDType: beneficiaryType,
		},
		Funding: sdk.SourceAccountsOptions{
			Intent: destination.Intent, Amount: amount, Currency: "IDR",
			BeneficiaryIdentifier: beneficiaryID, BeneficiaryType: beneficiaryType,
			ReceivingMethodID: destination.ID,
		},
	})
}

func firstNonEmptyDemo(values ...string) string {
	for _, value := range values {
		if value != "" {
			return value
		}
	}
	return ""
}

func uniqueBankOptionsDemo(groups ...[]bankOption) []bankOption {
	seen := make(map[string]struct{})
	unique := make([]bankOption, 0)
	for _, group := range groups {
		for _, bank := range group {
			if bank.BankCode != "" {
				if _, exists := seen[bank.BankCode]; exists {
					continue
				}
				seen[bank.BankCode] = struct{}{}
			}
			unique = append(unique, bank)
		}
	}
	return unique
}

func (app *demoApp) executeTransfer(plan transferPlan) error {
	app.ui.setHTTPEvent(
		"Memeriksa ketersediaan transfer",
		fmt.Sprintf("Nominal: %s\nPenerima: %s\nTujuan: %s", formatIDRDemo(plan.Amount), plan.RecipientName, plan.DestinationName),
	)
	settings, err := app.customer.GetTransferOptions(plan.Settings)
	if err != nil {
		return err
	}
	settingsStatus := "tidak"
	if settings.Success {
		settingsStatus = "ya"
	}
	settingsErrors := make([]string, len(settings.Errors))
	for index, detail := range settings.Errors {
		settingsErrors[index] = detail.Message
	}
	app.presentCustomerSummary(
		"Memeriksa ketersediaan transfer",
		fmt.Sprintf("Nominal: %s\nPenerima: %s\nTujuan: %s", formatIDRDemo(plan.Amount), plan.RecipientName, plan.DestinationName),
		settings,
		"Pengaturan transfer tersedia: "+settingsStatus+"\n"+strings.Join(settingsErrors, "; "),
	)
	if !settings.Success {
		return errors.New("Transfer ini belum bisa dilanjutkan.")
	}
	app.ui.setHTTPEvent(
		"Memeriksa sumber dana",
		fmt.Sprintf("Nominal: %s\nTujuan: %s", formatIDRDemo(plan.Amount), plan.DestinationName),
	)
	fundingResponse, err := app.customer.ListTransferFundingSources(plan.Funding)
	if err != nil {
		return err
	}
	var fundingData transferFundingData
	if err := json.Unmarshal(fundingResponse.Data, &fundingData); err != nil {
		return err
	}
	groups := append([]fundingAccountGroup{}, fundingData.Accounts...)
	groups = append(groups, fundingData.Methods...)
	groups = append(groups, fundingData.VirtualAccounts...)
	fundingLines := make([]string, 0)
	for _, group := range groups {
		for _, account := range group.Data {
			name := firstNonEmptyDemo(account.Display.Title, account.Code, "Sumber dana")
			availability := "tidak tersedia"
			if account.IsAvailable {
				availability = "tersedia"
			}
			fundingLines = append(fundingLines, name+" · "+availability)
		}
	}
	fundingBody := strings.Join(fundingLines, "\n")
	if fundingBody == "" {
		fundingBody = "Tidak ada sumber dana yang tersedia."
	}
	app.ui.presentLatestCardText(
		"Memeriksa sumber dana",
		fmt.Sprintf("Nominal: %s\nTujuan: %s", formatIDRDemo(plan.Amount), plan.DestinationName),
		true,
		fundingBody,
	)
	availableSources := make([]fundingAccount, 0)
	for _, group := range groups {
		for _, account := range group.Data {
			if account.Code == "GOPAY_WALLET" && account.IsAvailable && account.ID != "" {
				availableSources = append(availableSources, account)
			}
		}
	}
	if len(availableSources) == 0 {
		return errors.New("Belum ada pilihan yang bisa digunakan.")
	}
	sourceLabels := make([]string, len(availableSources))
	for index, source := range availableSources {
		sourceLabels[index] = firstNonEmptyDemo(source.Display.Title, "GoPay Wallet") + " · saldo tersedia"
	}
	sourceIndex, err := app.choose("Pilih sumber dana:", sourceLabels)
	if err != nil || sourceIndex < 0 {
		return err
	}
	selectedSource := availableSources[sourceIndex]
	app.ui.setHTTPEvent(
		"Menghitung biaya transfer",
		fmt.Sprintf("Nominal: %s\nPenerima: %s\nSumber dana: GoPay Wallet", formatIDRDemo(plan.Amount), plan.RecipientName),
	)
	feeResponse, err := app.customer.CalculateTransferFee(sdk.TransferFeeOptions{
		PaymentOptionToken: selectedSource.ID,
		Amount:             plan.Amount, Currency: "IDR",
		DestinationID: plan.DestinationID, DestinationIDType: plan.DestinationIDType,
		AccountID: plan.AccountID, CompanyCode: plan.CompanyCode,
	})
	if err != nil {
		return err
	}
	var fee transferFeeData
	if err := json.Unmarshal(feeResponse.Data, &fee); err != nil {
		return err
	}
	app.presentCustomerSummary(
		"Menghitung biaya transfer",
		fmt.Sprintf("Nominal: %s\nPenerima: %s\nSumber dana: GoPay Wallet", formatIDRDemo(plan.Amount), plan.RecipientName),
		feeResponse,
		fmt.Sprintf("Nominal transfer: %s\nBiaya layanan: %s\nTotal: %s", formatMoneyDemo(fee.Amount), formatMoneyDemo(fee.ServiceFee), formatMoneyDemo(fee.TotalAmount)),
	)
	description, err := app.ask("Catatan transfer (opsional)")
	if err != nil {
		return err
	}
	app.ui.presentReview(
		"Periksa transfer",
		"Dana akan dikirim dari GoPay Wallet",
		[][2]string{
			{"Penerima", plan.RecipientName},
			{"Tujuan", plan.DestinationName},
			{"Nominal", formatMoneyDemo(fee.Amount)},
			{"Biaya layanan", formatMoneyDemo(fee.ServiceFee)},
			{"Total", formatMoneyDemo(fee.TotalAmount)},
		},
		"warn",
	)
	approved, err := app.confirm("KIRIM")
	if err != nil || !approved {
		return err
	}
	transfer := sdk.CustomerTransferRequest{
		Source:            sdk.TransferSource{PaymentMethod: "GOPAY_WALLET", PaymentOptionToken: selectedSource.ID},
		Destination:       plan.Destination,
		Amount:            sdk.TransferAmount{Value: plan.Amount, Currency: "IDR"},
		Metadata:          sdk.CustomerTransferMetadata{ReceiverName: stringPointer(plan.MetadataReceiverName)},
		AdditionalDetails: map[string]json.RawMessage{},
		Description:       description,
	}
	app.ui.setHTTPEvent(
		"Mengirim transfer",
		fmt.Sprintf("Penerima: %s\nNominal: %s\nBiaya: %s\nTotal: %s", plan.RecipientName, formatMoneyDemo(fee.Amount), formatMoneyDemo(fee.ServiceFee), formatMoneyDemo(fee.TotalAmount)),
	)
	result, err := app.customer.SendTransfer(transfer)
	if err == nil {
		var transferResult struct {
			PaymentID string `json:"payment_id"`
		}
		if err := json.Unmarshal(result.Data, &transferResult); err != nil {
			return err
		}
		paymentID := firstNonEmptyDemo(transferResult.PaymentID, "tersedia di riwayat")
		app.presentCustomerSummary(
			"Mengirim transfer",
			fmt.Sprintf("Penerima: %s\nNominal: %s\nBiaya: %s\nTotal: %s", plan.RecipientName, formatMoneyDemo(fee.Amount), formatMoneyDemo(fee.ServiceFee), formatMoneyDemo(fee.TotalAmount)),
			result,
			"Transfer diterima.\nNomor pembayaran: "+paymentID,
		)
		fmt.Printf("%s✓ Transfer berhasil diproses: %s%s\n", ansiGreen, firstNonEmptyDemo(transferResult.PaymentID, "diterima"), ansiReset)
		return nil
	}
	var apiError *sdk.GMAAPIError
	if !errors.As(err, &apiError) || apiError.Service != sdk.ServiceCustomerWeb {
		return err
	}
	var challengeBody struct {
		Data struct {
			Challenge json.RawMessage `json:"challenge"`
		} `json:"data"`
	}
	if json.Unmarshal(apiError.Body, &challengeBody) != nil ||
		len(challengeBody.Data.Challenge) == 0 ||
		string(challengeBody.Data.Challenge) == "null" {
		return err
	}
	app.ui.presentLatestCardText(
		"Mengirim transfer",
		fmt.Sprintf("Penerima: %s\nNominal: %s\nBiaya: %s\nTotal: %s", plan.RecipientName, formatMoneyDemo(fee.Amount), formatMoneyDemo(fee.ServiceFee), formatMoneyDemo(fee.TotalAmount)),
		false,
		"GMAAPIError: "+apiError.Error(),
	)
	var challenge transferPINChallenge
	if err := json.Unmarshal(apiError.Body, &challenge); err != nil {
		return err
	}
	challengeData := challenge.Data.Challenge
	pin, err := app.askSecret("Masukkan PIN GoPay untuk menyetujui transfer")
	if err != nil {
		return err
	}
	app.ui.setHTTPEvent("Menyetujui transfer", "PIN disembunyikan. Kode persetujuan tidak akan ditampilkan.")
	pinResponse, err := app.customer.VerifyTransferPIN(sdk.CustomerPinTokenRequest{
		ChallengeID: challengeData.Action.Value.ChallengeID,
		ClientID:    challengeData.Action.Value.ClientID,
		PIN:         pin,
	})
	if err != nil {
		return err
	}
	app.presentCustomerSummary("Menyetujui transfer", "PIN disembunyikan. Kode persetujuan tidak akan ditampilkan.", pinResponse, "Persetujuan diterima.\nPIN tidak disimpan.")
	var pinData pinTokenData
	if err := json.Unmarshal(pinResponse.Data, &pinData); err != nil {
		return err
	}
	var pinChallenge transferPINSubmission
	pinChallenge.Metadata.ProviderType = challengeData.Metadata.ProviderType
	pinChallenge.Metadata.ChallengeID = challengeData.Metadata.ChallengeID
	pinChallenge.Metadata.ClientID = challengeData.Metadata.ClientID
	pinChallenge.Type = challengeData.Action.Type
	pinChallenge.Value.PINToken = pinData.Token
	transfer.Challenge, err = json.Marshal(pinChallenge)
	if err != nil {
		return err
	}
	app.ui.setHTTPEvent(
		"Menyelesaikan transfer",
		fmt.Sprintf("Penerima: %s\nNominal: %s\nTotal: %s\nPersetujuan: diterima", plan.RecipientName, formatMoneyDemo(fee.Amount), formatMoneyDemo(fee.TotalAmount)),
	)
	result, err = app.customer.SendTransfer(transfer)
	if err != nil {
		return err
	}
	var transferResult struct {
		PaymentID string `json:"payment_id"`
	}
	if err := json.Unmarshal(result.Data, &transferResult); err != nil {
		return err
	}
	app.presentCustomerSummary(
		"Menyelesaikan transfer",
		fmt.Sprintf("Penerima: %s\nNominal: %s\nTotal: %s\nPersetujuan: diterima", plan.RecipientName, formatMoneyDemo(fee.Amount), formatMoneyDemo(fee.TotalAmount)),
		result,
		"Transfer berhasil.\nNomor pembayaran: "+firstNonEmptyDemo(transferResult.PaymentID, "tersedia di riwayat"),
	)
	return nil
}

func formatMoneyDemo(value moneyData) string {
	if value.DisplayValue != "" {
		return value.DisplayValue
	}
	amount := value.Value
	if len(amount) == 0 || bytes.Equal(bytes.TrimSpace(amount), []byte("null")) {
		amount = value.Amount
	}
	if len(amount) == 0 || bytes.Equal(bytes.TrimSpace(amount), []byte("null")) {
		amount = value.Overall
	}
	if len(amount) == 0 || bytes.Equal(bytes.TrimSpace(amount), []byte("null")) {
		amount = json.RawMessage("0")
	}
	amountText := rawScalarText(amount)
	parsedAmount, err := strconv.ParseFloat(amountText, 64)
	if err != nil {
		return "Rp NaN"
	}
	if value.Currency != "" {
		return value.Currency + " " + strconv.FormatFloat(parsedAmount, 'f', -1, 64)
	}
	return formatIDRNumberDemo(parsedAmount)
}

func formatIDRNumberDemo(amount float64) string {
	rounded := math.Round(amount*1000) / 1000
	parts := strings.SplitN(strconv.FormatFloat(rounded, 'f', -1, 64), ".", 2)
	whole := parts[0]
	sign := ""
	if strings.HasPrefix(whole, "-") {
		sign = "-"
		whole = whole[1:]
	}
	for index := len(whole) - 3; index > 0; index -= 3 {
		whole = whole[:index] + "." + whole[index:]
	}
	formatted := "Rp " + sign + whole
	if len(parts) == 2 {
		formatted += "," + parts[1]
	}
	return formatted
}

func formatIDRDemo(amount int64) string {
	formatted := strconv.FormatInt(amount, 10)
	for index := len(formatted) - 3; index > 0; index -= 3 {
		formatted = formatted[:index] + "." + formatted[index:]
	}
	return "Rp " + formatted
}

func demoUUID() string {
	data := make([]byte, 16)
	if _, err := rand.Read(data); err != nil {
		return fmt.Sprintf("%d", time.Now().UnixNano())
	}
	data[6] = (data[6] & 0x0f) | 0x40
	data[8] = (data[8] & 0x3f) | 0x80
	encoded := hex.EncodeToString(data)
	return encoded[:8] + "-" + encoded[8:12] + "-" + encoded[12:16] + "-" + encoded[16:20] + "-" + encoded[20:]
}

func demoUniqueID() string {
	data := make([]byte, 8)
	if _, err := rand.Read(data); err != nil {
		return fmt.Sprintf("%016x", time.Now().UnixNano())
	}
	return hex.EncodeToString(data)
}

func trimJSWhitespace(value string) string {
	return strings.TrimFunc(value, func(character rune) bool {
		return character == '\u0009' || character == '\u000a' || character == '\u000b' ||
			character == '\u000c' || character == '\u000d' || character == '\u0020' ||
			character == '\u00a0' || character == '\u1680' ||
			(character >= '\u2000' && character <= '\u200a') ||
			character == '\u2028' || character == '\u2029' || character == '\u202f' ||
			character == '\u205f' || character == '\u3000' || character == '\ufeff'
	})
}

func (app *demoApp) ask(prompt string) (string, error) {
	line, err := app.ui.readLine(inputOptions{Label: prompt})
	return trimJSWhitespace(line), err
}

func (app *demoApp) askSecret(prompt string) (string, error) {
	line, err := app.ui.readLine(inputOptions{
		Label:  prompt,
		Secret: true,
		Hint:   "Input disembunyikan · tempel (paste) didukung",
	})
	return trimJSWhitespace(line), err
}

func (app *demoApp) askAmount(prompt string, defaults ...int64) (int64, error) {
	const maxSafeInteger int64 = 9007199254740991
	parse := func(value string) (int64, bool) {
		normalized := strings.Map(func(character rune) rune {
			isWhitespace := character == '\t' || character == '\n' || character == '\v' || character == '\f' || character == '\r' ||
				character == ' ' || character == '\u00A0' || character == '\uFEFF' || character == '\u1680' ||
				(character >= '\u2000' && character <= '\u200A') || character == '\u2028' || character == '\u2029' ||
				character == '\u202F' || character == '\u205F' || character == '\u3000'
			if character == '.' || character == ',' || character == '_' || isWhitespace {
				return -1
			}
			return character
		}, value)
		if normalized == "" {
			return 0, true
		}
		if len(normalized) > 2 && normalized[0] == '0' {
			base := 0
			switch normalized[1] {
			case 'x', 'X':
				base = 16
			case 'b', 'B':
				base = 2
			case 'o', 'O':
				base = 8
			}
			if base != 0 {
				parsed, err := strconv.ParseUint(normalized[2:], base, 64)
				return int64(parsed), err == nil && parsed <= uint64(maxSafeInteger)
			}
		}
		amount, err := strconv.ParseFloat(normalized, 64)
		if err != nil || math.Trunc(amount) != amount || amount < -float64(maxSafeInteger) || amount > float64(maxSafeInteger) {
			return 0, false
		}
		return int64(amount), true
	}
	format := func(value string) string {
		amount, ok := parse(value)
		if !ok || amount <= 0 {
			return ""
		}
		return formatIDRDemo(amount)
	}
	defaultValue := ""
	if len(defaults) > 0 && defaults[0] > 0 {
		defaultValue = strconv.FormatInt(defaults[0], 10)
	}
	value, err := app.ui.readLine(inputOptions{
		Label:   prompt + " dalam rupiah",
		Default: defaultValue,
		Validate: func(value string) string {
			amount, ok := parse(value)
			if !ok || amount <= 0 {
				return "Masukkan angka bulat yang lebih besar dari 0."
			}
			return ""
		},
		Preview: format,
	})
	if err != nil {
		return 0, err
	}
	amount, _ := parse(value)
	return amount, nil
}

func (app *demoApp) choose(title string, items []string) (int, error) {
	if len(items) == 0 {
		return -1, errors.New("Belum ada pilihan yang bisa digunakan.")
	}
	choice, err := app.ui.choose(title, items)
	if err == nil && choice >= 0 {
		label := strings.TrimSuffix(title, ":")
		fmt.Printf("%s· %s → %s%s\n", ansiDim, label, items[choice], ansiReset)
	}
	return choice, err
}

func (app *demoApp) confirm(word string) (bool, error) {
	_, err := app.ui.readLine(inputOptions{
		Label:          "Ketik " + word + " untuk melanjutkan",
		Hint:           "Esc untuk membatalkan",
		SuppressResult: true,
		Validate: func(value string) string {
			if value != word {
				return "Ketik persis: " + word
			}
			return ""
		},
	})
	if errors.Is(err, errInputCancelled) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return true, nil
}

func (app *demoApp) askYesNo(label string) (bool, error) {
	answer, err := app.ui.chooseYesNo(label, false)
	if err != nil {
		return false, err
	}
	value := "tidak"
	if answer {
		value = "ya"
	}
	fmt.Printf("%s· %s: %s%s\n", ansiDim, label, value, ansiReset)
	return answer, nil
}

func printSuccess(message string) {
	fmt.Printf("%s✓ %s%s\n", ansiGreen, message, ansiReset)
}

func (app *demoApp) printError(err error) {
	var apiError *sdk.GMAAPIError
	message := "Error: " + err.Error()
	if errors.As(err, &apiError) {
		message = "GMAAPIError: " + apiError.Error()
	}

	app.ui.mu.Lock()
	if len(app.ui.cards) > 0 {
		card := &app.ui.cards[len(app.ui.cards)-1]
		if apiError != nil && card.Warning {
			app.ui.mu.Unlock()
			return
		}
		if apiError != nil || (card.ExchangeID != 0 && card.Failed) {
			card.Pending = false
			card.Failed = true
			card.Warning = false
			card.Body = message
			app.ui.activeHTTP = false
			app.ui.activeCardIndex = -1
			app.ui.displayScroll = 0
			app.ui.mu.Unlock()
			return
		}
	}
	app.ui.mu.Unlock()
	fmt.Printf("%s✕ %s%s\n", ansiRed, message, ansiReset)
}

func (app *demoApp) runMenuTask(item simpleMenuItem, action func() error) error {
	app.ui.beginTask(item)
	if !item.NoPause {
		defer app.ui.popCrumb(item.Title)
	}
	err := action()
	if errors.Is(err, io.EOF) {
		return io.EOF
	}
	if errors.Is(err, errInputCancelled) {
		return nil
	}
	if err != nil {
		app.printError(err)
	}
	if item.NoPause {
		return nil
	}
	return app.ui.waitForTaskReturn(err != nil)
}

func (app *demoApp) run() error {
	app.ui.pushCrumb("Beranda")
	defer app.ui.popCrumb("Beranda")
	for {
		items := []simpleMenuItem{
			{Title: "✿ Ringkasan usaha & lokasi", Help: "Lihat profil dan pilih lokasi usaha aktif."},
			{Title: "♡ Buat pembayaran QRIS", Help: "Buat link pembayaran untuk pelanggan."},
			{Title: "✧ Transaksi", Help: "Cari pembayaran, batalkan, atau kembalikan dana.", NoPause: true},
			{Title: "❀ Pencairan", Help: "Periksa saldo, kelola rekening, dan ajukan pencairan.", NoPause: true},
			{Title: "❥ Transfer", Help: "Top-up VA atau transfer saldo GoPay Wallet ke tujuan.", NoPause: true},
			{Title: "✦ GoPay Wallet", Help: "Lihat saldo dan kelola transfer GoPay Customer Web.", NoPause: true},
			{Title: "❁ Aktivitas GoBiz", Help: "Masuk ke GoBiz dan lihat transaksi terbaru."},
			{Title: "♪ Akun & koneksi", Help: "Hubungkan akun atau lihat status sesi.", NoPause: true},
		}
		choice, err := app.ui.chooseMenu(
			"Beranda",
			"Halowww Chiwa>.< GoPay Customer & Gopay Merchant CLI · pilih menu dari pilihan berikut ♡",
			items,
			"Keluar",
		)
		if err != nil {
			return err
		}
		if choice < 0 {
			return app.saveSession()
		}
		actions := []func() error{
			app.showMerchantAndLocations,
			app.createQRISPayment,
			app.transactionMenu,
			app.payoutMenu,
			app.transferMenu,
			app.walletMenu,
			app.goBizMenu,
			app.accountMenu,
		}
		if err := app.runMenuTask(items[choice], actions[choice]); errors.Is(err, io.EOF) {
			return nil
		} else if err != nil {
			return err
		}
		if err := app.saveSession(); err != nil {
			fmt.Fprintf(os.Stderr, "%sTidak bisa menyimpan sesi: %v%s\n", ansiRed, err, ansiReset)
		}
	}
}

func (app *demoApp) eventCount() int {
	app.inspector.mu.Lock()
	defer app.inspector.mu.Unlock()
	return len(app.inspector.items)
}

func (app *demoApp) menu(title string, items []simpleMenuItem, subtitle string) (int, error) {
	return app.ui.chooseMenu(title, subtitle, items, "Kembali")
}

func (app *demoApp) ensureMerchant() error {
	if app.client.Tokens.GMA.AccessToken != "" {
		return nil
	}
	fmt.Printf("%sHubungkan akun GoPay Merchant untuk melanjutkan.%s\n", ansiYellow, ansiReset)
	return app.connectMerchant()
}

func (app *demoApp) ensureWallet() error {
	if app.client.Tokens.GoPayCustomer.AccessToken != "" {
		return nil
	}
	fmt.Printf("%sMenyiapkan akses GoPay Wallet…%s\n", ansiYellow, ansiReset)
	return app.connectCustomerWallet()
}

func (app *demoApp) ensureGoBiz() error {
	if app.client.Tokens.GoBizWeb.AccessToken != "" {
		return nil
	}
	fmt.Printf("%sHubungkan akun GoBiz untuk membuka laporan.%s\n", ansiYellow, ansiReset)
	return app.connectGoBiz()
}

func main() {
	ui := &terminalUI{eventIndex: -1, ratio: 0.46}
	app, err := newDemoApp(ui)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return
	}
	if err := ui.start(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return
	}
	defer func() {
		ui.stopUI()
	}()
	if err := app.run(); err != nil && !errors.Is(err, io.EOF) {
		app.printError(err)
	}
}
