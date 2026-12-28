-- AI-Agent: ChatGPT · Session: FFN property and capital expansion (2026-12-28)
-- Projects reuses public.ops_backlog; no new table, role, or bypass of its admin RLS.
-- Only owner/admin-linked back-office accounts can call these invoker functions.
CREATE OR REPLACE FUNCTION public.rrm_bo_projects_list()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE me jsonb := public.rrm_bo_me();
BEGIN
  IF coalesce((me->>'is_owner')::boolean, false) IS NOT TRUE OR me->>'person_code' IS NULL THEN
    RAISE EXCEPTION 'Owner access required' USING ERRCODE = '42501';
  END IF;
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.sort_order, b.created_at, b.id) FROM public.ops_backlog b), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.rrm_bo_projects_save(p_id uuid, p_expected jsonb, p_values jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  me jsonb := public.rrm_bo_me();
  v_area text := btrim(p_values->>'area');
  v_item text := btrim(p_values->>'item');
  v_status text := p_values->>'status';
  v_who text := p_values->>'who';
  r public.ops_backlog%ROWTYPE;
BEGIN
  IF coalesce((me->>'is_owner')::boolean, false) IS NOT TRUE OR me->>'person_code' IS NULL THEN
    RAISE EXCEPTION 'Owner access required' USING ERRCODE = '42501';
  END IF;
  IF v_area IS NULL OR v_area = '' OR length(v_area) > 160 OR v_item IS NULL OR v_item = '' OR length(v_item) > 240 THEN
    RAISE EXCEPTION 'Enter a project and action (within the length limits).';
  END IF;
  IF v_status IS NULL OR v_status NOT IN ('open','waiting','blocked','done') OR v_who IS NULL OR v_who NOT IN ('owner','claude','owner + claude','outside','chatgpt') THEN
    RAISE EXCEPTION 'Invalid action status or assignment.';
  END IF;
  IF p_values->>'link' IS NOT NULL AND p_values->>'link' !~* '^https?://' THEN
    RAISE EXCEPTION 'Use an http or https link.';
  END IF;
  IF p_id IS NULL THEN
    IF p_expected IS NOT NULL THEN RAISE EXCEPTION 'Unexpected existing action.'; END IF;
    INSERT INTO public.ops_backlog(area,item,detail,who,status,waiting_on,link,sort_order,done_at)
    VALUES (v_area,v_item,p_values->>'detail',v_who,v_status,p_values->>'waiting_on',p_values->>'link',
      coalesce((SELECT max(b.sort_order)+1 FROM public.ops_backlog b WHERE b.area=v_area),100),
      CASE WHEN v_status='done' THEN now() ELSE NULL END)
    RETURNING * INTO r;
  ELSE
    UPDATE public.ops_backlog b
      SET area=v_area, item=v_item, detail=p_values->>'detail', who=v_who, status=v_status,
          waiting_on=p_values->>'waiting_on', link=p_values->>'link',
          sort_order=CASE WHEN b.area = v_area THEN b.sort_order ELSE coalesce((SELECT max(a.sort_order)+1 FROM public.ops_backlog a WHERE a.area=v_area),100) END,
          done_at=CASE WHEN v_status='done' THEN coalesce(b.done_at, now()) ELSE NULL END
      WHERE b.id=p_id AND to_jsonb(b)=p_expected
      RETURNING * INTO r;
    IF NOT FOUND THEN RAISE EXCEPTION 'This action changed. Refresh Projects and try again.'; END IF;
  END IF;
  RETURN to_jsonb(r);
END;
$$;

REVOKE ALL ON FUNCTION public.rrm_bo_projects_list() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.rrm_bo_projects_save(uuid,jsonb,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rrm_bo_projects_list() TO authenticated;
GRANT EXECUTE ON FUNCTION public.rrm_bo_projects_save(uuid,jsonb,jsonb) TO authenticated;
