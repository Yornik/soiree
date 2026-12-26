package httpd

import "strings"

// The languages this binary can write to somebody in.
//
// The same three the interface ships, and the list is here rather than in the
// database on purpose: which languages exist is a fact about the templates
// compiled into this package, so this is the one place that can know.
//
// Adding one means adding it here, a case to accountMail, and a column to
// the tables in web/src/app.js and web/src/auth.js. A test holds the first two
// together; the page's own tests hold the rest.
var languages = []string{"en", "nl", "id"}

// fallbackLanguage is what is spoken when nothing says otherwise: an account
// with no language on a deployment whose locale is not one of the above.
const fallbackLanguage = "en"

// parseLanguage reads a language somebody chose. It takes a bare tag or a
// locale — "nl", "NL", "nl-NL", "nl_NL" — because the people filling this in
// are copying whatever their own system calls it, and keeps the primary
// subtag, which is all a translation is keyed on.
func parseLanguage(s string) (string, bool) {
	tag := strings.ToLower(strings.TrimSpace(s))
	tag, _, _ = strings.Cut(strings.ReplaceAll(tag, "_", "-"), "-")
	for _, l := range languages {
		if tag == l {
			return l, true
		}
	}
	return "", false
}

// languageOfLocale is the deployment's own language: the primary subtag of
// SOIREE_LOCALE when there is a translation for it, and English otherwise.
// This is the same rule the page applies to the same value when the reader's
// browser asks for nothing it is written in.
func languageOfLocale(locale string) string {
	if l, ok := parseLanguage(locale); ok {
		return l
	}
	return fallbackLanguage
}

// resolveLanguage picks the language for an account mail: an explicit choice
// made for this request first, then the account's stored preference, or nil
// when neither names a supported language (meaning fall back to the
// deployment's default).
func resolveLanguage(chosen, account *string) *string {
	for _, candidate := range []*string{chosen, account} {
		if candidate != nil {
			if l, ok := parseLanguage(*candidate); ok {
				return &l
			}
		}
	}
	return nil
}

// mailLanguage is the concrete language to write one mail in: the resolved
// preference, or the deployment's default.
func (a *Auth) mailLanguage(chosen *string) string {
	if chosen != nil {
		if l, ok := parseLanguage(*chosen); ok {
			return l
		}
	}
	return a.defaultLanguage
}
