import type { Sql } from './client'

// Schema changes, applied in order once each. Add new ones at the end; never edit an applied one.
const MIGRATIONS: { version: number; name: string; sql: string }[] = [
  {
    version: 1,
    name: 'initial schema',
    sql: `
create table settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create table categories (
  id text primary key,
  label jsonb not null,
  emoji text not null default 'general',
  sort int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table modifiers (
  id text primary key,
  label jsonb not null,
  kitchen text not null,
  price numeric(10,2) check (price is null or price >= 0),
  kind text not null check (kind in ('remove', 'extra', 'drink')),
  sort int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table products (
  id text primary key,
  name text not null,
  local_name jsonb,
  category_id text not null references categories(id) on update cascade,
  image text not null default '',
  price numeric(10,2) not null check (price >= 0),
  sizes jsonb,
  meal jsonb,
  flavours jsonb,
  description jsonb not null,
  tags text[] not null default '{}',
  modifier_ids text[] not null default '{}',
  aliases text[] not null default '{}',
  kcal int,
  bundle text[],
  was_price numeric(10,2),
  meal_upcharge numeric(10,2) check (meal_upcharge is null or meal_upcharge >= 0),
  status text not null default 'available' check (status in ('available', 'unavailable', 'sold_out')),
  stock int check (stock is null or stock >= 0),
  sort int not null default 0,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index products_category_idx on products(category_id);

create table deals (
  id text primary key,
  name text not null,
  price numeric(10,2) not null check (price >= 0),
  image text not null,
  slots jsonb not null,
  demo boolean not null default false,
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create sequence order_number_seq start 101;

create table orders (
  id text primary key,
  number text not null,
  table_no text not null,
  session_id text not null,
  lines jsonb not null,
  note text,
  total numeric(10,2) not null,
  status text not null check (status in ('new', 'preparing', 'ready', 'completed', 'cancelled')),
  lang text not null,
  amendments jsonb not null default '[]',
  cancel_acknowledged boolean,
  payment jsonb,
  deals jsonb,
  checked jsonb not null default '[]',
  status_at jsonb not null default '{}',
  cancelled_by text,
  restocked boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index orders_session_idx on orders(session_id);
create index orders_created_idx on orders(created_at desc);
create index orders_active_idx on orders(status) where status in ('new', 'preparing', 'ready');

create table staff_calls (
  id text primary key,
  table_no text not null,
  session_id text,
  reason text,
  acknowledged boolean not null default false,
  ack_at timestamptz,
  created_at timestamptz not null default now()
);
create index staff_calls_created_idx on staff_calls(created_at desc);

create table stock_movements (
  id bigserial primary key,
  product_id text not null,
  delta int not null,
  stock_after int,
  reason text not null,
  order_id text,
  actor text,
  created_at timestamptz not null default now()
);
create index stock_movements_product_idx on stock_movements(product_id, created_at desc);

create table admin_users (
  id text primary key,
  email text not null unique,
  name text not null,
  password_hash text not null,
  role text not null default 'admin' check (role in ('admin')),
  token_version int not null default 1,
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);

create table images (
  id text primary key,
  mime text not null,
  data bytea not null,
  bytes int not null,
  created_at timestamptz not null default now()
);
`,
  },
  {
    version: 2,
    name: 'category icons instead of emoji',
    sql: `
alter table categories rename column emoji to icon;
update categories set icon = case icon
  when '🏷️' then 'deals' when '🏷' then 'deals'
  when '🍔' then 'burger'
  when '🍗' then 'chicken'
  when '🎈' then 'kids'
  when '🌅' then 'breakfast'
  when '🍟' then 'sides'
  when '🍦' then 'dessert'
  when '🥤' then 'drink'
  when '☕' then 'coffee'
  when '🍚' then 'rice'
  else icon end;
update categories set icon = 'general'
  where icon not in ('general', 'deals', 'burger', 'chicken', 'kids', 'breakfast', 'sides', 'dessert', 'drink', 'coffee', 'rice', 'salad', 'sandwich', 'pizza', 'fish', 'bakery');
alter table categories alter column icon set default 'general';
`,
  },
  {
    version: 3,
    name: 'order reference against duplicate orders on retry',
    sql: `
alter table orders add column client_ref text;
create unique index orders_client_ref_idx on orders(session_id, client_ref) where client_ref is not null;
`,
  },
]

export async function migrate(sql: Sql): Promise<number[]> {
  await sql`create table if not exists schema_migrations (version int primary key, name text not null, applied_at timestamptz not null default now())`
  const done = new Set((await sql<{ version: number }[]>`select version from schema_migrations`).map((r) => r.version))
  const applied: number[] = []
  for (const m of MIGRATIONS) {
    if (done.has(m.version)) continue
    await sql.begin(async (tx) => {
      // Two servers starting together: only one applies each migration.
      await tx`select pg_advisory_xact_lock(4207001)`
      const [already] = await tx`select 1 from schema_migrations where version = ${m.version}`
      if (already) return
      await tx.unsafe(m.sql)
      await tx`insert into schema_migrations (version, name) values (${m.version}, ${m.name})`
      applied.push(m.version)
    })
  }
  return applied
}
