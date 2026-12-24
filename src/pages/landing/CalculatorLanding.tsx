import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatMillions } from '../../shared/pricing';
import { useStore } from '../../context/StoreContext';
import { Accordion } from '../../components/shop/Accordion';
import { ContentPage } from '../../components/shop/ContentPage';
import { MoneyCalculator } from '../../components/shop/MoneyCalculator';
import { linePrice } from '../../components/shop/productUtils';
import '../../styles/shop.css';

const AMOUNTS = [10, 25, 50, 100, 250, 500, 1000];
const SPAWNERS = ['skeleton-spawner', 'zombie-spawner', 'creeper-spawner', 'blaze-spawner', 'iron-golem-spawner', 'cow-spawner', 'elytra'];
const TOC = [
  { id: 'table', label: 'Money in USD' },
  { id: 'budget', label: 'What your budget buys' },
  { id: 'items', label: 'Spawners and Elytra' },
  { id: 'faq', label: 'FAQ' },
];

/** /donutsmp-money-calculator – "how much is 1B worth", always computed from the live catalog. */
export default function CalculatorLanding() {
  const { config, products, productById, fmt } = useStore();
  const server = config.serverName;
  const [budget, setBudget] = useState('5');
  const unit = productById('money-1m');
  const packs = useMemo(() => products.filter((p) => p.kind === 'money' && (p.moneyMillions ?? 0) > 1), [products]);

  /** cheapest way to buy an amount: the fixed pack or the pick-any-amount price */
  const best = (millions: number): number => {
    const flexible = unit ? linePrice(unit, millions).totalCents : Infinity;
    const pack = packs.find((p) => p.moneyMillions === millions)?.priceCents ?? Infinity;
    return Math.min(flexible, pack);
  };
  const cents = Math.max(0, Math.min(100_000, Math.round(Number.parseFloat(budget.replace(',', '.')) * 100) || 0));
  const affordable = useMemo(() => {
    if (!unit) return 0;
    let top = 0;
    for (let m = unit.minQty ?? 1; m <= (unit.maxQty ?? 5000); m++) if (linePrice(unit, m).totalCents <= cents) top = m;
    for (const p of packs) if (p.priceCents <= cents) top = Math.max(top, p.moneyMillions ?? 0);
    return top;
  }, [unit, packs, cents]);

  const faq = [
    { id: 'calc-1b', q: `How much is 1B ${server} money worth in USD?`, a: <p>In our store 1B costs {fmt(best(1000))}. Other sellers ask more or less, and prices move with supply, so treat it as what 1B sells for here today, not as an official rate.</p> },
    { id: 'calc-100m', q: `How much is 100M ${server} money?`, a: <p>100M costs {fmt(best(100))} in our store, and 50M costs {fmt(best(50))}.</p> },
    { id: 'calc-official', q: 'Is there an official exchange rate?', a: <p>No. {server} does not sell or price its money in dollars and its rules forbid trading it for real money. Every USD value you see anywhere is what a seller asks.</p> },
    { id: 'calc-why', q: 'Why does a bigger amount cost less per million?', a: <p>Sending 10M takes as long as sending 1B, and card fees have a fixed part. Both weigh less on a bigger order.</p> },
  ];

  return (
    <ContentPage
      faq={faq.map(({ q, a }) => ({ id: q, q, a }))}
      eyebrow={`${server} calculator`}
      title={`${server} money calculator: what is 1B worth?`}
      seoTitle={`${server} Money Calculator – What Is 1B Worth in USD?`}
      description={`Convert ${server} money to USD and back. 100M = ${fmt(best(100))}, 1B = ${fmt(best(1000))} at our current store prices, plus spawners and Elytra.`}
      lead={`1B ${server} money costs ${fmt(best(1000))} in our store right now, 100M costs ${fmt(best(100))}. Enter any amount to see its price.`}
      crumbs={[{ label: 'Money calculator' }]}
      toc={TOC}
    >
      <div style={{ margin: '0 0 32px' }}>
        <MoneyCalculator initial={100} title="Money to USD" />
      </div>

      <h2 id="table">{server} money in USD</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Amount</th>
              <th className="num">Price here</th>
              <th className="num">Per 100M</th>
            </tr>
          </thead>
          <tbody>
            {AMOUNTS.map((m) => (
              <tr key={m}>
                <td>{formatMillions(m)}</td>
                <td className="num">{fmt(best(m))}</td>
                <td className="num">{fmt(Math.round((best(m) / m) * 100))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>These are our own prices before any coupon or bonus, read from the live store. Compare them with other sellers before you buy.</p>

      <h2 id="budget">What your budget buys</h2>
      <div className="field" style={{ maxWidth: 320 }}>
        <label className="label" htmlFor="calc-budget">
          Budget in USD
        </label>
        <input id="calc-budget" className="input" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value.replace(/[^0-9.,]/g, '').slice(0, 7))} />
      </div>
      <p aria-live="polite">
        {affordable > 0 ? (
          <>
            ${(cents / 100).toFixed(2)} buys up to <strong>{formatMillions(affordable)}</strong> {server} money. <Link to="/donutsmp-money">Pick a pack</Link>
          </>
        ) : (
          'Enter an amount to see how much money it buys.'
        )}
      </p>

      <h2 id="items">Spawners and Elytra</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Item</th>
              <th className="num">Price here</th>
            </tr>
          </thead>
          <tbody>
            {SPAWNERS.map((id) => productById(id)).map(
              (p) =>
                p && (
                  <tr key={p.id}>
                    <td>
                      <Link to={`/product/${p.slug}`}>{p.name}</Link>
                    </td>
                    <td className="num">{fmt(p.priceCents)}</td>
                  </tr>
                ),
            )}
          </tbody>
        </table>
      </div>
      <p>
        For values in in-game money instead of dollars, see our <Link to="/wiki/donutsmp-spawner-values">spawner and item value list</Link>.
      </p>

      <h2 id="faq">FAQ</h2>
      <Accordion items={faq} />
    </ContentPage>
  );
}
