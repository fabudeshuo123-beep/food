/**
 * 食单 · 美食收藏攻略与今日吃什么
 * 纯原生零依赖实现（兼容 file:// 双击直接打开与现代移动端浏览器）
 */
(function () {
  "use strict";

  /* ========================================================================
     1. 常量配置与分类枚举
     ======================================================================== */
  const STORAGE_KEY = "food_guide_v1";

  // Supabase 云端共享食单配置（仅使用公开 publishable key，数据通过 RLS 策略受控访问）
  const SUPABASE_CONFIG = {
    url: "https://bkoondcnjywxzyurgeqz.supabase.co",
    publishableKey: "sb_publishable_aQpFA74D6supzHa18iZ5-w_ErJxzKIi"
  };

  const CUISINES = [
    { name: "中餐炒菜", icon: "🥢" },
    { name: "面食粉面", icon: "🍜" },
    { name: "火锅烤肉", icon: "🍲" },
    { name: "日韩料理", icon: "🍣" },
    { name: "西餐轻食", icon: "🥗" },
    { name: "小吃快餐", icon: "🥟" },
    { name: "饮品甜点", icon: "🧋" },
    { name: "其他风味", icon: "🍽️" }
  ];

  const CUISINE_ICON_MAP = Object.fromEntries(CUISINES.map((c) => [c.name, c.icon]));

  const SCENES = ["早餐", "午餐", "晚餐", "宵夜", "一人食", "聚餐", "堂食", "外卖"];

  const STATUS_META = {
    wishlist: { label: "种草", cls: "status-wishlist" },
    favorite: { label: "常去", cls: "status-favorite" },
    avoid: { label: "避雷", cls: "status-avoid" }
  };

  /* ========================================================================
     2. 工具函数（日期、转义、文本解析）
     ======================================================================== */

  /** 获取本地时区日期字符串（YYYY-MM-DD），避免 UTC 跨天误差 */
  function getLocalDateStr(offsetDays = 0) {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() + offsetDays);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  /** 计算目标日期距今的自然日天数差（今天=0，昨天=1，无效日期返回 null） */
  function getDaysSince(dateStr) {
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
    const [y, m, d] = dateStr.split("-").map(Number);
    const target = new Date(y, m - 1, d, 12, 0, 0, 0);
    const today = new Date();
    today.setHours(12, 0, 0, 0);
    const diffMs = today.getTime() - target.getTime();
    return Math.round(diffMs / 86400000);
  }

  /** 判断是否属于“近 3 天吃过”（今天、昨天、前天，即差值 0 / 1 / 2） */
  function isEatenRecently(dateStr, days = 3) {
    const diff = getDaysSince(dateStr);
    return diff !== null && diff >= 0 && diff < days;
  }

  /** 将上次打卡日期格式化为友好文案 */
  function formatLastEaten(dateStr) {
    const diff = getDaysSince(dateStr);
    if (diff === null) return "";
    if (diff <= 0) return "今天吃过";
    if (diff === 1) return "昨天吃过";
    if (diff === 2) return "前天吃过";
    if (diff < 30) return `${diff} 天前`;
    return dateStr;
  }

  /** HTML 特殊字符转义，防止注入风险 */
  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /** 生成轻量唯一 ID */
  function generateId() {
    return `fg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  /** 将必点菜输入字符串解析为去重标签数组 */
  function parseDishesInput(raw) {
    if (!raw || typeof raw !== "string") return [];
    const tokens = raw
      .split(/[、,，/;\n\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return Array.from(new Set(tokens)).slice(0, 12);
  }

  /** 安全清洗 HTTP/HTTPS 来源链接（杜绝非 HTTP 协议注入） */
  function sanitizeHttpUrl(raw) {
    const str = String(raw ?? "").trim().slice(0, 1000);
    if (!str) return "";
    try {
      const parsed = new URL(str);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.toString();
      }
    } catch (_) {}
    return "";
  }

  /** 根据链接或分享文案识别来源平台名称 */
  function detectSourcePlatform(text, urlStr = "") {
    const combined = `${urlStr} ${text}`.toLowerCase();
    if (combined.includes("xiaohongshu.com") || combined.includes("xhslink.com") || String(text).includes("小红书")) {
      return "小红书";
    }
    if (combined.includes("amap.com") || combined.includes("gaode.com") || String(text).includes("高德")) {
      return "高德地图";
    }
    if (combined.includes("xiaoheihe.cn") || combined.includes("heybox") || String(text).includes("小黑盒")) {
      return "小黑盒";
    }
    if (combined.includes("dianping.com") || String(text).includes("大众点评")) {
      return "大众点评";
    }
    if (combined.includes("meituan.com") || combined.includes("dpurl.cn") || String(text).includes("美团")) {
      return String(text).includes("大众点评") ? "大众点评" : "美团";
    }
    return urlStr ? "原链接" : "";
  }

  /** 渲染卡片上的来源平台直达按钮 */
  function renderSourceLinkHtml(item) {
    const safeUrl = sanitizeHttpUrl(item.sourceUrl);
    if (!safeUrl) return "";
    const label = item.sourcePlatform || detectSourcePlatform("", safeUrl) || "原链接";
    return `<div class="source-link-row"><a class="source-link-pill" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)} ↗</a></div>`;
  }

  /** 渲染卡片上的美食实拍封面图（点击可放大查看灯箱） */
  function renderFoodPhotoHtml(item) {
    const safeUrl = sanitizeHttpUrl(item.photoUrl);
    if (!safeUrl) return "";
    return `<button type="button" class="food-photo-wrap" data-zoom-photo="${escapeHtml(safeUrl)}" data-zoom-caption="${escapeHtml(item.name)}" aria-label="放大查看 ${escapeHtml(item.name)} 实拍图"><img src="${escapeHtml(safeUrl)}" alt="${escapeHtml(item.name)}" loading="lazy" /></button>`;
  }

  /** 渲染星级 HTML */
  function renderStarsHtml(rating) {
    const num = Number(rating) || 0;
    if (num <= 0) {
      return '<span class="stars-empty">未评分</span>';
    }
    const filled = "★".repeat(num);
    const empty = "☆".repeat(5 - num);
    return `<span class="stars-inline" aria-label="${num} 星">${filled}${empty}</span>`;
  }

  /* ========================================================================
     3. 内置 6 条精选示例数据（首次打开自动写入）
     ======================================================================== */
  function buildSampleItems() {
    const now = Date.now();
    return [
      {
        id: "fg_sample_01",
        name: "阿明潮汕牛肉火锅",
        cuisine: "火锅烤肉",
        scenes: ["晚餐", "聚餐", "堂食"],
        budget: 95,
        location: "静安寺商圈 · 步行 10 分钟",
        status: "favorite",
        rating: 5,
        dishes: ["吊龙伴", "匙柄", "沙茶蘸料"],
        note: "晚 6 点前到店基本不排队，现切吊龙涮 8 秒最嫩。",
        visitCount: 4,
        lastEatenAt: getLocalDateStr(-5),
        isSample: true,
        createdAt: now - 60000,
        updatedAt: now - 60000
      },
      {
        id: "fg_sample_02",
        name: "老街葱油拌面铺",
        cuisine: "面食粉面",
        scenes: ["早餐", "午餐", "一人食", "堂食", "外卖"],
        budget: 28,
        location: "公司楼下巷口",
        status: "favorite",
        rating: 4,
        dishes: ["招牌葱油拌面", "溏心荷包蛋", "炸大排"],
        note: "出餐极快的工作日救星，外卖记得备注葱油分装。",
        visitCount: 7,
        lastEatenAt: getLocalDateStr(-1), // 昨天吃过，便于体验「避开近 3 天」
        isSample: true,
        createdAt: now - 50000,
        updatedAt: now - 50000
      },
      {
        id: "fg_sample_03",
        name: "山丘手作日式咖喱",
        cuisine: "日韩料理",
        scenes: ["午餐", "晚餐", "一人食", "堂食"],
        budget: 58,
        location: "愚园路小巷",
        status: "wishlist",
        rating: 0,
        dishes: ["炸猪排滑蛋咖喱", "芝士可乐饼"],
        note: "朋友强烈安利的社区小馆，据说厚切猪排外酥里嫩。",
        visitCount: 0,
        lastEatenAt: null,
        isSample: true,
        createdAt: now - 40000,
        updatedAt: now - 40000
      },
      {
        id: "fg_sample_04",
        name: "绿野能量轻食碗",
        cuisine: "西餐轻食",
        scenes: ["午餐", "一人食", "外卖"],
        budget: 42,
        location: "外卖 · 约 30 分钟达",
        status: "favorite",
        rating: 4,
        dishes: ["炙烤鸡胸藜麦碗", "油醋汁另装", "烤南瓜"],
        note: "想吃清爽一点时的首选，食材新鲜份量扎实。",
        visitCount: 5,
        lastEatenAt: getLocalDateStr(-6),
        isSample: true,
        createdAt: now - 30000,
        updatedAt: now - 30000
      },
      {
        id: "fg_sample_05",
        name: "烟火炭烤研究所",
        cuisine: "小吃快餐",
        scenes: ["晚餐", "宵夜", "聚餐", "堂食", "外卖"],
        budget: 78,
        location: "夜市步行街南口",
        status: "wishlist",
        rating: 5,
        dishes: ["焦香五花肉", "蒜蓉烤茄子", "冰杨梅汁"],
        note: "周末加班或看球必冲的宵夜备选，微辣刚好。",
        visitCount: 0,
        lastEatenAt: null,
        isSample: true,
        createdAt: now - 20000,
        updatedAt: now - 20000
      },
      {
        id: "fg_sample_06",
        name: "某网红排队创意菜",
        cuisine: "中餐炒菜",
        scenes: ["晚餐", "聚餐", "堂食"],
        budget: 135,
        location: "中心商场三楼",
        status: "avoid",
        rating: 2,
        dishes: [],
        note: "排队一小时且口味偏咸，份量偏小性价比一般，已拉黑。",
        visitCount: 1,
        lastEatenAt: getLocalDateStr(-14),
        isSample: true,
        createdAt: now - 10000,
        updatedAt: now - 10000
      }
    ];
  }

  /* ========================================================================
     4. 本地存储层与数据清洗校验
     ======================================================================== */
  function sanitizeItem(raw) {
    if (!raw || typeof raw !== "object") return null;
    const name = String(raw.name ?? "").trim().slice(0, 40);
    if (!name) return null;

    const cuisine = CUISINE_ICON_MAP[raw.cuisine] ? raw.cuisine : "其他风味";
    const status = STATUS_META[raw.status] ? raw.status : "wishlist";
    const ratingNum = Number(raw.rating);
    const rating = Number.isFinite(ratingNum) ? Math.max(0, Math.min(5, Math.round(ratingNum))) : 0;

    const budgetNum = Number(raw.budget);
    const budget =
      raw.budget !== "" && raw.budget !== null && raw.budget !== undefined && Number.isFinite(budgetNum) && budgetNum > 0
        ? Math.min(9999, Math.round(budgetNum))
        : null;

    const scenes = Array.isArray(raw.scenes)
      ? Array.from(new Set(raw.scenes.filter((s) => SCENES.includes(s))))
      : [];

    const dishes = Array.isArray(raw.dishes)
      ? Array.from(new Set(raw.dishes.map((d) => String(d).trim()).filter(Boolean))).slice(0, 12)
      : parseDishesInput(String(raw.dishes ?? ""));

    const visitNum = Number(raw.visitCount);
    const visitCount = Number.isFinite(visitNum) && visitNum >= 0 ? Math.round(visitNum) : 0;

    const lastEatenAt =
      typeof raw.lastEatenAt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.lastEatenAt)
        ? raw.lastEatenAt
        : null;

    const now = Date.now();
    const sourceUrl = sanitizeHttpUrl(raw.sourceUrl ?? raw.source_url ?? "");
    const rawPlatform = String(raw.sourcePlatform ?? raw.source_platform ?? "").trim().slice(0, 30);
    const sourcePlatform = sourceUrl ? (rawPlatform || detectSourcePlatform("", sourceUrl)) : "";
    const photoUrl = sanitizeHttpUrl(raw.photoUrl ?? raw.photo_url ?? "");

    return {
      id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : generateId(),
      name,
      cuisine,
      scenes,
      budget,
      location: String(raw.location ?? "").trim().slice(0, 40),
      status,
      rating,
      dishes,
      note: String(raw.note ?? "").trim().slice(0, 200),
      sourceUrl,
      sourcePlatform,
      photoUrl,
      visitCount,
      lastEatenAt,
      isSample: Boolean(raw.isSample),
      createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : now,
      updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : now
    };
  }

  function loadStore() {
    try {
      const text = window.localStorage.getItem(STORAGE_KEY);
      if (!text) {
        const initial = {
          initialized: true,
          todayDecision: null,
          items: buildSampleItems()
        };
        saveStore(initial);
        return initial;
      }
      const parsed = JSON.parse(text);
      if (parsed && Array.isArray(parsed.items)) {
        return {
          initialized: true,
          todayDecision: parsed.todayDecision || null,
          items: parsed.items.map(sanitizeItem).filter(Boolean)
        };
      }
    } catch (err) {
      console.warn("读取本地食单数据失败，已回退至初始示例：", err);
    }
    return {
      initialized: true,
      todayDecision: null,
      items: buildSampleItems()
    };
  }

  function saveStore(storeData) {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(storeData));
    } catch (err) {
      console.warn("写入 localStorage 失败：", err);
      showToast("本地存储空间不足或被浏览器限制，请先导出 JSON 备份");
    }
  }

  /* ========================================================================
     5. 应用状态管理
     ======================================================================== */
  const store = loadStore();

  const state = {
    activeView: "picker", // picker | library
    picker: {
      scenes: new Set(),
      cuisine: "all",
      budget: "all",
      statusScope: "playable", // playable | favorite | wishlist
      avoidRecent: true,
      isRolling: false,
      resultId: null, // 当前揭晓卡片对应的店铺 ID
      resultCheckedInJustNow: false,
      sessionSeenIds: new Set(),
      rollTimer: null
    },
    library: {
      query: "",
      status: "all", // all | wishlist | favorite | avoid
      cuisine: "all",
      sort: "updated" // updated | rating | visits | budget_asc
    },
    editor: {
      mode: "create", // create | edit
      editingId: null,
      status: "wishlist",
      rating: 0,
      cuisine: CUISINES[0].name,
      scenes: new Set(),
      autoCheckInOnSave: false
    },
    camera: {
      photoUrl: "",
      aiResult: null,
      uploading: false,
      recognizing: false
    },
    toastTimer: null
  };

  /* ========================================================================
     6. DOM 元素缓存
     ======================================================================== */
  const dom = {
    viewPicker: document.getElementById("view-picker"),
    viewLibrary: document.getElementById("view-library"),
    navButtons: document.querySelectorAll("[data-view]"),
    desktopLibraryCount: document.getElementById("desktop-library-count"),
    mobileLibraryCount: document.getElementById("mobile-library-count"),

    // 视图一：今日吃什么
    pickerPoolSummary: document.getElementById("picker-pool-summary"),
    todayPickedBanner: document.getElementById("today-picked-banner"),
    pickerSceneChips: document.getElementById("picker-scene-chips"),
    pickerResetBtn: document.getElementById("picker-reset-btn"),
    pickerCuisineSelect: document.getElementById("picker-cuisine-select"),
    pickerBudgetSelect: document.getElementById("picker-budget-select"),
    pickerStatusSelect: document.getElementById("picker-status-select"),
    pickerAvoidRecent: document.getElementById("picker-avoid-recent"),
    slotStage: document.getElementById("slot-stage"),

    // 视图二：美食攻略库
    sampleBanner: document.getElementById("sample-banner"),
    sampleBannerCopy: document.getElementById("sample-banner-copy"),
    clearSamplesBannerBtn: document.getElementById("clear-samples-banner-btn"),
    librarySearchInput: document.getElementById("library-search-input"),
    librarySearchClear: document.getElementById("library-search-clear"),
    libraryStatusTabs: document.getElementById("library-status-tabs"),
    libraryCuisineSelect: document.getElementById("library-cuisine-select"),
    librarySortSelect: document.getElementById("library-sort-select"),
    libraryGrid: document.getElementById("library-grid"),

    // 抽屉编辑表单与链接智能导入
    openEditorFab: document.getElementById("open-editor-fab"),
    openCameraBtn: document.getElementById("open-camera-btn"),
    quickImportBtn: document.getElementById("quick-import-btn"),
    editorModal: document.getElementById("editor-modal"),
    editorModalTitle: document.getElementById("editor-modal-title"),
    editorCloseBtn: document.getElementById("editor-close-btn"),
    editorCancelBtn: document.getElementById("editor-cancel-btn"),
    editorSubmitBtn: document.getElementById("editor-submit-btn"),
    foodForm: document.getElementById("food-form"),
    editorImportBox: document.getElementById("editor-import-box"),
    importRawInput: document.getElementById("import-raw-input"),
    importPasteBtn: document.getElementById("import-paste-btn"),
    importParseBtn: document.getElementById("import-parse-btn"),
    importParseStatus: document.getElementById("import-parse-status"),
    fieldId: document.getElementById("field-id"),
    fieldSourcePlatform: document.getElementById("field-source-platform"),
    fieldName: document.getElementById("field-name"),
    fieldNameError: document.getElementById("field-name-error"),
    fieldStatusGroup: document.getElementById("field-status-group"),
    fieldRatingPicker: document.getElementById("field-rating-picker"),
    ratingTextHint: document.getElementById("rating-text-hint"),
    fieldCuisineGrid: document.getElementById("field-cuisine-grid"),
    fieldScenesWrap: document.getElementById("field-scenes-wrap"),
    fieldBudget: document.getElementById("field-budget"),
    fieldLocation: document.getElementById("field-location"),
    fieldDishes: document.getElementById("field-dishes"),
    fieldDishesPreview: document.getElementById("field-dishes-preview"),
    fieldNote: document.getElementById("field-note"),
    fieldSourceUrl: document.getElementById("field-source-url"),
    fieldPhotoUrl: document.getElementById("field-photo-url"),
    editorPhotoPreviewWrap: document.getElementById("editor-photo-preview-wrap"),
    editorPhotoPreviewImg: document.getElementById("editor-photo-preview-img"),
    editorPhotoRemoveBtn: document.getElementById("editor-photo-remove-btn"),
    editorPhotoInput: document.getElementById("editor-photo-input"),
    editorPhotoStatus: document.getElementById("editor-photo-status"),

    // 拍照识图打卡弹窗与灯箱
    cameraModal: document.getElementById("camera-modal"),
    cameraCloseBtn: document.getElementById("camera-close-btn"),
    cameraCaptureInput: document.getElementById("camera-capture-input"),
    cameraGalleryInput: document.getElementById("camera-gallery-input"),
    cameraIdleTip: document.getElementById("camera-idle-tip"),
    cameraPreviewBox: document.getElementById("camera-preview-box"),
    cameraPreviewImg: document.getElementById("camera-preview-img"),
    cameraUploadBadge: document.getElementById("camera-upload-badge"),
    cameraAiBadge: document.getElementById("camera-ai-badge"),
    cameraAiResult: document.getElementById("camera-ai-result"),
    cameraMatchesSection: document.getElementById("camera-matches-section"),
    cameraMatchesList: document.getElementById("camera-matches-list"),
    cameraManualSection: document.getElementById("camera-manual-section"),
    cameraManualSearch: document.getElementById("camera-manual-search"),
    cameraManualList: document.getElementById("camera-manual-list"),
    cameraNewAction: document.getElementById("camera-new-action"),
    cameraSaveAsNewBtn: document.getElementById("camera-save-as-new-btn"),
    photoLightbox: document.getElementById("photo-lightbox"),
    lightboxCloseBtn: document.getElementById("lightbox-close-btn"),
    lightboxImg: document.getElementById("lightbox-img"),
    lightboxCaption: document.getElementById("lightbox-caption"),

    // 数据管理弹窗
    openBackupBtn: document.getElementById("open-backup-btn"),
    backupModal: document.getElementById("backup-modal"),
    backupCloseBtn: document.getElementById("backup-close-btn"),
    backupStatsText: document.getElementById("backup-stats-text"),
    exportJsonBtn: document.getElementById("export-json-btn"),
    importJsonInput: document.getElementById("import-json-input"),
    copyShortcutUrlBtn: document.getElementById("copy-shortcut-url-btn"),
    forceRefreshBtn: document.getElementById("force-refresh-btn"),
    restoreSamplesBtn: document.getElementById("restore-samples-btn"),
    clearSamplesModalBtn: document.getElementById("clear-samples-modal-btn"),

    // Toast、云端同步状态与 iPhone 主屏幕安装引导
    toastContainer: document.getElementById("toast-container"),
    syncStatusPill: document.getElementById("sync-status-pill"),
    syncStatusLabel: document.getElementById("sync-status-label"),
    iosInstallBanner: document.getElementById("ios-install-banner"),
    iosInstallDismiss: document.getElementById("ios-install-dismiss")
  };

  /* ========================================================================
     7. 轻量 Toast 通知（支持动作按钮，如「转为常去」「撤销删除」）
     ======================================================================== */
  function showToast(message, options = {}) {
    if (state.toastTimer) {
      clearTimeout(state.toastTimer);
      state.toastTimer = null;
    }
    dom.toastContainer.innerHTML = "";

    const item = document.createElement("div");
    item.className = "toast-item";

    const textSpan = document.createElement("span");
    textSpan.textContent = message;
    item.appendChild(textSpan);

    if (options.actionLabel && typeof options.onAction === "function") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "toast-action-btn";
      btn.textContent = options.actionLabel;
      btn.addEventListener("click", () => {
        clearTimeout(state.toastTimer);
        dom.toastContainer.innerHTML = "";
        options.onAction();
      });
      item.appendChild(btn);
    }

    dom.toastContainer.appendChild(item);

    const duration = options.duration || (options.actionLabel ? 5200 : 2800);
    state.toastTimer = setTimeout(() => {
      dom.toastContainer.innerHTML = "";
    }, duration);
  }

  /* ========================================================================
     7.5 Supabase 云端实时同步层（支持秒级 Realtime 推送 + 断网本地兜底）
     ======================================================================== */
  const CloudSync = (function () {
    let client = null;
    let channel = null;
    let realtimeConnected = false;
    let fallbackPollTimer = null;
    const recentLocalWrites = new Map();

    function markLocalWrite(id) {
      if (!id) return;
      recentLocalWrites.set(id, Date.now());
      setTimeout(() => {
        const ts = recentLocalWrites.get(id);
        if (ts && Date.now() - ts >= 3200) {
          recentLocalWrites.delete(id);
        }
      }, 3500);
    }

    function isRecentLocalWrite(id) {
      const ts = recentLocalWrites.get(id);
      return Boolean(ts && Date.now() - ts < 3500);
    }

    function setSyncUI(mode, text) {
      if (!dom.syncStatusPill || !dom.syncStatusLabel) return;
      dom.syncStatusPill.classList.remove("is-live", "is-syncing", "is-offline");
      if (mode === "live") dom.syncStatusPill.classList.add("is-live");
      else if (mode === "syncing") dom.syncStatusPill.classList.add("is-syncing");
      else dom.syncStatusPill.classList.add("is-offline");
      dom.syncStatusLabel.textContent = text;
    }

    function itemToRow(item) {
      return {
        id: item.id,
        name: item.name,
        cuisine: item.cuisine,
        scenes: Array.isArray(item.scenes) ? item.scenes : [],
        budget: item.budget ?? null,
        location: item.location || "",
        status: item.status,
        rating: item.rating || 0,
        dishes: Array.isArray(item.dishes) ? item.dishes : [],
        note: item.note || "",
        source_url: item.sourceUrl || "",
        source_platform: item.sourcePlatform || "",
        photo_url: item.photoUrl || "",
        visit_count: item.visitCount || 0,
        last_eaten_at: item.lastEatenAt || null,
        is_sample: Boolean(item.isSample),
        created_at: Math.round(item.createdAt || Date.now()),
        updated_at: Math.round(item.updatedAt || Date.now())
      };
    }

    function rowToItem(row) {
      if (!row || typeof row !== "object") return null;
      return sanitizeItem({
        id: row.id,
        name: row.name,
        cuisine: row.cuisine,
        scenes: row.scenes,
        budget: row.budget,
        location: row.location,
        status: row.status,
        rating: row.rating,
        dishes: row.dishes,
        note: row.note,
        sourceUrl: row.source_url,
        sourcePlatform: row.source_platform,
        photoUrl: row.photo_url,
        visitCount: row.visit_count,
        lastEatenAt: row.last_eaten_at,
        isSample: row.is_sample,
        createdAt: row.created_at,
        updatedAt: row.updated_at
      });
    }

    function restHeaders(extra = {}) {
      return {
        apikey: SUPABASE_CONFIG.publishableKey,
        "Content-Type": "application/json",
        ...extra
      };
    }

    async function restFetch(path, options = {}) {
      const resp = await fetch(`${SUPABASE_CONFIG.url}/rest/v1/${path}`, {
        ...options,
        headers: restHeaders(options.headers || {})
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const text = await resp.text();
      return text ? JSON.parse(text) : null;
    }

    function ensureClient() {
      if (client) return client;
      if (window.supabase && typeof window.supabase.createClient === "function") {
        client = window.supabase.createClient(SUPABASE_CONFIG.url, SUPABASE_CONFIG.publishableKey, {
          auth: { persistSession: false, autoRefreshToken: false }
        });
      }
      return client;
    }

    async function syncFromCloud(silent = true) {
      if (!navigator.onLine) {
        setSyncUI("offline", "离线缓存");
        return false;
      }

      if (!silent) {
        setSyncUI("syncing", "同步中");
      }

      try {
        let rows = [];
        let stateRows = [];

        const sb = ensureClient();
        if (sb) {
          const [itemsRes, stateRes] = await Promise.all([
            sb.from("food_items").select("*").order("updated_at", { ascending: false }),
            sb.from("app_state").select("*").eq("id", "shared")
          ]);
          if (itemsRes.error) throw itemsRes.error;
          if (stateRes.error) throw stateRes.error;
          rows = itemsRes.data || [];
          stateRows = stateRes.data || [];
        } else {
          const [itemsData, stateData] = await Promise.all([
            restFetch("food_items?select=*&order=updated_at.desc"),
            restFetch("app_state?select=*&id=eq.shared")
          ]);
          rows = Array.isArray(itemsData) ? itemsData : [];
          stateRows = Array.isArray(stateData) ? stateData : [];
        }

        store.items = rows.map(rowToItem).filter(Boolean);
        store.todayDecision = stateRows[0] ? stateRows[0].today_decision || null : null;

        if (state.picker.resultId && !store.items.some((i) => i.id === state.picker.resultId && i.status !== "avoid")) {
          state.picker.resultId = null;
        }

        saveStore(store);
        renderAll();
        updateBackupStats();
        setSyncUI("live", realtimeConnected ? "实时同步" : "云端已连");
        if (!silent) {
          showToast("已与云端共享食单同步 ✓");
        }
        return true;
      } catch (err) {
        console.warn("云端同步失败，当前使用本地缓存：", err);
        setSyncUI("offline", "离线缓存");
        if (!silent) {
          showToast("暂时无法连接云端，当前展示本地缓存");
        }
        return false;
      }
    }

    async function upsertItems(items) {
      const list = (Array.isArray(items) ? items : [items]).filter(Boolean);
      if (list.length === 0) return;
      list.forEach((item) => markLocalWrite(item.id));
      const rows = list.map(itemToRow);

      try {
        const sb = ensureClient();
        if (sb) {
          const { error } = await sb.from("food_items").upsert(rows, { onConflict: "id" });
          if (error) throw error;
        } else {
          await restFetch("food_items?on_conflict=id", {
            method: "POST",
            headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
            body: JSON.stringify(rows)
          });
        }
        setSyncUI("live", realtimeConnected ? "实时同步" : "云端已连");
      } catch (err) {
        console.warn("写入云端失败：", err);
        setSyncUI("offline", "离线缓存");
      }
    }

    async function deleteItemById(id) {
      if (!id) return;
      markLocalWrite(id);
      try {
        const sb = ensureClient();
        if (sb) {
          const { error } = await sb.from("food_items").delete().eq("id", id);
          if (error) throw error;
        } else {
          await restFetch(`food_items?id=eq.${encodeURIComponent(id)}`, { method: "DELETE" });
        }
        setSyncUI("live", realtimeConnected ? "实时同步" : "云端已连");
      } catch (err) {
        console.warn("删除云端记录失败：", err);
        setSyncUI("offline", "离线缓存");
      }
    }

    async function deleteSampleItems() {
      store.items.filter((i) => i.isSample).forEach((i) => markLocalWrite(i.id));
      try {
        const sb = ensureClient();
        if (sb) {
          const { error } = await sb.from("food_items").delete().eq("is_sample", true);
          if (error) throw error;
        } else {
          await restFetch("food_items?is_sample=eq.true", { method: "DELETE" });
        }
      } catch (err) {
        console.warn("清空云端示例失败：", err);
        setSyncUI("offline", "离线缓存");
      }
    }

    async function replaceAllItems(newItems) {
      const keepIds = new Set(newItems.map((i) => i.id));
      try {
        const sb = ensureClient();
        let remoteIds = [];
        if (sb) {
          const { data, error } = await sb.from("food_items").select("id");
          if (error) throw error;
          remoteIds = (data || []).map((r) => r.id);
        } else {
          const data = await restFetch("food_items?select=id");
          remoteIds = (data || []).map((r) => r.id);
        }

        const toDelete = remoteIds.filter((id) => !keepIds.has(id));
        if (toDelete.length > 0) {
          toDelete.forEach(markLocalWrite);
          if (sb) {
            const { error } = await sb.from("food_items").delete().in("id", toDelete);
            if (error) throw error;
          } else {
            const inExpr = toDelete.map((id) => `"${id.replace(/"/g, "")}"`).join(",");
            await restFetch(`food_items?id=in.(${encodeURIComponent(inExpr)})`, { method: "DELETE" });
          }
        }
        await upsertItems(newItems);
      } catch (err) {
        console.warn("全量覆盖云端数据失败：", err);
        setSyncUI("offline", "离线缓存");
      }
    }

    async function saveTodayDecision(decision) {
      markLocalWrite("__today_decision__");
      const row = {
        id: "shared",
        today_decision: decision || null,
        updated_at: Date.now()
      };
      try {
        const sb = ensureClient();
        if (sb) {
          const { error } = await sb.from("app_state").upsert(row, { onConflict: "id" });
          if (error) throw error;
        } else {
          await restFetch("app_state?on_conflict=id", {
            method: "POST",
            headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
            body: JSON.stringify(row)
          });
        }
      } catch (err) {
        console.warn("同步今日已定状态失败：", err);
      }
    }

    function applyRealtimeFoodChange(payload) {
      const eventType = payload.eventType;
      if (eventType === "DELETE") {
        const deletedId = payload.old && payload.old.id;
        if (!deletedId) return;
        const idx = store.items.findIndex((i) => i.id === deletedId);
        if (idx === -1) return;
        const [removed] = store.items.splice(idx, 1);
        if (state.picker.resultId === deletedId) {
          state.picker.resultId = null;
        }
        saveStore(store);
        renderAll();
        updateBackupStats();
        if (!isRecentLocalWrite(deletedId)) {
          showToast(`云端同步：移除了「${removed.name}」`);
        }
        return;
      }

      const incoming = rowToItem(payload.new);
      if (!incoming) return;

      const idx = store.items.findIndex((i) => i.id === incoming.id);
      if (idx >= 0) {
        if (store.items[idx].updatedAt > incoming.updatedAt) return;
        store.items[idx] = incoming;
      } else {
        store.items.unshift(incoming);
      }

      if (incoming.status === "avoid" && state.picker.resultId === incoming.id) {
        state.picker.resultId = null;
      }

      saveStore(store);
      renderAll();
      updateBackupStats();

      if (!isRecentLocalWrite(incoming.id)) {
        const verb = eventType === "INSERT" ? "新增了" : "更新了";
        showToast(`云端同步：朋友${verb}「${incoming.name}」`);
      }
    }

    function applyRealtimeAppState(payload) {
      if (!payload.new || payload.new.id !== "shared") return;
      store.todayDecision = payload.new.today_decision || null;
      saveStore(store);
      renderSlotStage();

      if (!isRecentLocalWrite("__today_decision__") && store.todayDecision && store.todayDecision.date === getLocalDateStr(0)) {
        showToast(`云端同步：今日已定「${store.todayDecision.name}」🎉`);
      }
    }

    function startFallbackPolling() {
      if (fallbackPollTimer) return;
      fallbackPollTimer = setInterval(() => {
        if (!document.hidden && navigator.onLine && !realtimeConnected) {
          syncFromCloud(true);
        }
      }, 15000);
    }

    function subscribeRealtime() {
      const sb = ensureClient();
      if (!sb) {
        startFallbackPolling();
        return;
      }

      if (channel) {
        try {
          sb.removeChannel(channel);
        } catch (_) {}
        channel = null;
      }

      channel = sb
        .channel("shared-food-guide-live")
        .on("postgres_changes", { event: "*", schema: "public", table: "food_items" }, applyRealtimeFoodChange)
        .on("postgres_changes", { event: "*", schema: "public", table: "app_state" }, applyRealtimeAppState)
        .subscribe((status) => {
          if (status === "SUBSCRIBED") {
            realtimeConnected = true;
            setSyncUI("live", "实时同步");
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
            realtimeConnected = false;
            setSyncUI(navigator.onLine ? "syncing" : "offline", navigator.onLine ? "重连中" : "离线缓存");
            startFallbackPolling();
          }
        });
    }

    function init() {
      setSyncUI("syncing", "连接中");
      syncFromCloud(true);
      subscribeRealtime();
      startFallbackPolling();

      // iPhone PWA 从后台切回前台或恢复网络时，自动拉取最新共享数据并重连 Realtime
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden && navigator.onLine) {
          syncFromCloud(true);
          if (!realtimeConnected) subscribeRealtime();
        }
      });

      window.addEventListener("online", () => {
        setSyncUI("syncing", "同步中");
        syncFromCloud(true);
        subscribeRealtime();
      });

      window.addEventListener("offline", () => {
        realtimeConnected = false;
        setSyncUI("offline", "离线缓存");
      });

      if (dom.syncStatusPill) {
        dom.syncStatusPill.addEventListener("click", () => {
          syncFromCloud(false);
          if (!realtimeConnected) subscribeRealtime();
        });
      }
    }

    return {
      init,
      syncFromCloud,
      upsertItems,
      deleteItemById,
      deleteSampleItems,
      replaceAllItems,
      saveTodayDecision
    };
  })();

  /* ========================================================================
     8. 抽签候选池计算与老虎机引擎
     ======================================================================== */
  function matchesBudget(budget, rangeKey) {
    if (rangeKey === "all") return true;
    if (budget === null || budget === undefined) return false;
    if (rangeKey === "low") return budget <= 30;
    if (rangeKey === "mid") return budget >= 31 && budget <= 80;
    if (rangeKey === "high") return budget >= 81 && budget <= 150;
    if (rangeKey === "premium") return budget > 150;
    return true;
  }

  /** 根据当前筛选条件计算候选池（始终排除避雷项） */
  function getPickerCandidates(overrideIgnoreRecent = false) {
    const { scenes, cuisine, budget, statusScope, avoidRecent } = state.picker;
    return store.items.filter((item) => {
      // 避雷项天然不参与「今日吃什么」
      if (item.status === "avoid") return false;
      if (statusScope === "favorite" && item.status !== "favorite") return false;
      if (statusScope === "wishlist" && item.status !== "wishlist") return false;
      if (cuisine !== "all" && item.cuisine !== cuisine) return false;
      if (!matchesBudget(item.budget, budget)) return false;

      if (scenes.size > 0) {
        const hit = item.scenes.some((s) => scenes.has(s));
        if (!hit) return false;
      }

      if (avoidRecent && !overrideIgnoreRecent && isEatenRecently(item.lastEatenAt, 3)) {
        return false;
      }

      return true;
    });
  }

  function hasActivePickerFilters() {
    const p = state.picker;
    return p.scenes.size > 0 || p.cuisine !== "all" || p.budget !== "all" || p.statusScope !== "playable";
  }

  function cancelSlotRoll() {
    if (state.picker.rollTimer) {
      clearTimeout(state.picker.rollTimer);
      state.picker.rollTimer = null;
    }
    state.picker.isRolling = false;
  }

  /** 执行老虎机式减速滚动并揭晓一家店铺 */
  function startSlotRoll() {
    if (state.picker.isRolling) return;
    const candidates = getPickerCandidates();
    if (candidates.length === 0) {
      state.picker.resultId = null;
      renderSlotStage();
      return;
    }

    // 优先抽取本轮未出现过的候选，避免连续抽到同一家
    const currentId = state.picker.resultId;
    let pool = candidates.filter((item) => !state.picker.sessionSeenIds.has(item.id));
    if (pool.length === 0) {
      state.picker.sessionSeenIds.clear();
      pool = candidates.length > 1 ? candidates.filter((item) => item.id !== currentId) : candidates;
    }

    const winner = pool[Math.floor(Math.random() * pool.length)];
    state.picker.sessionSeenIds.add(winner.id);
    state.picker.resultCheckedInJustNow = false;

    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReducedMotion) {
      state.picker.resultId = winner.id;
      renderSlotStage();
      return;
    }

    state.picker.isRolling = true;
    const intervals = candidates.length === 1
      ? [70, 95, 130, 175]
      : [45, 50, 55, 62, 70, 80, 92, 108, 126, 148, 175, 210];

    let step = 0;

    function tick() {
      if (!state.picker.isRolling) return;

      if (step < intervals.length) {
        const preview = candidates[(step + Math.floor(Math.random() * candidates.length)) % candidates.length];
        renderSlotRollingFrame(preview);
        const delay = intervals[step];
        step += 1;
        state.picker.rollTimer = setTimeout(tick, delay);
      } else {
        state.picker.isRolling = false;
        state.picker.rollTimer = null;
        state.picker.resultId = winner.id;
        renderSlotStage();
      }
    }

    tick();
  }

  function renderSlotRollingFrame(item) {
    const icon = CUISINE_ICON_MAP[item.cuisine] || "🍽️";
    const metaParts = [item.cuisine];
    if (item.budget) metaParts.push(`人均 ¥${item.budget}`);
    if (item.location) metaParts.push(item.location);

    dom.slotStage.innerHTML = `
      <div class="slot-rolling">
        <span class="slot-rolling-label">正在为你挑选今日好味…</span>
        <div class="slot-window">
          <div class="slot-reel-item">
            <span class="slot-reel-icon" aria-hidden="true">${icon}</span>
            <span class="slot-reel-name">${escapeHtml(item.name)}</span>
            <span class="slot-reel-meta">${escapeHtml(metaParts.join(" · "))}</span>
          </div>
        </div>
        <button type="button" class="btn btn-primary btn-lg" disabled>挑选中…</button>
      </div>
    `;
  }

  /** 渲染老虎机舞台（待抽 / 揭晓结果 / 空候选态） */
  function renderSlotStage() {
    if (state.picker.isRolling) return;

    const candidates = getPickerCandidates();
    const candidatesIgnoringRecent = getPickerCandidates(true);
    const hiddenByRecentCount = Math.max(0, candidatesIgnoringRecent.length - candidates.length);
    const playableTotal = store.items.filter((i) => i.status !== "avoid").length;

    // 更新顶部候选统计文案
    if (playableTotal === 0) {
      dom.pickerPoolSummary.textContent = "目前还没有可抽选的美食，先点击右下角「记一家」吧";
    } else if (hiddenByRecentCount > 0) {
      dom.pickerPoolSummary.textContent = `当前条件匹配 ${candidates.length} 家（已避开近 3 天吃过的 ${hiddenByRecentCount} 家）`;
    } else {
      dom.pickerPoolSummary.textContent = `当前条件匹配 ${candidates.length} 家可吃美食`;
    }

    // 控制重置筛选按钮显示
    dom.pickerResetBtn.classList.toggle("is-hidden", !hasActivePickerFilters());

    // 更新今日已定横幅
    const todayStr = getLocalDateStr(0);
    if (store.todayDecision && store.todayDecision.date === todayStr) {
      dom.todayPickedBanner.textContent = `今日已定 · ${store.todayDecision.name}`;
      dom.todayPickedBanner.classList.remove("is-hidden");
    } else {
      dom.todayPickedBanner.classList.add("is-hidden");
    }

    // 优先展示已揭晓的结果卡片（若该店铺仍在库中且不是避雷）
    const activeResult = state.picker.resultId
      ? store.items.find((i) => i.id === state.picker.resultId && i.status !== "avoid")
      : null;

    if (activeResult) {
      const icon = CUISINE_ICON_MAP[activeResult.cuisine] || "🍽️";
      const statusInfo = STATUS_META[activeResult.status];
      const budgetHtml = activeResult.budget
        ? `<span class="budget-text">人均 ¥${activeResult.budget}</span>`
        : "<span>人均未填</span>";
      const locationHtml = activeResult.location
        ? `<span class="meta-dot">·</span><span>${escapeHtml(activeResult.location)}</span>`
        : "";
      const scenesHtml = activeResult.scenes.length
        ? `<div class="tag-row">${activeResult.scenes.map((s) => `<span class="mini-tag">${escapeHtml(s)}</span>`).join("")}</div>`
        : "";
      const dishesHtml = activeResult.dishes.length
        ? `<div class="dishes-block"><span class="dishes-label">必点</span>${activeResult.dishes
            .map((d) => `<span class="dish-pill">${escapeHtml(d)}</span>`)
            .join("")}</div>`
        : "";
      const noteHtml = activeResult.note
        ? `<p class="note-callout">${escapeHtml(activeResult.note)}</p>`
        : "";
      const photoHtml = renderFoodPhotoHtml(activeResult);
      const sourceLinkHtml = renderSourceLinkHtml(activeResult);
      const visitText =
        activeResult.visitCount > 0
          ? `已吃过 ${activeResult.visitCount} 次${activeResult.lastEatenAt ? ` · ${formatLastEaten(activeResult.lastEatenAt)}` : ""}`
          : "还没去过，趁今天去拔草吧";

      const onlyOneNote = candidates.length <= 1 ? " · 当前条件仅此一家" : "";
      const checkInBtnLabel = state.picker.resultCheckedInJustNow ? "今日已打卡 ✓" : "就吃这家（打卡）";

      dom.slotStage.innerHTML = `
        <div class="slot-result">
          <div class="result-kicker-row">
            <span class="result-kicker">✨ 今日推荐揭晓${onlyOneNote}</span>
            <button type="button" class="text-link-btn" data-picker-edit="${escapeHtml(activeResult.id)}">编辑信息</button>
          </div>

          <div class="result-header">
            <div class="cuisine-avatar" aria-hidden="true">${icon}</div>
            <div class="result-title-group">
              <div class="result-title-line">
                <h3 class="result-name">${escapeHtml(activeResult.name)}</h3>
                <span class="status-badge ${statusInfo.cls}">${statusInfo.label}</span>
              </div>
              <div class="meta-inline-row">
                ${renderStarsHtml(activeResult.rating)}
                <span class="meta-dot">·</span>
                <span>${escapeHtml(activeResult.cuisine)}</span>
                <span class="meta-dot">·</span>
                ${budgetHtml}
                ${locationHtml}
              </div>
            </div>
          </div>

          ${photoHtml}
          ${scenesHtml}
          ${dishesHtml}
          ${noteHtml}
          ${sourceLinkHtml}

          <div class="result-footer">
            <span class="visit-stat">${escapeHtml(visitText)}</span>
            <div class="result-actions">
              <button type="button" class="btn btn-secondary" id="slot-reroll-btn" ${candidates.length === 0 ? "disabled" : ""}>
                换一家
              </button>
              <button type="button" class="btn btn-primary" id="slot-checkin-btn" data-checkin-id="${escapeHtml(activeResult.id)}">
                ${checkInBtnLabel}
              </button>
            </div>
          </div>
        </div>
      `;
      return;
    }

    // 空候选态处理
    if (candidates.length === 0) {
      let emptyTitle = "当前条件下没有可选的店";
      let emptySub = "可以放宽筛选条件，或添加一家新店到攻略库。";
      let extraActionHtml = "";

      if (playableTotal === 0) {
        emptyTitle = "你的食单还是空的";
        emptySub = "先记下几家想吃的餐厅或常点外卖，就能帮你决定今天吃什么。";
        extraActionHtml = `<button type="button" class="btn btn-primary" id="slot-add-first-btn">+ 记下第一家</button>`;
      } else if (hiddenByRecentCount > 0) {
        emptyTitle = `符合条件的 ${hiddenByRecentCount} 家最近 3 天都吃过啦`;
        emptySub = "想重温熟店的话，可以临时关闭「避开近 3 天吃过的」开关。";
        extraActionHtml = `<button type="button" class="btn btn-primary" id="slot-include-recent-btn">包含近 3 天吃过的</button>`;
      }

      const resetHtml = hasActivePickerFilters()
        ? `<button type="button" class="btn btn-secondary" id="slot-empty-reset-btn">重置筛选条件</button>`
        : "";

      dom.slotStage.innerHTML = `
        <div class="slot-empty">
          <div class="slot-emblem-row" aria-hidden="true">🍽️</div>
          <h3 class="slot-idle-title">${escapeHtml(emptyTitle)}</h3>
          <p class="slot-idle-sub">${escapeHtml(emptySub)}</p>
          <div class="slot-empty-actions">
            ${extraActionHtml}
            ${resetHtml}
          </div>
        </div>
      `;
      return;
    }

    // 待抽初始态
    const sampleIcons = Array.from(new Set(candidates.map((c) => CUISINE_ICON_MAP[c.cuisine] || "🍽️"))).slice(0, 5);
    dom.slotStage.innerHTML = `
      <div class="slot-idle">
        <div class="slot-emblem-row" aria-hidden="true">${sampleIcons.join(" ")}</div>
        <h3 class="slot-idle-title">今天吃点什么好？</h3>
        <p class="slot-idle-sub">
          已为你准备好 <strong>${candidates.length}</strong> 家候选好味道，点一下交给命运揭晓。
        </p>
        <button type="button" class="btn btn-primary btn-lg" id="slot-start-btn">
          帮我挑一家
        </button>
      </div>
    `;
  }

  /* ========================================================================
     9. 打卡与状态联动处理
     ======================================================================== */
  function handleCheckIn(id, fromPicker = false) {
    const item = store.items.find((i) => i.id === id);
    if (!item) return;

    const wasWishlist = item.status === "wishlist";
    const todayStr = getLocalDateStr(0);

    item.visitCount = (item.visitCount || 0) + 1;
    item.lastEatenAt = todayStr;
    item.updatedAt = Date.now();

    store.todayDecision = {
      date: todayStr,
      id: item.id,
      name: item.name
    };

    if (fromPicker) {
      state.picker.resultCheckedInJustNow = true;
    }

    saveStore(store);
    renderAll();
    CloudSync.upsertItems(item);
    CloudSync.saveTodayDecision(store.todayDecision);

    if (wasWishlist) {
      showToast(`已打卡「${item.name}」！好吃的话要顺手转为「常去」吗？`, {
        actionLabel: "转为常去",
        onAction: () => {
          const target = store.items.find((i) => i.id === id);
          if (!target) return;
          target.status = "favorite";
          target.updatedAt = Date.now();
          saveStore(store);
          renderAll();
          CloudSync.upsertItems(target);
          showToast(`「${target.name}」已转为「常去」✓`);
        }
      });
    } else {
      showToast(`已打卡「${item.name}」，第 ${item.visitCount} 次光顾，祝用餐愉快！`);
    }
  }

  /* ========================================================================
     10. 视图二：美食攻略库渲染与筛选排序
     ======================================================================== */
  function getFilteredLibraryItems() {
    const { query, status, cuisine, sort } = state.library;
    const kw = query.trim().toLowerCase();

    const list = store.items.filter((item) => {
      if (status !== "all" && item.status !== status) return false;
      if (cuisine !== "all" && item.cuisine !== cuisine) return false;

      if (kw) {
        const haystack = [
          item.name,
          item.cuisine,
          item.location,
          item.note,
          ...item.dishes,
          ...item.scenes
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(kw)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sort === "rating") {
        return (b.rating || 0) - (a.rating || 0) || b.updatedAt - a.updatedAt;
      }
      if (sort === "visits") {
        return (b.visitCount || 0) - (a.visitCount || 0) || b.updatedAt - a.updatedAt;
      }
      if (sort === "budget_asc") {
        const ba = a.budget ?? Number.MAX_SAFE_INTEGER;
        const bb = b.budget ?? Number.MAX_SAFE_INTEGER;
        return ba - bb || b.updatedAt - a.updatedAt;
      }
      return b.updatedAt - a.updatedAt;
    });

    return list;
  }

  function renderLibraryStatusTabs() {
    const counts = {
      all: store.items.length,
      wishlist: store.items.filter((i) => i.status === "wishlist").length,
      favorite: store.items.filter((i) => i.status === "favorite").length,
      avoid: store.items.filter((i) => i.status === "avoid").length
    };

    const tabs = [
      { key: "all", label: "全部" },
      { key: "wishlist", label: "种草" },
      { key: "favorite", label: "常去" },
      { key: "avoid", label: "避雷" }
    ];

    dom.libraryStatusTabs.innerHTML = tabs
      .map((tab) => {
        const active = state.library.status === tab.key ? "is-active" : "";
        return `
          <button type="button" class="status-tab ${active}" data-lib-status="${tab.key}" role="tab" aria-selected="${state.library.status === tab.key}">
            <span>${tab.label}</span>
            <span class="status-tab-count">${counts[tab.key]}</span>
          </button>
        `;
      })
      .join("");
  }

  function renderLibrary() {
    renderLibraryStatusTabs();

    // 更新示例提示条
    const sampleCount = store.items.filter((i) => i.isSample).length;
    if (sampleCount > 0) {
      dom.sampleBannerCopy.textContent = `当前包含 ${sampleCount} 条内置示例美食，熟悉后可一键清空（不影响你的自建记录）`;
      dom.sampleBanner.classList.remove("is-hidden");
    } else {
      dom.sampleBanner.classList.add("is-hidden");
    }

    // 搜索清空按钮显隐
    dom.librarySearchClear.classList.toggle("is-hidden", !state.library.query.trim());

    const items = getFilteredLibraryItems();

    if (items.length === 0) {
      const hasFilter =
        state.library.query.trim() !== "" ||
        state.library.status !== "all" ||
        state.library.cuisine !== "all";

      dom.libraryGrid.innerHTML = `
        <div class="library-empty">
          <div class="library-empty-icon" aria-hidden="true">${hasFilter ? "🔍" : "📖"}</div>
          <h3>${hasFilter ? "没有找到匹配的美食记录" : "攻略库还是空的"}</h3>
          <p>${hasFilter ? "换个关键词或放宽筛选条件试试看" : "点一下右下角的「+ 记一家」，开始记录你的私藏美味"}</p>
          ${
            hasFilter
              ? '<button type="button" class="btn btn-secondary btn-sm" id="lib-reset-filter-btn">清空筛选条件</button>'
              : '<button type="button" class="btn btn-primary btn-sm" id="lib-add-first-btn">+ 记下第一家</button>'
          }
        </div>
      `;
      return;
    }

    dom.libraryGrid.innerHTML = items
      .map((item) => {
        const icon = CUISINE_ICON_MAP[item.cuisine] || "🍽️";
        const statusInfo = STATUS_META[item.status];
        const avoidCls = item.status === "avoid" ? "is-avoid" : "";
        const sampleTag = item.isSample ? '<span class="sample-tag">示例</span>' : "";
        const budgetText = item.budget ? `<span class="budget-text">人均 ¥${item.budget}</span>` : "<span>人均未填</span>";
        const locHtml = item.location
          ? `<span class="meta-dot">·</span><span>${escapeHtml(item.location)}</span>`
          : "";

        const scenesHtml = item.scenes.length
          ? `<div class="tag-row">${item.scenes.map((s) => `<span class="mini-tag">${escapeHtml(s)}</span>`).join("")}</div>`
          : "";

        const dishesHtml = item.dishes.length
          ? `<div class="dishes-block"><span class="dishes-label">必点</span>${item.dishes
              .map((d) => `<span class="dish-pill">${escapeHtml(d)}</span>`)
              .join("")}</div>`
          : "";

        const noteHtml = item.note ? `<p class="card-note">${escapeHtml(item.note)}</p>` : "";
        const photoHtml = renderFoodPhotoHtml(item);
        const sourceLinkHtml = renderSourceLinkHtml(item);

        let visitMeta = "未打卡";
        if (item.status === "avoid") {
          visitMeta = "抽签时自动排除";
        } else if (item.visitCount > 0) {
          const lastText = item.lastEatenAt ? ` · ${formatLastEaten(item.lastEatenAt)}` : "";
          visitMeta = `吃过 ${item.visitCount} 次${lastText}`;
        }

        const checkInBtnHtml =
          item.status !== "avoid"
            ? `<button type="button" class="card-action-btn is-checkin" data-card-checkin="${escapeHtml(item.id)}">打卡</button>`
            : "";

        return `
          <article class="food-card ${avoidCls}">
            <div class="card-head">
              <div class="cuisine-avatar cuisine-avatar-sm" aria-hidden="true">${icon}</div>
              <div class="card-title-wrap">
                <div class="card-title-top">
                  <h3 class="card-name">${escapeHtml(item.name)}${sampleTag}</h3>
                  <span class="status-badge ${statusInfo.cls}">${statusInfo.label}</span>
                </div>
                <div class="meta-inline-row">
                  ${renderStarsHtml(item.rating)}
                  <span class="meta-dot">·</span>
                  ${budgetText}
                  ${locHtml}
                </div>
              </div>
            </div>

            ${photoHtml}
            ${scenesHtml}
            ${dishesHtml}
            ${noteHtml}
            ${sourceLinkHtml}

            <div class="card-footer">
              <span class="card-visit-meta">${escapeHtml(visitMeta)}</span>
              <div class="card-actions">
                ${checkInBtnHtml}
                <button type="button" class="card-action-btn" data-card-edit="${escapeHtml(item.id)}">编辑</button>
                <button type="button" class="card-action-btn is-delete" data-card-delete="${escapeHtml(item.id)}">删除</button>
              </div>
            </div>
          </article>
        `;
      })
      .join("");
  }

  /* ========================================================================
     11. 新增 / 编辑抽屉表单逻辑
     ======================================================================== */
  function renderEditorCuisineGrid() {
    dom.fieldCuisineGrid.innerHTML = CUISINES.map((c) => {
      const active = state.editor.cuisine === c.name ? "is-active" : "";
      return `
        <button type="button" class="cuisine-option ${active}" data-cuisine-opt="${escapeHtml(c.name)}" role="radio" aria-checked="${state.editor.cuisine === c.name}">
          <span class="cuisine-option-icon" aria-hidden="true">${c.icon}</span>
          <span>${escapeHtml(c.name)}</span>
        </button>
      `;
    }).join("");
  }

  function renderEditorScenes() {
    dom.fieldScenesWrap.innerHTML = SCENES.map((scene) => {
      const active = state.editor.scenes.has(scene) ? "is-active" : "";
      return `<button type="button" class="chip-btn ${active}" data-editor-scene="${escapeHtml(scene)}" aria-pressed="${state.editor.scenes.has(scene)}">${escapeHtml(scene)}</button>`;
    }).join("");
  }

  function renderEditorStars() {
    const rating = state.editor.rating;
    dom.ratingTextHint.textContent = rating > 0 ? `${rating} 星（再点可清除）` : "未评分";
    dom.fieldRatingPicker.querySelectorAll(".star-btn").forEach((btn) => {
      const star = Number(btn.dataset.star);
      btn.classList.toggle("is-filled", star <= rating);
    });
  }

  function renderEditorStatusButtons() {
    dom.fieldStatusGroup.querySelectorAll(".seg-btn").forEach((btn) => {
      const isMatch = btn.dataset.status === state.editor.status;
      btn.classList.toggle("is-active", isMatch);
      btn.setAttribute("aria-checked", String(isMatch));
    });
  }

  function renderDishesPreview() {
    const dishes = parseDishesInput(dom.fieldDishes.value);
    if (dishes.length === 0) {
      dom.fieldDishesPreview.innerHTML = "";
      return;
    }
    dom.fieldDishesPreview.innerHTML = dishes
      .map((d) => `<span class="dish-pill">${escapeHtml(d)}</span>`)
      .join("");
  }

  function setImportStatus(text, tone = "ok") {
    if (!dom.importParseStatus) return;
    if (!text) {
      dom.importParseStatus.textContent = "";
      dom.importParseStatus.classList.add("is-hidden");
      dom.importParseStatus.classList.remove("is-warn", "is-error");
      return;
    }
    dom.importParseStatus.textContent = text;
    dom.importParseStatus.classList.remove("is-hidden", "is-warn", "is-error");
    if (tone === "warn") dom.importParseStatus.classList.add("is-warn");
    if (tone === "error") dom.importParseStatus.classList.add("is-error");
  }

  /** 本地离线/兜底分享文案解析器（与云函数字段完全对齐） */
  function localParseShareText(rawText) {
    const text = String(rawText || "").trim();
    const urlMatch = text.match(/https?:\/\/[^\s"'<>，。！？；）】》\u4e00-\u9fa5]+/i);
    const sourceUrl = urlMatch ? sanitizeHttpUrl(urlMatch[0].replace(/[.,;:!?)\]}'"]+$/, "")) : "";
    const sourcePlatform = detectSourcePlatform(text, sourceUrl);

    const platformNoise = new Set(["小红书", "美团", "美团外卖", "大众点评", "高德地图", "小黑盒", "抖音", "微信", "链接"]);
    let name = "";
    for (const m of text.matchAll(/[【「]([^】」]{2,40})[】」]/g)) {
      if (m[1] && !platformNoise.has(m[1].trim())) {
        name = m[1].trim().slice(0, 40);
        break;
      }
    }

    const cleaned = text
      .replace(/https?:\/\/[^\s"'<>，。！？；）】》\u4e00-\u9fa5]+/gi, "")
      .replace(/复制本条信息[，,]?打开【?小红书】?App查看精彩内容[!！。]?/gi, "")
      .replace(/我在高德地图发现了/g, "")
      .replace(/点击查看[：:]?/g, "")
      .replace(/^\s*\d{1,3}\s+(?=[\u4e00-\u9fa5A-Za-z【「])/, "")
      .replace(/\s+/g, " ")
      .trim();

    if (!name && cleaned) {
      name = (cleaned.split(/[。\n！？!?]|位于|人均|地址/)[0] || cleaned).trim().slice(0, 40);
    }

    const budgetMatch = text.match(/人均\s*[￥¥]?\s*(\d{1,4})/) || text.match(/[￥¥]\s*(\d{1,4})\s*[/／]\s*人/);
    const budget = budgetMatch ? Math.min(9999, parseInt(budgetMatch[1], 10)) : null;

    const ratingMatch = text.match(/([1-5](?:\.\d)?)\s*分/);
    const rating = ratingMatch ? Math.max(0, Math.min(5, Math.round(parseFloat(ratingMatch[1])))) : 0;

    const locMatch = text.match(/(?:位于|地址|坐标)[：:\s]*([^，,。\n!！?？http]{2,36})/) || text.match(/[（(]([^（）()]{2,18}(?:店|分店|广场|商圈|商场|中心|路|街))[）)]/);
    const location = locMatch ? locMatch[1].trim().slice(0, 40) : "";

    let cuisine = "其他风味";
    const cuisineRules = [
      ["火锅烤肉", /(火锅|牛肉锅|潮汕牛肉|烤肉|烧肉|寿喜烧|串串|麻辣烫|铜锅|涮肉|烤鱼)/i],
      ["面食粉面", /(拌面|拉面|面馆|面条|粉面|米粉|米线|螺蛳粉|河粉|肠粉|饺子|馄饨|生煎|小笼包|锅贴)/i],
      ["日韩料理", /(日料|寿司|刺身|居酒屋|日式|咖喱|炸猪排|鳗鱼|韩料|部队锅|石锅拌饭)/i],
      ["西餐轻食", /(西餐|牛排|披萨|意面|汉堡|轻食|沙拉|brunch|法餐|bistro|贝果|三明治)/i],
      ["小吃快餐", /(烧烤|烤串|炸鸡|小吃|夜市|卤味|煎饼|麻辣拌|盖饭|煲仔饭|快餐|肉夹馍)/i],
      ["饮品甜点", /(奶茶|咖啡|coffee|甜品|甜点|蛋糕|面包|烘焙|gelato|冰淇淋|糖水|茶饮|可颂)/i],
      ["中餐炒菜", /(川菜|粤菜|湘菜|本帮|炒菜|小馆|砂锅|酸菜鱼|小龙虾|早茶|茶餐厅|大排档|私房菜|家常菜)/i]
    ];
    for (const [c, re] of cuisineRules) {
      if (re.test(text)) {
        cuisine = c;
        break;
      }
    }

    const scenes = [];
    if (/(早餐|早点|早茶|肠粉|煎饼)/i.test(text)) scenes.push("早餐");
    if (/(午餐|午饭|工作日|工作餐)/i.test(text)) scenes.push("午餐");
    if (/(晚餐|晚饭|正餐)/i.test(text)) scenes.push("晚餐");
    if (/(宵夜|夜宵|深夜|夜市|烤串|烧烤)/i.test(text)) scenes.push("宵夜");
    if (/(一人食|独自|单人|轻食|拌面)/i.test(text)) scenes.push("一人食");
    if (/(聚餐|朋友|请客|火锅|烤肉)/i.test(text)) scenes.push("聚餐");
    if (/(外卖|配送)/i.test(text)) scenes.push("外卖");
    if (/(堂食|探店|到店|高德)/i.test(text) || scenes.length === 0) scenes.push("堂食");

    const dishes = [];
    const dishMatch = text.match(/(?:必点|招牌|推荐菜|强推)[：:\s]*([^。\n!！?？http]{2,60})/);
    if (dishMatch && dishMatch[1]) {
      dishes.push(...parseDishesInput(dishMatch[1]));
    }

    return {
      ok: true,
      parseQuality: name ? "text_only" : "url_only",
      fetchBlocked: false,
      data: {
        name,
        cuisine,
        scenes: Array.from(new Set(scenes)),
        budget,
        location,
        status: "wishlist",
        rating,
        dishes: dishes.slice(0, 6),
        note: cleaned === name ? "" : cleaned.slice(0, 160),
        sourceUrl,
        sourcePlatform
      }
    };
  }

  /** 将解析出的美食数据预填进表单 */
  function applyParsedDataToEditor(result) {
    const d = result && result.data ? result.data : null;
    if (!d) return;

    if (d.name) {
      dom.fieldName.value = d.name;
      dom.fieldNameError.classList.add("is-hidden");
    }
    state.editor.status = STATUS_META[d.status] ? d.status : "wishlist";
    state.editor.rating = Number.isFinite(Number(d.rating)) ? Number(d.rating) : 0;
    state.editor.cuisine = CUISINE_ICON_MAP[d.cuisine] ? d.cuisine : "其他风味";
    state.editor.scenes = new Set(Array.isArray(d.scenes) && d.scenes.length ? d.scenes.filter((s) => SCENES.includes(s)) : ["堂食"]);

    dom.fieldBudget.value = d.budget ?? "";
    dom.fieldLocation.value = d.location || "";
    dom.fieldDishes.value = Array.isArray(d.dishes) ? d.dishes.join("、") : "";
    dom.fieldNote.value = d.note || "";
    dom.fieldSourceUrl.value = d.sourceUrl || "";
    dom.fieldSourcePlatform.value = d.sourcePlatform || "";

    renderEditorStatusButtons();
    renderEditorStars();
    renderEditorCuisineGrid();
    renderEditorScenes();
    renderDishesPreview();

    const platformTag = d.sourcePlatform ? `「${d.sourcePlatform}」` : "";
    if (d.name) {
      setImportStatus(`✓ 已从${platformTag}自动识别并预填，确认或微调后点「保存收藏」即可`, "ok");
    } else if (d.sourceUrl) {
      setImportStatus(`已保留${platformTag}原链接（该平台限制直接读取详情），请顺手补一下店名即可保存`, "warn");
      dom.fieldName.focus();
    } else {
      setImportStatus("未检测到有效链接或店名，请检查粘贴内容或手动填写", "warn");
    }
  }

  /** 调用云端 parse-food-link 识别链接/分享文案（离线自动回退本地解析） */
  async function runSmartLinkParse(explicitText = null) {
    const rawText = (explicitText !== null ? explicitText : dom.importRawInput.value).trim();
    if (!rawText) {
      setImportStatus("请先粘贴美团、小红书、高德地图或小黑盒的分享链接/文案", "error");
      dom.importRawInput.focus();
      return;
    }

    if (explicitText !== null) {
      dom.importRawInput.value = rawText;
    }

    dom.importParseBtn.disabled = true;
    dom.importParseBtn.textContent = "识别中…";
    setImportStatus("正在跟踪短链并提取店铺信息…", "warn");

    try {
      let result = null;
      if (navigator.onLine) {
        try {
          const resp = await fetch(`${SUPABASE_CONFIG.url}/functions/v1/parse-food-link`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              apikey: SUPABASE_CONFIG.publishableKey
            },
            body: JSON.stringify({ rawText })
          });
          if (resp.ok) {
            result = await resp.json();
          }
        } catch (err) {
          console.warn("云端链接解析失败，切换至本地解析：", err);
        }
      }

      if (!result || !result.ok) {
        result = localParseShareText(rawText);
      }
      applyParsedDataToEditor(result);
    } finally {
      dom.importParseBtn.disabled = false;
      dom.importParseBtn.textContent = "智能识别";
    }
  }

  /** 尝试一键读取剪贴板并自动触发识别 */
  async function readClipboardAndParse(openModalFirst = false) {
    if (openModalFirst) {
      openEditorModal(null, { focusImport: true });
    }

    if (!navigator.clipboard || typeof navigator.clipboard.readText !== "function") {
      setImportStatus("当前浏览器不支持自动读剪贴板，请直接长按上方输入框粘贴后点「智能识别」", "warn");
      dom.importRawInput.focus();
      return;
    }

    try {
      const clipText = (await navigator.clipboard.readText()).trim();
      if (!clipText) {
        setImportStatus("剪贴板目前是空的，请先去美团/小红书/高德复制分享链接再来粘贴", "warn");
        dom.importRawInput.focus();
        return;
      }
      await runSmartLinkParse(clipText);
    } catch (_) {
      setImportStatus("请直接长按上方输入框粘贴链接，然后点「智能识别」", "warn");
      dom.importRawInput.focus();
    }
  }

  function renderEditorPhotoPreview() {
    const url = sanitizeHttpUrl(dom.fieldPhotoUrl ? dom.fieldPhotoUrl.value : "");
    if (!dom.editorPhotoPreviewWrap || !dom.editorPhotoPreviewImg) return;
    if (url) {
      dom.editorPhotoPreviewImg.src = url;
      dom.editorPhotoPreviewWrap.classList.remove("is-hidden");
    } else {
      dom.editorPhotoPreviewImg.removeAttribute("src");
      dom.editorPhotoPreviewWrap.classList.add("is-hidden");
    }
  }

  /** 将用户拍摄/选择的图片端侧压缩为最大 1080px JPEG（约 80-160KB） */
  function compressImageFile(file, maxEdge = 1080, quality = 0.82) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("读取图片失败"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("图片解码失败，请换一张常见格式照片"));
        img.onload = () => {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (w > maxEdge || h > maxEdge) {
            const ratio = Math.min(maxEdge / w, maxEdge / h);
            w = Math.max(1, Math.round(w * ratio));
            h = Math.max(1, Math.round(h * ratio));
          }
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.fillStyle = "#FAF8F5";
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);

          const dataUrl = canvas.toDataURL("image/jpeg", quality);
          canvas.toBlob(
            (blob) => {
              if (!blob) {
                reject(new Error("图片压缩失败"));
                return;
              }
              resolve({ blob, dataUrl, width: w, height: h });
            },
            "image/jpeg",
            quality
          );
        };
        img.src = String(reader.result || "");
      };
      reader.readAsDataURL(file);
    });
  }

  /** 上传压缩后的图片到 Supabase Storage（food-photos 公共桶） */
  async function uploadFoodPhotoBlob(blob) {
    const objectPath = `photos/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.jpg`;
    const resp = await fetch(`${SUPABASE_CONFIG.url}/storage/v1/object/food-photos/${objectPath}`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_CONFIG.publishableKey,
        "Content-Type": "image/jpeg",
        "x-upsert": "true"
      },
      body: blob
    });
    if (!resp.ok) {
      throw new Error(`上传失败 (${resp.status})`);
    }
    return `${SUPABASE_CONFIG.url}/storage/v1/object/public/food-photos/${objectPath}`;
  }

  /* ========================================================================
     11.5 拍照识图快速打卡模块（摄像头/相册 + 智谱视觉 AI + 带图打卡）
     ======================================================================== */
  function openPhotoLightbox(url, caption = "") {
    const safeUrl = sanitizeHttpUrl(url);
    if (!safeUrl || !dom.photoLightbox) return;
    dom.lightboxImg.src = safeUrl;
    dom.lightboxCaption.textContent = caption;
    dom.photoLightbox.hidden = false;
    dom.photoLightbox.setAttribute("aria-hidden", "false");
    document.body.classList.add("modal-open");
  }

  function closePhotoLightbox() {
    if (!dom.photoLightbox) return;
    dom.photoLightbox.hidden = true;
    dom.photoLightbox.setAttribute("aria-hidden", "true");
    dom.lightboxImg.removeAttribute("src");
    if (dom.editorModal.hidden && dom.backupModal.hidden && dom.cameraModal.hidden) {
      document.body.classList.remove("modal-open");
    }
  }

  function resetCameraModalState() {
    state.camera.photoUrl = "";
    state.camera.aiResult = null;
    state.camera.uploading = false;
    state.camera.recognizing = false;

    if (dom.cameraCaptureInput) dom.cameraCaptureInput.value = "";
    if (dom.cameraGalleryInput) dom.cameraGalleryInput.value = "";
    if (dom.cameraManualSearch) dom.cameraManualSearch.value = "";
    if (dom.cameraIdleTip) dom.cameraIdleTip.classList.remove("is-hidden");
    if (dom.cameraPreviewBox) dom.cameraPreviewBox.classList.add("is-hidden");
    if (dom.cameraAiResult) {
      dom.cameraAiResult.innerHTML = "";
      dom.cameraAiResult.classList.add("is-hidden");
    }
    if (dom.cameraMatchesSection) dom.cameraMatchesSection.classList.add("is-hidden");
    if (dom.cameraManualSection) dom.cameraManualSection.classList.add("is-hidden");
    if (dom.cameraNewAction) dom.cameraNewAction.classList.add("is-hidden");
  }

  function openCameraModal() {
    resetCameraModalState();
    dom.cameraModal.hidden = false;
    dom.cameraModal.setAttribute("aria-hidden", "false");
    document.body.classList.add("modal-open");
  }

  function closeCameraModal() {
    dom.cameraModal.hidden = true;
    dom.cameraModal.setAttribute("aria-hidden", "true");
    document.body.classList.remove("modal-open");
  }

  function renderCameraMatchRows(container, items) {
    if (!container) return;
    if (!items || items.length === 0) {
      container.innerHTML = '<p class="label-note" style="margin:4px 0;">未找到对应食单，可直接点下方「存为新店并带图打卡」</p>';
      return;
    }
    container.innerHTML = items
      .map((item) => {
        const icon = CUISINE_ICON_MAP[item.cuisine] || "🍽️";
        const sub = item.visitCount > 0 ? `${item.cuisine} · 吃过 ${item.visitCount} 次` : `${item.cuisine} · ${STATUS_META[item.status].label}`;
        return `
          <div class="camera-match-row">
            <div class="camera-match-info">
              <span class="camera-match-icon" aria-hidden="true">${icon}</span>
              <div class="camera-match-text">
                <div class="camera-match-name">${escapeHtml(item.name)}</div>
                <div class="camera-match-sub">${escapeHtml(sub)}</div>
              </div>
            </div>
            <button type="button" class="btn btn-primary btn-sm" data-camera-checkin="${escapeHtml(item.id)}">
              打卡并存图
            </button>
          </div>
        `;
      })
      .join("");
  }

  function renderCameraManualList() {
    if (!dom.cameraManualList) return;
    const kw = (dom.cameraManualSearch ? dom.cameraManualSearch.value : "").trim().toLowerCase();
    const matchedIdsSet = new Set((state.camera.aiResult && state.camera.aiResult.matchedIds) || []);
    const candidates = store.items
      .filter((item) => {
        if (item.status === "avoid") return false;
        if (!kw && matchedIdsSet.has(item.id)) return false;
        if (!kw) return true;
        const hay = [item.name, item.cuisine, ...item.dishes, item.note].join(" ").toLowerCase();
        return hay.includes(kw);
      })
      .slice(0, 6);
    renderCameraMatchRows(dom.cameraManualList, candidates);
  }

  function handleCameraCheckInWithPhoto(itemId) {
    const item = store.items.find((i) => i.id === itemId);
    if (!item) return;

    if (state.camera.photoUrl) {
      item.photoUrl = state.camera.photoUrl;
    }
    closeCameraModal();
    handleCheckIn(itemId, false);
  }

  function handleCameraSaveAsNew() {
    const ai = state.camera.aiResult;
    const photoUrl = state.camera.photoUrl;
    closeCameraModal();
    openEditorModal(null);

    state.editor.autoCheckInOnSave = true;
    dom.editorSubmitBtn.textContent = "保存并今日打卡";

    if (photoUrl) {
      dom.fieldPhotoUrl.value = photoUrl;
      renderEditorPhotoPreview();
    }

    if (ai) {
      if (ai.suggestedName) dom.fieldName.value = ai.suggestedName;
      state.editor.status = "favorite";
      state.editor.rating = 4;
      state.editor.cuisine = CUISINE_ICON_MAP[ai.cuisine] ? ai.cuisine : "其他风味";
      state.editor.scenes = new Set(Array.isArray(ai.scenes) && ai.scenes.length ? ai.scenes.filter((s) => SCENES.includes(s)) : ["堂食"]);
      dom.fieldDishes.value = Array.isArray(ai.dishes) ? ai.dishes.join("、") : "";
      dom.fieldNote.value = ai.note || "";

      renderEditorStatusButtons();
      renderEditorStars();
      renderEditorCuisineGrid();
      renderEditorScenes();
      renderDishesPreview();
    }
  }

  async function processCameraSelectedFile(file) {
    if (!file) return;
    dom.cameraIdleTip.classList.add("is-hidden");
    dom.cameraPreviewBox.classList.remove("is-hidden");
    dom.cameraAiResult.classList.add("is-hidden");
    dom.cameraMatchesSection.classList.add("is-hidden");
    dom.cameraManualSection.classList.remove("is-hidden");
    dom.cameraNewAction.classList.remove("is-hidden");

    dom.cameraUploadBadge.className = "camera-pill";
    dom.cameraUploadBadge.textContent = "正在压缩图片…";
    dom.cameraAiBadge.className = "camera-pill is-accent";
    dom.cameraAiBadge.textContent = "准备 AI 识图…";

    let compressed;
    try {
      compressed = await compressImageFile(file, 1080, 0.82);
      dom.cameraPreviewImg.src = compressed.dataUrl;
    } catch (err) {
      dom.cameraUploadBadge.className = "camera-pill is-warn";
      dom.cameraUploadBadge.textContent = err.message || "图片处理失败";
      return;
    }

    renderCameraManualList();

    // 并行执行：1) 上传到 Supabase Storage 存图；2) 调用智谱视觉云函数识别匹配
    state.camera.uploading = true;
    dom.cameraUploadBadge.textContent = "正在存图到云端…";
    const uploadPromise = uploadFoodPhotoBlob(compressed.blob)
      .then((publicUrl) => {
        state.camera.photoUrl = publicUrl;
        dom.cameraUploadBadge.className = "camera-pill is-ok";
        dom.cameraUploadBadge.textContent = "✓ 实拍图已上传云端";
      })
      .catch((err) => {
        console.warn("上传美食图片失败：", err);
        dom.cameraUploadBadge.className = "camera-pill is-warn";
        dom.cameraUploadBadge.textContent = "存图失败（仍可文字打卡）";
      })
      .finally(() => {
        state.camera.uploading = false;
      });

    state.camera.recognizing = true;
    dom.cameraAiBadge.textContent = "✨ 智谱 AI 识图中…";
    const catalogBrief = store.items
      .filter((i) => i.status !== "avoid")
      .slice(0, 80)
      .map((i) => ({
        id: i.id,
        name: i.name,
        cuisine: i.cuisine,
        dishes: i.dishes,
        status: i.status
      }));

    const aiPromise = fetch(`${SUPABASE_CONFIG.url}/functions/v1/recognize-food-photo`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: SUPABASE_CONFIG.publishableKey
      },
      body: JSON.stringify({
        imageBase64: compressed.dataUrl,
        catalog: catalogBrief
      })
    })
      .then((r) => r.json())
      .then((res) => {
        if (res && res.ok && res.data) {
          state.camera.aiResult = res.data;
          dom.cameraAiBadge.className = "camera-pill is-ok";
          dom.cameraAiBadge.textContent = "✓ AI 识别完成";

          const dishesHtml = res.data.dishes && res.data.dishes.length
            ? `<div class="dishes-block"><span class="dishes-label">识别菜品</span>${res.data.dishes
                .map((d) => `<span class="dish-pill">${escapeHtml(d)}</span>`)
                .join("")}</div>`
            : "";

          dom.cameraAiResult.innerHTML = `
            <div class="camera-ai-head">
              <span class="camera-ai-title">✨ ${escapeHtml(res.data.dishSummary || res.data.suggestedName)}</span>
              <span class="mini-tag">${CUISINE_ICON_MAP[res.data.cuisine] || "🍽️"} ${escapeHtml(res.data.cuisine)}</span>
            </div>
            ${dishesHtml}
            ${res.data.note ? `<p class="camera-ai-note">${escapeHtml(res.data.note)}</p>` : ""}
          `;
          dom.cameraAiResult.classList.remove("is-hidden");

          const matchedItems = (res.data.matchedIds || [])
            .map((id) => store.items.find((i) => i.id === id))
            .filter(Boolean);

          if (matchedItems.length > 0) {
            dom.cameraMatchesSection.classList.remove("is-hidden");
            renderCameraMatchRows(dom.cameraMatchesList, matchedItems);
          } else {
            dom.cameraMatchesSection.classList.add("is-hidden");
          }
          renderCameraManualList();
        } else {
          dom.cameraAiBadge.className = "camera-pill is-warn";
          dom.cameraAiBadge.textContent = res && res.code === "MISSING_API_KEY" ? "待配置智谱 Key" : "识图暂不可用";
          dom.cameraAiResult.innerHTML = `<p class="camera-ai-warn">${escapeHtml((res && res.error) || "暂无法自动识图，请直接从下方选择店铺完成带图打卡")}</p>`;
          dom.cameraAiResult.classList.remove("is-hidden");
        }
      })
      .catch((err) => {
        console.warn("调用识图云函数失败：", err);
        dom.cameraAiBadge.className = "camera-pill is-warn";
        dom.cameraAiBadge.textContent = "网络异常";
        dom.cameraAiResult.innerHTML = '<p class="camera-ai-warn">连接识图服务超时，请直接从下方手动选店完成带图打卡。</p>';
        dom.cameraAiResult.classList.remove("is-hidden");
      })
      .finally(() => {
        state.camera.recognizing = false;
      });

    await Promise.allSettled([uploadPromise, aiPromise]);
  }

  function openEditorModal(itemToEdit = null, options = {}) {
    dom.fieldNameError.classList.add("is-hidden");
    setImportStatus("");
    state.editor.autoCheckInOnSave = false;
    if (dom.importRawInput) dom.importRawInput.value = "";
    if (dom.editorPhotoStatus) dom.editorPhotoStatus.textContent = "";

    if (itemToEdit) {
      state.editor.mode = "edit";
      state.editor.editingId = itemToEdit.id;
      state.editor.status = itemToEdit.status;
      state.editor.rating = itemToEdit.rating || 0;
      state.editor.cuisine = itemToEdit.cuisine || CUISINES[0].name;
      state.editor.scenes = new Set(itemToEdit.scenes || []);

      dom.editorModalTitle.textContent = "编辑美食攻略";
      dom.editorSubmitBtn.textContent = "保存修改";
      if (dom.editorImportBox) dom.editorImportBox.classList.add("is-hidden");
      dom.fieldId.value = itemToEdit.id;
      dom.fieldName.value = itemToEdit.name;
      dom.fieldBudget.value = itemToEdit.budget ?? "";
      dom.fieldLocation.value = itemToEdit.location || "";
      dom.fieldDishes.value = (itemToEdit.dishes || []).join("、");
      dom.fieldNote.value = itemToEdit.note || "";
      dom.fieldSourceUrl.value = itemToEdit.sourceUrl || "";
      dom.fieldSourcePlatform.value = itemToEdit.sourcePlatform || "";
      if (dom.fieldPhotoUrl) dom.fieldPhotoUrl.value = itemToEdit.photoUrl || "";
    } else {
      state.editor.mode = "create";
      state.editor.editingId = null;
      state.editor.status = "wishlist";
      state.editor.rating = 4;
      state.editor.cuisine = CUISINES[0].name;
      state.editor.scenes = new Set(["午餐", "堂食"]);

      dom.editorModalTitle.textContent = "记下一家好味道";
      dom.editorSubmitBtn.textContent = "保存收藏";
      if (dom.editorImportBox) dom.editorImportBox.classList.remove("is-hidden");
      dom.fieldId.value = "";
      dom.fieldName.value = "";
      dom.fieldBudget.value = "";
      dom.fieldLocation.value = "";
      dom.fieldDishes.value = "";
      dom.fieldNote.value = "";
      dom.fieldSourceUrl.value = "";
      dom.fieldSourcePlatform.value = "";
      if (dom.fieldPhotoUrl) dom.fieldPhotoUrl.value = "";
    }

    renderEditorStatusButtons();
    renderEditorStars();
    renderEditorCuisineGrid();
    renderEditorScenes();
    renderDishesPreview();
    renderEditorPhotoPreview();

    dom.editorModal.hidden = false;
    dom.editorModal.setAttribute("aria-hidden", "false");
    document.body.classList.add("modal-open");

    setTimeout(() => {
      if (options.focusImport && dom.importRawInput) {
        dom.importRawInput.focus();
      } else {
        dom.fieldName.focus();
      }
    }, 60);
  }

  function closeEditorModal() {
    dom.editorModal.hidden = true;
    dom.editorModal.setAttribute("aria-hidden", "true");
    document.body.classList.remove("modal-open");
  }

  function handleFormSubmit(event) {
    event.preventDefault();
    const name = dom.fieldName.value.trim();
    if (!name) {
      dom.fieldNameError.classList.remove("is-hidden");
      dom.fieldName.focus();
      return;
    }
    dom.fieldNameError.classList.add("is-hidden");

    const budgetRaw = dom.fieldBudget.value.trim();
    const budgetNum = budgetRaw ? Math.round(Number(budgetRaw)) : null;
    const budget = budgetNum && budgetNum > 0 ? Math.min(9999, budgetNum) : null;
    const now = Date.now();

    const sourceUrl = sanitizeHttpUrl(dom.fieldSourceUrl.value);
    const sourcePlatform = sourceUrl
      ? (dom.fieldSourcePlatform.value.trim() || detectSourcePlatform("", sourceUrl))
      : "";
    const photoUrl = sanitizeHttpUrl(dom.fieldPhotoUrl ? dom.fieldPhotoUrl.value : "");

    const payload = {
      name: name.slice(0, 40),
      cuisine: state.editor.cuisine,
      scenes: Array.from(state.editor.scenes),
      budget,
      location: dom.fieldLocation.value.trim().slice(0, 40),
      status: state.editor.status,
      rating: state.editor.rating,
      dishes: parseDishesInput(dom.fieldDishes.value),
      note: dom.fieldNote.value.trim().slice(0, 200),
      sourceUrl,
      sourcePlatform,
      photoUrl,
      updatedAt: now
    };

    if (state.editor.mode === "edit" && state.editor.editingId) {
      const target = store.items.find((i) => i.id === state.editor.editingId);
      if (target) {
        Object.assign(target, payload);
        // 用户编辑过的示例条目视为已转化为自建数据
        target.isSample = false;
        // 若改为避雷且正在抽签舞台展示，清空舞台结果
        if (target.status === "avoid" && state.picker.resultId === target.id) {
          state.picker.resultId = null;
        }
        saveStore(store);
        closeEditorModal();
        renderAll();
        CloudSync.upsertItems(target);
        showToast(`已更新「${target.name}」`);
      }
    } else {
      const shouldAutoCheckIn = Boolean(state.editor.autoCheckInOnSave);
      const todayStr = getLocalDateStr(0);
      const newItem = {
        id: generateId(),
        ...payload,
        visitCount: shouldAutoCheckIn ? 1 : 0,
        lastEatenAt: shouldAutoCheckIn ? todayStr : null,
        isSample: false,
        createdAt: now
      };
      store.items.unshift(newItem);
      if (shouldAutoCheckIn) {
        store.todayDecision = { date: todayStr, id: newItem.id, name: newItem.name };
      }
      saveStore(store);
      closeEditorModal();
      renderAll();
      CloudSync.upsertItems(newItem);
      if (shouldAutoCheckIn) {
        CloudSync.saveTodayDecision(store.todayDecision);
        showToast(`已收藏并完成今日打卡「${newItem.name}」🎉`);
      } else {
        showToast(`已收藏「${newItem.name}」✨`);
      }
    }
  }

  /* ========================================================================
     12. 删除（支持撤销）与示例清理、JSON 备份恢复
     ======================================================================== */
  function handleDeleteItem(id) {
    const index = store.items.findIndex((i) => i.id === id);
    if (index === -1) return;
    const [removed] = store.items.splice(index, 1);

    if (state.picker.resultId === id) {
      state.picker.resultId = null;
    }

    saveStore(store);
    renderAll();
    CloudSync.deleteItemById(id);

    showToast(`已删除「${removed.name}」`, {
      actionLabel: "撤销",
      onAction: () => {
        removed.updatedAt = Date.now();
        store.items.splice(Math.min(index, store.items.length), 0, removed);
        saveStore(store);
        renderAll();
        CloudSync.upsertItems(removed);
        showToast(`已恢复「${removed.name}」`);
      }
    });
  }

  function clearSampleItems() {
    const sampleCount = store.items.filter((i) => i.isSample).length;
    if (sampleCount === 0) {
      showToast("当前没有内置示例数据");
      return;
    }
    CloudSync.deleteSampleItems();
    store.items = store.items.filter((i) => !i.isSample);
    if (state.picker.resultId && !store.items.some((i) => i.id === state.picker.resultId)) {
      state.picker.resultId = null;
    }
    saveStore(store);
    renderAll();
    updateBackupStats();
    showToast(`已清空 ${sampleCount} 条示例美食，自建记录完整保留`);
  }

  function restoreSampleItems() {
    const samples = buildSampleItems();
    const existingIds = new Set(store.items.map((i) => i.id));
    const addedItems = [];
    samples.forEach((sample) => {
      if (!existingIds.has(sample.id)) {
        store.items.push(sample);
        addedItems.push(sample);
      }
    });
    if (addedItems.length === 0) {
      showToast("示例美食都已经在列表里啦");
      return;
    }
    saveStore(store);
    renderAll();
    updateBackupStats();
    CloudSync.upsertItems(addedItems);
    showToast(`已恢复 ${addedItems.length} 条内置示例美食`);
  }

  function updateBackupStats() {
    const total = store.items.length;
    const samples = store.items.filter((i) => i.isSample).length;
    const custom = total - samples;
    dom.backupStatsText.textContent = `共享食单共保存 ${total} 家美食（自建 ${custom} 家，示例 ${samples} 家）。改动自动实时同步给所有人，断网时保留本地缓存。`;
  }

  function openBackupModal() {
    updateBackupStats();
    dom.backupModal.hidden = false;
    dom.backupModal.setAttribute("aria-hidden", "false");
    document.body.classList.add("modal-open");
  }

  function closeBackupModal() {
    dom.backupModal.hidden = true;
    dom.backupModal.setAttribute("aria-hidden", "true");
    document.body.classList.remove("modal-open");
  }

  function exportBackupJson() {
    const payload = {
      app: "food-guide",
      version: 1,
      exportedAt: new Date().toISOString(),
      items: store.items
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `food-guide-backup-${getLocalDateStr(0)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`已导出 ${store.items.length} 条美食记录`);
  }

  function handleImportFile(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;

    const modeInput = document.querySelector('input[name="import-mode"]:checked');
    const mode = modeInput ? modeInput.value : "merge";

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ""));
        const rawList = Array.isArray(parsed) ? parsed : Array.isArray(parsed.items) ? parsed.items : null;
        if (!rawList) {
          throw new Error("格式不匹配");
        }
        const cleaned = rawList.map(sanitizeItem).filter(Boolean);
        if (cleaned.length === 0) {
          showToast("文件中没有可导入的有效美食记录");
          return;
        }

        if (mode === "replace") {
          store.items = cleaned;
          state.picker.resultId = null;
          state.picker.sessionSeenIds.clear();
          saveStore(store);
          renderAll();
          updateBackupStats();
          closeBackupModal();
          CloudSync.replaceAllItems(cleaned);
          showToast(`已全量覆盖导入 ${cleaned.length} 家美食并同步至云端`);
        } else {
          const map = new Map(store.items.map((item) => [item.id, item]));
          let added = 0;
          let updated = 0;
          cleaned.forEach((item) => {
            if (map.has(item.id)) {
              updated += 1;
            } else {
              added += 1;
            }
            map.set(item.id, item);
          });
          store.items = Array.from(map.values());
          saveStore(store);
          renderAll();
          updateBackupStats();
          closeBackupModal();
          CloudSync.upsertItems(cleaned);
          showToast(`合并完成并同步云端：新增 ${added} 家，更新 ${updated} 家`);
        }
      } catch (err) {
        showToast("导入失败：请确认选择的是有效的食单 JSON 备份文件");
      } finally {
        dom.importJsonInput.value = "";
      }
    };
    reader.readAsText(file, "utf-8");
  }

  /* ========================================================================
     13. 视图切换与全量渲染入口
     ======================================================================== */
  function switchView(viewName) {
    if (viewName !== "picker" && viewName !== "library") return;
    cancelSlotRoll();
    state.activeView = viewName;

    const isPicker = viewName === "picker";
    dom.viewPicker.hidden = !isPicker;
    dom.viewPicker.classList.toggle("is-active", isPicker);
    dom.viewLibrary.hidden = isPicker;
    dom.viewLibrary.classList.toggle("is-active", !isPicker);

    dom.navButtons.forEach((btn) => {
      const active = btn.dataset.view === viewName;
      btn.classList.toggle("is-active", active);
      if (active) {
        btn.setAttribute("aria-current", "page");
      } else {
        btn.removeAttribute("aria-current");
      }
    });

    renderAll();
  }

  function renderPickerFilterControls() {
    dom.pickerSceneChips.innerHTML = SCENES.map((scene) => {
      const active = state.picker.scenes.has(scene) ? "is-active" : "";
      return `<button type="button" class="chip-btn ${active}" data-picker-scene="${escapeHtml(scene)}" aria-pressed="${state.picker.scenes.has(scene)}">${escapeHtml(scene)}</button>`;
    }).join("");

    dom.pickerCuisineSelect.value = state.picker.cuisine;
    dom.pickerBudgetSelect.value = state.picker.budget;
    dom.pickerStatusSelect.value = state.picker.statusScope;
    dom.pickerAvoidRecent.checked = state.picker.avoidRecent;
  }

  function renderCounts() {
    const count = String(store.items.length);
    dom.desktopLibraryCount.textContent = count;
    dom.mobileLibraryCount.textContent = count;
  }

  function renderAll() {
    renderCounts();
    renderPickerFilterControls();
    renderSlotStage();
    renderLibrary();
  }

  /* ========================================================================
     14. 初始化下拉选项与事件绑定
     ======================================================================== */
  function initSelectOptions() {
    const cuisineOptionsHtml =
      '<option value="all">全部菜系</option>' +
      CUISINES.map((c) => `<option value="${escapeHtml(c.name)}">${c.icon} ${escapeHtml(c.name)}</option>`).join("");

    dom.pickerCuisineSelect.innerHTML = cuisineOptionsHtml;
    dom.libraryCuisineSelect.innerHTML = cuisineOptionsHtml;
  }

  function resetPickerFilters() {
    cancelSlotRoll();
    state.picker.scenes.clear();
    state.picker.cuisine = "all";
    state.picker.budget = "all";
    state.picker.statusScope = "playable";
    state.picker.resultId = null;
    state.picker.sessionSeenIds.clear();
    renderPickerFilterControls();
    renderSlotStage();
  }

  function onPickerFilterChange() {
    cancelSlotRoll();
    state.picker.resultId = null;
    state.picker.sessionSeenIds.clear();
    renderPickerFilterControls();
    renderSlotStage();
  }

  function bindEvents() {
    // 双视图导航切换（桌面顶部 + 手机底部）
    dom.navButtons.forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });

    // 今日吃什么：场景胶囊筛选
    dom.pickerSceneChips.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-picker-scene]");
      if (!btn) return;
      const scene = btn.dataset.pickerScene;
      if (state.picker.scenes.has(scene)) {
        state.picker.scenes.delete(scene);
      } else {
        state.picker.scenes.add(scene);
      }
      onPickerFilterChange();
    });

    dom.pickerCuisineSelect.addEventListener("change", (e) => {
      state.picker.cuisine = e.target.value;
      onPickerFilterChange();
    });

    dom.pickerBudgetSelect.addEventListener("change", (e) => {
      state.picker.budget = e.target.value;
      onPickerFilterChange();
    });

    dom.pickerStatusSelect.addEventListener("change", (e) => {
      state.picker.statusScope = e.target.value;
      onPickerFilterChange();
    });

    dom.pickerAvoidRecent.addEventListener("change", (e) => {
      state.picker.avoidRecent = e.target.checked;
      onPickerFilterChange();
    });

    dom.pickerResetBtn.addEventListener("click", resetPickerFilters);

    // 老虎机舞台事件委托
    dom.slotStage.addEventListener("click", (e) => {
      if (e.target.closest("#slot-start-btn") || e.target.closest("#slot-reroll-btn")) {
        startSlotRoll();
        return;
      }

      const checkInBtn = e.target.closest("#slot-checkin-btn");
      if (checkInBtn) {
        handleCheckIn(checkInBtn.dataset.checkinId, true);
        return;
      }

      const editBtn = e.target.closest("[data-picker-edit]");
      if (editBtn) {
        const target = store.items.find((i) => i.id === editBtn.dataset.pickerEdit);
        if (target) openEditorModal(target);
        return;
      }

      if (e.target.closest("#slot-include-recent-btn")) {
        state.picker.avoidRecent = false;
        onPickerFilterChange();
        return;
      }

      if (e.target.closest("#slot-empty-reset-btn")) {
        resetPickerFilters();
        return;
      }

      if (e.target.closest("#slot-add-first-btn")) {
        openEditorModal(null);
      }
    });

    // 美食攻略库：搜索、状态、菜系、排序
    dom.librarySearchInput.addEventListener("input", (e) => {
      state.library.query = e.target.value;
      renderLibrary();
    });

    dom.librarySearchClear.addEventListener("click", () => {
      state.library.query = "";
      dom.librarySearchInput.value = "";
      renderLibrary();
      dom.librarySearchInput.focus();
    });

    dom.libraryStatusTabs.addEventListener("click", (e) => {
      const tab = e.target.closest("[data-lib-status]");
      if (!tab) return;
      state.library.status = tab.dataset.libStatus;
      renderLibrary();
    });

    dom.libraryCuisineSelect.addEventListener("change", (e) => {
      state.library.cuisine = e.target.value;
      renderLibrary();
    });

    dom.librarySortSelect.addEventListener("change", (e) => {
      state.library.sort = e.target.value;
      renderLibrary();
    });

    dom.clearSamplesBannerBtn.addEventListener("click", clearSampleItems);

    // 攻略库卡片与空状态按钮事件委托
    dom.libraryGrid.addEventListener("click", (e) => {
      const checkBtn = e.target.closest("[data-card-checkin]");
      if (checkBtn) {
        handleCheckIn(checkBtn.dataset.cardCheckin, false);
        return;
      }

      const editBtn = e.target.closest("[data-card-edit]");
      if (editBtn) {
        const target = store.items.find((i) => i.id === editBtn.dataset.cardEdit);
        if (target) openEditorModal(target);
        return;
      }

      const delBtn = e.target.closest("[data-card-delete]");
      if (delBtn) {
        handleDeleteItem(delBtn.dataset.cardDelete);
        return;
      }

      if (e.target.closest("#lib-reset-filter-btn")) {
        state.library.query = "";
        state.library.status = "all";
        state.library.cuisine = "all";
        dom.librarySearchInput.value = "";
        dom.libraryCuisineSelect.value = "all";
        renderLibrary();
        return;
      }

      if (e.target.closest("#lib-add-first-btn")) {
        openEditorModal(null);
      }
    });

    // 新增 / 编辑抽屉、拍照识图打卡与链接智能导入交互
    dom.openEditorFab.addEventListener("click", () => openEditorModal(null));
    if (dom.openCameraBtn) {
      dom.openCameraBtn.addEventListener("click", openCameraModal);
    }
    if (dom.cameraCloseBtn) {
      dom.cameraCloseBtn.addEventListener("click", closeCameraModal);
    }
    if (dom.cameraModal) {
      dom.cameraModal.addEventListener("click", (e) => {
        if (e.target === dom.cameraModal) closeCameraModal();
        const checkBtn = e.target.closest("[data-camera-checkin]");
        if (checkBtn) {
          handleCameraCheckInWithPhoto(checkBtn.dataset.cameraCheckin);
        }
      });
    }
    if (dom.cameraCaptureInput) {
      dom.cameraCaptureInput.addEventListener("change", (e) => {
        const f = e.target.files && e.target.files[0];
        if (f) processCameraSelectedFile(f);
      });
    }
    if (dom.cameraGalleryInput) {
      dom.cameraGalleryInput.addEventListener("change", (e) => {
        const f = e.target.files && e.target.files[0];
        if (f) processCameraSelectedFile(f);
      });
    }
    if (dom.cameraManualSearch) {
      dom.cameraManualSearch.addEventListener("input", renderCameraManualList);
    }
    if (dom.cameraSaveAsNewBtn) {
      dom.cameraSaveAsNewBtn.addEventListener("click", handleCameraSaveAsNew);
    }
    if (dom.editorPhotoInput) {
      dom.editorPhotoInput.addEventListener("change", async (e) => {
        const f = e.target.files && e.target.files[0];
        if (!f) return;
        if (dom.editorPhotoStatus) dom.editorPhotoStatus.textContent = "正在压缩上传…";
        try {
          const compressed = await compressImageFile(f, 1080, 0.82);
          const url = await uploadFoodPhotoBlob(compressed.blob);
          dom.fieldPhotoUrl.value = url;
          renderEditorPhotoPreview();
          if (dom.editorPhotoStatus) dom.editorPhotoStatus.textContent = "已上传 ✓";
        } catch (err) {
          if (dom.editorPhotoStatus) dom.editorPhotoStatus.textContent = err.message || "上传失败";
        } finally {
          dom.editorPhotoInput.value = "";
        }
      });
    }
    if (dom.editorPhotoRemoveBtn) {
      dom.editorPhotoRemoveBtn.addEventListener("click", () => {
        dom.fieldPhotoUrl.value = "";
        renderEditorPhotoPreview();
        if (dom.editorPhotoStatus) dom.editorPhotoStatus.textContent = "";
      });
    }
    // 卡片与抽签结果图片点击放大灯箱
    document.addEventListener("click", (e) => {
      const zoomBtn = e.target.closest("[data-zoom-photo]");
      if (zoomBtn) {
        openPhotoLightbox(zoomBtn.dataset.zoomPhoto, zoomBtn.dataset.zoomCaption || "");
      }
    });
    if (dom.lightboxCloseBtn) {
      dom.lightboxCloseBtn.addEventListener("click", closePhotoLightbox);
    }
    if (dom.photoLightbox) {
      dom.photoLightbox.addEventListener("click", (e) => {
        if (e.target === dom.photoLightbox) closePhotoLightbox();
      });
    }
    if (dom.quickImportBtn) {
      dom.quickImportBtn.addEventListener("click", () => readClipboardAndParse(true));
    }
    if (dom.importPasteBtn) {
      dom.importPasteBtn.addEventListener("click", () => readClipboardAndParse(false));
    }
    if (dom.importParseBtn) {
      dom.importParseBtn.addEventListener("click", () => runSmartLinkParse());
    }
    dom.editorCloseBtn.addEventListener("click", closeEditorModal);
    dom.editorCancelBtn.addEventListener("click", closeEditorModal);
    dom.editorModal.addEventListener("click", (e) => {
      if (e.target === dom.editorModal) closeEditorModal();
    });

    dom.fieldName.addEventListener("input", () => {
      if (dom.fieldName.value.trim()) {
        dom.fieldNameError.classList.add("is-hidden");
      }
    });

    dom.fieldStatusGroup.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-status]");
      if (!btn) return;
      state.editor.status = btn.dataset.status;
      renderEditorStatusButtons();
    });

    dom.fieldRatingPicker.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-star]");
      if (!btn) return;
      const star = Number(btn.dataset.star);
      state.editor.rating = state.editor.rating === star ? 0 : star;
      renderEditorStars();
    });

    dom.fieldCuisineGrid.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-cuisine-opt]");
      if (!btn) return;
      state.editor.cuisine = btn.dataset.cuisineOpt;
      renderEditorCuisineGrid();
    });

    dom.fieldScenesWrap.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-editor-scene]");
      if (!btn) return;
      const scene = btn.dataset.editorScene;
      if (state.editor.scenes.has(scene)) {
        state.editor.scenes.delete(scene);
      } else {
        state.editor.scenes.add(scene);
      }
      renderEditorScenes();
    });

    dom.fieldDishes.addEventListener("input", renderDishesPreview);
    dom.foodForm.addEventListener("submit", handleFormSubmit);

    // 数据备份弹窗交互
    dom.openBackupBtn.addEventListener("click", openBackupModal);
    dom.backupCloseBtn.addEventListener("click", closeBackupModal);
    dom.backupModal.addEventListener("click", (e) => {
      if (e.target === dom.backupModal) closeBackupModal();
    });
    dom.exportJsonBtn.addEventListener("click", exportBackupJson);
    dom.importJsonInput.addEventListener("change", handleImportFile);
    if (dom.copyShortcutUrlBtn) {
      dom.copyShortcutUrlBtn.addEventListener("click", async () => {
        const base = `${window.location.origin}${window.location.pathname}`;
        const templateUrl = `${base}?import=`;
        try {
          await navigator.clipboard.writeText(templateUrl);
          showToast("已复制快捷指令入口前缀，在快捷指令「打开 URL」后拼接剪贴板即可 ✓");
        } catch (_) {
          showToast(`入口格式：${templateUrl}剪贴板内容`);
        }
      });
    }
    if (dom.forceRefreshBtn) {
      dom.forceRefreshBtn.addEventListener("click", async () => {
        showToast("正在清理缓存并加载最新版…");
        try {
          if ("caches" in window) {
            const keys = await caches.keys();
            await Promise.all(keys.map((k) => caches.delete(k)));
          }
          if ("serviceWorker" in navigator) {
            const regs = await navigator.serviceWorker.getRegistrations();
            await Promise.all(regs.map((r) => r.update()));
          }
        } catch (_) {}
        window.location.reload();
      });
    }
    dom.restoreSamplesBtn.addEventListener("click", restoreSampleItems);
    dom.clearSamplesModalBtn.addEventListener("click", clearSampleItems);

    // 全局 Escape 键关闭弹窗
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (dom.photoLightbox && !dom.photoLightbox.hidden) {
        closePhotoLightbox();
        return;
      }
      if (dom.cameraModal && !dom.cameraModal.hidden) closeCameraModal();
      if (!dom.editorModal.hidden) closeEditorModal();
      if (!dom.backupModal.hidden) closeBackupModal();
    });
  }

  /* ========================================================================
     15. PWA 离线缓存注册与 iPhone 主屏幕安装引导
     ======================================================================== */
  function setupPwaExperience() {
    // 仅在 https 或 localhost 环境下注册 Service Worker，避免本地 file:// 双击报错
    const isSecureOrigin =
      window.location.protocol === "https:" ||
      window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1";

    if (isSecureOrigin && "serviceWorker" in navigator) {
      let hasReloadedForUpdate = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (hasReloadedForUpdate) return;
        hasReloadedForUpdate = true;
        window.location.reload();
      });

      window.addEventListener("load", () => {
        navigator.serviceWorker
          .register("./sw.js", { updateViaCache: "none" })
          .then((reg) => {
            // 每次从后台切回前台主动检查一次新版本
            document.addEventListener("visibilitychange", () => {
              if (!document.hidden && navigator.onLine) {
                reg.update().catch(() => {});
              }
            });
          })
          .catch((err) => {
            console.warn("Service Worker 注册失败：", err);
          });
      });
    }

    // 仅在 iPhone Safari 且尚未添加到主屏幕时，显示可关闭的安装提示条
    const ua = window.navigator.userAgent || "";
    const isIos = /iPhone|iPad|iPod/i.test(ua);
    const isStandalone =
      window.navigator.standalone === true ||
      window.matchMedia("(display-mode: standalone)").matches;
    const tipKey = "food_guide_ios_tip_dismissed";

    let dismissed = false;
    try {
      dismissed = window.localStorage.getItem(tipKey) === "1";
    } catch (_) {
      dismissed = false;
    }

    if (isIos && !isStandalone && !dismissed && dom.iosInstallBanner) {
      dom.iosInstallBanner.classList.remove("is-hidden");
    }

    if (dom.iosInstallDismiss && dom.iosInstallBanner) {
      dom.iosInstallDismiss.addEventListener("click", () => {
        dom.iosInstallBanner.classList.add("is-hidden");
        try {
          window.localStorage.setItem(tipKey, "1");
        } catch (_) {}
      });
    }
  }

  /** 支持 iPhone 快捷指令通过 ?import=... / ?url=... / ?text=... 直达导入 */
  function handleIncomingImportParam() {
    try {
      const params = new URLSearchParams(window.location.search);
      const incoming = (params.get("import") || params.get("text") || params.get("url") || "").trim();
      if (!incoming) return;

      // 清理地址栏参数，避免后续刷新重复触发
      const cleanUrl = `${window.location.pathname}${window.location.hash || ""}`;
      window.history.replaceState({}, document.title, cleanUrl);

      openEditorModal(null, { focusImport: true });
      runSmartLinkParse(incoming);
    } catch (_) {}
  }

  /* ========================================================================
     16. 启动初始化
     ======================================================================== */
  initSelectOptions();
  bindEvents();
  setupPwaExperience();
  renderAll();
  CloudSync.init();
  handleIncomingImportParam();
})();
