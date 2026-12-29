-- 3DReservas / Supabase. Executar inteiro no SQL Editor após as migrações do projeto.
begin;

create schema if not exists contract_private;
revoke all on schema contract_private from public, anon, authenticated;
create table if not exists contract_private.reviewers (
  user_id uuid primary key references auth.users(id) on delete cascade
);
create table if not exists contract_private.identity_checks (
  contract_id uuid primary key references public.contracts(id) on delete cascade,
  submission_id uuid not null default gen_random_uuid(),
  document_hash text not null,
  customer_name text not null,
  customer_document text,
  birth_date date,
  front_image bytea,
  back_image bytea,
  state text not null check (state in ('pendente','aprovado','recusado','assinado')),
  submitted_at timestamptz not null default now(),
  expires_at timestamptz,
  reviewed_at timestamptz,
  reviewer_id uuid,
  check ((state = 'pendente') = (front_image is not null)),
  check ((state = 'pendente') = (back_image is not null)),
  check ((state = 'recusado') = (birth_date is null)),
  check ((state = 'assinado') = (expires_at is null)),
  check (octet_length(front_image) between 100 and 786432),
  check (octet_length(back_image) between 100 and 786432)
);
revoke all on all tables in schema contract_private from public, anon, authenticated;
alter table contract_private.reviewers enable row level security;
alter table contract_private.identity_checks enable row level security;
create index if not exists contract_identity_expiration on contract_private.identity_checks(expires_at)
  where expires_at is not null;

-- A cláusula fica no contrato e no HTML que recebe o hash. As fotos e o nascimento ficam fora deles.
alter table public.contracts add column if not exists signing_notice jsonb;
create or replace function contract_private.prepare_notice() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  notice constant jsonb := jsonb_build_object(
    'version','3de-lgpd-v1',
    'title','Maioridade e proteção dos dados pessoais',
    'paragraphs',jsonb_build_array(
      'O 3DEventos aceita como locatária pessoa com 18 anos completos na data da assinatura. A pessoa indicada na reserva deverá informar sua data de nascimento e apresentar, nesta página, frente e verso de documento oficial de identificação com foto. A equipe conferirá nome e nascimento antes de liberar a assinatura.',
      'O LOCADOR identificado neste contrato é o controlador dos dados. Utiliza os dados cadastrais, de contato, da reserva e do pagamento para atender ao pedido e executar a locação. Trata o nascimento e as imagens do documento para verificar quem contrata e sua maioridade. A assinatura, a data, o IP e os dados do navegador servem ao registro da contratação. Aplicam-se, conforme a finalidade, a execução do contrato, o cumprimento de obrigações legais e o exercício regular de direitos (art. 7º, II, V e VI, da Lei 13.709/2018).',
      'Somente a equipe autorizada pode consultar as fotos para a conferência. As fotos são removidas da base operacional ao aprovar ou recusar o documento. Envios sem decisão expiram em sete dias e são removidos na limpeza diária. Cópias de segurança seguem seu ciclo de expiração. O registro da conferência, a data de nascimento confirmada e o contrato podem ser conservados durante a locação e pelo tempo necessário ao cumprimento de obrigações legais ou ao exercício de direitos.',
      'Os dados necessários à hospedagem do sistema, aos pagamentos e às comunicações da reserva podem ser tratados pelos respectivos prestadores, de acordo com a finalidade de cada serviço. As fotos do documento não integram o PDF, as mensagens de WhatsApp ou a divulgação do espaço.',
      'O titular pode solicitar ao LOCADOR confirmação do tratamento, acesso, correção, informações sobre compartilhamento e, nas hipóteses legais, eliminação ou bloqueio. Use o WhatsApp de atendimento do 3DEventos, (62) 8487-6724, ou o endereço do LOCADOR indicado neste contrato. A identificação do solicitante poderá ser confirmada para proteger seus dados.'
    )
  );
  block text;
