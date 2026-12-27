package httpd

import (
	"net/http"
	"net/url"
	"strings"
	"testing"

	"github.com/Yornik/soiree/internal/store"
)

// A language in the list with no mail behind it would not fail anything: the
// switch in inviteMessage falls through to English, the account would be
// created, and somebody would be written to in the wrong language with no
// error anywhere. So the list and the templates are held together here.
func TestEveryLanguageHasItsOwnMails(t *testing.T) {
	const site = "https://soiree.example.test"
	const link = site + "/#/set-password?token=abc"
	const event = "A Celebration"

	for _, purpose := range []store.TokenPurpose{store.PurposeInvite, store.PurposeReset} {
		enSubject, enBody := inviteMessage(purpose, link, "en", event, site)
		for _, lang := range languages {
			subject, body := inviteMessage(purpose, link, lang, event, site)
			// Naming the event is what tells the reader, and the filter, that
			// this is a mail somebody was expecting. A translation that drops
			// it reads like the phishing it is shaped like.
			if !strings.Contains(subject, event) || !strings.Contains(body, event) {
				t.Errorf("%s/%s does not name the event: %q / %q", lang, purpose, subject, body)
			}
			// The invitation offers somewhere to go when the link has gone
			// stale, and that somewhere cannot be the link itself: it works
			// once and is gone in a day.
			if purpose == store.PurposeInvite {
				if rest := strings.ReplaceAll(body, link, ""); !strings.Contains(rest, site) {
					t.Errorf("%s/%s offers nothing but the link itself: %q", lang, purpose, body)
				}
			}
			if strings.TrimSpace(subject) == "" || strings.TrimSpace(body) == "" {
				t.Errorf("%s/%s: empty subject or body", lang, purpose)
			}
			if strings.Count(body, link) != 1 {
				t.Errorf("%s/%s: the body carries the link %d times, want once", lang, purpose, strings.Count(body, link))
			}
			// The link is the message. A mail client wraps a long line, and a
			// link with prose on the same line is a link somebody copies half of.
			if !strings.Contains(body, "\n\n"+link+"\n\n") {
				t.Errorf("%s/%s: the link is not on a line of its own", lang, purpose)
			}
			if lang != "en" && (subject == enSubject || body == enBody) {
				t.Errorf("%s/%s is in the list of languages and is written in English", lang, purpose)
			}
		}
	}

	// A tag this binary has no template for is answered in English rather than
	// with nothing. languageFor keeps one from getting this far; this is the
	// floor underneath it.
	if subject, _ := inviteMessage(store.PurposeInvite, link, "xx", event, site); subject != event+": choose your password" {
		t.Errorf("an unknown language produced %q", subject)
	}

	// A deployment that has emptied its event name still sends a mail, and it
	// is the wording these mails had before they named anything.
	subject, body := inviteMessage(store.PurposeInvite, link, "en", "", site)
	if subject != "Your account is ready" || !strings.Contains(body, "An account has been created for you") {
		t.Errorf("with no event name the invitation reads %q / %q", subject, body)
	}
}

func TestParseLanguage(t *testing.T) {
	for in, want := range map[string]string{
		"nl": "nl", "NL": "nl", " id ": "id", "nl-NL": "nl", "id_ID": "id", "en-GB": "en",
	} {
		if got, ok := parseLanguage(in); !ok || got != want {
			t.Errorf("parseLanguage(%q) = %q, %v; want %q", in, got, ok, want)
		}
	}
	for _, in := range []string{"", "fr", "dutch", "n", "nl1", "../nl"} {
		if got, ok := parseLanguage(in); ok {
			t.Errorf("parseLanguage(%q) accepted it as %q", in, got)
		}
	}
	if got := languageOfLocale("fr-FR"); got != "en" {
		t.Errorf("a locale with no translation speaks %q, want en", got)
	}
}

