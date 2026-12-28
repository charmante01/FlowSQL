/** Deterministic built-in scenarios and operator metadata for FlowSQL v2.0. */
import type { Kind, Row, Step, Tables } from './core.ts'

export const categories = ['Electronics', 'Apparel', 'Home', 'Beauty', 'Sports', 'Books']

export type Scenario = {
  id: string
  title: string
  tagline: string
  defaultSelected: string
  fold?: { hiddenIds: string[]; shiftId: string; shiftX: number; bridgeTarget: string; bridgeFrom: string; bridgeTo: string; expandLabel: string }
  tables: () => Tables
  steps: () => Step[]
}

export const labels: Record<Kind, string> = {
  source: 'Source',
  filter: 'Filter',
  join: 'Join',
  dedup: 'Deduplicate',
  aggregate: 'Aggregate',
  select: 'Select Columns',
  derive: 'Derive Column',
  sort: 'Sort & Limit',
  union: 'Union',
  sql: 'Custom SQL',
  chart: 'Chart',
}

export const kindGroups: Array<{ title: string; kinds: Kind[] }> = [
  { title: 'Input', kinds: ['source'] },
  { title: 'Transform', kinds: ['filter', 'select', 'derive', 'dedup', 'sort'] },
  { title: 'Combine & Model', kinds: ['join', 'aggregate', 'union', 'sql'] },
  { title: 'Visualize', kinds: ['chart'] },
]

export function sample(): Tables {
  const orders: Row[] = []
  const customers: Row[] = []
  const discounts: Row[] = []
  const prices = [149, 79, 95, 62, 133, 84, 98, 48, 152, 31, 169, 67, 133, 94, 106, 50, 150, 62, 138, 79, 121, 54, 146, 88, 112]
  const regions = ['West', 'South', 'Central', 'East', 'North']
  for (let i = 0; i < 125; i++) {
    customers.push({ id: 2001 + i, region: regions[(i * 3) % 5], segment: i % 4 ? 'Consumer' : 'Business' })
  }
  for (let i = 0; i < 1000; i++) {
    const order_id = 10001 + i
    orders.push({
      order_id,
      category: categories[(i * 7 + Math.floor(i / 25)) % 6],
      amount: prices[i % 25],
      customer_id: 2001 + ((i * 23) % 125),
      order_date: '2026-' + String(1 + Math.floor(i / 90)).padStart(2, '0') + '-' + String(1 + ((i * 7) % 27)).padStart(2, '0'),
    })
    discounts.push({ order_id, promo_code: ['SAVE10', 'WINTER', 'PLUS5', 'NEW15', 'BUNDLE'][i % 5] })
    if (i % 25 < 7) discounts.push({ order_id, promo_code: 'STACK20' })
  }
  return {
    orders: { name: 'orders.csv', rows: orders },
    discounts: { name: 'discounts.csv', rows: discounts },
    customers: { name: 'customers.csv', rows: customers },
  }
}

export function demo(): Step[] {
  return [
    { id: 'orders', kind: 'source', label: 'orders.csv', x: 26, y: 46, inputs: [], cfg: { dataset: 'orders' } },
    { id: 'customers', kind: 'source', label: 'customers.csv', x: 26, y: 268, inputs: [], cfg: { dataset: 'customers' } },
    { id: 'enrich', kind: 'join', label: 'Customer lookup', x: 396, y: 58, inputs: ['orders', 'customers'], cfg: { mode: 'LEFT', left: 'customer_id', right: 'id' } },
    { id: 'discounts', kind: 'source', label: 'discounts.csv', x: 396, y: 274, inputs: [], cfg: { dataset: 'discounts' } },
    { id: 'join', kind: 'join', label: 'Left Join', x: 786, y: 118, inputs: ['enrich', 'discounts'], cfg: { mode: 'LEFT', left: 'order_id', right: 'order_id' } },
    { id: 'aggregate', kind: 'aggregate', label: 'Aggregate', x: 1196, y: 124, inputs: ['join'], cfg: { group: 'category', fn: 'SUM', metric: 'amount', alias: 'revenue' } },
    { id: 'revenue', kind: 'chart', label: 'Revenue Chart', x: 1588, y: 54, inputs: ['aggregate'], cfg: { title: 'Revenue Chart', plot: 'bar', x: 'category', y: 'revenue', limit: 6, scaleMax: 32000, order: 'DESC', format: 'currency', currency: 'USD', palette: 'observable10' } },
  ]
}

