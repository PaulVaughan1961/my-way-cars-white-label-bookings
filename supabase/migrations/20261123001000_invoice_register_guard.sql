create or replace function public.get_or_create_billing_document(
  requested_type text,
  requested_booking_ids uuid[]
)
returns table (
  document_id uuid,
  document_number text,
  issue_date date,
  document_status text,
  payment_status text,
  total_amount numeric,
  was_created boolean
)
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_ids uuid[];
  v_business_id uuid;
  v_booking_count integer;
  v_business_count integer;
  v_document_id uuid;
  v_document_number text;
  v_issue_date date;
  v_document_status text;
  v_payment_status text;
  v_total numeric(12,2);
begin
  if requested_type not in ('invoice', 'receipt') then
    raise exception 'Invalid document type.';
  end if;

  select array_agg(distinct x order by x)
  into v_ids
  from unnest(requested_booking_ids) as x;

  if v_ids is null or cardinality(v_ids) = 0 then
    raise exception 'At least one booking is required.';
  end if;

  select
    count(*),
    count(distinct b.business_id),
    (array_agg(distinct b.business_id))[1]
  into
    v_booking_count,
    v_business_count,
    v_business_id
  from public.bookings b
  where b.id = any(v_ids);

  if v_booking_count <> cardinality(v_ids) then
    raise exception 'One or more bookings are unavailable.';
  end if;

  if v_business_count <> 1 then
    raise exception 'All bookings must belong to the same business.';
  end if;

  if requested_type = 'receipt' and exists (
    select 1 from public.bookings b where b.id = any(v_ids)
      and lower(coalesce(b.payment_status, '')) <> 'paid'
  ) then
    raise exception 'A receipt can only be issued for journeys recorded as paid.';
  end if;

  -- One lock per business serialises even differently grouped overlapping invoices.
  perform pg_advisory_xact_lock(hashtextextended(v_business_id::text || ':billing-invoice', 0));

  select bd.id
  into v_document_id
  from public.billing_documents bd
  where bd.business_id = v_business_id
    and bd.document_type = requested_type
    and bd.status not in ('void', 'superseded')
    and (
      select count(*)
      from public.billing_document_bookings bdb
      where bdb.document_id = bd.id
    ) = cardinality(v_ids)
    and (
      select count(*)
      from public.billing_document_bookings bdb
      where bdb.document_id = bd.id
        and bdb.booking_id = any(v_ids)
    ) = cardinality(v_ids)
  order by bd.created_at desc
  limit 1;

  if v_document_id is not null then
    return query
    select
      bd.id,
      bd.document_number,
      bd.issue_date,
      bd.status,
      bd.payment_status,
      bd.total_amount,
      false
    from public.billing_documents bd
    where bd.id = v_document_id;

    return;
  end if;

  if requested_type = 'invoice' then
    select old.document_number into v_document_number
    from public.billing_document_bookings line
    join public.billing_documents old on old.id = line.document_id
    where old.business_id = v_business_id and old.document_type = 'invoice'
      and old.status in ('created', 'sent') and line.booking_id = any(v_ids)
    order by old.created_at limit 1;
  end if;
  if v_document_number is not null then
    raise exception 'A selected journey is already on invoice %. Open that invoice in Billing before creating another.', v_document_number;
  end if;

  select
    coalesce(
      sum(
        case
          when b.fare::text ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*$'
            then b.fare::text::numeric
          else 0
        end
      ),
      0
    )::numeric(12,2),
    case
      when bool_and(lower(coalesce(b.payment_status, '')) = 'paid')
        then 'paid'
      else 'unpaid'
    end
  into
    v_total,
    v_payment_status
  from public.bookings b
  where b.id = any(v_ids);

  insert into public.billing_documents (
    business_id,
    document_type,
    status,
    payment_status,
    total_amount,
    paid_at
  )
  values (
    v_business_id,
    requested_type,
    'created',
    v_payment_status,
    v_total,
    case
      when v_payment_status = 'paid' then now()
      else null
    end
  )
  returning
    id,
    billing_documents.document_number,
    billing_documents.issue_date,
    status
  into
    v_document_id,
    v_document_number,
    v_issue_date,
    v_document_status;

  insert into public.billing_document_bookings (
    document_id,
    business_id,
    booking_id,
    line_position,
    line_amount,
    booking_snapshot
  )
  select
    v_document_id,
    v_business_id,
    b.id,
    row_number() over (
      order by b.pickup_datetime nulls last, b.id
    ),
    case
      when b.fare::text ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*$'
        then b.fare::text::numeric
      else 0
    end,
    to_jsonb(b)
  from public.bookings b
  where b.id = any(v_ids);

  return query
  select
    v_document_id,
    v_document_number,
    v_issue_date,
    v_document_status,
    v_payment_status,
    v_total,
    true;
