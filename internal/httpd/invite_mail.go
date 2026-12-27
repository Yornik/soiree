package httpd

import (
	"context"
	"fmt"
	"html"
	"net/url"
	"strings"

	"github.com/Yornik/soiree/internal/store"
)

// InviteMailer delivers guest household invitation emails. It is wired from
// cmd/soiree with a dedicated From address (SOIREE_INVITE_SMTP_FROM, falling
// back to SOIREE_SMTP_FROM) so guest invitations can originate from the apex
// public domain instead of the planner subdomain.
type InviteMailer interface {
	SendHTML(ctx context.Context, to, subject, text, htmlBody string) error
}

// buildHouseholdInviteURL constructs the direct personal RSVP link on the
// public invitation site (e.g. https://party.example.test/i/<token>).
func buildHouseholdInviteURL(baseURL, token string) string {
	return strings.TrimRight(baseURL, "/") + "/i/" + url.PathEscape(token)
}

type inviteMailCopy struct {
	subjectPrefix string
	defaultMeta   string
	defaultTitle  string
	greetingFmt   string
	intro         string
	dateLabel     string
	venueLabel    string
	deadlineLabel string
	ctaLabel      string
	codeIntro     string
	codeLabel     string
	otpNote       string
	contactLabel  string
}

func inviteCopyFor(lang string) inviteMailCopy {
	switch strings.ToLower(strings.TrimSpace(lang)) {
	case "nl":
		return inviteMailCopy{
			subjectPrefix: "Je bent uitgenodigd",
			defaultMeta:   "Uitnodiging",
			defaultTitle:  "Je bent uitgenodigd",
			greetingFmt:   "Beste %s,",
			intro:         "Je bent uitgenodigd. Bevestig je aanwezigheid via jouw persoonlijke uitnodigingslink hieronder.",
			dateLabel:     "Datum",
			venueLabel:    "Locatie",
			deadlineLabel: "Reageer voor",
			ctaLabel:      "Open uitnodiging & RSVP",
			codeIntro:     "Of open de uitnodigingspagina en vul jouw uitnodigingscode in:",
			codeLabel:     "Uitnodigingscode",
			otpNote:       "Deze persoonlijke link werkt eenmalig voor je eerste reactie en wordt daarna vergrendeld. Wil je je reactie later bekijken of aanpassen? Vraag dan een 6-cijferige code aan op dit e-mailadres. Geen wachtwoord nodig.",
			contactLabel:  "Vragen? Mail ons op",
		}
	case "id":
		return inviteMailCopy{
			subjectPrefix: "Anda diundang",
			defaultMeta:   "Undangan",
			defaultTitle:  "Anda diundang",
			greetingFmt:   "Kepada %s,",
			intro:         "Anda diundang. Silakan konfirmasi kehadiran Anda melalui tautan undangan pribadi di bawah ini.",
			dateLabel:     "Tanggal",
			venueLabel:    "Lokasi",
			deadlineLabel: "Mohon konfirmasi sebelum",
			ctaLabel:      "Buka undangan & RSVP",
			codeIntro:     "Atau buka halaman undangan dan masukkan kode undangan Anda:",
			codeLabel:     "Kode undangan",
			otpNote:       "Tautan pribadi ini hanya dapat digunakan sekali untuk RSVP pertama dan akan terkunci setelahnya. Untuk melihat atau mengubah RSVP nanti, minta kode 6 digit yang dikirim ke alamat email ini. Tanpa kata sandi.",
			contactLabel:  "Ada pertanyaan? Hubungi",
		}
	default:
		return inviteMailCopy{
			subjectPrefix: "You are invited",
			defaultMeta:   "Invitation",
			defaultTitle:  "You are invited",
			greetingFmt:   "Dear %s,",
			intro:         "You are invited. Please let us know if you can join us using your personal invitation link below.",
			dateLabel:     "Date",
			venueLabel:    "Venue",
			deadlineLabel: "RSVP by",
			ctaLabel:      "Open invitation & RSVP",
			codeIntro:     "Or visit the invitation page and enter your invite code:",
			codeLabel:     "Invite code",
			otpNote:       "This personal link works once for your initial reply and locks afterward. To view or update your reply later, request a 6-digit code sent to this email address. No password needed.",
			contactLabel:  "Questions? Write to",
		}
	}
}

