-- Only the console can reserve an owner with a setup code. Trusted host code
-- verifies the secret before calling this compare-and-set with its exact hash.
CREATE FUNCTION host.replace_owner_password(expected_hash text, replacement_hash text, caller_hash text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF expected_hash IS NULL OR replacement_hash IS NULL OR replacement_hash = expected_hash
       OR replacement_hash !~ '^scrypt[$]1[$]65536[$]8[$]2[$][a-f0-9]{32}[$][a-f0-9]{128}$' THEN
        RETURN false;
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(736147001);
    IF caller_hash IS NULL THEN
        IF expected_hash !~ '^setup[$]scrypt[$]1[$]65536[$]8[$]2[$][a-f0-9]{32}[$][a-f0-9]{128}$' THEN
            RETURN false;
        END IF;
    ELSE
        IF expected_hash LIKE 'setup$%' THEN RETURN false; END IF;
        PERFORM 1 FROM host.sessions WHERE token_hash = caller_hash AND expires_at > clock_timestamp() FOR UPDATE;
        IF NOT FOUND THEN RETURN false; END IF;
    END IF;
    UPDATE host.owner SET password_hash = replacement_hash
      WHERE id = 'owner' AND password_hash = expected_hash
        AND (caller_hash IS NOT NULL OR created_at > clock_timestamp() - interval '24 hours');
    RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION host.replace_owner_password(text, text, text) FROM PUBLIC;
