-- Read-only dashboard aggregation. Calendar dates use Asia/Jakarta.
BEGIN;

CREATE FUNCTION public.inventory_summary(p_days integer, p_warning integer)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
    today date := (now() AT TIME ZONE 'Asia/Jakarta')::date;
    data jsonb;
BEGIN
    IF public.auth_role() IS NULL THEN
        RAISE insufficient_privilege;
    END IF;
    IF p_days NOT BETWEEN 1 AND 90 OR p_warning NOT BETWEEN 0 AND 365 THEN
        RAISE EXCEPTION 'Periode tidak valid';
    END IF;

    WITH days AS (
        SELECT today - offsets.days_ago AS metric_date
        FROM generate_series(0, p_days - 1) AS offsets(days_ago)
    ),
    sold AS (
        SELECT s.sold_on AS metric_date,
               sum(s.qty) AS units,
               sum(s.qty * s.unit_price) AS revenue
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
        GROUP BY metric_date
    )
    SELECT jsonb_build_object(
        'sku', count(*),
        'low', count(*) FILTER (WHERE p.stock > 0 AND p.stock <= p.min_stock),
        'empty', count(*) FILTER (WHERE p.stock = 0),
        'value', CASE WHEN public.is_manager() THEN coalesce(sum(p.stock * p.buy_price), 0)::text END,
        'expiry_days', p_warning,
        'expiring', (SELECT count(*) FROM public.product_batches AS b
                     WHERE b.qty > 0 AND b.expiry_date BETWEEN today AND today + p_warning),
        'expired', (SELECT count(*) FROM public.product_batches AS b
                    WHERE b.qty > 0 AND b.expiry_date < today),
        'units', (SELECT coalesce(sum(sold.units), 0) FROM sold),
        'revenue', CASE WHEN public.is_manager()
                        THEN (SELECT coalesce(sum(sold.revenue), 0)::text FROM sold) END,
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

    RETURN data;
END;
$function$;

REVOKE ALL ON FUNCTION public.inventory_summary(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_summary(integer, integer) TO authenticated;

COMMIT;
