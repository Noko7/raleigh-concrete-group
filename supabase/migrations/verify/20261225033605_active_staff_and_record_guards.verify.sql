-- Check active_staff_and_record_guards on the real database. Run AFTER the migration, as postgres, the whole file
-- at once. It ends in ROLLBACK and every write inside is undone on the spot. It never inserts a quote_requests row
-- (send_to_make would post it to an outside webhook), and reads ids only, no customer details. The final SELECT
-- lists each check as PASS, FAIL or SKIP. SKIP means no row to test on; it is not proof.

begin;
set local lock_timeout = '5s';
create temp table t_out (n serial, result text, label text) on commit drop;

do $$
declare
  job uuid; who uuid; other uuid; opt uuid; blank uuid; pkg uuid; cnt int; tbl text; msg text;
  -- Each write runs in a sub-transaction that is always aborted.
begin
  -- Structure
  select count(*) into cnt from pg_policies where schemaname='public' and policyname='active staff only' and permissive='RESTRICTIVE'
   and cmd='ALL' and qual ~ '^\( SELECT (public\.)?is_active_staff\(\) AS is_active_staff\)$' and with_check = qual;
  insert into t_out(result,label) values (case when cnt=9 then 'PASS' else 'FAIL' end, 'nine active-staff policies');
  select count(*) into cnt from pg_class c, aclexplode(c.relacl) a
   where c.relnamespace='public'::regnamespace and c.relkind='r' and a.grantee in ('anon'::regrole,'authenticated'::regrole)
     and a.privilege_type in ('TRUNCATE','REFERENCES','TRIGGER','MAINTAIN');
  insert into t_out(result,label) values (case when cnt=0 then 'PASS' else 'FAIL' end, 'no unused table rights left');
  insert into t_out(result,label) values (case when not has_function_privilege('anon','public.is_active_staff()','execute')
    and has_function_privilege('authenticated','public.is_active_staff()','execute') then 'PASS' else 'FAIL' end, 'is_active_staff() rights');

  -- An approved job with an answered line, held by an active contractor
  select q.id, q.assigned_to, o.id into job, who, opt from quote_requests q join staff s on s.id=q.assigned_to
    join quote_options o on o.quote_id=q.id
   where s.role='contractor' and s.active and q.customer_response='accepted' and q.status not in ('lost','paid')
     and q.archived_at is null and o.customer_response is not null limit 1;
  select id into other from staff where role='owner' and active limit 1;

  if job is null then
    insert into t_out(result,label) values ('SKIP','no approved job with an answered line');
  else
    -- Someone still active keeps working. Claims are set outside the blocks: an aborted block would undo them.
    perform set_config('request.jwt.claims', json_build_object('sub',who,'role','authenticated')::text, true);
    begin
      set local role authenticated;
      select count(*) into cnt from quote_requests where id=job;
      msg := case when cnt=1 then 'PASS' else 'FAIL reads' end;
      update quote_requests set internal_notes=internal_notes where id=job;
      get diagnostics cnt = row_count;
      if cnt<>1 then msg:='FAIL edits'; end if;
      insert into quote_events(quote_id,type,actor) values (job,'verify',who);
      raise exception 'undo';
    exception when others then if sqlerrm<>'undo' then msg:='FAIL '||sqlerrm; end if; end;
    reset role; insert into t_out(result,label) values (msg,'active contractor still reads, edits and logs');

    begin
      set local role authenticated;
      insert into quote_events(quote_id,type,actor) values (job,'verify',other);
      msg:='FAIL'; raise exception 'undo';
    exception when others then msg:=case when sqlerrm like '%"events in your own name"%' then 'PASS' else 'FAIL '||sqlerrm end; end;
    reset role; insert into t_out(result,label) values (msg,'log entry in another name refused');

    begin
      set local role authenticated;
      update quote_options set title=title||' x' where id=opt;
      msg:='FAIL'; raise exception 'undo';
    exception when others then msg:=case when sqlerrm like 'the customer has approved these lines%' then 'PASS' else 'FAIL '||sqlerrm end; end;
    reset role; insert into t_out(result,label) values (msg,'approved line cannot be reworded');

    begin
      set local role authenticated;
      update quote_options set customer_response=case customer_response when 'accepted' then 'declined' else 'accepted' end where id=opt;
      msg:='FAIL'; raise exception 'undo';
    exception when others then msg:=case when sqlerrm like 'the customer has approved these lines%' then 'PASS' else 'FAIL '||sqlerrm end; end;
    reset role; insert into t_out(result,label) values (msg,'answer on file cannot be flipped');

    -- Phone approval stamps blank lines after the job is approved
    begin
      perform set_config('request.jwt.claims','{}',true);
      update quote_options set customer_response=null where id=opt;
      perform set_config('request.jwt.claims', json_build_object('sub',who,'role','authenticated')::text, true);
      set local role authenticated;
      update quote_options set customer_response='accepted', responded_at=now() where id=opt;
      get diagnostics cnt = row_count;
      msg:=case when cnt=1 then 'PASS' else 'FAIL' end; raise exception 'undo';
    exception when others then if sqlerrm<>'undo' then msg:='FAIL '||sqlerrm; end if; end;
    reset role; insert into t_out(result,label) values (msg,'first answer on a line still saves (phone approval)');

    -- The same person, deactivated
    begin
      perform set_config('request.jwt.claims','{}',true);
      update staff set active=false where id=who;
      perform set_config('request.jwt.claims', json_build_object('sub',who,'role','authenticated')::text, true);
      set local role authenticated;
      msg:='PASS';
      foreach tbl in array array['quote_requests','quote_payments','quote_events','quote_options','quote_packages','quote_messages','agreements','agreement_versions','payment_receipts'] loop
        execute format('select count(*) from public.%I',tbl) into cnt;
        if cnt>0 then msg:='FAIL reads '||tbl; end if;
      end loop;
      update quote_requests set internal_notes='x' where id=job;
      get diagnostics cnt = row_count;
      if cnt>0 then msg:='FAIL edits job'; end if;
      raise exception 'undo';
    exception when others then if sqlerrm<>'undo' then msg:='FAIL '||sqlerrm; end if; end;
    reset role; insert into t_out(result,label) values (msg,'deactivated contractor reads and edits nothing');

    begin
      perform set_config('request.jwt.claims','{}',true);
      update staff set active=false where id=who;
      perform set_config('request.jwt.claims', json_build_object('sub',who,'role','authenticated')::text, true);
      set local role authenticated;
      insert into quote_payments(quote_id,method,amount_cents,status,recorded_by) values (job,'cash',1,'paid',who);
      msg:='FAIL'; raise exception 'undo';
    exception when others then msg:=case when sqlerrm like '%row-level security%' then 'PASS' else 'FAIL '||sqlerrm end; end;
    reset role; insert into t_out(result,label) values (msg,'deactivated contractor cannot record a payment');
  end if;

  -- A package on an approved job (the shared trigger, on the table with no "required" column)
  select p.id, q.assigned_to into pkg, who from quote_packages p join quote_requests q on q.id=p.quote_id
    join staff s on s.id=q.assigned_to
   where s.role='contractor' and s.active and q.customer_response='accepted' and q.status<>'lost' and q.archived_at is null limit 1;
  if pkg is null then insert into t_out(result,label) values ('SKIP','no approved job with options to choose from');
  else
    begin
      perform set_config('request.jwt.claims', json_build_object('sub',who,'role','authenticated')::text, true);
      set local role authenticated;
      update quote_packages set title=title||' x' where id=pkg;
      msg:='FAIL'; raise exception 'undo';
    exception when others then msg:=case when sqlerrm like 'the customer has approved these lines%' then 'PASS' else 'FAIL '||sqlerrm end; end;
    reset role; insert into t_out(result,label) values (msg,'approved package cannot be reworded');
  end if;

  -- The owner is untouched
  begin
    perform set_config('request.jwt.claims', json_build_object('sub',other,'role','authenticated')::text, true);
    set local role authenticated;
    select count(*) into cnt from quote_requests;
    msg:=case when cnt>0 then 'PASS' else 'FAIL' end;
    if opt is not null then update quote_options set title=title||' x' where id=opt; end if;
    raise exception 'undo';
  exception when others then if sqlerrm<>'undo' then msg:='FAIL '||sqlerrm; end if; end;
  reset role; insert into t_out(result,label) values (msg,'owner still sees jobs and can edit lines');
end;
$$;

select result, label from t_out order by n;
rollback;
