CREATE TABLE settings (key text PRIMARY KEY, value text NOT NULL);
INSERT INTO settings(key, value) VALUES ('installation_id', gen_random_uuid()::text);

CREATE TABLE businesses (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE branches (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, business_id bigint NOT NULL REFERENCES businesses, name text NOT NULL, UNIQUE (business_id, name));
CREATE TABLE warehouses (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, branch_id bigint NOT NULL REFERENCES branches, name text NOT NULL, UNIQUE (branch_id, name));

CREATE TABLE users (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username text NOT NULL UNIQUE, password_hash text NOT NULL,
  is_active boolean NOT NULL DEFAULT true, failed_logins int NOT NULL DEFAULT 0, locked_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE roles (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL UNIQUE);
CREATE TABLE permissions (code text PRIMARY KEY);
CREATE TABLE role_permissions (role_id bigint NOT NULL REFERENCES roles ON DELETE CASCADE, permission text NOT NULL REFERENCES permissions, PRIMARY KEY (role_id, permission));
CREATE TABLE user_roles (user_id bigint NOT NULL REFERENCES users ON DELETE CASCADE, role_id bigint NOT NULL REFERENCES roles ON DELETE CASCADE, PRIMARY KEY (user_id, role_id));
CREATE TABLE devices (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'active', 'disabled')),
  secret_hash text, last_seen_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE sessions (
  token_hash text PRIMARY KEY, user_id bigint NOT NULL REFERENCES users ON DELETE CASCADE,
  device_id bigint REFERENCES devices, expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE audit_logs (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(),
  user_id bigint, action text NOT NULL, entity text, entity_id text, data jsonb);
CREATE FUNCTION audit_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'audit_logs is append-only'; END $$;
CREATE TRIGGER audit_no_change BEFORE UPDATE OR DELETE ON audit_logs FOR EACH ROW EXECUTE FUNCTION audit_append_only();

CREATE TABLE idempotency_keys (key text PRIMARY KEY, response jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE license_cache (id int PRIMARY KEY CHECK (id = 1), file jsonb NOT NULL, last_seen_at timestamptz NOT NULL);

INSERT INTO permissions(code) VALUES ('sales.create'), ('license.manage'), ('users.manage'), ('devices.manage');
INSERT INTO roles(name) VALUES ('admin');
INSERT INTO role_permissions(role_id, permission) SELECT r.id, p.code FROM roles r CROSS JOIN permissions p WHERE r.name = 'admin';
