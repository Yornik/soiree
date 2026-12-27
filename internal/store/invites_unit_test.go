package store

import (
	"bytes"
	"errors"
	"strings"
	"testing"
)

func TestOTPHashAndVerify(t *testing.T) {
	code, err := GenerateOTPCode()
	if err != nil {
		t.Fatalf("GenerateOTPCode: %v", err)
	}
	if len(code) != 6 {
		t.Fatalf("len(code) = %d, want 6", len(code))
	}
	salt, hash, err := HashOTP(code)
	if err != nil {
		t.Fatalf("HashOTP: %v", err)
	}
	if !VerifyOTPHash(salt, hash, code) {
		t.Fatal("VerifyOTPHash rejected matching code")
	}
	if VerifyOTPHash(salt, hash, "000000") && code != "000000" {
		t.Fatal("VerifyOTPHash accepted wrong code")
	}
	if VerifyOTPHash(nil, hash, code) {
		t.Fatal("VerifyOTPHash accepted empty salt")
	}
	// Salting means two hashes of the same code differ.
	_, hash2, err := HashOTP(code)
	if err != nil {
		t.Fatalf("second HashOTP: %v", err)
	}
	if bytes.Equal(hash, hash2) {
		t.Fatal("two salted hashes of the same OTP collided")
	}
}

func TestInviteCodeAndTokenGeneration(t *testing.T) {
	code, err := GenerateInviteCode()
	if err != nil {
		t.Fatalf("GenerateInviteCode: %v", err)
	}
	if len(code) != 9 || code[4] != '-' {
		t.Fatalf("unexpected code shape %q", code)
	}
	if strings.ContainsAny(code, "01OI") {
		t.Fatalf("invite code %q contains ambiguous character", code)
	}

	tok, err := GenerateOpaqueToken(24)
	if err != nil {
		t.Fatalf("GenerateOpaqueToken: %v", err)
	}
	if len(tok) < 30 {
		t.Fatalf("token too short: %d", len(tok))
	}
}

func TestValidateGuests(t *testing.T) {
	got, err := ValidateGuests([]GuestInput{
		{
			Name:         "  Alice Example  ",
			Status:       "ATTENDING",
			DietaryTags:  []string{"Vegan", "vegan", "halal"},
			DietaryNotes: "  no peanuts ",
		},
	}, 2)
	if err != nil {
		t.Fatalf("ValidateGuests: %v", err)
	}
	if got[0].Name != "Alice Example" || got[0].Status != "attending" || got[0].DietaryNotes != "no peanuts" {
		t.Fatalf("unexpected normalized guest: %+v", got[0])
	}
	if len(got[0].DietaryTags) != 2 || got[0].DietaryTags[0] != "vegan" || got[0].DietaryTags[1] != "halal" {
		t.Fatalf("unexpected dietary tags: %+v", got[0].DietaryTags)
	}

	if _, err := ValidateGuests(nil, 2); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for empty list, got %v", err)
	}
	if _, err := ValidateGuests([]GuestInput{{Name: "A"}, {Name: "B"}}, 1); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for exceeding max_guests, got %v", err)
	}
	if _, err := ValidateGuests([]GuestInput{{Name: "A", DietaryTags: []string{"unicorn"}}}, 2); !errors.Is(err, ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput for invalid tag, got %v", err)
	}
}