func cleanHeaderText(s string) string {
	s = strings.ReplaceAll(s, "\r", " ")
	s = strings.ReplaceAll(s, "\n", " ")
	return strings.TrimSpace(s)
}

// renderHouseholdInviteMail builds the subject, plain-text, and self-contained
// editorial HTML parts of a guest household invitation email. Nothing in the
// HTML loads remote fonts, images, or stylesheets.
func renderHouseholdInviteMail(
	h store.InviteHousehold,
	settings store.PublicInviteSettings,
	fallbackEventName string,
	inviteBaseURL string,
) (subject, textBody, htmlBody string) {
	lang := strings.TrimSpace(h.Language)
	if lang == "" {
		lang = strings.TrimSpace(settings.DefaultLanguage)
	}
	cp := inviteCopyFor(lang)

	title := cleanHeaderText(settings.Title)
	if title == "" {
		title = cleanHeaderText(fallbackEventName)
	}
	if title == "" {
		title = cp.defaultTitle
	}
	meta := cleanHeaderText(settings.EditionLabel)
	if meta == "" {
		meta = cp.defaultMeta
	}

	subject = cp.subjectPrefix
	if title != "" && title != cp.subjectPrefix {
		subject = title + ": " + cp.subjectPrefix
	}
	subject = cleanHeaderText(subject)

	greeting := strings.TrimSpace(h.Greeting)
	if greeting == "" {
		label := strings.TrimSpace(h.Label)
		if label != "" {
			greeting = fmt.Sprintf(cp.greetingFmt, label)
		}
	}

	dateText := strings.TrimSpace(settings.DateDisplay)
	if dateText == "" {
		dateText = strings.TrimSpace(settings.EventDate)
	}
	venueParts := []string{}
	if v := strings.TrimSpace(settings.VenueName); v != "" {
		venueParts = append(venueParts, v)
	}
	if v := strings.TrimSpace(settings.VenueCity); v != "" {
		venueParts = append(venueParts, v)
	}
	venueText := strings.Join(venueParts, ", ")
	deadlineText := strings.TrimSpace(settings.RSVPDeadline)
	contactEmail := strings.TrimSpace(settings.ContactEmail)

	baseURL := strings.TrimRight(strings.TrimSpace(inviteBaseURL), "/")
	personalURL := buildHouseholdInviteURL(baseURL, h.InviteToken)
	inviteCode := strings.TrimSpace(h.InviteCode)

	type detailRow struct {
		label string
		value string
	}
	details := []detailRow{}
	if dateText != "" {
		details = append(details, detailRow{cp.dateLabel, dateText})
	}
	if venueText != "" {
		details = append(details, detailRow{cp.venueLabel, venueText})
	}
	if deadlineText != "" {
		details = append(details, detailRow{cp.deadlineLabel, deadlineText})
	}

	// Plain text alternative.
	var tb strings.Builder
	tb.WriteString(title)
	tb.WriteString("\n")
	tb.WriteString(strings.Repeat("=", min(len(title), 60)))
	tb.WriteString("\n\n")
	if greeting != "" {
		tb.WriteString(greeting)
		tb.WriteString("\n\n")
	}
	tb.WriteString(cp.intro)
	tb.WriteString("\n\n")
	if len(details) > 0 {
		for _, row := range details {
			fmt.Fprintf(&tb, "%s: %s\n", row.label, row.value)
		}
		tb.WriteString("\n")
	}
	fmt.Fprintf(&tb, "%s:\n%s\n\n", cp.ctaLabel, personalURL)
	if inviteCode != "" {
		fmt.Fprintf(&tb, "%s\n%s\n%s: %s\n\n", cp.codeIntro, baseURL, cp.codeLabel, inviteCode)
	}
	tb.WriteString(cp.otpNote)
	tb.WriteString("\n")
	if contactEmail != "" {
		fmt.Fprintf(&tb, "\n%s %s\n", cp.contactLabel, contactEmail)
	}
	textBody = tb.String()

	// Editorial HTML matching soiree-public-invite's warm paper & ink aesthetic:
	// crisp 1px border, serif typography, monospace invite code, no remote assets.
	var inner strings.Builder
	if greeting != "" {
		fmt.Fprintf(&inner,
			`<p style="margin:0 0 14px;font-size:16px;line-height:1.55;color:#141311;">%s</p>`,
			html.EscapeString(greeting))
	}
	fmt.Fprintf(&inner,
		`<p style="margin:0 0 22px;font-size:15px;line-height:1.65;color:#2e2b26;">%s</p>`,
		html.EscapeString(cp.intro))

	if len(details) > 0 {
		inner.WriteString(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-top:1px solid #d6cfc2;border-bottom:1px solid #d6cfc2;margin:0 0 24px;">`)
		for _, row := range details {
			fmt.Fprintf(&inner,
				`<tr>`+
					`<td style="padding:9px 12px 9px 0;font-family:'Courier New',Courier,monospace;font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#6b655c;white-space:nowrap;vertical-align:top;">%s</td>`+
					`<td style="padding:9px 0;font-size:15px;color:#141311;vertical-align:top;">%s</td>`+
					`</tr>`,
				html.EscapeString(row.label),
				html.EscapeString(row.value))
		}
		inner.WriteString(`</table>`)
	}

	fmt.Fprintf(&inner,
		`<p style="margin:0 0 20px;">`+
			`<a href="%s" style="display:inline-block;padding:13px 22px;background:#141311;color:#faf7f0;text-decoration:none;font-family:'Courier New',Courier,monospace;font-size:12px;letter-spacing:0.12em;text-transform:uppercase;border:1px solid #141311;">%s</a>`+
			`</p>`,
		html.EscapeString(personalURL),
		html.EscapeString(cp.ctaLabel))

	fmt.Fprintf(&inner,
		`<p style="margin:0 0 20px;font-family:'Courier New',Courier,monospace;font-size:12px;line-height:1.5;word-break:break-all;color:#57524a;">%s</p>`,
		html.EscapeString(personalURL))

	if inviteCode != "" {
		fmt.Fprintf(&inner,
			`<div style="margin:0 0 22px;padding:14px 16px;background:#f4efe6;border:1px solid #d6cfc2;">`+
				`<p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:#57524a;">%s <a href="%s" style="color:#141311;text-decoration:underline;">%s</a></p>`+
				`<p style="margin:0;font-family:'Courier New',Courier,monospace;font-size:11px;letter-spacing:0.14em;text-transform:uppercase;color:#6b655c;">%s</p>`+
				`<p style="margin:4px 0 0;font-family:'Courier New',Courier,monospace;font-size:20px;letter-spacing:0.18em;font-weight:700;color:#141311;">%s</p>`+
				`</div>`,
			html.EscapeString(cp.codeIntro),
			html.EscapeString(baseURL),
			html.EscapeString(baseURL),
			html.EscapeString(cp.codeLabel),
			html.EscapeString(inviteCode))
	}

	fmt.Fprintf(&inner,
		`<p style="margin:0;font-size:13px;line-height:1.6;color:#57524a;">%s</p>`,
		html.EscapeString(cp.otpNote))

	if contactEmail != "" {
		fmt.Fprintf(&inner,
			`<p style="margin:14px 0 0;padding-top:14px;border-top:1px solid #e4ddd0;font-size:13px;color:#57524a;">%s <a href="mailto:%s" style="color:#141311;text-decoration:underline;">%s</a></p>`,
			html.EscapeString(cp.contactLabel),
			html.EscapeString(contactEmail),
			html.EscapeString(contactEmail))
	}

	htmlBody = fmt.Sprintf(
		`<!doctype html>`+
			`<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`+
			`<title>%s</title></head>`+
			`<body style="margin:0;padding:24px 16px;background:#f4efe6;color:#141311;font-family:Georgia,'Times New Roman',serif;">`+
			`<table role="presentation" width="100%%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#faf7f0;border:1px solid #141311;">`+
			`<tr><td style="padding:28px 28px 18px;border-bottom:1px solid #141311;">`+
			`<p style="margin:0 0 8px;font-family:'Courier New',Courier,monospace;font-size:11px;letter-spacing:0.16em;text-transform:uppercase;color:#b83a24;">%s</p>`+
			`<h1 style="margin:0;font-size:26px;font-weight:400;line-height:1.15;color:#141311;">%s</h1>`+
			`</td></tr>`+
			`<tr><td style="padding:24px 28px 28px;">%s</td></tr>`+
			`</table></body></html>`,
		html.EscapeString(title),
		html.EscapeString(meta),
		html.EscapeString(title),
		inner.String(),
	)

	return subject, textBody, htmlBody
}