// linkIn finds the link in a mail body. It is on a line of its own; see
// TestEveryLanguageHasItsOwnMails.
func linkIn(t *testing.T, body string) *url.URL {
	t.Helper()
	for _, line := range strings.Split(body, "\n") {
		if strings.HasPrefix(line, "https://") {
			u, err := url.Parse(line)
			if err != nil {
				t.Fatalf("the link does not parse: %q: %v", line, err)
			}
			return u
		}
	}
	t.Fatalf("no link in the body: %q", body)
	return nil
}

// The reason a mail has a language at all. The deployment speaks one and the
// person being invited reads another; the admin says so, and the choice is
// stored on the account as well as shaping the invitation mail and its link.
func TestAnInvitationIsWrittenInTheLanguageTheAdminChose(t *testing.T) {
	f := newFixtureIn(t, true, "id-ID")
	f.seed(t, "ada@example.test", store.RoleAdmin, goodPassword)
	admin := f.login(t, "ada@example.test", goodPassword)

	rec := f.do(t, http.MethodPost, "/api/v1/users",
		map[string]string{"email": "linus@example.test", "role": "viewer", "language": "nl-NL"}, admin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, body %s", rec.Code, rec.Body)
	}
	created := decodeTestBody[createUserResponse](t, rec)
	if created.User.Language == nil || *created.User.Language != "nl" {
		t.Errorf("created user language = %v, want \"nl\"", created.User.Language)
	}

	sent := f.mail.messages()
	if len(sent) != 1 {
		t.Fatalf("mails = %d, want 1", len(sent))
	}
	if sent[0].subject != "Je account staat klaar" {
		t.Errorf("subject = %q, want the Dutch one", sent[0].subject)
	}

	// The link opens the page in the same language as the mail around it.
	u := linkIn(t, sent[0].body)
	if got := u.Query().Get("lang"); got != "nl" {
		t.Errorf("the link asks for lang=%q, want nl: %s", got, u)
	}
	// And adding a query string did not move the secret into it. The query is
	// sent to the server and lands in its logs; the fragment never is.
	if strings.Contains(u.RawQuery, "token") {
		t.Errorf("the token is in the query string: %s", u)
	}
	rec = f.do(t, http.MethodPost, "/api/v1/auth/set-password",
		map[string]string{"token": tokenFromLink(t, u.String()), "password": goodPassword}, nil)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("set-password with the token from a ?lang= link: %d %s", rec.Code, rec.Body)
	}
}

// Nobody chose: the deployment's language, and a bare link, so that the page
// it opens decides for itself from the reader's browser.
func TestAMailNobodyChoseALanguageForIsInTheDeployments(t *testing.T) {
	f := newFixtureIn(t, true, "id-ID")
	f.seed(t, "ada@example.test", store.RoleAdmin, goodPassword)
	admin := f.login(t, "ada@example.test", goodPassword)

	rec := f.do(t, http.MethodPost, "/api/v1/users",
		map[string]string{"email": "grace@example.test", "role": "editor"}, admin)
	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, body %s", rec.Code, rec.Body)
	}
	sent := f.mail.messages()
	if len(sent) != 1 || sent[0].subject != "Akunmu sudah siap" {
		t.Fatalf("mail = %+v, want the Indonesian invitation", sent)
	}
	if strings.Contains(sent[0].body, "lang=") {
		t.Errorf("a mail nobody chose a language for carries one in its link: %q", sent[0].body)
	}
}

