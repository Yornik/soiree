package httpd

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/mail"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/Yornik/soiree/internal/store"
)

const inviteMailTimeout = 15 * time.Second

// routeInvites mounts the organiser-facing public invitation and guest list
// endpoints inside the RequireWrite-guarded /api/v1 subtree: any signed-in
// planner member may read; only editors and admins may mutate.
func (s *Server) routeInvites(api *http.ServeMux) {
	api.HandleFunc("GET /invite/event", s.serveInviteEvent)
	api.HandleFunc("PATCH /invite/settings", s.patchInviteSettings)
	api.HandleFunc("PUT /invite/schedule", s.putInviteSchedule)
	api.HandleFunc("PUT /invite/faq", s.putInviteFAQ)

	api.HandleFunc("GET /households", s.listHouseholds)
	api.HandleFunc("POST /households", s.createHousehold)
	api.HandleFunc("GET /households/{id}", s.getHousehold)
	api.HandleFunc("PATCH /households/{id}", s.patchHousehold)
	api.HandleFunc("DELETE /households/{id}", s.deleteHousehold)
	api.HandleFunc("POST /households/{id}/invite", s.sendHouseholdInvite)
}

// Wire structs matching soiree's camelCase /api/v1 convention.

type apiInviteSettings struct {
	Title           string `json:"title"`
	EditionLabel    string `json:"editionLabel"`
	Subtitle        string `json:"subtitle"`
	Story           string `json:"story"`
	EventDate       string `json:"eventDate"`
	EventEndDate    string `json:"eventEndDate"`
	DateDisplay     string `json:"dateDisplay"`
	RSVPDeadline    string `json:"rsvpDeadline"`
	VenueName       string `json:"venueName"`
	VenueAddress    string `json:"venueAddress"`
	VenueCity       string `json:"venueCity"`
	VenueNotes      string `json:"venueNotes"`
	DressCode       string `json:"dressCode"`
	GiftNote        string `json:"giftNote"`
	ContactEmail    string `json:"contactEmail"`
	DefaultLanguage string `json:"defaultLanguage"`
	Revision        int64  `json:"revision"`
	UpdatedAt       string `json:"updatedAt"`
}

type apiScheduleItem struct {
	ID          string `json:"id"`
	Position    int32  `json:"position"`
	TimeLabel   string `json:"timeLabel"`
	Title       string `json:"title"`
	Description string `json:"description"`
	Location    string `json:"location"`
}

type apiFAQItem struct {
	ID       string `json:"id"`
	Position int32  `json:"position"`
	Question string `json:"question"`
	Answer   string `json:"answer"`
}

type apiInviteGuest struct {
	ID           string   `json:"id"`
	Position     int32    `json:"position"`
	Name         string   `json:"name"`
	Status       string   `json:"status"`
	DietaryTags  []string `json:"dietaryTags"`
	DietaryNotes string   `json:"dietaryNotes"`
}

type apiInviteHousehold struct {
	ID              string           `json:"id"`
	Label           string           `json:"label"`
	InviteCode      string           `json:"inviteCode"`
	InviteToken     string           `json:"inviteToken"`
	Greeting        string           `json:"greeting"`
	Email           string           `json:"email"`
	Language        string           `json:"language"`
	MaxGuests       int32            `json:"maxGuests"`
	InvitedSegments []string         `json:"invitedSegments"`
	SongRequest     string           `json:"songRequest"`
	Message         string           `json:"message"`
	RespondedAt     *string          `json:"respondedAt"`
	InviteSentAt    *string          `json:"inviteSentAt"`
	InviteMailSent  *bool            `json:"inviteMailSent,omitempty"`
	InviteMailError string           `json:"inviteMailError,omitempty"`
	Revision        int64            `json:"revision"`
	CreatedAt       string           `json:"createdAt"`
	UpdatedAt       string           `json:"updatedAt"`
	Guests          []apiInviteGuest `json:"guests"`
}

