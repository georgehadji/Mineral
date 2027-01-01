-- migrate:up

-- A CIK is looked up in its ten-digit form, and the first seeds stored two of
-- them (Ramaco and Ucore) without the leading zeros, where no lookup finds
-- them. The database now refuses any other form.
--
-- Two rows that pad to one number are two companies claiming one registrant.
-- Which of them is right is a decision about their facts, so this stops and
-- names both.
do $$
declare
  clash record;
begin
  select lpad(ci.value, 10, '0') as cik, string_agg(c.legal_name, ' and ' order by c.legal_name) as names
    into clash
    from core.company_identifiers ci
    join core.companies c on c.id = ci.company_id
   where ci.id_type = 'cik' and ci.value ~ '^[0-9]{1,10}$'
   group by 1
  having count(*) > 1
   limit 1;
  if found then
    raise exception 'CIK % belongs to both %. Merge or correct them, then migrate again.', clash.cik, clash.names;
  end if;
end $$;

update core.company_identifiers
   set value = lpad(value, 10, '0')
 where id_type = 'cik' and value ~ '^[0-9]{1,9}$';

alter table core.company_identifiers
  add constraint company_identifiers_cik_canonical
    check (id_type <> 'cik' or value ~ '^[0-9]{10}$');

-- migrate:down

-- The padding stays: it is the same number, written the way it is looked up.
alter table core.company_identifiers drop constraint company_identifiers_cik_canonical;
