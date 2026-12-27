package httpd

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/Yornik/soiree/internal/store"
)

// TestPeopleDirectoryAndTaskOwnerLink verifies GET /api/v1/people access rules
// (any signed-in role, active+invited accounts only) and task ownerUserId
// linking, email mirroring, validation, unlinking, and ON DELETE SET NULL.
func TestPeopleDirectoryAndTaskOwnerLink(t *testing.T) {
	h, a, st := newFullServer(t)

	const password = "correct horse battery staple"
	hash, err := a.params.Hash(password)
	if err != nil {
		t.Fatalf("hash: %v", err)
	}

	createAccount := func(email string, role store.Role, status store.UserStatus) store.User {
		t.Helper()
		var pw *string
		if status != store.StatusInvited {
			pw = &hash
		}
		u, err := st.CreateUser(t.Context(), store.User{
			Email: email, Role: role, Status: status, PasswordHash: pw,
		})
		if err != nil {
			t.Fatalf("create %s: %v", email, err)
		}
		return u
	}

	admin := createAccount("admin-people@example.test", store.RoleAdmin, store.StatusActive)
	editor := createAccount("editor-people@example.test", store.RoleEditor, store.StatusActive)
	viewer := createAccount("viewer-people@example.test", store.RoleViewer, store.StatusActive)
	invited := createAccount("invited-people@example.test", store.RoleEditor, store.StatusInvited)
	disabled := createAccount("disabled-people@example.test", store.RoleEditor, store.StatusDisabled)

	login := func(email string) *http.Cookie {
		t.Helper()
		body := `{"email":"` + email + `","password":"` + password + `"}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/login", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("login %s -> %d: %s", email, rec.Code, rec.Body)
		}
		for _, c := range rec.Result().Cookies() {
			if c.Name == sessionCookieName {
				return c
			}
		}
		t.Fatalf("no session cookie for %s", email)
		return nil
	}

	do := func(method, path, body string, c *http.Cookie) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		if c != nil {
			req.AddCookie(c)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	// Unauthenticated request is refused.
	if rec := do(http.MethodGet, "/api/v1/people", "", nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("GET /api/v1/people without cookie -> %d, want 401", rec.Code)
	}

	// Editors and viewers (not only admins) can read the planner directory,
	// and disabled accounts are excluded.
	editorCookie := login(editor.Email)
	viewerCookie := login(viewer.Email)
	for _, tc := range []struct {
		name   string
		cookie *http.Cookie
	}{
		{"editor", editorCookie},
		{"viewer", viewerCookie},
	} {
		rec := do(http.MethodGet, "/api/v1/people", "", tc.cookie)
		if rec.Code != http.StatusOK {
			t.Fatalf("GET /api/v1/people as %s -> %d: %s", tc.name, rec.Code, rec.Body)
		}
		var resp struct {
			People []personDTO `json:"people"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatalf("decode people: %v", err)
		}
		seen := map[uuid.UUID]bool{}
		for _, p := range resp.People {
			seen[p.ID] = true
		}
		for _, want := range []store.User{admin, editor, viewer, invited} {
			if !seen[want.ID] {
				t.Errorf("GET /api/v1/people as %s missing %s (%s)", tc.name, want.Email, want.Status)
			}
		}
		if seen[disabled.ID] {
			t.Errorf("GET /api/v1/people as %s leaked disabled account %s", tc.name, disabled.Email)
		}
	}

	// Creating a task with ownerUserId mirrors the linked account's email.
	rec := do(http.MethodPost, "/api/v1/tasks",
		`{"name":"Confirm caterer","ownerUserId":"`+editor.ID.String()+`"}`, editorCookie)
	if rec.Code != http.StatusCreated {
		t.Fatalf("POST /api/v1/tasks with ownerUserId -> %d: %s", rec.Code, rec.Body)
	}
	var created taskJSON
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil {
		t.Fatalf("decode created task: %v", err)
	}
	if created.OwnerUserID == nil || *created.OwnerUserID != editor.ID {
		t.Fatalf("ownerUserId = %v, want %s", created.OwnerUserID, editor.ID)
	}
	if created.Owner != editor.Email {
		t.Errorf("owner = %q, want mirrored email %q", created.Owner, editor.Email)
	}

	// Unknown account UUID is rejected with 400.
	bad := do(http.MethodPost, "/api/v1/tasks",
		`{"name":"Ghost task","ownerUserId":"`+uuid.New().String()+`"}`, editorCookie)
	if bad.Code != http.StatusBadRequest {
		t.Errorf("POST /api/v1/tasks unknown ownerUserId -> %d, want 400", bad.Code)
	}

	// Patching ownerUserId to null clears the link; setting another account re-links.
	rec = do(http.MethodPatch, "/api/v1/tasks/"+created.ID.String(),
		`{"revision":1,"ownerUserId":null,"owner":""}`, editorCookie)
	if rec.Code != http.StatusOK {
		t.Fatalf("PATCH clear ownerUserId -> %d: %s", rec.Code, rec.Body)
	}
	var cleared taskJSON
	if err := json.Unmarshal(rec.Body.Bytes(), &cleared); err != nil {
		t.Fatalf("decode cleared task: %v", err)
	}
	if cleared.OwnerUserID != nil || cleared.Owner != "" {
		t.Errorf("after clearing: ownerUserId=%v owner=%q, want nil/empty", cleared.OwnerUserID, cleared.Owner)
	}

	// Re-link to invited account, then delete invited account -> FK sets owner_user_id NULL.
	rec = do(http.MethodPatch, "/api/v1/tasks/"+created.ID.String(),
		`{"revision":2,"ownerUserId":"`+invited.ID.String()+`"}`, editorCookie)
	if rec.Code != http.StatusOK {
		t.Fatalf("PATCH link invited -> %d: %s", rec.Code, rec.Body)
	}
	if err := st.DeleteUser(t.Context(), invited.ID, invited.Revision); err != nil {
		t.Fatalf("delete invited user: %v", err)
	}
	afterDelete, err := st.Task(t.Context(), created.ID)
	if err != nil {
		t.Fatalf("read task after user delete: %v", err)
	}
	if afterDelete.OwnerUserID != nil {
		t.Errorf("owner_user_id = %v after user deletion, want nil (ON DELETE SET NULL)", afterDelete.OwnerUserID)
	}
}
