(() => {
  const LS_KEY = 'gb2api_token';
  let token = localStorage.getItem(LS_KEY) || '';
  let activeTab = 'settings';
  let backend = 'api2.cursor.sh';
  let serverHasToken = false;

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  const TITLES = {
    settings: '设置 / 登录',
    account: '账户信息',
    usage: '用量额度',
    models: '模型列表',
    playground: '在线测试',
  };

  function showToast(msg, type = 'ok') {
    const t = $('#toast');
    t.textContent = msg;
    t.className = `toast ${type === 'err' ? 'err' : ''} show`;
    setTimeout(() => t.classList.remove('show'), 3200);
  }

  async function api(path, opts = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(path, {
      ...opts,
      headers: { ...headers, ...(opts.headers || {}) },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      let err = text;
      try { err = JSON.parse(text).error?.message || text; } catch {}
      throw new Error(err || `HTTP ${res.status}`);
    }
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json')) return res.json();
    return res.text();
  }

  function formatDate(ts) {
    if (!ts) return '-';
    const d = new Date(Number(ts) * 1000);
    return isNaN(d.getTime()) ? String(ts) : d.toLocaleString('zh-CN');
  }

  function formatDateMs(ms) {
    if (!ms) return '-';
    const d = new Date(Number(ms));
    return isNaN(d.getTime()) ? String(ms) : d.toLocaleString('zh-CN');
  }

  function centsToDollars(cents) {
    if (cents == null) return '-';
    return `$${(Number(cents) / 100).toFixed(2)}`;
  }

  function yesNo(v) {
    return v ? '是' : '否';
  }

  function stageName(stage) {
    const map = {
      'LIMIT_HIT_STAGE_UNSPECIFIED': '-',
      'LIMIT_HIT_STAGE_NOT_LIMITED': '未受限',
      'LIMIT_HIT_STAGE_SOFT_LIMIT': '软性限制',
      'LIMIT_HIT_STAGE_HARD_LIMIT': '硬性限制',
      'LIMIT_HIT_STAGE_USAGE_LIMIT_POLICY': '用量策略限制',
    };
    return map[stage] || stage || '-';
  }

  function escapeHtml(s) {
    if (s == null) return '';
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function setToken(t) {
    token = t.trim();
    localStorage.setItem(LS_KEY, token);
    updateConnectionUI();
  }

  function setConnectionStatus(ok, msg) {
    const pill = $('#statusPill');
    const dot = $('#connDot');
    const text = msg || (ok ? '已连接' : '未连接');
    if (pill) {
      pill.className = `status-pill ${ok ? 'ok' : ''}`;
      pill.innerHTML = `<span class="dot"></span> ${escapeHtml(text)}`;
    }
    if (dot) dot.className = `connection-dot ${ok ? 'ok' : ''}`;
  }

  function updateConnectionUI() {
    setConnectionStatus(!!token, token ? '已配置 Token' : '未配置 Token');
  }

  function updateTitle() {
    $('#pageTitle').textContent = TITLES[activeTab];
  }

  function showSkeleton(id) {
    return `<div id="${id}" class="skeleton"></div>`;
  }

  function hero(title, subtitle) {
    return `
      <div class="card" style="background:linear-gradient(135deg, rgba(34,197,94,0.10) 0%, rgba(15,23,42,0.45) 60%); border-color:rgba(34,197,94,0.18);">
        <h3>${escapeHtml(title)}</h3>
        <p style="margin:0;color:var(--text-muted);font-size:14px;line-height:1.6">${escapeHtml(subtitle)}</p>
      </div>
    `;
  }

  // ---------------------------------------------------------------------------
  // Settings
  // ---------------------------------------------------------------------------
  function updateServerTokenStatus() {
    const el = $('#serverTokenStatus');
    if (!el) return;
    if (token) {
      el.innerHTML = '<span class="badge">本地 Token 已保存</span>';
    } else if (serverHasToken) {
      el.innerHTML = '<span class="badge">服务器已配置 Token（可不填）</span>';
    } else {
      el.innerHTML = '<span style="color:var(--danger)">未配置 Token，请先粘贴</span>';
    }
  }

  function renderSettings() {
    $('#main').innerHTML = hero('设置 / 登录', '粘贴 Cursor/Grok Bot access token 到本地浏览器中。也可以不填，让本地服务使用启动时配置的 CURSOR_ACCESS_TOKEN。') +
      `<div class="card">
        <h3>Access Token</h3>
        <div class="form-row">
          <label>Token（从 local-api/local-token.json 复制 accessToken 粘贴）</label>
          <input id="tokenInput" type="password" value="${escapeHtml(token)}" placeholder="Bearer 后面的字符串">
        </div>
        <div style="margin-bottom:14px;color:var(--text-muted);font-size:13px">
          状态：<span id="serverTokenStatus">检测中…</span>
        </div>
        <div class="actions">
          <button class="btn btn-primary" id="saveTokenBtn">保存并连接</button>
          <button class="btn btn-secondary" id="testConnBtn">测试连接</button>
          <button class="btn btn-secondary" id="clearTokenBtn">清除本地 Token</button>
        </div>
      </div>

      <div class="card">
        <h3>本地服务信息</h3>
        <div class="grid-2">
          <div class="metric"><div class="label">Dashboard</div><div class="value mono"><a href="/dashboard" style="color:var(--accent)">/dashboard</a></div></div>
          <div class="metric"><div class="label">API Base</div><div class="value mono">http://${location.host}/v1</div></div>
          <div class="metric"><div class="label">Models Endpoint</div><div class="value mono">/v1/models</div></div>
          <div class="metric"><div class="label">Chat Endpoint</div><div class="value mono">/v1/chat/completions</div></div>
        </div>
      </div>`;

    updateServerTokenStatus();

    $('#saveTokenBtn').onclick = () => {
      setToken($('#tokenInput').value);
      updateServerTokenStatus();
      showToast('Token 已保存');
    };
    $('#clearTokenBtn').onclick = () => {
      setToken('');
      $('#tokenInput').value = '';
      updateServerTokenStatus();
      showToast('本地 Token 已清除（服务仍可使用环境变量 Token）');
    };
    $('#testConnBtn').onclick = async () => {
      setToken($('#tokenInput').value);
      updateServerTokenStatus();
      try {
        await api('/v1/models');
        setConnectionStatus(true, '连接成功');
        showToast('连接成功，模型列表已获取');
      } catch (e) {
        setConnectionStatus(false, '连接失败');
        showToast('连接失败：' + e.message, 'err');
      }
    };
  }

  // ---------------------------------------------------------------------------
  // Account
  // ---------------------------------------------------------------------------
  async function renderAccount() {
    $('#main').innerHTML = hero('账户信息', '从 Cursor Dashboard 拉取的个人资料、Fast Requests 和用量限制。') + showSkeleton('accountContent');
    try {
      const data = await api('/api/account');
      $('#accountContent').className = '';
      $('#accountContent').innerHTML = buildAccountHTML(data);
    } catch (e) {
      $('#accountContent').className = '';
      $('#accountContent').innerHTML = `<div class="card" style="border-color:var(--danger);color:var(--danger)">加载失败：${escapeHtml(e.message)}</div>`;
    }
  }

  function buildAccountHTML(data) {
    const p = data.profile || {};
    const f = data.fastRequests || {};
    const sections = [];

    sections.push(`
      <div class="card">
        <h3>个人资料</h3>
        <div class="grid-2">
          <div class="metric"><div class="label">Email</div><div class="value">${escapeHtml(p.email || '-')}</div></div>
          <div class="metric"><div class="label">显示名称</div><div class="value">${escapeHtml(p.displayName || `${p.first_name || ''} ${p.last_name || ''}`.trim() || '-')}</div></div>
          <div class="metric"><div class="label">用户 ID</div><div class="value mono" style="font-size:14px">${escapeHtml(p.user_id || p.workos_id || '-')}</div></div>
          <div class="metric"><div class="label">订阅计划</div><div class="value">${escapeHtml(p.membership_type || '-')}</div></div>
          <div class="metric"><div class="label">国家 / 地区</div><div class="value">${escapeHtml(p.country || '-')}</div></div>
          <div class="metric"><div class="label">邮件类型</div><div class="value">${escapeHtml(p.email_domain_type || '-')}</div></div>
          <div class="metric"><div class="label">企业用户</div><div class="value">${p.is_enterprise_user ? '是' : '否'}</div></div>
          <div class="metric"><div class="label">注册时间</div><div class="value">${formatDate(p.created_at)}</div></div>
        </div>
      </div>
    `);

    if (f.request_quota != null) {
      const available = Number(f.request_quota) > 0;
      sections.push(`
        <div class="card">
          <h3>Fast Requests 配额</h3>
          <div class="grid-3">
            <div class="metric"><div class="label">配额</div><div class="value" style="color:var(--accent)">${escapeHtml(String(f.request_quota))}</div></div>
            <div class="metric"><div class="label">类型</div><div class="value">按请求额度</div></div>
            <div class="metric"><div class="label">状态</div><div class="value" style="color:${available ? 'var(--accent)' : 'var(--danger)'}">${available ? '可用' : '不可用'}</div></div>
          </div>
        </div>
      `);
    }

    sections.push(`
      <div class="card">
        <h3>原始数据</h3>
        <pre class="json-block mono">${escapeHtml(JSON.stringify(data, null, 2))}</pre>
      </div>
    `);

    return sections.join('');
  }

  // ---------------------------------------------------------------------------
  // Usage
  // ---------------------------------------------------------------------------
  async function renderUsage() {
    $('#main').innerHTML = hero('用量额度', '查看 Fast Requests 配额、消费限额策略和剩余可用额度。') + showSkeleton('usageContent');
    try {
      const data = await api('/api/account');
      $('#usageContent').className = '';
      $('#usageContent').innerHTML = buildUsageHTML(data);
    } catch (e) {
      $('#usageContent').className = '';
      $('#usageContent').innerHTML = `<div class="card" style="border-color:var(--danger);color:var(--danger)">加载失败：${escapeHtml(e.message)}</div>`;
    }
  }

  function buildUsageHTML(data) {
    const u = data.usage || {};
    const f = data.fastRequests || {};
    const h = data.hardLimit || {};
    const s = u.usage_limit_policy_status || {};
    const sections = [];

    // 1. Fast Requests 配额
    sections.push(`
      <div class="card">
        <h3>Fast Requests 配额</h3>
        <div class="grid-3">
          <div class="metric"><div class="label">配额</div><div class="value" style="color:var(--accent)">${f.request_quota != null ? escapeHtml(String(f.request_quota)) : '-'}</div></div>
          <div class="metric"><div class="label">类型</div><div class="value">${f.request_quota != null ? '按请求额度' : '-'}</div></div>
          <div class="metric"><div class="label">状态</div><div class="value" style="color:var(--accent)">${f.request_quota != null ? (f.request_quota > 0 ? '可用' : '不可用') : '-'}</div></div>
        </div>
      </div>
    `);

    // 2. On-demand spend limit
    const current = s.current_on_demand_limit_cents;
    const min = s.on_demand_min_cents;
    const max = s.on_demand_max_cents;
    const recommended = s.recommended_on_demand_limit_cents;
    const hasRange = current != null || recommended != null || min != null || max != null;
    const rangeStr =
      (min != null && max != null) ? `${centsToDollars(min)} - ${centsToDollars(max)}` :
      (min != null) ? centsToDollars(min) :
      (max != null) ? centsToDollars(max) :
      '-';

    const tags = [];
    if (s.can_configure_spend_limit) tags.push('<span class="tag green">可配置限额</span>');
    if (s.can_adjust_on_demand) tags.push('<span class="tag green">支持按需调整</span>');
    if (s.is_in_slow_pool) tags.push('<span class="tag orange">慢速池</span>');

    sections.push(`
      <div class="card">
        <h3>按需消费限额</h3>
        ${hasRange ? `
          <div class="grid-3">
            <div class="metric"><div class="label">当前限额</div><div class="value">${centsToDollars(current)}</div></div>
            <div class="metric"><div class="label">推荐限额</div><div class="value" style="color:var(--info)">${centsToDollars(recommended)}</div></div>
            <div class="metric"><div class="label">可调范围</div><div class="value">${rangeStr}</div></div>
          </div>
        ` : '<div class="empty">未配置按需消费限额</div>'}
        ${tags.length ? `<div style="margin-top:14px;display:flex;flex-wrap:wrap;gap:8px">${tags.join('')}</div>` : ''}
      </div>
    `);

    // 3. Usage policy status
    const allowedModels = Array.isArray(s.allowed_model_ids) && s.allowed_model_ids.length
      ? s.allowed_model_ids.map(escapeHtml).join(' · ')
      : '-';

    sections.push(`
      <div class="card">
        <h3>用量策略状态</h3>
        <div class="grid-3">
          <div class="metric"><div class="label">策略类型</div><div class="value">${escapeHtml(s.limit_type || '-')}</div></div>
          <div class="metric"><div class="label">限制阶段</div><div class="value" style="color:${s.stage === 'LIMIT_HIT_STAGE_NOT_LIMITED' ? 'var(--accent)' : s.stage === 'LIMIT_HIT_STAGE_HARD_LIMIT' ? 'var(--danger)' : 'var(--warning)'}">${stageName(s.stage)}</div></div>
          <div class="metric"><div class="label">重置时间</div><div class="value">${formatDateMs(s.reset_at_ms)}</div></div>
          ${s.reset_days_remaining != null ? `<div class="metric"><div class="label">剩余天数</div><div class="value">${s.reset_days_remaining} 天</div></div>` : ''}
          <div class="metric" style="grid-column:1/-1"><div class="label">允许模型</div><div class="value" style="font-size:13px">${allowedModels}</div></div>
        </div>
        ${s.tray_label ? `<div style="margin-top:14px;padding:12px;background:rgba(59,130,246,0.08);border-radius:10px;border:1px solid rgba(59,130,246,0.2)"><strong>${escapeHtml(s.tray_label)}</strong><div style="margin-top:4px;color:var(--text-muted);font-size:13px">${escapeHtml(s.tray_description || '')}</div></div>` : ''}
        ${s.error_title ? `<div style="margin-top:14px;padding:12px;background:rgba(239,68,68,0.08);border-radius:10px;border:1px solid rgba(239,68,68,0.2);color:var(--danger)"><strong>${escapeHtml(s.error_title)}</strong><div style="margin-top:4px;font-size:13px;opacity:.9">${escapeHtml(s.error_detail || '')}</div></div>` : ''}
      </div>
    `);

    // 4. Hard limit / team quota
    if (Object.keys(h).length) {
      sections.push(`
        <div class="card">
          <h3>硬限制 / 团队配额</h3>
          <div class="grid-3">
            <div class="metric"><div class="label">硬限额</div><div class="value">${h.hard_limit != null ? escapeHtml(String(h.hard_limit)) : '-'}</div></div>
            <div class="metric"><div class="label">允许按量计费</div><div class="value" style="color:${h.no_usage_based_allowed ? 'var(--danger)' : 'var(--accent)'}">${h.no_usage_based_allowed ? '否' : '是'}</div></div>
            <div class="metric"><div class="label">每人每月限额</div><div class="value">${h.per_user_monthly_limit_dollars != null ? '$' + escapeHtml(String(h.per_user_monthly_limit_dollars)) : '-'}</div></div>
            <div class="metric"><div class="label">动态团队限额</div><div class="value">${yesNo(h.is_dynamic_team_limit)}</div></div>
            <div class="metric"><div class="label">onboarding 信用未认领</div><div class="value">${yesNo(h.has_pending_setup_onboarding_credit_claim)}</div></div>
            <div class="metric"><div class="label">新用户优惠</div><div class="value">${h.is_setup_promo_active ? centsToDollars(h.setup_promo_amount_cents) + (h.setup_promo_credit_validity_days ? ' / ' + h.setup_promo_credit_validity_days + '天' : '') : '否'}</div></div>
          </div>
        </div>
      `);
    }

    // 5. Active grants
    const grants = u.active_grants || [];
    if (grants.length) {
      const grantCards = grants.map(g => `
        <div class="metric">
          <div class="label">${escapeHtml(g.grant_type || 'Grant')}</div>
          <div class="value" style="font-size:18px">${centsToDollars(g.remaining_cents)} <span style="font-size:13px;color:var(--text-muted)">/ ${centsToDollars(g.total_cents)}</span></div>
          <div class="sub">过期 ${formatDateMs(g.expires_at_ms)} · 可用模型 ${(g.allowed_model_ids || []).map(escapeHtml).join(' · ') || '-'}</div>
        </div>
      `).join('');
      sections.push(`<div class="card"><h3>可用额度（Active Grants）</h3><div class="grid-3">${grantCards}</div></div>`);
    } else {
      sections.push(`<div class="card"><h3>可用额度（Active Grants）</h3><div class="empty">当前没有 active credit grants</div></div>`);
    }

    // 6. Sand 用量状态（实时）
    const su = data.sandUsageStatus || {};
    if (Object.keys(su).length) {
      sections.push(`
        <div class="card">
          <h3>Sand 用量状态</h3>
          <div class="grid-3">
            <div class="metric"><div class="label">用量百分比</div><div class="value" style="color:${(su.usage_percent || 0) > 90 ? 'var(--danger)' : (su.usage_percent || 0) > 70 ? 'var(--warning)' : 'var(--accent)'}">${su.usage_percent != null ? su.usage_percent.toFixed(2) + '%' : '-'}</div></div>
            <div class="metric"><div class="label">是否有可用用量</div><div class="value" style="color:${su.has_available_usage ? 'var(--accent)' : 'var(--danger)'}">${su.has_available_usage ? '是' : '否'}</div></div>
            <div class="metric"><div class="label">下期重置</div><div class="value">${su.next_reset_timestamp_utc ? formatDateMs(new Date(su.next_reset_timestamp_utc).getTime()) : '-'}</div></div>
          </div>
          <div class="progress-wrap" style="margin-top:18px">
            <div class="progress-bar" style="width:${Math.min(100, su.usage_percent || 0)}%; background:${(su.usage_percent || 0) > 90 ? 'var(--danger)' : (su.usage_percent || 0) > 70 ? 'var(--warning)' : 'var(--accent)'}; box-shadow:0 0 12px ${(su.usage_percent || 0) > 90 ? 'var(--danger)' : (su.usage_percent || 0) > 70 ? 'var(--warning)' : 'var(--accent)'}"></div>
          </div>
          <div style="margin-top:10px;color:var(--text-muted);font-size:12px">本地 API 的 x-cursor-client-type=sand，调用 Grok-4.5 / cursor-grok 系列会消耗此 Sand 额度。</div>
        </div>
      `);
    }

    // 7. 当前周期用量
    const cpu = data.currentPeriodUsage || {};
    if (Object.keys(cpu).length) {
      const plan = cpu.plan_usage || {};
      const spend = cpu.spend_limit_usage || {};
      const autoPct = plan.auto_percent_used || 0;
      const apiPct = plan.api_percent_used || 0;
      const totalPct = plan.total_percent_used || 0;
      sections.push(`
        <div class="card">
          <h3>当前周期用量</h3>
          <div class="grid-3">
            <div class="metric"><div class="label">周期开始</div><div class="value">${formatDateMs(cpu.billing_cycle_start)}</div></div>
            <div class="metric"><div class="label">周期结束</div><div class="value">${formatDateMs(cpu.billing_cycle_end)}</div></div>
            <div class="metric"><div class="label">类型</div><div class="value">${escapeHtml(spend.limit_type || '-')}</div></div>
            <div class="metric"><div class="label">总消耗</div><div class="value">${plan.total_spend != null ? centsToDollars(plan.total_spend) : '-'}</div></div>
            <div class="metric"><div class="label">包含额度</div><div class="value">${plan.included_spend != null ? centsToDollars(plan.included_spend) : '-'}</div></div>
            <div class="metric"><div class="label">奖励额度</div><div class="value">${plan.bonus_spend != null ? centsToDollars(plan.bonus_spend) : '-'}</div></div>
          </div>
          <div style="margin-top:18px;display:grid;gap:10px">
            <div>
              <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-muted)"><span>自动模型</span><span>${autoPct.toFixed(1)}%</span></div>
              <div class="progress-wrap"><div class="progress-bar" style="width:${Math.min(100, autoPct)}%; background:${autoPct > 90 ? 'var(--danger)' : autoPct > 70 ? 'var(--warning)' : 'var(--accent)'}"></div></div>
            </div>
            <div>
              <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-muted)"><span>指定/API 模型</span><span>${apiPct.toFixed(1)}%</span></div>
              <div class="progress-wrap"><div class="progress-bar" style="width:${Math.min(100, apiPct)}%; background:${apiPct > 90 ? 'var(--danger)' : apiPct > 70 ? 'var(--warning)' : 'var(--info)'}"></div></div>
            </div>
            <div>
              <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-muted)"><span>总用量</span><span>${totalPct.toFixed(1)}%</span></div>
              <div class="progress-wrap"><div class="progress-bar" style="width:${Math.min(100, totalPct)}%; background:${totalPct > 90 ? 'var(--danger)' : totalPct > 70 ? 'var(--warning)' : 'var(--accent)'}"></div></div>
            </div>
          </div>
          ${cpu.display_message ? `<div style="margin-top:14px;padding:12px;border-radius:10px;background:rgba(239,68,68,0.08);border:1px solid rgba(239,68,68,0.2);color:var(--danger)"><strong>${escapeHtml(cpu.display_message)}</strong></div>` : ''}
          ${cpu.named_model_selected_display_message ? `<div style="margin-top:10px;padding:10px;border-radius:10px;background:rgba(245,158,11,0.08);border:1px solid rgba(245,158,11,0.2)">${escapeHtml(cpu.named_model_selected_display_message)}</div>` : ''}
          ${cpu.auto_model_selected_display_message ? `<div style="margin-top:10px;padding:10px;border-radius:10px;background:rgba(34,197,94,0.08);border:1px solid rgba(34,197,94,0.2);color:var(--accent)">${escapeHtml(cpu.auto_model_selected_display_message)}</div>` : ''}
        </div>
      `);
    }

    // 8. 信用余额 / 可见额度
    const cb = data.creditBalance || {};
    const cvg = data.clientVisibleCreditGrants || {};
    const cvgGrants = (cvg.grants || []);
    if (Object.keys(cb).length || cvgGrants.length) {
      const rows = [];
      if (cb.has_credit_grants || cb.credit_balance_cents != null) {
        rows.push(`<div class="metric"><div class="label">信用余额</div><div class="value">${centsToDollars(cb.credit_balance_cents)}</div></div>`);
        rows.push(`<div class="metric"><div class="label">总额度</div><div class="value">${centsToDollars(cb.total_cents)}</div></div>`);
        rows.push(`<div class="metric"><div class="label">已使用</div><div class="value">${centsToDollars(cb.used_cents)}</div></div>`);
      }
      if (cvgGrants.length) {
        cvgGrants.forEach(g => {
          rows.push(`
            <div class="metric">
              <div class="label">${escapeHtml(g.display_name || 'Grant')}</div>
              <div class="value">${centsToDollars(g.remaining_cents)} / ${centsToDollars(g.total_cents)}</div>
              <div class="sub">过期 ${formatDateMs(g.expires_at_ms)} · 已用 ${g.percent_used != null ? g.percent_used + '%' : '-'}</div>
            </div>
          `);
        });
      }
      sections.push(`<div class="card"><h3>信用额度</h3><div class="grid-3">${rows.join('')}</div></div>`);
    }

    // 9. Usage-based premium requests
    const upr = data.usageBasedPremiumRequests || {};
    if (Object.keys(upr).length && upr.usage_based_premium_requests != null) {
      sections.push(`
        <div class="card">
          <h3>高级模型额度策略</h3>
          <div class="metric">
            <div class="label">是否开启按量计费的高级请求</div>
            <div class="value" style="color:${upr.usage_based_premium_requests ? 'var(--info)' : 'var(--text-muted)'}">${upr.usage_based_premium_requests ? '是（高级模型消耗 API 额度/信用）' : '否（高级模型受 Fast Requests 限制）'}</div>
          </div>
        </div>
      `);
    }

    // 10. Raw JSON
    sections.push(`
      <div class="card">
        <h3>原始数据</h3>
        <pre class="json-block mono">${escapeHtml(JSON.stringify(data, null, 2))}</pre>
      </div>
    `);

    return sections.join('');
  }

  // ---------------------------------------------------------------------------
  // Models
  // ---------------------------------------------------------------------------
  let modelList = [];
  let sandAutoModels = new Set();
  async function renderModels() {
    $('#main').innerHTML = hero('模型列表', '绿色 Sand 标签的模型走 Sand 额度；没有的走 API/信用额度。点击卡片可复制模型 ID。') +
      `<div class="card" style="padding:14px 18px">
        <input id="modelSearch" type="text" placeholder="搜索模型名称 / 显示名 / 别名…">
      </div>
      <div id="modelsContent">${showSkeleton()}</div>`;
    try {
      const [data, account] = await Promise.all([api('/v1/models'), api('/api/account')]);
      modelList = data.data || [];
      const bucket = (account.currentPeriodUsage || {}).auto_bucket_models || [];
      sandAutoModels = new Set(bucket);
      renderModelCards(modelList);
      $('#modelSearch').oninput = (e) => {
        const q = e.target.value.toLowerCase();
        renderModelCards(modelList.filter(m =>
          (m.id || '').toLowerCase().includes(q) ||
          (m.display_name || '').toLowerCase().includes(q) ||
          (m.aliases || []).some(a => a.toLowerCase().includes(q))
        ));
      };
    } catch (e) {
      $('#modelsContent').className = '';
      $('#modelsContent').innerHTML = `<div class="card" style="border-color:var(--danger);color:var(--danger)">加载失败：${escapeHtml(e.message)}</div>`;
    }
  }

  function isSandModel(m) {
    const id = (m.id || '').toLowerCase();
    const aliases = (m.aliases || []).map(a => a.toLowerCase());
    if (sandAutoModels.has(id) || aliases.some(a => sandAutoModels.has(a))) return true;
    for (const bucketId of sandAutoModels) {
      if (id === bucketId || aliases.includes(bucketId)) return true;
      if (bucketId.endsWith('-fast')) {
        const base = bucketId.replace(/-fast$/, '');
        if (id === base || id === base + '-fast' || aliases.includes(base) || aliases.includes(base + '-fast')) return true;
      }
    }
    return false;
  }

  function renderModelCards(list) {
    $('#modelsContent').className = '';
    if (!list.length) {
      $('#modelsContent').innerHTML = '<div class="card"><div class="empty">没有匹配的模型</div></div>';
      return;
    }
    const html = list.map(m => `
      <div class="model-card" data-id="${escapeHtml(m.id)}">
        <div class="id">${escapeHtml(m.id)}</div>
        <div class="display">${escapeHtml(m.display_name || '-')}</div>
        <div class="tags">
          <span class="tag">${escapeHtml(m.owned_by || 'cursor')}</span>
          ${isSandModel(m) ? '<span class="tag green">Sand</span>' : ''}
          ${(m.aliases || []).map(a => `<span class="tag blue">${escapeHtml(a)}</span>`).join('')}
        </div>
      </div>
    `).join('');
    $('#modelsContent').innerHTML = `<div class="model-list">${html}</div>`;
    $$('.model-card').forEach(el => el.onclick = () => {
      navigator.clipboard.writeText(el.dataset.id).then(() => showToast('已复制 ' + el.dataset.id));
    });
  }

  // ---------------------------------------------------------------------------
  // Playground
  // ---------------------------------------------------------------------------
  const playground = { messages: [], model: 'grok-4.5' };
  function renderPlayground() {
    $('#main').innerHTML = hero('在线测试', '选择模型并发送消息，测试 /v1/chat/completions 流式或非流式响应。') +
      `<div class="card">
        <div class="form-row">
          <label>模型</label>
          <input id="pgModel" type="text" value="${escapeHtml(playground.model)}" placeholder="例如 cursor-grok-4.5-low / gpt-5.6-sol-low">
        </div>
        <div class="form-row" style="display:flex;gap:16px;align-items:center;flex-wrap:wrap">
          <label style="display:flex;align-items:center;gap:8px;margin:0;cursor:pointer">
            <input type="checkbox" id="pgStream" checked style="width:auto"> 流式输出 (stream=true)
          </label>
        </div>
      </div>
      <div class="card">
        <h3>对话</h3>
        <div class="chat-history" id="pgHistory">${buildChatHTML()}</div>
        <div class="chat-controls">
          <textarea id="pgInput" placeholder="输入消息，Enter 直接发送…"></textarea>
          <button class="btn btn-primary" id="pgSend" style="height:76px;align-self:stretch">发送</button>
        </div>
      </div>`;

    $('#pgSend').onclick = () => sendChat();
    $('#pgInput').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(); } };
  }

  function buildChatHTML() {
    if (!playground.messages.length) return '<div class="empty">暂无消息，开始发送吧</div>';
    return playground.messages.map(m => `
      <div class="chat-message ${m.role}">
        <div class="role">${m.role === 'user' ? '你' : 'Assistant'}</div>
        <div class="content">${escapeHtml(m.content || '')}</div>
      </div>
    `).join('');
  }

  function appendChat(role, content) {
    playground.messages.push({ role, content });
    $('#pgHistory').innerHTML = buildChatHTML();
    $('#pgHistory').scrollTop = $('#pgHistory').scrollHeight;
  }

  function updateLastAssistant(content) {
    const last = playground.messages[playground.messages.length - 1];
    if (last && last.role === 'assistant') {
      last.content += content;
      $('#pgHistory').innerHTML = buildChatHTML();
      $('#pgHistory').scrollTop = $('#pgHistory').scrollHeight;
    }
  }

  async function sendChat() {
    const input = $('#pgInput');
    const text = input.value.trim();
    if (!text) return;

    playground.model = $('#pgModel').value.trim() || 'grok-4.5';
    const stream = $('#pgStream').checked;
    appendChat('user', text);
    input.value = '';
    appendChat('assistant', '');

    const body = { model: playground.model, messages: playground.messages.filter(m => m.role !== 'system'), stream };

    try {
      if (!stream) {
        const data = await api('/v1/chat/completions', { method: 'POST', body: JSON.stringify(body) });
        updateLastAssistant(data.choices?.[0]?.message?.content || '(空响应)');
      } else {
        const res = await fetch('/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify(body),
        });
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop();
          for (const line of lines) {
            const s = line.replace(/^data:\s*/, '').trim();
            if (s === '[DONE]') break;
            if (!s) continue;
            try {
              const chunk = JSON.parse(s);
              if (chunk.error) throw new Error(chunk.error.message);
              const delta = chunk.choices?.[0]?.delta;
              if (delta?.content) updateLastAssistant(delta.content);
            } catch (e) { console.warn('sse parse', e, s); }
          }
        }
        if (!playground.messages[playground.messages.length - 1]?.content) {
          updateLastAssistant('(流式结束，无内容)');
        }
      }
    } catch (e) {
      updateLastAssistant('\n[错误] ' + e.message);
      showToast('请求失败：' + e.message, 'err');
    }
  }

  // ---------------------------------------------------------------------------
  // Tab routing
  // ---------------------------------------------------------------------------
  function renderActiveTab() {
    updateTitle();
    switch (activeTab) {
      case 'settings': renderSettings(); break;
      case 'account': renderAccount(); break;
      case 'usage': renderUsage(); break;
      case 'models': renderModels(); break;
      case 'playground': renderPlayground(); break;
    }
  }

  async function init() {
    $('#nav').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-tab]');
      if (!btn) return;
      activeTab = btn.dataset.tab;
      $$('#nav button').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      $('#sidebar').classList.remove('open');
      renderActiveTab();
    });

    $('#mobileMenuBtn').onclick = () => $('#sidebar').classList.toggle('open');

    // Detect backend and token status from server before first render
    fetch('/').then(r => r.json()).then(d => {
      if (d.backend) {
        backend = new URL(d.backend).hostname;
        $('#backendDisplay').textContent = backend;
      }
    }).catch(() => {});

    try {
      const s = await fetch('/api/status').then(r => r.json());
      serverHasToken = !!s.hasToken;
      if (s.hasToken) {
        setConnectionStatus(true, token ? '本地 Token 已配置' : '服务器已配置 Token');
      } else {
        setConnectionStatus(false, '未配置 Token');
      }
    } catch {
      setConnectionStatus(false, '无法连接服务器');
    }

    renderActiveTab();
  }

  init();
})();
