-- Additive foundation only. Existing direct financial SELECT grants remain unchanged.
-- Review and test on an isolated database before deployment; do not use as lockdown.
BEGIN;

CREATE FUNCTION public.manager_product_financials(
  p_product_id uuid DEFAULT NULL, p_supplier_id uuid DEFAULT NULL,
  p_category text DEFAULT NULL, p_query text DEFAULT NULL,
  p_limit integer DEFAULT 25, p_offset integer DEFAULT 0, p_ids uuid[] DEFAULT NULL
)
RETURNS TABLE(product_id uuid, buy_price numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR public.is_manager() IS NOT TRUE THEN
    RAISE EXCEPTION 'Manager access required' USING ERRCODE = '42501';
  END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR
     p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000 OR
     (p_ids IS NOT NULL AND (cardinality(p_ids) NOT BETWEEN 1 AND 100 OR array_position(p_ids, NULL) IS NOT NULL)) OR
     length(p_query) > 200 OR length(p_category) > 240 THEN
    RAISE EXCEPTION 'Invalid filter or pagination' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    SELECT p.id, p.buy_price FROM public.products AS p
    WHERE (p_ids IS NULL OR p.id = ANY(p_ids))
      AND (p_product_id IS NULL OR p.id = p_product_id)
      AND (p_supplier_id IS NULL OR p.supplier_id = p_supplier_id)
      AND (p_category IS NULL OR p.category = p_category)
      AND (p_query IS NULL OR position(lower(p_query) IN lower(p.name)) > 0
           OR position(lower(p_query) IN lower(p.sku)) > 0)
    ORDER BY p.id ASC LIMIT p_limit OFFSET p_offset;
END;
$function$;

CREATE FUNCTION public.manager_sales_financials(
  p_sale_id uuid DEFAULT NULL, p_product_id uuid DEFAULT NULL,
  p_start date DEFAULT NULL, p_end date DEFAULT NULL,
  p_limit integer DEFAULT 25, p_offset integer DEFAULT 0, p_ids uuid[] DEFAULT NULL
)
RETURNS TABLE(sale_id uuid, product_id uuid, sold_on date, unit_price numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $function$
BEGIN
  IF auth.uid() IS NULL OR public.is_manager() IS NOT TRUE THEN
    RAISE EXCEPTION 'Manager access required' USING ERRCODE = '42501';
  END IF;
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR
     p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 1000000 OR
     (p_ids IS NOT NULL AND (cardinality(p_ids) NOT BETWEEN 1 AND 100 OR array_position(p_ids, NULL) IS NOT NULL)) OR
     (p_start IS NOT NULL AND p_end IS NOT NULL AND p_start > p_end) THEN
    RAISE EXCEPTION 'Invalid filter or pagination' USING ERRCODE = '22023';
  END IF;
  RETURN QUERY
    SELECT s.id, s.product_id, s.sold_on, s.unit_price FROM public.sales AS s
    WHERE (p_ids IS NULL OR s.id = ANY(p_ids))
      AND (p_sale_id IS NULL OR s.id = p_sale_id)
      AND (p_product_id IS NULL OR s.product_id = p_product_id)
      AND (p_start IS NULL OR s.sold_on >= p_start)
      AND (p_end IS NULL OR s.sold_on <= p_end)
    ORDER BY s.sold_on DESC, s.id DESC LIMIT p_limit OFFSET p_offset;
END;
$function$;

REVOKE ALL ON FUNCTION public.manager_product_financials(uuid,uuid,text,text,integer,integer,uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.manager_sales_financials(uuid,uuid,date,date,integer,integer,uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.manager_product_financials(uuid,uuid,text,text,integer,integer,uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.manager_sales_financials(uuid,uuid,date,date,integer,integer,uuid[]) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