type apiInviteSummary struct {
	HouseholdsTotal     int64 `json:"householdsTotal"`
	HouseholdsResponded int64 `json:"householdsResponded"`
	GuestsAttending     int64 `json:"guestsAttending"`
	GuestsDeclined      int64 `json:"guestsDeclined"`
	GuestsPending       int64 `json:"guestsPending"`
}

type apiGuestInput struct {
	Name         string   `json:"name"`
	Status       string   `json:"status"`
	DietaryTags  []string `json:"dietaryTags"`
	DietaryNotes string   `json:"dietaryNotes"`
}

func toAPIInviteSettings(v store.PublicInviteSettings) apiInviteSettings {
	return apiInviteSettings{
		Title:           v.Title,
		EditionLabel:    v.EditionLabel,
		Subtitle:        v.Subtitle,
		Story:           v.Story,
		EventDate:       v.EventDate,
		EventEndDate:    v.EventEndDate,
		DateDisplay:     v.DateDisplay,
		RSVPDeadline:    v.RSVPDeadline,
		VenueName:       v.VenueName,
		VenueAddress:    v.VenueAddress,
		VenueCity:       v.VenueCity,
		VenueNotes:      v.VenueNotes,
		DressCode:       v.DressCode,
		GiftNote:        v.GiftNote,
		ContactEmail:    v.ContactEmail,
		DefaultLanguage: v.DefaultLanguage,
		Revision:        v.Revision,
		UpdatedAt:       v.UpdatedAt.UTC().Format(time.RFC3339),
	}
}

func toAPISchedule(items []store.PublicScheduleItem) []apiScheduleItem {
	out := make([]apiScheduleItem, 0, len(items))
	for _, it := range items {
		out = append(out, apiScheduleItem{
			ID:          it.ID.String(),
			Position:    it.Position,
			TimeLabel:   it.TimeLabel,
			Title:       it.Title,
			Description: it.Description,
			Location:    it.Location,
		})
	}
	return out
}

func toAPIFAQ(items []store.PublicFAQItem) []apiFAQItem {
	out := make([]apiFAQItem, 0, len(items))
	for _, it := range items {
		out = append(out, apiFAQItem{
			ID:       it.ID.String(),
			Position: it.Position,
			Question: it.Question,
			Answer:   it.Answer,
		})
	}
	return out
}