begin
  if tg_op = 'UPDATE' then
    if old.status::text = 'assinado' or old.signed_at is not null or exists
        (select 1 from public.signatures s where s.contract_id = old.id) then
      if (new.html_content, new.document_hash, new.signing_notice, new.contract_terms_json,
          new.lessor_name, new.lessor_document, new.lessor_address, new.forum_city, new.template_key, new.version, new.reservation_id)
         is distinct from
         (old.html_content, old.document_hash, old.signing_notice, old.contract_terms_json,
          old.lessor_name, old.lessor_document, old.lessor_address, old.forum_city, old.template_key, old.version, old.reservation_id)
         or (old.status::text = 'assinado' and new.status::text not in ('assinado','cancelado')) then
        raise exception 'Contrato já assinado. Para alterar seu conteúdo, gere um aditivo.';
      end if;
      return new;
    end if;
  end if;
  if nullif(btrim(new.html_content),'') is null then
    new.signing_notice := null;
    return new;
  end if;
  select '<section data-3de-notice="3de-lgpd-v1"><h2>' || (notice->>'title') || '</h2>' ||
    string_agg('<p>' || p.body || '</p>', '' order by p.n) || '</section>'
    into block from jsonb_array_elements_text(notice->'paragraphs') with ordinality as p(body,n);
  if strpos(new.html_content, block) = 0 then
    if new.html_content ~* '</article>\s*$' then
      new.html_content := regexp_replace(new.html_content, '</article>\s*$', block || '</article>', 'i');
    else
      new.html_content := new.html_content || block;
    end if;
  end if;
  new.signing_notice := notice;
  new.document_hash := encode(sha256(convert_to(new.html_content,'UTF8')), 'hex');
  if tg_op = 'UPDATE' and new.document_hash is distinct from old.document_hash then
    new.file_path := null;
    new.final_file_path := null;
    delete from contract_private.identity_checks where contract_id = old.id and state <> 'assinado';
  end if;
  return new;
end;
$$;
drop trigger if exists prepare_contract_signing_notice on public.contracts;
create trigger prepare_contract_signing_notice before insert or update on public.contracts
for each row execute function contract_private.prepare_notice();

-- Atualiza apenas minutas já geradas e sem nenhuma assinatura. A página permite imprimir a versão atual.
update public.contracts c set html_content = c.html_content
where c.signing_notice is null and nullif(btrim(c.html_content),'') is not null
  and c.status::text not in ('assinado','cancelado') and c.signed_at is null
  and not exists (select 1 from public.signatures s where s.contract_id=c.id);

-- O token de assinatura pertence à versão para a qual foi emitido.
alter table public.secure_links add column if not exists signing_contract_id uuid
  references public.contracts(id) on delete cascade;
update public.secure_links l set signing_contract_id = (
  select c.id from public.contracts c where c.reservation_id=l.reservation_id
  order by c.version desc, c.created_at desc, c.id desc limit 1
) where l.type::text='contract_sign' and l.signing_contract_id is null;
create or replace function contract_private.bind_sign_link() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.type::text='contract_sign' then
    select c.id into new.signing_contract_id from public.contracts c where c.reservation_id=new.reservation_id
      order by c.version desc, c.created_at desc, c.id desc limit 1;
    if new.signing_contract_id is null then raise exception 'Gere o contrato antes do link de assinatura.'; end if;
  end if;
  return new;
end;
$$;
drop trigger if exists bind_contract_sign_link on public.secure_links;
create trigger bind_contract_sign_link before insert on public.secure_links
for each row execute function contract_private.bind_sign_link();

create or replace function contract_private.is_adult(d date) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(isfinite(d) and d >= date '0001-01-01' and d <=
    (((now() at time zone 'America/Sao_Paulo')::date - interval '18 years')::date), false);
$$;

-- As operações públicas recebem o token de assinatura, o contrato e o hash exibido ao cliente.
create or replace function contract_private.open_for_signing(t text, cid uuid, h text, allow_retry boolean default false)
returns public.contracts language plpgsql security definer set search_path = '' as $$
declare c public.contracts; l public.secure_links; reservation_state text; latest uuid;
begin
  select * into c from public.contracts where id=cid for update;
  select * into l from public.secure_links where token::text=t and type::text='contract_sign'
    and reservation_id=c.reservation_id and signing_contract_id=c.id
    and revoked_at is null and expires_at > clock_timestamp() for update;
  if l.id is null then raise exception 'Link de assinatura inválido ou expirado. Solicite o link atual ao espaço.'; end if;
  select id into latest from public.contracts where reservation_id=c.reservation_id order by version desc, created_at desc, id desc limit 1;
  if latest is distinct from c.id or h is null or c.document_hash is distinct from h then
    raise exception 'O contrato foi atualizado. Abra o link da versão atual.';
  end if;
  if allow_retry and exists (select 1 from public.signatures where contract_id=c.id and signer_role::text='client') then return c; end if;
  if c.signing_notice is null or c.status::text<>'liberado_assinatura' or l.used_at is not null
     or exists (select 1 from public.signatures where contract_id=c.id and signer_role::text='client') then
    raise exception 'Este contrato não está disponível para uma nova assinatura.';
  end if;
  select status::text into reservation_state from public.reservations where id=c.reservation_id for share;
  if reservation_state='cancelado' or (reservation_state is distinct from 'reservado' and not exists (
    select 1 from public.payment_orders where reservation_id=c.reservation_id and status::text in ('paid','approved')
  )) then raise exception 'A reserva precisa estar ativa, com o pagamento confirmado.'; end if;
  return c;
