begin;
create or replace function contract_private.prepare_notice() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  notice constant jsonb := jsonb_build_object(
    'version','3de-lgpd-v2',
         'title','Identificação do locatário, responsabilidade e proteção de dados (LGPD)',
     'paragraphs',jsonb_build_array(
      'O LOCADOR identificado neste contrato é o controlador dos dados pessoais. Para contratar, o LOCATÁRIO deve ter 18 anos completos na assinatura, informar sua data de nascimento e apresentar frente e verso de documento oficial com foto. Deixe visíveis nome, número do documento, foto e nascimento. Cubra informações desnecessárias, como filiação, dados de saúde e códigos de leitura. A conferência é visual, sem reconhecimento facial automatizado.',
      'O LOCATÁRIO deve zelar pelo imóvel e pelos bens durante a locação e comunicar prontamente qualquer incidente. Responderá pelos danos comprovados que lhe forem legalmente atribuíveis, inclusive em relação a atos dos convidados quando cabível. Cada ocorrência será apurada considerando os registros disponíveis e a manifestação das partes. A cópia do documento identifica o contratante e não comprova, por si só, a responsabilidade por danos.',
      'Usamos os dados cadastrais, de contato, reserva, pagamento, identificação e assinatura para preparar e executar a locação, verificar a identidade e a maioridade, prevenir divergências na identificação do responsável e apurar ocorrências. A assinatura, data, IP e navegador registram a contratação. Conforme cada finalidade, aplicam-se a execução do contrato, o cumprimento de obrigação legal ou regulatória e o exercício regular de direitos em processo (art. 7º, V, II e VI da Lei 13.709/2018, quando aplicáveis).',
      'O envio pendente expira em sete dias. Em caso de recusa, as fotos e a data de nascimento são removidas na decisão. Após aprovação, o locatário tem sete dias para assinar. Com sua assinatura, as fotos e o nascimento da ficha ficam disponíveis até o fim do 30º dia após o último dia da locação, considerando prorrogações registradas antes da expiração. Esse período permite conferir o imóvel, receber relatos e identificar o contratante em caso de dano ou divergência. O cancelamento encerra o acesso. Ao vencer o prazo, o sistema bloqueia a consulta e a rotina horária exclui os dados da base operacional. Cópias de segurança expiram conforme o ciclo do provedor.',
      'As imagens ficam em área privada, acessível somente à equipe autorizada. Não integram o PDF nem mensagens de WhatsApp. Registramos consultas e decisões com usuário, data e hora por até 365 dias para auditar o acesso e investigar uso indevido, com limpeza horária. O contrato, as assinaturas e os registros financeiros seguem os prazos necessários às obrigações legais e ao exercício de direitos, independentemente da exclusão das fotos.',
      'Prestadores de hospedagem, pagamento e comunicação tratam os dados necessários a cada serviço. Os dados poderão ser fornecidos a autoridades nas hipóteses legais. Para solicitar confirmação, acesso, correção, informações sobre compartilhamento, oposição ou, quando cabível, bloqueio e eliminação, contate o LOCADOR pelo endereço deste contrato ou WhatsApp do 3DEventos (62) 8487-6724. Poderemos confirmar a identidade do solicitante. Não envie fotos do documento por WhatsApp.'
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
  -- Manter a regra original enquanto a minuta antiga não for regenerada.
  if tg_op='UPDATE' and old.signing_notice->>'version'='3de-lgpd-v1'
     and new.html_content is not distinct from old.html_content then
    new.signing_notice:=old.signing_notice;
    new.document_hash:=old.document_hash;
    return new;
  end if;
  new.html_content:=regexp_replace(new.html_content,'<section data-3de-notice="3de-lgpd-v1">.*?</section>','','g');
  if nullif(btrim(new.html_content),'') is null then
    new.signing_notice := null;
    return new;
  end if;
  select '<section data-3de-notice="3de-lgpd-v2"><h2>' || (notice->>'title') || '</h2>' ||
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
-- As fotos aprovadas são separadas da fila de conferência. A v1 continua apagando na decisão.
create table contract_private.approved_files(
 contract_id uuid primary key references contract_private.identity_checks(contract_id) on delete cascade,
 submission_id uuid not null, front_photo bytea not null, back_photo bytea not null,
 deadline timestamptz not null
);
create index files_deadline on contract_private.approved_files(deadline);
create table contract_private.document_events(
 event_id bigint generated always as identity primary key,
 reservation_id uuid not null, contract_id uuid not null, submission_id uuid,
 happened_at timestamptz not null default clock_timestamp(), action text not null, actor_id uuid
);
create index events_by_booking on contract_private.document_events(reservation_id,happened_at desc);
create index events_by_date on contract_private.document_events(happened_at);
alter table contract_private.approved_files enable row level security;
alter table contract_private.document_events enable row level security;
revoke all on contract_private.approved_files,contract_private.document_events from public,anon,authenticated,service_role;

create function contract_private.log_action(cid uuid,sid uuid,what text,actor uuid)
returns void language sql security definer set search_path='' as $$
 insert into contract_private.document_events(reservation_id,contract_id,submission_id,action,actor_id)
 select reservation_id,cid,sid,what,actor from public.contracts where id=cid
$$;
create function contract_private.end_limit(first_day date,last_day date) returns timestamptz
language sql stable set search_path='' as $$
 select ((greatest(first_day,last_day)+31)::timestamp at time zone 'America/Sao_Paulo')
$$;

create function contract_private.track_identity() returns trigger
language plpgsql security definer set search_path='' as $$
declare rev text; lim timestamptz; cancelled boolean;
begin
 if tg_op='DELETE' then
   perform contract_private.log_action(old.contract_id,old.submission_id,'Ficha removida',null);
   return old;
 end if;
 select c.signing_notice->>'version',contract_private.end_limit(r.event_date,r.end_date),
   (c.status::text='cancelado' or r.status::text='cancelado')
 into rev,lim,cancelled from public.contracts c join public.reservations r on r.id=c.reservation_id where c.id=new.contract_id;
 if cancelled then raise exception 'Locação cancelada.'; end if;
 if new.state='pendente' then
   delete from contract_private.approved_files where contract_id=new.contract_id;
   perform contract_private.log_action(new.contract_id,new.submission_id,'Envio recebido',null);
 elsif new.state in ('aprovado','recusado') and old.state='pendente' then
   if new.state='aprovado' and rev='3de-lgpd-v2' then
     insert into contract_private.approved_files values(new.contract_id,new.submission_id,old.front_image,old.back_image,new.expires_at);
   end if;
   perform contract_private.log_action(new.contract_id,new.submission_id,case when new.state='aprovado' then 'Aprovado' else 'Recusado' end,new.reviewer_id);
 elsif new.state='assinado' and old.state='aprovado' then
   if rev='3de-lgpd-v2' then
     if lim is null or lim<=clock_timestamp() then raise exception 'Prazo da locação encerrado.'; end if;
     update contract_private.approved_files set deadline=lim where contract_id=new.contract_id and submission_id=new.submission_id and deadline>clock_timestamp();
     if not found then raise exception 'Conferência expirada. Reenvie os documentos.'; end if;
   end if;
   perform contract_private.log_action(new.contract_id,new.submission_id,'Locatário assinou',null);
 end if;
 return new;
end;
$$;
create trigger track_identity after insert or update or delete on contract_private.identity_checks
for each row execute function contract_private.track_identity();

create function contract_private.sync_dates() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='contracts' then
   if new.status::text='cancelado' then
    delete from contract_private.identity_checks i where i.contract_id=new.id and (i.state<>'assinado' or new.signing_notice->>'version'='3de-lgpd-v2');
   end if;
 elsif new.status::text='cancelado' then
   delete from contract_private.identity_checks i using public.contracts c where i.contract_id=c.id and c.reservation_id=new.id and (i.state<>'assinado' or c.signing_notice->>'version'='3de-lgpd-v2');
 elsif (new.event_date,new.end_date) is distinct from (old.event_date,old.end_date) then
   update contract_private.approved_files f set deadline=contract_private.end_limit(new.event_date,new.end_date)
    from public.contracts c join contract_private.identity_checks i on i.contract_id=c.id
    where f.contract_id=c.id and c.reservation_id=new.id and i.state='assinado' and f.deadline>clock_timestamp();
 end if;
 return new;
end;
$$;
create trigger contract_cancel_documents after update of status on public.contracts for each row execute function contract_private.sync_dates();
create trigger reservation_sync_documents after update of status,event_date,end_date on public.reservations for each row execute function contract_private.sync_dates();

create function contract_private.purge_documents() returns void language plpgsql security definer set search_path='' as $$
begin
 delete from contract_private.identity_checks i
 where i.expires_at<=now() or (i.state='assinado' and exists
  (select 1 from contract_private.approved_files f where f.contract_id=i.contract_id and f.submission_id=i.submission_id and f.deadline<=now()));
 delete from contract_private.document_events where happened_at<=now()-interval '365 days';
end;
$$;
create or replace function public.read_contract_identity(p_contract_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare i contract_private.identity_checks;
begin
  perform contract_private.require_reviewer(auth.uid());
  select * into i from contract_private.identity_checks
    where contract_id=p_contract_id and (expires_at is null or expires_at>clock_timestamp())
      and not exists(select 1 from contract_private.approved_files f where f.contract_id=p_contract_id and f.deadline<=clock_timestamp());
  if i.contract_id is null then raise exception 'Nenhuma conferência disponível para este contrato.'; end if;
  perform contract_private.log_action(i.contract_id,i.submission_id,
    case when i.state='pendente' then 'Fotos abertas para conferência' else 'Ficha consultada' end,auth.uid());
  return jsonb_build_object('state',i.state,'submission_id',i.submission_id,'name',i.customer_name,'document',i.customer_document,
    'birth_date',i.birth_date,'front',replace(encode(i.front_image,'base64'),chr(10),''),
    'back',replace(encode(i.back_image,'base64'),chr(10),''));
end;
$$;
create function public.reservation_documents(p_reservation_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb; history jsonb;
begin
 perform contract_private.require_reviewer(auth.uid());
 if not exists(select 1 from public.reservations where id=p_reservation_id) then raise exception 'Reserva não encontrada.'; end if;
 insert into contract_private.document_events(reservation_id,contract_id,action,actor_id)
 select p_reservation_id,c.id,'Consulta da reserva',auth.uid() from public.contracts c where c.reservation_id=p_reservation_id
 order by c.version desc,c.created_at desc,c.id desc limit 1;
 select coalesce(jsonb_agg(jsonb_build_object(
  'id',c.id,'version',c.version,'notice',c.signing_notice->>'version',
  'state',i.state,'birth',i.birth_date,'name',i.customer_name,
  'age',extract(year from age((now() at time zone 'America/Sao_Paulo')::date,i.birth_date)),
  'reviewed',i.reviewed_at,'reviewer',coalesce(u.email,i.reviewer_id::text),
  'deadline',coalesce(f.deadline,i.expires_at),'available',f.contract_id is not null,
  'submission',i.submission_id
 ) order by c.version desc,c.created_at desc),'[]'::jsonb) into result
 from public.contracts c left join contract_private.identity_checks i on i.contract_id=c.id
  and (i.expires_at is null or i.expires_at>clock_timestamp())
  and not exists(select 1 from contract_private.approved_files a where a.contract_id=i.contract_id and a.deadline<=clock_timestamp())
 left join contract_private.approved_files f on f.contract_id=i.contract_id and f.submission_id=i.submission_id and f.deadline>clock_timestamp()
 left join auth.users u on u.id=i.reviewer_id where c.reservation_id=p_reservation_id;
 select coalesce(jsonb_agg(jsonb_build_object('at',e.happened_at,'action',e.action,'actor',coalesce(u.email,e.actor_id::text),
 'version',c.version,'ref',left(e.submission_id::text,8)) order by e.event_id desc),'[]'::jsonb)
 into history from contract_private.document_events e left join auth.users u on u.id=e.actor_id
 left join public.contracts c on c.id=e.contract_id
 where e.reservation_id=p_reservation_id and e.happened_at>now()-interval '365 days';
 return jsonb_build_object('items',result,'events',history);
end;
$$;

create function public.open_approved_document(p_reservation_id uuid,p_contract_id uuid,p_submission_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 perform contract_private.require_reviewer(auth.uid());
 select jsonb_build_object('front',replace(encode(f.front_photo,'base64'),chr(10),''),
 'back',replace(encode(f.back_photo,'base64'),chr(10),''),'deadline',f.deadline) into result
 from contract_private.approved_files f join contract_private.identity_checks i on i.contract_id=f.contract_id and i.submission_id=f.submission_id
 join public.contracts c on c.id=i.contract_id join public.reservations r on c.reservation_id=r.id
 where r.id=p_reservation_id and c.id=p_contract_id and f.submission_id=p_submission_id
 and f.deadline>clock_timestamp() and i.state in ('aprovado','assinado') and c.document_hash=i.document_hash
 and c.status::text<>'cancelado' and r.status::text<>'cancelado' for share of f;
 if result is null then raise exception 'Documento indisponível ou prazo encerrado.'; end if;
 perform contract_private.log_action(p_contract_id,p_submission_id,'Fotos aprovadas consultadas',auth.uid());
 return result;
end;
$$;
revoke all on function contract_private.log_action(uuid,uuid,text,uuid),contract_private.end_limit(date,date),contract_private.track_identity(),contract_private.sync_dates(),contract_private.purge_documents() from public,anon,authenticated,service_role;
revoke all on function public.reservation_documents(uuid),public.open_approved_document(uuid,uuid,uuid),public.read_contract_identity(uuid) from public,anon,service_role;
grant execute on function public.reservation_documents(uuid),public.open_approved_document(uuid,uuid,uuid),public.read_contract_identity(uuid) to authenticated;
-- Reutiliza o agendamento da migração anterior, sob o mesmo proprietário.
select cron.schedule('3dreservas-limpar-conferencias','15 * * * *',$job$select contract_private.purge_documents()$job$);
notify pgrst,'reload schema';
commit;