func toAPIHousehold(h store.InviteHousehold) apiInviteHousehold {
	guests := make([]apiInviteGuest, 0, len(h.Guests))
	for _, g := range h.Guests {
		tags := g.DietaryTags
		if tags == nil {
			tags = []string{}
		}
		guests = append(guests, apiInviteGuest{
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
	var inviteSent *string
	if h.InviteSentAt != nil {
		s := h.InviteSentAt.UTC().Format(time.RFC3339)
		inviteSent = &s
	}
	return apiInviteHousehold{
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
		InviteSentAt:    inviteSent,
		Revision:        h.Revision,
		CreatedAt:       h.CreatedAt.UTC().Format(time.RFC3339),
		UpdatedAt:       h.UpdatedAt.UTC().Format(time.RFC3339),
		Guests:          guests,
	}
}

func toAPISummary(v store.InviteSummary) apiInviteSummary {
	return apiInviteSummary{
		HouseholdsTotal:     v.HouseholdsTotal,
		HouseholdsResponded: v.HouseholdsResponded,
		GuestsAttending:     v.GuestsAttending,
		GuestsDeclined:      v.GuestsDeclined,
		GuestsPending:       v.GuestsPending,
	}
}

func toStoreGuestList(in []apiGuestInput) []store.GuestInput {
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

func (s *Server) serveInviteEvent(w http.ResponseWriter, r *http.Request) {
	ev, err := s.store.PublicInviteEvent(r.Context())
	if err != nil {
		writeInternal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, struct {
		Settings apiInviteSettings `json:"settings"`
		Schedule []apiScheduleItem `json:"schedule"`
		FAQ      []apiFAQItem      `json:"faq"`
	}{
		Settings: toAPIInviteSettings(ev.Settings),
		Schedule: toAPISchedule(ev.Schedule),
		FAQ:      toAPIFAQ(ev.FAQ),
	})
}

func (s *Server) patchInviteSettings(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Revision        *int64  `json:"revision"`
		Title           *string `json:"title"`
		EditionLabel    *string `json:"editionLabel"`
		Subtitle        *string `json:"subtitle"`
		Story           *string `json:"story"`
		EventDate       *string `json:"eventDate"`
		EventEndDate    *string `json:"eventEndDate"`
		DateDisplay     *string `json:"dateDisplay"`
		RSVPDeadline    *string `json:"rsvpDeadline"`
		VenueName       *string `json:"venueName"`
		VenueAddress    *string `json:"venueAddress"`
		VenueCity       *string `json:"venueCity"`
		VenueNotes      *string `json:"venueNotes"`
		DressCode       *string `json:"dressCode"`
		GiftNote        *string `json:"giftNote"`
		ContactEmail    *string `json:"contactEmail"`
		DefaultLanguage *string `json:"defaultLanguage"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if body.Revision == nil || *body.Revision < 1 {
		writeError(w, http.StatusBadRequest, errBadRequest, "revision is required")
		return
	}

	cur, err := s.store.PublicInviteEvent(r.Context())
	if err != nil {
		writeInternal(w, r, err)
		return
	}
	next := cur.Settings
	next.Revision = *body.Revision
	if body.Title != nil {
		next.Title = *body.Title
	}
	if body.EditionLabel != nil {
		next.EditionLabel = *body.EditionLabel
	}
	if body.Subtitle != nil {
		next.Subtitle = *body.Subtitle
	}
	if body.Story != nil {
		next.Story = *body.Story
	}
	if body.EventDate != nil {
		next.EventDate = *body.EventDate
	}
	if body.EventEndDate != nil {
		next.EventEndDate = *body.EventEndDate
	}
	if body.DateDisplay != nil {
		next.DateDisplay = *body.DateDisplay
	}
	if body.RSVPDeadline != nil {
		next.RSVPDeadline = *body.RSVPDeadline
	}
	if body.VenueName != nil {
		next.VenueName = *body.VenueName
	}
	if body.VenueAddress != nil {
		next.VenueAddress = *body.VenueAddress
	}
	if body.VenueCity != nil {
		next.VenueCity = *body.VenueCity
	}
	if body.VenueNotes != nil {
		next.VenueNotes = *body.VenueNotes
	}
	if body.DressCode != nil {
		next.DressCode = *body.DressCode
	}
	if body.GiftNote != nil {
		next.GiftNote = *body.GiftNote
	}
	if body.ContactEmail != nil {
		next.ContactEmail = *body.ContactEmail
	}
	if body.DefaultLanguage != nil {
		next.DefaultLanguage = *body.DefaultLanguage
	}

	updated, err := s.store.UpdatePublicInviteSettings(r.Context(), next)
	if err != nil {
		var stale *store.StaleRevisionError
		if errors.As(err, &stale) {
			var curWire any
			if current, ok := stale.Current.(store.PublicInviteSettings); ok {
				curWire = toAPIInviteSettings(current)
			}
			writeJSON(w, http.StatusConflict, apiError{Error: errStaleRevision, Current: curWire})
			return
		}
		if errors.Is(err, store.ErrInvalidInput) {
			writeError(w, http.StatusBadRequest, errBadRequest, strings.TrimPrefix(err.Error(), store.ErrInvalidInput.Error()+": "))
			return
		}
		writeInternal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, toAPIInviteSettings(updated))
}

func (s *Server) putInviteSchedule(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Items []struct {
			ID          string `json:"id"`
			TimeLabel   string `json:"timeLabel"`
			Title       string `json:"title"`
			Description string `json:"description"`
			Location    string `json:"location"`
		} `json:"items"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	items := make([]store.PublicScheduleItem, 0, len(body.Items))
	for _, it := range body.Items {
		var id uuid.UUID
		if strings.TrimSpace(it.ID) != "" {
			parsed, err := uuid.Parse(it.ID)
			if err != nil {
				writeError(w, http.StatusBadRequest, errBadRequest, "invalid schedule item id")
				return
			}
			id = parsed
		}
		items = append(items, store.PublicScheduleItem{
			ID:          id,
			TimeLabel:   it.TimeLabel,
			Title:       it.Title,
			Description: it.Description,
			Location:    it.Location,
		})
	}
	saved, err := s.store.ReplacePublicSchedule(r.Context(), items)
	if err != nil {
		if errors.Is(err, store.ErrInvalidInput) {
			writeError(w, http.StatusBadRequest, errBadRequest, strings.TrimPrefix(err.Error(), store.ErrInvalidInput.Error()+": "))
			return
		}
		writeInternal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, struct {
		Schedule []apiScheduleItem `json:"schedule"`
	}{Schedule: toAPISchedule(saved)})
}

func (s *Server) putInviteFAQ(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Items []struct {
			ID       string `json:"id"`
			Question string `json:"question"`
			Answer   string `json:"answer"`
		} `json:"items"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	items := make([]store.PublicFAQItem, 0, len(body.Items))
	for _, it := range body.Items {
		var id uuid.UUID
		if strings.TrimSpace(it.ID) != "" {
			parsed, err := uuid.Parse(it.ID)
			if err != nil {
				writeError(w, http.StatusBadRequest, errBadRequest, "invalid faq item id")
				return
			}
			id = parsed
		}
		items = append(items, store.PublicFAQItem{
			ID:       id,
			Question: it.Question,
			Answer:   it.Answer,
		})
	}
	saved, err := s.store.ReplacePublicFAQ(r.Context(), items)
	if err != nil {
		if errors.Is(err, store.ErrInvalidInput) {
			writeError(w, http.StatusBadRequest, errBadRequest, strings.TrimPrefix(err.Error(), store.ErrInvalidInput.Error()+": "))
			return
		}
		writeInternal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, struct {
		FAQ []apiFAQItem `json:"faq"`
	}{FAQ: toAPIFAQ(saved)})
}

func (s *Server) listHouseholds(w http.ResponseWriter, r *http.Request) {
	list, err := s.store.ListHouseholds(r.Context())
	if err != nil {
		writeInternal(w, r, err)
		return
	}
	sum, err := s.store.InviteSummaryCounts(r.Context())
	if err != nil {
		writeInternal(w, r, err)
		return
	}
	out := make([]apiInviteHousehold, 0, len(list))
	for _, h := range list {
		out = append(out, toAPIHousehold(h))
	}
	writeJSON(w, http.StatusOK, struct {
		Households        []apiInviteHousehold `json:"households"`
		Summary           apiInviteSummary     `json:"summary"`
		InviteBaseURL     string               `json:"inviteBaseUrl"`
		InviteMailEnabled bool                 `json:"inviteMailEnabled"`
	}{
		Households:        out,
		Summary:           toAPISummary(sum),
		InviteBaseURL:     s.cfg.InviteBaseURL,
		InviteMailEnabled: s.inviteMailer != nil && s.cfg.InviteBaseURL != "",
	})
}

func (s *Server) getHousehold(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, errBadRequest, "invalid household id")
		return
	}
	h, err := s.store.GetHousehold(r.Context(), id)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, errNotFound, "household not found")
			return
		}
		writeInternal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, toAPIHousehold(h))
}

func (s *Server) createHousehold(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Label           string          `json:"label"`
		InviteCode      string          `json:"inviteCode"`
		Greeting        string          `json:"greeting"`
		Email           string          `json:"email"`
		Language        string          `json:"language"`
		MaxGuests       int32           `json:"maxGuests"`
		InvitedSegments []string        `json:"invitedSegments"`
		SongRequest     string          `json:"songRequest"`
		Message         string          `json:"message"`
		Guests          []apiGuestInput `json:"guests"`
		SendInvite      bool            `json:"sendInvite"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	created, err := s.store.CreateHousehold(r.Context(), store.InviteHousehold{
		Label:           body.Label,
		InviteCode:      body.InviteCode,
		Greeting:        body.Greeting,
		Email:           body.Email,
		Language:        body.Language,
		MaxGuests:       body.MaxGuests,
		InvitedSegments: body.InvitedSegments,
		SongRequest:     body.SongRequest,
		Message:         body.Message,
	}, toStoreGuestList(body.Guests))
	if err != nil {
		if errors.Is(err, store.ErrInvalidInput) {
			writeError(w, http.StatusBadRequest, errBadRequest, strings.TrimPrefix(err.Error(), store.ErrInvalidInput.Error()+": "))
			return
		}
		if errors.Is(err, store.ErrDuplicate) {
			writeError(w, http.StatusConflict, errConflict, "invite code or email already exists")
			return
		}
		writeInternal(w, r, err)
		return
	}

	out := toAPIHousehold(created)
	if body.SendInvite && created.Email != "" && s.inviteMailer != nil && s.cfg.InviteBaseURL != "" {
		updated, sendErr := s.deliverHouseholdInvite(r.Context(), created)
		if sendErr != nil {
			slog.Error("failed to send household invitation email on create",
				"household", created.ID, "err", sendErr)
			sent := false
			out.InviteMailSent = &sent
			out.InviteMailError = "could not send invitation email"
		} else {
			out = toAPIHousehold(updated)
			sent := true
			out.InviteMailSent = &sent
		}
	}
	writeJSON(w, http.StatusCreated, out)
}

func (s *Server) patchHousehold(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, errBadRequest, "invalid household id")
		return
	}
	var body struct {
		Revision        *int64           `json:"revision"`
		Label           *string          `json:"label"`
		Greeting        *string          `json:"greeting"`
		Email           *string          `json:"email"`
		Language        *string          `json:"language"`
		MaxGuests       *int32           `json:"maxGuests"`
		InvitedSegments *[]string        `json:"invitedSegments"`
		SongRequest     *string          `json:"songRequest"`
		Message         *string          `json:"message"`
		Guests          *[]apiGuestInput `json:"guests"`
	}
	if !decodeJSON(w, r, &body) {
		return
	}
	if body.Revision == nil || *body.Revision < 1 {
		writeError(w, http.StatusBadRequest, errBadRequest, "revision is required")
		return
	}

	cur, err := s.store.GetHousehold(r.Context(), id)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, errNotFound, "household not found")
			return
		}
		writeInternal(w, r, err)
		return
	}
	next := cur
	next.Revision = *body.Revision
	if body.Label != nil {
		next.Label = *body.Label
	}
	if body.Greeting != nil {
		next.Greeting = *body.Greeting
	}
	if body.Email != nil {
		next.Email = *body.Email
	}
	if body.Language != nil {
		next.Language = *body.Language
	}
	if body.MaxGuests != nil {
		next.MaxGuests = *body.MaxGuests
	}
	if body.InvitedSegments != nil {
		next.InvitedSegments = *body.InvitedSegments
	}
	if body.SongRequest != nil {
		next.SongRequest = *body.SongRequest
	}
	if body.Message != nil {
		next.Message = *body.Message
	}

	replaceGuests := body.Guests != nil
	var guestList []store.GuestInput
	if replaceGuests {
		guestList = toStoreGuestList(*body.Guests)
	}

	updated, err := s.store.UpdateHousehold(r.Context(), next, replaceGuests, guestList)
	if err != nil {
		var stale *store.StaleRevisionError
		if errors.As(err, &stale) {
			var curWire any
			if current, ok := stale.Current.(store.InviteHousehold); ok {
				curWire = toAPIHousehold(current)
			}
			writeJSON(w, http.StatusConflict, apiError{Error: errStaleRevision, Current: curWire})
			return
		}
		if errors.Is(err, store.ErrInvalidInput) {
			writeError(w, http.StatusBadRequest, errBadRequest, strings.TrimPrefix(err.Error(), store.ErrInvalidInput.Error()+": "))
			return
		}
		if errors.Is(err, store.ErrDuplicate) {
			writeError(w, http.StatusConflict, errConflict, "email already exists on another household")
			return
		}
		writeInternal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, toAPIHousehold(updated))
}

