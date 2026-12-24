import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { gaEvent, journeySessionId, track } from '../lib/track';
import { Link, useNavigate } from 'react-router-dom';
import type { CreateOrderRequest, PublicOrder, QuoteRequest } from '../shared/types';
import { apiGet, apiPost, ApiClientError } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { getDeviceId, storageGet, storageSet } from '../lib/device';
import { avatarUrl } from '../lib/mc';
import { isBedrockName, toBedrockName } from '../shared/mcName';
import { formatMillions } from '../shared/pricing';
import { createNowPaymentsInvoice, createStripeSession, redirectToPayment } from '../lib/payments';
import { useCart } from '../context/CartContext';
import { useStore } from '../context/StoreContext';
import { useToast } from '../context/ToastContext';
import { Seo } from '../components/ui/Seo';
import { Icon } from '../components/ui/Icons';
import { OrderSummary } from '../components/cart/OrderSummary';
import { PromoCodes } from '../components/cart/PromoCodes';
import { PaymentMethodPicker } from '../components/cart/PaymentMethodPicker';
import { useServerQuote } from '../components/cart/useServerQuote';
import { useUsernameCheck } from '../components/cart/useUsernameCheck';
import { EMAIL_KEY, feeFor, PAY_METHOD_KEY, rememberOrder, USERNAME_KEY } from '../components/cart/cartUtils';
import '../styles/cart.css';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function Page() {
  const { lines, quote: localQuote, discountCode, referralCode, clear, setDiscountCode, add, remove } = useCart();
  const { config, currency, fmt, loading: storeLoading, productById, products } = useStore();
  const { toast } = useToast();
  const nav = useNavigate();

  const [username, setUsername] = useState(() => storageGet<string>(USERNAME_KEY, ''));
  const auth = useAuth();
  useEffect(() => {
    if (auth.user?.mcUsername) setUsername((u) => (u.trim() ? u : auth.user!.mcUsername!));
  }, [auth.user?.mcUsername]); // eslint-disable-line react-hooks/exhaustive-deps
  // Java or Bedrock (Bedrock names get DonutSMP's "." prefix)
  const [edition, setEdition] = useState<'java' | 'bedrock'>(() => (isBedrockName(storageGet<string>(USERNAME_KEY, '')) ? 'bedrock' : 'java'));
  useEffect(() => {
    if (isBedrockName(username) && edition !== 'bedrock') setEdition('bedrock');
  }, [username]); // eslint-disable-line react-hooks/exhaustive-deps
  const switchEdition = (next: 'java' | 'bedrock') => {
    setEdition(next);
    setUsername((u) => (next === 'bedrock' ? toBedrockName(u) : u.replace(/^\./, '').slice(0, 16)));
  };
  const onNameInput = (raw: string) => {
    if (edition === 'bedrock') setUsername(toBedrockName(raw));
    else if (raw.trim().startsWith('.')) {
      // typed a Bedrock name into the Java field – switch for them
      setEdition('bedrock');
      setUsername(toBedrockName(raw));
    } else setUsername(raw.replace(/\s/g, '').slice(0, 16));
  };
  const uname = useUsernameCheck(username);
  const [email, setEmail] = useState(() => storageGet<string>(EMAIL_KEY, ''));
  const [credit, setCredit] = useState<number | null>(null);
  const [applyCredit, setApplyCredit] = useState(false);
  const [methodId, setMethodId] = useState(() => storageGet<string>(PAY_METHOD_KEY, ''));
  const [note, setNote] = useState('');
  const [tos, setTos] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [placedId, setPlacedId] = useState<string | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!lines.length) return;
    track('begin_checkout');
    gaEvent('begin_checkout', { currency: 'USD', value: localQuote.totalCents / 100, items: lines.map((l) => ({ item_id: l.productId, item_name: l.product.name, quantity: l.qty })) });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => storageSet(USERNAME_KEY, username), [username]);
  useEffect(() => storageSet(EMAIL_KEY, email), [email]);
  useEffect(() => {
    if (methodId) storageSet(PAY_METHOD_KEY, methodId);
  }, [methodId]);

  const methods = useMemo(() => [...config.paymentMethods].sort((a, b) => (a.sortOrder ?? 99) - (b.sortOrder ?? 99)), [config.paymentMethods]);
  useEffect(() => {
    if (!methods.length) return;
    if (!methods.some((m) => m.id === methodId)) setMethodId(methods[0].id);
  }, [methods, methodId]);
  const method = methods.find((m) => m.id === methodId);

  // the name we send to the server once syntax is fine (canonical when verified)
  const usernameOk = uname.status === 'valid' || uname.status === 'unverified';
  const checkedName = uname.status === 'valid' || uname.status === 'unverified' || uname.status === 'notfound' ? uname.name ?? username.trim() : '';

  // store credit for this player
  useEffect(() => {
    if (!usernameOk || !checkedName) {
      setCredit(null);
      setApplyCredit(false);
      return;
    }
    let cancelled = false;
    apiGet<{ balanceCents: number }>(`/credit?username=${encodeURIComponent(checkedName)}`)
      .then((r) => {
        if (cancelled) return;
        const bal = Math.max(0, r.balanceCents || 0);
        setCredit(bal);
        // the site promises credit is applied automatically – default the box on
        setApplyCredit(bal > 0);
      })
      .catch(() => {
        if (!cancelled) setCredit(0);
      });
    return () => {
      cancelled = true;
    };
  }, [usernameOk, checkedName]);

  const items = useMemo(() => lines.map((l) => ({ productId: l.productId, qty: l.qty })), [lines]);
  // with Discord login available, credit can only be spent by the player who proved the name on their account
  const creditLocked = !!(config.integrations.login ?? config.integrations.discordOAuth) && !(auth.user?.mcUsername && auth.user.mcUsername.toLowerCase() === checkedName.toLowerCase());
  const useCredit = applyCredit && !creditLocked && (credit ?? 0) > 0;
  const req = useMemo<QuoteRequest | null>(
    () =>
      items.length
        ? {
            items,
            discountCode: discountCode || undefined,
            referralCode: referralCode || undefined,
            username: checkedName || undefined,
            applyCredit: useCredit || undefined,
          }
        : null,
    [items, discountCode, referralCode, checkedName, useCredit],
  );
  const sq = useServerQuote(req, localQuote);
  const quote = sq.quote;
  const isFree = quote.lines.length > 0 && quote.totalCents === 0;
  const fee = isFree ? 0 : feeFor(quote.totalCents, method?.feePercent);
  const total = quote.totalCents + fee;

  const emailOk = !email.trim() || EMAIL_RE.test(email.trim());
  const methodTooSmall = !!method?.minCents && quote.totalCents < method.minCents;
  const methodOk = isFree || (!!method && !methodTooSmall);
  // never leave a payment method selected that cannot take this amount while another one can
  useEffect(() => {
    if (isFree || !methodTooSmall) return;
    const fits = methods.find((m) => !m.minCents || quote.totalCents >= m.minCents);
    if (fits) setMethodId(fits.id);
  }, [isFree, methodTooSmall, methods, quote.totalCents]);
  // order below every method's minimum: offer the smallest pack that can be paid instead of a dead end
  const belowAll = !isFree && quote.lines.length > 0 && methods.length > 0 && methods.every((m) => !!m.minCents && quote.totalCents < m.minCents);
  const lowestMin = methods.length ? Math.min(...methods.map((m) => m.minCents ?? 0)) : 0;
  const starterPack = productById('money-25m');
  const swapToPack = !!starterPack && lines.length > 0 && lines.every((l) => l.product.kind === 'money') && localQuote.totalCents < starterPack.priceCents;
  // one-tap upgrade to the next bigger money pack – packs get cheaper per million
  const cartMillions = lines.length > 0 && lines.every((l) => l.product.kind === 'money') ? lines.reduce((n, l) => n + l.qty * (l.product.moneyMillions ?? 1), 0) : 0;
  const bigger = cartMillions > 0 && !belowAll ? products.filter((p) => p.kind === 'money' && !p.hidden && (p.moneyMillions ?? 0) > cartMillions).sort((a, b) => (a.moneyMillions ?? 0) - (b.moneyMillions ?? 0))[0] : undefined;
  const upgradeCents = bigger ? bigger.priceCents - localQuote.subtotalCents : 0;
  const upgrade = () => {
    if (!bigger) return;
    lines.forEach((l) => remove(l.productId));
    add(bigger.id, 1, { silent: true, open: false });
    track('click', `checkout › Upgrade to ${bigger.name}`);
  };
  const fixSmallOrder = () => {
    if (!starterPack) return;
    if (swapToPack) lines.forEach((l) => remove(l.productId));
    add(starterPack.id, 1, { silent: true, open: false });
  };
  const maintenance = !!config.maintenance?.enabled;

  const blocker = !lines.length
    ? 'Your cart is empty.'
    : maintenance
      ? 'The store is in maintenance mode – please try again shortly.'
      : uname.status === 'idle' || uname.status === 'invalid'
        ? 'Enter your Minecraft username.'
        : uname.status === 'checking'
          ? 'Checking your username…'
          : uname.status === 'notfound'
            ? 'That Minecraft account was not found – check the spelling.'
            : !emailOk
              ? 'Enter a valid e-mail or leave it empty.'
              : !methodOk
                ? belowAll
                  ? `The smallest order we can charge is ${fmt(lowestMin)}.`
                  : methodTooSmall
                  ? `${method?.name} needs a minimum of ${fmt(method?.minCents ?? 0)} – pick another method or add items.`
                  : 'Choose a payment method.'
                : !tos
                  ? 'Accept the terms to continue.'
                  : null;
  const canPlace = !blocker && !placing;

  const place = async (e?: FormEvent) => {
    e?.preventDefault();
    setTouched(true);
    if (!canPlace) {
      setFormErr(blocker);
      return;
    }
    setPlacing(true);
    setFormErr(null);
    try {
      const body: CreateOrderRequest = {
        username: checkedName,
        email: email.trim() || undefined,
        items,
        discountCode: discountCode || undefined,
        referralCode: referralCode || undefined,
        applyCredit: useCredit,
        paymentMethodId: method?.id ?? 'free',
        displayCurrency: currency.code,
        tosAccepted: true,
        customerNote: note.trim().slice(0, 200) || undefined,
        deviceId: getDeviceId(),
        sessionId: journeySessionId(),
      };
      const { order } = await apiPost<{ order: PublicOrder }>('/orders', body);
      rememberOrder({ id: order.id, createdAt: order.createdAt, totalCents: order.totalCents, username: order.username });
      track('order_created', order.id);
      setPlacedId(order.id);
      clear();
      setDiscountCode('');
      toast(`Order ${order.id} placed`, 'success');

      if (order.status === 'awaiting_payment' && order.payment.type === 'stripe') {
        try {
          const { url } = await createStripeSession(order.id);
          redirectToPayment(url);
          return;
        } catch (err) {
          toast(`Could not start the card checkout (${(err as Error).message}). You can retry from your order page.`, 'error');
        }
      } else if (order.status === 'awaiting_payment' && order.payment.type === 'nowpayments') {
        try {
          const { url } = await createNowPaymentsInvoice(order.id);
          redirectToPayment(url);
          return;
        } catch (err) {
          toast(`Could not create the crypto invoice (${(err as Error).message}). You can retry from your order page.`, 'error');
        }
      }
      nav(`/order/${order.id}`, { replace: true, state: { placed: true } });
    } catch (err) {
      const ae = err as ApiClientError;
      let msg = ae.message || 'Something went wrong – please try again.';
      if (ae.status === 404) msg = 'Ordering is temporarily unavailable. Please try again in a minute or ping us on Discord.';
      if (ae.status === 429) msg = 'Too many orders from your connection – please wait a few minutes and try again.';
      if (ae.status === 503) msg = ae.message || 'The store is in maintenance – back in a moment.';
      if (ae.status === 409) {
        // credit / coupon / stock changed since the quote was made – reload live prices
        sq.refresh();
        msg = `${ae.message} Your totals were refreshed – please check and try again.`;
      }
      setFormErr(msg);
      toast(msg, 'error');
      setPlacing(false);
    }
  };

  const title = `Checkout | ${config.storeName}`;

  if (placedId) {
    return (
      <div className="container page co-page">
        <Seo robots="noindex,nofollow" title={title} />
        <div className="co-redirect card pad">
          <span className="spinner" style={{ width: 28, height: 28 }} />
          <h2>Order {placedId} placed</h2>
          <p className="muted">Taking you to your order…</p>
          <Link to={`/order/${placedId}`} className="btn btn-secondary btn-sm">
            Open order page
          </Link>
        </div>
      </div>
    );
  }

  if (!lines.length) {
    return (
      <div className="container page co-page">
        <Seo robots="noindex,nofollow" title={title} description="Secure checkout for DonutSMP money, spawners and mystery boxes." />
        <div className="cart-empty card">
          <div className="cart-empty-icon">
            <Icon name="cart" size={30} />
          </div>
          <h1>Nothing to check out yet</h1>
          <p className="muted">Add something to your cart first – it only takes a second.</p>
          <Link to="/shop" className="btn btn-primary btn-lg">
            Browse the store <Icon name="arrowRight" size={18} />
          </Link>
        </div>
      </div>
    );
  }

  const avatarName = uname.status === 'valid' && !isBedrockName(uname.name ?? '') ? uname.name ?? '' : '';
  const userState = uname.status;

  return (
    <div className="container page co-page">
      <Seo robots="noindex,nofollow" title={title} description="Secure checkout – enter your Minecraft username, pick a payment method and get your items delivered in-game." />
      <div className="page-head co-head">
        <div>
          <div className="eyebrow">Step 2 of 2</div>
          <h1>Checkout</h1>
        </div>
        <ol className="co-crumbs" aria-label="Progress">
          <li className="done">
            <Link to="/cart">Cart</Link>
          </li>
          <li className="current">Checkout</li>
          <li>Payment</li>
          <li>Delivery</li>
        </ol>
      </div>

      {maintenance && (
        <div className="alert alert-warn" role="status" style={{ marginBottom: 20 }}>
          <Icon name="warning" size={18} /> {config.maintenance.message}
        </div>
      )}

      <form className="co-layout" onSubmit={(e) => void place(e)} noValidate>
        <div className="co-form">
          <button type="button" className={`co-sum-toggle ${summaryOpen ? 'is-open' : ''}`} onClick={() => setSummaryOpen((o) => !o)} aria-expanded={summaryOpen}>
            <span className="row" style={{ gap: 8 }}>
              <Icon name="cart" size={16} /> {lines.length} {lines.length === 1 ? 'item' : 'items'}
            </span>
            <strong>{fmt(total)}</strong>
            <Icon name="chevron" size={16} className="co-sum-chev" />
          </button>
          {summaryOpen && (
            <div className="co-sum-mobile">
              <OrderSummary quote={quote} live={sq.live} loading={sq.loading} feePercent={isFree ? undefined : method?.feePercent} feeName={method?.name} showEta={false} warnings={sq.live ? quote.warnings : undefined} />
            </div>
          )}

          {bigger && (
            <button type="button" className="co-upgrade" onClick={upgrade}>
              <span>
                <strong>{upgradeCents <= 0 ? `${formatMillions(bigger.moneyMillions ?? 0)} costs ${upgradeCents < 0 ? 'less' : 'the same'}` : `Make it ${formatMillions(bigger.moneyMillions ?? 0)} for ${fmt(upgradeCents)} more`}</strong>
                <small>
                  {formatMillions(cartMillions)} → {formatMillions(bigger.moneyMillions ?? 0)} for {fmt(bigger.priceCents)}
                </small>
              </span>
              <span className="co-upgrade-cta">Switch</span>
            </button>
          )}

          {/* 1 – player */}
          <section className="card co-step">
            <header className="co-step-head">
              <span className="co-step-num">1</span>
              <div>
                <h2>Who receives the items?</h2>
                <p>Delivered in-game on {config.serverName} – no account, no password, just your username.</p>
              </div>
            </header>
            <div className="co-step-body">
              <div className="field">
                <div className="co-edition" role="radiogroup" aria-label="Minecraft edition">
                  <button type="button" role="radio" aria-checked={edition === 'java'} className={`co-edition-btn ${edition === 'java' ? 'active' : ''}`} onClick={() => switchEdition('java')}>
                    <strong>Java</strong>
                    <span>PC / Mac</span>
                  </button>
                  <button type="button" role="radio" aria-checked={edition === 'bedrock'} className={`co-edition-btn ${edition === 'bedrock' ? 'active' : ''}`} onClick={() => switchEdition('bedrock')}>
                    <strong>Bedrock</strong>
                    <span>Phone, console, Windows</span>
                  </button>
                </div>
                <label className="label" htmlFor="co-user">
                  {edition === 'bedrock' ? 'Bedrock gamertag' : 'Minecraft username'} <span className="req">*</span>
                </label>
                <div className={`co-user is-${userState} ${edition === 'bedrock' ? 'is-bedrock' : ''}`}>
                  <span className="co-user-avatar" aria-hidden="true">
                    {avatarName ? <img src={avatarUrl(avatarName, 64)} alt="" width={36} height={36} /> : <Icon name="user" size={18} />}
                  </span>
                  {edition === 'bedrock' && <span className="co-user-dot" aria-hidden="true">.</span>}
                  <input
                    id="co-user"
                    className="input"
                    value={edition === 'bedrock' ? username.replace(/^\./, '') : username}
                    onChange={(e) => onNameInput(e.target.value)}
                    placeholder={edition === 'bedrock' ? 'Your gamertag, e.g. Steve 123' : 'Your in-game name'}
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={edition === 'bedrock' ? 20 : 16}
                    aria-invalid={userState === 'invalid' || userState === 'notfound'}
                    aria-describedby="co-user-msg"
                  />
                  <span className="co-user-state" aria-hidden="true">
                    {userState === 'checking' && <span className="spinner" />}
                    {userState === 'valid' && <Icon name="check" size={18} strokeWidth={3} />}
                    {userState === 'notfound' && <Icon name="close" size={18} strokeWidth={3} />}
                    {userState === 'unverified' && <Icon name="info" size={18} />}
                  </span>
                </div>
                <p id="co-user-msg" className={`co-user-msg is-${userState}`} aria-live="polite">
                  {userState === 'idle' &&
                    (edition === 'bedrock'
                      ? 'Your Xbox/Bedrock gamertag. On DonutSMP Bedrock names start with a dot and spaces become _ – we add that for you.'
                      : 'Java Edition name, 3–16 characters. Double-check it – deliveries go to exactly this account.')}
                  {userState === 'valid' &&
                    (isBedrockName(uname.name ?? '') ? (
                      <>
                        We deliver to <strong>{uname.name}</strong> – check it matches your name in-game (TAB list).
                      </>
                    ) : (
                      <>
                        <strong>{uname.name}</strong> found – looking good.
                      </>
                    ))}
                  {userState !== 'idle' && userState !== 'valid' && uname.message}
                </p>
              </div>
              <div className="field">
                <label className="label" htmlFor="co-email">
                  E-mail <span className="muted">(optional – for order updates)</span>
                </label>
                <input id="co-email" type="email" className={`input ${!emailOk ? 'error' : ''}`} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" inputMode="email" />
                {!emailOk && <span className="err">Please enter a valid e-mail or leave it empty.</span>}
              </div>
            </div>
          </section>

          {/* 2 – discounts */}
          <section className="card co-step">
            <header className="co-step-head">
              <span className="co-step-num">2</span>
              <div>
                <h2>Discounts &amp; store credit</h2>
                <p>Spin wins, review rewards, referral codes – everything stacks with bulk pricing.</p>
              </div>
            </header>
            <div className="co-step-body">
              <PromoCodes subtotalCents={quote.subtotalCents} username={checkedName || undefined} quote={quote} live={sq.live} onApplied={sq.refresh} />
              {credit !== null && credit > 0 && creditLocked && (
                <div className="alert alert-info" role="status">
                  <Icon name="lock" size={16} /> {fmt(credit)} store credit belongs to <strong>{checkedName}</strong>.{' '}
                  {auth.user ? (
                    <>
                      Set this Minecraft username on your <Link to="/account">account</Link> to use it.
                    </>
                  ) : (
                    <>
                      <button type="button" className="btn btn-link" onClick={() => auth.login('/checkout')}>
                        Log in
                      </button>{' '}
                      to use it.
                    </>
                  )}
                </div>
              )}
              {credit !== null && credit > 0 && !creditLocked && (
                <label className={`co-credit ${applyCredit ? 'is-on' : ''}`}>
                  <input type="checkbox" checked={applyCredit} onChange={(e) => setApplyCredit(e.target.checked)} />
                  <span className="co-credit-body">
                    <strong>
                      <Icon name="coin" size={15} /> Apply {fmt(credit)} store credit
                    </strong>
                    <small>
                      Earned from referrals, spins and reviews.
                      {applyCredit && sq.live && quote.creditAppliedCents > 0 ? ` ${fmt(quote.creditAppliedCents)} applied to this order.` : ''}
                    </small>
                  </span>
                  <span className="co-switch" aria-hidden="true" />
                </label>
              )}
              {sq.unavailable && (discountCode || referralCode || applyCredit) && (
                <p className="co-hint">
                  <Icon name="info" size={14} /> Live verification is unavailable right now – codes and credit are checked when you place the order.
                </p>
              )}
            </div>
          </section>

          {/* 3 – payment */}
          <section className="card co-step">
            <header className="co-step-head">
              <span className="co-step-num">3</span>
              <div>
                <h2>Payment method</h2>
                <p>Prices are in USD. {currency.code !== 'USD' ? `Shown in ${currency.code} for reference.` : ''}</p>
              </div>
            </header>
            <div className="co-step-body">
              {isFree ? (
                <div className="alert alert-success">
                  <Icon name="check" size={18} />
                  <div>
                    <strong>Nothing to pay.</strong> Your discounts and store credit cover the whole order – it goes straight to delivery.
                  </div>
                </div>
              ) : storeLoading && !methods.length ? (
                <div className="pm-grid" aria-busy="true">
                  <div className="skeleton" style={{ height: 84 }} />
                  <div className="skeleton" style={{ height: 84 }} />
                </div>
              ) : (
                <>
                  {belowAll && (
                    <div className="alert alert-warn co-below-min" role="status">
                      <Icon name="info" size={18} />
                      <div>
                        <strong>The smallest order we can charge is {fmt(lowestMin)}.</strong>{' '}
                        {starterPack && (swapToPack ? `25M is only ${fmt(starterPack.priceCents)} – switch with one tap.` : `Add 25M money for ${fmt(starterPack.priceCents)} and you are good to go.`)}
                        {starterPack && (
                          <button type="button" className="btn btn-primary btn-sm co-below-min-btn" onClick={fixSmallOrder}>
                            {swapToPack ? `Make it 25M for ${fmt(starterPack.priceCents)}` : `Add 25M for ${fmt(starterPack.priceCents)}`}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                  <PaymentMethodPicker methods={methods} value={belowAll ? '' : methodId} onChange={setMethodId} totalCents={quote.totalCents} />
                </>
              )}
              {!isFree && method?.type === 'manual' && (
                <p className="co-hint">
                  <Icon name="info" size={14} /> You get the payment details right after placing the order. Paste your transaction ID and we confirm manually – usually within minutes.
                </p>
              )}
              {!isFree && !belowAll && method && method.type !== 'manual' && (
                <p className="co-hint">
                  <Icon name="bolt" size={14} /> {method.name} confirms automatically – delivery starts as soon as the payment lands.
                </p>
              )}
            </div>
          </section>

          {/* 4 – finish */}
          <section className="card co-step">
            <header className="co-step-head">
              <span className="co-step-num">4</span>
              <div>
                <h2>Finish</h2>
                <p>One more look and you are done.</p>
              </div>
            </header>
            <div className="co-step-body">
              <div className="field">
                <label className="label" htmlFor="co-note">
                  Order note <span className="muted">(optional)</span>
                </label>
                <textarea id="co-note" className="textarea" rows={3} maxLength={200} value={note} onChange={(e) => setNote(e.target.value.slice(0, 200))} placeholder="Anything we should know? e.g. “I'm online after 6pm CET”" />
                <span className="hint co-counter">{note.length}/200</span>
              </div>
              <label className={`checkbox co-tos ${touched && !tos ? 'is-missing' : ''}`}>
                <input type="checkbox" checked={tos} onChange={(e) => setTos(e.target.checked)} />
                <span>
                  I accept the <Link to="/terms">Terms of Service</Link> and the <Link to="/refund-policy">Refund Policy</Link>. I understand these are virtual goods delivered in-game on {config.serverName}, I expressly request delivery to start as soon as my payment is confirmed, and I acknowledge that my right of withdrawal ends once delivery has begun.
                </span>
              </label>
              {formErr && (
                <div className="alert alert-danger" role="alert">
                  <Icon name="warning" size={18} /> {formErr}
                </div>
              )}
              <button type="submit" className="btn btn-primary btn-lg btn-block co-place" disabled={!canPlace}>
                {placing ? (
                  <>
                    <span className="spinner" /> Placing order…
                  </>
                ) : (
                  <>
                    <Icon name="lock" size={16} /> {isFree ? 'Place free order' : `Place order · ${fmt(total)}`}
                  </>
                )}
              </button>
              {blocker && !placing && <p className="co-missing">{blocker}</p>}
              <p className="co-secure">
                <Icon name="shield" size={13} /> No account needed · your details are only used to deliver this order.
              </p>
            </div>
          </section>
        </div>

        <div className="co-side">
          <OrderSummary quote={quote} live={sq.live} loading={sq.loading} feePercent={isFree ? undefined : method?.feePercent} feeName={method?.name} sticky warnings={sq.live ? quote.warnings : undefined} />
        </div>
      </form>

      <div className="co-bar">
        <div className="co-bar-total">
          <span>Total</span>
          <strong>{fmt(total)}</strong>
        </div>
        <button type="button" className="btn btn-primary btn-lg" disabled={!canPlace} onClick={() => void place()}>
          {placing ? <span className="spinner" /> : 'Place order'}
        </button>
      </div>
    </div>
  );
}
