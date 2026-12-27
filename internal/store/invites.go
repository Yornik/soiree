package store

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// GuestActor attributes public RSVP changes made by guests through the
// stateless public invitation frontend.
var GuestActor = Actor{Label: "guest"}

// Domain-specific errors returned by the invite/RSVP workflows so the HTTP
// handlers can translate them into exact status codes without parsing strings.
var (
	ErrAlreadyResponded = errors.New("store: household already responded")
	ErrDuplicate        = errors.New("store: duplicate record")
	ErrEmailRegistered  = errors.New("store: email already registered")
	ErrInvalidInput     = errors.New("store: invalid invite input")
	ErrInvalidOTP       = errors.New("store: invalid or expired otp")
	ErrOTPRateLimited   = errors.New("store: otp rate limited")
	ErrInvalidSession   = errors.New("store: invalid or expired guest session")
)

const (
	otpExpiry         = 15 * time.Minute
	otpRateWindow     = 15 * time.Minute
	otpMaxPerWindow   = 5
	otpMaxAttempts    = 5
	guestSessionTTL   = 7 * 24 * time.Hour
	inviteCodeCharset = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // Crockford-like without 0/O/1/I
)

// AllowedInviteLanguages lists the supported guest languages.
var AllowedInviteLanguages = map[string]struct{}{
	"en": {},
	"nl": {},
	"id": {},
}

// AllowedGuestStatuses lists the valid RSVP attendance states.
var AllowedGuestStatuses = map[string]struct{}{
	"pending":   {},
	"attending": {},
	"declined":  {},
}

// AllowedDietaryTags lists the canonical dietary tags shared with the public
// invitation frontend.
var AllowedDietaryTags = map[string]struct{}{
	"vegetarian":   {},
	"vegan":        {},
	"halal":        {},
	"gluten-free":  {},
	"dairy-free":   {},
	"nut-allergy":  {},
	"alcohol-free": {},
}

// PublicInviteSettings holds the singleton editorial copy and event metadata
// for the public invitation site.
type PublicInviteSettings struct {
	Title           string     `db:"title"`
	EditionLabel    string     `db:"edition_label"`
	Subtitle        string     `db:"subtitle"`
	Story           string     `db:"story"`
	EventDate       string     `db:"event_date"`
	EventEndDate    string     `db:"event_end_date"`
	DateDisplay     string     `db:"date_display"`
	RSVPDeadline    string     `db:"rsvp_deadline"`
	VenueName       string     `db:"venue_name"`
	VenueAddress    string     `db:"venue_address"`
	VenueCity       string     `db:"venue_city"`
	VenueNotes      string     `db:"venue_notes"`
	DressCode       string     `db:"dress_code"`
	GiftNote        string     `db:"gift_note"`
	ContactEmail    string     `db:"contact_email"`
	DefaultLanguage string     `db:"default_language"`
	Revision        int64      `db:"revision"`
	UpdatedBy       *uuid.UUID `db:"updated_by"`
	UpdatedAt       time.Time  `db:"updated_at"`
}

// PublicScheduleItem is one entry on the public event schedule.
type PublicScheduleItem struct {
	ID          uuid.UUID  `db:"id"`
	Position    int32      `db:"position"`
	TimeLabel   string     `db:"time_label"`
	Title       string     `db:"title"`
	Description string     `db:"description"`
	Location    string     `db:"location"`
	Revision    int64      `db:"revision"`
	UpdatedBy   *uuid.UUID `db:"updated_by"`
	UpdatedAt   time.Time  `db:"updated_at"`
}

// PublicFAQItem is one question-and-answer block on the public invitation.
type PublicFAQItem struct {
	ID        uuid.UUID  `db:"id"`
	Position  int32      `db:"position"`
	Question  string     `db:"question"`
	Answer    string     `db:"answer"`
	Revision  int64      `db:"revision"`
	UpdatedBy *uuid.UUID `db:"updated_by"`
	UpdatedAt time.Time  `db:"updated_at"`
}

// PublicInviteEvent bundles the settings, schedule, and FAQ read consistently
// in a single transaction.
type PublicInviteEvent struct {
	Settings PublicInviteSettings
	Schedule []PublicScheduleItem
	FAQ      []PublicFAQItem
}

// InviteGuest represents one person inside an invited household.
type InviteGuest struct {
	ID           uuid.UUID `db:"id"`
	HouseholdID  uuid.UUID `db:"household_id"`
	Position     int32     `db:"position"`
	Name         string    `db:"name"`
	Status       string    `db:"status"`
	DietaryTags  []string  `db:"dietary_tags"`
	DietaryNotes string    `db:"dietary_notes"`
	UpdatedAt    time.Time `db:"updated_at"`
}

// InviteHousehold represents an invited party and its combined RSVP state.
type InviteHousehold struct {
	ID              uuid.UUID     `db:"id"`
	Label           string        `db:"label"`
	InviteCode      string        `db:"invite_code"`
	InviteToken     string        `db:"invite_token" audit:"-"`
	Greeting        string        `db:"greeting"`
	Email           string        `db:"email"`
	Language        string        `db:"language"`
	MaxGuests       int32         `db:"max_guests"`
	InvitedSegments []string      `db:"invited_segments"`
	SongRequest     string        `db:"song_request"`
	Message         string        `db:"message"`
	RespondedAt     *time.Time    `db:"responded_at"`
	InviteSentAt    *time.Time    `db:"invite_sent_at"`
	Revision        int64         `db:"revision"`
	UpdatedBy       *uuid.UUID    `db:"updated_by"`
	CreatedAt       time.Time     `db:"created_at"`
	UpdatedAt       time.Time     `db:"updated_at"`
	Guests          []InviteGuest `db:"-"`
}

// InviteSummary holds aggregate guest counts for Prometheus metrics and the
// organizer dashboard.
type InviteSummary struct {
	HouseholdsTotal     int64
	HouseholdsResponded int64
	GuestsAttending     int64
	GuestsDeclined      int64
	GuestsPending       int64
}

// GuestInput carries a guest name, status, and dietary fields from an organizer
// or public RSVP request.
type GuestInput struct {
	Name         string
	Status       string
	DietaryTags  []string
	DietaryNotes string
}

// PublicRSVPInput carries an initial public RSVP submission.
type PublicRSVPInput struct {
	InviteCode  string
	InviteToken string
	OpenSignup  bool
	Label       string
	Email       string
	Language    string
	SongRequest string
	Message     string
	Guests      []GuestInput
}

// SessionRSVPUpdate carries an authenticated guest RSVP update.
type SessionRSVPUpdate struct {
	SessionToken string
	Language     string
	SongRequest  string
	Message      string
	Guests       []GuestInput
}

// OTPIssueResult returns the newly generated 6-digit code over the private
// internal listener so the stateless frontend can deliver it via Resend.
type OTPIssueResult struct {
	Issued   bool
	Email    string
	Code     string
	Language string
}

