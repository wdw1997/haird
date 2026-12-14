-- Unified booking capacity rules:
-- 1) a salon-wide simultaneous appointment ceiling;
-- 2) optional per-service ceilings stored in business_settings.services[].max_concurrent;
-- 3) same and different services may overlap, subject to both ceilings.

ALTER TABLE public.business_settings
  ADD COLUMN IF NOT EXISTS max_concurrent_bookings integer NOT NULL DEFAULT 1;

ALTER TABLE public.business_settings
  DROP CONSTRAINT IF EXISTS business_settings_max_concurrent_bookings_check;
ALTER TABLE public.business_settings
  ADD CONSTRAINT business_settings_max_concurrent_bookings_check
  CHECK (max_concurrent_bookings BETWEEN 1 AND 20);

CREATE OR REPLACE FUNCTION public.create_appointment_request_with_capacity(
  p_stylist_id uuid,
  p_payload jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total_limit integer := 1;
  v_services jsonb := '[]'::jsonb;
  v_start timestamptz;
  v_end timestamptz;
  v_service text;
  v_service_name text;
  v_service_limit integer;
  v_total_count integer;
  v_service_count integer;
  v_new_id uuid;
BEGIN
  IF p_payload->>'requested_start' IS NULL OR p_payload->>'requested_end' IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'missing_time');
  END IF;

  v_start := (p_payload->>'requested_start')::timestamptz;
  v_end := (p_payload->>'requested_end')::timestamptz;
  v_service := COALESCE(p_payload->>'service_type', '');

  IF v_end <= v_start THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'invalid_time');
  END IF;

  -- Serialize all reservations for this salon, including AI and website traffic.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_stylist_id::text, 0));

  SELECT GREATEST(1, COALESCE(max_concurrent_bookings, 1)),
         COALESCE(services, '[]'::jsonb)
    INTO v_total_limit, v_services
    FROM public.business_settings
   WHERE stylist_id = p_stylist_id;

  SELECT COUNT(*)::integer
    INTO v_total_count
    FROM public.appointment_requests ar
   WHERE ar.stylist_id = p_stylist_id
     AND ar.status IN ('pending', 'confirmed')
     AND ar.requested_start < v_end
     AND ar.requested_end > v_start;

  IF v_total_count >= v_total_limit THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'total_capacity', 'current', v_total_count, 'limit', v_total_limit);
  END IF;

  -- Every configured service name contained in a multi-service request is checked.
  IF jsonb_typeof(v_services) = 'array' THEN
    FOR v_service_name, v_service_limit IN
      SELECT item->>'name',
             CASE
               WHEN COALESCE(item->>'max_concurrent', '') ~ '^[0-9]+$'
                 THEN GREATEST(1, LEAST(20, (item->>'max_concurrent')::integer))
               ELSE v_total_limit
             END
        FROM jsonb_array_elements(v_services) AS services(item)
       WHERE COALESCE(item->>'name', '') <> ''
         AND position(lower(item->>'name') in lower(v_service)) > 0
    LOOP
      SELECT COUNT(*)::integer
        INTO v_service_count
        FROM public.appointment_requests ar
       WHERE ar.stylist_id = p_stylist_id
         AND ar.status IN ('pending', 'confirmed')
         AND ar.requested_start < v_end
         AND ar.requested_end > v_start
         AND position(lower(v_service_name) in lower(COALESCE(ar.service_type, ''))) > 0;

      IF v_service_count >= v_service_limit THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'service_capacity',
          'service', v_service_name, 'current', v_service_count, 'limit', v_service_limit);
      END IF;
    END LOOP;
  END IF;

  INSERT INTO public.appointment_requests (
    stylist_id, client_id, phone_number, service_type, requested_start,
    requested_end, notes, status, source, sms_consent
  ) VALUES (
    p_stylist_id,
    NULLIF(p_payload->>'client_id', '')::uuid,
    COALESCE(p_payload->>'phone_number', ''),
    NULLIF(p_payload->>'service_type', ''),
    v_start, v_end,
    NULLIF(p_payload->>'notes', ''),
    COALESCE(NULLIF(p_payload->>'status', ''), 'pending'),
    COALESCE(NULLIF(p_payload->>'source', ''), 'web'),
    COALESCE((p_payload->>'sms_consent')::boolean, false)
  ) RETURNING id INTO v_new_id;

  RETURN jsonb_build_object('ok', true, 'id', v_new_id, 'total_limit', v_total_limit);
END;
$$;

REVOKE ALL ON FUNCTION public.create_appointment_request_with_capacity(uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_appointment_request_with_capacity(uuid, jsonb) TO service_role;
