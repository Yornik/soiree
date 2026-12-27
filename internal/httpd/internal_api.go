package httpd

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/Yornik/soiree/internal/store"
)

const internalMaxBodyBytes = 64 << 10

// InternalInviteStore is the narrow store surface used by the private `:8081`
// listener so tests can exercise every route without a live Postgres instance.
type InternalInviteStore interface {
	Ping(ctx context.Context) error
	PublicInviteEvent(ctx context.Context) (store.PublicInviteEvent, error)
	LookupHousehold(ctx context.Context, code, token string) (store.InviteHousehold, error)
	SubmitPublicRSVP(ctx context.Context, in store.PublicRSVPInput) (store.InviteHousehold, error)
	CreateInviteOTP(ctx context.Context, email, inviteToken string) (store.OTPIssueResult, error)
	VerifyInviteOTP(ctx context.Context, email, inviteToken, code string) (store.OTPVerifyResult, error)
	GetGuestSessionHousehold(ctx context.Context, sessionToken string) (store.InviteHousehold, error)
	UpdateGuestSessionRSVP(ctx context.Context, in store.SessionRSVPUpdate) (store.InviteHousehold, error)
	RevokeGuestSession(ctx context.Context, sessionToken string) error
	InviteSummaryCounts(ctx context.Context) (store.InviteSummary, error)
}

// InternalHandler returns the HTTP handler for the private `:8081` listener
// consumed by a stateless public invitation frontend.
//
// Every route requires constant-time bearer authentication against
// SOIREE_INTERNAL_TOKEN, sets Cache-Control: no-store, and stays off the main
// organiser listener completely.
func (s *Server) InternalHandler() http.Handler {
	var st InternalInviteStore
	if s.store != nil {
		st = s.store
	}
	return s.newInternalHandler(st)
}

func (s *Server) newInternalHandler(st InternalInviteStore) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /internal/v1/healthz", s.internalHealthz(st))
	mux.HandleFunc("GET /internal/v1/event", s.internalGetEvent(st))
	mux.HandleFunc("POST /internal/v1/invite/lookup", s.internalLookupInvite(st))
	mux.HandleFunc("POST /internal/v1/rsvp", s.internalSubmitRSVP(st))
	mux.HandleFunc("POST /internal/v1/otp/create", s.internalCreateOTP(st))
	mux.HandleFunc("POST /internal/v1/otp/verify", s.internalVerifyOTP(st))
	mux.HandleFunc("POST /internal/v1/session/me", s.internalSessionMe(st))
	mux.HandleFunc("PUT /internal/v1/session/rsvp", s.internalUpdateSessionRSVP(st))
	mux.HandleFunc("POST /internal/v1/session/logout", s.internalSessionLogout(st))
	mux.HandleFunc("GET /internal/v1/summary", s.internalSummary(st))

	protected := s.requireInternalBearer(noStore(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		if st == nil {
			writeInternalErr(w, http.StatusServiceUnavailable, "unavailable", "database is not configured")
			return
		}
		mux.ServeHTTP(w, r)
	})))

	return s.metrics.instrument(protected)
}

func (s *Server) requireInternalBearer(next http.Handler) http.Handler {
	expected := []byte("Bearer " + s.cfg.InternalToken)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.cfg.InternalToken == "" {
			writeInternalErr(w, http.StatusServiceUnavailable, "unavailable", "internal API token is not configured")
			return
		}
		got := []byte(r.Header.Get("Authorization"))
		if subtle.ConstantTimeCompare(got, expected) != 1 {
			writeInternalErr(w, http.StatusUnauthorized, "unauthorized", "invalid internal bearer token")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeInternalErr(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, struct {
		Error   string `json:"error"`
		Message string `json:"message"`
	}{Error: code, Message: message})
}

func decodeInternalJSON(w http.ResponseWriter, r *http.Request, dst any) bool {
	if r.Body == nil {
		writeInternalErr(w, http.StatusBadRequest, "invalid_request", "request body is required")
		return false
	}
	limited := io.LimitReader(r.Body, internalMaxBodyBytes+1)
	raw, err := io.ReadAll(limited)
	if err != nil {
		writeInternalErr(w, http.StatusBadRequest, "invalid_request", "could not read request body")
		return false
	}
	if int64(len(raw)) > internalMaxBodyBytes {
		writeInternalErr(w, http.StatusRequestEntityTooLarge, "body_too_large", "request body exceeds limit")
		return false
	}
	dec := json.NewDecoder(strings.NewReader(string(raw)))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		writeInternalErr(w, http.StatusBadRequest, "invalid_request", "invalid JSON payload")
		return false
	}
	if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		writeInternalErr(w, http.StatusBadRequest, "invalid_request", "unexpected trailing JSON data")
		return false
	}
	return true
}