end;
$$;
create or replace function public.contract_identity_status(p_token text,p_contract_id uuid,p_hash text)
returns text language plpgsql security definer set search_path = '' as $$
declare c public.contracts; result text;
begin
  c := contract_private.open_for_signing(p_token,p_contract_id,p_hash,true);
  if exists (select 1 from public.signatures where contract_id=c.id and signer_role::text='client') then return 'assinado'; end if;
  select i.state into result from contract_private.identity_checks i join public.reservations r on r.id=c.reservation_id
    where i.contract_id=c.id and i.document_hash=c.document_hash and i.expires_at>clock_timestamp()
      and (i.customer_name,i.customer_document) is not distinct from (r.customer_name,r.customer_document);
  return coalesce(result,'novo');
end;
$$;

create or replace function contract_private.read_jpeg(photo text) returns bytea
language plpgsql immutable set search_path = '' as $$
declare img bytea;
begin
  if photo is null or length(photo) not between 136 and 1048576 or photo !~ '^[A-Za-z0-9+/]+={0,2}$' then
    raise exception 'Envie frente e verso como fotos JPEG de até 768 KiB após a conversão.';
  end if;
  img := decode(photo,'base64');
  if octet_length(img) not between 100 and 786432 or substr(img,1,3)<>decode('ffd8ff','hex')
    or substr(img,octet_length(img)-1,2)<>decode('ffd9','hex') then raise exception 'Imagem JPEG inválida.'; end if;
  return img;
end;
$$;

create or replace function public.submit_contract_identity(p_token text,p_contract_id uuid,p_hash text,
  p_birth_date date,p_front text,p_back text,p_notice_version text)
returns text language plpgsql security definer set search_path = '' as $$
declare c public.contracts; r public.reservations; old_check contract_private.identity_checks; front bytea; back bytea;
begin
  c := contract_private.open_for_signing(p_token,p_contract_id,p_hash);
  if p_notice_version is distinct from (c.signing_notice->>'version') then raise exception 'Leia o aviso de privacidade atual antes do envio.'; end if;
  if not contract_private.is_adult(p_birth_date) then raise exception 'O locatário deve ter 18 anos completos.'; end if;
  select * into r from public.reservations where id=c.reservation_id;
  select * into old_check from contract_private.identity_checks where contract_id=c.id for update;
  if old_check.expires_at>clock_timestamp() and old_check.state in ('pendente','aprovado')
    and old_check.document_hash=c.document_hash
    and (old_check.customer_name,old_check.customer_document) is not distinct from (r.customer_name,r.customer_document)
    then return old_check.state; end if;
  front := contract_private.read_jpeg(p_front);
  back := contract_private.read_jpeg(p_back);
  if front=back then raise exception 'Envie uma foto diferente para cada lado do documento.'; end if;
  insert into contract_private.identity_checks(contract_id,document_hash,customer_name,customer_document,birth_date,
    front_image,back_image,state,expires_at)
    values(c.id,c.document_hash,r.customer_name,r.customer_document,p_birth_date,front,back,'pendente',now()+interval '7 days')
    on conflict(contract_id) do update set submission_id=excluded.submission_id, document_hash=excluded.document_hash,
      customer_name=excluded.customer_name,customer_document=excluded.customer_document,birth_date=excluded.birth_date,
      front_image=excluded.front_image,back_image=excluded.back_image,state='pendente',submitted_at=now(),
      reviewed_at=null,reviewer_id=null,expires_at=excluded.expires_at;
  return 'pendente';
