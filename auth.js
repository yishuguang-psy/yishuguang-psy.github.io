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

  function hasAccess(user, levelLabel){
    if (!user || !user.target_level) return false;
    if (user.target_level === '三四级') return true;
    return user.target_level === levelLabel;
  }

  function homeHrefFor(user){
    if (user && user.target_level === '三级') return 'level3.html';
    return 'level4.html';
  }

  // Merge local & cloud progress cleanly:
  // - wrong / mastered resolved by latest timestamp
  // - attempts takes max count so brush counts never decrease across devices
  // - lastAt takes latest timestamp
  function mergeProgress(localSt, cloudSt){
    const lw = (localSt && localSt.wrong) || {}, lm = (localSt && localSt.mastered) || {};
    const la = (localSt && localSt.attempts) || {}, lt = (localSt && localSt.lastAt) || {};
    const cw = (cloudSt && cloudSt.wrong) || {}, cm = (cloudSt && cloudSt.mastered) || {};
    const ca = (cloudSt && cloudSt.attempts) || {}, ct = (cloudSt && cloudSt.lastAt) || {};

    const wrong = {}, mastered = {}, attempts = {}, lastAt = {};
    const wmIds = new Set([...Object.keys(lw), ...Object.keys(lm), ...Object.keys(cw), ...Object.keys(cm)]);
    wmIds.forEach(id => {
      const wTs = Math.max(Number(lw[id] || 0), Number(cw[id] || 0));
      const mTs = Math.max(Number(lm[id] || 0), Number(cm[id] || 0));
      if (wTs === 0 && mTs === 0) return;
      if (mTs >= wTs) mastered[id] = mTs;
      else wrong[id] = wTs;
    });
    const aIds = new Set([...Object.keys(la), ...Object.keys(ca)]);
    aIds.forEach(id => {
      const cnt = Math.max(Number(la[id] || 0), Number(ca[id] || 0));
      if (cnt > 0) attempts[id] = cnt;
    });
    const tIds = new Set([...Object.keys(lt), ...Object.keys(ct)]);
    tIds.forEach(id => {
      const ts = Math.max(Number(lt[id] || 0), Number(ct[id] || 0));
      if (ts > 0) lastAt[id] = ts;
    });
    return { wrong, mastered, attempts, lastAt };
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
        const cloudProg = res.progress || { wrong:{}, mastered:{}, attempts:{}, lastAt:{} };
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
            lastAt: stateObj.lastAt || {}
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
        const res = await callRpc('quick_login_by_phone', { p_phone: user.phone });
        if (res && res.ok && res.user) {
          setUser(res.user);
          if (hasAccess(res.user, wantLevel)) {
            location.href = wantLevel === '三级' ? 'level3.html' : 'level4.html';
            return;
          }
          err.textContent = `当前后台权限仍为【${res.user.target_level}】，请联系一束光客服确认已开通后再试。`;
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

  function showAuthModal(defaultLevel, onSuccess){
    injectStyles();
    const existing = document.getElementById('psyAuthOverlay');
    if (existing) existing.remove();

    let mode = 'reg';
    let selectedGender = '';
    let selectedLevel = (defaultLevel === '三级' ? '三级' : '四级');

    const overlay = document.createElement('div');
    overlay.id = 'psyAuthOverlay';
    overlay.className = 'auth-overlay';
    overlay.innerHTML = `
      <div class="auth-card">
        <h2>🎓 一束光 · 心理咨询师冲刺题库</h2>
        <p class="auth-sub">注册登录后开启三行秒杀卡，手机/电脑进度与刷题遍数云端同步</p>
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
            <input id="inpPhone" type="tel" inputmode="numeric" maxlength="11" placeholder="请输入11位手机号" autocomplete="tel" required>
          </div>
          <button type="submit" class="auth-btn" id="authSubmitBtn">立即注册并开始刷题</button>
        </form>
        <div class="auth-note">☁️ 换手机/电脑用同手机号登录，已答题遍数与错题本自动同步！<br>🔒 如需同时开通三/四级题库，登录后可扫码联系客服开放。</div>
      </div>
    `;
    document.body.appendChild(overlay);

    const errEl = overlay.querySelector('#authErr');
    const regFields = overlay.querySelector('#regOnlyFields');
    const btn = overlay.querySelector('#authSubmitBtn');
    function setErr(msg){
      if (!msg) { errEl.classList.remove('show'); errEl.textContent = ''; }
      else { errEl.textContent = msg; errEl.classList.add('show'); }
    }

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
      if (!/^1[3-9]\d{9}$/.test(phone)) { setErr('请输入正确的 11 位中国大陆手机号'); return; }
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
          res = await callRpc('register_or_login_user', {
            p_name: name, p_phone: phone, p_age: age, p_gender: selectedGender, p_level: selectedLevel
          });
        } else {
          res = await callRpc('quick_login_by_phone', { p_phone: phone });
        }
        if (!res || !res.ok) throw new Error((res && res.message) || '验证失败，请重试');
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
    getUser, setUser, logout, maskPhone, hasAccess, homeHrefFor,
    showAuthModal, showKefuModal, mountUserChip, pullProgress, pushProgress,
    requireLevelPage(pageLevel, onAllowed){
      const proceed = (u) => {
        if (!hasAccess(u, pageLevel)) {
          // If newly logged in user chose the other level, redirect smoothly to their level when coming from login;
          // if already logged in and explicitly visiting forbidden level, show kefu QR modal!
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