end
$$;

revoke all
on function public.get_or_create_billing_document(text, uuid[])
from public, anon;

grant execute
on function public.get_or_create_billing_document(text, uuid[])
to authenticated;

-- The join must remain unique for all active invoices, including differently
-- grouped drafts. This also protects inserts made outside the creation RPC.
create or replace function app_private.guard_invoice_lines()
returns trigger language plpgsql security definer
set search_path = public, app_private, pg_temp as $$
declare v_type text; v_status text; v_old_status text;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    select status into v_old_status from public.billing_documents where id = old.document_id;
    if v_old_status <> 'created' then
      raise exception 'Issued invoice lines cannot be edited or deleted.';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  select document_type, status into v_type, v_status
  from public.billing_documents where id = new.document_id and business_id = new.business_id;
  if v_type = 'invoice' then
    if v_status <> 'created' then raise exception 'Invoice lines are frozen.'; end if;
    perform pg_advisory_xact_lock(hashtextextended(new.business_id::text || ':billing-invoice', 0));
    if exists (
      select 1 from public.billing_document_bookings line
      join public.billing_documents invoice on invoice.id = line.document_id
      where line.booking_id = new.booking_id
        and line.document_id <> new.document_id
        and invoice.business_id = new.business_id
        and invoice.document_type = 'invoice'
        and invoice.status in ('created', 'sent')
    ) then
      raise exception 'This journey already belongs to an active invoice. Open the invoice register.';
    end if;
  end if;
  return new;
end $$;
revoke all on function app_private.guard_invoice_lines() from public, anon, authenticated;
drop trigger if exists billing_invoice_line_guard on public.billing_document_bookings;
create trigger billing_invoice_line_guard before insert or update or delete
on public.billing_document_bookings for each row execute function app_private.guard_invoice_lines();

create or replace function app_private.guard_issued_invoice()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if old.status in ('superseded', 'void') then
    raise exception 'Historical billing document cannot be changed.';
  end if;
  if old.status = 'sent' and old.document_type = 'invoice' then
    if (new.status <> 'sent' and not (
          new.status = 'superseded' and
          coalesce(current_setting('app_private.invoice_revision', true), '') = 'on'
        ))
       or new.document_number is distinct from old.document_number
       or new.issue_date is distinct from old.issue_date
       or new.business_id is distinct from old.business_id
       or new.total_amount is distinct from old.total_amount
       or new.document_snapshot is distinct from old.document_snapshot
       or new.sent_at is distinct from old.sent_at
       or ((new.payment_status is distinct from old.payment_status
          or new.paid_at is distinct from old.paid_at)
          and coalesce(current_setting('app_private.invoice_payment', true), '') <> 'on') then
      raise exception 'Issued invoice is frozen. Use the correction workflow.';
    end if;
  end if;
  return new;
end $$;
revoke all on function app_private.guard_issued_invoice() from public, anon, authenticated;
drop trigger if exists billing_issued_invoice_guard on public.billing_documents;
create trigger billing_issued_invoice_guard before update
on public.billing_documents for each row execute function app_private.guard_issued_invoice();

create or replace function app_private.keep_billing_history()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  raise exception 'Billing documents are retained. Discard a draft or use the correction workflow.';
end $$;
revoke all on function app_private.keep_billing_history() from public, anon, authenticated;
drop trigger if exists billing_keep_history on public.billing_documents;
create trigger billing_keep_history before delete on public.billing_documents
for each row execute function app_private.keep_billing_history();

