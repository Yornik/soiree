package httpd

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/Yornik/soiree/internal/config"
	"github.com/Yornik/soiree/internal/store"
)

type fakeInternalStore struct {
	pingErr       error
	event         store.PublicInviteEvent
	household     store.InviteHousehold
	lookupErr     error
	submitErr     error
	otpResult     store.OTPIssueResult
	otpErr        error
	verifyResult  store.OTPVerifyResult
	verifyErr     error
	sessionErr    error
	summary       store.InviteSummary
	revokedTokens []string
	lastSubmit    store.PublicRSVPInput
}

func (f *fakeInternalStore) Ping(context.Context) error { return f.pingErr }
func (f *fakeInternalStore) PublicInviteEvent(context.Context) (store.PublicInviteEvent, error) {
	return f.event, nil
}
func (f *fakeInternalStore) LookupHousehold(context.Context, string, string) (store.InviteHousehold, error) {
	return f.household, f.lookupErr
}
func (f *fakeInternalStore) SubmitPublicRSVP(_ context.Context, in store.PublicRSVPInput) (store.InviteHousehold, error) {
	f.lastSubmit = in
	return f.household, f.submitErr
}
func (f *fakeInternalStore) CreateInviteOTP(context.Context, string, string) (store.OTPIssueResult, error) {
	return f.otpResult, f.otpErr
}
func (f *fakeInternalStore) VerifyInviteOTP(context.Context, string, string, string) (store.OTPVerifyResult, error) {
	return f.verifyResult, f.verifyErr
}
func (f *fakeInternalStore) GetGuestSessionHousehold(context.Context, string) (store.InviteHousehold, error) {
	return f.household, f.sessionErr
}
func (f *fakeInternalStore) UpdateGuestSessionRSVP(context.Context, store.SessionRSVPUpdate) (store.InviteHousehold, error) {
	return f.household, f.sessionErr
}
func (f *fakeInternalStore) RevokeGuestSession(_ context.Context, tok string) error {
	f.revokedTokens = append(f.revokedTokens, tok)
	return nil
}
func (f *fakeInternalStore) InviteSummaryCounts(context.Context) (store.InviteSummary, error) {
	return f.summary, nil
}

func newInternalTestServer(t *testing.T, st InternalInviteStore) (*Server, http.Handler) {
	t.Helper()
	cfg := config.Config{
		EventName:          "Test Wedding",
		Currency:           "EUR",
		ListenAddr:         ":8080",
		MetricsAddr:        ":9090",
		InternalListenAddr: ":8081",
		InternalToken:      "test-internal-bearer-token-012345",
		EventDate:          "2027-06-15",
	}
	srv := newServer(t, cfg)
	return srv, srv.newInternalHandler(st)
}

func TestInternalBearerAuthEnforced(t *testing.T) {
	fake := &fakeInternalStore{}
	_, h := newInternalTestServer(t, fake)

	for _, hdr := range []string{"", "Bearer wrong", "Basic dGVzdDp0ZXN0", "test-internal-bearer-token-012345"} {
		req := httptest.NewRequest(http.MethodGet, "/internal/v1/healthz", nil)
		if hdr != "" {
			req.Header.Set("Authorization", hdr)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Errorf("auth %q: status = %d, want 401", hdr, rec.Code)
		}
	}

	// Main organiser listener must NEVER expose /internal/v1/*.
	srv, _ := newInternalTestServer(t, fake)
	req := httptest.NewRequest(http.MethodGet, "/internal/v1/healthz", nil)
	req.Header.Set("Authorization", "Bearer test-internal-bearer-token-012345")
	rec := httptest.NewRecorder()
	srv.Handler().ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Errorf("main listener exposed /internal/v1/healthz with status %d, want 404", rec.Code)
	}
}