// OTPVerifyResult returns the new guest session token and current household.
type OTPVerifyResult struct {
	SessionToken string
	TTLSeconds   int64
	Household    InviteHousehold
}

const publicInviteSettingsCols = `title, edition_label, subtitle, story, event_date, event_end_date,
	date_display, rsvp_deadline, venue_name, venue_address, venue_city, venue_notes,
	dress_code, gift_note, contact_email, default_language, revision, updated_by, updated_at`

const inviteHouseholdCols = `id, label, invite_code, invite_token, greeting, email, language,
	max_guests, invited_segments, song_request, message, responded_at, invite_sent_at, revision,
	updated_by, created_at, updated_at`

const inviteGuestCols = `id, household_id, position, name, status, dietary_tags, dietary_notes, updated_at`

// NormalizeEmail trims and lowercases an email address.
func NormalizeEmail(raw string) string {
	return strings.ToLower(strings.TrimSpace(raw))
}

// NormalizeInviteCode trims and uppercases an invite code.
func NormalizeInviteCode(raw string) string {
	return strings.ToUpper(strings.TrimSpace(raw))
}

// ValidateInviteLanguage verifies language is one of en, nl, or id.
func ValidateInviteLanguage(lang string) (string, error) {
	l := strings.ToLower(strings.TrimSpace(lang))
	if l == "" {
		return "en", nil
	}
	if _, ok := AllowedInviteLanguages[l]; !ok {
		return "", fmt.Errorf("%w: unsupported language %q", ErrInvalidInput, lang)
	}
	return l, nil
}

// ValidateGuests validates and normalizes guest rows against maxGuests.
func ValidateGuests(in []GuestInput, maxGuests int32) ([]GuestInput, error) {
	if len(in) == 0 {
		return nil, fmt.Errorf("%w: at least one guest is required", ErrInvalidInput)
	}
	if int32(len(in)) > maxGuests {
		return nil, fmt.Errorf("%w: at most %d guests allowed", ErrInvalidInput, maxGuests)
	}
	out := make([]GuestInput, 0, len(in))
	for i, g := range in {
		name := strings.TrimSpace(g.Name)
		if name == "" || len(name) > 120 {
			return nil, fmt.Errorf("%w: guest %d name must be 1..120 characters", ErrInvalidInput, i+1)
		}
		status := strings.ToLower(strings.TrimSpace(g.Status))
		if status == "" {
			status = "pending"
		}
		if _, ok := AllowedGuestStatuses[status]; !ok {
			return nil, fmt.Errorf("%w: invalid guest status %q", ErrInvalidInput, g.Status)
		}
		seen := make(map[string]struct{}, len(g.DietaryTags))
		tags := make([]string, 0, len(g.DietaryTags))
		for _, rawTag := range g.DietaryTags {
			tag := strings.ToLower(strings.TrimSpace(rawTag))
			if tag == "" {
				continue
			}
			if _, ok := AllowedDietaryTags[tag]; !ok {
				return nil, fmt.Errorf("%w: unsupported dietary tag %q", ErrInvalidInput, rawTag)
			}
			if _, dup := seen[tag]; !dup {
				seen[tag] = struct{}{}
				tags = append(tags, tag)
			}
		}
		notes := strings.TrimSpace(g.DietaryNotes)
		if len(notes) > 400 {
			return nil, fmt.Errorf("%w: dietary notes exceed 400 characters", ErrInvalidInput)
		}
		out = append(out, GuestInput{
			Name:         name,
			Status:       status,
			DietaryTags:  tags,
			DietaryNotes: notes,
		})
	}
	return out, nil
}

// GenerateInviteCode produces an unambiguous human-readable code (XXXX-XXXX).
func GenerateInviteCode() (string, error) {
	buf := make([]byte, 8)
	max := big.NewInt(int64(len(inviteCodeCharset)))
	for i := range buf {
		n, err := rand.Int(rand.Reader, max)
		if err != nil {
			return "", fmt.Errorf("generate invite code: %w", err)
		}
		buf[i] = inviteCodeCharset[n.Int64()]
	}
	return string(buf[:4]) + "-" + string(buf[4:]), nil
}

