package store_test

import (
	"testing"

	"github.com/Yornik/soiree/internal/store"
)

func TestRecordHouseholdInviteSentRecordsActorID(t *testing.T) {
	s := newStore(t)
	ctx := t.Context()

	ada, err := s.CreateUser(ctx, store.User{
		Email:  "ada@example.test",
		Role:   store.RoleAdmin,
		Status: store.StatusActive,
	})
	if err != nil {
		t.Fatalf("create user: %v", err)
	}
	asAda := store.WithActor(ctx, store.Actor{ID: &ada.ID, Label: "user"})

	h, err := s.CreateHousehold(asAda, store.InviteHousehold{
		Label:    "Ada & Bram",
		Language: "en",
	}, nil)
	if err != nil {
		t.Fatalf("create household: %v", err)
	}

	updated, err := s.RecordHouseholdInviteSent(asAda, h.ID)
	if err != nil {
		t.Fatalf("RecordHouseholdInviteSent: %v", err)
	}
	if updated.InviteSentAt == nil {
		t.Fatal("InviteSentAt is nil, want timestamp")
	}
	if updated.UpdatedBy == nil || *updated.UpdatedBy != ada.ID {
		t.Fatalf("UpdatedBy = %v, want %s", updated.UpdatedBy, ada.ID)
	}

	entries := history(t, s, store.EntityInviteHouseholds, h.ID)
	if len(entries) < 2 {
		t.Fatalf("history has %d entries, want create and update", len(entries))
	}
	if entries[0].Action != store.ChangeUpdate {
		t.Errorf("latest action = %q, want %q", entries[0].Action, store.ChangeUpdate)
	}
}