// A reset has no admin in it. The sign-in screen says which language it is
// being read in, and that is the best evidence there is.
func TestAResetIsWrittenInTheLanguageItWasAskedForIn(t *testing.T) {
	f := newFixtureIn(t, true, "id-ID")
	f.seed(t, "ada@example.test", store.RoleAdmin, goodPassword)

	ask := func(body map[string]string) sentMail {
		t.Helper()
		before := len(f.mail.messages())
		rec := f.do(t, http.MethodPost, "/api/v1/auth/password-reset", body, nil)
		// 202 whatever was sent, the language included: this endpoint does not
		// make exceptions, because every exception is something to probe.
		if rec.Code != http.StatusAccepted {
			t.Fatalf("password-reset %v: %d %s", body, rec.Code, rec.Body)
		}
		sent := f.mail.messages()
		if len(sent) != before+1 {
			t.Fatalf("password-reset %v sent %d mails, want 1", body, len(sent)-before)
		}
		return sent[len(sent)-1]
	}

	if got := ask(map[string]string{"email": "ada@example.test", "language": "nl"}); got.subject != "Stel een nieuw wachtwoord in" {
		t.Errorf("asked for in Dutch, written as %q", got.subject)
	} else if linkIn(t, got.body).Query().Get("lang") != "nl" {
		t.Errorf("the Dutch reset's link does not open in Dutch: %q", got.body)
	}
	if got := ask(map[string]string{"email": "ada@example.test"}); got.subject != "Buat kata sandi baru" {
		t.Errorf("no language sent on an Indonesian deployment, written as %q", got.subject)
	}
	if got := ask(map[string]string{"email": "ada@example.test", "language": "tlh"}); got.subject != "Buat kata sandi baru" {
		t.Errorf("a language with no translation should fall back to the deployment's, got %q", got.subject)
	}
}

// Sending a link again is a new mail, and gets its own choice. It took no body
// at all before a mail had a language, and that has to go on working.
func TestReinvitingTakesALanguageAndStillNeedsNoBody(t *testing.T) {
	f := newFixtureIn(t, true, "en-US")
	f.seed(t, "ada@example.test", store.RoleAdmin, goodPassword)
	admin := f.login(t, "ada@example.test", goodPassword)

	rec := f.do(t, http.MethodPost, "/api/v1/users",
		map[string]string{"email": "linus@example.test", "role": "viewer", "language": "fr"}, admin)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "invalid_language") {
		t.Fatalf("a language with no translation: %d %s, want 400 invalid_language", rec.Code, rec.Body)
	}
	if n := len(f.mail.messages()); n != 0 {
		t.Fatalf("a refused invitation sent %d mails", n)
	}

	rec = f.do(t, http.MethodPost, "/api/v1/users",
		map[string]string{"email": "linus@example.test", "role": "viewer"}, admin)
	id := decodeTestBody[createUserResponse](t, rec).User.ID.String()

	rec = f.do(t, http.MethodPost, "/api/v1/users/"+id+"/invite", nil, admin)
	if rec.Code != http.StatusOK {
		t.Fatalf("invite with no body at all: %d %s", rec.Code, rec.Body)
	}
	rec = f.do(t, http.MethodPost, "/api/v1/users/"+id+"/invite", map[string]string{"language": "id"}, admin)
	if rec.Code != http.StatusOK {
		t.Fatalf("invite in Indonesian: %d %s", rec.Code, rec.Body)
	}
	rec = f.do(t, http.MethodPost, "/api/v1/users/"+id+"/invite", map[string]string{"language": "fr"}, admin)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "invalid_language") {
		t.Fatalf("invite in a language with no translation: %d %s", rec.Code, rec.Body)
	}

	sent := f.mail.messages()
	if len(sent) != 3 {
		t.Fatalf("mails = %d, want 3: the invitation and two re-sends", len(sent))
	}
	if sent[1].subject != "Your account is ready" || sent[2].subject != "Akunmu sudah siap" {
		t.Errorf("re-sends were %q then %q; want English, then Indonesian", sent[1].subject, sent[2].subject)
	}
}

func TestResolveLanguagePrecedence(t *testing.T) {
	str := func(s string) *string { return &s }
	for _, tc := range []struct {
		name    string
		chosen  *string
		account *string
		want    string
	}{
		{"explicit overrides account", str("nl-NL"), str("en"), "nl"},
		{"account used when explicit nil", nil, str("en"), "en"},
		{"account used when explicit invalid", str("tlh"), str("en"), "en"},
		{"nil when both nil", nil, nil, ""},
		{"nil when both invalid", str("fr"), str("de"), ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got := resolveLanguage(tc.chosen, tc.account)
			if tc.want == "" {
				if got != nil {
					t.Errorf("got %q, want nil", *got)
				}
				return
			}
			if got == nil || *got != tc.want {
				t.Errorf("got %v, want %q", got, tc.want)
			}
		})
	}
}

