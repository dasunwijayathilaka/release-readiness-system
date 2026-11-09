-- Project 10 — Release Readiness Dashboard: initial schema.
-- Domain invariants enforced here as well as in the API:
--   * one release per version (unique)
--   * an approval area can be held only once per release (unique)
--   * a resolved blocker must carry a resolution and timestamp (CHECK)
--   * a done checklist item must carry done_at (CHECK)
--   * exactly one trail root per event row (CHECK)

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  display_name  text NOT NULL,
  role          text NOT NULL CHECK (role IN ('engineer','manager','admin')),
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE,
  expires_at   timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

CREATE TABLE releases (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (char_length(name) BETWEEN 3 AND 120),
  version      text NOT NULL UNIQUE
                 CHECK (version ~ '^[A-Za-z0-9][A-Za-z0-9._+-]{2,39}$'),
  description  text NOT NULL CHECK (char_length(description) BETWEEN 10 AND 2000),
  target_date  date NOT NULL,
  status       text NOT NULL DEFAULT 'draft'
                 CHECK (status IN ('draft','in_progress','released','cancelled')),
  released_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT releases_released_needs_timestamp
    CHECK ((status = 'released' AND released_at IS NOT NULL) OR status <> 'released')
);
CREATE INDEX releases_status_idx ON releases(status, target_date);
CREATE INDEX releases_owner_idx ON releases(owner_id);
CREATE INDEX releases_target_idx ON releases(target_date);

CREATE TABLE checklist_items (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  release_id  uuid NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  title       text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 160),
  category    text NOT NULL CHECK (category IN ('qa','docs','security','infra','comms')),
  required    boolean NOT NULL DEFAULT true,
  assignee_id uuid REFERENCES users(id) ON DELETE SET NULL,
  done        boolean NOT NULL DEFAULT false,
  done_by     uuid REFERENCES users(id) ON DELETE SET NULL,
  done_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT checklist_done_needs_timestamp CHECK (done = (done_at IS NOT NULL))
);
CREATE INDEX checklist_release_idx ON checklist_items(release_id, done);
CREATE INDEX checklist_assignee_idx ON checklist_items(assignee_id, done);

CREATE TABLE blockers (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  release_id  uuid NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  reporter_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 160),
  severity    text NOT NULL CHECK (severity IN ('low','medium','high','critical')),
  status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  resolution  text,
  resolved_by uuid REFERENCES users(id) ON DELETE SET NULL,
  resolved_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT blockers_resolved_needs_resolution CHECK (
    (status = 'resolved'
      AND resolution IS NOT NULL
      AND char_length(resolution) BETWEEN 3 AND 1000
      AND resolved_at IS NOT NULL)
    OR status = 'open'
  )
);
CREATE INDEX blockers_release_idx ON blockers(release_id, status);
CREATE INDEX blockers_status_idx ON blockers(status, severity);

CREATE TABLE deployments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  release_id   uuid NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  environment  text NOT NULL CHECK (environment IN ('staging','uat','production')),
  status       text NOT NULL CHECK (status IN ('succeeded','failed')),
  commit_sha   text CHECK (commit_sha IS NULL OR commit_sha ~ '^[A-Za-z0-9]{7,40}$'),
  notes        text CHECK (notes IS NULL OR char_length(notes) <= 500),
  deployed_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  deployed_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX deployments_release_idx ON deployments(release_id, deployed_at DESC);
CREATE INDEX deployments_env_idx ON deployments(environment, deployed_at DESC);

CREATE TABLE approvals (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  release_id  uuid NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  area        text NOT NULL CHECK (area IN ('qa','security','ops')),
  approver_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  comment     text CHECK (comment IS NULL OR char_length(comment) BETWEEN 3 AND 500),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT approvals_unique_area UNIQUE (release_id, area)
);
CREATE INDEX approvals_release_idx ON approvals(release_id);
CREATE INDEX approvals_approver_idx ON approvals(approver_id);

CREATE TABLE release_events (
  id          bigserial PRIMARY KEY,
  release_id  uuid NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  actor_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  type        text NOT NULL
                CHECK (type IN ('created','status_changed','checklist_added',
                                'checklist_toggled','checklist_removed',
                                'blocker_reported','blocker_resolved','blocker_reopened',
                                'deployed','approved','approval_revoked')),
  from_value  text,
  to_value    text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX release_events_release_idx ON release_events(release_id, created_at DESC);
