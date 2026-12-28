-- 011: scoped dashboard definer. Review and test in disposable PostgreSQL first.
-- Retains current all-rows RLS scope and fails closed if that scope changes.
-- This does not revoke financial table grants. Trigger EXECUTE hardening deferred.
BEGIN;

CREATE OR REPLACE FUNCTION public.inventory_summary(p_days integer, p_warning integer)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
    today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
    data jsonb;
    allowed_rows boolean;
    financial_value text;
    financial_revenue text;
BEGIN
    IF auth.uid() IS NULL OR public.auth_role() IS NULL
       OR public.auth_role()::text NOT IN ('owner', 'admin', 'staf') THEN
        RAISE insufficient_privilege;
    END IF;
    IF p_days IS NULL OR p_warning IS NULL OR
       p_days NOT BETWEEN 1 AND 90 OR p_warning NOT BETWEEN 0 AND 365 THEN
        RAISE EXCEPTION 'Periode tidak valid';
    END IF;

    -- The definer can bypass RLS. Only proceed while the four source tables
    -- have RLS enabled, no restrictive SELECT/ALL policy, and an unconditional
    -- permissive SELECT/ALL policy for authenticated or PUBLIC. This matches
    -- the all-rows read scope in migration 001; if policies change, fail closed.
    SELECT bool_and(c.oid IS NOT NULL AND c.relrowsecurity
      AND NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_policy rp
        WHERE rp.polrelid=c.oid AND NOT rp.polpermissive AND rp.polcmd IN ('r','*')
      )
      AND EXISTS (
        SELECT 1 FROM pg_catalog.pg_policy pp
        WHERE pp.polrelid=c.oid AND pp.polpermissive AND pp.polcmd IN ('r','*')
          AND (0::oid = ANY(pp.polroles) OR 'authenticated'::regrole::oid = ANY(pp.polroles))
          AND pg_catalog.regexp_replace(pg_catalog.pg_get_expr(pp.polqual,pp.polrelid),
                                        '[()[:space:]]', '', 'g') = 'true'
      )) INTO allowed_rows
    FROM (VALUES ('products'),('sales'),('product_batches'),('stock_movements')) AS wanted(name)
    LEFT JOIN pg_catalog.pg_namespace n ON n.nspname='public'
    LEFT JOIN pg_catalog.pg_class c ON c.relnamespace=n.oid AND c.relname=wanted.name AND c.relkind IN ('r','p');
    IF allowed_rows IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Dashboard policy scope requires review' USING ERRCODE='42501';
    END IF;

    WITH days AS (
        SELECT today - offsets.days_ago AS metric_date
        FROM generate_series(0, p_days - 1) AS offsets(days_ago)
    ),
    sold AS (
        SELECT s.sold_on AS metric_date,
               sum(s.qty) AS units
        FROM public.sales AS s
        WHERE s.sold_on BETWEEN today - p_days + 1 AND today
        GROUP BY metric_date
    ),
    moves AS (
        SELECT (m.created_at AT TIME ZONE 'Asia/Jakarta')::date AS metric_date,
               sum(CASE m.type WHEN 'in' THEN m.qty
                               WHEN 'adjustment' THEN greatest(m.qty, 0)
                               ELSE 0 END) AS incoming,
               sum(CASE m.type WHEN 'out' THEN m.qty
                               WHEN 'adjustment' THEN greatest(-m.qty::bigint, 0)
                               ELSE 0 END) AS outgoing
        FROM public.stock_movements AS m
        WHERE m.created_at >= ((today - p_days + 1)::timestamp AT TIME ZONE 'Asia/Jakarta')
          AND m.created_at < ((today + 1)::timestamp AT TIME ZONE 'Asia/Jakarta')
        GROUP BY metric_date
    )
    SELECT jsonb_build_object(
        'sku', count(*),
        'low', count(*) FILTER (WHERE p.stock > 0 AND p.stock <= p.min_stock),
        'empty', count(*) FILTER (WHERE p.stock = 0),
        'value', NULL,
        'expiry_days', p_warning,
        'expiring', (SELECT count(*) FROM public.product_batches AS b
                     WHERE b.qty > 0 AND b.expiry_date BETWEEN today AND today + p_warning),
        'expired', (SELECT count(*) FROM public.product_batches AS b
                    WHERE b.qty > 0 AND b.expiry_date < today),
        'units', (SELECT coalesce(sum(sold.units), 0) FROM sold),
        'revenue', NULL,
        'attention', (
            SELECT coalesce(jsonb_agg(to_jsonb(item)), '[]'::jsonb)
            FROM (
                SELECT pr.sku, pr.name, pr.stock, pr.min_stock
                FROM public.products AS pr
                WHERE pr.stock <= pr.min_stock
                ORDER BY pr.stock - pr.min_stock, pr.sku
                LIMIT 8
            ) AS item
        ),
        'activities', (
            SELECT coalesce(jsonb_agg(to_jsonb(activity)), '[]'::jsonb)
            FROM (
                SELECT m.type, m.qty, pr.name, m.created_at
                FROM public.stock_movements AS m
                JOIN public.products AS pr ON pr.id = m.product_id
                ORDER BY m.created_at DESC, m.id DESC
                LIMIT 6
            ) AS activity
        ),
        'trend', (
            SELECT jsonb_agg(
                jsonb_build_object(
                    'day', days.metric_date,
                    'masuk', coalesce(moves.incoming, 0),
                    'keluar', coalesce(moves.outgoing, 0),
                    'terjual', coalesce(sold.units, 0)
                ) ORDER BY days.metric_date
            )
            FROM days
            LEFT JOIN sold USING (metric_date)
            LEFT JOIN moves USING (metric_date)
        )
    ) INTO data
    FROM public.products AS p;

    -- Do not execute either financial query for staff.
    IF public.is_manager() THEN
      SELECT coalesce(sum(p.stock * p.buy_price), 0)::text
        INTO financial_value FROM public.products p;
      SELECT coalesce(sum(s.qty * s.unit_price), 0)::text
        INTO financial_revenue FROM public.sales s
        WHERE s.sold_on BETWEEN today - p_days + 1 AND today;
      data := data || pg_catalog.jsonb_build_object('value',financial_value,'revenue',financial_revenue);
    END IF;
    RETURN data;
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_summary(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_summary(integer, integer) TO authenticated;
NOTIFY pgrst, 'reload schema';

COMMIT;