func TestInternalAPIEndpointsContract(t *testing.T) {
	now := time.Date(2026, 12, 27, 12, 0, 0, 0, time.UTC)
	hhID := uuid.New()
	guestID := uuid.New()
	schedID := uuid.New()
	faqID := uuid.New()

	hh := store.InviteHousehold{
		ID:              hhID,
		Label:           "Family Example",
		InviteCode:      "ABCD-EFGH",
		InviteToken:     "tok_direct_12345",
		Greeting:        "Welcome",
		Email:           "guest@example.test",
		Language:        "nl",
		MaxGuests:       2,
		InvitedSegments: []string{"ceremony", "lunch"},
		RespondedAt:     &now,
		Guests: []store.InviteGuest{{
			ID:           guestID,
			HouseholdID:  hhID,
			Position:     0,
			Name:         "Jane Example",
			Status:       "attending",
			DietaryTags:  []string{"vegetarian"},
			DietaryNotes: "no nuts",
		}},
	}
	fake := &fakeInternalStore{
		event: store.PublicInviteEvent{
			Settings: store.PublicInviteSettings{
				Title:           "Yornik & Fano",
				EditionLabel:    "INVITATION · EDITION I",
				DateDisplay:     "Date to be announced",
				DefaultLanguage: "en",
				UpdatedAt:       now,
			},
			Schedule: []store.PublicScheduleItem{{
				ID: schedID, Position: 0, TimeLabel: "13:00", Title: "Ceremony", Location: "Hall",
			}},
			FAQ: []store.PublicFAQItem{{
				ID: faqID, Position: 0, Question: "Dress code?", Answer: "Comfortable.",
			}},
		},
		household: hh,
		otpResult: store.OTPIssueResult{
			Issued: true, Email: "guest@example.test", Code: "482910", Language: "nl",
		},
		verifyResult: store.OTPVerifyResult{
			SessionToken: "sess_abc123", TTLSeconds: 604800, Household: hh,
		},
		summary: store.InviteSummary{
			HouseholdsTotal: 10, HouseholdsResponded: 6, GuestsAttending: 12, GuestsDeclined: 2, GuestsPending: 4,
		},
	}

	_, h := newInternalTestServer(t, fake)
	doReq := func(method, path string, body any) *httptest.ResponseRecorder {
		var rdr io.Reader
		if body != nil {
			b, err := json.Marshal(body)
			if err != nil {
				t.Fatalf("marshal: %v", err)
			}
			rdr = bytes.NewReader(b)
		}
		req := httptest.NewRequest(method, path, rdr)
		req.Header.Set("Authorization", "Bearer test-internal-bearer-token-012345")
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	// healthz
	if rec := doReq(http.MethodGet, "/internal/v1/healthz", nil); rec.Code != http.StatusOK {
		t.Fatalf("healthz = %d, want 200", rec.Code)
	}
	fake.pingErr = errors.New("db down")
	if rec := doReq(http.MethodGet, "/internal/v1/healthz", nil); rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("healthz down = %d, want 503", rec.Code)
	}
	fake.pingErr = nil

	// event (verifies fallback EventDate from cfg when DB event_date is blank)
	rec := doReq(http.MethodGet, "/internal/v1/event", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("event = %d: %s", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("Cache-Control") != "no-store" {
		t.Errorf("Cache-Control = %q, want no-store", rec.Header().Get("Cache-Control"))
	}
	var ev internalEventDocumentWire
	if err := json.Unmarshal(rec.Body.Bytes(), &ev); err != nil {
		t.Fatalf("unmarshal event: %v", err)
	}
	if ev.Settings.EventDate != "2027-06-15" || len(ev.Schedule) != 1 || len(ev.FAQ) != 1 {
		t.Fatalf("unexpected event payload: %+v", ev)
	}

	// lookup
	rec = doReq(http.MethodPost, "/internal/v1/invite/lookup", map[string]any{"code": "ABCD-EFGH"})
	if rec.Code != http.StatusOK {
		t.Fatalf("lookup = %d: %s", rec.Code, rec.Body.String())
	}

	// rsvp submit + household_label field match + conflict mapping
	rec = doReq(http.MethodPost, "/internal/v1/rsvp", map[string]any{
		"open_signup":     true,
		"household_label": "Family Example",
		"email":           "guest@example.test",
		"language":        "nl",
		"song_request":    "Blind Guardian",
		"message":         "See you soon",
		"guests":          []map[string]any{{"name": "Jane", "status": "attending"}},
	})
	if rec.Code != http.StatusOK || fake.lastSubmit.Label != "Family Example" {
		t.Fatalf("rsvp = %d, label=%q", rec.Code, fake.lastSubmit.Label)
	}
	fake.submitErr = store.ErrAlreadyResponded
	if rec := doReq(http.MethodPost, "/internal/v1/rsvp", map[string]any{"email": "a@b.c"}); rec.Code != http.StatusConflict {
		t.Fatalf("already responded = %d, want 409", rec.Code)
	}
	fake.submitErr = nil

	// otp create + rate limit + verify
	rec = doReq(http.MethodPost, "/internal/v1/otp/create", map[string]any{"email": "guest@example.test"})
	if rec.Code != http.StatusOK {
		t.Fatalf("otp create = %d: %s", rec.Code, rec.Body.String())
	}
	fake.otpErr = store.ErrOTPRateLimited
	if rec := doReq(http.MethodPost, "/internal/v1/otp/create", map[string]any{"email": "guest@example.test"}); rec.Code != http.StatusTooManyRequests {
		t.Fatalf("otp rate limit = %d, want 429", rec.Code)
	}
	fake.otpErr = nil

	rec = doReq(http.MethodPost, "/internal/v1/otp/verify", map[string]any{"email": "guest@example.test", "code": "482910"})
	if rec.Code != http.StatusOK {
		t.Fatalf("otp verify = %d: %s", rec.Code, rec.Body.String())
	}

	// session me / update / logout
	rec = doReq(http.MethodPost, "/internal/v1/session/me", map[string]any{"session_token": "sess_abc123"})
	if rec.Code != http.StatusOK {
		t.Fatalf("session me = %d: %s", rec.Code, rec.Body.String())
	}
	rec = doReq(http.MethodPut, "/internal/v1/session/rsvp", map[string]any{
		"session_token": "sess_abc123",
		"language":      "nl",
		"song_request":  "",
		"message":       "",
		"guests":        []map[string]any{{"name": "Jane", "status": "attending"}},
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("session rsvp = %d: %s", rec.Code, rec.Body.String())
	}
	rec = doReq(http.MethodPost, "/internal/v1/session/logout", map[string]any{"session_token": "sess_abc123"})
	if rec.Code != http.StatusNoContent || len(fake.revokedTokens) != 1 || fake.revokedTokens[0] != "sess_abc123" {
		t.Fatalf("logout = %d, revoked = %v", rec.Code, fake.revokedTokens)
	}

	// summary
	rec = doReq(http.MethodGet, "/internal/v1/summary", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("summary = %d: %s", rec.Code, rec.Body.String())
	}
}