function saasTables(): Tables {
  const accounts: Row[] = []
  const subscriptions: Row[] = []
  const plans = ['Starter', 'Growth', 'Scale', 'Enterprise']
  const mrrByPlan = [49, 199, 599, 1499]
  const regions = ['NA', 'EMEA', 'APAC', 'LATAM']
  for (let i = 0; i < 160; i++) {
    accounts.push({
      account_id: 5001 + i,
      company: 'Acme_' + String(i + 1).padStart(3, '0'),
      region: regions[i % 4],
      tier: plans[i % 4],
    })
  }
  for (let i = 0; i < 240; i++) {
    // 18 subscriptions have NULL account_id (legacy Stripe migration bug) and 14 point to missing accounts
    const account_id = i % 13 === 0 ? null : i % 17 === 0 ? 9900 + i : 5001 + ((i * 7) % 160)
    const planIdx = i % 4
    subscriptions.push({
      sub_id: 'SUB-' + String(1001 + i),
      account_id,
      plan: plans[planIdx],
      mrr: mrrByPlan[planIdx],
      status: i % 5 === 0 ? 'churned' : i % 9 === 0 ? 'past_due' : 'active',
      billing_month: '2026-' + String(1 + (i % 6)).padStart(2, '0') + '-01',
    })
  }
  return {
    subscriptions: { name: 'subscriptions.csv', rows: subscriptions },
    accounts: { name: 'accounts.csv', rows: accounts },
  }
}

function saasSteps(): Step[] {
  return [
    { id: 'subs', kind: 'source', label: 'subscriptions.csv', x: 32, y: 52, inputs: [], cfg: { dataset: 'subscriptions' } },
    { id: 'accts', kind: 'source', label: 'accounts.csv', x: 32, y: 268, inputs: [], cfg: { dataset: 'accounts' } },
    {
      id: 'active_subs',
      kind: 'filter',
      label: 'Active & Past Due',
      x: 342,
      y: 52,
      inputs: ['subs'],
      cfg: { logic: 'AND', rules: [{ column: 'status', op: '!=', value: 'churned' }] },
    },
    {
      id: 'acct_join',
      kind: 'join',
      label: 'Attach Accounts',
      x: 652,
      y: 118,
      inputs: ['active_subs', 'accts'],
      cfg: { mode: 'LEFT', left: 'account_id', right: 'account_id' },
    },
    {
      id: 'orphans',
      kind: 'join',
      label: 'Orphaned Subs (ANTI)',
      x: 652,
      y: 332,
      inputs: ['active_subs', 'accts'],
      cfg: { mode: 'ANTI', left: 'account_id', right: 'account_id' },
    },
    {
      id: 'mrr_by_region',
      kind: 'aggregate',
      label: 'MRR by Region',
      x: 980,
      y: 118,
      inputs: ['acct_join'],
      cfg: {
        groups: ['region'],
        metrics: [
          { fn: 'SUM', column: 'mrr', alias: 'total_mrr' },
          { fn: 'COUNT', column: '', alias: 'sub_count' },
        ],
      },
    },
    {
      id: 'mrr_chart',
      kind: 'chart',
      label: 'Active MRR by Region',
      x: 1296,
      y: 58,
      inputs: ['mrr_by_region'],
      cfg: {
        title: 'Active MRR by Region',
        plot: 'horizontal',
        x: 'region',
        y: 'total_mrr',
        limit: 8,
        order: 'DESC',
        format: 'currency',
        currency: 'USD',
        palette: 'observable10',
      },
    },
  ]
}

