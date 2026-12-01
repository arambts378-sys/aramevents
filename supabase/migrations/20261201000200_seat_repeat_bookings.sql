-- Reserved seating: the same buyer (email) can book seats again, in as many orders as they like.
-- book_event_seats no longer refuses an email that already has a booking for the event. Each order
-- still only creates new tickets for the seats it paid for, and a seat can never be sold twice
-- (unique_active_seat). Events without seats keep one booking per email.

create or replace function public.book_event_seats(
  p_event_id uuid,
  p_person_data jsonb,
  p_seat_keys text[],
  p_hold_token text
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_event record;
  v_settings record;
  v_active_count integer;
  v_count integer;
  v_email text;
  v_person_id uuid;
  v_event_person_id uuid;
  v_ticket_type_id uuid;
  v_ticket record;
  v_sold integer;
  v_now timestamptz := now();
  v_payment_id uuid := null;
  v_payment_ref text := null;
  v_map jsonb;
  v_key text;
  v_parts text[];
  v_section jsonb;
  v_row record;
  v_registration_id uuid;
  v_registration_number text;
  v_first_registration uuid := null;
  v_label text;
  v_base_metadata jsonb;
  v_out jsonb := '[]'::jsonb;
  v_integration record;
  v_payload jsonb;
begin
  select id, workspace_id, type, status, seat_map into v_event
  from public.events where id = p_event_id
  for update;
  if not found then
    raise exception 'Event not found';
  end if;
  if v_event.status <> 'published' then
    raise exception 'Event is not published or open for registration';
  end if;
  v_map := v_event.seat_map;
  if v_map is null then
    raise exception 'This event does not have seat selection';
  end if;

  select * into v_settings from public.event_registration_settings where event_id = p_event_id for update;
  if not found or not v_settings.is_enabled then
    raise exception 'Registration is not enabled for this event';
  end if;

  v_count := coalesce(array_length(p_seat_keys, 1), 0);
  if v_count = 0 then
    raise exception 'Choose at least one seat';
  end if;
  if (select count(distinct k) from unnest(p_seat_keys) k) <> v_count then
    raise exception 'The same seat was chosen twice';
  end if;

  if v_settings.capacity is not null then
    select count(*) into v_active_count
    from public.registrations
    where event_id = p_event_id and status in ('pending', 'confirmed');
    if v_active_count + v_count > v_settings.capacity then
      raise exception 'Event capacity reached';
    end if;
  end if;

  v_ticket_type_id := nullif(p_person_data->>'ticket_type_id', '')::uuid;
  if v_ticket_type_id is null then
    raise exception 'A valid ticket selection is required for this event';
  end if;
  select * into v_ticket from public.event_ticket_types where id = v_ticket_type_id for update;
  if not found then
    raise exception 'Selected ticket type not found';
  end if;
  if v_ticket.event_id <> p_event_id then
    raise exception 'Selected ticket does not belong to this event';
  end if;
  if not v_ticket.is_active then
    raise exception 'This ticket type is currently inactive';
  end if;
  if v_ticket.visibility <> 'public' then
    raise exception 'This ticket is not publicly available';
  end if;
  if v_ticket.sales_start_at is not null and v_now < v_ticket.sales_start_at then
    raise exception 'Ticket sales have not started yet';
  end if;
  if v_ticket.sales_end_at is not null and v_now > v_ticket.sales_end_at then
    raise exception 'Ticket sales have ended';
  end if;
  if v_count < v_ticket.min_per_order then
    raise exception 'Minimum ticket quantity per order is %', v_ticket.min_per_order;
  end if;
  if v_count > v_ticket.max_per_order then
    raise exception 'You can book up to % seats at a time', v_ticket.max_per_order;
  end if;

  select count(*) into v_sold
  from public.registrations
  where ticket_type_id = v_ticket_type_id and status in ('pending', 'confirmed');
  if v_sold + v_count > v_ticket.quantity_total then
    raise exception 'This ticket type is sold out or does not have sufficient remaining inventory';
  end if;

  if v_ticket.ticket_type = 'paid' then
    select id, razorpay_payment_id into v_payment_id, v_payment_ref
    from public.ticket_payments
    where razorpay_order_id = p_person_data->>'payment_order_id'
      and event_id = p_event_id
      and ticket_type_id = v_ticket_type_id
      and status = 'paid'
      and amount = v_ticket.price_amount * v_count
      and lower(email) = lower(trim(p_person_data->>'email'))
    for update;
    if v_payment_id is null then
      raise exception 'Payment for these seats was not found or was already used. If you were charged, contact the organizer with your payment ID.';
    end if;
  end if;

  foreach v_key in array p_seat_keys loop
    v_section := public.seat_section(v_map, v_key);
    if v_section is null or v_section->>'ticketTypeId' <> v_ticket_type_id::text then
      raise exception 'Seat % is not part of this ticket', v_key;
    end if;
    select h.status, h.hold_token, h.held_until, (r.status in ('pending', 'confirmed')) as reg_active
    into v_row
    from public.event_seat_holds h
    left join public.registrations r on r.id = h.registration_id
    where h.event_id = p_event_id and h.seat_key = v_key
    for update of h;
    if found then
      if (v_row.status = 'booked' and coalesce(v_row.reg_active, false))
         or (v_row.status = 'held' and v_row.hold_token is distinct from p_hold_token and v_row.held_until > now()) then
        raise exception 'Sorry, one of your seats was just booked by someone else. Please choose other seats.';
      end if;
    end if;
  end loop;

  v_email := lower(btrim(p_person_data->>'email'));
  if v_email is null or v_email = '' then
    raise exception 'Email is required';
  end if;

  select id into v_person_id from public.people where workspace_id = v_event.workspace_id and email = v_email;
  if not found then
    insert into public.people (workspace_id, first_name, last_name, email, phone, organization, job_title)
    values (
      v_event.workspace_id,
      p_person_data->>'first_name',
      p_person_data->>'last_name',
      v_email,
      p_person_data->>'phone',
      p_person_data->>'organization',
      p_person_data->>'job_title'
    )
    returning id into v_person_id;
  end if;

  select id into v_event_person_id
  from public.event_people
  where event_id = p_event_id and person_id = v_person_id and person_type = 'attendee';
  if not found then
    insert into public.event_people (event_id, person_id, person_type, status)
    values (p_event_id, v_person_id, 'attendee', 'active')
    returning id into v_event_person_id;
  end if;

  -- A buyer may book seats as many times as they like: every booking makes new tickets for new
  -- seats only, and never hands back an earlier booking.

  v_base_metadata := jsonb_build_object(
    'ticket_type_name', v_ticket.name,
    'ticket_price_amount', v_ticket.price_amount,
    'ticket_currency', v_ticket.currency,
    'seat_count', v_count
  );
  if v_payment_id is not null then
    v_base_metadata := v_base_metadata || jsonb_build_object(
      'payment_provider', 'razorpay',
      'payment_order_id', p_person_data->>'payment_order_id',
      'payment_id', v_payment_ref
    );
  end if;

  foreach v_key in array p_seat_keys loop
    v_section := public.seat_section(v_map, v_key);
    v_parts := string_to_array(v_key, '-');
    v_label := (v_section->>'name') || ' · Row ' || public.seat_row_label(v_parts[2]::integer) || ' · Seat ' || (v_parts[3]::integer)::text;
    v_registration_number := public.generate_registration_number(p_event_id);

    insert into public.registrations (
      event_id, person_id, event_person_id, ticket_type_id, registration_number,
      status, confirmation_status, registered_at, confirmed_at, metadata
    ) values (
      p_event_id, v_person_id, v_event_person_id, v_ticket_type_id, v_registration_number,
      'confirmed', 'confirmed', now(), now(),
      v_base_metadata || jsonb_build_object(
        'seat_key', v_key,
        'seat_label', v_label,
        'seat_section', v_section->>'name',
        'seat_row', public.seat_row_label(v_parts[2]::integer),
        'seat_number', v_parts[3]::integer
      )
    )
    returning id into v_registration_id;

    insert into public.event_seat_holds (event_id, seat_key, ticket_type_id, status, hold_token, held_until, registration_id)
    values (p_event_id, v_key, v_ticket_type_id, 'booked', null, null, v_registration_id)
    on conflict (event_id, seat_key) do update
      set status = 'booked', hold_token = null, held_until = null,
          registration_id = excluded.registration_id, ticket_type_id = excluded.ticket_type_id;

    if v_first_registration is null then
      v_first_registration := v_registration_id;
    end if;

    v_payload := jsonb_build_object(
      'registrationId', v_registration_id,
      'registrationNumber', v_registration_number,
      'attendee', jsonb_build_object(
        'firstName', p_person_data->>'first_name',
        'lastName', p_person_data->>'last_name',
        'email', v_email,
        'phone', p_person_data->>'phone'
      )
    );
    for v_integration in
      select provider from public.event_integrations
      where event_id = p_event_id and is_active = true and provider <> 'email'
    loop
      insert into public.integration_jobs (event_id, registration_id, provider, event_type, payload, idempotency_key, next_attempt_at)
      values (
        p_event_id, v_registration_id, v_integration.provider, 'registration_confirmed', v_payload,
        p_event_id::text || ':' || v_registration_id::text || ':' || v_integration.provider || ':registration_confirmed',
        now()
      )
      on conflict (idempotency_key) do nothing;
    end loop;

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'registration_id', v_registration_id,
      'registration_number', v_registration_number,
      'seat_key', v_key,
      'seat_label', v_label
    ));
  end loop;

  if v_payment_id is not null then
    update public.ticket_payments
    set status = 'used', registration_id = v_first_registration, used_at = now()
    where id = v_payment_id;
  end if;

  -- Anything else this buyer was holding is let go.
  delete from public.event_seat_holds
  where event_id = p_event_id and hold_token = p_hold_token and status = 'held';

  return jsonb_build_object('success', true, 'registrations', v_out);
end;
$$;
