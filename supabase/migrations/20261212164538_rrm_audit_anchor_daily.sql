-- Owner decision 12 Dec 2026: save the audit history fingerprint once a day, not hourly.
-- AI-Agent: Claude (claude-opus-5-5) · Session: RRM Back Office — Build back office Kanban and confirmations (2026-12-12)
select cron.alter_job((select jobid from cron.job where jobname = 'rrm_audit_anchor'), schedule := '20 5 * * *')
where exists (select 1 from cron.job where jobname = 'rrm_audit_anchor');
