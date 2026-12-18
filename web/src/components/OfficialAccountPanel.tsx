import { randomUuid } from '../utils/uuid';
import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { establishWebSession } from '../auth';

export interface OfficialStatus {
  state: 'logged_out' | 'active' | 'pending_payment' | 'expired' | 'revoked' | 'unavailable';
  account: { email: string; displayName?: string } | null;
  entitlement: { plan: string | null; expiresAt: string | null; trialUsed?: boolean } | null;
  reason?: string;
}
interface Plan { plan: 'trial' | 'monthly' | 'annual'; amountCny: string; duration: string; payment: string }
interface PaymentView {
  hubOrderNo: string;
  attempt: number;
  status: 'pending' | 'paid' | 'refunded' | 'closed';
  amountCents: number;
  qrCodeUrl: string | null;
  expiresAt: string | null;
  paidAt: string | null;
  channelOrderNo: string | null;
}
interface OrderView {
  orderId: string;
  plan: 'trial' | 'monthly' | 'annual';
  amountCny: string;
  currency: string;
  status: string;
  createdAt: string;
  payment: PaymentView | null;
}
const stateLabels = { logged_out: '未登录官方账号', active: '权益有效', pending_payment: '尚未开通权益', expired: '权益已到期', revoked: '权益已撤销', unavailable: '权益待核验' };
const planLabels = { trial: '7 天试用', monthly: '月度订阅', annual: '年度订阅', internal_perpetual: '内部永久权益' };
const orderStatusLabels: Record<string, string> = { pending_payment: '待支付', paid: '已支付', refunded: '已退款', closed: '已关闭', confirmed: '已确认' };
const MAX_QR_REOPEN = 3;