-- Split an unpaid issued invoice into replacement drafts. The original and
-- all replacement links change atomically; no journeys are lost or doubled.
create or replace function public.split_billing_invoice(
  requested_document_id uuid, requested_groups jsonb
)
returns table (replacement_id uuid, replacement_number text)
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  v_original public.billing_documents%rowtype;
  v_group jsonb;
  v_ids uuid[];
  v_all uuid[] := '{}'::uuid[];
  v_count integer;
  v_new uuid;
  v_number text;
begin
  select * into v_original from public.billing_documents
  where id = requested_document_id for update;
  if not found or v_original.document_type <> 'invoice' or v_original.status <> 'sent' then
    raise exception 'Only an issued invoice can be split.';
  end if;
  if v_original.payment_status <> 'unpaid' or v_original.paid_at is not null then
    raise exception 'Payment recorded: review and allocate it before splitting this invoice.';
  end if;
  if jsonb_typeof(requested_groups) <> 'array' or jsonb_array_length(requested_groups) < 2 then
    raise exception 'Provide two or more replacement groups.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_original.business_id::text || ':billing-invoice', 0));
  for v_group in select value from jsonb_array_elements(requested_groups) loop
    if jsonb_typeof(v_group) <> 'array' or jsonb_array_length(v_group) = 0 then
      raise exception 'Each replacement needs at least one journey.';
    end if;
    select array_agg(value::text::uuid) into v_ids from jsonb_array_elements_text(v_group);
    v_all := v_all || v_ids;
  end loop;
  select count(*) into v_count from public.billing_document_bookings
  where document_id = requested_document_id;
  if cardinality(v_all) <> v_count or
     (select count(distinct x) from unnest(v_all) x) <> v_count or
     exists (select 1 from unnest(v_all) x where not exists (
       select 1 from public.billing_document_bookings l
       where l.document_id = requested_document_id and l.booking_id = x
     )) then
    raise exception 'Every original journey must appear exactly once in the replacements.';
  end if;

  perform set_config('app_private.invoice_revision', 'on', true);
  update public.billing_documents set status = 'superseded', updated_at = now()
  where id = requested_document_id and business_id = v_original.business_id;

  for v_group in select value from jsonb_array_elements(requested_groups) loop
    select array_agg(value::text::uuid) into v_ids from jsonb_array_elements_text(v_group);
    insert into public.billing_documents
      (business_id, document_type, status, payment_status, total_amount, supersedes_document_id, document_snapshot)
    select v_original.business_id, 'invoice', 'created', 'unpaid', sum(l.line_amount), requested_document_id, v_original.document_snapshot
    from public.billing_document_bookings l
    where l.document_id = requested_document_id and l.booking_id = any(v_ids)
    returning id, document_number into v_new, v_number;
    insert into public.billing_document_bookings
      (document_id, business_id, booking_id, line_position, line_amount, booking_snapshot)
    select v_new, v_original.business_id, l.booking_id,
      row_number() over (order by l.line_position), l.line_amount, l.booking_snapshot
    from public.billing_document_bookings l
    where l.document_id = requested_document_id and l.booking_id = any(v_ids);
    replacement_id := v_new; replacement_number := v_number; return next;
  end loop;
end $$;
revoke all on function public.split_billing_invoice(uuid, jsonb) from public, anon;
grant execute on function public.split_billing_invoice(uuid, jsonb) to authenticated;

create or replace function public.discard_billing_draft(requested_document_id uuid)
returns void language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  update public.billing_documents
  set status = 'void', voided_at = now(), void_reason = 'Draft discarded before issue'
  where id = requested_document_id and status = 'created';
  if not found then raise exception 'Only a draft can be discarded.'; end if;
end $$;
revoke all on function public.discard_billing_draft(uuid) from public, anon;
grant execute on function public.discard_billing_draft(uuid) to authenticated;


-- A split replacement keeps the original fare and journey snapshot, even if the
-- booking is edited after the original invoice was sent.
create or replace function public.mark_billing_document_sent(
  requested_document_id uuid,
  requested_document_snapshot jsonb default '{}'::jsonb
)
returns table (
  document_id uuid,
  document_status text,
  document_sent_at timestamptz,
  document_total_amount numeric,
  frozen_snapshot jsonb
)
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_business_id uuid;
  v_status text;
  v_supersedes uuid;
  v_total numeric(12,2);
