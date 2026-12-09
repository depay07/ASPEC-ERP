alter table public.orders add column extra_cost_items jsonb not null default '[]'::jsonb
    check (jsonb_typeof(extra_cost_items) = 'array');