func TestPatchUserUpdatesLanguageIncludingSelf(t *testing.T) {
	f := newFixtureIn(t, false, "id-ID")
	ada := f.seed(t, "ada@example.test", store.RoleAdmin, goodPassword)
	grace := f.seed(t, "grace@example.test", store.RoleEditor, goodPassword)
	admin := f.login(t, "ada@example.test", goodPassword)

	// Admin updates their OWN language via PATCH /api/v1/users/{id}.
	rec := f.do(t, http.MethodPatch, "/api/v1/users/"+ada.ID.String(),
		map[string]any{"revision": ada.Revision, "language": "en-US"}, admin)
	if rec.Code != http.StatusOK {
		t.Fatalf("self language patch: %d %s", rec.Code, rec.Body)
	}
	adaAfter := decodeTestBody[userDTO](t, rec)
	if adaAfter.Language == nil || *adaAfter.Language != "en" {
		t.Fatalf("self language = %v, want en", adaAfter.Language)
	}

	// Session reflects the updated language.
	rec = f.do(t, http.MethodGet, "/api/v1/auth/session", nil, admin)
	if rec.Code != http.StatusOK {
		t.Fatalf("session: %d %s", rec.Code, rec.Body)
	}
	sess := decodeTestBody[sessionJSON](t, rec)
	if sess.Language == nil || *sess.Language != "en" {
		t.Fatalf("session language = %v, want en", sess.Language)
	}

	// Self role/status edits remain refused.
	rec = f.do(t, http.MethodPatch, "/api/v1/users/"+ada.ID.String(),
		map[string]any{"revision": adaAfter.Revision, "role": "viewer", "language": "nl"}, admin)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "self_change") {
		t.Fatalf("self role+language patch: %d %s, want 400 self_change", rec.Code, rec.Body)
	}

	// Clearing with null and with "" both reset to nil (deployment default).
	rec = f.do(t, http.MethodPatch, "/api/v1/users/"+ada.ID.String(),
		map[string]any{"revision": adaAfter.Revision, "language": nil}, admin)
	if rec.Code != http.StatusOK {
		t.Fatalf("clear with null: %d %s", rec.Code, rec.Body)
	}
	adaCleared := decodeTestBody[userDTO](t, rec)
	if adaCleared.Language != nil {
		t.Fatalf("cleared language = %q, want nil", *adaCleared.Language)
	}

	// Set Grace's language, then patch only her role: language must stay intact.
	rec = f.do(t, http.MethodPatch, "/api/v1/users/"+grace.ID.String(),
		map[string]any{"revision": grace.Revision, "language": "nl"}, admin)
	if rec.Code != http.StatusOK {
		t.Fatalf("set grace language: %d %s", rec.Code, rec.Body)
	}
	graceAfter := decodeTestBody[userDTO](t, rec)
	rec = f.do(t, http.MethodPatch, "/api/v1/users/"+grace.ID.String(),
		map[string]any{"revision": graceAfter.Revision, "role": "viewer"}, admin)
	if rec.Code != http.StatusOK {
		t.Fatalf("patch grace role only: %d %s", rec.Code, rec.Body)
	}
	graceRoleOnly := decodeTestBody[userDTO](t, rec)
	if graceRoleOnly.Language == nil || *graceRoleOnly.Language != "nl" {
		t.Fatalf("omitting language overwrote it: %v", graceRoleOnly.Language)
	}

	// Clear Grace's language with empty string.
	rec = f.do(t, http.MethodPatch, "/api/v1/users/"+grace.ID.String(),
		map[string]any{"revision": graceRoleOnly.Revision, "language": ""}, admin)
	if rec.Code != http.StatusOK {
		t.Fatalf("clear with empty string: %d %s", rec.Code, rec.Body)
	}
	graceCleared := decodeTestBody[userDTO](t, rec)
	if graceCleared.Language != nil {
		t.Fatalf("cleared with empty string = %q, want nil", *graceCleared.Language)
	}

	// Unsupported non-empty language is refused.
	rec = f.do(t, http.MethodPatch, "/api/v1/users/"+grace.ID.String(),
		map[string]any{"revision": graceCleared.Revision, "language": "fr"}, admin)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "invalid_language") {
		t.Fatalf("invalid language patch: %d %s, want 400 invalid_language", rec.Code, rec.Body)
	}
}