function funnelTables(): Tables {
  const campaigns: Row[] = [
    { campaign_id: 'CMP-01', channel: 'Search', budget: 12000 },
    { campaign_id: 'CMP-02', channel: 'Social', budget: 9500 },
    { campaign_id: 'CMP-03', channel: 'Video', budget: 15000 },
    { campaign_id: 'CMP-04', channel: 'Newsletter', budget: 4500 },
    { campaign_id: 'CMP-05', channel: 'Partner', budget: 7200 },
  ]
  const clicks: Row[] = []
  const conversions: Row[] = []
  const ids = campaigns.map(c => String(c.campaign_id))
  for (let i = 0; i < 60; i++) {
    const cid = ids[i % ids.length]
    clicks.push({ click_id: 'CLK-' + (100 + i), campaign_id: cid, cost: 18 + (i % 7) * 5 })
  }
  for (let i = 0; i < 30; i++) {
    const cid = ids[i % ids.length]
    conversions.push({ conv_id: 'CNV-' + (500 + i), campaign_id: cid, revenue: 320 + (i % 5) * 85 })
  }
  return {
    campaigns: { name: 'campaigns.csv', rows: campaigns },
    clicks: { name: 'ad_clicks.csv', rows: clicks },
    conversions: { name: 'conversions.csv', rows: conversions },
  }
}

function funnelSteps(): Step[] {
  return [
    { id: 'campaigns', kind: 'source', label: 'campaigns.csv', x: 32, y: 156, inputs: [], cfg: { dataset: 'campaigns' } },
    { id: 'clicks', kind: 'source', label: 'ad_clicks.csv', x: 32, y: 368, inputs: [], cfg: { dataset: 'clicks' } },
    { id: 'conversions', kind: 'source', label: 'conversions.csv', x: 342, y: 368, inputs: [], cfg: { dataset: 'conversions' } },
    { id: 'with_clicks', kind: 'join', label: 'Join Clicks (1:N)', x: 342, y: 120, inputs: ['campaigns', 'clicks'], cfg: { mode: 'LEFT', left: 'campaign_id', right: 'campaign_id' } },
    { id: 'chasm_join', kind: 'join', label: 'Join Conversions (M:N!)', x: 672, y: 156, inputs: ['with_clicks', 'conversions'], cfg: { mode: 'LEFT', left: 'campaign_id', right: 'campaign_id' } },
    { id: 'funnel_agg', kind: 'aggregate', label: 'Channel Spend & Rev', x: 1002, y: 156, inputs: ['chasm_join'], cfg: { groups: ['channel'], metrics: [{ fn: 'SUM', column: 'revenue', alias: 'attributed_revenue' }, { fn: 'SUM', column: 'cost', alias: 'ad_spend' }] } },
    { id: 'funnel_chart', kind: 'chart', label: 'Attributed Revenue', x: 1320, y: 96, inputs: ['funnel_agg'], cfg: { title: 'Attributed Revenue (Inflated)', plot: 'bar', x: 'channel', y: 'attributed_revenue', limit: 6, order: 'DESC', format: 'currency', palette: 'okabe-ito' } },
  ]
}

export const scenarios: Scenario[] = [
  {
    id: 'revenue',
    title: 'E-Commerce Revenue Bug Hunt',
    tagline: 'Spot a +28% duplicate-key join fan-out inflating revenue from $100k to $128k',
    defaultSelected: 'join',
    fold: {
      hiddenIds: ['enrich', 'customers'],
      shiftId: 'orders',
      shiftX: 370,
      bridgeTarget: 'join',
      bridgeFrom: 'enrich',
      bridgeTo: 'orders',
      expandLabel: 'Customers',
    },
    tables: sample,
    steps: demo,
  },
  {
    id: 'saas',
    title: 'SaaS MRR & NULL Key Audit',
    tagline: 'Catch NULL join keys, inspect orphaned subscriptions with ANTI JOIN, and profile MRR',
    defaultSelected: 'acct_join',
    tables: saasTables,
    steps: saasSteps,
  },
  {
    id: 'funnel',
    title: 'Marketing Funnel Chasm Trap',
    tagline: 'Detect an M:N chasm trap multiplying ad clicks × conversions across campaigns',
    defaultSelected: 'chasm_join',
    tables: funnelTables,
    steps: funnelSteps,
  },
]

export function getScenario(id: string): Scenario {
  return scenarios.find(s => s.id === id) || scenarios[0]
}