// GenerateOpaqueToken produces nBytes of cryptographically random base64url
// text without padding.
func GenerateOpaqueToken(nBytes int) (string, error) {
	raw := make([]byte, nBytes)
	if _, err := rand.Read(raw); err != nil {
		return "", fmt.Errorf("generate opaque token: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(raw), nil
}

// GenerateOTPCode returns a cryptographically random 6-digit numeric string.
func GenerateOTPCode() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		return "", fmt.Errorf("generate otp code: %w", err)
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}

// HashOTP computes SHA-256(salt || code) with a fresh 16-byte random salt.
func HashOTP(code string) (salt []byte, hash []byte, err error) {
	salt = make([]byte, 16)
	if _, err = rand.Read(salt); err != nil {
		return nil, nil, fmt.Errorf("generate otp salt: %w", err)
	}
	sum := hashOTPWithSalt(salt, code)
	return salt, sum, nil
}

func hashOTPWithSalt(salt []byte, code string) []byte {
	h := sha256.New()
	_, _ = h.Write(salt)
	_, _ = h.Write([]byte(strings.TrimSpace(code)))
	return h.Sum(nil)
}

// VerifyOTPHash compares a candidate code against the stored salt and digest
// in constant time.
func VerifyOTPHash(salt, expectedHash []byte, candidate string) bool {
	if len(salt) == 0 || len(expectedHash) != sha256.Size {
		return false
	}
	got := hashOTPWithSalt(salt, candidate)
	return subtle.ConstantTimeCompare(got, expectedHash) == 1
}

// HashGuestSessionToken returns the SHA-256 digest of a raw guest session token.
func HashGuestSessionToken(raw string) []byte {
	sum := sha256.Sum256([]byte(strings.TrimSpace(raw)))
	return sum[:]
}

// PublicInviteEvent reads settings, schedule, and FAQ in one consistent
// repeatable-read snapshot.
func (s *Store) PublicInviteEvent(ctx context.Context) (PublicInviteEvent, error) {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return PublicInviteEvent{}, fmt.Errorf("public_invite_event: begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	settings, err := queryOne[PublicInviteSettings](ctx, tx, EntityInviteSettings,
		`SELECT `+publicInviteSettingsCols+` FROM public_invite_settings WHERE id = true`)
	if err != nil {
		return PublicInviteEvent{}, err
	}

	schedule, err := queryAll[PublicScheduleItem](ctx, tx, EntityInviteSchedule,
		`SELECT id, position, time_label, title, description, location, revision, updated_by, updated_at
		   FROM public_schedule_items ORDER BY position, id`)
	if err != nil {
		return PublicInviteEvent{}, err
	}
	if schedule == nil {
		schedule = []PublicScheduleItem{}
	}

	faq, err := queryAll[PublicFAQItem](ctx, tx, EntityInviteFAQ,
		`SELECT id, position, question, answer, revision, updated_by, updated_at
		   FROM public_faq_items ORDER BY position, id`)
	if err != nil {
		return PublicInviteEvent{}, err
	}
	if faq == nil {
		faq = []PublicFAQItem{}
	}

	return PublicInviteEvent{
		Settings: settings,
		Schedule: schedule,
		FAQ:      faq,
	}, nil
}

// UpdatePublicInviteSettings updates the singleton public invitation settings
// with optimistic revision checking and audit logging.
func (s *Store) UpdatePublicInviteSettings(ctx context.Context, in PublicInviteSettings) (PublicInviteSettings, error) {
	lang, err := ValidateInviteLanguage(in.DefaultLanguage)
	if err != nil {
		return PublicInviteSettings{}, err
	}
	in.DefaultLanguage = lang
	in.Title = strings.TrimSpace(in.Title)
	if in.Title == "" {
		return PublicInviteSettings{}, fmt.Errorf("%w: title is required", ErrInvalidInput)
	}

	actor := resolveActor(ctx, in.UpdatedBy)
	out, err := inTx(ctx, s, func(tx pgx.Tx) (PublicInviteSettings, error) {
		var zero PublicInviteSettings
		before, err := queryOne[PublicInviteSettings](ctx, tx, EntityInviteSettings,
			`SELECT `+publicInviteSettingsCols+` FROM public_invite_settings WHERE id = true FOR UPDATE`)
		if err != nil {
			return zero, err
		}
		after, err := queryOne[PublicInviteSettings](ctx, tx, EntityInviteSettings, `
			UPDATE public_invite_settings
			   SET title = $1, edition_label = $2, subtitle = $3, story = $4,
			       event_date = $5, event_end_date = $6, date_display = $7, rsvp_deadline = $8,
			       venue_name = $9, venue_address = $10, venue_city = $11, venue_notes = $12,
			       dress_code = $13, gift_note = $14, contact_email = $15, default_language = $16,
			       revision = revision + 1, updated_by = $17, updated_at = now()
			 WHERE id = true AND revision = $18
			 RETURNING `+publicInviteSettingsCols,
			in.Title, strings.TrimSpace(in.EditionLabel), strings.TrimSpace(in.Subtitle),
			strings.TrimSpace(in.Story), strings.TrimSpace(in.EventDate), strings.TrimSpace(in.EventEndDate),
			strings.TrimSpace(in.DateDisplay), strings.TrimSpace(in.RSVPDeadline),
			strings.TrimSpace(in.VenueName), strings.TrimSpace(in.VenueAddress),
			strings.TrimSpace(in.VenueCity), strings.TrimSpace(in.VenueNotes),
			strings.TrimSpace(in.DressCode), strings.TrimSpace(in.GiftNote),
			NormalizeEmail(in.ContactEmail), in.DefaultLanguage,
			actor.ID, in.Revision)
		if err != nil {
			return zero, err
		}
		if err := recordUpdate(ctx, tx, EntityInviteSettings, uuid.Nil, revisionOf(after), before, after, actor); err != nil {
			return zero, err
		}
		return after, nil
	})
	if isNotFound(err) {
		cur, rerr := queryOne[PublicInviteSettings](ctx, s.pool, EntityInviteSettings,
			`SELECT `+publicInviteSettingsCols+` FROM public_invite_settings WHERE id = true`)
		return PublicInviteSettings{}, conflict(EntityInviteSettings, uuid.Nil, in.Revision, cur, rerr)
	}
	return out, err
}

// ReplacePublicSchedule replaces the full ordered public schedule in one
// transaction.
func (s *Store) ReplacePublicSchedule(ctx context.Context, items []PublicScheduleItem) ([]PublicScheduleItem, error) {
	if len(items) > 100 {
		return nil, fmt.Errorf("%w: at most 100 schedule items allowed", ErrInvalidInput)
	}
	actor := resolveActor(ctx, nil)
	return inTx(ctx, s, func(tx pgx.Tx) ([]PublicScheduleItem, error) {
		if _, err := tx.Exec(ctx, `DELETE FROM public_schedule_items`); err != nil {
			return nil, fmt.Errorf("public_schedule_items: delete: %w", err)
		}
		out := make([]PublicScheduleItem, 0, len(items))
		for i, item := range items {
			title := strings.TrimSpace(item.Title)
			if title == "" {
				return nil, fmt.Errorf("%w: schedule item %d title is required", ErrInvalidInput, i+1)
			}
			row, err := queryOne[PublicScheduleItem](ctx, tx, EntityInviteSchedule, `
				INSERT INTO public_schedule_items (id, position, time_label, title, description, location, updated_by)
				VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, $5, $6, $7)
				RETURNING id, position, time_label, title, description, location, revision, updated_by, updated_at`,
				newID(item.ID), int32(i), strings.TrimSpace(item.TimeLabel), title,
				strings.TrimSpace(item.Description), strings.TrimSpace(item.Location), actor.ID)
			if err != nil {
				return nil, err
			}
			out = append(out, row)
		}
		return out, nil
	})
}

// ReplacePublicFAQ replaces the full ordered public FAQ list in one transaction.
func (s *Store) ReplacePublicFAQ(ctx context.Context, items []PublicFAQItem) ([]PublicFAQItem, error) {
	if len(items) > 100 {
		return nil, fmt.Errorf("%w: at most 100 faq items allowed", ErrInvalidInput)
	}
	actor := resolveActor(ctx, nil)
	return inTx(ctx, s, func(tx pgx.Tx) ([]PublicFAQItem, error) {
		if _, err := tx.Exec(ctx, `DELETE FROM public_faq_items`); err != nil {
			return nil, fmt.Errorf("public_faq_items: delete: %w", err)
		}
		out := make([]PublicFAQItem, 0, len(items))
		for i, item := range items {
			q := strings.TrimSpace(item.Question)
			a := strings.TrimSpace(item.Answer)
			if q == "" || a == "" {
				return nil, fmt.Errorf("%w: faq item %d requires question and answer", ErrInvalidInput, i+1)
			}
			row, err := queryOne[PublicFAQItem](ctx, tx, EntityInviteFAQ, `
				INSERT INTO public_faq_items (id, position, question, answer, updated_by)
				VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, $5)
				RETURNING id, position, question, answer, revision, updated_by, updated_at`,
				newID(item.ID), int32(i), q, a, actor.ID)
			if err != nil {
				return nil, err
			}
			out = append(out, row)
		}
		return out, nil
	})
}

func scanHousehold(row pgx.Row) (InviteHousehold, error) {
	var h InviteHousehold
	var segRaw []byte
	err := row.Scan(
		&h.ID, &h.Label, &h.InviteCode, &h.InviteToken, &h.Greeting, &h.Email,
		&h.Language, &h.MaxGuests, &segRaw, &h.SongRequest, &h.Message,
		&h.RespondedAt, &h.InviteSentAt, &h.Revision, &h.UpdatedBy, &h.CreatedAt, &h.UpdatedAt,
	)
	if err != nil {
		return InviteHousehold{}, notFound(err, EntityInviteHouseholds)
	}
	if len(segRaw) > 0 {
		if err := json.Unmarshal(segRaw, &h.InvitedSegments); err != nil {
			return InviteHousehold{}, fmt.Errorf("invite_households: unmarshal segments: %w", err)
		}
	}
	if h.InvitedSegments == nil {
		h.InvitedSegments = []string{}
	}
	h.Guests = []InviteGuest{}
	return h, nil
}

func loadGuestsByHousehold(ctx context.Context, q querier, householdID uuid.UUID) ([]InviteGuest, error) {
	rows, err := q.Query(ctx,
		`SELECT `+inviteGuestCols+` FROM invite_guests WHERE household_id = $1 ORDER BY position, id`,
		householdID)
	if err != nil {
		return nil, fmt.Errorf("invite_guests: query: %w", err)
	}
	defer rows.Close()

	guests := []InviteGuest{}
	for rows.Next() {
		var g InviteGuest
		var tagsRaw []byte
		if err := rows.Scan(&g.ID, &g.HouseholdID, &g.Position, &g.Name, &g.Status, &tagsRaw, &g.DietaryNotes, &g.UpdatedAt); err != nil {
			return nil, fmt.Errorf("invite_guests: scan: %w", err)
		}
		if len(tagsRaw) > 0 {
			if err := json.Unmarshal(tagsRaw, &g.DietaryTags); err != nil {
				return nil, fmt.Errorf("invite_guests: unmarshal tags: %w", err)
			}
		}
		if g.DietaryTags == nil {
			g.DietaryTags = []string{}
		}
		guests = append(guests, g)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("invite_guests: rows: %w", err)
	}
	return guests, nil
}

func replaceHouseholdGuests(ctx context.Context, tx pgx.Tx, householdID uuid.UUID, guests []GuestInput) ([]InviteGuest, error) {
	if _, err := tx.Exec(ctx, `DELETE FROM invite_guests WHERE household_id = $1`, householdID); err != nil {
		return nil, fmt.Errorf("invite_guests: clear: %w", err)
	}
	out := make([]InviteGuest, 0, len(guests))
	for i, g := range guests {
		tags := g.DietaryTags
		if tags == nil {
			tags = []string{}
		}
		tagsJSON, err := json.Marshal(tags)
		if err != nil {
			return nil, fmt.Errorf("invite_guests: marshal tags: %w", err)
		}
		var saved InviteGuest
		var rawTags []byte
		err = tx.QueryRow(ctx, `
			INSERT INTO invite_guests (household_id, position, name, status, dietary_tags, dietary_notes)
			VALUES ($1, $2, $3, $4, $5::jsonb, $6)
			RETURNING `+inviteGuestCols,
			householdID, int32(i), g.Name, g.Status, string(tagsJSON), g.DietaryNotes,
		).Scan(&saved.ID, &saved.HouseholdID, &saved.Position, &saved.Name, &saved.Status, &rawTags, &saved.DietaryNotes, &saved.UpdatedAt)
		if err != nil {
			return nil, fmt.Errorf("invite_guests: insert: %w", err)
		}
		saved.DietaryTags = tags
		out = append(out, saved)
	}
	return out, nil
}

// ListHouseholds returns every household with its guests attached in a single
// consistent repeatable-read snapshot (2 queries total, no N+1).
func (s *Store) ListHouseholds(ctx context.Context) ([]InviteHousehold, error) {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, fmt.Errorf("invite_households: begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	rows, err := tx.Query(ctx, `SELECT `+inviteHouseholdCols+` FROM invite_households ORDER BY lower(label), created_at, id`)
	if err != nil {
		return nil, fmt.Errorf("invite_households: list: %w", err)
	}
	households := []InviteHousehold{}
	index := make(map[uuid.UUID]int)
	for rows.Next() {
		h, err := scanHousehold(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		index[h.ID] = len(households)
		households = append(households, h)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, fmt.Errorf("invite_households: list rows: %w", err)
	}
	rows.Close()

	gRows, err := tx.Query(ctx, `SELECT `+inviteGuestCols+` FROM invite_guests ORDER BY household_id, position, id`)
	if err != nil {
		return nil, fmt.Errorf("invite_guests: list: %w", err)
	}
	defer gRows.Close()
	for gRows.Next() {
		var g InviteGuest
		var tagsRaw []byte
		if err := gRows.Scan(&g.ID, &g.HouseholdID, &g.Position, &g.Name, &g.Status, &tagsRaw, &g.DietaryNotes, &g.UpdatedAt); err != nil {
			return nil, fmt.Errorf("invite_guests: scan: %w", err)
		}
		if len(tagsRaw) > 0 {
			_ = json.Unmarshal(tagsRaw, &g.DietaryTags)
		}
		if g.DietaryTags == nil {
			g.DietaryTags = []string{}
		}
		if pos, ok := index[g.HouseholdID]; ok {
			households[pos].Guests = append(households[pos].Guests, g)
		}
	}
	if err := gRows.Err(); err != nil {
		return nil, fmt.Errorf("invite_guests: list rows: %w", err)
	}
	return households, nil
}

// GetHousehold fetches one household and its guests by UUID.
func (s *Store) GetHousehold(ctx context.Context, id uuid.UUID) (InviteHousehold, error) {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return InviteHousehold{}, fmt.Errorf("invite_households: begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	h, err := scanHousehold(tx.QueryRow(ctx, `SELECT `+inviteHouseholdCols+` FROM invite_households WHERE id = $1`, id))
	if err != nil {
		return InviteHousehold{}, err
	}
	guests, err := loadGuestsByHousehold(ctx, tx, h.ID)
	if err != nil {
		return InviteHousehold{}, err
	}
	h.Guests = guests
	return h, nil
}

// LookupHousehold resolves an invited household by code or direct token.
func (s *Store) LookupHousehold(ctx context.Context, code, token string) (InviteHousehold, error) {
	c := NormalizeInviteCode(code)
	t := strings.TrimSpace(token)
	if c == "" && t == "" {
		return InviteHousehold{}, fmt.Errorf("%w: invite code or token required", ErrInvalidInput)
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return InviteHousehold{}, fmt.Errorf("invite_households: begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var row pgx.Row
	if t != "" {
		row = tx.QueryRow(ctx, `SELECT `+inviteHouseholdCols+` FROM invite_households WHERE invite_token = $1`, t)
	} else {
		row = tx.QueryRow(ctx, `SELECT `+inviteHouseholdCols+` FROM invite_households WHERE invite_code = $1`, c)
	}
	h, err := scanHousehold(row)
	if err != nil {
		return InviteHousehold{}, err
	}
	guests, err := loadGuestsByHousehold(ctx, tx, h.ID)
	if err != nil {
		return InviteHousehold{}, err
	}
	h.Guests = guests
	return h, nil
}

// CreateHousehold creates a household and optional initial guest list.
func (s *Store) CreateHousehold(ctx context.Context, in InviteHousehold, guests []GuestInput) (InviteHousehold, error) {
	label := strings.TrimSpace(in.Label)
	if label == "" || len(label) > 160 {
		return InviteHousehold{}, fmt.Errorf("%w: household label must be 1..160 characters", ErrInvalidInput)
	}
	lang, err := ValidateInviteLanguage(in.Language)
	if err != nil {
		return InviteHousehold{}, err
	}
	maxGuests := in.MaxGuests
	if maxGuests == 0 {
		maxGuests = 2
	}
	if maxGuests < 1 || maxGuests > 20 {
		return InviteHousehold{}, fmt.Errorf("%w: max_guests must be 1..20", ErrInvalidInput)
	}
	var cleanGuests []GuestInput
	if len(guests) > 0 {
		cleanGuests, err = ValidateGuests(guests, maxGuests)
		if err != nil {
			return InviteHousehold{}, err
		}
	}
	code := NormalizeInviteCode(in.InviteCode)
	if code == "" {
		code, err = GenerateInviteCode()
		if err != nil {
			return InviteHousehold{}, err
		}
	}
	token := strings.TrimSpace(in.InviteToken)
	if token == "" {
		token, err = GenerateOpaqueToken(24)
		if err != nil {
			return InviteHousehold{}, err
		}
	}
	segments := normalizeStringList(in.InvitedSegments)
	segJSON, err := json.Marshal(segments)
	if err != nil {
		return InviteHousehold{}, fmt.Errorf("marshal segments: %w", err)
	}

	actor := resolveActor(ctx, in.UpdatedBy)
	return inTx(ctx, s, func(tx pgx.Tx) (InviteHousehold, error) {
		h, err := scanHousehold(tx.QueryRow(ctx, `
			INSERT INTO invite_households
				(id, label, invite_code, invite_token, greeting, email, language, max_guests,
				 invited_segments, song_request, message, updated_by)
			VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12)
			RETURNING `+inviteHouseholdCols,
			newID(in.ID), label, code, token, strings.TrimSpace(in.Greeting), NormalizeEmail(in.Email),
			lang, maxGuests, string(segJSON), strings.TrimSpace(in.SongRequest), strings.TrimSpace(in.Message),
			actor.ID))
		if err != nil {
			var pgErr *pgconn.PgError
			if errors.As(err, &pgErr) && pgErr.Code == "23505" {
				return InviteHousehold{}, ErrDuplicate
			}
			return InviteHousehold{}, err
		}
		if len(cleanGuests) > 0 {
			savedGuests, err := replaceHouseholdGuests(ctx, tx, h.ID, cleanGuests)
			if err != nil {
				return InviteHousehold{}, err
			}
			h.Guests = savedGuests
		}
		if err := recordCreate(ctx, tx, EntityInviteHouseholds, h.ID, revisionOf(h), h, actor); err != nil {
			return InviteHousehold{}, err
		}
		return h, nil
	})
}

// UpdateHousehold updates an existing household and (when replaceGuests is true)
// its guest list, guarded by optimistic revision checking.
func (s *Store) UpdateHousehold(ctx context.Context, in InviteHousehold, replaceGuests bool, guests []GuestInput) (InviteHousehold, error) {
	label := strings.TrimSpace(in.Label)
	if label == "" || len(label) > 160 {
		return InviteHousehold{}, fmt.Errorf("%w: household label must be 1..160 characters", ErrInvalidInput)
	}
	lang, err := ValidateInviteLanguage(in.Language)
	if err != nil {
		return InviteHousehold{}, err
	}
	if in.MaxGuests < 1 || in.MaxGuests > 20 {
		return InviteHousehold{}, fmt.Errorf("%w: max_guests must be 1..20", ErrInvalidInput)
	}
	var cleanGuests []GuestInput
	if replaceGuests {
		if len(guests) > 0 {
			cleanGuests, err = ValidateGuests(guests, in.MaxGuests)
			if err != nil {
				return InviteHousehold{}, err
			}
		}
	}
	segments := normalizeStringList(in.InvitedSegments)
	segJSON, err := json.Marshal(segments)
	if err != nil {
		return InviteHousehold{}, fmt.Errorf("marshal segments: %w", err)
	}

	actor := resolveActor(ctx, in.UpdatedBy)
	out, err := inTx(ctx, s, func(tx pgx.Tx) (InviteHousehold, error) {
		before, err := scanHousehold(tx.QueryRow(ctx,
			`SELECT `+inviteHouseholdCols+` FROM invite_households WHERE id = $1 FOR UPDATE`, in.ID))
		if err != nil {
			return InviteHousehold{}, err
		}
		after, err := scanHousehold(tx.QueryRow(ctx, `
			UPDATE invite_households
			   SET label = $1, greeting = $2, email = $3, language = $4, max_guests = $5,
			       invited_segments = $6::jsonb, song_request = $7, message = $8,
			       revision = revision + 1, updated_by = $9, updated_at = now()
			 WHERE id = $10 AND revision = $11
			 RETURNING `+inviteHouseholdCols,
			label, strings.TrimSpace(in.Greeting), NormalizeEmail(in.Email), lang, in.MaxGuests,
			string(segJSON), strings.TrimSpace(in.SongRequest), strings.TrimSpace(in.Message),
			actor.ID, in.ID, in.Revision))
		if err != nil {
			var pgErr *pgconn.PgError
			if errors.As(err, &pgErr) && pgErr.Code == "23505" {
				return InviteHousehold{}, ErrDuplicate
			}
			return InviteHousehold{}, err
		}
		if replaceGuests {
			savedGuests, err := replaceHouseholdGuests(ctx, tx, after.ID, cleanGuests)
			if err != nil {
				return InviteHousehold{}, err
			}
			after.Guests = savedGuests
		} else {
			existing, err := loadGuestsByHousehold(ctx, tx, after.ID)
			if err != nil {
				return InviteHousehold{}, err
			}
			after.Guests = existing
		}
		if err := recordUpdate(ctx, tx, EntityInviteHouseholds, after.ID, revisionOf(after), before, after, actor); err != nil {
			return InviteHousehold{}, err
		}
		return after, nil
	})
	if isNotFound(err) {
		cur, rerr := s.GetHousehold(ctx, in.ID)
		return InviteHousehold{}, conflict(EntityInviteHouseholds, in.ID, in.Revision, cur, rerr)
	}
	return out, err
}

// DeleteHousehold deletes a household at the caller's revision and audits it.
func (s *Store) DeleteHousehold(ctx context.Context, id uuid.UUID, revision int64) error {
	actor := resolveActor(ctx, nil)
	_, err := inTx(ctx, s, func(tx pgx.Tx) (struct{}, error) {
		before, err := scanHousehold(tx.QueryRow(ctx,
			`SELECT `+inviteHouseholdCols+` FROM invite_households WHERE id = $1 FOR UPDATE`, id))
		if err != nil {
			return struct{}{}, err
		}
		tag, err := tx.Exec(ctx, `DELETE FROM invite_households WHERE id = $1 AND revision = $2`, id, revision)
		if err != nil {
			return struct{}{}, fmt.Errorf("invite_households: delete: %w", err)
		}
		if tag.RowsAffected() == 0 {
			return struct{}{}, notFoundErr(EntityInviteHouseholds)
		}
		return struct{}{}, recordDelete(ctx, tx, EntityInviteHouseholds, id, revisionOf(before), before, actor)
	})
	if isNotFound(err) {
		cur, rerr := s.GetHousehold(ctx, id)
		return conflict(EntityInviteHouseholds, id, revision, cur, rerr)
	}
	return err
}

// RecordHouseholdInviteSent stamps invite_sent_at on a household after an
// invitation email has been accepted by the SMTP relay and audits the change.
func (s *Store) RecordHouseholdInviteSent(ctx context.Context, id uuid.UUID) (InviteHousehold, error) {
	actor := resolveActor(ctx, nil)
	return inTx(ctx, s, func(tx pgx.Tx) (InviteHousehold, error) {
		before, err := scanHousehold(tx.QueryRow(ctx,
			`SELECT `+inviteHouseholdCols+` FROM invite_households WHERE id = $1 FOR UPDATE`, id))
		if err != nil {
			return InviteHousehold{}, err
		}
		after, err := scanHousehold(tx.QueryRow(ctx, `
			UPDATE invite_households
			   SET invite_sent_at = now(),
			       revision = revision + 1,
			       updated_by = $1,
			       updated_at = now()
			 WHERE id = $2
			 RETURNING `+inviteHouseholdCols,
			actor.ID, id))
		if err != nil {
			return InviteHousehold{}, fmt.Errorf("invite_households: record invite sent: %w", err)
		}
		guests, err := loadGuestsByHousehold(ctx, tx, after.ID)
		if err != nil {
			return InviteHousehold{}, err
		}
		after.Guests = guests
		if err := recordUpdate(ctx, tx, EntityInviteHouseholds, after.ID, revisionOf(after), before, after, actor); err != nil {
			return InviteHousehold{}, err
		}
		return after, nil
	})
}

// SubmitPublicRSVP handles an initial guest RSVP submission from the public
// invitation frontend. Pre-invited households that have already responded must
// authenticate via email OTP rather than overwriting with a bare invite code.
func (s *Store) SubmitPublicRSVP(ctx context.Context, in PublicRSVPInput) (InviteHousehold, error) {
	email := NormalizeEmail(in.Email)
	if email == "" || !strings.Contains(email, "@") || len(email) > 254 {
		return InviteHousehold{}, fmt.Errorf("%w: valid email is required", ErrInvalidInput)
	}
	lang, err := ValidateInviteLanguage(in.Language)
	if err != nil {
		return InviteHousehold{}, err
	}
	song := strings.TrimSpace(in.SongRequest)
	msg := strings.TrimSpace(in.Message)
	if len(song) > 240 || len(msg) > 2000 {
		return InviteHousehold{}, fmt.Errorf("%w: song request or message too long", ErrInvalidInput)
	}

	code := NormalizeInviteCode(in.InviteCode)
	token := strings.TrimSpace(in.InviteToken)

	return inTx(ctx, s, func(tx pgx.Tx) (InviteHousehold, error) {
		if code != "" || token != "" {
			var row pgx.Row
			if token != "" {
				row = tx.QueryRow(ctx, `SELECT `+inviteHouseholdCols+` FROM invite_households WHERE invite_token = $1 FOR UPDATE`, token)
			} else {
				row = tx.QueryRow(ctx, `SELECT `+inviteHouseholdCols+` FROM invite_households WHERE invite_code = $1 FOR UPDATE`, code)
			}
			before, err := scanHousehold(row)
			if err != nil {
				return InviteHousehold{}, err
			}
			if before.RespondedAt != nil {
				return InviteHousehold{}, ErrAlreadyResponded
			}
			cleanGuests, err := ValidateGuests(in.Guests, before.MaxGuests)
			if err != nil {
				return InviteHousehold{}, err
			}
			after, err := scanHousehold(tx.QueryRow(ctx, `
				UPDATE invite_households
				   SET email = $1, language = $2, song_request = $3, message = $4,
				       responded_at = now(), revision = revision + 1, updated_at = now()
				 WHERE id = $5
				 RETURNING `+inviteHouseholdCols,
				email, lang, song, msg, before.ID))
			if err != nil {
				return InviteHousehold{}, err
			}
			savedGuests, err := replaceHouseholdGuests(ctx, tx, after.ID, cleanGuests)
			if err != nil {
				return InviteHousehold{}, err
			}
			after.Guests = savedGuests
			if err := recordUpdate(ctx, tx, EntityInviteHouseholds, after.ID, revisionOf(after), before, after, GuestActor); err != nil {
				return InviteHousehold{}, err
			}
			return after, nil
		}

		if !in.OpenSignup {
			return InviteHousehold{}, fmt.Errorf("%w: invite code or token is required", ErrInvalidInput)
		}

		// Open signup: prevent overwriting an existing email without OTP login.
		var exists bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM invite_households WHERE lower(email) = $1)`, email).Scan(&exists); err != nil {
			return InviteHousehold{}, fmt.Errorf("invite_households: check email: %w", err)
		}
		if exists {
			return InviteHousehold{}, ErrEmailRegistered
		}

		maxGuests := int32(len(in.Guests))
		if maxGuests < 1 {
			maxGuests = 1
		}
		if maxGuests > 10 {
			maxGuests = 10
		}
		cleanGuests, err := ValidateGuests(in.Guests, maxGuests)
		if err != nil {
			return InviteHousehold{}, err
		}
		label := strings.TrimSpace(in.Label)
		if label == "" {
			label = cleanGuests[0].Name
		}
		newCode, err := GenerateInviteCode()
		if err != nil {
			return InviteHousehold{}, err
		}
		newToken, err := GenerateOpaqueToken(24)
		if err != nil {
			return InviteHousehold{}, err
		}
		h, err := scanHousehold(tx.QueryRow(ctx, `
			INSERT INTO invite_households
				(label, invite_code, invite_token, email, language, max_guests,
				 song_request, message, responded_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
			RETURNING `+inviteHouseholdCols,
			label, newCode, newToken, email, lang, maxGuests, song, msg))
		if err != nil {
			return InviteHousehold{}, err
		}
		savedGuests, err := replaceHouseholdGuests(ctx, tx, h.ID, cleanGuests)
		if err != nil {
			return InviteHousehold{}, err
		}
		h.Guests = savedGuests
		if err := recordCreate(ctx, tx, EntityInviteHouseholds, h.ID, revisionOf(h), h, GuestActor); err != nil {
			return InviteHousehold{}, err
		}
		return h, nil
	})
}

// CreateInviteOTP creates a 6-digit email OTP challenge for an existing
// household that has an email address on file. Unknown addresses return
// Issued=false without revealing whether an invite exists.
func (s *Store) CreateInviteOTP(ctx context.Context, emailRaw, inviteToken string) (OTPIssueResult, error) {
	email := NormalizeEmail(emailRaw)
	token := strings.TrimSpace(inviteToken)
	if email == "" && token == "" {
		return OTPIssueResult{}, fmt.Errorf("%w: email or invite_token is required", ErrInvalidInput)
	}

	return inTx(ctx, s, func(tx pgx.Tx) (OTPIssueResult, error) {
		var row pgx.Row
		if email != "" {
			row = tx.QueryRow(ctx, `SELECT `+inviteHouseholdCols+` FROM invite_households WHERE lower(email) = $1 FOR UPDATE`, email)
		} else {
			row = tx.QueryRow(ctx, `SELECT `+inviteHouseholdCols+` FROM invite_households WHERE invite_token = $1 FOR UPDATE`, token)
		}
		h, err := scanHousehold(row)
		if err != nil {
			if isNotFound(err) {
				return OTPIssueResult{Issued: false}, nil
			}
			return OTPIssueResult{}, err
		}
		if h.Email == "" {
			return OTPIssueResult{Issued: false}, nil
		}

		// Per-email rate limit inside Postgres so multiple frontend replicas share one limit.
		var recent int
		err = tx.QueryRow(ctx, `
			SELECT count(*) FROM invite_otp_challenges
			 WHERE email = $1 AND created_at > now() - $2::interval`,
			h.Email, fmt.Sprintf("%d seconds", int(otpRateWindow.Seconds()))).Scan(&recent)
		if err != nil {
			return OTPIssueResult{}, fmt.Errorf("invite_otp_challenges: count: %w", err)
		}
		if recent >= otpMaxPerWindow {
			return OTPIssueResult{}, ErrOTPRateLimited
		}

		// Retire any older unconsumed challenges for this household.
		if _, err := tx.Exec(ctx, `
			UPDATE invite_otp_challenges
			   SET consumed_at = now()
			 WHERE household_id = $1 AND consumed_at IS NULL`, h.ID); err != nil {
			return OTPIssueResult{}, fmt.Errorf("invite_otp_challenges: expire old: %w", err)
		}

		code, err := GenerateOTPCode()
		if err != nil {
			return OTPIssueResult{}, err
		}
		salt, hash, err := HashOTP(code)
		if err != nil {
			return OTPIssueResult{}, err
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO invite_otp_challenges (household_id, email, code_salt, code_hash, expires_at)
			VALUES ($1, $2, $3, $4, now() + $5::interval)`,
			h.ID, h.Email, salt, hash, fmt.Sprintf("%d seconds", int(otpExpiry.Seconds()))); err != nil {
			return OTPIssueResult{}, fmt.Errorf("invite_otp_challenges: insert: %w", err)
		}

		return OTPIssueResult{
			Issued:   true,
			Email:    h.Email,
			Code:     code,
			Language: h.Language,
		}, nil
	})
}

// VerifyInviteOTP validates a 6-digit code in constant time, enforces attempt
// limits, consumes the challenge, and issues a 7-day guest session token.
func (s *Store) VerifyInviteOTP(ctx context.Context, emailRaw, inviteToken, code string) (OTPVerifyResult, error) {
	email := NormalizeEmail(emailRaw)
	token := strings.TrimSpace(inviteToken)
	trimmedCode := strings.TrimSpace(code)
	if (email == "" && token == "") || len(trimmedCode) != 6 {
		return OTPVerifyResult{}, ErrInvalidOTP
	}

	return inTx(ctx, s, func(tx pgx.Tx) (OTPVerifyResult, error) {
		var row pgx.Row
		if email != "" {
			row = tx.QueryRow(ctx, `SELECT `+inviteHouseholdCols+` FROM invite_households WHERE lower(email) = $1 FOR UPDATE`, email)
		} else {
			row = tx.QueryRow(ctx, `SELECT `+inviteHouseholdCols+` FROM invite_households WHERE invite_token = $1 FOR UPDATE`, token)
		}
		h, err := scanHousehold(row)
		if err != nil {
			if isNotFound(err) {
				return OTPVerifyResult{}, ErrInvalidOTP
			}
			return OTPVerifyResult{}, err
		}

		var chalID uuid.UUID
		var salt, hash []byte
		var attempts int32
		err = tx.QueryRow(ctx, `
			SELECT id, code_salt, code_hash, attempts
			  FROM invite_otp_challenges
			 WHERE household_id = $1 AND consumed_at IS NULL AND expires_at > now()
			 ORDER BY created_at DESC
			 LIMIT 1
			 FOR UPDATE`, h.ID).Scan(&chalID, &salt, &hash, &attempts)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return OTPVerifyResult{}, ErrInvalidOTP
			}
			return OTPVerifyResult{}, fmt.Errorf("invite_otp_challenges: lookup: %w", err)
		}

		if attempts >= otpMaxAttempts {
			_, _ = tx.Exec(ctx, `UPDATE invite_otp_challenges SET consumed_at = now() WHERE id = $1`, chalID)
			return OTPVerifyResult{}, ErrInvalidOTP
		}

		if !VerifyOTPHash(salt, hash, trimmedCode) {
			nextAttempts := attempts + 1
			if nextAttempts >= otpMaxAttempts {
				_, _ = tx.Exec(ctx, `UPDATE invite_otp_challenges SET attempts = $1, consumed_at = now() WHERE id = $2`, nextAttempts, chalID)
			} else {
				_, _ = tx.Exec(ctx, `UPDATE invite_otp_challenges SET attempts = $1 WHERE id = $2`, nextAttempts, chalID)
			}
			return OTPVerifyResult{}, ErrInvalidOTP
		}

		if _, err := tx.Exec(ctx, `UPDATE invite_otp_challenges SET consumed_at = now() WHERE id = $1`, chalID); err != nil {
			return OTPVerifyResult{}, fmt.Errorf("invite_otp_challenges: consume: %w", err)
		}

		rawSession, err := GenerateOpaqueToken(32)
		if err != nil {
			return OTPVerifyResult{}, err
		}
		tokenHash := HashGuestSessionToken(rawSession)
		if _, err := tx.Exec(ctx, `
			INSERT INTO invite_guest_sessions (household_id, token_hash, expires_at)
			VALUES ($1, $2, now() + $3::interval)`,
			h.ID, tokenHash, fmt.Sprintf("%d seconds", int(guestSessionTTL.Seconds()))); err != nil {
			return OTPVerifyResult{}, fmt.Errorf("invite_guest_sessions: insert: %w", err)
		}

		guests, err := loadGuestsByHousehold(ctx, tx, h.ID)
		if err != nil {
			return OTPVerifyResult{}, err
		}
		h.Guests = guests

		return OTPVerifyResult{
			SessionToken: rawSession,
			TTLSeconds:   int64(guestSessionTTL.Seconds()),
			Household:    h,
		}, nil
	})
}

// GetGuestSessionHousehold validates a guest session cookie token and returns
// its household and guests.
func (s *Store) GetGuestSessionHousehold(ctx context.Context, sessionToken string) (InviteHousehold, error) {
	raw := strings.TrimSpace(sessionToken)
	if raw == "" {
		return InviteHousehold{}, ErrInvalidSession
	}
	tokenHash := HashGuestSessionToken(raw)

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return InviteHousehold{}, fmt.Errorf("invite_guest_sessions: begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var householdID uuid.UUID
	err = tx.QueryRow(ctx, `
		SELECT household_id
		  FROM invite_guest_sessions
		 WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()`,
		tokenHash).Scan(&householdID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return InviteHousehold{}, ErrInvalidSession
		}
		return InviteHousehold{}, fmt.Errorf("invite_guest_sessions: lookup: %w", err)
	}

	h, err := scanHousehold(tx.QueryRow(ctx, `SELECT `+inviteHouseholdCols+` FROM invite_households WHERE id = $1`, householdID))
	if err != nil {
		return InviteHousehold{}, err
	}
	guests, err := loadGuestsByHousehold(ctx, tx, h.ID)
	if err != nil {
		return InviteHousehold{}, err
	}
	h.Guests = guests
	return h, nil
}

// UpdateGuestSessionRSVP updates a household's RSVP under an authenticated
// guest editing session.
func (s *Store) UpdateGuestSessionRSVP(ctx context.Context, in SessionRSVPUpdate) (InviteHousehold, error) {
	raw := strings.TrimSpace(in.SessionToken)
	if raw == "" {
		return InviteHousehold{}, ErrInvalidSession
	}
	lang, err := ValidateInviteLanguage(in.Language)
	if err != nil {
		return InviteHousehold{}, err
	}
	song := strings.TrimSpace(in.SongRequest)
	msg := strings.TrimSpace(in.Message)
	if len(song) > 240 || len(msg) > 2000 {
		return InviteHousehold{}, fmt.Errorf("%w: song request or message too long", ErrInvalidInput)
	}
	tokenHash := HashGuestSessionToken(raw)

	return inTx(ctx, s, func(tx pgx.Tx) (InviteHousehold, error) {
		var householdID uuid.UUID
		err := tx.QueryRow(ctx, `
			SELECT household_id
			  FROM invite_guest_sessions
			 WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()`,
			tokenHash).Scan(&householdID)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return InviteHousehold{}, ErrInvalidSession
			}
			return InviteHousehold{}, fmt.Errorf("invite_guest_sessions: lookup: %w", err)
		}

		before, err := scanHousehold(tx.QueryRow(ctx,
			`SELECT `+inviteHouseholdCols+` FROM invite_households WHERE id = $1 FOR UPDATE`, householdID))
		if err != nil {
			return InviteHousehold{}, err
		}
		cleanGuests, err := ValidateGuests(in.Guests, before.MaxGuests)
		if err != nil {
			return InviteHousehold{}, err
		}
		after, err := scanHousehold(tx.QueryRow(ctx, `
			UPDATE invite_households
			   SET language = $1, song_request = $2, message = $3,
			       responded_at = COALESCE(responded_at, now()),
			       revision = revision + 1, updated_at = now()
			 WHERE id = $4
			 RETURNING `+inviteHouseholdCols,
			lang, song, msg, before.ID))
		if err != nil {
			return InviteHousehold{}, err
		}
		savedGuests, err := replaceHouseholdGuests(ctx, tx, after.ID, cleanGuests)
		if err != nil {
			return InviteHousehold{}, err
		}
		after.Guests = savedGuests
		if err := recordUpdate(ctx, tx, EntityInviteHouseholds, after.ID, revisionOf(after), before, after, GuestActor); err != nil {
			return InviteHousehold{}, err
		}
		return after, nil
	})
}

// RevokeGuestSession marks a guest editing session as revoked.
func (s *Store) RevokeGuestSession(ctx context.Context, sessionToken string) error {
	raw := strings.TrimSpace(sessionToken)
	if raw == "" {
		return nil
	}
	tokenHash := HashGuestSessionToken(raw)
	if _, err := s.pool.Exec(ctx, `
		UPDATE invite_guest_sessions
		   SET revoked_at = now()
		 WHERE token_hash = $1 AND revoked_at IS NULL`, tokenHash); err != nil {
		return fmt.Errorf("invite_guest_sessions: revoke: %w", err)
	}
	return nil
}

// InviteSummaryCounts computes aggregate RSVP totals in a single read query.
func (s *Store) InviteSummaryCounts(ctx context.Context) (InviteSummary, error) {
	var out InviteSummary
	err := s.pool.QueryRow(ctx, `
		SELECT
			(SELECT count(*) FROM invite_households),
			(SELECT count(*) FROM invite_households WHERE responded_at IS NOT NULL),
			(SELECT count(*) FROM invite_guests WHERE status = 'attending'),
			(SELECT count(*) FROM invite_guests WHERE status = 'declined'),
			(SELECT count(*) FROM invite_guests WHERE status = 'pending')`).
		Scan(&out.HouseholdsTotal, &out.HouseholdsResponded,
			&out.GuestsAttending, &out.GuestsDeclined, &out.GuestsPending)
	if err != nil {
		return InviteSummary{}, fmt.Errorf("invite_summary: %w", err)
	}
	return out, nil
}

func normalizeStringList(in []string) []string {
	out := make([]string, 0, len(in))
	seen := make(map[string]struct{}, len(in))
	for _, raw := range in {
		v := strings.TrimSpace(raw)
		if v == "" {
			continue
		}
		if _, dup := seen[v]; !dup {
			seen[v] = struct{}{}
			out = append(out, v)
		}
	}
	return out
}