func TestUpdateMeAllowsAnyRoleToChangeOwnLanguage(t *testing.T) {
	f := newFixtureIn(t, false, "id-ID")
	f.seed(t, "ada@example.test", store.RoleAdmin, goodPassword)
	f.seed(t, "grace@example.test", store.RoleEditor, goodPassword)
	f.seed(t, "linus@example.test", store.RoleViewer, goodPassword)

	// Unauthenticated is refused.
	if rec := f.do(t, http.MethodPatch, "/api/v1/auth/me", map[string]any{"language": "en"}, nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated PATCH /auth/me = %d, want 401", rec.Code)
	}

	for _, tc := range []struct {
		email string
		lang  string
	}{
		{"ada@example.test", "en"},
		{"grace@example.test", "nl"},
		{"linus@example.test", "id"},
	} {
		t.Run(tc.email, func(t *testing.T) {
			cookie := f.login(t, tc.email, goodPassword)

			rec := f.do(t, http.MethodPatch, "/api/v1/auth/me", map[string]any{"language": tc.lang}, cookie)
			if rec.Code != http.StatusOK {
				t.Fatalf("set language: %d %s", rec.Code, rec.Body)
			}
			got := decodeTestBody[userDTO](t, rec)
			if got.Language == nil || *got.Language != tc.lang {
				t.Fatalf("language = %v, want %q", got.Language, tc.lang)
			}

			// Omitting language leaves it untouched.
			rec = f.do(t, http.MethodPatch, "/api/v1/auth/me", map[string]any{}, cookie)
			if rec.Code != http.StatusOK {
				t.Fatalf("no-op patch: %d %s", rec.Code, rec.Body)
			}
			kept := decodeTestBody[userDTO](t, rec)
			if kept.Language == nil || *kept.Language != tc.lang {
				t.Fatalf("no-op changed language to %v", kept.Language)
			}

			// Invalid language is refused.
			rec = f.do(t, http.MethodPatch, "/api/v1/auth/me", map[string]any{"language": "fr"}, cookie)
			if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "invalid_language") {
				t.Fatalf("invalid language: %d %s, want 400 invalid_language", rec.Code, rec.Body)
			}

			// Clearing with null works and reflects in GET /auth/session.
			rec = f.do(t, http.MethodPatch, "/api/v1/auth/me", map[string]any{"language": nil}, cookie)
			if rec.Code != http.StatusOK {
				t.Fatalf("clear language: %d %s", rec.Code, rec.Body)
			}
			if cleared := decodeTestBody[userDTO](t, rec); cleared.Language != nil {
				t.Fatalf("cleared language = %q, want nil", *cleared.Language)
			}
			rec = f.do(t, http.MethodGet, "/api/v1/auth/session", nil, cookie)
			if sess := decodeTestBody[sessionJSON](t, rec); sess.Language != nil {
				t.Fatalf("session language after clear = %q, want nil", *sess.Language)
			}
		})
	}
}

