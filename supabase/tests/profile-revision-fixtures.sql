insert into auth.users (id)
values ('00000000-0000-4000-8000-000000000001'),
       ('00000000-0000-4000-8000-000000000002'),
       ('00000000-0000-4000-8000-000000000003');

insert into autofill.profiles (user_id, basics)
values
  ('00000000-0000-4000-8000-000000000001', '{
    "fullName": "Maya Rao", "email": "maya@example.test", "phone": "",
    "addresses": [{"label": "Work", "value": "22 Lake Road"}]
  }'),
  ('00000000-0000-4000-8000-000000000002', '{
    "fullName": "", "email": "", "phone": "", "addresses": []
  }');

insert into autofill.documents (id, user_id, object_key, file_name, size_bytes, content_type, status)
values ('00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000001',
        'fixture/source.pdf', 'source.pdf', 660, 'application/pdf', 'ready');

insert into autofill.ingestion_jobs (id, user_id, document_id, idempotency_key, status, result)
values ('00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000001',
        '00000000-0000-4000-8000-000000000010', '00000000-0000-4000-8000-000000000012',
        'complete', '{"kind":"fixture","field":"Full name","value":"Sam Example"}');
