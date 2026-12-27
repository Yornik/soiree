-- 0016: optional sponsors toggle on settings and planner-account assignee on tasks.
ALTER TABLE settings
  ADD COLUMN sponsors_enabled boolean NOT NULL DEFAULT true;

ALTER TABLE tasks
  ADD COLUMN owner_user_id uuid REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX idx_tasks_owner_user_id ON tasks (owner_user_id) WHERE owner_user_id IS NOT NULL;