func TestInviteAndResetFallBackToStoredUserLanguage(t *testing.T) {
	f := newFixtureIn(t, true, "id-ID")
	ada := f.seed(t, "ada@example.test", store.RoleAdmin, goodPassword)
	admin := f.login(t, "ada@example.test", goodPassword)

	// Set Ada's stored language to English on an Indonesian deployment.
	rec := f.do(t, http.MethodPatch, "/api/v1/auth/me", map[string]any{"language": "en"}, admin)
	if rec.Code != http.StatusOK {
		t.Fatalf("set ada language: %d %s", rec.Code, rec.Body)
	}

	// Re-invite with no body uses stored English and carries ?lang=en.
	rec = f.do(t, http.MethodPost, "/api/v1/users/"+ada.ID.String()+"/invite", nil, admin)
	if rec.Code != http.StatusOK {
		t.Fatalf("invite with no body: %d %s", rec.Code, rec.Body)
	}
	// Explicit language on invite overrides stored preference.
	rec = f.do(t, http.MethodPost, "/api/v1/users/"+ada.ID.String()+"/invite", map[string]string{"language": "nl"}, admin)
	if rec.Code != http.StatusOK {
		t.Fatalf("invite with explicit nl: %d %s", rec.Code, rec.Body)
	}

	// Password reset with no language uses stored English.
	rec = f.do(t, http.MethodPost, "/api/v1/auth/password-reset", map[string]string{"email": "ada@example.test"}, nil)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("reset with no language: %d %s", rec.Code, rec.Body)
	}
	// Password reset with unknown language falls back to stored English.
	rec = f.do(t, http.MethodPost, "/api/v1/auth/password-reset", map[string]string{"email": "ada@example.test", "language": "tlh"}, nil)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("reset with unknown language: %d %s", rec.Code, rec.Body)
	}
	// Password reset with explicit language overrides stored English.
	rec = f.do(t, http.MethodPost, "/api/v1/auth/password-reset", map[string]string{"email": "ada@example.test", "language": "nl"}, nil)
	if rec.Code != http.StatusAccepted {
		t.Fatalf("reset with explicit nl: %d %s", rec.Code, rec.Body)
	}

	sent := f.mail.messages()
	if len(sent) != 5 {
		t.Fatalf("sent %d mails, want 5", len(sent))
	}
	if sent[0].subject != "Set a new password" || linkIn(t, sent[0].body).Query().Get("lang") != "en" {
		t.Errorf("invite with no body = %q / %q, want English + ?lang=en", sent[0].subject, sent[0].body)
	}
	if sent[1].subject != "Stel een nieuw wachtwoord in" || linkIn(t, sent[1].body).Query().Get("lang") != "nl" {
		t.Errorf("invite with explicit nl = %q / %q, want Dutch + ?lang=nl", sent[1].subject, sent[1].body)
	}
	if sent[2].subject != "Set a new password" || linkIn(t, sent[2].body).Query().Get("lang") != "en" {
		t.Errorf("reset with no language = %q / %q, want English + ?lang=en", sent[2].subject, sent[2].body)
	}
	if sent[3].subject != "Set a new password" || linkIn(t, sent[3].body).Query().Get("lang") != "en" {
		t.Errorf("reset with unknown language = %q / %q, want English + ?lang=en", sent[3].subject, sent[3].body)
	}
	if sent[4].subject != "Stel een nieuw wachtwoord in" || linkIn(t, sent[4].body).Query().Get("lang") != "nl" {
		t.Errorf("reset with explicit nl = %q / %q, want Dutch + ?lang=nl", sent[4].subject, sent[4].body)
	}
}

func TestAuthDefaultLanguageOverridesLocale(t *testing.T) {
	a := NewAuth(AuthOptions{
		Locale:   "nl-NL",
		Language: "en",
	})
	if a.defaultLanguage != "en" {
		t.Fatalf("defaultLanguage = %q, want %q", a.defaultLanguage, "en")
	}

	b := NewAuth(AuthOptions{
		Locale: "nl-NL",
	})
	if b.defaultLanguage != "nl" {
		t.Fatalf("defaultLanguage without explicit Language = %q, want %q", b.defaultLanguage, "nl")
	}
}