end;
$$;

create or replace function contract_private.require_reviewer(uid uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists(select 1 from contract_private.reviewers where user_id=uid) then
    raise exception 'Sua conta não está autorizada a conferir documentos.' using errcode='42501';
  end if;
end;
$$;
create or replace function public.list_pending_contract_identities()
returns table(contract_id uuid,customer_name text,submitted_at timestamptz) language plpgsql security definer set search_path = '' as $$
begin
  perform contract_private.require_reviewer(auth.uid());
  return query select i.contract_id,i.customer_name,i.submitted_at from contract_private.identity_checks i
    where i.state='pendente' and i.expires_at>now() order by i.submitted_at;
end;
$$;
create or replace function public.read_contract_identity(p_contract_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare i contract_private.identity_checks;
begin
  perform contract_private.require_reviewer(auth.uid());
  select * into i from contract_private.identity_checks
    where contract_id=p_contract_id and (expires_at is null or expires_at>now());
  if i.contract_id is null then raise exception 'Nenhuma conferência disponível para este contrato.'; end if;
  return jsonb_build_object('state',i.state,'submission_id',i.submission_id,'name',i.customer_name,'document',i.customer_document,
    'birth_date',i.birth_date,'front',replace(encode(i.front_image,'base64'),chr(10),''),
    'back',replace(encode(i.back_image,'base64'),chr(10),''));
end;
$$;
create or replace function public.review_contract_identity(p_contract_id uuid,p_submission_id uuid,p_approve boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare i contract_private.identity_checks; c public.contracts; r public.reservations;
begin
  perform contract_private.require_reviewer(auth.uid());
  select * into c from public.contracts where id=p_contract_id for update;
  select * into r from public.reservations where id=c.reservation_id for share;
  select * into i from contract_private.identity_checks where contract_id=c.id and submission_id=p_submission_id for update;
  if (p_approve and i.state in ('aprovado','assinado')) or (not p_approve and i.state='recusado') then
    return;
  end if;
  if i.contract_id is null or i.state<>'pendente' or i.expires_at<=clock_timestamp() or p_approve is null then
    raise exception 'Este envio mudou ou expirou. Atualize a lista.'; end if;
  if p_approve and (not contract_private.is_adult(i.birth_date) or c.document_hash is distinct from i.document_hash
      or (i.customer_name,i.customer_document) is distinct from (r.customer_name,r.customer_document)
      or c.status::text<>'liberado_assinatura' or r.status::text='cancelado') then
    raise exception 'Cadastro ou contrato divergente. Recuse este envio e peça nova conferência.'; end if;
  update contract_private.identity_checks set state=case when p_approve then 'aprovado' else 'recusado' end,
    birth_date=case when p_approve then birth_date end, front_image=null,back_image=null,
    reviewer_id=auth.uid(),reviewed_at=now(),expires_at=now()+interval '7 days' where contract_id=c.id;
end;
$$;

-- Escrita exclusiva pela transação que valida a assinatura. Também fecha o caminho da função anterior no rollout.
revoke insert,update,delete,truncate on public.signatures from public, anon, authenticated;
create or replace function contract_private.guard_signature() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op<>'INSERT' or current_setting('app.checked_signature',true) is distinct from new.contract_id::text then
    raise exception 'A assinatura precisa ser registrada pelo fluxo de assinatura verificada.';
  end if;
  return new;
end;
$$;
drop trigger if exists guard_checked_signature on public.signatures;
create trigger guard_checked_signature before insert or update on public.signatures
for each row execute function contract_private.guard_signature();

create or replace function public.record_checked_signature(
  p_contract_id uuid,p_token text,p_hash text,p_notice_version text,p_admin_id uuid,p_name text,
  p_document text,p_image text,p_ip text,p_agent text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.contracts; r public.reservations; i contract_private.identity_checks; s public.signatures;
  who public.signer_role; sign_name text; sign_doc text;
begin
  if p_token is not null and p_admin_id is null then
    who := 'client'; c := contract_private.open_for_signing(p_token,p_contract_id,p_hash,true);
  elsif p_token is null and p_admin_id is not null then
    who := 'admin'; perform contract_private.require_reviewer(p_admin_id);
    select * into c from public.contracts where id=p_contract_id for update;
    if c.id is null then raise exception 'Contrato não encontrado.'; end if;
  else raise exception 'Credenciais de assinatura inválidas.'; end if;

  select * into s from public.signatures where contract_id=c.id and signer_role=who;
  if s.id is not null then return to_jsonb(s); end if;
  select * into r from public.reservations where id=c.reservation_id for share;
  if r.status::text='cancelado' or c.status::text in ('assinado','cancelado') then raise exception 'Contrato encerrado.'; end if;
  if who='client' then
    select * into i from contract_private.identity_checks where contract_id=c.id for update;
    if i.state is distinct from 'aprovado' or i.expires_at<=clock_timestamp() or not contract_private.is_adult(i.birth_date)
      or (i.customer_name,i.customer_document,i.document_hash) is distinct from (r.customer_name,r.customer_document,c.document_hash)
      then raise exception 'A assinatura depende da conferência do documento de um locatário maior de idade.'; end if;
    if p_notice_version is null or p_notice_version is distinct from (c.signing_notice->>'version') then
      raise exception 'Confirme a leitura do contrato atual.'; end if;
    if p_image is null or length(p_image)>750000 or p_image !~ '^data:image/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$' then
      raise exception 'Desenhe sua assinatura no quadro.'; end if;
    sign_name := i.customer_name; sign_doc := i.customer_document;
    update contract_private.identity_checks set state='assinado',expires_at=null where contract_id=c.id;
    update public.secure_links set used_at=now() where token::text=p_token;
  else
    if not exists (select 1 from public.signatures where contract_id=c.id and signer_role::text='client') then
      raise exception 'O locatário precisa assinar primeiro.'; end if;
    sign_name := nullif(btrim(p_name),''); sign_doc := p_document;
    if sign_name is null then raise exception 'Nome do locador obrigatório.'; end if;
  end if;
  perform set_config('app.checked_signature',c.id::text,true);
  insert into public.signatures(contract_id,signer_role,signer_name,signer_document,signed_at,ip_address,user_agent,evidence_json,document_hash)
    values(c.id,who,sign_name,sign_doc,now(),left(p_ip,100),left(p_agent,500),
      jsonb_strip_nulls(jsonb_build_object('method',case when p_image is null then 'typed_name' else 'drawn_signature' end,
        'source',case when who='admin' then 'panel' else 'secure_link' end,'signature_data_url',p_image,
        'notice_version',case when who='client' then p_notice_version end)),c.document_hash) returning * into s;
  if who='admin' then
    update public.contracts set status='assinado',signed_at=now(),final_file_path=null,updated_at=now() where id=c.id;
  end if;
  return to_jsonb(s);
end;
$$;

revoke all on all functions in schema contract_private from public, anon, authenticated;
revoke all on function public.contract_identity_status(text,uuid,text),
  public.submit_contract_identity(text,uuid,text,date,text,text,text),
  public.list_pending_contract_identities(),public.read_contract_identity(uuid),public.review_contract_identity(uuid,uuid,boolean),
  public.record_checked_signature(uuid,text,text,text,uuid,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.contract_identity_status(text,uuid,text),
  public.submit_contract_identity(text,uuid,text,date,text,text,text) to anon, authenticated;
grant execute on function public.list_pending_contract_identities(),public.read_contract_identity(uuid),
  public.review_contract_identity(uuid,uuid,boolean) to authenticated;
grant execute on function public.record_checked_signature(uuid,text,text,text,uuid,text,text,text,text,text) to service_role;

-- Os links de consulta mostram o contrato permitido sem revelar outros tokens ou a ficha de identidade.
-- Edições anteriores usavam retorno json ou outro parâmetro uuid. A substituição é transacional.
drop function if exists public.get_public_reservation_lookup(uuid);
drop function if exists public.get_public_reservation_lookup(text);
create function public.get_public_reservation_lookup(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.reservations; c public.contracts; l public.secure_links; purpose text;
begin
  select * into l from public.secure_links where token::text=p_token and revoked_at is null and expires_at>now();
  if l.id is not null then
    select * into r from public.reservations where id=l.reservation_id;
    purpose := l.type::text;
  else
    select * into r from public.reservations where public_link_token::text=p_token;
    purpose := 'public_token';
  end if;
  if r.id is null then return null; end if;
  if purpose in ('contract_sign','contract_view','status','public_token') then
    select * into c from public.contracts where reservation_id=r.id
      and (purpose<>'contract_sign' or id=l.signing_contract_id)
      order by version desc,created_at desc,id desc limit 1;
  end if;
  return jsonb_build_object('link_type',purpose,
    'reservation',to_jsonb(r)-'public_link_token',
    'contract',case when c.id is not null then to_jsonb(c) end,
    'payments',coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at desc) from public.payments p where p.reservation_id=r.id),'[]'::jsonb),
    'paymentOrders',coalesce((select jsonb_agg(to_jsonb(p) order by p.created_at desc) from public.payment_orders p where p.reservation_id=r.id),'[]'::jsonb),
    'activePaymentOrder',(select to_jsonb(p) from public.payment_orders p where p.reservation_id=r.id and p.status::text='pending' and p.expires_at>now() order by p.created_at desc limit 1),
    'signatures',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'contract_id',s.contract_id,'signer_role',s.signer_role,
      'signer_name',s.signer_name,'signed_at',s.signed_at,'evidence_json',jsonb_build_object('signature_data_url',s.evidence_json->>'signature_data_url'))
      order by s.signed_at) from public.signatures s where s.contract_id=c.id),'[]'::jsonb),
    'addendums',coalesce((select jsonb_agg(to_jsonb(a) order by a.created_at desc) from public.reservation_addendums a where a.reservation_id=r.id),'[]'::jsonb)
  );