begin
  select
    bd.business_id,
    bd.status,
    bd.supersedes_document_id
  into
    v_business_id,
    v_status,
    v_supersedes
  from public.billing_documents bd
  where bd.id = requested_document_id
  for update;

  if not found then
    raise exception 'Billing document not found or access denied.';
  end if;

  if v_status in ('void', 'superseded') then
    raise exception 'This billing document can no longer be sent.';
  end if;

  -- If already sent, do not alter its frozen historical record.
  if v_status = 'sent' then
    return query
    select
      bd.id,
      bd.status,
      bd.sent_at,
      bd.total_amount,
      bd.document_snapshot
    from public.billing_documents bd
    where bd.id = requested_document_id;

    return;
  end if;

  if (select document_type from public.billing_documents where id = requested_document_id) = 'invoice' then
    perform pg_advisory_xact_lock(hashtextextended(v_business_id::text || ':billing-invoice', 0));
    if exists (
      select 1 from public.billing_document_bookings line
      join public.billing_document_bookings other_line on other_line.booking_id = line.booking_id
      join public.billing_documents other_doc on other_doc.id = other_line.document_id
      where line.document_id = requested_document_id
        and other_line.document_id <> requested_document_id
        and other_doc.business_id = v_business_id
        and other_doc.document_type = 'invoice'
        and other_doc.status in ('created', 'sent')
    ) then
      raise exception 'A journey is already on another active invoice. Discard the conflicting draft in Billing first.';
    end if;
  end if;

  -- Refresh the booking snapshots from the live bookings immediately
  -- before freezing the document.
  if v_supersedes is null then
  update public.billing_document_bookings bdb
  set
    line_amount = case
      when b.fare::text ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*$'
        then b.fare::text::numeric
      else 0
    end,
    booking_snapshot = to_jsonb(b)
  from public.bookings b
  where bdb.document_id = requested_document_id
    and bdb.business_id = v_business_id
    and b.id = bdb.booking_id;
  end if;

  select
    coalesce(sum(bdb.line_amount), 0)::numeric(12,2)
  into v_total
  from public.billing_document_bookings bdb
  where bdb.document_id = requested_document_id
    and bdb.business_id = v_business_id;

  update public.billing_documents bd
  set
    status = 'sent',
    sent_at = now(),
    total_amount = v_total,
    document_snapshot = coalesce(
      requested_document_snapshot,
      '{}'::jsonb
    ),
    updated_at = now()
  where bd.id = requested_document_id
    and bd.business_id = v_business_id;

  return query
  select
    bd.id,
    bd.status,
    bd.sent_at,
    bd.total_amount,
    bd.document_snapshot
  from public.billing_documents bd
  where bd.id = requested_document_id;
end;
$$;

revoke all
on function public.mark_billing_document_sent(uuid, jsonb)
from public, anon;

grant execute
on function public.mark_billing_document_sent(uuid, jsonb)
to authenticated;

-- A superseded/void document must never mark its journeys paid.
create or replace function public.mark_billing_document_paid(
  requested_document_id uuid
)
returns table (
  document_id uuid,
  payment_status text,
  paid_at timestamptz
)
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_business_id uuid;
  v_paid_at timestamptz := now();
  v_status text;
  v_type text;
begin
  select bd.business_id, bd.status, bd.document_type
  into v_business_id, v_status, v_type
  from public.billing_documents bd
  where bd.id = requested_document_id;

  if v_business_id is null then
    raise exception 'Billing document not found.';
  end if;

  if v_type <> 'invoice' or v_status <> 'sent' then
    raise exception 'Only an active sent invoice can be marked paid.';
  end if;

  perform set_config('app_private.invoice_payment', 'on', true);
  update public.billing_documents
  set
    payment_status = 'paid',
    paid_at = v_paid_at
  where id = requested_document_id;

  update public.bookings b
  set payment_status = 'Paid'
  where exists (
    select 1
    from public.billing_document_bookings bdb
    where bdb.document_id = requested_document_id
      and bdb.business_id = v_business_id
      and bdb.booking_id = b.id
  );

  return query
  select
    bd.id,
    bd.payment_status,
    bd.paid_at
  from public.billing_documents bd
  where bd.id = requested_document_id;
end
$$;

revoke all
on function public.mark_billing_document_paid(uuid)
from public, anon;

grant execute
on function public.mark_billing_document_paid(uuid)
to authenticated;
