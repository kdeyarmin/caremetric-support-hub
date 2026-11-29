begin;
select plan(1);

-- The customer's answer to "Did this fix it?" refuses every staff principal, not only staff holding case.write
-- (20261129132000_staff_gates.sql; SQL review of November 29, 2026): a support viewer with case.read alone could resolve a case through it.
-- The lesson-media gates are held in 006_learning_runtime.
select ok(position('private.is_staff_principal() or private.has_staff_permission(''case.write'', v_case.product_id)'
    in pg_get_functiondef('hub.record_ai_resolution_response(uuid,boolean,uuid)'::regprocedure)) > 0,
  'Staff answer a case through the case controls, never through the customer''s AI answer');

select * from finish();
rollback;