end;
$$;
revoke all on function public.get_public_reservation_lookup(text) from public;
grant execute on function public.get_public_reservation_lookup(text) to anon,authenticated;

-- Apenas as contas indicadas pelo proprietário podem consultar as tabelas com contratos e links do painel.
create or replace function public.is_contract_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from contract_private.reviewers where user_id=auth.uid());
$$;
revoke all on function public.is_contract_staff() from public;
grant execute on function public.is_contract_staff() to anon,authenticated;
do $$
declare tab text;
begin
  foreach tab in array array['reservations','contracts','signatures','secure_links','whatsapp_messages','reservation_addendums'] loop
    execute format('alter table public.%I enable row level security',tab);
    execute format('drop policy if exists contract_staff_only on public.%I',tab);
    execute format('create policy contract_staff_only on public.%I as restrictive for all to anon,authenticated
      using ((select public.is_contract_staff())) with check ((select public.is_contract_staff()))',tab);
  end loop;
end;
$$;

-- PDFs também passam a ser entregues por tempo limitado, após conferir o vínculo com a reserva.
insert into storage.buckets (id,name,public) values ('contracts','contracts',false)
on conflict (id) do update set public=false;
drop policy if exists "public can read contracts bucket objects" on storage.objects;
drop policy if exists "authenticated can manage contracts bucket" on storage.objects;
drop policy if exists "contratos somente via entrega autorizada" on storage.objects;
create policy "contratos somente via entrega autorizada" on storage.objects as restrictive
for all to anon,authenticated using (bucket_id<>'contracts') with check(bucket_id<>'contracts');

create or replace function public.resolve_contract_pdf(p_contract_id uuid,p_token text,p_admin_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare c public.contracts;
begin
  select * into c from public.contracts where id=p_contract_id;
  if p_token is null then
    perform contract_private.require_reviewer(p_admin_id);
  elsif p_admin_id is not null or not (
    exists(select 1 from public.reservations where id=c.reservation_id and public_link_token::text=p_token)
    or exists(select 1 from public.secure_links l where l.reservation_id=c.reservation_id and l.token::text=p_token
      and l.revoked_at is null and l.expires_at>clock_timestamp()
      and (l.type::text in ('status','contract_view') or (l.type::text='contract_sign' and l.signing_contract_id=c.id)))
  ) then raise exception 'Link de consulta inválido ou expirado.' using errcode='42501'; end if;
  return coalesce(c.final_file_path,c.file_path);
end;
$$;
revoke all on function public.resolve_contract_pdf(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.resolve_contract_pdf(uuid,text,uuid) to service_role;

create extension if not exists pg_cron;
select cron.schedule('3dreservas-limpar-conferencias','15 6 * * *',
  $job$delete from contract_private.identity_checks where expires_at<=now() and state<>'assinado'$job$);
notify pgrst, 'reload schema';
commit;
