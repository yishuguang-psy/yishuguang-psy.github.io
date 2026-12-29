(function(){
  const USER_KEY = 'psy_sprint_current_user_v1';

  function getCfg(){
    const c = window.PSY_SUPABASE_CONFIG || {};
    return { url: (c.url || '').replace(/\/+$/, ''), key: c.anonKey || '' };
  }

  async function callRpc(fnName, payload){
    const c = getCfg();
    if (!c.url || !c.key) throw new Error('后端数据库未配置');
    const resp = await fetch(`${c.url}/rest/v1/rpc/${fnName}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': c.key },
      body: JSON.stringify(payload)
    });
    const text = await resp.text();
    let data = null;
    try { data = JSON.parse(text); } catch(e) {}
    if (!resp.ok) throw new Error((data && (data.message || data.hint)) || `网络异常 (${resp.status})`);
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

  function setUser(u){ localStorage.setItem(USER_KEY, JSON.stringify(u)); }
  function logout(){ localStorage.removeItem(USER_KEY); location.href = 'index.html'; }
  function maskPhone(p){ return String(p || '').replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2'); }

  function isApproved(user){
    return !!(user && user.is_approved !== false);
  }

  function hasAccess(user, levelLabel){
    if (!user || !user.target_level) return false;
    if (user.target_level === '三四级') return true;
    return user.target_level === levelLabel;
  }

  function homeHrefFor(user){
    if (user && user.target_level === '三级') return 'level3.html';
    return 'level4.html';
  }

  function deriveRoundAnswered(st){
    if (st && st.roundAnswered && typeof st.roundAnswered === 'object') return { ...st.roundAnswered };
    const ra = {};
    const srcA = (st && st.attempts) || {}, srcM = (st && st.mastered) || {}, srcW = (st && st.wrong) || {}, srcT = (st && st.lastAt) || {};
    new Set([...Object.keys(srcA), ...Object.keys(srcM), ...Object.keys(srcW)]).forEach(id => {
      if (Number(srcA[id] || 0) > 0 || srcM[id] || srcW[id]) {
        ra[id] = Number(srcT[id] || srcM[id] || srcW[id] || 1);
      }
    });
    return ra;
  }

  // Merge local & cloud progress cleanly across devices & multiple full rounds:
  // - If one side has started a newer full round (higher roundNum), that round's roundAnswered/wrong/mastered wins
  // - Within the same round, union roundAnswered and resolve wrong/mastered by latest timestamp
  // - Lifetime attempts & lastAt always take max so brush history never decreases
  function mergeProgress(localSt, cloudSt){
    const la = (localSt && localSt.attempts) || {}, lt = (localSt && localSt.lastAt) || {};
    const ca = (cloudSt && cloudSt.attempts) || {}, ct = (cloudSt && cloudSt.lastAt) || {};
    const attempts = {}, lastAt = {};
    new Set([...Object.keys(la), ...Object.keys(ca)]).forEach(id => {
      const cnt = Math.max(Number(la[id] || 0), Number(ca[id] || 0));
      if (cnt > 0) attempts[id] = cnt;
    });
    new Set([...Object.keys(lt), ...Object.keys(ct)]).forEach(id => {
      const ts = Math.max(Number(lt[id] || 0), Number(ct[id] || 0));
      if (ts > 0) lastAt[id] = ts;
    });

    const lRound = Math.max(1, Number((localSt && localSt.roundNum) || 1));
    const cRound = Math.max(1, Number((cloudSt && cloudSt.roundNum) || 1));
    const lComp = Math.max(0, Number((localSt && localSt.completedRounds) || 0));
    const cComp = Math.max(0, Number((cloudSt && cloudSt.completedRounds) || 0));

    if (cRound > lRound) {
      return {
        wrong: { ...((cloudSt && cloudSt.wrong) || {}) },
        mastered: { ...((cloudSt && cloudSt.mastered) || {}) },
        attempts, lastAt,
        roundNum: cRound,
        completedRounds: Math.max(lComp, cComp),
        roundAnswered: deriveRoundAnswered(cloudSt)
      };
    }
    if (lRound > cRound) {
      return {
        wrong: { ...((localSt && localSt.wrong) || {}) },
        mastered: { ...((localSt && localSt.mastered) || {}) },
        attempts, lastAt,
        roundNum: lRound,
        completedRounds: Math.max(lComp, cComp),
        roundAnswered: deriveRoundAnswered(localSt)
      };
    }

    const lw = (localSt && localSt.wrong) || {}, lm = (localSt && localSt.mastered) || {};
    const cw = (cloudSt && cloudSt.wrong) || {}, cm = (cloudSt && cloudSt.mastered) || {};
    const wrong = {}, mastered = {};
    new Set([...Object.keys(lw), ...Object.keys(lm), ...Object.keys(cw), ...Object.keys(cm)]).forEach(id => {
      const wTs = Math.max(Number(lw[id] || 0), Number(cw[id] || 0));
      const mTs = Math.max(Number(lm[id] || 0), Number(cm[id] || 0));
      if (wTs === 0 && mTs === 0) return;
      if (mTs >= wTs) mastered[id] = mTs;
      else wrong[id] = wTs;
    });

    const lra = deriveRoundAnswered(localSt);
    const cra = deriveRoundAnswered(cloudSt);
    const roundAnswered = {};
    new Set([...Object.keys(lra), ...Object.keys(cra)]).forEach(id => {
      const ts = Math.max(Number(lra[id] || 0), Number(cra[id] || 0));
      if (ts > 0) roundAnswered[id] = ts;
    });

    return {
      wrong, mastered, attempts, lastAt,
      roundNum: lRound,
      completedRounds: Math.max(lComp, cComp),
      roundAnswered
    };
  }

  let syncTimer = null;
  function setSyncBadge(text){
    const el = document.getElementById('psySyncBadge');
    if (el) el.textContent = text;
  }

  async function pullProgress(levelKey, localState){
    const u = getUser();
    if (!u || !u.phone) return { state: localState, user: u };
    setSyncBadge('☁️ 同步中…');
    try {
      const res = await callRpc('get_user_progress', { p_phone: u.phone, p_level: levelKey });
      if (res && res.ok) {
        if (res.user) setUser(res.user);
        const cloudProg = res.progress || { wrong:{}, mastered:{}, attempts:{}, lastAt:{}, roundNum:1, completedRounds:0, roundAnswered:null };
        const merged = mergeProgress(localState, cloudProg);
        setSyncBadge('☁️ 已云同步');
        if (JSON.stringify(merged) !== JSON.stringify(cloudProg)) {
          pushProgress(levelKey, merged, true);
        }
        return { state: merged, user: res.user || u };
      }
      setSyncBadge('☁️ 已云同步');
    } catch(e) {
      setSyncBadge('⚠️ 离线本地');
    }
    return { state: localState, user: u };
  }

  function pushProgress(levelKey, stateObj, immediate){
    const u = getUser();
    if (!u || !u.phone) return;
    setSyncBadge('☁️ 保存中…');
    const doPush = async () => {
      try {
        const res = await callRpc('save_user_progress', {
          p_phone: u.phone,
          p_level: levelKey,
          p_progress: {
            wrong: stateObj.wrong || {},
            mastered: stateObj.mastered || {},
            attempts: stateObj.attempts || {},
            lastAt: stateObj.lastAt || {},
            roundNum: Math.max(1, Number(stateObj.roundNum || 1)),
            completedRounds: Math.max(0, Number(stateObj.completedRounds || 0)),
            roundAnswered: stateObj.roundAnswered || {}
          }
        });
        if (res && res.ok) setSyncBadge('☁️ 已云同步');
        else setSyncBadge('⚠️ 同步重试');
      } catch(e) {
        setSyncBadge('⚠️ 离线本地');
      }
    };
    clearTimeout(syncTimer);
    if (immediate) doPush();
    else syncTimer = setTimeout(doPush, 350);
  }

  function injectStyles(){
    if (document.getElementById('psy-auth-style')) return;
    const s = document.createElement('style');
    s.id = 'psy-auth-style';
    s.textContent = `
      .auth-overlay{position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,.74);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:16px;}
      .auth-card{width:100%;max-width:420px;background:#fff;border-radius:18px;padding:24px 22px;box-shadow:0 20px 50px rgba(15,23,42,.35);color:#1e293b;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;max-height:92vh;overflow-y:auto;}
      .auth-card h2{margin:0 0 6px;font-size:19.5px;text-align:center;color:#1e1b4b;}
      .auth-sub{margin:0 0 15px;font-size:13px;color:#64748b;text-align:center;line-height:1.5;}
      .auth-tabs{display:grid;grid-template-columns:1fr 1fr;gap:6px;background:#f1f5f9;padding:4px;border-radius:11px;margin-bottom:15px;}
      .auth-tab{border:none;background:transparent;padding:8px;border-radius:8px;font-size:14px;font-weight:600;color:#64748b;cursor:pointer;}
      .auth-tab.active{background:#fff;color:#4f46e5;box-shadow:0 1px 4px rgba(0,0,0,.08);}
      .auth-row2{display:grid;grid-template-columns:1fr 1fr;gap:10px;}
      .auth-field{margin-bottom:12px;}
      .auth-field label{display:block;font-size:13px;font-weight:600;margin-bottom:5px;color:#334155;}
      .auth-field input,.auth-field select{width:100%;padding:9px 12px;border:1.5px solid #cbd5e1;border-radius:10px;font-size:15px;outline:none;box-sizing:border-box;background:#fff;}
      .auth-field input:focus,.auth-field select:focus{border-color:#4f46e5;}
      .pw-wrap{position:relative;display:flex;align-items:center;}
      .pw-wrap input{padding-right:42px;}
      .pw-toggle{position:absolute;right:8px;border:none;background:none;cursor:pointer;font-size:16px;color:#64748b;padding:4px;}
      .auth-info{display:none;background:#eff6ff;border:1px solid #bfdbfe;color:#1d4ed8;padding:9px 12px;border-radius:9px;font-size:13px;margin-bottom:12px;line-height:1.5;}
      .auth-info.show{display:block;}
      .radio-group{display:grid;grid-template-columns:1fr 1fr;gap:8px;}
      .radio-opt{display:flex;align-items:center;justify-content:center;gap:5px;padding:9px 8px;border:1.5px solid #cbd5e1;border-radius:10px;cursor:pointer;font-size:14px;font-weight:600;color:#475569;user-select:none;transition:.15s;}
      .radio-opt input{display:none;}
      .radio-opt.active{border-color:#4f46e5;background:#eef2ff;color:#4f46e5;}
      .auth-btn{width:100%;border:none;background:linear-gradient(135deg,#4f46e5,#6366f1);color:#fff;padding:12px;border-radius:11px;font-size:15px;font-weight:700;cursor:pointer;margin-top:4px;}
      .auth-btn.secondary{background:#f1f5f9;color:#334155;margin-top:8px;}
      .auth-btn:disabled{opacity:.6;cursor:not-allowed;}
      .auth-err{display:none;background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;padding:9px 12px;border-radius:9px;font-size:13px;margin-bottom:12px;}
      .auth-err.show{display:block;}
      .auth-note{margin-top:11px;font-size:12px;color:#94a3b8;text-align:center;line-height:1.5;}
      .qr-box{text-align:center;margin:12px 0 14px;padding:14px;background:#fffbeb;border:1.5px dashed #f59e0b;border-radius:14px;}
      .qr-box img{width:210px;max-width:76%;border-radius:10px;display:block;margin:0 auto 8px;box-shadow:0 4px 14px rgba(0,0,0,.08);}
      .qr-tip{font-size:13px;color:#92400e;font-weight:600;line-height:1.55;}
      .user-bar-chip{display:inline-flex;align-items:center;gap:6px;background:rgba(255,255,255,.18);border:1px solid rgba(255,255,255,.3);padding:4px 10px;border-radius:999px;font-size:12px;color:#fff;flex-wrap:wrap;}
      .user-bar-chip a,.user-bar-chip button{background:none;border:none;color:#fff;text-decoration:underline;cursor:pointer;font-size:12px;padding:0;margin-left:4px;}
    `;
    document.head.appendChild(s);
  }

  function showKefuModal(wantLevel, user, blocking){
    injectStyles();
    const old = document.getElementById('psyKefuOverlay');
    if (old) old.remove();
    const curLevel = (user && user.target_level) || '当前级别';
    const overlay = document.createElement('div');
    overlay.id = 'psyKefuOverlay';
    overlay.className = 'auth-overlay';
    overlay.innerHTML = `
      <div class="auth-card">
        <h2>🔒 申请开放【${wantLevel}】刷题权限</h2>
        <p class="auth-sub">你的账号（<strong>${user ? user.name : ''}</strong> · ${user ? maskPhone(user.phone) : ''}）目前仅开通<strong>【${curLevel}】</strong>题库权限。</p>
        <div class="qr-box">
          <img src="qr-kefu.jpg" alt="一束光教育客服二维码">
          <div class="qr-tip">👆 微信长按或扫码添加「一束光教育客服」<br>发送手机号申请免费/审核开放【${wantLevel}】题库</div>
        </div>
        <div class="auth-err" id="kefuErr"></div>
        <button type="button" class="auth-btn" id="btnRefreshPerm">🔄 客服已帮我开通，立即刷新权限</button>
        <button type="button" class="auth-btn secondary" id="btnBackMine">${blocking ? `返回我的【${curLevel}】题库` : '关闭弹窗'}</button>
      </div>
    `;
    document.body.appendChild(overlay);

    overlay.querySelector('#btnRefreshPerm').addEventListener('click', async () => {
      const err = overlay.querySelector('#kefuErr');
      const btn = overlay.querySelector('#btnRefreshPerm');
      btn.disabled = true; btn.textContent = '正在核验最新权限…';
      err.classList.remove('show');
      try {
        const res = await callRpc('refresh_user_permission', { p_phone: user.phone });
        if (res && res.ok && res.target_level) {
          const updated = { ...user, target_level: res.target_level, has_password: res.has_password, is_approved: res.is_approved };
          setUser(updated);
          if (res.is_approved === false) {
            overlay.remove();
            showPendingApprovalModal(updated, () => location.reload());
            return;
          }
          if (hasAccess(updated, wantLevel)) {
            location.href = wantLevel === '三级' ? 'level3.html' : 'level4.html';
            return;
          }
          err.textContent = `当前后台权限仍为【${updated.target_level}】，请联系一束光客服确认已开通后再试。`;
          err.classList.add('show');
        }
      } catch(e) {
        err.textContent = e.message || '网络异常，请稍后重试';
        err.classList.add('show');
      } finally {
        btn.disabled = false; btn.textContent = '🔄 客服已帮我开通，立即刷新权限';
      }
    });

    overlay.querySelector('#btnBackMine').addEventListener('click', () => {
      if (blocking) location.href = homeHrefFor(user);
      else overlay.remove();
    });
  }

  function showPendingApprovalModal(user, onApproved){
    injectStyles();
    const old = document.getElementById('psyPendingOverlay');
    if (old) old.remove();
    const overlay = document.createElement('div');
    overlay.id = 'psyPendingOverlay';
    overlay.className = 'auth-overlay';
    overlay.innerHTML = `
      <div class="auth-card">
        <h2>⏳ 账号已提交，等待审核开通</h2>
        <p class="auth-sub">你好，<strong>${user ? user.name : ''}</strong>（${user ? user.phone : ''} · 报考【${user ? user.target_level : ''}】）！<br>为防止乱填手机号，新注册账号需审核或激活码解锁后方可刷题。</p>
        <div class="qr-box">
          <img src="qr-kefu.jpg" alt="一束光教育客服二维码">
          <div class="qr-tip">👆 微信长按或扫码添加「一束光教育客服」<br>发送手机号 <strong>${user ? user.phone : ''}</strong> 核实，审核通过即可立即刷题！</div>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:10px;">
          <input id="pendCodeInp" type="text" maxlength="20" placeholder="已有激活码？输入立即秒开通" style="flex:1;padding:9px 11px;border:1.5px solid #cbd5e1;border-radius:10px;font-size:14px;text-transform:uppercase;outline:none;">
          <button type="button" id="btnRedeemCode" style="border:none;background:#16a34a;color:#fff;padding:0 14px;border-radius:10px;font-size:13.5px;font-weight:700;cursor:pointer;white-space:nowrap;">立即激活</button>
        </div>
        <div class="auth-err" id="pendErr"></div>
        <button type="button" class="auth-btn" id="btnRefreshApprove">🔄 客服已帮我通过，立即刷新进入</button>
        <button type="button" class="auth-btn secondary" id="btnPendLogout">退出 / 切换其他账号</button>
      </div>
    `;
    document.body.appendChild(overlay);

    const err = overlay.querySelector('#pendErr');
    const showErr = (m) => { err.textContent = m; err.classList.add('show'); };

    overlay.querySelector('#btnRedeemCode').addEventListener('click', async () => {
      const code = overlay.querySelector('#pendCodeInp').value.trim();
      const btn = overlay.querySelector('#btnRedeemCode');
      err.classList.remove('show');
      if (!code) { showErr('请先输入激活码（或联系客服审核）'); return; }
      btn.disabled = true; btn.textContent = '验证中…';
      try {
        const res = await callRpc('redeem_invite_code', { p_phone: user.phone, p_code: code });
        if (!res || !res.ok) throw new Error((res && res.message) || '激活失败');
        setUser(res.user);
        overlay.remove();
        if (typeof onApproved === 'function') onApproved(res.user);
        else location.href = homeHrefFor(res.user);
      } catch(e) {
        showErr(e.message || '激活失败，请稍后重试');
      } finally {
        btn.disabled = false; btn.textContent = '立即激活';
      }
    });

    overlay.querySelector('#btnRefreshApprove').addEventListener('click', async () => {
      const btn = overlay.querySelector('#btnRefreshApprove');
      err.classList.remove('show');
      btn.disabled = true; btn.textContent = '正在核验最新状态…';
      try {
        const res = await callRpc('refresh_user_permission', { p_phone: user.phone });
        if (!res || !res.ok) throw new Error((res && res.message) || '查询失败');
        const updated = { ...user, target_level: res.target_level, has_password: res.has_password, is_approved: res.is_approved };
        setUser(updated);
        if (updated.is_approved) {
          overlay.remove();
          if (typeof onApproved === 'function') onApproved(updated);
          else location.href = homeHrefFor(updated);
          return;
        }
        showErr('当前仍在审核中，请加一束光客服微信发送手机号确认已通过后再试。');
      } catch(e) {
        showErr(e.message || '网络异常，请稍后重试');
      } finally {
        btn.disabled = false; btn.textContent = '🔄 客服已帮我通过，立即刷新进入';
      }
    });

    overlay.querySelector('#btnPendLogout').addEventListener('click', logout);
  }

  function showSetPasswordModal(user, onDone){
    injectStyles();
    if (!user || !user.phone || document.getElementById('psySetPwOverlay')) return;
    const overlay = document.createElement('div');
    overlay.id = 'psySetPwOverlay';
    overlay.className = 'auth-overlay';
    overlay.innerHTML = `
      <div class="auth-card">
        <h2>🔐 设置账号登录密码</h2>
        <p class="auth-sub">欢迎回来，<strong>${user.name}</strong>（${maskPhone(user.phone)}）！<br>系统已升级密码保护，请设置登录密码（原刷题进度与错题本完整保留）。</p>
        <div class="auth-err" id="spErr"></div>
        <form id="spForm">
          <div class="auth-field">
            <label>设置新密码 *（至少 6 位）</label>
            <div class="pw-wrap">
              <input id="spPass1" type="password" minlength="6" maxlength="64" placeholder="请输入 6 位以上登录密码" autocomplete="new-password" required>
              <button type="button" class="pw-toggle" data-target="spPass1" title="显示/隐藏密码">👁</button>
            </div>
          </div>
          <div class="auth-field">
            <label>确认新密码 *</label>
            <div class="pw-wrap">
              <input id="spPass2" type="password" minlength="6" maxlength="64" placeholder="请再次输入密码确认" autocomplete="new-password" required>
              <button type="button" class="pw-toggle" data-target="spPass2" title="显示/隐藏密码">👁</button>
            </div>
          </div>
          <button type="submit" class="auth-btn" id="spSubmitBtn">保存密码并继续刷题</button>
        </form>
      </div>
    `;
    document.body.appendChild(overlay);
    overlay.querySelectorAll('.pw-toggle').forEach(b => {
      b.addEventListener('click', () => {
        const inp = overlay.querySelector('#' + b.dataset.target);
        if (inp) inp.type = inp.type === 'password' ? 'text' : 'password';
      });
    });
    overlay.querySelector('#spForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = overlay.querySelector('#spErr');
      const btn = overlay.querySelector('#spSubmitBtn');
      const p1 = overlay.querySelector('#spPass1').value;
      const p2 = overlay.querySelector('#spPass2').value;
      err.classList.remove('show');
      if (p1.length < 6) { err.textContent = '密码长度至少 6 位'; err.classList.add('show'); return; }
      if (p1 !== p2) { err.textContent = '两次输入的密码不一致，请重新核对'; err.classList.add('show'); return; }
      btn.disabled = true; btn.textContent = '正在保存…';
      try {
        const res = await callRpc('set_initial_password', { p_phone: user.phone, p_password: p1 });
        if (!res || !res.ok) throw new Error((res && res.message) || '设置失败，请重试');
        setUser(res.user);
        overlay.remove();
        if (typeof onDone === 'function') onDone(res.user);
      } catch(ex) {
        err.textContent = ex.message || '网络异常，请稍后重试';
        err.classList.add('show');
      } finally {
        btn.disabled = false; btn.textContent = '保存密码并继续刷题';
      }
    });
  }

  function showAuthModal(defaultLevel, onSuccess){
    injectStyles();
    const existing = document.getElementById('psyAuthOverlay');
    if (existing) existing.remove();

    let mode = 'login';
    let selectedGender = '';
    let selectedLevel = (defaultLevel === '三级' ? '三级' : '四级');

    const overlay = document.createElement('div');
    overlay.id = 'psyAuthOverlay';
    overlay.className = 'auth-overlay';
    overlay.innerHTML = `
      <div class="auth-card">
        <h2>🎓 一束光 · 心理咨询师备考题库</h2>
        <p class="auth-sub">注册登录后开启三行秒杀卡，手机/电脑刷题遍数与错题本云端同步</p>
        <div class="auth-tabs" id="authTabs">
          <button type="button" class="auth-tab active" data-mode="login">账号密码登录</button>
          <button type="button" class="auth-tab" data-mode="reg">首次注册</button>
        </div>
        <div class="auth-info" id="authInfo"></div>
        <div class="auth-err" id="authErr"></div>
        <form id="authForm">
          <div id="regOnlyFields" style="display:none;">
            <div class="auth-field">
              <label>姓名 *</label>
              <input id="inpName" type="text" placeholder="请输入你的姓名" maxlength="20" autocomplete="name">
            </div>
            <div class="auth-row2">
              <div class="auth-field">
                <label>性别 *</label>
                <div class="radio-group" id="genderGroup">
                  <label class="radio-opt"><input type="radio" name="gender" value="女">👩 女</label>
                  <label class="radio-opt"><input type="radio" name="gender" value="男">👨 男</label>
                </div>
              </div>
              <div class="auth-field">
                <label>年龄 *</label>
                <input id="inpAge" type="number" min="10" max="100" placeholder="如 28">
              </div>
            </div>
            <div class="auth-field">
              <label>本次报考级别 *（选定后默认开放对应级别题库）</label>
              <div class="radio-group" id="levelGroup">
                <label class="radio-opt ${selectedLevel==='四级'?'active':''}"><input type="radio" name="level" value="四级" ${selectedLevel==='四级'?'checked':''}>📚 四级题库</label>
                <label class="radio-opt ${selectedLevel==='三级'?'active':''}"><input type="radio" name="level" value="三级" ${selectedLevel==='三级'?'checked':''}>🔥 三级题库</label>
              </div>
            </div>
          </div>
          <div class="auth-field">
            <label>手机号码 *</label>
            <input id="inpPhone" type="tel" inputmode="numeric" maxlength="11" placeholder="请输入11位手机号" autocomplete="username" required>
          </div>
          <div class="auth-field">
            <label id="pwLabel">登录密码 *</label>
            <div class="pw-wrap">
              <input id="inpPass" type="password" maxlength="64" placeholder="请输入登录密码" autocomplete="current-password">
              <button type="button" class="pw-toggle" data-target="inpPass" title="显示/隐藏密码">👁</button>
            </div>
          </div>
          <div class="auth-field" id="pwConfirmWrap" style="display:none;">
            <label>确认密码 *</label>
            <div class="pw-wrap">
              <input id="inpPass2" type="password" maxlength="64" placeholder="请再次输入密码确认" autocomplete="new-password">
              <button type="button" class="pw-toggle" data-target="inpPass2" title="显示/隐藏密码">👁</button>
            </div>
          </div>
          <div class="auth-field" id="inviteCodeWrap" style="display:none;">
            <label>激活码（选填 · 有码免审核秒开通）</label>
            <input id="inpInviteCode" type="text" maxlength="20" placeholder="如 YSG-XXXXXX（没有请留空，提交后加客服审核）" style="text-transform:uppercase;">
          </div>
          <button type="submit" class="auth-btn" id="authSubmitBtn">立即登录</button>
        </form>
        <div class="auth-note">☁️ 换手机/电脑用同手机号和密码登录，已刷遍数与错题本自动同步！<br>🔒 新学员填激活码可秒开通；无激活码提交后加客服微信核验即可通过。</div>
      </div>
    `;
    document.body.appendChild(overlay);

    const errEl = overlay.querySelector('#authErr');
    const infoEl = overlay.querySelector('#authInfo');
    const regFields = overlay.querySelector('#regOnlyFields');
    const pwConfirmWrap = overlay.querySelector('#pwConfirmWrap');
    const inviteCodeWrap = overlay.querySelector('#inviteCodeWrap');
    const pwLabel = overlay.querySelector('#pwLabel');
    const inpPass = overlay.querySelector('#inpPass');
    const inpPass2 = overlay.querySelector('#inpPass2');
    const inpInvite = overlay.querySelector('#inpInviteCode');
    const btn = overlay.querySelector('#authSubmitBtn');

    function setErr(msg){
      if (!msg) { errEl.classList.remove('show'); errEl.textContent = ''; }
      else { errEl.textContent = msg; errEl.classList.add('show'); }
    }
    function setInfo(msg){
      if (!msg) { infoEl.classList.remove('show'); infoEl.textContent = ''; }
      else { infoEl.textContent = msg; infoEl.classList.add('show'); }
    }
    function switchAuthMode(nextMode){
      mode = nextMode;
      overlay.querySelectorAll('.auth-tab').forEach(t => t.classList.toggle('active', t.dataset.mode === nextMode));
      regFields.style.display = nextMode === 'reg' ? 'block' : 'none';
      pwConfirmWrap.style.display = (nextMode === 'reg' || nextMode === 'setpw') ? 'block' : 'none';
      inviteCodeWrap.style.display = nextMode === 'reg' ? 'block' : 'none';
      if (nextMode === 'reg') {
        pwLabel.textContent = '设置登录密码 *（至少 6 位）';
        inpPass.placeholder = '请设置 6 位以上登录密码';
        inpPass.autocomplete = 'new-password';
        btn.textContent = '立即注册并开始刷题';
        setInfo('');
      } else if (nextMode === 'setpw') {
        pwLabel.textContent = '设置登录密码 *（至少 6 位）';
        inpPass.placeholder = '请为老账号设置 6 位以上密码';
        inpPass.autocomplete = 'new-password';
        inpPass.value = ''; inpPass2.value = '';
        btn.textContent = '保存密码并立即登录';
      } else {
        pwLabel.textContent = '登录密码 *';
        inpPass.placeholder = '请输入登录密码（老学员未设密码可直接点登录）';
        inpPass.autocomplete = 'current-password';
        btn.textContent = '立即登录';
        setInfo('');
      }
      setErr('');
    }

    overlay.querySelectorAll('.pw-toggle').forEach(b => {
      b.addEventListener('click', () => {
        const inp = overlay.querySelector('#' + b.dataset.target);
        if (inp) inp.type = inp.type === 'password' ? 'text' : 'password';
      });
    });
    overlay.querySelectorAll('#genderGroup .radio-opt').forEach(lbl => {
      lbl.addEventListener('click', () => {
        selectedGender = lbl.querySelector('input').value;
        overlay.querySelectorAll('#genderGroup .radio-opt').forEach(x => x.classList.toggle('active', x === lbl));
      });
    });
    overlay.querySelectorAll('#levelGroup .radio-opt').forEach(lbl => {
      lbl.addEventListener('click', () => {
        selectedLevel = lbl.querySelector('input').value;
        overlay.querySelectorAll('#levelGroup .radio-opt').forEach(x => x.classList.toggle('active', x === lbl));
      });
    });
    overlay.querySelectorAll('.auth-tab').forEach(tab => {
      tab.addEventListener('click', () => switchAuthMode(tab.dataset.mode));
    });

    overlay.querySelector('#authForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      setErr('');
      const phone = overlay.querySelector('#inpPhone').value.trim();
      const pass = inpPass.value;
      const pass2 = inpPass2.value;
      if (!/^1[3-9]\d{9}$/.test(phone)) { setErr('请输入正确的 11 位中国大陆手机号'); return; }

      if (mode === 'reg' || mode === 'setpw') {
        if (!pass || pass.length < 6) { setErr('请设置至少 6 位登录密码'); return; }
        if (pass !== pass2) { setErr('两次输入的密码不一致，请重新核对'); return; }
      }

      btn.disabled = true;
      const oldTxt = btn.textContent;
      btn.textContent = '正在验证中…';
      try {
        let res;
        if (mode === 'reg') {
          const name = overlay.querySelector('#inpName').value.trim();
          const age = parseInt(overlay.querySelector('#inpAge').value, 10);
          if (!name) throw new Error('请填写姓名');
          if (!selectedGender) throw new Error('请选择性别（男 / 女）');
          if (!age || age < 10 || age > 100) throw new Error('请填写有效年龄（10-100）');
          res = await callRpc('register_user_v2', {
            p_name: name, p_phone: phone, p_age: age, p_gender: selectedGender, p_level: selectedLevel, p_password: pass,
            p_invite_code: inpInvite ? inpInvite.value.trim() : ''
          });
        } else if (mode === 'setpw') {
          res = await callRpc('set_initial_password', { p_phone: phone, p_password: pass });
        } else {
          res = await callRpc('login_user_with_password', { p_phone: phone, p_password: pass });
          if (res && res.need_set_password) {
            switchAuthMode('setpw');
            setInfo(`👋 欢迎回来，${res.user_name || ''}！系统已升级密码保护，请设置一个 6 位以上登录密码，原刷题进度与错题本完整保留。`);
            return;
          }
        }
        if (!res || !res.ok) throw new Error((res && res.message) || '验证失败，请重试');
        setUser(res.user);
        overlay.remove();
        if (typeof onSuccess === 'function') onSuccess(res.user);
      } catch (err) {
        setErr(err.message || '网络请求失败，请稍后重试');
      } finally {
        btn.disabled = false;
        if (mode === 'setpw') btn.textContent = '保存密码并立即登录';
        else btn.textContent = oldTxt;
      }
    });
  }

  function mountUserChip(user, curLevel){
    injectStyles();
    const target = document.querySelector('.stats-pills');
    if (!target) return;
    const old = document.getElementById('psyUserChip');
    if (old) old.remove();
    const otherLevel = curLevel === '三级' ? '四级' : '三级';
    const otherHref = otherLevel === '三级' ? 'level3.html' : 'level4.html';
    const canSwitch = hasAccess(user, otherLevel);
    const switchHtml = canSwitch
      ? `<a href="${otherHref}">切到${otherLevel}</a>`
      : `<button type="button" id="psyReqOtherBtn">🔒 申请开放${otherLevel}</button>`;
    const chip = document.createElement('span');
    chip.id = 'psyUserChip';
    chip.className = 'user-bar-chip';
    chip.innerHTML = `<span id="psySyncBadge">☁️ 已云同步</span> · 👤 ${user.name} (${maskPhone(user.phone)}) ${switchHtml} <button type="button" id="psyLogoutBtn">退出</button>`;
    target.appendChild(chip);
    chip.querySelector('#psyLogoutBtn').addEventListener('click', logout);
    const reqBtn = chip.querySelector('#psyReqOtherBtn');
    if (reqBtn) reqBtn.addEventListener('click', () => showKefuModal(otherLevel, getUser() || user, false));
  }

  window.PsyAuth = {
    getUser, setUser, logout, maskPhone, isApproved, hasAccess, homeHrefFor,
    showAuthModal, showSetPasswordModal, showPendingApprovalModal, showKefuModal, mountUserChip, pullProgress, pushProgress,
    requireLevelPage(pageLevel, onAllowed){
      const proceed = (u) => {
        if (!isApproved(u)) {
          mountUserChip(u, pageLevel);
          showPendingApprovalModal(u, (approvedUser) => {
            if (!hasAccess(approvedUser, pageLevel)) {
              location.href = homeHrefFor(approvedUser);
              return;
            }
            proceed(approvedUser);
          });
          return;
        }
        if (!hasAccess(u, pageLevel)) {
          mountUserChip(u, pageLevel);
          showKefuModal(pageLevel, u, true);
          return;
        }
        mountUserChip(u, pageLevel);
        if (typeof onAllowed === 'function') onAllowed(u);
      };
      const u = getUser();
      if (u) {
        proceed(u);
      } else {
        showAuthModal(pageLevel, (loggedUser) => {
          if (!isApproved(loggedUser)) {
            proceed(loggedUser);
            return;
          }
          if (!hasAccess(loggedUser, pageLevel)) {
            location.href = homeHrefFor(loggedUser);
            return;
          }
          proceed(loggedUser);
        });
      }
    }
  };
})();
