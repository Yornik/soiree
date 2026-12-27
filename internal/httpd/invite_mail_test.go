package httpd

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/Yornik/soiree/internal/config"
	"github.com/Yornik/soiree/internal/migrate"
	"github.com/Yornik/soiree/internal/pgtest"
	"github.com/Yornik/soiree/internal/store"
	"github.com/Yornik/soiree/web"
)

type sentInviteMail struct {
	to      string
	subject string
	text    string
	html    string
}

type fakeInviteMailer struct {
	mu   sync.Mutex
	err  error
	sent []sentInviteMail
}

func (f *fakeInviteMailer) SendHTML(_ context.Context, to, subject, text, htmlBody string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.err != nil {
		return f.err
	}
	f.sent = append(f.sent, sentInviteMail{to: to, subject: subject, text: text, html: htmlBody})
	return nil
}

func (f *fakeInviteMailer) messages() []sentInviteMail {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]sentInviteMail(nil), f.sent...)
}

func TestRenderHouseholdInviteMailLanguagesAndEscaping(t *testing.T) {
	settings := store.PublicInviteSettings{
		Title:           "Alex & Sam <2027>",
		EditionLabel:    "Wedding Edition",
		DateDisplay:     "Autumn 2027",
		VenueName:       "Old Factory",
		VenueCity:       "Example City",
		RSVPDeadline:    "2027-06-01",
		ContactEmail:    "rsvp@example.test",
		DefaultLanguage: "en",
	}

	cases := []struct {
		lang        string
		wantSubject string
		wantCTA     string
		wantGreet   string
		wantNote    string
	}{
		{"en", "Alex & Sam <2027>: You are invited", "Open invitation & RSVP", "Dear Family De Vries,", "works once for your initial reply and locks afterward"},
		{"nl", "Alex & Sam <2027>: Je bent uitgenodigd", "Open uitnodiging & RSVP", "Beste Family De Vries,", "werkt eenmalig voor je eerste reactie en wordt daarna vergrendeld"},
		{"id", "Alex & Sam <2027>: Anda diundang", "Buka undangan & RSVP", "Kepada Family De Vries,", "hanya dapat digunakan sekali untuk RSVP pertama dan akan terkunci setelahnya"},
	}

	for _, tc := range cases {
		t.Run(tc.lang, func(t *testing.T) {
			h := store.InviteHousehold{
				Label:       "Family De Vries",
				InviteCode:  "WOLF-4821",
				InviteToken: "tok-abc123",
				Email:       "guest@example.test",
				Language:    tc.lang,
			}
			subj, txt, htmlBody := renderHouseholdInviteMail(h, settings, "Fallback", "https://example.test/")

			if subj != tc.wantSubject {
				t.Errorf("subject = %q, want %q", subj, tc.wantSubject)
			}
			if strings.ContainsAny(subj, "\r\n") {
				t.Errorf("subject contains CR/LF: %q", subj)
			}
			wantURL := "https://example.test/i/tok-abc123"
			if !strings.Contains(txt, wantURL) {
				t.Errorf("text body missing personal link %q:\n%s", wantURL, txt)
			}
			if !strings.Contains(txt, "WOLF-4821") {
				t.Errorf("text body missing invite code:\n%s", txt)
			}
			if !strings.Contains(txt, tc.wantGreet) {
				t.Errorf("text body missing greeting %q:\n%s", tc.wantGreet, txt)
			}
			if !strings.Contains(txt, tc.wantNote) {
				t.Errorf("text body missing one-time note %q:\n%s", tc.wantNote, txt)
			}
			if !strings.Contains(htmlBody, wantURL) {
				t.Errorf("html body missing personal link %q", wantURL)
			}
			if !strings.Contains(htmlBody, tc.wantNote) {
				t.Errorf("html body missing one-time note %q", tc.wantNote)
			}
			if !strings.Contains(htmlBody, strings.ReplaceAll(tc.wantCTA, "&", "&amp;")) {
				t.Errorf("html body missing CTA %q", tc.wantCTA)
			}
			// Title angle brackets must be HTML-escaped, never raw tags.
			if strings.Contains(htmlBody, "<2027>") {
				t.Errorf("html body failed to escape angle brackets in title")
			}
			if !strings.Contains(htmlBody, "&lt;2027&gt;") {
				t.Errorf("html body missing escaped title")
			}
			// Self-contained: no remote images, stylesheets, or scripts.
			for _, forbidden := range []string{"<img", "<script", "<link"} {
				if strings.Contains(strings.ToLower(htmlBody), forbidden) {
					t.Errorf("html body contains forbidden element %q", forbidden)
				}
			}
		})
	}
}