func (s *Server) deleteHousehold(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, errBadRequest, "invalid household id")
		return
	}
	revRaw := r.URL.Query().Get("revision")
	rev, err := strconv.ParseInt(revRaw, 10, 64)
	if err != nil || rev < 1 {
		writeError(w, http.StatusBadRequest, errBadRequest, "revision query parameter is required")
		return
	}
	if err := s.store.DeleteHousehold(r.Context(), id, rev); err != nil {
		var stale *store.StaleRevisionError
		if errors.As(err, &stale) {
			var curWire any
			if current, ok := stale.Current.(store.InviteHousehold); ok {
				curWire = toAPIHousehold(current)
			}
			writeJSON(w, http.StatusConflict, apiError{Error: errStaleRevision, Current: curWire})
			return
		}
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, errNotFound, "household not found")
			return
		}
		writeInternal(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) sendHouseholdInvite(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusBadRequest, errBadRequest, "invalid household id")
		return
	}
	h, err := s.store.GetHousehold(r.Context(), id)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, errNotFound, "household not found")
			return
		}
		writeInternal(w, r, err)
		return
	}
	if s.inviteMailer == nil || s.cfg.InviteBaseURL == "" {
		writeError(w, http.StatusServiceUnavailable, "unavailable", "invitation email is not configured")
		return
	}
	if strings.TrimSpace(h.Email) == "" {
		writeError(w, http.StatusBadRequest, errBadRequest, "household has no email address")
		return
	}
	if _, err := parseRecipientEmail(h.Email); err != nil {
		writeError(w, http.StatusBadRequest, errBadRequest, "household email address is invalid")
		return
	}

	updated, err := s.deliverHouseholdInvite(r.Context(), h)
	if err != nil {
		slog.Error("failed to send household invitation email",
			"household", h.ID, "err", err)
		writeError(w, http.StatusBadGateway, "unavailable", "could not send invitation email")
		return
	}
	out := toAPIHousehold(updated)
	sent := true
	out.InviteMailSent = &sent
	writeJSON(w, http.StatusOK, out)
}

