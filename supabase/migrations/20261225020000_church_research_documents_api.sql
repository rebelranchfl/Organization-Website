-- AI-Agent: Claude Code (Claude Opus 5.6) · Session: Sweep back office for Lean improvements (2026-12-24)
-- Research Center: the server function read the documents tables directly, but the church_research
-- schema is (rightly) not open to the web interface, so every document step failed and the page
-- never finished opening. Documents now go through one server-only function, the same way
-- church_research_admin_api already works. The private tables stay closed.
create or replace function public.church_research_documents_api(p_action text, p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_id bigint := (p_payload->>'id')::bigint; d church_research.documents%rowtype; n integer;
begin
  if p_action = 'list' then
    return jsonb_build_object('documents', coalesce((select jsonb_agg(to_jsonb(x) order by x.id desc)
      from (select * from church_research.documents order by id desc limit 200) x), '[]'::jsonb));

  elsif p_action = 'detail' then
    select * into d from church_research.documents where id = v_id;
    if not found then return null; end if;
    return jsonb_build_object('document', to_jsonb(d),
      'sections', coalesce((select jsonb_agg(to_jsonb(s) order by s.section_number) from church_research.document_sections s where s.document_id = v_id), '[]'::jsonb),
      'matches', coalesce((select jsonb_agg(to_jsonb(m) order by m.id) from (
        select dm.* from church_research.document_matches dm join church_research.document_sections s on s.id = dm.document_section_id
        where s.document_id = v_id order by dm.id limit 1000) m), '[]'::jsonb));

  elsif p_action = 'add' then
    insert into church_research.documents (title, organization_id, document_type, original_location, storage_kind, content_hash, review_status, confidentiality, custody_notes)
    values (p_payload->>'title', (p_payload->>'organization_id')::bigint, p_payload->>'document_type', p_payload->>'original_location',
      'supabase_private', p_payload->>'content_hash', 'indexed', 'private', 'Original file preserved; extracted text indexed separately.')
    returning * into d;
    insert into church_research.document_sections (document_id, section_number, heading, body)
    select d.id, t.ord, left(t.body, 90), t.body from jsonb_array_elements_text(p_payload->'sections') with ordinality t(body, ord);
    return jsonb_build_object('document', to_jsonb(d), 'sections',
      (select coalesce(jsonb_agg(to_jsonb(s) order by s.section_number), '[]'::jsonb) from church_research.document_sections s where s.document_id = d.id));

  elsif p_action = 'match_inputs' then
    return jsonb_build_object(
      'sources', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'citation', s.citation))
        from (select * from church_research.study_sources order by id limit 1000) s), '[]'::jsonb),
      'others', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'document_id', o.document_id, 'body', o.body))
        from (select * from church_research.document_sections where document_id <> v_id order by id limit 1000) o), '[]'::jsonb));

  elsif p_action = 'save_matches' then
    -- Replaces the automatic matches for this document in one step.
    delete from church_research.document_matches m using church_research.document_sections s
     where s.id = m.document_section_id and s.document_id = v_id;
    insert into church_research.document_matches (document_section_id, source_id, related_document_section_id, match_type, excerpt, explanation)
    select s.id, r.source_id, r.related_document_section_id, r.match_type, r.excerpt, r.explanation
      from jsonb_to_recordset(p_payload->'matches') r(document_section_id bigint, source_id bigint, related_document_section_id bigint, match_type text, excerpt text, explanation text)
      join church_research.document_sections s on s.id = r.document_section_id and s.document_id = v_id;
    get diagnostics n = row_count;
    return jsonb_build_object('saved', n);
  end if;
  raise exception 'Unknown action';
end $$;
revoke all on function public.church_research_documents_api(text, jsonb) from public, anon, authenticated;
grant execute on function public.church_research_documents_api(text, jsonb) to service_role;