async function request<T>(path: string, body?: unknown): Promise<T> {
  const send = () => fetch(`/api/official-auth/${path}`, {
    method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  let response = await send();
  if (response.status === 401) {
    // The local transport session lives in Server memory, so a restart makes an
    // already-open tab's cookie unknown without an error the user can act on.
    // Re-establish it once and resend: the 401 came from the session gate, so
    // neither a login nor an order was executed yet.
    const session = await establishWebSession().catch(() => null);
    if (session) response = await send();
  }
  const value = response.status === 204 ? null : await response.json();
  if (!response.ok) {
    const error = new Error(value?.message
      ?? (response.status === 401 ? '本机登录已过期，请刷新页面重新登录。' : '官方账号服务暂时不可用，请稍后重试。')) as Error & { retryAfterSeconds?: number };
    if (typeof value?.retryAfterSeconds === 'number') error.retryAfterSeconds = value.retryAfterSeconds;
    throw error;
  }
  return value as T;
}

export function OfficialAccountPanel({ onStatus }: { onStatus: (status: OfficialStatus | null) => void }) {
  const [status, setStatus] = useState<OfficialStatus | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [plans, setPlans] = useState<Plan[]>([]);
  const [ordersList, setOrdersList] = useState<OrderView[]>([]);
  const [ordersTab, setOrdersTab] = useState<'pending' | 'paid'>('pending');
  const [ordersError, setOrdersError] = useState('');
  const [payment, setPayment] = useState<{ order: OrderView; qr: string; expiresAt: string | null } | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const payDialog = useRef<HTMLDialogElement>(null);
  const ordersDialog = useRef<HTMLDialogElement>(null);
  const orderKeys = useRef(new Map<string, string>());
  const reopenCount = useRef(0);
  const refresh = useCallback(async () => {
    try {
      const value = await request<OfficialStatus>('status');
      setStatus(previous => JSON.stringify(previous) === JSON.stringify(value) ? previous : value);
      onStatus(value);
    }
    catch { setStatus(null); onStatus(null); }
  }, [onStatus]);
  useEffect(() => {
    void refresh();
    // Only reads the local projection; does not poll the official entitlement service.
    const timer = setInterval(() => void refresh(), 5000);
    window.addEventListener('focus', refresh);
    return () => { clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [refresh]);
  // 进入客户端页面即刷新权益：已登录时由本机 Server 在线核验官方权益，
  // 未登录只读本机投影，不产生官方网络流量。
  useEffect(() => {
    let cancelled = false;
    void request<OfficialStatus>('verify', {})
      .then(value => { if (!cancelled) { setStatus(value); onStatus(value); } })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [onStatus]);
  const loadOrders = useCallback(async () => {
    try {
      const value = await request<{ orders: OrderView[] }>('orders');
      setOrdersList(value.orders);
      setOrdersError('');
    } catch (cause) { setOrdersList([]); setOrdersError(cause instanceof Error ? cause.message : ''); }
  }, []);
  const startPayment = useCallback(async (orderId: string) => {
    const value = await request<{ order: OrderView; payment: PaymentView | null }>(`orders/${orderId}/pay`, {});
    if (value.order.status === 'paid' || value.payment?.status === 'paid') {
      setPayment(null); setMessage('支付成功，权益已开通。'); void refresh();
      return;
    }
    if (!value.payment?.qrCodeUrl) throw new Error('支付二维码获取失败，请稍后重试。');
    setPayment({ order: value.order, qr: value.payment.qrCodeUrl, expiresAt: value.payment.expiresAt });
    setError('');
  }, [refresh]);
  const cancelPending = useCallback(async (orderId: string) => {
    await request(`orders/${orderId}/close`, {});
    // 取消的正是当前展示二维码的那笔订单时，二维码必须一起收起——否则它会
    // 指向一张已经作废的订单。
    setPayment(current => (current && current.order.orderId === orderId ? null : current));
    setMessage('订单已取消。');
    await loadOrders();
  }, [loadOrders]);
  // Poll the order while a QR is open; the server reconciles with the payment hub and refreshes entitlement on confirmation.
  useEffect(() => {
    if (!payment) return;
    let cancelled = false;
    const timer = setInterval(async () => {
      if (cancelled) return;
      try {
        const value = await request<{ order: OrderView; payment: PaymentView | null }>(`orders/${payment.order.orderId}`);
        if (cancelled) return;
        if (value.order.status === 'paid' || value.payment?.status === 'paid') {
          setPayment(null); setMessage('支付成功，权益已开通。');
          await request('verify', {}).catch(() => undefined);
          void refresh(); void loadOrders();
          return;
        }
        // 订单在服务端被关闭或退款：二维码已作废，收起并停止轮询。
        if (value.order.status === 'closed' || value.order.status === 'refunded') {
          setPayment(null);
          setMessage(value.order.status === 'refunded' ? '订单已退款。' : '订单已关闭。');
          void loadOrders();
          return;
        }
        if (value.payment?.expiresAt && Date.parse(value.payment.expiresAt) <= Date.now()) {
          if (reopenCount.current < MAX_QR_REOPEN) { reopenCount.current += 1; await startPayment(payment.order.orderId); }
          else setMessage('二维码已过期，请点击“刷新二维码”重新支付。');
        }
      } catch { /* transient errors keep polling */ }
    }, 4000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [payment, refresh, startPayment, loadOrders]);
  useEffect(() => {
    if (!payment?.qr) { setQrDataUrl(''); return; }
    let cancelled = false;
    QRCode.toDataURL(payment.qr, { width: 220, margin: 1 }).then(url => { if (!cancelled) setQrDataUrl(url); }).catch(() => { if (!cancelled) setQrDataUrl(''); });
    return () => { cancelled = true; };
  }, [payment?.qr]);
  // The payment QR pops as its own centered dialog; closing the account dialog cancels an open QR too.
  useEffect(() => {
    if (payment) payDialog.current?.showModal();
    else payDialog.current?.close();
  }, [payment]);
  const open = () => {
    dialog.current?.showModal();
    setError('');
    void request<{ plans: Plan[] }>('plans').then(value => setPlans(value.plans)).catch(cause => setError(cause.message));
    void loadOrders();
  };
  const openOrders = () => {
    ordersDialog.current?.showModal();
    setOrdersError('');
    void loadOrders();
  };
  const act = async (operation: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError(''); setMessage('');
    try { await operation(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '操作失败，请重试。'); }
    finally { setBusy(false); await refresh(); }
  };
  const choosePlan = (plan: Plan) => act(async () => {
    if (plan.plan === 'trial') {
      const key = orderKeys.current.get(plan.plan) ?? randomUuid();
      orderKeys.current.set(plan.plan, key);
      const order = await request<{ orderId: string; status: string; amountCny: string }>('orders', { plan: plan.plan, idempotencyKey: key });
      orderKeys.current.delete(plan.plan);
      setMessage(order.status === 'confirmed' ? '7 天试用已开通。' : `订单 ${order.orderId} 已创建。`);
      return;
    }
    const key = orderKeys.current.get(plan.plan) ?? randomUuid();
    orderKeys.current.set(plan.plan, key);
    const order = await request<{ orderId: string; status: string; amountCny: string }>('orders', { plan: plan.plan, idempotencyKey: key });
    orderKeys.current.delete(plan.plan);
    reopenCount.current = 0;
    await startPayment(order.orderId);
    void loadOrders();
  });
  // 邮箱验证码 60 秒重发锁（服务端 Retry-After 缺失时的兜底值）。
  useEffect(() => {
    if (countdown <= 0) return;
    const timer = setInterval(() => setCountdown(value => (value > 0 ? value - 1 : 0)), 1000);
    return () => clearInterval(timer);
  }, [countdown > 0]);
  const sendCode = () => act(async () => {
    try {
      const value = await request<{ sent: boolean; expiresIn: number }>('email/code', { email });
      setCodeSent(true);
      setCountdown(60);
      setMessage(`验证码已发送至 ${email}，${Math.max(1, Math.round(value.expiresIn / 60))} 分钟内有效，请留意垃圾邮件文件夹。`);
    } catch (cause) {
      const retryAfter = (cause as { retryAfterSeconds?: number }).retryAfterSeconds;
      if (!retryAfter) throw cause;
      // 同步倒计时：按钮在锁窗内不可点，避免重复点击持续消耗每 IP 限频。
      setCountdown(retryAfter);
      throw new Error(`请求过于频繁，请 ${retryAfter} 秒后重试。`);
    }
  });
  const submitAuth = () => act(async () => {
    if (registering && !codeSent) throw new Error('请先获取邮箱验证码。');
    if (registering) await request('register', { email, password, code: otpCode });
    const projection = await request<OfficialStatus>('login', { email, password });
    setPassword(''); setOtpCode(''); setCodeSent(false); setCountdown(0); setRegistering(false); orderKeys.current.clear();
    // 登录成功后由本机 Server 在线核验权益，这里直接反映核验后的状态。
    setMessage(projection.state === 'active' ? '已登录，权益已刷新。' : `已登录，${stateLabels[projection.state]}。`);
  });
  const active = status?.state === 'active';
  // 试用是每账号一次的激活：服务端给出 trialUsed 时按它判定，旧服务端回落到"当前权益就是试用"。
  const trialSpent = Boolean(status?.entitlement?.trialUsed) || status?.entitlement?.plan === 'trial';
  return <>
    <div className="official-account-bar">
      <span><span className="official-indicator" data-active={active} />{status ? stateLabels[status.state] : '正在确认官方账号状态'}</span>
      <button type="button" onClick={open}>{status?.account ? '账号与订阅' : '登录 / 注册'}</button>
    </div>
    <dialog ref={dialog} className="official-account-dialog" aria-labelledby="official-account-title" onClose={() => { setPassword(''); setOtpCode(''); setCodeSent(false); setCountdown(0); setRegistering(false); setPayment(null); }}>
      <header><div><small>METAWORK ACCOUNT</small><h2 id="official-account-title">账号与订阅</h2></div><button type="button" aria-label="关闭账号窗口" onClick={() => dialog.current?.close()}>关闭</button></header>
      <p className="official-note">此账号供本机的 Web、Desktop、TUI 和飞书共用。Server 重启后需重新登录；本机历史数据继续保留。</p>
      {!status?.account ? <form onSubmit={event => {
        event.preventDefault();
        void submitAuth();
      }}>
        <label htmlFor="official-email">邮箱</label>
        <input id="official-email" type="email" value={email} maxLength={254} required autoComplete="username" onChange={event => setEmail(event.target.value.trim())} />
        {registering && <>
          <label htmlFor="official-otp">邮箱验证码</label>
          <div className="official-actions">
            <input id="official-otp" type="text" inputMode="numeric" value={otpCode} maxLength={6} required autoComplete="one-time-code"
              pattern="[0-9]{6}" title="6 位邮箱验证码" placeholder="6 位验证码"
              onChange={event => setOtpCode(event.target.value.replace(/\D/gu, ''))} />
            <button type="button" disabled={busy || countdown > 0 || !email} onClick={() => void sendCode()}>
              {countdown > 0 ? `${countdown} 秒后重发` : '获取验证码'}
            </button>
          </div>
        </>}
        <label htmlFor="official-password">密码{registering ? '（12–128 位）' : ''}</label>
        <input id="official-password" type="password" value={password} minLength={registering ? 12 : undefined} maxLength={128} required autoComplete={registering ? 'new-password' : 'current-password'} onChange={event => setPassword(event.target.value)} />
        <div className="official-actions"><button className="primary" disabled={busy || (registering && !codeSent)} type="submit">{busy ? '处理中…' : registering ? '注册并登录' : '登录'}</button><button disabled={busy} type="button" onClick={() => { setRegistering(!registering); setCodeSent(false); setError(''); }}>{registering ? '已有账号，去登录' : '创建账号'}</button></div>
      </form> : <section className="official-current">
        <strong>{status.account.email}</strong><p>{stateLabels[status.state]} · {status.entitlement?.plan ? planLabels[status.entitlement.plan as keyof typeof planLabels] : '未选择套餐'}</p>
        {status.entitlement?.expiresAt && <p>到期时间：{new Date(status.entitlement.expiresAt).toLocaleString()}</p>}
        <div className="official-actions"><button type="button" disabled={busy} onClick={() => void act(async () => { await request('verify', {}); setMessage('核验已完成，请查看当前权益状态。'); })}>刷新权益</button><button type="button" disabled={busy} onClick={openOrders}>订单列表</button><button type="button" disabled={busy} onClick={() => void act(async () => { await request('logout', {}); orderKeys.current.clear(); setMessage('已退出。新增工作已暂停，正在执行的工作将安全收尾。'); })}>退出账号</button></div>
      </section>}
      <section aria-label="订阅套餐" className="official-plans">
        {plans.map(plan => <article key={plan.plan}>
          <h3>{planLabels[plan.plan]}</h3>
          <p className="official-price">¥{plan.amountCny}<small> / {plan.duration}</small></p>
          {plan.plan === 'trial' && <p>每个账号仅可开通一次</p>}
          <button type="button" disabled={!status?.account || busy || (plan.plan === 'trial' && (trialSpent || active))} onClick={() => void choosePlan(plan)}>
            {plan.plan === 'trial' ? (trialSpent ? '试用不可重复开通' : active ? '已有有效权益' : '开通试用') : '订阅'}
          </button>
        </article>)}
      </section>
      {error && <p role="alert" className="official-error">{error}</p>}
      {message && <p role="status" className="official-message">{message}</p>}
      {status?.reason && <p className="official-note">{status.reason}</p>}
      <footer>订阅包含软件使用权及合理额度的 MetaWork 内置 AI；Manager / Executor 的模型费用另计。退款请联系客服。使用内置 AI 时，仅当前操作所需文本及模型公开资料会发送至官方服务及其模型供应商；官方不记录输入正文，用量元数据保留 30 天。</footer>
    </dialog>
    <dialog ref={payDialog} className="official-payment-dialog" aria-labelledby="official-payment-title" onClose={() => setPayment(null)}>
      {payment && <>
        <h2 id="official-payment-title">支付</h2>
        <p className="official-price">¥{payment.order.amountCny}<small> / {planLabels[payment.order.plan]}</small></p>
        {qrDataUrl ? <img src={qrDataUrl} alt="微信支付二维码" width={220} height={220} /> : <p className="official-note">二维码生成中…</p>}
        <p className="official-note">请使用微信扫码完成支付，支付成功后本页自动开通权益。</p>
        <div className="official-actions">
          <button type="button" disabled={busy} onClick={() => void act(async () => { reopenCount.current = 0; await startPayment(payment.order.orderId); })}>刷新二维码</button>
          <button type="button" onClick={() => setPayment(null)}>取消支付</button>
        </div>
      </>}
    </dialog>
    <dialog ref={ordersDialog} className="official-orders-dialog" aria-labelledby="official-orders-title" onClose={() => setOrdersTab('pending')}>
      <header><div><small>METAWORK ORDERS</small><h2 id="official-orders-title">订单列表</h2></div><button type="button" aria-label="关闭订单列表" onClick={() => ordersDialog.current?.close()}>关闭</button></header>
      {ordersError && <p role="alert" className="official-error">{ordersError}</p>}
      <div className="official-tabs" role="tablist" aria-label="订单类型">
        <button type="button" role="tab" aria-selected={ordersTab === 'pending'} onClick={() => setOrdersTab('pending')}>待支付</button>
        <button type="button" role="tab" aria-selected={ordersTab === 'paid'} onClick={() => setOrdersTab('paid')}>已支付</button>
      </div>
      {ordersTab === 'pending' ? <>
        {ordersList.filter(order => order.status === 'pending_payment').map(order => <div key={order.orderId} className="official-order-row">
          <span>{planLabels[order.plan]} · ¥{order.amountCny} · {new Date(order.createdAt).toLocaleString()}</span>
          <span className="official-actions">
            <button type="button" disabled={busy} onClick={() => void act(async () => { reopenCount.current = 0; await startPayment(order.orderId); })}>继续支付</button>
            <button type="button" disabled={busy} onClick={() => void act(async () => { await cancelPending(order.orderId); void loadOrders(); })}>取消订单</button>
          </span>
        </div>)}
        {ordersList.filter(order => order.status === 'pending_payment').length === 0 && <p className="official-note">暂无待支付订单。</p>}
      </> : <>
        {ordersList.filter(order => order.status === 'paid' || order.status === 'refunded').map(order => <div key={order.orderId} className="official-order-row">
          <span>{planLabels[order.plan]} · ¥{order.amountCny} · {orderStatusLabels[order.status] ?? order.status} · {new Date(order.createdAt).toLocaleString()}</span>
          {order.status === 'refunded' && <span className="official-note">已退款，请联系客服核对</span>}
        </div>)}
        {ordersList.filter(order => order.status === 'paid' || order.status === 'refunded').length === 0 && <p className="official-note">暂无已支付订单。</p>}
      </>}
      <p className="official-note">退款请联系客服；二维码 30 分钟有效，过期后可继续支付换新码。</p>
    </dialog>
  </>;
}