// Wire structs matching soiree-public-invite/src/{backend,models}.rs 1:1.

type internalEventSettingsWire struct {
	Title           string `json:"title"`
	EditionLabel    string `json:"edition_label"`
	Subtitle        string `json:"subtitle"`
	Story           string `json:"story"`
	EventDate       string `json:"event_date"`
	EventEndDate    string `json:"event_end_date"`
	DateDisplay     string `json:"date_display"`
	RSVPDeadline    string `json:"rsvp_deadline"`
	VenueName       string `json:"venue_name"`
	VenueAddress    string `json:"venue_address"`
	VenueCity       string `json:"venue_city"`
	VenueNotes      string `json:"venue_notes"`
	DressCode       string `json:"dress_code"`
	GiftNote        string `json:"gift_note"`
	ContactEmail    string `json:"contact_email"`
	DefaultLanguage string `json:"default_language"`
	UpdatedAt       string `json:"updated_at"`
}

type internalScheduleItemWire struct {
	ID          string `json:"id"`
	Position    int32  `json:"position"`
	TimeLabel   string `json:"time_label"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Location    string `json:"location"`
}

type internalFAQItemWire struct {
	ID       string `json:"id"`
	Position int32  `json:"position"`
	Question string `json:"question"`
	Answer   string `json:"answer"`
}

type internalEventDocumentWire struct {
	Settings internalEventSettingsWire  `json:"settings"`
	Schedule []internalScheduleItemWire `json:"schedule"`
	FAQ      []internalFAQItemWire      `json:"faq"`
}

type internalGuestWire struct {
	ID           string   `json:"id"`
	Position     int32    `json:"position"`
	Name         string   `json:"name"`
	Status       string   `json:"status"`
	DietaryTags  []string `json:"dietary_tags"`
	DietaryNotes string   `json:"dietary_notes"`
}

type internalHouseholdWire struct {
	ID              string              `json:"id"`
	Label           string              `json:"label"`
	InviteCode      string              `json:"invite_code"`
	InviteToken     string              `json:"invite_token"`
	Greeting        string              `json:"greeting"`
	Email           string              `json:"email"`
	Language        string              `json:"language"`
	MaxGuests       int32               `json:"max_guests"`
	InvitedSegments []string            `json:"invited_segments"`
	SongRequest     string              `json:"song_request"`
	Message         string              `json:"message"`
	RespondedAt     *string             `json:"responded_at"`
	Guests          []internalGuestWire `json:"guests"`
}

type internalGuestInputWire struct {
	ID           *string  `json:"id"`
	Name         string   `json:"name"`
	Status       string   `json:"status"`
	DietaryTags  []string `json:"dietary_tags"`
	DietaryNotes string   `json:"dietary_notes"`
}

func toInternalEventWire(ev store.PublicInviteEvent, fallbackDate string) internalEventDocumentWire {
	eventDate := ev.Settings.EventDate
	if eventDate == "" && fallbackDate != "" {
		eventDate = fallbackDate
	}
	schedule := make([]internalScheduleItemWire, 0, len(ev.Schedule))
	for _, item := range ev.Schedule {
		schedule = append(schedule, internalScheduleItemWire{
			ID:          item.ID.String(),
			Position:    item.Position,
			TimeLabel:   item.TimeLabel,
			Title:       item.Title,
			Description: item.Description,
			Location:    item.Location,
		})
	}
	faq := make([]internalFAQItemWire, 0, len(ev.FAQ))
	for _, item := range ev.FAQ {
		faq = append(faq, internalFAQItemWire{
			ID:       item.ID.String(),
			Position: item.Position,
			Question: item.Question,
			Answer:   item.Answer,
		})
	}
	updatedAt := ev.Settings.UpdatedAt
	if updatedAt.IsZero() {
		updatedAt = time.Now().UTC()
	}
	return internalEventDocumentWire{
		Settings: internalEventSettingsWire{
			Title:           ev.Settings.Title,
			EditionLabel:    ev.Settings.EditionLabel,
			Subtitle:        ev.Settings.Subtitle,
			Story:           ev.Settings.Story,
			EventDate:       eventDate,
			EventEndDate:    ev.Settings.EventEndDate,
			DateDisplay:     ev.Settings.DateDisplay,
			RSVPDeadline:    ev.Settings.RSVPDeadline,
			VenueName:       ev.Settings.VenueName,
			VenueAddress:    ev.Settings.VenueAddress,
			VenueCity:       ev.Settings.VenueCity,
			VenueNotes:      ev.Settings.VenueNotes,
			DressCode:       ev.Settings.DressCode,
			GiftNote:        ev.Settings.GiftNote,
			ContactEmail:    ev.Settings.ContactEmail,
			DefaultLanguage: ev.Settings.DefaultLanguage,
			UpdatedAt:       updatedAt.UTC().Format(time.RFC3339),
		},
		Schedule: schedule,
		FAQ:      faq,
	}
}

func toInternalHouseholdWire(h store.InviteHousehold) internalHouseholdWire {
	guests := make([]internalGuestWire, 0, len(h.Guests))
	for _, g := range h.Guests {
		tags := g.DietaryTags
		if tags == nil {
			tags = []string{}
		}
		guests = append(guests, internalGuestWire{
			ID:           g.ID.String(),
			Position:     g.Position,
			Name:         g.Name,
			Status:       g.Status,
			DietaryTags:  tags,
			DietaryNotes: g.DietaryNotes,
		})
	}
	segs := h.InvitedSegments
	if segs == nil {
		segs = []string{}
	}
	var responded *string
	if h.RespondedAt != nil {
		s := h.RespondedAt.UTC().Format(time.RFC3339)
		responded = &s
	}
	return internalHouseholdWire{
		ID:              h.ID.String(),
		Label:           h.Label,
		InviteCode:      h.InviteCode,
		InviteToken:     h.InviteToken,
		Greeting:        h.Greeting,
		Email:           h.Email,
		Language:        h.Language,
		MaxGuests:       h.MaxGuests,
		InvitedSegments: segs,
		SongRequest:     h.SongRequest,
		Message:         h.Message,
		RespondedAt:     responded,
		Guests:          guests,
	}
}

func toStoreGuestInputs(in []internalGuestInputWire) []store.GuestInput {
	out := make([]store.GuestInput, 0, len(in))
	for _, g := range in {
		out = append(out, store.GuestInput{
			Name:         g.Name,
			Status:       g.Status,
			DietaryTags:  g.DietaryTags,
			DietaryNotes: g.DietaryNotes,
		})
	}
	return out
}

func (s *Server) writeInternalStoreError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeInternalErr(w, http.StatusNotFound, "not_found", "invitation not found")
	case errors.Is(err, store.ErrInvalidInput):
		writeInternalErr(w, http.StatusBadRequest, "invalid_request", strings.TrimPrefix(err.Error(), store.ErrInvalidInput.Error()+": "))
	case errors.Is(err, store.ErrAlreadyResponded):
		writeInternalErr(w, http.StatusConflict, "already_responded", "this invitation has already been submitted; sign in with an email code to edit it")
	case errors.Is(err, store.ErrEmailRegistered):
		writeInternalErr(w, http.StatusConflict, "email_registered", "an RSVP with this email already exists; sign in with an email code to edit it")
	case errors.Is(err, store.ErrOTPRateLimited):
		writeInternalErr(w, http.StatusTooManyRequests, "rate_limited", "too many verification codes requested; wait before trying again")
	case errors.Is(err, store.ErrInvalidOTP):
		writeInternalErr(w, http.StatusUnauthorized, "invalid_otp", "verification code is invalid or expired")
	case errors.Is(err, store.ErrInvalidSession):
		writeInternalErr(w, http.StatusUnauthorized, "unauthorized", "guest session is invalid or expired")
	default:
		slog.Error("internal api error", "path", r.URL.Path, "err", err)
		writeInternalErr(w, http.StatusInternalServerError, "internal_error", "internal server error")
	}
}

func (s *Server) internalHealthz(st InternalInviteStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if err := st.Ping(ctx); err != nil {
			writeInternalErr(w, http.StatusServiceUnavailable, "unavailable", "database unreachable")
			return
		}
		writeJSON(w, http.StatusOK, struct {
			OK bool `json:"ok"`
		}{OK: true})
	}
}

func (s *Server) internalGetEvent(st InternalInviteStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ev, err := st.PublicInviteEvent(r.Context())
		if err != nil {
			s.writeInternalStoreError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, toInternalEventWire(ev, s.cfg.EventDate))
	}
}

func (s *Server) internalLookupInvite(st InternalInviteStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Code  string `json:"code"`
			Token string `json:"token"`
		}
		if !decodeInternalJSON(w, r, &body) {
			return
		}
		h, err := st.LookupHousehold(r.Context(), body.Code, body.Token)
		if err != nil {
			s.writeInternalStoreError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, toInternalHouseholdWire(h))
	}
}

func (s *Server) internalSubmitRSVP(st InternalInviteStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			InviteCode     string                   `json:"invite_code"`
			InviteToken    string                   `json:"invite_token"`
			OpenSignup     bool                     `json:"open_signup"`
			HouseholdLabel string                   `json:"household_label"`
			Email          string                   `json:"email"`
			Language       string                   `json:"language"`
			SongRequest    string                   `json:"song_request"`
			Message        string                   `json:"message"`
			Guests         []internalGuestInputWire `json:"guests"`
		}
		if !decodeInternalJSON(w, r, &body) {
			return
		}
		h, err := st.SubmitPublicRSVP(r.Context(), store.PublicRSVPInput{
			InviteCode:  body.InviteCode,
			InviteToken: body.InviteToken,
			OpenSignup:  body.OpenSignup,
			Label:       body.HouseholdLabel,
			Email:       body.Email,
			Language:    body.Language,
			SongRequest: body.SongRequest,
			Message:     body.Message,
			Guests:      toStoreGuestInputs(body.Guests),
		})
		if err != nil {
			s.writeInternalStoreError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, toInternalHouseholdWire(h))
	}
}

func (s *Server) internalCreateOTP(st InternalInviteStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Email       string `json:"email"`
			InviteToken string `json:"invite_token"`
		}
		if !decodeInternalJSON(w, r, &body) {
			return
		}
		res, err := st.CreateInviteOTP(r.Context(), body.Email, body.InviteToken)
		if err != nil {
			s.writeInternalStoreError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, struct {
			Issued   bool   `json:"issued"`
			Email    string `json:"email"`
			Code     string `json:"code"`
			Language string `json:"language"`
		}{
			Issued:   res.Issued,
			Email:    res.Email,
			Code:     res.Code,
			Language: res.Language,
		})
	}
}

func (s *Server) internalVerifyOTP(st InternalInviteStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Email       string `json:"email"`
			InviteToken string `json:"invite_token"`
			Code        string `json:"code"`
		}
		if !decodeInternalJSON(w, r, &body) {
			return
		}
		res, err := st.VerifyInviteOTP(r.Context(), body.Email, body.InviteToken, body.Code)
		if err != nil {
			s.writeInternalStoreError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, struct {
			SessionToken string                `json:"session_token"`
			TTLSeconds   int64                 `json:"ttl_seconds"`
			Household    internalHouseholdWire `json:"household"`
		}{
			SessionToken: res.SessionToken,
			TTLSeconds:   res.TTLSeconds,
			Household:    toInternalHouseholdWire(res.Household),
		})
	}
}

func (s *Server) internalSessionMe(st InternalInviteStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			SessionToken string `json:"session_token"`
		}
		if !decodeInternalJSON(w, r, &body) {
			return
		}
		h, err := st.GetGuestSessionHousehold(r.Context(), body.SessionToken)
		if err != nil {
			s.writeInternalStoreError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, struct {
			Household internalHouseholdWire `json:"household"`
		}{Household: toInternalHouseholdWire(h)})
	}
}

func (s *Server) internalUpdateSessionRSVP(st InternalInviteStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			SessionToken string                   `json:"session_token"`
			Language     string                   `json:"language"`
			SongRequest  string                   `json:"song_request"`
			Message      string                   `json:"message"`
			Guests       []internalGuestInputWire `json:"guests"`
		}
		if !decodeInternalJSON(w, r, &body) {
			return
		}
		h, err := st.UpdateGuestSessionRSVP(r.Context(), store.SessionRSVPUpdate{
			SessionToken: body.SessionToken,
			Language:     body.Language,
			SongRequest:  body.SongRequest,
			Message:      body.Message,
			Guests:       toStoreGuestInputs(body.Guests),
		})
		if err != nil {
			s.writeInternalStoreError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, toInternalHouseholdWire(h))
	}
}

func (s *Server) internalSessionLogout(st InternalInviteStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			SessionToken string `json:"session_token"`
		}
		if !decodeInternalJSON(w, r, &body) {
			return
		}
		if err := st.RevokeGuestSession(r.Context(), body.SessionToken); err != nil {
			s.writeInternalStoreError(w, r, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func (s *Server) internalSummary(st InternalInviteStore) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sum, err := st.InviteSummaryCounts(r.Context())
		if err != nil {
			s.writeInternalStoreError(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, struct {
			HouseholdsTotal     int64 `json:"households_total"`
			HouseholdsResponded int64 `json:"households_responded"`
			GuestsAttending     int64 `json:"guests_attending"`
			GuestsDeclined      int64 `json:"guests_declined"`
			GuestsPending       int64 `json:"guests_pending"`
		}{
			HouseholdsTotal:     sum.HouseholdsTotal,
			HouseholdsResponded: sum.HouseholdsResponded,
			GuestsAttending:     sum.GuestsAttending,
			GuestsDeclined:      sum.GuestsDeclined,
			GuestsPending:       sum.GuestsPending,
		})
	}
}