func parseRecipientEmail(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || strings.ContainsAny(trimmed, "\r\n") {
		return "", errors.New("empty or invalid recipient address")
	}
	addr, err := mail.ParseAddress(trimmed)
	if err != nil || addr.Address == "" {
		return "", errors.New("invalid recipient address")
	}
	return addr.Address, nil
}

func (s *Server) deliverHouseholdInvite(ctx context.Context, h store.InviteHousehold) (store.InviteHousehold, error) {
	to, err := parseRecipientEmail(h.Email)
	if err != nil {
		return h, err
	}
	ev, err := s.store.PublicInviteEvent(ctx)
	if err != nil {
		return h, err
	}
	subject, textBody, htmlBody := renderHouseholdInviteMail(h, ev.Settings, s.cfg.EventName, s.cfg.InviteBaseURL)

	sendCtx, cancel := context.WithTimeout(ctx, inviteMailTimeout)
	defer cancel()
	if err := s.inviteMailer.SendHTML(sendCtx, to, subject, textBody, htmlBody); err != nil {
		return h, err
	}

	updated, err := s.store.RecordHouseholdInviteSent(ctx, h.ID)
	if err != nil {
		// The relay already accepted the message; do not report a send failure
		// that would make the organiser double-email the guest.
		slog.Error("household invitation email sent, but failed to record invite_sent_at",
			"household", h.ID, "err", err)
		now := time.Now().UTC()
		h.InviteSentAt = &now
		return h, nil
	}
	return updated, nil
}
