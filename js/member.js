(() => {
  // 日期和時間更新功能
  function updateDateTime() {
    const now = new Date();
    
    // 更新時間
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    const seconds = String(now.getSeconds()).padStart(2, '0');
    const timeDisplay = document.getElementById('timeDisplay');
    if (timeDisplay) {
      timeDisplay.textContent = `${hours}:${minutes}:${seconds}`;
    }
    
    // 更新日期
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
    const weekday = weekdays[now.getDay()];
    const dateDisplay = document.getElementById('dateDisplay');
    if (dateDisplay) {
      dateDisplay.textContent = `${year}年${month}月${day}日 星期${weekday}`;
    }
  }
  
  // 天氣圖標映射
  function getWeatherIcon(condition) {
    const iconMap = {
      '晴': '☀️',
      '晴時多雲': '🌤️',
      '多雲': '⛅',
      '陰': '☁️',
      '小雨': '🌦️',
      '雨': '🌧️',
      '大雨': '🌧️',
      '陣雨': '🌦️',
      '暴雨': '⛈️',
      '雷陣雨': '⛈️',
      '雷陣雨伴冰雹': '⛈️',
      '小雪': '🌨️',
      '雪': '❄️',
      '大雪': '❄️',
      '陣雪': '🌨️',
      '雪粒': '🌨️',
      '凍雨': '🌧️',
      '霧': '🌫️'
    };
    for (let key in iconMap) {
      if (condition && condition.includes(key)) {
        return iconMap[key];
      }
    }
    return '🌤️';
  }
  
  // 獲取地理位置
  function getLocation() {
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const lat = position.coords.latitude;
          const lon = position.coords.longitude;
          fetchWeather(lat, lon);
          reverseGeocode(lat, lon);
        },
        (error) => {
          console.log('定位失敗，使用預設位置');
          // 使用台北作為預設位置
          fetchWeather(25.0330, 121.5654);
          const locationDisplay = document.getElementById('locationDisplay');
          if (locationDisplay) {
            locationDisplay.textContent = '台北市';
          }
        }
      );
    } else {
      console.log('瀏覽器不支持地理定位');
      fetchWeather(25.0330, 121.5654);
      const locationDisplay = document.getElementById('locationDisplay');
      if (locationDisplay) {
        locationDisplay.textContent = '台北市';
      }
    }
  }
  
  // 反向地理編碼（將座標轉換為地址）
  async function reverseGeocode(lat, lon) {
    try {
      // 使用 OpenStreetMap 的 Nominatim API，提高定位精確度
      const response = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}&zoom=18&accept-language=zh-TW`
      );
      const data = await response.json();
      const locationDisplay = document.getElementById('locationDisplay');
      if (locationDisplay && data.address) {
        const city = data.address.city || data.address.town || data.address.county || '';
        const district = data.address.district || data.address.suburb || data.address.village || '';
        const road = data.address.road || '';
        locationDisplay.textContent = city + (district ? ' ' + district : '') + (road ? ' ' + road : '');
      }
    } catch (error) {
      console.log('反向地理編碼失敗');
    }
  }
  
  // 獲取天氣資訊（使用 Open-Meteo 免費天氣 API）
  async function fetchWeather(lat, lon) {
    try {
      const response = await fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,wind_direction_10m&timezone=auto&forecast_days=1`
      );
      const data = await response.json();
      
      if (data.current) {
        const temperature = Math.round(data.current.temperature_2m);
        const apparentTemperature = Math.round(data.current.apparent_temperature);
        const humidity = data.current.relative_humidity_2m;
        const windSpeed = Math.round(data.current.wind_speed_10m);
        const precipitation = data.current.precipitation;
        const weatherCode = data.current.weather_code;
        
        // 天氣代碼解釋
        const weatherDesc = interpretWeatherCode(weatherCode);
        const weatherIcon = getWeatherIcon(weatherDesc);
        
        // 更新天氣顯示
        const temperatureEl = document.getElementById('temperature');
        const weatherIconEl = document.getElementById('weatherIcon');
        const weatherDescEl = document.getElementById('weatherDesc');
        
        if (temperatureEl) {
          temperatureEl.textContent = `${temperature}°C / 體感 ${apparentTemperature}°C`;
        }
        if (weatherIconEl) {
          weatherIconEl.textContent = weatherIcon;
        }
        if (weatherDescEl) {
          let desc = weatherDesc;
          if (humidity !== undefined) desc += ` / 濕度 ${humidity}%`;
          if (windSpeed !== undefined) desc += ` / 風速 ${windSpeed}km/h`;
          if (precipitation > 0) desc += ` / 降水 ${precipitation}mm`;
          weatherDescEl.textContent = desc;
        }
      }
    } catch (error) {
      console.log('獲取天氣失敗:', error);
      const weatherDescEl = document.getElementById('weatherDesc');
      if (weatherDescEl) {
        weatherDescEl.textContent = '天氣資訊暫時無法取得';
      }
    }
  }
  
  // 解釋天氣代碼（來自 Open-Meteo）
  function interpretWeatherCode(code) {
    const codeMap = {
      0: '晴',
      1: '晴時多雲',
      2: '多雲',
      3: '陰',
      45: '霧',
      48: '霧',
      51: '小雨',
      53: '雨',
      55: '大雨',
      56: '凍雨',
      57: '凍雨',
      61: '小雨',
      63: '雨',
      65: '大雨',
      66: '凍雨',
      67: '凍雨',
      71: '小雪',
      73: '雪',
      75: '大雪',
      77: '雪粒',
      80: '陣雨',
      81: '陣雨',
      82: '暴雨',
      85: '陣雪',
      86: '陣雪',
      95: '雷陣雨',
      96: '雷陣雨伴冰雹',
      99: '雷陣雨伴冰雹'
    };
    return codeMap[code] || '多雲';
  }
  
  // 初始化日期時間和天氣
  function initDateTimeWeather() {
    updateDateTime();
    setInterval(updateDateTime, 1000); // 每秒更新時間
    getLocation();
    // 每30分鐘更新一次天氣
    setInterval(getLocation, 30 * 60 * 1000);
  }

  const firebaseConfig = window.FIREBASE_CONFIG;
  if (!firebaseConfig) throw new Error("Missing FIREBASE_CONFIG");

  try {
    firebase.initializeApp(firebaseConfig);
  } catch {}
  const auth = firebase.auth();
  const db = firebase.firestore();
  const FieldValue = firebase.firestore.FieldValue;
  const messaging = (() => {
    try { return firebase.messaging ? firebase.messaging() : null; } catch { return null; }
  })();
  try {
    db.settings({
      experimentalAutoDetectLongPolling: true,
      experimentalForceLongPolling: true,
      useFetchStreams: false,
      ignoreUndefinedProperties: true,
    });
  } catch {}

  let __nwPushInitDone = false;
  async function initIntercomPush(user) {
    if (__nwPushInitDone) return;
    __nwPushInitDone = true;
    if (!user) return;
    if (!messaging) return;
    if (!("Notification" in window)) return;
    if (!("serviceWorker" in navigator)) return;
    const vapidKey = String(window.FIREBASE_VAPID_KEY || "").trim();
    if (!vapidKey) return;
    let perm = Notification.permission;
    if (perm !== "granted") {
      try { perm = await Notification.requestPermission(); } catch { perm = Notification.permission; }
    }
    if (perm !== "granted") return;
    let reg = null;
    try { reg = await navigator.serviceWorker.ready; } catch {}
    if (!reg) return;
    let token = "";
    try { token = await messaging.getToken({ vapidKey, serviceWorkerRegistration: reg }); } catch { token = ""; }
    if (token) {
      try {
        await db.collection("users").doc(String(user.uid)).set(
          {
            fcmTokens: FieldValue.arrayUnion(String(token)),
            fcmUpdatedAtMs: Date.now(),
          },
          { merge: true }
        );
      } catch {}
    }

    try {
      messaging.onMessage((payload) => {
        const data = payload && payload.data ? payload.data : {};
        const callId = String(data.callId || "").trim();
        if (callId) {
          handleIntercomPushCallId(callId).catch(() => {});
          return;
        }
        try {
          if (window.NWNotifyCenter && typeof window.NWNotifyCenter.handleForeground === "function") {
            window.NWNotifyCenter.handleForeground(data);
          }
        } catch {}
      });
    } catch {}
  }

  async function handleIntercomPushCallId(callId) {
    const id = String(callId || "").trim();
    const user = auth.currentUser;
    if (!id || !user) return;
    if (intercomActive) return;
    if (id === intercomIncomingPromptCallId) return;
    let snap = null;
    try { snap = await db.collection("calls").doc(id).get(); } catch { snap = null; }
    if (!snap || !snap.exists) return;
    const d = snap.data() || {};
    if (String(d.status || "").trim() !== "ringing") return;
    if (String(d.toRole || "").trim() !== "resident") return;
    if (String(d.toUid || "").trim() !== String(user.uid)) return;
    showIntercomIncomingNotification({
      callId: id,
      community: String(d.community || "").trim(),
      fromName: String(d.fromName || "社區後台").trim(),
      fromHouseNo: String(d.fromHouseNo || "").trim(),
    }).catch(() => {});

    const prompt = ensureIntercomIncomingModal();
    prepareIntercomModal(prompt);
    closeIntercomIncomingPrompt({ delayMs: 0 });
    intercomIncomingPromptEl = prompt;
    intercomIncomingPromptCallId = id;
    const callDocRef = db.collection("calls").doc(id);
    if (intercomIncomingPromptUnsubDoc) {
      try { intercomIncomingPromptUnsubDoc(); } catch {}
      intercomIncomingPromptUnsubDoc = null;
    }
    intercomIncomingPromptUnsubDoc = callDocRef.onSnapshot((docSnap) => {
      const v = docSnap && docSnap.exists ? (docSnap.data() || {}) : null;
      const st = String((v && v.status) || "").trim();
      if (!v || (st && st !== "ringing")) closeIntercomIncomingPrompt({ delayMs: 0 });
    }, () => {});

    let detach = () => {};
    detach = bindModalClose(prompt, () => {
      detach();
      callDocRef.set({ status: "missed", endedAtMs: Date.now(), endedAt: FieldValue.serverTimestamp() }, { merge: true }).catch(() => {});
      closeIntercomIncomingPrompt({ delayMs: 0 });
    });

    const btnAccept = prompt.querySelector("#btnIntercomAcceptMember");
    const btnReject = prompt.querySelector("#btnIntercomRejectMember");
    const fromName = String(d.fromName || "社區後台").trim() || "社區後台";
    const fromHouse = String(d.fromHouseNo || "").trim();
    setIntercomPeerVisual(prompt, {
      avatarSelector: "#intercomIncomingInitialMember",
      imageSelector: "#intercomIncomingAvatarMember",
      nameSelector: "#intercomIncomingNameMember",
      subSelector: "#intercomIncomingSubMember",
      name: fromName,
      sub: fromHouse || "社區後台",
      avatarDataUrl: String(d.fromAvatarDataUrl || "").trim(),
      fallbackInitial: fromName,
    });

    if (btnReject) {
      btnReject.onclick = async () => {
        try { await callDocRef.set({ status: "rejected", endedAtMs: Date.now(), endedAt: FieldValue.serverTimestamp() }, { merge: true }); } catch {}
        closeIntercomIncomingPrompt({ delayMs: 1000 });
      };
    }
    if (btnAccept) {
      btnAccept.onclick = async () => {
        closeIntercomIncomingPrompt({ delayMs: 0 });
        await intercomAnswerIncomingCall(callDocRef, { id, ...d });
      };
    }

    startIntercomRingtone("incoming");
    prepareIntercomModal(prompt);
  }

  async function handleIntercomDeepLinkFromUrl() {
    const user = auth.currentUser;
    if (!user) return;
    let callId = "";
    let action = "";
    try {
      const u = new URL(String(location.href));
      callId = String(u.searchParams.get("call") || "").trim();
      action = String(u.searchParams.get("action") || "").trim();
    } catch {}
    if (!callId) return;

    if (action === "reject") {
      try {
        const ref = db.collection("calls").doc(callId);
        const snap = await ref.get();
        const d = snap && snap.exists ? (snap.data() || {}) : null;
        if (d && String(d.status || "").trim() === "ringing" && String(d.toRole || "").trim() === "resident" && String(d.toUid || "").trim() === String(user.uid)) {
          await ref.set({ status: "rejected", endedAtMs: Date.now(), endedAt: FieldValue.serverTimestamp() }, { merge: true });
        }
      } catch {}
      try {
        const u2 = new URL(String(location.href));
        u2.searchParams.delete("call");
        u2.searchParams.delete("action");
        history.replaceState(null, "", u2.toString());
      } catch {}
      return;
    }

    try {
      const ref = db.collection("calls").doc(callId);
      const snap = await ref.get();
      const d = snap && snap.exists ? (snap.data() || {}) : null;
      if (d && String(d.toRole || "").trim() === "resident" && String(d.toUid || "").trim() === String(user.uid)) {
        const st = String(d.status || "").trim();
        if (st && st !== "ringing") {
          try {
            const q = new URLSearchParams();
            const cid = String(d.community || "").trim();
            if (cid) q.set("c", cid);
            q.set("call", String(callId));
            q.set("toRole", "resident");
            location.href = `./callrecord.html?${q.toString()}`;
            return;
          } catch {}
        }
      }
    } catch {}

    await handleIntercomPushCallId(callId);
    try {
      const u2 = new URL(String(location.href));
      u2.searchParams.delete("call");
      u2.searchParams.delete("action");
      history.replaceState(null, "", u2.toString());
    } catch {}
  }

  try {
    navigator.serviceWorker?.addEventListener?.("message", (ev) => {
      const data = ev && ev.data ? ev.data : null;
      if (!data) return;
      if (data.type === "INTERCOM_OPEN" && data.url) {
        const url = String(data.url || "").trim();
        if (url && !String(location.href).includes(url)) location.href = url;
      }
      if (data.type === "INTERCOM_PUSH" && data.callId) {
        handleIntercomPushCallId(String(data.callId)).catch(() => {});
      }
      if (data.type === "NOTIFY_PUSH") {
        try {
          if (window.NWNotifyCenter && typeof window.NWNotifyCenter.handleForeground === "function") {
            window.NWNotifyCenter.handleForeground(data);
          }
        } catch {}
      }
      if (data.type === "NOTIFY_OPEN" && data.url) {
        const url = String(data.url || "").trim();
        const name = String(data.module || "通知").trim() || "通知";
        try {
          if (typeof window.__nwOpenMemberPage === "function") window.__nwOpenMemberPage(url, name);
          else if (url) location.href = url;
        } catch {}
      }
    });
  } catch {}

  const STORAGE_CONFIG = "csp_config_v1";
  const STORAGE_ACCOUNTS = "csp_accounts_v1";
  const STORAGE_ACTIVE_COMMUNITY = "csp_active_community_v1";
  const STORAGE_MEMBER_SETTINGS = "csp_member_settings_v1";

  function memberSettingsKey(communityId, uid) {
    return `${String(communityId || "default")}::${String(uid || "anon")}`;
  }
  function loadMemberSettings(communityId, uid) {
    const key = memberSettingsKey(communityId, uid);
    try {
      const stored = localStorage.getItem(STORAGE_MEMBER_SETTINGS);
      const map = stored && typeof stored === "string" ? JSON.parse(stored) : {};
      const obj = map && typeof map === "object" && map[key] && typeof map[key] === "object" ? map[key] : {};
      return {
        sosMode: String(obj.sosMode || "default").trim() === "custom" ? "custom" : "default",
        sosCustomPhone: String(obj.sosCustomPhone || "").trim()
      };
    } catch {
      return { sosMode: "default", sosCustomPhone: "" };
    }
  }
  function saveMemberSettings(communityId, uid, patch) {
    const key = memberSettingsKey(communityId, uid);
    let map = {};
    try {
      const raw = localStorage.getItem(STORAGE_MEMBER_SETTINGS);
      map = raw && typeof raw === "string" ? JSON.parse(raw) : {};
    } catch {}
    if (!map || typeof map !== "object") map = {};
    const prev = loadMemberSettings(communityId, uid);
    map[key] = { ...prev, ...(patch && typeof patch === "object" ? patch : {}) };
    localStorage.setItem(STORAGE_MEMBER_SETTINGS, JSON.stringify(map));
    return map[key];
  }

  const legacyRowDButtons = [
    { name: "AI對話", icon: "photo/b01.png", url: "#" },
    { name: "郵件包裹", icon: "photo/b02.png", url: "#" },
    { name: "監視系統", icon: "photo/b03.png", url: "#" },
    { name: "財務報表", icon: "photo/b04.png", url: "#" },
    { name: "社區園地", icon: "photo/b05.png", url: "#" },
    { name: "區大直播", icon: "photo/b06.png", url: "live-meeting.html" },
    { name: "設施預約", icon: "photo/b07.png", url: "#" },
    { name: "會議記錄", icon: "photo/b08.png", url: "#" },
  ];

  const isLegacyRowDButtons = (buttons) => {
    if (!Array.isArray(buttons) || buttons.length !== legacyRowDButtons.length) return false;
    return buttons.every((b, i) => {
      const legacy = legacyRowDButtons[i];
      if (!b || String(b.name || "") !== legacy.name) return false;
      if (b.openExternal) return false;
      if (b.data) return false;
      const icon = String(b.icon || "");
      if (icon && icon !== legacy.icon) return false;
      const url = String(b.url || "").trim();
      if (legacy.url === "live-meeting.html") return !url || url === "#" || url === "live-meeting.html";
      return !url || url === "#";
    });
  };

  const defaultRowDButtons = [
    { name: "包裹郵件", icon: "photo/a01.png", url: "parcel.html" },
    { name: "訪客登記", icon: "photo/a02.png", url: "visitor-resident.html" },
    { name: "社區園地", icon: "photo/a03.png", url: "bulletin-community.html" },
    { name: "公設預約", icon: "photo/a04.png", url: "facility.html" },
    { name: "車位管理", icon: "photo/a05.png", url: "parking.html" },
    { name: "抄表紀錄", icon: "photo/a06.png", url: "number-list.html" },
    { name: "財務報表", icon: "photo/a07.png", url: "bulletin-finance.html" },
    { name: "區大直播", icon: "photo/a08.png", url: "live-meeting.html" },
    { name: "會議記錄", icon: "photo/a09.png", url: "bulletin-meeting.html" },
    { name: "通知清潔", icon: "photo/a10.png", url: "clean-report.html" },
    { name: "社區活動", icon: "photo/a11.png", url: "bulletin-activity.html" },
    { name: "AI對話", icon: "photo/a12.png", url: "https://gemini.google.com/?hl=zh-TW", openExternal: true },
  ];

  const defaultRowFButtons = [
    { name: "福利通", icon: "photo/b09.png", url: "https://info.talk.tw/", openExternal: true },
    { name: "銀髮族", icon: "photo/b10.png", url: "https://www.hpa.gov.tw/Pages/List.aspx?nodeid=39", openExternal: true },
    { name: "美食街", icon: "photo/b11.png", url: "https://www.dachu.co/node/dishes", openExternal: false },
    { name: "購物樂", icon: "photo/b12.png", url: "https://www.gomaji.com/?city=1", openExternal: true },
    { name: "聽音樂", icon: "photo/b13.png", url: "https://tradio.gov.taipei/", openExternal: true },
    { name: "影視台", icon: "photo/b14.png", url: "https://m.4gtv.tv/", openExternal: false },
    { name: "電子書", icon: "photo/b15.png", url: "https://www.pubu.com.tw/", openExternal: true },
    { name: "遊戲網", icon: "photo/b16.png", url: "https://www.pubu.com.tw/", openExternal: false },
  ];
  const defaultCommitteeButtons = [
    { name: "社區班表", icon: "photo/k01.png", url: "#", openExternal: false },
    { name: "社區公約", icon: "photo/k02.png", url: "#", openExternal: false },
    { name: "待辦事項", icon: "photo/k03.png", url: "#", openExternal: false },
    { name: "例行會議", icon: "photo/k04.png", url: "#", openExternal: false },
    { name: "每日日誌", icon: "photo/k05.png", url: "#", openExternal: false },
    { name: "每日督巡", icon: "photo/k06.png", url: "#", openExternal: false },
    { name: "每日巡邏", icon: "photo/k07.png", url: "admin.html#community/patrol-report/patrol", openExternal: false },
    { name: "每日清潔", icon: "photo/k08.png", url: "admin.html#community/clean/patrol", openExternal: false },
  ];

  const state = {
    communities: [],
    config: null,
    currentUserProfile: null,
    currentUserRole: "",
  };
  const catalogResidentButtons = [
    { id: "resident-committee", name: "管委會", defaultUrl: "#resident/resident-committee", hint: "", icon: "committee" },
    { id: "resident-service", name: "客服", defaultUrl: "#resident/resident-service", hint: "", icon: "headset" },
  ];

  const navEl = document.getElementById("nav");
  const contentEl = document.getElementById("content");
  const pageTitleEl = document.getElementById("pageTitle");
  const pageSubtitleEl = document.getElementById("pageSubtitle");

  function defaultConfig() {
    const toButton = (x) => ({ enabled: true, url: x.defaultUrl });
    return { 
      residentButtons: Object.fromEntries(catalogResidentButtons.map((x) => [x.id, toButton(x)])),
      rowAImages: [],
      rowAInterval: 5,
      rowDButtons: defaultRowDButtons.map(b => ({ ...b })),
      rowFButtons: defaultRowFButtons.map(b => ({ ...b })),
      committeeButtons: defaultCommitteeButtons.map(b => ({ ...b })),
      serviceUrl: "",
      sosActionMode: "backend",
      sosPhoneNumber: "",
      sosButtonText: "SOS"
    };
  }

  function loadAccounts() {
    return { communities: state.communities, residents: [] };
  }

  function readUrlCommunityKey() {
    try {
      const params = new URLSearchParams(location.search);
      return String(params.get("c") || "").trim();
    } catch {
      return "";
    }
  }

  function setHeaderCommunityText(text) {
    const subEl = document.getElementById("communityNameSub");
    if (!subEl) return;
    const value = String(text || "").trim();
    subEl.textContent = value;
    subEl.style.setProperty("text-align", "left");
    try {
      if (value) subEl.setAttribute("title", value);
      else subEl.removeAttribute("title");
    } catch {}
  }

  function resolveHeaderCommunityName() {
    try {
      const accounts = loadAccounts();
      const cid = resolveActiveCommunityId();
      const c = (accounts.communities || []).find((x) => x && x.id === cid) || null;
      const urlC = readUrlCommunityKey();
      const cname = c ? String(c.name || "").trim() : "";
      return cname || urlC || String(cid || "").trim() || "";
    } catch {
      return "";
    }
  }

  async function ensureUrlCommunityKey(user) {
    const existing = readUrlCommunityKey();
    if (existing) return existing;

    try {
      const fromSession = String(sessionStorage.getItem("csp_last_cid") || "").trim();
      if (fromSession) {
        try { localStorage.setItem(STORAGE_ACTIVE_COMMUNITY, fromSession); } catch {}
        const u = new URL(location.href);
        u.searchParams.set("c", fromSession);
        history.replaceState(null, "", u.toString());
        return fromSession;
      }
    } catch {}

    if (!user) return "";
    try {
      const udoc = await db.collection("users").doc(String(user.uid)).get();
      const udata = udoc && udoc.exists ? (udoc.data() || {}) : {};
      const cid = String(udata.community || "").trim();
      if (!cid || cid === "default") return "";
      try { localStorage.setItem(STORAGE_ACTIVE_COMMUNITY, cid); } catch {}
      try { sessionStorage.setItem("csp_last_cid", cid); } catch {}
      const u = new URL(location.href);
      u.searchParams.set("c", cid);
      history.replaceState(null, "", u.toString());
      return cid;
    } catch {
      return "";
    }
  }

  function resolveActiveCommunityId() {
    const accounts = loadAccounts();
    const list = accounts.communities || [];
    
    try {
      const urlCidRaw = readUrlCommunityKey();
      const urlCid = urlCidRaw.toLowerCase();
      if (urlCid) {
        const found = list.find((x) => x && (String(x.id || "").trim().toLowerCase() === urlCid || String(x.username || "").trim().toLowerCase() === urlCid || String(x.docId || "").trim().toLowerCase() === urlCid));
        if (found && found.id) {
          localStorage.setItem(STORAGE_ACTIVE_COMMUNITY, found.id);
          return found.id;
        }
      }
    } catch {}

    const saved = localStorage.getItem(STORAGE_ACTIVE_COMMUNITY);
    const savedMatched = saved ? findCommunityRecordByKey(saved) : null;
    if (savedMatched && savedMatched.id) {
      localStorage.setItem(STORAGE_ACTIVE_COMMUNITY, savedMatched.id);
      return savedMatched.id;
    }
    const first = list.find((x) => x && x.enabled)?.id || list[0]?.id || "";
    if (saved && !list.length) return saved;
    if (first) {
      localStorage.setItem(STORAGE_ACTIVE_COMMUNITY, first);
      return first;
    }
    return "default";
  }

  function findCommunityRecordByKey(communityKey) {
    const key = String(communityKey || "").trim().toLowerCase();
    if (!key) return null;
    const accounts = loadAccounts();
    const list = Array.isArray(accounts.communities) ? accounts.communities : [];
    return list.find((x) => x && (
      String(x.id || "").trim().toLowerCase() === key ||
      String(x.username || "").trim().toLowerCase() === key ||
      String(x.docId || "").trim().toLowerCase() === key
    )) || null;
  }

  function resolveCanonicalCommunityId(communityKey) {
    const raw = String(communityKey || "").trim();
    const matched = findCommunityRecordByKey(raw);
    if (matched && matched.id) return String(matched.id).trim();
    const active = String(resolveActiveCommunityId() || "").trim();
    return active || raw || "default";
  }

  function configDocRef(communityId) {
    return db.collection("communities").doc(String(communityId || "default")).collection("settings").doc("app_config");
  }

  function loadConfig() {
    try {
      const parsed = state.config && typeof state.config === "object" ? state.config : {};
      const d = defaultConfig();
      
      const mergeButtons = (saved, defaults) => {
        const baseDefaults = defaults.map((b) => ({ ...b }));
        if (!Array.isArray(saved) || saved.length === 0) return baseDefaults;

        const norm = (v) => String(v || "").trim();
        const defaultByIcon = new Map(baseDefaults.map((b) => [norm(b.icon), b]).filter(([k]) => Boolean(k)));
        const defaultByName = new Map(baseDefaults.map((b) => [norm(b.name), b]).filter(([k]) => Boolean(k)));
        const used = new Set();
        const out = [];

        const pickDefault = (b) => {
          const iconKey = norm(b && b.icon);
          const nameKey = norm(b && b.name);
          return defaultByIcon.get(iconKey) || defaultByName.get(nameKey) || null;
        };

        saved.forEach((b) => {
          if (!b || typeof b !== "object") return;
          const def = pickDefault(b) || {};
          const merged = { ...def, ...b };
          merged.openExternal = Boolean(b.openExternal);
          const savedUrl = String(b.url || "").trim();
          const defUrl = String(def.url || "").trim();
          const nameKey = String(b.name || def.name || "").trim();
          const LEGACY_METER_URL = "#resident/meter-reading";
          const TARGET_METER_URL = "number-list.html";
          if (nameKey === "抄表紀錄" && savedUrl === LEGACY_METER_URL) {
            merged.url = TARGET_METER_URL;
          } else if ((!savedUrl || savedUrl === "#") && defUrl && defUrl !== "#") {
            merged.url = defUrl;
          }
          out.push(merged);
          const k = norm(def.icon) || norm(def.name);
          if (k) used.add(k);
        });

        baseDefaults.forEach((def) => {
          const k = norm(def.icon) || norm(def.name);
          if (!k || used.has(k)) return;
          out.push({ ...def });
        });

        return out.slice(0, baseDefaults.length);
      };

      // 後台「圖覽」未設定任何圖片時，回傳空陣列，由前台改以文字呈現
      const rowAImages = Array.isArray(parsed.rowAImages)
        ? parsed.rowAImages.filter(img => img && (img.url || img.data))
        : [];

      return { 
        residentButtons: { ...d.residentButtons, ...(parsed.residentButtons || {}) },
        rowAImages: rowAImages,
        rowAInterval: parsed.rowAInterval || 5,
        rowDButtons: mergeButtons(isLegacyRowDButtons(parsed.rowDButtons) ? [] : parsed.rowDButtons, defaultRowDButtons),
        rowFButtons: mergeButtons(parsed.rowFButtons, defaultRowFButtons),
        committeeButtons: mergeButtons(parsed.committeeButtons, defaultCommitteeButtons),
        serviceUrl: parsed.serviceUrl || "",
        sosActionMode: String(parsed.sosActionMode || d.sosActionMode || "backend").trim() || "backend",
        sosPhoneNumber: String(parsed.sosPhoneNumber || d.sosPhoneNumber || "").trim(),
        sosButtonText: String(parsed.sosButtonText || d.sosButtonText || "SOS").trim() || "SOS"
      };
    } catch {
      return defaultConfig();
    }
  }

  function refreshLoginInfo(user) {
    const accounts = loadAccounts();
    const cid = resolveActiveCommunityId();
    const c = accounts.communities.find((x) => x && x.id === cid) || null;
    const urlC = readUrlCommunityKey();
    const cname = c ? String(c.name || "").trim() : "";
    const el = document.getElementById("loginInfo");
    if (el) el.textContent = `已登入：${user.email || "（未知）"}｜${cname || urlC || cid}`;
    setHeaderCommunityText(resolveHeaderCommunityName());
  }

  function ensureConfigSubscription() {
    const cid = resolveActiveCommunityId();
    if (state._configUnsub) state._configUnsub();
    state._configUnsub = configDocRef(cid).onSnapshot((doc) => {
      state.config = doc && doc.exists ? (doc.data() || null) : null;
      const raw = state.config && typeof state.config === "object" ? state.config : {};
      const LEGACY_METER_URL = "#resident/meter-reading";
      const TARGET_METER_URL = "number-list.html";
      let patch = {};
      let needPatch = false;
      const rowD = Array.isArray(raw.rowDButtons) ? raw.rowDButtons : null;
      const meterButton = Array.isArray(rowD) && rowD.length >= 6 ? rowD[5] : null;
      if (meterButton && typeof meterButton === "object") {
        const savedUrl = String(meterButton.url || "").trim();
        if (savedUrl === LEGACY_METER_URL || (!savedUrl && String(meterButton.name || "") === "抄表紀錄")) {
          patch.rowDButtons = rowD.map((b, i) => {
            if (i !== 5 || !b || typeof b !== "object") return b;
            return { ...b, url: TARGET_METER_URL };
          });
          needPatch = true;
        }
      }
      if (needPatch && doc && doc.exists && cid) {
        const serverTs = (typeof firebase !== "undefined" && firebase.firestore && firebase.firestore.FieldValue)
          ? firebase.firestore.FieldValue.serverTimestamp() : null;
        if (serverTs) patch.updatedAt = serverTs;
        try {
          configDocRef(cid).set(patch, { merge: true }).catch(() => {});
        } catch {}
      }
      render();
    }, () => {
      state.config = null;
      render();
    });
  }

  let memberIntercomMissedUnsub = null;
  let memberIntercomMissedHiddenUnsub = null;
  let memberIntercomMissedCount = 0;
  let memberIntercomMissedCallIdSet = new Set();
  let memberIntercomMissedDocsByStatus = new Map();
  let memberIntercomHiddenCallIdSet = new Set();
  let memberIntercomReadCallIdSet = new Set();

  const MEMBER_INTERCOM_MISSED_STATUSES = ["missed", "rejected", "busy", "ended"];

  function isMemberIntercomAnsweredCall(d) {
    const data = d && typeof d === "object" ? d : {};
    const st = String(data.status || "").trim();
    if (st === "accepted") return true;
    const ans = data.answer && typeof data.answer === "object" ? data.answer : null;
    return Boolean(ans && ans.sdp);
  }

  function isMemberIntercomMissedCall(d) {
    const data = d && typeof d === "object" ? d : {};
    const st = String(data.status || "").trim();
    if (st === "ringing" || st === "accepted") return false;
    if (isMemberIntercomAnsweredCall(data)) return false;
    return MEMBER_INTERCOM_MISSED_STATUSES.indexOf(st) !== -1;
  }

  function formatHeaderBadgeNumber(value) {
    const n = Number.isFinite(Number(value)) ? Number(value) : 0;
    if (n <= 0) return "0";
    if (n > 99) return "99+";
    return String(n);
  }

  function isChatphoneEnabledForResident() {
    try {
      const cfg = state.config && typeof state.config === "object" ? state.config : {};
      const rs = cfg.residentsSubnav && typeof cfg.residentsSubnav === "object" ? cfg.residentsSubnav : null;
      const tabs = rs && rs.communityTabs && typeof rs.communityTabs === "object" ? rs.communityTabs : null;
      if (tabs && typeof tabs.chatphone === "boolean") return !!tabs.chatphone;
      return true;
    } catch {
      return true;
    }
  }

  function updateMemberIntercomMissedBadgeUI() {
    const badge = document.getElementById("btnNotificationBadge");
    if (!badge) return;
    const enabled = isChatphoneEnabledForResident();
    const n = Number.isFinite(Number(memberIntercomMissedCount)) ? Number(memberIntercomMissedCount) : 0;
    badge.textContent = formatHeaderBadgeNumber(n);
    badge.hidden = !enabled || n <= 0;
  }

  function recomputeMemberIntercomMissedCount() {
    const byId = new Map();
    (memberIntercomMissedDocsByStatus ? Array.from(memberIntercomMissedDocsByStatus.values()) : []).forEach((arr) => {
      (Array.isArray(arr) ? arr : []).forEach((it) => {
        const id = String(it && it.id ? it.id : "").trim();
        if (!id) return;
        byId.set(id, it);
      });
    });
    const missedIdSet = new Set();
    let count = 0;
    byId.forEach((it, id) => {
      const d = it && it.data && typeof it.data === "object" ? it.data : {};
      if (!isMemberIntercomMissedCall(d)) return;
      missedIdSet.add(id);
      if (memberIntercomHiddenCallIdSet.has(id)) return;
      if (memberIntercomReadCallIdSet.has(id)) return;
      count += 1;
    });
    memberIntercomMissedCallIdSet = missedIdSet;
    memberIntercomMissedCount = count;
    updateMemberIntercomMissedBadgeUI();
  }

  async function markMemberIntercomMissedAsRead() {
    try {
      const ids = Array.from(memberIntercomMissedCallIdSet)
        .map((id) => String(id || "").trim())
        .filter((id) => id && !memberIntercomReadCallIdSet.has(id));
      if (!ids.length) return;
      ids.forEach((id) => memberIntercomReadCallIdSet.add(id));
      recomputeMemberIntercomMissedCount();
      const me = auth && auth.currentUser ? auth.currentUser : null;
      const uid = me && me.uid ? String(me.uid) : "";
      if (!uid) return;
      await db.collection("users").doc(uid).set(
        { readCallIds: FieldValue.arrayUnion(...ids) },
        { merge: true }
      );
    } catch {}
  }

  function applyChatphoneHeaderVisibility() {
    const btn = document.getElementById("btnNotification");
    if (!btn) return;
    const enabled = isChatphoneEnabledForResident();
    btn.hidden = !enabled;
    if (!enabled) {
      const badge = document.getElementById("btnNotificationBadge");
      if (badge) badge.hidden = true;
    }
  }

  function stopMemberIntercomMissedSubscription() {
    if (memberIntercomMissedUnsub) {
      try { memberIntercomMissedUnsub(); } catch {}
    }
    if (memberIntercomMissedHiddenUnsub) {
      try { memberIntercomMissedHiddenUnsub(); } catch {}
    }
    memberIntercomMissedUnsub = null;
    memberIntercomMissedHiddenUnsub = null;
    memberIntercomMissedCallIdSet = new Set();
    memberIntercomMissedDocsByStatus = new Map();
    memberIntercomHiddenCallIdSet = new Set();
    memberIntercomReadCallIdSet = new Set();
    memberIntercomMissedCount = 0;
    updateMemberIntercomMissedBadgeUI();
  }

  function startMemberIntercomMissedCountListener(communityId) {
    stopMemberIntercomMissedSubscription();
    const cid = String(communityId || "").trim() || "default";
    const me = auth && auth.currentUser ? auth.currentUser : null;
    const uid = me && me.uid ? String(me.uid) : "";
    if (!uid || !cid || cid === "default") return;
    try {
      memberIntercomMissedHiddenUnsub = db.collection("users").doc(uid).onSnapshot((doc) => {
        const data = doc && doc.exists ? (doc.data() || {}) : {};
        const rawHidden = Array.isArray(data.hiddenCallIds) ? data.hiddenCallIds : [];
        memberIntercomHiddenCallIdSet = new Set(rawHidden.map((id) => String(id || "").trim()).filter(Boolean));
        const rawRead = Array.isArray(data.readCallIds) ? data.readCallIds : [];
        memberIntercomReadCallIdSet = new Set(rawRead.map((id) => String(id || "").trim()).filter(Boolean));
        recomputeMemberIntercomMissedCount();
      }, () => {
        memberIntercomHiddenCallIdSet = new Set();
        memberIntercomReadCallIdSet = new Set();
        recomputeMemberIntercomMissedCount();
      });
      memberIntercomMissedDocsByStatus = new Map();
      const unsubs = MEMBER_INTERCOM_MISSED_STATUSES.map((st) => db
        .collection("calls")
        .where("community", "==", cid)
        .where("toRole", "==", "resident")
        .where("toUid", "==", uid)
        .where("status", "==", st)
        .onSnapshot((snap) => {
          const next = (snap && snap.docs ? snap.docs : []).map((d) => ({ id: String(d && d.id || "").trim(), data: (d.data() || {}) }));
          memberIntercomMissedDocsByStatus.set(st, next);
          recomputeMemberIntercomMissedCount();
        }, () => {
          memberIntercomMissedDocsByStatus.set(st, []);
          recomputeMemberIntercomMissedCount();
        }));
      memberIntercomMissedUnsub = () => {
        unsubs.forEach((fn) => { try { fn(); } catch {} });
      };
    } catch {
      memberIntercomMissedUnsub = null;
      memberIntercomMissedHiddenUnsub = null;
    }
  }

  function ensureChatphoneRuntimeState() {
    const enabled = isChatphoneEnabledForResident();
    if (!enabled) {
      stopMemberIntercomMissedSubscription();
      return;
    }
    if (!memberIntercomMissedUnsub) {
      try { startMemberIntercomMissedCountListener(resolveActiveCommunityId()); } catch {}
    }
  }

  function ensureCommunitiesSubscription(user) {
    db.collection("communities").get().then((snap) => {
      state.communities = snap.docs.map((d) => {
        const v = d.data() || {};
        return { id: String(v.id || d.id), docId: String(d.id || ""), name: String(v.name || ""), username: String(v.username || ""), enabled: v.enabled !== false };
      });
      refreshLoginInfo(user);
      ensureConfigSubscription();
      try { startMemberIntercomIncomingListener(resolveActiveCommunityId()); } catch {}
      try { startMemberIntercomMissedCountListener(resolveActiveCommunityId()); } catch {}
      render();
    }).catch(() => {
      state.communities = [];
      refreshLoginInfo(user);
      ensureConfigSubscription();
      try { startMemberIntercomIncomingListener(resolveActiveCommunityId()); } catch {}
      try { startMemberIntercomMissedCountListener(resolveActiveCommunityId()); } catch {}
      render();
    });
  }

  function parseRoute() {
    const raw = String(location.hash || "").replace(/^#/, "").trim();
    if (!raw) return { moduleId: "home" };
    const parts = raw.split("/");
    const role = parts[0] || "resident";
    if (role !== "resident") return { moduleId: "home" };
    return { moduleId: parts[1] || "home" };
  }

  function normalizeSessionOrDocRole(roleValue) {
    const role = String(roleValue || "").trim().toLowerCase();
    if (role === "admin" || role === "系統管理員" || role === "系統管理者" || role === "系統") return "admin";
    if (role === "resident" || role === "住戶") return "resident";
    if (role === "community" || role === "社區") return "community";
    return role;
  }

  function canViewResidentCommittee() {
    try {
      if (String(sessionStorage.getItem("csp_sysadmin") || "") === "1") return true;
    } catch {}
    try {
      const me = auth && auth.currentUser ? auth.currentUser : null;
      if (me && me.uid && String(sessionStorage.getItem("csp_system_admin_uid") || "") === String(me.uid)) return true;
    } catch {}
    const role = normalizeSessionOrDocRole(state.currentUserRole || sessionStorage.getItem("csp_role") || "");
    if (role === "admin") return true;
    const profileRole = normalizeSessionOrDocRole(state.currentUserProfile && state.currentUserProfile.role);
    if (profileRole === "admin") return true;
    if (profileRole === "community") {
      const ap = Array.isArray(state.currentUserProfile && state.currentUserProfile.accessiblePages) ? state.currentUserProfile.accessiblePages : null;
      if (!ap) return true;
      return ap.map((x) => String(x || "").trim()).indexOf("resident") !== -1;
    }
    if (role !== "resident") return false;
    const category = String(
      (state.currentUserProfile && (state.currentUserProfile.category || state.currentUserProfile.residentCategory)) || ""
    ).trim();
    return category === "委員" || category.includes("委員");
  }

  function isResidentModuleAllowed(moduleId) {
    const id = String(moduleId || "").trim();
    if (!id || id === "home" || id === "resident-service") return true;
    if (id === "resident-committee") return canViewResidentCommittee();
    return true;
  }

  function buildNav() {
    const cfg = loadConfig();
    const items = [{ id: "home", name: "首頁", hint: "Home", icon: "home", enabled: true, url: "#resident/home" }]
      .concat(catalogResidentButtons.map((x) => ({ ...x, ...cfg.residentButtons[x.id] })));
    navEl.innerHTML = items
      .filter((x) => x.enabled && isResidentModuleAllowed(x.id))
      .map((m) => `
            <a href="${m.url || "#resident/home"}" data-id="${m.id}" aria-current="false">
              <span aria-hidden="true">${icon(m.icon || "dot")}</span>
              <span class="label">${m.name}</span>
              <span class="hint">${m.hint || ""}</span>
            </a>
          `)
      .join("");
    navEl.querySelectorAll("a").forEach((a) => {
      a.addEventListener("click", (e) => {
        e.preventDefault();
        const moduleId = a.getAttribute("data-id");
        if (!isResidentModuleAllowed(moduleId)) {
          location.hash = "#resident/home";
          return;
        }
        if (moduleId === "resident-committee") {
          location.hash = a.getAttribute("href");
          return;
        }
        if (moduleId === "resident-service") {
          const cfg = loadConfig();
          openPageModal(cfg.serviceUrl || "", "客服中心");
          return;
        }
        location.hash = a.getAttribute("href");
      });
    });
  }

  function icon(kind) {
    if (kind === "home") {
      return `
            <svg viewBox="0 0 24 24" fill="none">
              <path d="M4 10.5 12 4l8 6.5V20a1.5 1.5 0 0 1-1.5 1.5H5.5A1.5 1.5 0 0 1 4 20v-9.5Z" stroke="currentColor" stroke-width="1.7" />
              <path d="M9 21v-7a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v7" stroke="currentColor" stroke-width="1.7" />
            </svg>
          `;
    }
    if (kind === "bell") {
      return `
            <svg viewBox="0 0 24 24" fill="none">
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
              <path d="M13.73 21a2 2 0 0 1-3.46 0" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
            </svg>
          `;
    }
    if (kind === "headset") {
      return `
            <svg viewBox="0 0 24 24" fill="none">
              <path d="M4 14V11a8 8 0 1 1 16 0v3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
              <path d="M18 14h2a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
              <path d="M4 14h2a2 2 0 0 0 2 2v2a2 2 0 0 0-2 2H4a2 2 0 0 0-2-2v-2a2 2 0 0 0 2-2z" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
              <path d="M20 18v2a2 2 0 0 1-2 2h-2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          `;
    }
    if (kind === "committee") {
      return `
            <svg viewBox="0 0 24 24" fill="none">
              <path d="M4.25 9.25 8.5 13.5 12 8.75 15.5 13.5 19.75 9.25 18 18H6l-1.75-8.75Z" fill="currentColor"/>
              <path d="M6 18h12l-.6 3H6.6L6 18Z" fill="currentColor"/>
            </svg>
          `;
    }
    return `
          <svg viewBox="0 0 24 24" fill="none">
            <path d="M12 21.5c5.247 0 9.5-4.253 9.5-9.5S17.247 2.5 12 2.5 2.5 6.753 2.5 12 6.753 21.5 12 21.5Z" stroke="currentColor" stroke-width="1.7" opacity="0.9"/>
            <path d="M12 8.2h.01" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/>
            <path d="M12 16v-5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
          </svg>
        `;
  }

  function setActive(moduleId) {
    if (!isResidentModuleAllowed(moduleId)) {
      moduleId = "home";
      if (location.hash !== "#resident/home") {
        history.replaceState(null, "", `${location.pathname}${location.search}#resident/home`);
      }
    }
    navEl.querySelectorAll("a").forEach((a) => a.setAttribute("aria-current", a.dataset.id === moduleId ? "page" : "false"));

    if (moduleId === "resident-committee") {
      pageTitleEl.textContent = "";
      pageSubtitleEl.textContent = "";
      contentEl.innerHTML = committeeView();
      return;
    }
    if (moduleId === "resident-service") {
      const cfg = loadConfig();
      pageTitleEl.textContent = "";
      pageSubtitleEl.textContent = "";
      contentEl.innerHTML = homeView();
      openPageModal(cfg.serviceUrl || "", "客服中心");
      return;
    }
    if (moduleId === "meter-reading") {
      pageTitleEl.textContent = "抄錶紀錄／繳費";
      pageSubtitleEl.textContent = "自家水電瓦斯歷史用量、核異申請與繳費通知";
      contentEl.innerHTML = "";
      const profile = state.currentUserProfile || {};
      const displayName = String(profile.displayName || profile.name || "").trim();
      const houseNo = String(profile.houseNo || profile.unit || "").trim() || "—";
      const communityId = String(resolveActiveCommunityId() || "").trim() || (sessionStorage.getItem("csp_last_cid") || "").trim() || "default";
      const currentUser = (typeof auth !== "undefined" && auth && auth.currentUser) ? auth.currentUser : null;
      const uidStr = currentUser ? String(currentUser.uid || "") : "";
      if (typeof window.NwMeterReading !== "undefined" && window.NwMeterReading.UI) {
        window.NwMeterReading.UI.renderResidentPage(contentEl, {
          communityId,
          houseNo,
          uid: uidStr,
          name: displayName,
        });
      } else {
        contentEl.innerHTML = `<div style="padding:24px;color:#d00;">抄錶模組尚未載入，請稍後再試。</div>`;
      }
      return;
    }
    pageTitleEl.textContent = "";
    pageSubtitleEl.textContent = "";
    contentEl.innerHTML = homeView();
    if (moduleId === "home") {
      renderRowACarousel();
    }
  }

  // 使用事件委托处理按钮点击
  // 在 document 级别监听，确保所有按钮都能被处理
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("a.grid-btn");
    if (!btn) return;
    
    e.preventDefault();
    e.stopPropagation();
    
    const url = btn.getAttribute("data-url") || btn.getAttribute("href");
    const name = btn.getAttribute("data-name");
    const isExternal = btn.getAttribute("data-external") === "1";
    
    if (!url || url === "#") return;
    
    // 处理外部链接
    if (isExternal) {
      window.open(url, "_blank");
    } 
    // 处理本地 html 文件
    else if (url && url !== "#" && !url.startsWith("#")) {
      openPageModal(url, name);
    }
  });

  // SOS 按钮事件委托（a.btn-sos 同步導航 / 後台通報，完全繞過手機系統二次確認）
  document.addEventListener("click", (e) => {
    const sosBtn = e.target.closest(".btn-sos");
    if (!sosBtn) return;
    e.stopPropagation();
    sendSOS();
    e.preventDefault();
  }, { capture: true });

  function openPageModal(url, name) {
    const modal = document.getElementById("externalPageModal");
    const iframe = document.getElementById("externalPageIframe");
    const title = document.getElementById("externalPageModalTitle");
    const errorContainer = document.getElementById("externalPageError");
    const errorOpenBtn = document.getElementById("btnExternalPageErrorOpen");
    const communityNameEl = document.getElementById("externalPageModalCommunityName");

    if (!modal || !iframe || !title) return;

    const normalizeModalUrl = (raw) => {
      const input = String(raw || "").trim();
      if (!input) return { url: "", parsed: null };
      try {
        const parsed = new URL(input, location.href);
        const host = String(parsed.hostname || "").toLowerCase();
        const isLocalDevHost = host === "localhost" || host === "127.0.0.1";
        if (isLocalDevHost) {
          const cur = new URL(location.href);
          parsed.protocol = cur.protocol;
          parsed.host = cur.host;
          const baseDir = String(cur.pathname || "/").replace(/\/[^\/]*$/, "/");
          const p = String(parsed.pathname || "/");
          if (baseDir && baseDir !== "/" && p.startsWith("/") && !p.startsWith(baseDir)) {
            parsed.pathname = `${baseDir}${p.replace(/^\//, "")}`;
          }
        }
        return { url: parsed.toString(), parsed };
      } catch {
        return { url: input, parsed: null };
      }
    };

    const resolved = normalizeModalUrl(url);
    let resolvedUrl = resolved.url;
    if (resolved.parsed) {
      const sameOrigin = String(resolved.parsed.origin || "") === String(location.origin || "");
      const pathname = String(resolved.parsed.pathname || "");
      const isLocalHtml = sameOrigin && pathname.toLowerCase().endsWith(".html");
      if (isLocalHtml) {
        const activeCid = String(localStorage.getItem("csp_active_community_v1") || "").trim();
        const cKey = String(activeCid || readUrlCommunityKey() || "").trim();
        if (cKey && cKey !== "default") resolved.parsed.searchParams.set("c", cKey);
        resolved.parsed.searchParams.set("embed", "1");
        resolved.parsed.searchParams.set("v", "16");
        resolvedUrl = resolved.parsed.toString();
      }
    }

    // 更新標題與按鈕網址
    title.textContent = name || "頁面";
    if (errorOpenBtn) errorOpenBtn.href = resolvedUrl || url;

    // 獲取並顯示社區名稱
    const accounts = loadAccounts();
    const cid = resolveActiveCommunityId();
    const c = accounts.communities.find((x) => x && x.id === cid) || null;
    const urlC = readUrlCommunityKey();
    const cname = c ? String(c.name || "").trim() : "";
    const displayCommunityName = cname || urlC || cid || "";
    if (communityNameEl) {
      communityNameEl.textContent = displayCommunityName;
    }

    // 先確保錯誤區塊被完全隱藏
    if (errorContainer) {
      errorContainer.hidden = true;
      errorContainer.style.display = "none";
    }

    // 檢查是否為本地頁面（.html 結尾或本地路徑）
    const sameOrigin = Boolean(resolved.parsed && resolved.parsed.origin === location.origin);
    const pathname = resolved.parsed ? String(resolved.parsed.pathname || "") : "";
    const isLocalPage = sameOrigin && pathname.toLowerCase().endsWith(".html");
    
    // 檢查是否為已知無法嵌入的外部網站
    const blockedDomains = ["google.com", "gemini.google.com", "facebook.com", "youtube.com", "line.me"];
    const host = resolved.parsed ? String(resolved.parsed.hostname || "").toLowerCase() : "";
    const isBlocked = !isLocalPage && blockedDomains.some(domain => host === domain || host.endsWith(`.${domain}`));

    if (isBlocked) {
      iframe.hidden = true;
      iframe.style.display = "none";
      iframe.src = "";
      if (errorContainer) {
        errorContainer.hidden = false;
        errorContainer.style.display = "block";
      }
    } else {
      iframe.hidden = false;
      iframe.style.display = "block";
      iframe.src = resolvedUrl || url;
    }

    modal.hidden = false;
  }

  // 供外部模組（如通知中心）開啟住戶端子頁與取得目前社區
  try {
    window.__nwOpenMemberPage = openPageModal;
    window.__nwResolveCommunityId = resolveActiveCommunityId;
  } catch {}

  function resolveSosMemberMode() {
    const currentUser = (typeof auth !== "undefined" && auth && auth.currentUser) ? auth.currentUser : null;
    const uid = currentUser ? String(currentUser.uid || "").trim() : "";
    const communityId = resolveActiveCommunityId() || "default";
    const m = loadMemberSettings(communityId, uid);
    return {
      custom: String(m.sosMode || "default").trim() === "custom",
      customPhone: String(m.sosCustomPhone || "").trim(),
      debug: { communityId, uid }
    };
  }

  function sendSOS() {
    const user = auth.currentUser;
    if (!user) {
      alert("請先登入再送出 SOS");
      return false;
    }

    const mm = resolveSosMemberMode();
    const useCustom = mm.custom && mm.customPhone.length > 0;
    if (useCustom) {
      location.href = `tel:${mm.customPhone}`;
      return false;
    }

    const cfg = loadConfig();
    const rawMode = String(cfg.sosActionMode || "").trim();
    const phone = String(cfg.sosPhoneNumber || "").trim();
    const isPhone = rawMode === "phone" && phone.length > 0;

    if (isPhone) {
      try { recordSosEvent(user, phone, "community-phone").catch(() => {}); } catch {}
      location.href = `tel:${phone}`;
      return false;
    }

    try { recordSosEvent(user, "", "community-backend").catch(() => {}); } catch {}
    const btn = document.getElementById("btnSOS");
    const origin = btn ? btn.textContent || "SOS" : "SOS";
    if (btn) {
      btn.textContent = "已通報";
      btn.setAttribute("disabled", "disabled");
      btn.style.setProperty("opacity", "0.7");
      try { clearTimeout(window.__sosRestoreT); } catch {}
      window.__sosRestoreT = setTimeout(() => {
        const b = document.getElementById("btnSOS");
        if (!b) return;
        b.textContent = origin;
        try { b.removeAttribute("disabled"); } catch {}
        try { b.style.removeProperty("opacity"); } catch {}
      }, 1800);
    }
    return false;
  }

  async function recordSosEvent(user, dialedPhone, dialedFrom) {
    if (!user) return null;
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    const hours = String(now.getHours()).padStart(2, "0");
    const minutes = String(now.getMinutes()).padStart(2, "0");
    const seconds = String(now.getSeconds()).padStart(2, "0");
    const datetimeText = `${year}年${month}月${day}日 ${hours}:${minutes}:${seconds}`;
    const createdAtMs = Date.now();

    let udata = {};
    try {
      const udoc = await db.collection("users").doc(String(user.uid)).get();
      udata = udoc && udoc.exists ? (udoc.data() || {}) : {};
    } catch {}

    const community = resolveCanonicalCommunityId(udata.community || resolveActiveCommunityId());
    const houseNo = String(udata.houseNo || udata.unit || "").trim() || "—";
    const subHouseNo = String(udata.subHouseNo || udata.subUnit || "").trim();
    const displayName = String(udata.displayName || udata.name || "").trim();
    const fallbackName = String(user.email || "").split("@")[0] || "住戶";
    const name = displayName || fallbackName;

    const payload = {
      community,
      houseNo,
      subHouseNo,
      name,
      status: "待處理",
      record: "",
      createdAt: FieldValue.serverTimestamp(),
      createdAtMs,
      createdBy: String(user.uid),
      createdByEmail: String(user.email || ""),
      datetimeText,
      dialedPhone: String(dialedPhone || ""),
      dialedFrom: String(dialedFrom || ""),
    };

    try {
      const ref = await db.collection("sos_alerts").add(payload);
      console.info("[SOS] record saved:", ref && ref.id, { dialedFrom, dialedPhone });
    } catch (e) {
      console.warn("[SOS] record failed:", e && e.message || e);
    }
  }
  
  function renderButtonGrid(buttons) {
    if (!buttons || buttons.length === 0) return "";
    return `
      <div class="button-grid">
        ${buttons.map(b => {
          const isRemoteIcon = b.icon && (b.icon.startsWith("http") || b.icon.startsWith("//"));
          const imgSrc = isRemoteIcon ? b.icon : (b.data || b.icon || "photo/logo.png?v=2");
          const isExternal = b.openExternal ? "1" : "";
          return `
            <a href="${b.url || "#"}" class="grid-btn" data-url="${b.url || ""}" data-name="${b.name || ""}" data-external="${isExternal}">
              <div class="grid-btn-icon">
                <img src="${imgSrc}" alt="${b.name}" />
              </div>
              <div class="grid-btn-label">${b.name}</div>
            </a>
          `;
        }).join("")}
      </div>
    `;
  }

  function homeView() {
    const cfg = loadConfig();
    const sosButtonText = String(cfg.sosButtonText || "").trim() || "SOS";
    const mm = resolveSosMemberMode();
    let sosHref = "#sos";
    if (mm.custom && mm.customPhone.length > 0) {
      sosHref = `tel:${mm.customPhone}`;
    } else {
      const rawMode = String(cfg.sosActionMode || "").trim();
      const phone = String(cfg.sosPhoneNumber || "").trim();
      const isPhone = rawMode === "phone" && phone.length > 0;
      if (isPhone) sosHref = `tel:${phone}`;
    }
    return `
      <div class="home-grid">
        <section class="row-a" id="rowACarousel">
          <div class="carousel-container">
            <div class="carousel-track" id="carouselTrack"></div>
            <div class="carousel-dots" id="carouselDots"></div>
          </div>
        </section>
        <section class="row-b">
          <a class="btn-sos" href="${escapeAttr(sosHref)}" role="button" id="btnSOS" aria-label="SOS">${escapeHtml(sosButtonText)}</a>
        </section>
        <section class="row-c">社區服務</section>
        <section class="row-d">
          ${renderButtonGrid(cfg.rowDButtons)}
        </section>
        <section class="row-e">生活服務</section>
        <section class="row-f">
          ${renderButtonGrid(cfg.rowFButtons)}
        </section>
      </div>
    `;
  }

  function committeeView() {
    const cfg = loadConfig();
    return `
      <div class="home-grid">
        <section class="row-c">管委會專區</section>
        <section class="row-d">
          ${renderButtonGrid(cfg.committeeButtons)}
        </section>
      </div>
    `;
  }

  function serviceView(initialTab) {
    const profile = state.currentUserProfile || {};
    const currentUser = (typeof auth !== "undefined" && auth && auth.currentUser) ? auth.currentUser : null;
    const uid = currentUser ? String(currentUser.uid || "") : "";
    const communityId = String(resolveActiveCommunityId() || "").trim() || "default";
    const memberSettings = loadMemberSettings(communityId, uid);

    const displayName = String(profile.displayName || profile.name || (currentUser && currentUser.displayName) || "").trim() || "—";
    const email = String(profile.email || (currentUser && currentUser.email) || "").trim() || "—";
    const phone = String(profile.phone || profile.phoneNumber || profile.mobile || (currentUser && currentUser.phoneNumber) || "").trim() || "—";
    const unit = String(profile.houseNo || profile.unit || profile.address || "").trim() || "—";
    const communityRec = (state.communities || []).find(x => x && x.id === communityId) || null;
    const communityName = String((communityRec && (communityRec.name || communityRec.displayName)) || "").trim() || "—";

    const tab = initialTab === "system" ? "system" : "profile";
    const sosModeCustom = String(memberSettings.sosMode || "default").trim() === "custom";
    const sosCustomPhone = String(memberSettings.sosCustomPhone || "").trim();
    const hasPasswordProvider = !!(currentUser && (currentUser.providerData || []).some(p => String((p && p.providerId) || "") === "password"));

    return `
      <div class="member-settings">
        <div class="member-settings-tabs" role="tablist">
          <button type="button" class="mst-tab ${tab === "profile" ? "active" : ""}" data-mst-tab="profile" role="tab" aria-selected="${tab === "profile" ? "true" : "false"}">個人資訊</button>
          <button type="button" class="mst-tab ${tab === "system" ? "active" : ""}" data-mst-tab="system" role="tab" aria-selected="${tab === "system" ? "true" : "false"}">系統設定</button>
        </div>

        <div class="mst-panel ${tab === "profile" ? "active" : ""}" data-mst-panel="profile" role="tabpanel">
          <div class="profile-row" id="profileCommunityItem" hidden>
            <div class="profile-value community" id="profileCommunityText">${escapeHtml(communityName)}</div>
            <div class="profile-value" id="profileRole">—</div>
          </div>
          <div class="profile-item">
            <div class="profile-avatar">
              <img id="profileAvatarImg" alt="" />
              <span class="user-avatar-fallback" id="profileAvatarFallback" aria-hidden="true">U</span>
              <button type="button" class="avatar-edit-btn" id="btnEditAvatar" aria-label="更換大頭照" title="更換大頭照">
                <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path d="M12 20h9" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
                  <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4L16.5 3.5Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
                </svg>
              </button>
              <input type="file" id="profileAvatarFile" accept="image/*" hidden />
            </div>
          </div>
          <div class="profile-item">
            <div class="profile-label">姓名</div>
            <div class="profile-value" id="profileNameText">${escapeHtml(displayName)}</div>
          </div>
          <div class="profile-item" id="profileHouseNoItem">
            <div class="profile-label">戶號</div>
            <div class="profile-value" id="profileHouseNoText">${escapeHtml(unit)}</div>
          </div>
          <div class="mst-info-grid" style="margin-top:18px;">
            <div class="mst-info-row">
              <label>社區</label>
              <div class="mst-info-value">${escapeHtml(communityName)}</div>
            </div>
            <div class="mst-info-row">
              <label>電子郵件</label>
              <div class="mst-info-value">${escapeHtml(email)}</div>
            </div>
            <div class="mst-info-row">
              <label>手機</label>
              <div class="mst-info-value">${escapeHtml(phone)}</div>
            </div>
          </div>
          <div class="status" id="profileStatus" hidden></div>
        </div>

        <div class="mst-panel ${tab === "system" ? "active" : ""}" data-mst-panel="system" role="tabpanel">
          <section class="mst-setting-section" style="text-align:left;">
            <div class="mst-section-title">SOS 按鈕</div>
            <div class="mst-section-desc">選擇按下 SOS 按鈕時的處理方式。</div>
            <label class="mst-radio-row" style="text-align:left;">
              <input type="radio" name="ms_sos_mode" value="default" ${!sosModeCustom ? "checked" : ""} />
              <span class="mst-radio-label" style="text-align:left;">通報社區中心 (預設)</span>
            </label>
            <label class="mst-radio-row" style="text-align:left;">
              <input type="radio" name="ms_sos_mode" value="custom" ${sosModeCustom ? "checked" : ""} />
              <span class="mst-radio-label" style="text-align:left;">自行設定撥出號碼</span>
              <input type="tel" class="mst-text ${!sosModeCustom ? "disabled" : ""}" id="ms_sos_phone" placeholder="請輸入電話號碼" value="${escapeHtml(sosCustomPhone)}" ${!sosModeCustom ? "disabled" : ""} />
            </label>
            <div class="mst-action-row">
              <button type="button" class="btn btn-primary" id="ms_sos_save">儲存設定</button>
              <span class="mst-save-status" id="ms_sos_status" aria-live="polite"></span>
            </div>
          </section>
          ${hasPasswordProvider ? `
          <section class="mst-setting-section" style="text-align:left;margin-top:18px;padding-top:18px;border-top:1px dashed var(--border);">
            <div class="mst-section-title">帳號安全</div>
            <div class="mst-section-desc">變更您的登入密碼。</div>
            <input type="password" class="mst-text" id="ms_pwd_old" placeholder="目前密碼" autocomplete="current-password" />
            <input type="password" class="mst-text" id="ms_pwd_new" placeholder="新密碼（至少 6 碼）" autocomplete="new-password" />
            <input type="password" class="mst-text" id="ms_pwd_confirm" placeholder="確認新密碼" autocomplete="new-password" />
            <div class="mst-action-row">
              <button type="button" class="btn btn-primary" id="ms_pwd_save">變更密碼</button>
              <span class="mst-save-status" id="ms_pwd_status" aria-live="polite"></span>
            </div>
          </section>` : ``}
        </div>
      </div>
    `;
  }

  function bindMemberSettingsListeners() {
    const tabsEls = document.querySelectorAll(".member-settings-tabs");
    tabsEls.forEach((tabsEl) => {
      if (tabsEl._boundMs) return;
      tabsEl._boundMs = true;
      tabsEl.addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-mst-tab]");
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        const tabId = String(btn.dataset.mstTab || "").trim();
        if (!tabId) return;
        let root = tabsEl.closest(".member-settings");
        let scope = root;
        if (!root) {
          const modal = tabsEl.closest(".modal") || document.getElementById("profileModal");
          if (modal) root = modal.querySelector(".member-settings");
          scope = tabsEl.closest(".modal") || document;
        } else {
          const modal = root.closest(".modal") || document.getElementById("profileModal");
          if (modal) scope = modal;
        }
        if (!root) return;
        scope.querySelectorAll(".mst-tab").forEach(t => {
          const on = String(t.dataset.mstTab || "") === tabId;
          t.classList.toggle("active", on);
          t.setAttribute("aria-selected", on ? "true" : "false");
        });
        root.querySelectorAll(".mst-panel").forEach(p => {
          p.classList.toggle("active", String(p.dataset.mstPanel || "") === tabId);
        });
      });
    });

    const sosRadios = document.querySelectorAll('input[name="ms_sos_mode"]');
    const sosPhoneInput = document.getElementById("ms_sos_phone");
    sosRadios.forEach(r => {
      if (r._boundMs) return;
      r._boundMs = true;
      r.addEventListener("change", () => {
        const isCustom = String(r.value || "") === "custom";
        if (sosPhoneInput) {
          sosPhoneInput.disabled = !isCustom;
          sosPhoneInput.classList.toggle("disabled", !isCustom);
          if (isCustom) {
            try { sosPhoneInput.focus(); } catch {}
          }
        }
      });
    });

    const saveBtn = document.getElementById("ms_sos_save");
    const statusEl = document.getElementById("ms_sos_status");
    if (saveBtn && !saveBtn._boundMs) {
      saveBtn._boundMs = true;
      saveBtn.addEventListener("click", () => {
        const checked = document.querySelector('input[name="ms_sos_mode"]:checked');
        const sosMode = String(checked && checked.value || "default").trim() === "custom" ? "custom" : "default";
        let sosCustomPhone = sosPhoneInput ? String(sosPhoneInput.value || "").trim() : "";
        if (sosMode === "custom" && !sosCustomPhone) {
          if (statusEl) {
            statusEl.style.color = "#d33";
            statusEl.textContent = "請輸入自訂電話號碼";
          }
          if (sosPhoneInput) {
            try { sosPhoneInput.focus(); } catch {}
          }
          return;
        }
        const currentUser = (typeof auth !== "undefined" && auth && auth.currentUser) ? auth.currentUser : null;
        const uid = currentUser ? String(currentUser.uid || "") : "";
        const communityId = String(resolveActiveCommunityId() || "").trim() || "default";
        saveMemberSettings(communityId, uid, { sosMode, sosCustomPhone });
        try {
          const cfg = loadConfig();
          const sosButtonText = String(cfg.sosButtonText || "").trim() || "SOS";
          const btn = document.getElementById("btnSOS");
          if (btn) {
            const mm = resolveSosMemberMode();
            const rawMode = String(cfg.sosActionMode || "").trim();
            const phone = String(cfg.sosPhoneNumber || "").trim();
            const isCommunityPhone = rawMode === "phone" && phone.length > 0;
            let href = "#sos";
            if (mm.custom && mm.customPhone.length > 0) {
              href = `tel:${mm.customPhone}`;
            } else if (isCommunityPhone) {
              href = `tel:${phone}`;
            }
            btn.setAttribute("href", href);
            if (sosButtonText) btn.textContent = sosButtonText;
            btn.setAttribute("role", "button");
            btn.setAttribute("aria-label", "SOS");
          }
        } catch {}
        if (statusEl) {
          statusEl.style.color = "#18794e";
          statusEl.textContent = "已儲存";
          clearTimeout(statusEl._t);
          statusEl._t = setTimeout(() => { statusEl.textContent = ""; }, 2000);
        }
      });
    }

    const pwdBtn = document.getElementById("ms_pwd_save");
    if (pwdBtn && !pwdBtn._boundMs) {
      pwdBtn._boundMs = true;
      pwdBtn.addEventListener("click", async () => {
        const oldEl = document.getElementById("ms_pwd_old");
        const newEl = document.getElementById("ms_pwd_new");
        const confirmEl = document.getElementById("ms_pwd_confirm");
        const pwdStatus = document.getElementById("ms_pwd_status");
        const setPwdStatus = (msg, ok) => {
          if (!pwdStatus) return;
          pwdStatus.style.color = ok ? "#18794e" : "#d33";
          pwdStatus.textContent = msg;
        };
        const currentUser = (typeof auth !== "undefined" && auth && auth.currentUser) ? auth.currentUser : null;
        if (!currentUser) { setPwdStatus("尚未登入", false); return; }
        const email = String(currentUser.email || "").trim();
        if (!email) { setPwdStatus("此帳號不支援密碼變更", false); return; }
        const oldPwd = oldEl ? String(oldEl.value || "") : "";
        const newPwd = newEl ? String(newEl.value || "") : "";
        const confirmPwd = confirmEl ? String(confirmEl.value || "") : "";
        if (!oldPwd) { setPwdStatus("請輸入目前密碼", false); try { oldEl.focus(); } catch {} return; }
        if (newPwd.length < 6) { setPwdStatus("新密碼至少 6 碼", false); try { newEl.focus(); } catch {} return; }
        if (newPwd === oldPwd) { setPwdStatus("新密碼不可與目前密碼相同", false); try { newEl.focus(); } catch {} return; }
        if (newPwd !== confirmPwd) { setPwdStatus("兩次新密碼不一致", false); try { confirmEl.focus(); } catch {} return; }
        pwdBtn.disabled = true;
        setPwdStatus("處理中…", true);
        try {
          const cred = firebase.auth.EmailAuthProvider.credential(email, oldPwd);
          await currentUser.reauthenticateWithCredential(cred);
          await currentUser.updatePassword(newPwd);
          if (oldEl) oldEl.value = "";
          if (newEl) newEl.value = "";
          if (confirmEl) confirmEl.value = "";
          setPwdStatus("密碼已更新", true);
          if (pwdStatus) {
            clearTimeout(pwdStatus._t);
            pwdStatus._t = setTimeout(() => { pwdStatus.textContent = ""; }, 3000);
          }
        } catch (err) {
          const code = String((err && err.code) || "");
          let msg = "密碼更新失敗，請稍後再試";
          if (code === "auth/wrong-password" || code === "auth/invalid-credential" || code === "auth/invalid-login-credentials") msg = "目前密碼錯誤";
          else if (code === "auth/weak-password") msg = "新密碼強度不足";
          else if (code === "auth/too-many-requests") msg = "嘗試次數過多，請稍後再試";
          else if (code === "auth/requires-recent-login") msg = "請重新登入後再試";
          else if (code === "auth/network-request-failed") msg = "網路連線失敗，請稍後再試";
          setPwdStatus(msg, false);
        } finally {
          pwdBtn.disabled = false;
        }
      });
    }
  }

  if (typeof window !== "undefined") {
    window.serviceView = serviceView;
    window.bindMemberSettingsListeners = bindMemberSettingsListeners;
    window.__memberDiag = {
      loadConfig,
      homeView,
      sendSOS,
      recordSosEvent: (typeof recordSosEvent === "function" ? recordSosEvent : null),
      resolveSosMemberMode,
      loadMemberSettings,
      saveMemberSettings,
      memberSettingsKey,
      resolveActiveCommunityId,
      setHeaderCommunityText,
      resolveHeaderCommunityName,
      bindHomeViewEvents: (typeof bindHomeViewEvents === "function" ? bindHomeViewEvents : null)
    };
  }

  function renderRowACarousel() {
    const cfg = loadConfig();
    const images = (cfg.rowAImages || []).filter(img => img.url || img.data);
    const section = document.getElementById("rowACarousel");
    const track = document.getElementById("carouselTrack");
    const dotsContainer = document.getElementById("carouselDots");
    if (!section) return;

    // 後台「圖覽」未設定任何圖片時，改顯示社區名稱與系統名稱文字
    if (images.length === 0) {
      const name = String(resolveHeaderCommunityName() || "").trim() || "社區名稱";
      section.classList.add("row-a-placeholder");
      section.innerHTML = `
        <div class="row-a-empty">
          <div class="row-a-name">${escapeHtml(name)}</div>
          <div class="row-a-sub">社區智慧系統平台</div>
        </div>
      `;
      return;
    }

    section.classList.remove("row-a-placeholder");
    if (!track || !dotsContainer) return;

    track.innerHTML = images.map(img => `
      <div class="carousel-slide">
        <img src="${img.url || img.data}" alt="" />
      </div>
    `).join("");

    dotsContainer.innerHTML = images.map((_, i) => `
      <div class="carousel-dot ${i === 0 ? "active" : ""}" data-index="${i}"></div>
    `).join("");

    let currentIndex = 0;
    const total = images.length;
    const intervalTime = (cfg.rowAInterval || 5) * 1000;
    let timer = null;

    const update = () => {
      track.style.transform = `translateX(-${currentIndex * 100}%)`;
      dotsContainer.querySelectorAll(".carousel-dot").forEach((dot, i) => {
        dot.classList.toggle("active", i === currentIndex);
      });
    };

    const next = () => {
      currentIndex = (currentIndex + 1) % total;
      update();
    };

    const startTimer = () => {
      if (timer) clearInterval(timer);
      if (total > 1) {
        timer = setInterval(next, intervalTime);
      }
    };

    // Touch support
    let startX = 0;
    let isDragging = false;
    const container = document.querySelector(".carousel-container");

    container.addEventListener("touchstart", (e) => {
      startX = e.touches[0].clientX;
      isDragging = true;
      clearInterval(timer);
    });

    container.addEventListener("touchmove", (e) => {
      if (!isDragging) return;
      const x = e.touches[0].clientX;
      const diff = startX - x;
      if (Math.abs(diff) > 5) {
        e.preventDefault();
      }
    }, { passive: false });

    container.addEventListener("touchend", (e) => {
      if (!isDragging) return;
      const endX = e.changedTouches[0].clientX;
      const diff = startX - endX;
      if (diff > 50) {
        currentIndex = (currentIndex + 1) % total;
      } else if (diff < -50) {
        currentIndex = (currentIndex - 1 + total) % total;
      }
      update();
      isDragging = false;
      startTimer();
    });

    // Click dots
    dotsContainer.addEventListener("click", (e) => {
      if (e.target.classList.contains("carousel-dot")) {
        currentIndex = parseInt(e.target.dataset.index);
        update();
        startTimer();
      }
    });

    startTimer();
  }

  function render() {
    const route = parseRoute();
    buildNav();
    setActive(route.moduleId);
    ensureChatphoneRuntimeState();
    applyChatphoneHeaderVisibility();
    updateMemberIntercomMissedBadgeUI();
    setHeaderCommunityText(resolveHeaderCommunityName());
  }

  const btnGoCommunity = document.getElementById("btnGoCommunity");
  if (btnGoCommunity) {
    btnGoCommunity.addEventListener("click", () => {
      location.href = "admin.html#community/community-dashboard";
    });
  }

  function escapeHtml(input) {
    return String(input || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function escapeAttr(input) { return escapeHtml(input); }

  function ensureModal(id) {
    let modal = document.getElementById(id);
    if (modal) return modal;
    modal = document.createElement("div");
    modal.className = "modal";
    modal.id = id;
    modal.hidden = true;
    document.body.appendChild(modal);
    return modal;
  }

  function bindModalClose(modal, onClose) {
    if (!modal) return () => {};
    const close = () => {
      modal.hidden = true;
      if (typeof onClose === "function") onClose();
    };
    const onClick = (e) => {
      const el = e.target && e.target.closest ? e.target.closest("[data-modal-close]") : null;
      if (!el) return;
      e.preventDefault();
      close();
    };
    modal.addEventListener("click", onClick);
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      close();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      modal.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }

  let intercomIncomingUnsub = null;
  let intercomActive = null;
  let intercomRingCtx = null;
  let intercomRingOsc = null;
  let intercomRingGain = null;
  let intercomRingCompressor = null;
  let intercomRingTimer = null;
  let intercomRingAudio = null;
  let intercomLastIncomingMs = 0;
  let intercomLastIncomingId = "";
  let intercomLastIncomingNotifyId = "";
  let intercomIncomingPromptEl = null;
  let intercomIncomingPromptCallId = "";
  let intercomIncomingPromptUnsubDoc = null;

  async function showIntercomIncomingNotification({ callId, community, fromName, fromHouseNo }) {
    const id = String(callId || "").trim();
    if (!id) return;
    if (id === intercomLastIncomingNotifyId) return;
    intercomLastIncomingNotifyId = id;
    if (!("Notification" in window)) return;
    let perm = Notification.permission;
    if (perm === "default" && !window.__nw_intercom_notify_asked) {
      try {
        window.__nw_intercom_notify_asked = true;
        perm = await Notification.requestPermission();
      } catch {
        perm = Notification.permission;
      }
    }
    if (perm !== "granted") return;

    const c = String(community || "").trim();
    const fn = String(fromName || "社區後台").trim() || "社區後台";
    const fh = String(fromHouseNo || "").trim();
    const title = "QAi生活網｜社區後台來電";
    const body = fh ? `${fn}｜${fh}` : fn;

    const q = new URLSearchParams();
    if (c) q.set("c", c);
    q.set("call", id);
    q.set("toRole", "resident");
    const url = q.toString() ? `./callrecord.html?${q.toString()}` : "./callrecord.html";
    const tag = `intercom_${id}`;
    try {
      if ("serviceWorker" in navigator) {
        let reg = null;
        try { reg = await navigator.serviceWorker.getRegistration(); } catch { reg = null; }
        try { if (!reg) reg = await navigator.serviceWorker.ready; } catch {}
        if (!reg) {
          try { await navigator.serviceWorker.register("./sw.js"); } catch {}
          try { reg = await navigator.serviceWorker.ready; } catch {}
        }
        if (reg && typeof reg.showNotification === "function") {
          await reg.showNotification(title, {
            body,
            icon: "./logo.svg?v=5",
            badge: "./icon-192.png?v=2",
            tag,
            renotify: true,
            requireInteraction: true,
            vibrate: [120, 80, 120, 80, 220],
            actions: [
              { action: "answer", title: "接通" },
              { action: "reject", title: "拒接" },
            ],
            data: { type: "intercom", callId: id, community: c, toRole: "resident", url },
          });
          return;
        }
      }
      try { new Notification(title, { body, tag, icon: "./logo.svg?v=5" }); } catch {}
    } catch {}
  }

  function startIntercomOscillatorRingtone(mode = "incoming") {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      intercomRingCtx = intercomRingCtx || new Ctx();
      if (intercomRingCtx && intercomRingCtx.state === "suspended") {
        intercomRingCtx.resume().catch(() => {});
      }
      intercomRingGain = intercomRingCtx.createGain();
      intercomRingGain.gain.value = 0.0001;
      intercomRingCompressor = intercomRingCtx.createDynamicsCompressor();
      try {
        intercomRingCompressor.threshold.setValueAtTime(-24, intercomRingCtx.currentTime);
        intercomRingCompressor.knee.setValueAtTime(30, intercomRingCtx.currentTime);
        intercomRingCompressor.ratio.setValueAtTime(12, intercomRingCtx.currentTime);
        intercomRingCompressor.attack.setValueAtTime(0.003, intercomRingCtx.currentTime);
        intercomRingCompressor.release.setValueAtTime(0.25, intercomRingCtx.currentTime);
      } catch {}
      intercomRingGain.connect(intercomRingCompressor);
      intercomRingCompressor.connect(intercomRingCtx.destination);
      intercomRingOsc = [];

      const m = String(mode || "incoming").trim() || "incoming";
      const incomingNotes = [523.25, 659.25, 783.99, 659.25];
      const waitingNotes = [440.0, 554.37];
      let i = 0;

      const playNote = (freq, durationMs) => {
        if (!intercomRingCtx || !intercomRingGain) return;
        const ctx = intercomRingCtx;
        const now = ctx.currentTime;
        const dur = Math.max(0.08, Number(durationMs || 220) / 1000);

        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(Number(freq || 440), now);

        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(1.0, now + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, now + dur);

        osc.connect(g);
        g.connect(intercomRingGain);
        osc.start(now);
        osc.stop(now + dur + 0.02);
        intercomRingOsc.push(osc);
      };

      const tick = () => {
        if (!intercomRingCtx || !intercomRingGain) return;
        const volume = m === "waiting" ? 0.36 : 0.52;
        try { intercomRingGain.gain.setTargetAtTime(volume, intercomRingCtx.currentTime, 0.05); } catch {}
        if (m === "waiting") {
          playNote(waitingNotes[i % waitingNotes.length], 140);
          i += 1;
          return;
        }
        playNote(incomingNotes[i % incomingNotes.length], 220);
        i += 1;
      };

      tick();
      intercomRingTimer = window.setInterval(tick, m === "waiting" ? 900 : 520);
    } catch {}
  }

  function startIntercomRingtone(mode = "incoming") {
    stopIntercomRingtone();
    try {
      const sw = navigator.serviceWorker && navigator.serviceWorker.controller;
      if (sw) sw.postMessage({ type: "INTERCOM_RING_STOP" });
    } catch {}
    const m = String(mode || "incoming").trim() || "incoming";
    try {
      intercomRingAudio = new Audio("./mp3/ring.mp3");
      intercomRingAudio.loop = true;
      intercomRingAudio.preload = "auto";
      intercomRingAudio.volume = m === "waiting" ? 0.65 : 0.85;
      const p = intercomRingAudio.play();
      if (p && typeof p.then === "function") {
        let ok = false;
        p.then(() => { ok = true; }).catch(() => { ok = false; });
        window.setTimeout(() => {
          if (!ok && !intercomRingTimer) startIntercomOscillatorRingtone(m);
        }, 220);
        return;
      }
      if (intercomRingAudio.paused) startIntercomOscillatorRingtone(m);
      return;
    } catch {}
    startIntercomOscillatorRingtone(m);
  }

  function stopIntercomRingtone() {
    if (intercomRingTimer) {
      window.clearInterval(intercomRingTimer);
      intercomRingTimer = null;
    }
    try {
      if (intercomRingAudio) {
        intercomRingAudio.pause();
        intercomRingAudio.currentTime = 0;
      }
    } catch {}
    intercomRingAudio = null;
    try {
      if (intercomRingGain) intercomRingGain.gain.value = 0;
    } catch {}
    try {
      const list = Array.isArray(intercomRingOsc) ? intercomRingOsc : (intercomRingOsc ? [intercomRingOsc] : []);
      list.forEach((osc) => {
        try { osc.stop(); } catch {}
      });
    } catch {}
    intercomRingOsc = null;
    intercomRingGain = null;
    intercomRingCompressor = null;
  }

  function createIntercomPeerConnection() {
    const cfg = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };
    return new RTCPeerConnection(cfg);
  }

  async function readUserProfileForCall(uid) {
    const id = String(uid || "").trim();
    if (!id) return {};
    try {
      const snap = await db.collection("users").doc(id).get();
      const data = snap && snap.exists ? (snap.data() || {}) : {};
      return {
        uid: id,
        name: String(data.displayName || data.name || data.email || "").trim(),
        houseNo: String(data.houseNo || data.unit || "").trim(),
        subUnit: String(data.subUnit || data.subHouseNo || "").trim(),
        community: String(data.community || "").trim(),
        avatarDataUrl: String(data.avatarDataUrl || "").trim(),
      };
    } catch {
      return { uid: id };
    }
  }

  function setIntercomPeerVisual(modal, { avatarSelector, imageSelector, nameSelector, subSelector, name, sub, avatarDataUrl, fallbackInitial }) {
    if (!modal) return;
    const avatarEl = modal.querySelector(avatarSelector);
    const imageEl = modal.querySelector(imageSelector);
    const textEl = avatarEl ? avatarEl.querySelector(".intercom-avatar-text") : null;
    const nameEl = modal.querySelector(nameSelector);
    const subEl = modal.querySelector(subSelector);
    const displayName = String(name || "").trim() || "使用者";
    const displaySub = String(sub || "").trim() || "語音通話";
    const avatar = String(avatarDataUrl || "").trim();
    const initial = String(fallbackInitial || displayName.slice(0, 1) || "U").trim().slice(0, 1).toUpperCase() || "U";

    if (nameEl) nameEl.textContent = displayName;
    if (subEl) subEl.textContent = displaySub;
    if (textEl) textEl.textContent = initial;
    else if (avatarEl) avatarEl.textContent = initial;
    if (avatarEl) avatarEl.classList.toggle("has-image", Boolean(avatar));
    if (imageEl) {
      if (avatar) {
        imageEl.src = avatar;
        imageEl.alt = displayName;
        imageEl.hidden = false;
      } else {
        imageEl.removeAttribute("src");
        imageEl.alt = "";
        imageEl.hidden = true;
      }
    }
  }

  function scheduleIntercomModalHide(modal, delayMs = 1000) {
    if (!modal) return;
    const token = `${Date.now()}_${Math.random()}`;
    modal.dataset.intercomHideToken = token;
    window.setTimeout(() => {
      if (modal.dataset.intercomHideToken === token) modal.hidden = true;
    }, Math.max(0, Number(delayMs || 0)));
  }

  function closeIntercomIncomingPrompt({ delayMs = 0 } = {}) {
    const prompt = intercomIncomingPromptEl;
    intercomIncomingPromptEl = null;
    intercomIncomingPromptCallId = "";
    if (intercomIncomingPromptUnsubDoc) {
      try { intercomIncomingPromptUnsubDoc(); } catch {}
      intercomIncomingPromptUnsubDoc = null;
    }
    stopIntercomRingtone();
    if (!prompt) return;
    if (Number(delayMs || 0) > 0) scheduleIntercomModalHide(prompt, delayMs);
    else prompt.hidden = true;
  }

  function prepareIntercomModal(modal) {
    if (!modal) return;
    modal.hidden = false;
    modal.dataset.intercomHideToken = "";
  }

  function attachIntercomRemoteAudio(audioId, remoteStream) {
    const audio = document.getElementById(String(audioId || ""));
    if (!audio) return null;
    audio.autoplay = true;
    audio.playsInline = true;
    audio.muted = false;
    audio.volume = 1;
    audio.srcObject = remoteStream || null;
    const tryPlay = () => {
      try { return audio.play(); } catch { return null; }
    };
    audio.onloadedmetadata = () => {
      const p = tryPlay();
      if (p && typeof p.catch === "function") p.catch(() => {});
    };
    const p = tryPlay();
    if (p && typeof p.catch === "function") p.catch(() => {});
    return audio;
  }

  function isStandaloneIntercomApp() {
    try {
      return Boolean(
        (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
        navigator.standalone
      );
    } catch {
      return false;
    }
  }

  function setIntercomPermissionHelp(message, isError) {
    const modal = document.getElementById("intercomCallModal90");
    if (!modal) return;
    const el = modal.querySelector("#intercomPermissionHelp");
    if (!el) return;
    const text = String(message || "").trim();
    el.textContent = text;
    el.hidden = !text;
    el.classList.toggle("error", Boolean(isError));
  }

  function buildMicrophonePermissionMessage(err) {
    const code = String((err && (err.name || err.code || err.message)) || "").toLowerCase();
    const standalone = isStandaloneIntercomApp();
    if (standalone) {
      return "請先開啟此桌面應用程式的麥克風權限，並確認系統麥克風權限已允許。Windows 可到 設定 > 隱私權與安全性 > 麥克風 開啟。";
    }
    if (code.includes("denied") || code.includes("notallowed")) {
      return "請點網址列權限圖示，將麥克風改成允許後，再重新撥打。";
    }
    return "請確認裝置已有可用麥克風，並已開啟網站麥克風權限。";
  }

  async function setIntercomAudioOutputMode(mode) {
    const modal = document.getElementById("intercomCallModal90");
    if (!modal) return false;
    const audio = document.getElementById("intercomRemoteAudioMember");
    if (!audio) return false;
    if (typeof audio.setSinkId !== "function") {
      setIntercomPermissionHelp("此裝置/瀏覽器不支援切換「聽筒/擴音」。", false);
      return false;
    }
    const m = String(mode || "earpiece").trim() || "earpiece";
    const wantSpeaker = m === "speaker";
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const outputs = (devices || []).filter((d) => d && d.kind === "audiooutput");
      const normalize = (s) => String(s || "").trim().toLowerCase();
      const isDefault = (d) => normalize(d && d.deviceId) === "default";
      const isCommunications = (d) => normalize(d && d.deviceId) === "communications" || /communications|通訊|通话|通話/i.test(String(d && d.label || ""));
      const isSpeaker = (d) => /speaker|擴音|喇叭/i.test(String(d && d.label || ""));
      const nonDefault = outputs.filter((d) => d && !isDefault(d));
      const comm = nonDefault.find(isCommunications) || outputs.find(isCommunications) || null;
      const speaker = nonDefault.find(isSpeaker) || nonDefault[0] || null;
      const sinkId = wantSpeaker
        ? String((speaker && speaker.deviceId) || "default").trim() || "default"
        : String((comm && comm.deviceId) || "default").trim() || "default";
      await audio.setSinkId(sinkId);
      if (intercomActive) intercomActive.audioOutputMode = wantSpeaker ? "speaker" : "earpiece";
      setIntercomPermissionHelp("", false);
      return true;
    } catch {
      setIntercomPermissionHelp("無法切換音訊輸出，請確認瀏覽器允許切換音訊裝置。", false);
      return false;
    }
  }

  function ensureIntercomHistoryModal() {
    const modal = ensureModal("intercomHistoryModal90");
    modal.style.zIndex = "1210";
    modal.style.setProperty("--modal-width", "90%");
    modal.style.setProperty("--modal-height", "90%");
    modal.innerHTML = `
      <div class="modal-backdrop" data-modal-close="1"></div>
      <div class="modal-dialog trae-browser-inspect-draggable" role="dialog" aria-modal="true" aria-labelledby="intercomHistoryTitle" style="display:flex;flex-direction:column;">
        <div class="modal-hd">
          <h3 class="modal-title" id="intercomHistoryTitle">通話紀錄</h3>
          <button class="modal-close" type="button" data-modal-close="1" aria-label="關閉">×</button>
        </div>
        <div class="modal-body" style="padding:0;min-height:0;flex:1 1 auto;">
          <iframe id="intercomHistoryIframe" src="" frameborder="0" allow="autoplay; clipboard-write; encrypted-media" style="width:100%;height:100%;display:block;"></iframe>
        </div>
      </div>
    `.trim();
    return modal;
  }

  function openIntercomHistoryModal({ communityId, toRole } = {}) {
    const cid = String(communityId || resolveActiveCommunityId() || "").trim();
    const role = String(toRole || "resident").trim() || "resident";
    try { markMemberIntercomMissedAsRead(); } catch {}
    const modal = ensureIntercomHistoryModal();
    const iframe = modal.querySelector("#intercomHistoryIframe");
    if (!iframe) return;
    const q = new URLSearchParams();
    if (cid) q.set("c", cid);
    if (role) q.set("toRole", role);
    const url = q.toString() ? `./callrecord.html?${q.toString()}` : "./callrecord.html";
    iframe.src = url;
    prepareIntercomModal(modal);
    let detach = () => {};
    detach = bindModalClose(modal, () => {
      detach();
      try { iframe.src = ""; } catch {}
    });
  }

  function bindIntercomHistoryButton(modal, { communityId, toRole } = {}) {
    if (!modal) return;
    const btn = modal.querySelector("#btnIntercomHistory");
    if (!btn) return;
    btn.onclick = () => openIntercomHistoryModal({ communityId, toRole });
  }

  function bindIntercomSpeakerButton(modal) {
    if (!modal) return;
    const btn = modal.querySelector("#btnIntercomSpeaker");
    if (!btn) return;
    const audio = document.getElementById("intercomRemoteAudioMember");
    const supported = Boolean(audio && typeof audio.setSinkId === "function");
    btn.hidden = true;
    btn.dataset.supported = supported ? "1" : "0";
    btn.disabled = true;
    btn.innerHTML = "<span>擴音</span>";
    btn.onclick = async () => {
      const current = intercomActive && intercomActive.audioOutputMode ? String(intercomActive.audioOutputMode) : "earpiece";
      const next = current === "speaker" ? "earpiece" : "speaker";
      const ok = await setIntercomAudioOutputMode(next);
      if (ok) btn.innerHTML = `<span>${next === "speaker" ? "聽筒" : "擴音"}</span>`;
    };
  }

  function setIntercomSpeakerButtonEnabled(modal, enabled) {
    if (!modal) return;
    const btn = modal.querySelector("#btnIntercomSpeaker");
    if (!btn) return;
    const on = Boolean(enabled);
    btn.hidden = !on;
    btn.disabled = !on;
  }

  function setIntercomCallStatus(text, isError) {
    const modal = document.getElementById("intercomCallModal90");
    if (!modal) return;
    const el = modal.querySelector("#intercomCallState");
    if (!el) return;
    const t = String(text || "").trim();
    el.textContent = t;
    el.classList.toggle("error", Boolean(isError));
  }

  function formatIntercomTimer(ms) {
    const sec = Math.max(0, Math.floor(Number(ms || 0) / 1000));
    const mm = String(Math.floor(sec / 60)).padStart(2, "0");
    const ss = String(sec % 60).padStart(2, "0");
    return `${mm}:${ss}`;
  }

  function startIntercomTimer(startAtMs) {
    if (!intercomActive) return;
    const active = intercomActive;
    active.startedAtMs = Number(startAtMs || Date.now());
    if (active.timerId) {
      window.clearInterval(active.timerId);
      active.timerId = null;
    }
    const tick = () => {
      const modal = document.getElementById("intercomCallModal90");
      if (!modal || !active.startedAtMs) return;
      const el = modal.querySelector("#intercomTimer");
      if (!el) return;
      el.textContent = formatIntercomTimer(Date.now() - active.startedAtMs);
    };
    tick();
    active.timerId = window.setInterval(tick, 500);
  }

  function ensureIntercomIncomingModal() {
    const modal = ensureModal("intercomIncomingModalMember");
    modal.classList.remove("modal-intercom-incoming", "modal-intercom-call");
    modal.style.zIndex = "1200";
    modal.style.setProperty("--modal-width", "90%");
    modal.style.setProperty("--modal-height", "90%");
    modal.innerHTML = `
      <div class="modal-backdrop" data-modal-close="1"></div>
      <div class="modal-dialog trae-browser-inspect-draggable" role="dialog" aria-modal="true" aria-labelledby="intercomIncomingTitleMember" style="display:flex;flex-direction:column;">
        <div class="modal-hd">
          <h3 class="modal-title" id="intercomIncomingTitleMember">通話</h3>
          <button class="modal-close" type="button" data-modal-close="1" aria-label="關閉">×</button>
        </div>
        <div class="modal-body chatcall-body">
          <div class="chatcall-avatar" id="intercomIncomingInitialMember" aria-hidden="true">
            <img id="intercomIncomingAvatarMember" alt="" hidden />
            <span class="intercom-avatar-text">—</span>
          </div>
          <h2 class="chatcall-name" id="intercomIncomingNameMember">—</h2>
          <div class="chatcall-sub" id="intercomIncomingSubMember">—</div>
          <div class="chatcall-status" id="intercomIncomingStateMember">等待接聽</div>
        </div>
        <div class="modal-ft" style="justify-content:center;">
          <div class="chatcall-actions">
            <button class="chatcall-btn danger" type="button" id="btnIntercomRejectMember">掛斷</button>
            <button class="chatcall-btn success" type="button" id="btnIntercomAcceptMember">接通</button>
          </div>
        </div>
      </div>
    `.trim();
    return modal;
  }

  function ensureIntercomCallModal() {
    const modal = ensureModal("intercomCallModal90");
    modal.classList.remove("modal-intercom-incoming", "modal-intercom-call");
    modal.style.zIndex = "1200";
    modal.style.setProperty("--modal-width", "90%");
    modal.style.setProperty("--modal-height", "90%");
    modal.innerHTML = `
      <div class="modal-backdrop" data-modal-close="1"></div>
      <div class="modal-dialog trae-browser-inspect-draggable" role="dialog" aria-modal="true" aria-labelledby="intercomCallTitleMember" style="display:flex;flex-direction:column;">
        <div class="modal-hd">
          <h3 class="modal-title" id="intercomCallTitleMember">通話</h3>
          <button class="modal-close" type="button" data-modal-close="1" aria-label="關閉">×</button>
        </div>
        <div class="chatcall-body">
          <div class="chatcall-avatar has-image" id="intercomPeerInitialMember" aria-hidden="true">
            <img id="intercomPeerAvatarMember" src="logo.svg" alt="管理中心" />
            <span class="intercom-avatar-text">管</span>
          </div>
          <h2 class="chatcall-name" id="intercomPeerName">管理中心</h2>
          <div class="chatcall-sub" id="intercomPeerSub">語音通話</div>
          <div class="chatcall-status" id="intercomCallState">待命</div>
          <div class="chatcall-timer" id="intercomTimer">00:00</div>
          <div class="chatcall-help" id="intercomPermissionHelp" hidden></div>
          <audio id="intercomRemoteAudioMember" autoplay playsinline></audio>
        </div>
        <div class="chatcall-actions" style="margin-top:12px;">
          <div class="chatcall-actions-row">
            <button class="chatcall-btn danger" type="button" id="btnIntercomHangup" disabled>掛斷</button>
            <button class="chatcall-btn success" type="button" id="btnIntercomCallAdmin">呼叫</button>
          </div>
          <div class="chatcall-actions-row">
            <button class="chatcall-btn ghost small" type="button" id="btnIntercomSpeaker" hidden>擴音</button>
            <button class="chatcall-btn ghost small" type="button" id="btnIntercomHistory">通話紀錄</button>
          </div>
        </div>
      </div>
    `.trim();
    return modal;
  }

  async function cleanupIntercomActive({ updateStatus, closeDelayMs = 0 } = {}) {
    const active = intercomActive;
    intercomActive = null;
    stopIntercomRingtone();
    if (!active) return;
    if (active.modalEl) {
      if (Number(closeDelayMs || 0) > 0) scheduleIntercomModalHide(active.modalEl, closeDelayMs);
      else active.modalEl.hidden = true;
    }
    try {
      if (active.timerId) window.clearInterval(active.timerId);
    } catch {}
    try {
      if (updateStatus && active.callDocRef) {
        await active.callDocRef.set(
          {
            status: String(updateStatus),
            endedAtMs: Date.now(),
            endedAt: FieldValue.serverTimestamp(),
            endedByUid: String(auth.currentUser ? auth.currentUser.uid : ""),
          },
          { merge: true }
        );
      }
    } catch {}
    try { if (active.unsubDoc) active.unsubDoc(); } catch {}
    try { if (active.unsubCandidates) active.unsubCandidates(); } catch {}
    try { if (active.unsubCandidates2) active.unsubCandidates2(); } catch {}
    try { if (active.detachModal) active.detachModal(); } catch {}
    try { if (active.pc) active.pc.close(); } catch {}
    try { if (active.localStream) active.localStream.getTracks().forEach((t) => t.stop()); } catch {}
    try {
      const audio = document.getElementById("intercomRemoteAudioMember");
      if (audio) {
        audio.pause();
        audio.srcObject = null;
      }
    } catch {}
  }

  async function intercomStartOutgoingToAdmin({ communityId }) {
    const user = auth.currentUser;
    if (!user) return;
    const fromProfile = await readUserProfileForCall(user.uid);
    const cid = resolveCanonicalCommunityId(String(communityId || fromProfile.community || resolveActiveCommunityId()).trim() || "default");

    await cleanupIntercomActive();
    const modal = ensureIntercomCallModal();
    prepareIntercomModal(modal);
    bindIntercomSpeakerButton(modal);
    bindIntercomHistoryButton(modal, { communityId: cid, toRole: "resident" });
    if (intercomActive) intercomActive.audioOutputMode = "earpiece";
    let detach = () => {};
    detach = bindModalClose(modal, () => {
      detach();
      cleanupIntercomActive({ updateStatus: "ended" });
    });

    const hangupBtn = modal.querySelector("#btnIntercomHangup");
    const callBtn = modal.querySelector("#btnIntercomCallAdmin");
    if (callBtn) callBtn.disabled = true;
    if (hangupBtn) hangupBtn.disabled = false;
    setIntercomSpeakerButtonEnabled(modal, false);
    setIntercomCallStatus("正在呼叫…", false);
    const timerEl = modal.querySelector("#intercomTimer");
    if (timerEl) timerEl.textContent = "00:00";
    setIntercomPermissionHelp("", false);
    startIntercomRingtone("waiting");

    const callDocRef = db.collection("calls").doc();
    const pc = createIntercomPeerConnection();
    const remoteStream = new MediaStream();
    attachIntercomRemoteAudio("intercomRemoteAudioMember", remoteStream);
    let localStream = null;

    pc.ontrack = (ev) => {
      const list = ev && ev.streams && ev.streams[0] ? ev.streams[0].getTracks() : [];
      list.forEach((t) => remoteStream.addTrack(t));
      attachIntercomRemoteAudio("intercomRemoteAudioMember", remoteStream);
    };

    const offerCandidatesRef = callDocRef.collection("offerCandidates");
    pc.onicecandidate = (ev) => {
      if (!ev || !ev.candidate) return;
      const c = ev.candidate;
      const json = typeof c.toJSON === "function" ? c.toJSON() : { candidate: c.candidate, sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex };
      offerCandidatesRef.add({ ...json, createdAtMs: Date.now() }).catch(() => {});
    };

    try {
      localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    } catch (err) {
      stopIntercomRingtone();
      setIntercomCallStatus("無法開啟麥克風，請確認瀏覽器權限。", true);
      setIntercomPermissionHelp(buildMicrophonePermissionMessage(err), true);
      try { pc.close(); } catch {}
      if (callBtn) callBtn.disabled = false;
      if (hangupBtn) hangupBtn.disabled = true;
      return;
    }
    localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));

    const offer = await pc.createOffer({ offerToReceiveAudio: true });
    await pc.setLocalDescription(offer);

    try {
      await callDocRef.set(
        {
          community: cid,
          fromUid: String(user.uid),
          fromRole: "resident",
          fromName: String(fromProfile.name || user.email || "住戶").trim(),
          fromHouseNo: String(fromProfile.houseNo || "").trim(),
          fromSubHouseNo: String(fromProfile.subUnit || "").trim(),
          fromAvatarDataUrl: String(fromProfile.avatarDataUrl || "").trim(),
          toRole: "admin",
          status: "ringing",
          createdAt: FieldValue.serverTimestamp(),
          createdAtMs: Date.now(),
          offer: { type: offer.type, sdp: offer.sdp },
        },
        { merge: true }
      );
    } catch (err) {
      stopIntercomRingtone();
      setIntercomCallStatus("呼叫失敗，請稍後再試。", true);
      setIntercomPermissionHelp("請確認網路連線，或稍後再試。", true);
      try { pc.close(); } catch {}
      try { localStream.getTracks().forEach((t) => t.stop()); } catch {}
      if (callBtn) callBtn.disabled = false;
      if (hangupBtn) hangupBtn.disabled = true;
      return;
    }

    if (hangupBtn) hangupBtn.onclick = () => {
      setIntercomCallStatus("通話已結束", false);
      cleanupIntercomActive({ updateStatus: "ended", closeDelayMs: 1000 });
    };

    const unsubDoc = callDocRef.onSnapshot(async (snap) => {
      const data = snap && snap.exists ? (snap.data() || {}) : null;
      if (!data) return;
      const st = String(data.status || "").trim();
      if (st === "accepted") {
        if (!pc.currentRemoteDescription && data.answer && data.answer.type && data.answer.sdp) {
          try { await pc.setRemoteDescription(new RTCSessionDescription(data.answer)); } catch {}
        }
        setIntercomCallStatus("已接通", false);
        stopIntercomRingtone();
        setIntercomPermissionHelp("", false);
        if (callBtn) callBtn.hidden = true;
        setIntercomSpeakerButtonEnabled(modal, true);
        {
          const audio = document.getElementById("intercomRemoteAudioMember");
          if (audio && typeof audio.setSinkId === "function") await setIntercomAudioOutputMode("earpiece");
        }
        if (intercomActive && !intercomActive.timerId) startIntercomTimer(Date.now());
        return;
      }
      if (st === "rejected" || st === "ended" || st === "busy" || st === "missed") {
        setIntercomCallStatus(st === "busy" ? "後台忙線中" : (st === "rejected" ? "後台已掛斷" : "通話已結束"), false);
        await cleanupIntercomActive({ closeDelayMs: 1000 });
      }
    });

    const unsubAnswerCandidates = callDocRef.collection("answerCandidates").onSnapshot((snap) => {
      (snap.docChanges ? snap.docChanges() : []).forEach((ch) => {
        if (!ch || ch.type !== "added") return;
        const v = ch.doc && ch.doc.data ? (ch.doc.data() || {}) : {};
        if (!v || !v.candidate) return;
        try { pc.addIceCandidate(new RTCIceCandidate(v)); } catch {}
      });
    });

    intercomActive = {
      callDocRef,
      pc,
      localStream,
      remoteStream,
      audioOutputMode: "earpiece",
      unsubDoc,
      unsubCandidates: unsubAnswerCandidates,
      detachModal: detach,
      modalEl: modal,
    };
  }

  async function intercomStartOutgoingByUid({ communityId, uid, name, houseNo, subUnit, avatar, targetRole }) {
    const cid = String(communityId || resolveActiveCommunityId() || "default").trim() || "default";
    const toUid = String(uid || "").trim();
    if (!toUid) {
      toast("無法找到通話對象");
      return;
    }
    const user = auth.currentUser;
    if (!user) return;

    await cleanupIntercomActive();
    const modal = ensureIntercomCallModal();
    prepareIntercomModal(modal);
    bindIntercomSpeakerButton(modal);
    bindIntercomHistoryButton(modal, { communityId: cid, toRole: "resident" });
    if (intercomActive) intercomActive.audioOutputMode = "earpiece";
    let detach = () => {};
    detach = bindModalClose(modal, () => {
      detach();
      cleanupIntercomActive({ updateStatus: "ended" });
    });

    const hangupBtn = modal.querySelector("#btnIntercomHangup");
    const callBtn = modal.querySelector("#btnIntercomCallAdmin");
    if (callBtn) callBtn.disabled = true;
    if (callBtn) callBtn.hidden = true;
    if (hangupBtn) hangupBtn.disabled = false;
    setIntercomSpeakerButtonEnabled(modal, false);
    setIntercomCallStatus("正在呼叫…", false);
    const timerEl = modal.querySelector("#intercomTimer");
    if (timerEl) timerEl.textContent = "00:00";
    setIntercomPermissionHelp("", false);
    startIntercomRingtone("waiting");

    const toName = String(name || "通話對象").trim() || "通話對象";
    const toHouseNo = String(houseNo || "").trim();
    const toSubUnit = String(subUnit || "").trim();
    const toAvatar = String(avatar || "").trim();
    const toDisplayUnit = toSubUnit ? `${toHouseNo}-${toSubUnit}` : toHouseNo;
    setIntercomPeerVisual(modal, {
      avatarSelector: "#intercomPeerInitialMember",
      imageSelector: "#intercomPeerAvatarMember",
      nameSelector: "#intercomPeerName",
      subSelector: "#intercomPeerSub",
      name: toName,
      sub: toDisplayUnit || "語音通話",
      avatarDataUrl: toAvatar,
      fallbackInitial: toName,
    });

    const callDocRef = db.collection("calls").doc();
    const pc = createIntercomPeerConnection();
    const remoteStream = new MediaStream();
    attachIntercomRemoteAudio("intercomRemoteAudioMember", remoteStream);
    let localStream = null;

    pc.ontrack = (ev) => {
      const list = ev && ev.streams && ev.streams[0] ? ev.streams[0].getTracks() : [];
      list.forEach((t) => remoteStream.addTrack(t));
      attachIntercomRemoteAudio("intercomRemoteAudioMember", remoteStream);
    };

    const offerCandidatesRef = callDocRef.collection("offerCandidates");
    pc.onicecandidate = (ev) => {
      if (!ev || !ev.candidate) return;
      const c = ev.candidate;
      const json = typeof c.toJSON === "function" ? c.toJSON() : { candidate: c.candidate, sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex };
      offerCandidatesRef.add({ ...json, createdAtMs: Date.now() }).catch(() => {});
    };

    try {
      localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    } catch (err) {
      stopIntercomRingtone();
      setIntercomCallStatus("無法開啟麥克風，請確認瀏覽器權限。", true);
      setIntercomPermissionHelp(buildMicrophonePermissionMessage(err), true);
      try { pc.close(); } catch {}
      if (callBtn) callBtn.disabled = false;
      if (callBtn) callBtn.hidden = false;
      if (hangupBtn) hangupBtn.disabled = true;
      return;
    }
    localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));

    const fromProfile = await readUserProfileForCall(user.uid);
    const offer = await pc.createOffer({ offerToReceiveAudio: true });
    await pc.setLocalDescription(offer);

    await callDocRef.set(
      {
        community: cid,
        fromUid: String(user.uid),
        fromRole: "resident",
        fromName: String(fromProfile.name || user.email || "住戶").trim(),
        fromHouseNo: String(fromProfile.houseNo || "").trim(),
        fromSubHouseNo: String(fromProfile.subUnit || "").trim(),
        fromAvatarDataUrl: String(fromProfile.avatarDataUrl || "").trim(),
        toUid,
        toRole: String(targetRole || "admin").trim(),
        toName,
        toHouseNo,
        toSubUnit,
        toAvatarDataUrl: toAvatar,
        status: "ringing",
        createdAt: FieldValue.serverTimestamp(),
        createdAtMs: Date.now(),
        offer: { type: offer.type, sdp: offer.sdp },
      },
      { merge: true }
    );

    if (hangupBtn) hangupBtn.onclick = () => {
      setIntercomCallStatus("通話已結束", false);
      cleanupIntercomActive({ updateStatus: "ended", closeDelayMs: 1000 });
    };

    const unsubDoc = callDocRef.onSnapshot(async (snap) => {
      const data = snap && snap.exists ? (snap.data() || {}) : null;
      if (!data) return;
      const st = String(data.status || "").trim();
      if (st === "accepted") {
        if (!pc.currentRemoteDescription && data.answer && data.answer.type && data.answer.sdp) {
          try { await pc.setRemoteDescription(new RTCSessionDescription(data.answer)); } catch {}
        }
        setIntercomCallStatus("已接通", false);
        stopIntercomRingtone();
        setIntercomPermissionHelp("", false);
        if (callBtn) callBtn.hidden = true;
        setIntercomSpeakerButtonEnabled(modal, true);
        {
          const audio = document.getElementById("intercomRemoteAudioMember");
          if (audio && typeof audio.setSinkId === "function") await setIntercomAudioOutputMode("earpiece");
        }
        if (intercomActive && !intercomActive.timerId) startIntercomTimer(Date.now());
        return;
      }
      if (st === "rejected" || st === "ended" || st === "busy" || st === "missed") {
        setIntercomCallStatus(st === "busy" ? "對方忙線中" : (st === "rejected" ? "對方已掛斷" : "通話已結束"), false);
        await cleanupIntercomActive({ closeDelayMs: 1000 });
      }
    });

    const unsubAnswerCandidates = callDocRef.collection("answerCandidates").onSnapshot((snap) => {
      (snap.docChanges ? snap.docChanges() : []).forEach((ch) => {
        if (!ch || ch.type !== "added") return;
        const v = ch.doc && ch.doc.data ? (ch.doc.data() || {}) : {};
        if (!v || !v.candidate) return;
        try { pc.addIceCandidate(new RTCIceCandidate(v)); } catch {}
      });
    });

    intercomActive = {
      callDocRef,
      pc,
      localStream,
      remoteStream,
      audioOutputMode: "earpiece",
      unsubDoc,
      unsubCandidates: unsubAnswerCandidates,
      detachModal: detach,
      modalEl: modal,
    };
  }

  async function intercomAnswerIncomingCall(callDocRef, data) {
    const user = auth.currentUser;
    if (!user) return;
    const d = data && typeof data === "object" ? data : {};
    if (!d.offer || !d.offer.type || !d.offer.sdp) return;

    await cleanupIntercomActive();
    const modal = ensureIntercomCallModal();
    prepareIntercomModal(modal);
    bindIntercomSpeakerButton(modal);
    bindIntercomHistoryButton(modal, { communityId: String(d.community || resolveActiveCommunityId() || "").trim(), toRole: "resident" });
    if (intercomActive) intercomActive.audioOutputMode = "earpiece";
    let detach = () => {};
    detach = bindModalClose(modal, () => {
      detach();
      cleanupIntercomActive({ updateStatus: "ended" });
    });

    const hangupBtn = modal.querySelector("#btnIntercomHangup");
    const callBtn = modal.querySelector("#btnIntercomCallAdmin");
    if (callBtn) callBtn.hidden = true;
    if (hangupBtn) hangupBtn.disabled = false;
    setIntercomSpeakerButtonEnabled(modal, false);
    const timerEl = modal.querySelector("#intercomTimer");

    const fromName = String(d.fromName || "社區後台").trim() || "社區後台";
    const fromSub = String(d.fromHouseNo || "").trim();
    setIntercomPeerVisual(modal, {
      avatarSelector: "#intercomPeerInitialMember",
      imageSelector: "#intercomPeerAvatarMember",
      nameSelector: "#intercomPeerName",
      subSelector: "#intercomPeerSub",
      name: fromName,
      sub: fromSub || "社區後台",
      avatarDataUrl: String(d.fromAvatarDataUrl || "").trim(),
      fallbackInitial: fromName,
    });
    if (timerEl) timerEl.textContent = "00:00";
    setIntercomPermissionHelp("", false);

    setIntercomCallStatus("接通中…", false);

    const pc = createIntercomPeerConnection();
    const remoteStream = new MediaStream();
    attachIntercomRemoteAudio("intercomRemoteAudioMember", remoteStream);
    let localStream = null;

    pc.ontrack = (ev) => {
      const list = ev && ev.streams && ev.streams[0] ? ev.streams[0].getTracks() : [];
      list.forEach((t) => remoteStream.addTrack(t));
      attachIntercomRemoteAudio("intercomRemoteAudioMember", remoteStream);
    };

    const answerCandidatesRef = callDocRef.collection("answerCandidates");
    pc.onicecandidate = (ev) => {
      if (!ev || !ev.candidate) return;
      const c = ev.candidate;
      const json = typeof c.toJSON === "function" ? c.toJSON() : { candidate: c.candidate, sdpMid: c.sdpMid, sdpMLineIndex: c.sdpMLineIndex };
      answerCandidatesRef.add({ ...json, createdAtMs: Date.now() }).catch(() => {});
    };

    try {
      localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    } catch (err) {
      setIntercomCallStatus("無法開啟麥克風，請確認瀏覽器權限。", true);
      setIntercomPermissionHelp(buildMicrophonePermissionMessage(err), true);
      try { pc.close(); } catch {}
      return;
    }
    localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));

    try {
      await pc.setRemoteDescription(new RTCSessionDescription(d.offer));
    } catch {
      setIntercomCallStatus("通話初始化失敗。", true);
      try { pc.close(); } catch {}
      return;
    }

    const fromProfile = await readUserProfileForCall(user.uid);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    const startedAtMs = Date.now();
    await callDocRef.set(
      {
        status: "accepted",
        acceptedAtMs: startedAtMs,
        acceptedAt: FieldValue.serverTimestamp(),
        acceptedByUid: String(user.uid),
        acceptedByName: String(fromProfile.name || user.email || "住戶").trim(),
        answer: { type: answer.type, sdp: answer.sdp },
        toUid: String(user.uid),
        toRole: "resident",
      },
      { merge: true }
    );
    setIntercomCallStatus("已接通", false);
    stopIntercomRingtone();
    setIntercomPermissionHelp("", false);
    setIntercomSpeakerButtonEnabled(modal, true);
    {
      const audio = document.getElementById("intercomRemoteAudioMember");
      if (audio && typeof audio.setSinkId === "function") await setIntercomAudioOutputMode("earpiece");
    }

    if (hangupBtn) hangupBtn.onclick = () => {
      setIntercomCallStatus("通話已結束", false);
      cleanupIntercomActive({ updateStatus: "ended", closeDelayMs: 1000 });
    };

    const unsubOfferCandidates = callDocRef.collection("offerCandidates").onSnapshot((snap) => {
      (snap.docChanges ? snap.docChanges() : []).forEach((ch) => {
        if (!ch || ch.type !== "added") return;
        const v = ch.doc && ch.doc.data ? (ch.doc.data() || {}) : {};
        if (!v || !v.candidate) return;
        try { pc.addIceCandidate(new RTCIceCandidate(v)); } catch {}
      });
    });

    const unsubDoc = callDocRef.onSnapshot(async (snap) => {
      const v = snap && snap.exists ? (snap.data() || {}) : null;
      if (!v) return;
      const st = String(v.status || "").trim();
      if (st === "ended" || st === "rejected") {
        setIntercomCallStatus("通話已結束", false);
        await cleanupIntercomActive({ closeDelayMs: 1000 });
      }
    });

    intercomActive = {
      callDocRef,
      pc,
      localStream,
      remoteStream,
      audioOutputMode: "earpiece",
      unsubDoc,
      unsubCandidates: unsubOfferCandidates,
      detachModal: detach,
      modalEl: modal,
    };
    startIntercomTimer(startedAtMs);

    prepareIntercomModal(modal);
  }

  function startMemberIntercomIncomingListener(communityId) {
    const cid = String(communityId || "").trim();
    const user = auth.currentUser;
    if (!user) return;
    if (intercomIncomingUnsub) {
      try { intercomIncomingUnsub(); } catch {}
      intercomIncomingUnsub = null;
    }
    intercomLastIncomingMs = 0;
    intercomLastIncomingId = "";
    const minMs = Date.now() - 5 * 60 * 1000;

    const myUid = String(user.uid || "").trim();
    intercomIncomingUnsub = db
      .collection("calls")
      .where("toRole", "==", "resident")
      .where("toUid", "==", myUid)
      .where("status", "==", "ringing")
      .limit(20)
      .onSnapshot(async (snap) => {
        const docs = snap && snap.docs ? snap.docs : [];
        const list = docs
          .map((d) => ({ id: d.id, ...(d.data() || {}) }))
          .filter((x) => x && String(x.status || "") === "ringing")
          .sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));
        const latest = list[0] || null;
        if (!latest) {
          closeIntercomIncomingPrompt({ delayMs: 0 });
          return;
        }
        const accounts = loadAccounts();
        const userCommunityList = (accounts.communities || []).filter(Boolean);
        const userCommunityIds = userCommunityList.map((x) => String(x.id || "").trim()).filter(Boolean);
        const userCommunityDocIds = userCommunityList.map((x) => String(x.docId || "").trim()).filter(Boolean);
        const userCommunityUsernames = userCommunityList.map((x) => String(x.username || "").trim()).filter(Boolean);
        const latestCommunityRaw = String(latest.community || "").trim();
        const latestCommunityLower = latestCommunityRaw.toLowerCase();
        const isUserCommunityMatch = !latestCommunityRaw
          || latestCommunityRaw === "default"
          || (cid && latestCommunityRaw === cid)
          || userCommunityIds.some((id) => id === latestCommunityRaw)
          || userCommunityIds.some((id) => id.toLowerCase() === latestCommunityLower)
          || userCommunityDocIds.some((id) => id === latestCommunityRaw)
          || userCommunityDocIds.some((id) => id.toLowerCase() === latestCommunityLower)
          || userCommunityUsernames.some((un) => un === latestCommunityRaw)
          || userCommunityUsernames.some((un) => un.toLowerCase() === latestCommunityLower);
        if (latestCommunityRaw && !isUserCommunityMatch) {
          return;
        }
        const createdAtMs = Number(latest.createdAtMs || 0);
        const callId = String(latest.id || "").trim();
        if (!callId) {
          return;
        }
        if (callId === intercomIncomingPromptCallId) {
          return;
        }
        if (callId === intercomLastIncomingId) {
          return;
        }
        if (createdAtMs && createdAtMs < minMs) {
          return;
        }
        intercomLastIncomingMs = createdAtMs;
        intercomLastIncomingId = callId;

        if (intercomActive) {
          try {
            await db.collection("calls").doc(callId).set({ status: "busy", endedAtMs: Date.now(), endedAt: FieldValue.serverTimestamp() }, { merge: true });
          } catch {}
          return;
        }

        closeIntercomIncomingPrompt({ delayMs: 0 });
        const prompt = ensureIntercomIncomingModal();
        prepareIntercomModal(prompt);
        intercomIncomingPromptEl = prompt;
        intercomIncomingPromptCallId = callId;
        const callDocRef = db.collection("calls").doc(callId);
        if (intercomIncomingPromptUnsubDoc) {
          try { intercomIncomingPromptUnsubDoc(); } catch {}
          intercomIncomingPromptUnsubDoc = null;
        }
        intercomIncomingPromptUnsubDoc = callDocRef.onSnapshot((docSnap) => {
          const v = docSnap && docSnap.exists ? (docSnap.data() || {}) : null;
          const st = String((v && v.status) || "").trim();
          if (!v || (st && st !== "ringing")) closeIntercomIncomingPrompt({ delayMs: 0 });
        }, () => {});
        let detach = () => {};
        detach = bindModalClose(prompt, () => {
          detach();
          callDocRef
            .set({ status: "missed", endedAtMs: Date.now(), endedAt: FieldValue.serverTimestamp() }, { merge: true })
            .catch(() => {});
          closeIntercomIncomingPrompt({ delayMs: 0 });
        });
        const btnAccept = prompt.querySelector("#btnIntercomAcceptMember");
        const btnReject = prompt.querySelector("#btnIntercomRejectMember");

        const fromName = String(latest.fromName || "社區後台").trim() || "社區後台";
        const fromHouse = String(latest.fromHouseNo || "").trim();
        showIntercomIncomingNotification({
          callId,
          community: String(latest.community || cid || "").trim(),
          fromName,
          fromHouseNo: fromHouse,
        }).catch(() => {});
        setIntercomPeerVisual(prompt, {
          avatarSelector: "#intercomIncomingInitialMember",
          imageSelector: "#intercomIncomingAvatarMember",
          nameSelector: "#intercomIncomingNameMember",
          subSelector: "#intercomIncomingSubMember",
          name: fromName,
          sub: fromHouse || "社區後台",
          avatarDataUrl: String(latest.fromAvatarDataUrl || "").trim(),
          fallbackInitial: fromName,
        });

        if (btnReject) {
          btnReject.onclick = async () => {
            try { await callDocRef.set({ status: "rejected", endedAtMs: Date.now(), endedAt: FieldValue.serverTimestamp() }, { merge: true }); } catch {}
            closeIntercomIncomingPrompt({ delayMs: 1000 });
          };
        }
        if (btnAccept) {
          btnAccept.onclick = async () => {
            closeIntercomIncomingPrompt({ delayMs: 0 });
            await intercomAnswerIncomingCall(callDocRef, latest);
          };
        }

        startIntercomRingtone("incoming");
        prepareIntercomModal(prompt);
      }, () => {
        try {
          if (!window.__nw_intercom_incoming_error_shown) {
            window.__nw_intercom_incoming_error_shown = true;
            alert("來電功能尚未啟用（權限不足），請更新 Firestore 規則後再試");
          }
        } catch {}
      });
  }

  const btnNotification = document.getElementById("btnNotification");
  if (btnNotification) {
    btnNotification.addEventListener("click", () => {
      const modal = ensureIntercomCallModal();
      prepareIntercomModal(modal);
      bindIntercomSpeakerButton(modal);
      bindIntercomHistoryButton(modal, { communityId: resolveActiveCommunityId(), toRole: "resident" });
      let detach = () => {};
      detach = bindModalClose(modal, () => {
        detach();
        cleanupIntercomActive({ updateStatus: "ended" });
      });
      const callBtn = modal.querySelector("#btnIntercomCallAdmin");
      const hangupBtn = modal.querySelector("#btnIntercomHangup");
      if (callBtn) {
        callBtn.hidden = false;
        callBtn.disabled = false;
        callBtn.onclick = () => intercomStartOutgoingToAdmin({ communityId: resolveActiveCommunityId() });
      }
      if (hangupBtn) {
        hangupBtn.disabled = true;
        hangupBtn.onclick = () => {
          setIntercomCallStatus("通話已結束", false);
          cleanupIntercomActive({ updateStatus: "ended", closeDelayMs: 1000 });
        };
      }
      setIntercomPeerVisual(modal, {
        avatarSelector: "#intercomPeerInitialMember",
        imageSelector: "#intercomPeerAvatarMember",
        nameSelector: "#intercomPeerName",
        subSelector: "#intercomPeerSub",
        name: "管理中心",
        sub: "點擊下方開始撥號",
        avatarDataUrl: "logo.svg",
        fallbackInitial: "管",
      });
      const timerEl = modal.querySelector("#intercomTimer");
      if (timerEl) timerEl.textContent = "00:00";
      setIntercomCallStatus("待命", false);
      setIntercomPermissionHelp("", false);
      setIntercomSpeakerButtonEnabled(modal, false);
      prepareIntercomModal(modal);
    });
  }

  // External Page Modal Logic
  const externalPageModal = document.getElementById("externalPageModal");
  const btnCloseExternalPageModal = document.getElementById("btnCloseExternalPageModal");
  const btnExternalPageModalBackdrop = document.getElementById("btnExternalPageModalBackdrop");
  const externalPageIframe = document.getElementById("externalPageIframe");

  const closeExternalPageModal = () => {
    if (externalPageModal) externalPageModal.hidden = true;
    if (externalPageIframe) externalPageIframe.src = "";
  };

  if (btnCloseExternalPageModal) {
    btnCloseExternalPageModal.addEventListener("click", closeExternalPageModal);
  }
  if (btnExternalPageModalBackdrop) {
    btnExternalPageModalBackdrop.addEventListener("click", closeExternalPageModal);
  }

  const bindSignOut = () => {
    const btn = document.getElementById("btnSignOut");
    if (!btn || btn._boundSignOut) return;
    btn._boundSignOut = true;
    btn.addEventListener("click", async () => {
      try {
        sessionStorage.removeItem("csp_role");
        sessionStorage.removeItem("csp_sysadmin");
        await auth.signOut();
      } catch {}
      location.href = "index.html";
    });
  };
  bindSignOut();
  document.addEventListener("DOMContentLoaded", bindSignOut);

  // 大頭照連續點 5 次：切換到長者簡易版（special-member.html），並記住版本供下次登入
  const switchToSpecialVersion = async () => {
    try {
      const user = auth && auth.currentUser ? auth.currentUser : null;
      if (user && user.uid) {
        await db.collection("users").doc(String(user.uid)).set({ specialMode: true }, { merge: true });
      }
    } catch {}
    const key = readUrlCommunityKey() || String(resolveActiveCommunityId() || "").trim();
    location.href = `special-member.html${key ? `?c=${encodeURIComponent(key)}` : ""}`;
  };

  const bindAvatarVersionSwitch = () => {
    const modal = document.getElementById("profileModal");
    if (!modal || modal._boundVersionSwitch) return;
    modal._boundVersionSwitch = true;
    let taps = 0;
    let timer = null;
    modal.addEventListener("click", (e) => {
      const t = e.target;
      if (!t || !t.closest) return;
      if (t.closest("#btnEditAvatar") || t.closest("#profileAvatarFile")) return;
      const avatar = t.closest("#profileAvatarImg") || t.closest("#profileAvatarFallback");
      if (!avatar) return;
      taps += 1;
      if (timer) clearTimeout(timer);
      if (taps >= 5) {
        taps = 0;
        timer = null;
        switchToSpecialVersion();
        return;
      }
      timer = setTimeout(() => { taps = 0; timer = null; }, 2000);
    });
  };
  bindAvatarVersionSwitch();
  document.addEventListener("DOMContentLoaded", bindAvatarVersionSwitch);

  // LOGO 連續快按 3 下：重新整理頁面
  const bindLogoReload = () => {
    const logo = document.getElementById("brandLogoReload");
    if (!logo || logo._boundLogoReload) return;
    logo._boundLogoReload = true;
    let taps = 0;
    let timer = null;
    logo.addEventListener("click", (e) => {
      e.preventDefault();
      taps += 1;
      if (timer) clearTimeout(timer);
      if (taps >= 3) {
        taps = 0;
        timer = null;
        location.reload();
        return;
      }
      timer = setTimeout(() => { taps = 0; timer = null; }, 600);
    });
  };
  bindLogoReload();
  document.addEventListener("DOMContentLoaded", bindLogoReload);

  // 頁面載入時初始化日期時間和天氣
  document.addEventListener('DOMContentLoaded', initDateTimeWeather);
  
  auth.onAuthStateChanged(async (user) => {
    const redirectToIndex = () => {
      if (window.__nw_redirecting) return;
      window.__nw_redirecting = true;
      location.replace("index.html");
    };

    if (!user) {
      redirectToIndex();
      return;
    }

    let role = String(sessionStorage.getItem("csp_role") || "").trim().toLowerCase();
    let userProfile = null;
    if (!role) {
      try {
        const udoc = await db.collection("users").doc(String(user.uid)).get();
        const udata = udoc && udoc.exists ? (udoc.data() || {}) : {};
        userProfile = udata;
        const r = String(udata.role || "").trim();
        if (r === "admin" || r === "系統管理員" || r === "系統管理者" || r === "系統") role = "admin";
        else if (r === "community" || r === "社區") role = "community";
        else if (r) role = "resident";
        if (role) sessionStorage.setItem("csp_role", role);
      } catch {}
    }
    if (!userProfile) {
      try {
        const udoc = await db.collection("users").doc(String(user.uid)).get();
        userProfile = udoc && udoc.exists ? (udoc.data() || {}) : {};
      } catch {
        userProfile = {};
      }
    }
    state.currentUserProfile = userProfile || {};
    state.currentUserRole = normalizeSessionOrDocRole(role || (userProfile && userProfile.role) || "");

    const profileRole = normalizeSessionOrDocRole(userProfile && userProfile.role);
    const isElevatedAccount = profileRole === "admin" || profileRole === "community";

    if (role && role !== "resident" && role !== "admin" && !isElevatedAccount) {
      if (role === "community") {
        const key = readUrlCommunityKey();
        const cPart = key ? `?c=${encodeURIComponent(key)}` : "";
        if (!window.__nw_redirecting) {
          window.__nw_redirecting = true;
          location.replace(`admin.html${cPart}#community/community-dashboard`);
        }
        return;
      }
      redirectToIndex();
      return;
    }

    refreshLoginInfo(user);
    ensureUrlCommunityKey(user).then(() => refreshLoginInfo(user)).catch(() => {});
    const fallback = document.getElementById("userAvatarFallback");
    if (fallback) fallback.textContent = String(user.email || "U").trim().slice(0, 1).toUpperCase() || "U";
    ensureCommunitiesSubscription(user);
    initIntercomPush(user).catch(() => {});
    handleIntercomDeepLinkFromUrl().catch(() => {});
    render();
  });

  window.addEventListener("hashchange", () => render());
  
  // 監聽來自 callrecord.html 的回撥請求
  window.addEventListener("message", (ev) => {
    const data = ev.data;
    if (!data || typeof data !== "object") return;
    if (data.type === "nw:callrecord:callback" && data.uid) {
      const uid = String(data.uid || "").trim();
      const name = String(data.name || "通話對象").trim();
      const houseNo = String(data.houseNo || "").trim();
      const subUnit = String(data.subUnit || "").trim();
      const avatar = String(data.avatar || "").trim();
      if (!uid) return;
      // 關閉歷史記錄彈窗
      const historyModal = document.getElementById("intercomHistoryModal90");
      if (historyModal) {
        historyModal.hidden = true;
        const iframe = historyModal.querySelector("#intercomHistoryIframe");
        if (iframe) try { iframe.src = ""; } catch {}
      }
      // 延遲一小段時間再開始撥號
      setTimeout(() => {
        // 嘗試確定目標角色，預設為 admin
        const targetRole = houseNo ? "admin" : "resident";
        intercomStartOutgoingByUid({
          communityId: resolveActiveCommunityId(),
          uid,
          name,
          houseNo,
          subUnit,
          avatar,
          targetRole: houseNo ? "admin" : "resident"
        }).catch(() => {});
      }, 150);
    }
  });
  
  // 暴露 SOS 功能到全局
  window.sendSOS = sendSOS;
})();