func TestParseRecipientEmail(t *testing.T) {
	if got, err := parseRecipientEmail("  guest@example.test "); err != nil || got != "guest@example.test" {
		t.Fatalf("parseRecipientEmail valid = (%q, %v), want (guest@example.test, nil)", got, err)
	}
	for _, bad := range []string{"", "   ", "not-an-email", "a@example.test\r\nBcc: evil@example.test"} {
		if _, err := parseRecipientEmail(bad); err == nil {
			t.Errorf("parseRecipientEmail(%q) succeeded, want error", bad)
		}
	}
}

func TestHouseholdInviteEmailEndpoints(t *testing.T) {
	pool := pgtest.Pool(t)
	if _, err := migrate.Run(t.Context(), pool, nil); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	st := store.New(pool)

	cfg := config.Config{
		EventName:     "Celebration",
		Currency:      "EUR",
		Locale:        "nl-NL",
		Language:      "en",
		Languages:     []string{"en", "nl"},
		BaseURL:       "https://plan.example.test",
		InviteBaseURL: "https://example.test",
	}
	authSvc := NewAuth(AuthOptions{
		Store:   st,
		BaseURL: cfg.BaseURL,
	})
	authSvc.params = cheapParams

	invMail := &fakeInviteMailer{}
	srv, err := New(cfg, web.FS(), WithStore(st))
	if err != nil {
		t.Fatalf("httpd.New: %v", err)
	}
	srv.WithAuth(authSvc).WithInviteMailer(invMail)
	handler := srv.Handler()

	hash, err := authSvc.params.Hash(goodPassword)
	if err != nil {
		t.Fatalf("hash: %v", err)
	}
	if _, err := st.CreateUser(t.Context(), store.User{
		Email: "organiser@example.test", Role: store.RoleAdmin, Status: store.StatusActive, PasswordHash: &hash,
	}); err != nil {
		t.Fatalf("create user: %v", err)
	}

	reqJSON := func(method, path string, body any, cookie *http.Cookie) *httptest.ResponseRecorder {
		t.Helper()
		var buf bytes.Buffer
		if body != nil {
			if err := json.NewEncoder(&buf).Encode(body); err != nil {
				t.Fatalf("encode: %v", err)
			}
		}
		req := httptest.NewRequest(method, path, &buf)
		if body != nil {
			req.Header.Set("Content-Type", "application/json")
		}
		if cookie != nil {
			req.AddCookie(cookie)
		}
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		return rec
	}

	loginRec := reqJSON(http.MethodPost, "/api/v1/auth/login", map[string]string{
		"email":    "organiser@example.test",
		"password": goodPassword,
	}, nil)
	if loginRec.Code != http.StatusOK {
		t.Fatalf("login status = %d, body = %s", loginRec.Code, loginRec.Body.String())
	}
	var sessionCookie *http.Cookie
	for _, c := range loginRec.Result().Cookies() {
		if c.Name == sessionCookieName {
			sessionCookie = c
		}
	}
	if sessionCookie == nil {
		t.Fatal("login did not set session cookie")
	}

	// 1. GET /api/v1/households advertises inviteBaseUrl and inviteMailEnabled.
	listRec := reqJSON(http.MethodGet, "/api/v1/households", nil, sessionCookie)
	if listRec.Code != http.StatusOK {
		t.Fatalf("GET /households status = %d", listRec.Code)
	}
	var listBody struct {
		InviteBaseURL     string `json:"inviteBaseUrl"`
		InviteMailEnabled bool   `json:"inviteMailEnabled"`
	}
	if err := json.Unmarshal(listRec.Body.Bytes(), &listBody); err != nil {
		t.Fatalf("decode list: %v", err)
	}
	if listBody.InviteBaseURL != "https://example.test" || !listBody.InviteMailEnabled {
		t.Fatalf("list meta = %+v, want https://example.test + true", listBody)
	}

	// 2. Creating a household with sendInvite=true sends mail linking to apex domain (without plan.).
	createRec := reqJSON(http.MethodPost, "/api/v1/households", map[string]any{
		"label":      "Household One",
		"email":      "guest1@example.test",
		"language":   "nl",
		"maxGuests":  2,
		"sendInvite": true,
		"guests":     []map[string]any{{"name": "Sanne", "status": "pending"}},
	}, sessionCookie)
	if createRec.Code != http.StatusCreated {
		t.Fatalf("POST /households status = %d, body = %s", createRec.Code, createRec.Body.String())
	}
	var created apiInviteHousehold
	if err := json.Unmarshal(createRec.Body.Bytes(), &created); err != nil {
		t.Fatalf("decode create: %v", err)
	}
	if created.InviteSentAt == nil || created.InviteMailSent == nil || !*created.InviteMailSent {
		t.Fatalf("created household missing inviteSentAt/inviteMailSent: %+v", created)
	}
	msgs := invMail.messages()
	if len(msgs) != 1 {
		t.Fatalf("sent mails = %d, want 1", len(msgs))
	}
	if msgs[0].to != "guest1@example.test" {
		t.Errorf("mail.to = %q, want guest1@example.test", msgs[0].to)
	}
	if !strings.Contains(msgs[0].text, "https://example.test/i/"+created.InviteToken) {
		t.Errorf("mail missing apex link; text:\n%s", msgs[0].text)
	}
	if strings.Contains(msgs[0].text, "plan.example.test") || strings.Contains(msgs[0].html, "plan.example.test") {
		t.Errorf("mail must not contain planner subdomain")
	}

	// 3. Explicit POST /api/v1/households/{id}/invite resends cleanly.
	resendRec := reqJSON(http.MethodPost, "/api/v1/households/"+created.ID+"/invite", nil, sessionCookie)
	if resendRec.Code != http.StatusOK {
		t.Fatalf("POST /households/{id}/invite status = %d, body = %s", resendRec.Code, resendRec.Body.String())
	}
	if len(invMail.messages()) != 2 {
		t.Fatalf("sent mails after resend = %d, want 2", len(invMail.messages()))
	}

	// 4. Household without email returns 400 on /invite.
	noMailRec := reqJSON(http.MethodPost, "/api/v1/households", map[string]any{
		"label": "No Email Family",
	}, sessionCookie)
	if noMailRec.Code != http.StatusCreated {
		t.Fatalf("create no-email household status = %d", noMailRec.Code)
	}
	var noMail apiInviteHousehold
	if err := json.Unmarshal(noMailRec.Body.Bytes(), &noMail); err != nil {
		t.Fatalf("decode noMail: %v", err)
	}
	badInvite := reqJSON(http.MethodPost, "/api/v1/households/"+noMail.ID+"/invite", nil, sessionCookie)
	if badInvite.Code != http.StatusBadRequest {
		t.Fatalf("POST /invite without email status = %d, want 400", badInvite.Code)
	}

	// 5. SMTP failure on create still creates household (201) with inviteMailSent=false and inviteMailError;
	// explicit /invite returns 502 without leaking internal SMTP error text.
	invMail.mu.Lock()
	invMail.err = errors.New("smtp 550 internal relay detail")
	invMail.mu.Unlock()

	failCreate := reqJSON(http.MethodPost, "/api/v1/households", map[string]any{
		"label":      "Relay Down Family",
		"email":      "guest2@example.test",
		"sendInvite": true,
	}, sessionCookie)
	if failCreate.Code != http.StatusCreated {
		t.Fatalf("create during SMTP failure status = %d, want 201", failCreate.Code)
	}
	var failed apiInviteHousehold
	if err := json.Unmarshal(failCreate.Body.Bytes(), &failed); err != nil {
		t.Fatalf("decode failed: %v", err)
	}
	if failed.InviteSentAt != nil {
		t.Errorf("InviteSentAt = %v, want nil when SMTP fails", *failed.InviteSentAt)
	}
	if failed.InviteMailSent == nil || *failed.InviteMailSent || failed.InviteMailError == "" {
		t.Errorf("expected inviteMailSent=false and inviteMailError, got %+v", failed)
	}
	if strings.Contains(failCreate.Body.String(), "550 internal") {
		t.Errorf("response leaked internal SMTP error: %s", failCreate.Body.String())
	}

	failResend := reqJSON(http.MethodPost, "/api/v1/households/"+failed.ID+"/invite", nil, sessionCookie)
	if failResend.Code != http.StatusBadGateway {
		t.Fatalf("POST /invite during SMTP failure status = %d, want 502", failResend.Code)
	}
	if strings.Contains(failResend.Body.String(), "550 internal") {
		t.Errorf("502 response leaked internal SMTP error: %s", failResend.Body.String())
	}
}
