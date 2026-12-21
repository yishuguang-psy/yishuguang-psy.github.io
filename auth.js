(function(){
  const USER_KEY = 'psy_sprint_current_user_v1';

  function getCfg(){
    const c = window.PSY_SUPABASE_CONFIG || {};
    return {
      url: (c.url || '').replace(/\/+$/, ''),
      key: c.anonKey || ''
    };
  }

  function isConfigured(){
    const c = getCfg();
    return Boolean(c.url && c.key && !c.url.includes('__SUPABASE_'));
  }

  async function callRpc(fnName, payload){
    const c = getCfg();
    if (!isConfigured()) {
      throw new Error('后端数据库尚未配置，请联系管理员完成 Supabase 配置');
    }
    const resp = await fetch(`${c.url}/rest/v1/rpc/${fnName}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': c.key,
        'Authorization': `Bearer ${c.key}`
      },
      body: JSON.stringify(payload)
    });
    const text = await resp.text();
    let data = null;
    try { data = JSON.parse(text); } catch(e) {}
    if (!resp.ok) {
      throw new Error((data && (data.message || data.hint)) || `网络或服务异常 (${resp.status})`);
    }
    return data;
  }

  function getUser(){
    try {
      const raw = localStorage.getItem(USER_KEY);
      if (!raw) return null;
      const u = JSON.parse(raw);
      if (u && u.phone && u.name) return u;
    } catch(e) {}
    return null;
  }

  function setUser(u){
    localStorage.setItem(USER_KEY, JSON.stringify(u));
  }

  function logout(){
    localStorage.removeItem(USER_KEY);
    location.reload();
  }

  function maskPhone(p){
    return String(p || '').replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2');
  }

  function injectStyles(){
    if (document.getElementById('psy-auth-style')) return;
    const s = document.createElement('style');
    s.id = 'psy-auth-style';
    s.textContent = `
      .auth-overlay{position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,.72);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:16px;}
      .auth-card{width:100%;max-width:420px;background:#fff;border-radius:18px;padding:26px 24px;box-shadow:0 20px 50px rgba(15,23,42,.35);color:#1e293b;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;}
      .auth-card h2{margin:0 0 6px;font-size:20px;text-align:center;color:#1e1b4b;}
      .auth-sub{margin:0 0 18px;font-size:13px;color:#64748b;text-align:center;}
      .auth-tabs{display:grid;grid-template-columns:1fr 1fr;gap:6px;background:#f1f5f9;padding:4px;border-radius:11px;margin-bottom:16px;}
      .auth-tab{border:none;background:transparent;padding:8px;border-radius:8px;font-size:14px;font-weight:600;color:#64748b;cursor:pointer;}
      .auth-tab.active{background:#fff;color:#4f46e5;box-shadow:0 1px 4px rgba(0,0,0,.08);}
      .auth-field{margin-bottom:13px;}
      .auth-field label{display:block;font-size:13px;font-weight:600;margin-bottom:5px;color:#334155;}
      .auth-field input,.auth-field select{width:100%;padding:10px 12px;border:1.5px solid #cbd5e1;border-radius:10px;font-size:15px;outline:none;box-sizing:border-box;}
      .auth-field input:focus,.auth-field select:focus{border-color:#4f46e5;}
      .auth-btn{width:100%;border:none;background:linear-gradient(135deg,#4f46e5,#6366f1);color:#fff;padding:12px;border-radius:11px;font-size:15px;font-weight:700;cursor:pointer;margin-top:4px;}
      .auth-btn:disabled{opacity:.6;cursor:not-allowed;}
      .auth-err{display:none;background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;padding:9px 12px;border-radius:9px;font-size:13px;margin-bottom:12px;}
      .auth-err.show{display:block;}
      .auth-note{margin-top:12px;font-size:12px;color:#94a3b8;text-align:center;line-height:1.5;}
      .user-bar-chip{display:inline-flex;align-items:center;gap:6px;background:rgba(255,255,255,.18);border:1px solid rgba(255,255,255,.3);padding:4px 10px;border-radius:999px;font-size:12px;color:#fff;}
      .user-bar-chip a,.user-bar-chip button{background:none;border:none;color:#fff;text-decoration:underline;cursor:pointer;font-size:12px;padding:0;margin-left:4px;}
    `;
    document.head.appendChild(s);
  }

  function showAuthModal(defaultLevel, onSuccess){
    injectStyles();
    const existing = document.getElementById('psyAuthOverlay');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'psyAuthOverlay';
    overlay.className = 'auth-overlay';
    overlay.innerHTML = `
      <div class="auth-card">
        <h2>🎓 心理咨询师 12-26 冲刺题库</h2>
        <p class="auth-sub">请先完成免费注册 / 登录，立即开启三行秒杀卡与错题本</p>
        <div class="auth-tabs">
          <button type="button" class="auth-tab active" data-mode="reg">首次注册</button>
          <button type="button" class="auth-tab" data-mode="login">已注册快捷登录</button>
        </div>
        <div class="auth-err" id="authErr"></div>
        <form id="authForm">
          <div id="regOnlyFields">
            <div class="auth-field">
              <label>姓名 *</label>
              <input id="inpName" type="text" placeholder="请输入你的姓名" maxlength="20" autocomplete="name">
            </div>
            <div class="auth-field">
              <label>年龄 *</label>
              <input id="inpAge" type="number" min="10" max="100" placeholder="请输入年龄（如 28）">
            </div>
            <div class="auth-field">
              <label>备考级别</label>
              <select id="inpLevel">
                <option value="四级" ${defaultLevel==='四级'?'selected':''}>四级心理咨询师</option>
                <option value="三级" ${defaultLevel==='三级'?'selected':''}>三级心理咨询师</option>
                <option value="三四级">三级 & 四级都看</option>
              </select>
            </div>
          </div>
          <div class="auth-field">
            <label>手机号码 *</label>
            <input id="inpPhone" type="tel" inputmode="numeric" maxlength="11" placeholder="请输入11位手机号" autocomplete="tel" required>
          </div>
          <button type="submit" class="auth-btn" id="authSubmitBtn">立即注册并开始刷题</button>
        </form>
        <div class="auth-note">🔒 手机号仅用于登录与学习统计，严格加密保护，他人无法查看。</div>
      </div>
    `;
    document.body.appendChild(overlay);

    let mode = 'reg';
    const errEl = overlay.querySelector('#authErr');
    const regFields = overlay.querySelector('#regOnlyFields');
    const btn = overlay.querySelector('#authSubmitBtn');

    function setErr(msg){
      if (!msg) { errEl.classList.remove('show'); errEl.textContent = ''; }
      else { errEl.textContent = msg; errEl.classList.add('show'); }
    }

    overlay.querySelectorAll('.auth-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        mode = tab.dataset.mode;
        overlay.querySelectorAll('.auth-tab').forEach(t => t.classList.toggle('active', t === tab));
        regFields.style.display = mode === 'reg' ? 'block' : 'none';
        btn.textContent = mode === 'reg' ? '立即注册并开始刷题' : '手机号一键登录';
        setErr('');
      });
    });

    overlay.querySelector('#authForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      setErr('');
      const phone = overlay.querySelector('#inpPhone').value.trim();
      if (!/^1[3-9]\d{9}$/.test(phone)) {
        setErr('请输入正确的 11 位中国大陆手机号');
        return;
      }
      btn.disabled = true;
      const oldTxt = btn.textContent;
      btn.textContent = '正在验证中…';
      try {
        let res;
        if (mode === 'reg') {
          const name = overlay.querySelector('#inpName').value.trim();
          const age = parseInt(overlay.querySelector('#inpAge').value, 10);
          const level = overlay.querySelector('#inpLevel').value;
          if (!name) { throw new Error('请填写姓名'); }
          if (!age || age < 10 || age > 100) { throw new Error('请填写有效年龄（10-100）'); }
          res = await callRpc('register_or_login_user', {
            p_name: name, p_phone: phone, p_age: age, p_level: level
          });
        } else {
          res = await callRpc('quick_login_by_phone', { p_phone: phone });
        }
        if (!res || !res.ok) {
          throw new Error((res && res.message) || '验证失败，请重试');
        }
        setUser(res.user);
        overlay.remove();
        if (typeof onSuccess === 'function') onSuccess(res.user);
      } catch (err) {
        setErr(err.message || '网络请求失败，请稍后重试');
      } finally {
        btn.disabled = false;
        btn.textContent = oldTxt;
      }
    });
  }

  function mountUserChip(user, otherHref, otherLabel){
    injectStyles();
    const target = document.querySelector('.stats-pills');
    if (!target) return;
    const old = document.getElementById('psyUserChip');
    if (old) old.remove();
    const chip = document.createElement('span');
    chip.id = 'psyUserChip';
    chip.className = 'user-bar-chip';
    chip.innerHTML = `👤 ${user.name} (${maskPhone(user.phone)}) <a href="index.html">大厅</a> ${otherHref?`<a href="${otherHref}">${otherLabel}</a>`:''} <button type="button" id="psyLogoutBtn">退出</button>`;
    target.appendChild(chip);
    chip.querySelector('#psyLogoutBtn').addEventListener('click', logout);
  }

  window.PsyAuth = {
    getUser, setUser, logout, maskPhone, showAuthModal, mountUserChip,
    requireLogin(defaultLevel, otherHref, otherLabel, onReady){
      const u = getUser();
      if (u) {
        mountUserChip(u, otherHref, otherLabel);
        if (typeof onReady === 'function') onReady(u);
      } else {
        showAuthModal(defaultLevel, (loggedUser) => {
          mountUserChip(loggedUser, otherHref, otherLabel);
          if (typeof onReady === 'function') onReady(loggedUser);
        });
      }
    }
  };
})();
