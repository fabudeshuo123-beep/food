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

  const SHOP_CUISINES = [
    { name: "中餐炒菜", icon: "🥢" },
    { name: "面食粉面", icon: "🍜" },
    { name: "火锅烤肉", icon: "🍲" },
    { name: "日韩料理", icon: "🍣" },
    { name: "西餐轻食", icon: "🥗" },
    { name: "小吃快餐", icon: "🥟" },
    { name: "饮品甜点", icon: "🧋" },
    { name: "其他风味", icon: "🍽️" }
  ];

  // 保持兼容别名
  const CUISINES = SHOP_CUISINES;

  const DISH_CATEGORIES = [
    { name: "水果", icon: "🍓", pool: "treat", defaultScenes: ["一人食", "外卖"] },
    { name: "河鲜海鲜硬菜", icon: "🦀", pool: "meal", defaultScenes: ["晚餐", "聚餐", "堂食"] },
    { name: "家常下饭小炒", icon: "🌶️", pool: "meal", defaultScenes: ["午餐", "晚餐", "堂食"] },
    { name: "夜宵烧烤", icon: "🍢", pool: "meal", defaultScenes: ["宵夜", "聚餐", "外卖"] },
    { name: "主食粉面", icon: "🍜", pool: "meal", defaultScenes: ["午餐", "一人食", "外卖"] },
    { name: "甜品饮品", icon: "🍰", pool: "treat", defaultScenes: ["一人食", "外卖"] }
  ];

  const SHOP_CUISINE_ICON_MAP = Object.fromEntries(SHOP_CUISINES.map((c) => [c.name, c.icon]));
  const DISH_CATEGORY_ICON_MAP = Object.fromEntries(DISH_CATEGORIES.map((c) => [c.name, c.icon]));
  const DISH_CATEGORY_MAP = Object.fromEntries(DISH_CATEGORIES.map((c) => [c.name, c]));
  const CUISINE_ICON_MAP = { ...SHOP_CUISINE_ICON_MAP, ...DISH_CATEGORY_ICON_MAP };

  const DISH_MEAL_CATEGORIES = DISH_CATEGORIES.filter((c) => c.pool === "meal");
  const DISH_TREAT_CATEGORIES = DISH_CATEGORIES.filter((c) => c.pool === "treat");
  const DISH_MEAL_CATEGORY_SET = new Set(DISH_MEAL_CATEGORIES.map((c) => c.name));
  const DISH_TREAT_CATEGORY_SET = new Set(DISH_TREAT_CATEGORIES.map((c) => c.name));

  /** 将旧分类名智能映射到最贴合的菜品/水果大类 */
  function mapToDishCategory(rawCuisine) {
    if (DISH_CATEGORY_ICON_MAP[rawCuisine]) return rawCuisine;
    if (rawCuisine === "饮品甜点") return "甜品饮品";
    if (rawCuisine === "面食粉面") return "主食粉面";
    if (rawCuisine === "小吃快餐") return "夜宵烧烤";
    return "家常下饭小炒";
  }

  /** 将菜品大类名映射回最贴合的店铺菜系 */
  function mapToShopCuisine(rawCuisine) {
    if (SHOP_CUISINE_ICON_MAP[rawCuisine]) return rawCuisine;
    if (rawCuisine === "水果" || rawCuisine === "甜品饮品") return "饮品甜点";
    if (rawCuisine === "主食粉面") return "面食粉面";
    if (rawCuisine === "夜宵烧烤") return "小吃快餐";
    if (rawCuisine === "河鲜海鲜硬菜" || rawCuisine === "家常下饭小炒") return "中餐炒菜";
    return "其他风味";
  }

  const SCENES = ["早餐", "午餐", "晚餐", "宵夜", "一人食", "聚餐", "堂食", "外卖"];

  const SEASONS = [
    { key: "春", label: "春季", icon: "🌸", months: "3–5月", tagline: "春果尝鲜 · 清甜当季" },
    { key: "夏", label: "夏季", icon: "☀️", months: "6–8月", tagline: "瓜果正甜 · 冰爽解暑" },
    { key: "秋", label: "秋季", icon: "🍂", months: "9–11月", tagline: "膏肥果甜 · 贴秋膘正当时" },
    { key: "冬", label: "冬季", icon: "❄️", months: "12–2月", tagline: "冬果正甜 · 暖锅滋补" }
  ];

  const SEASON_META_MAP = Object.fromEntries(SEASONS.map((s) => [s.key, s]));
  const VALID_SEASON_KEYS = SEASONS.map((s) => s.key);

  /** 根据本地当前月份获取当下真实季节（3-5春 / 6-8夏 / 9-11秋 / 12-2冬） */
  function getCurrentSeasonKey() {
    const month = new Date().getMonth() + 1;
    if (month >= 3 && month <= 5) return "春";
    if (month >= 6 && month <= 8) return "夏";
    if (month >= 9 && month <= 11) return "秋";
    return "冬";
  }

  /** 判断条目在目标季节是否可吃（未标季节视为四季皆宜） */
  function isItemInSeason(item, seasonKey = getCurrentSeasonKey()) {
    const list = Array.isArray(item && item.seasons) ? item.seasons : [];
    if (list.length === 0) return true;
    return list.includes(seasonKey);
  }

  /** 判断条目是否为目标季节的“当季主打” */
  function isItemSeasonalHighlight(item, seasonKey = getCurrentSeasonKey()) {
    const list = Array.isArray(item && item.seasons) ? item.seasons : [];
    return list.length > 0 && list.includes(seasonKey);
  }

  /** 内置中国常见时令水果、海鲜菜品与餐饮关键词规则（毫秒级本地自动识季，未命中则视为四季皆宜） */
  const SEASONAL_KEYWORD_RULES = [
    // 水果：春季与春夏
    { re: /(枇杷|桑葚|桑椹|青梅|羊角蜜|白玉枇杷)/i, seasons: ["春"] },
    { re: /(草莓|丹东草莓|奶油草莓|红颜草莓|白草莓|圣女果|小番茄)/i, seasons: ["冬", "春"] },
    { re: /(蓝莓|樱桃|美早樱桃|杨梅|东魁杨梅|芒果|台农|贵妃芒|菠萝|凤梨|金钻凤梨|莲雾|山竹|释迦|番荔枝)/i, seasons: ["春", "夏"] },
    // 水果：盛夏
    { re: /(西瓜|麒麟瓜|8424|特小凤|水蜜桃|油桃|黄桃|蟠桃|鹰嘴桃|脆桃|桃子|李子|蜂糖李|脆李|三华李|杏子|杏|荔枝|妃子笑|桂味|糯米糍|龙眼|桂圆|榴莲|金枕|猫山王|椰子|椰青|火龙果|百香果|哈密瓜|甜瓜|香瓜)/i, seasons: ["夏"] },
    // 水果：夏秋
    { re: /(葡萄|阳光玫瑰|巨峰|夏黑|提子|青提|红提|蜜瓜|网纹瓜|杨桃|无花果|枣子|青枣)/i, seasons: ["夏", "秋"] },
    // 水果：金秋
    { re: /(石榴|软籽石榴|柿子|脆柿|火晶柿子|秋月梨|雪梨|香梨|库尔勒香梨|皇冠梨|梨子|猕猴桃|奇异果|冬枣|鲜枣|山楂|冰糖心|苹果|西梅|海棠果)/i, seasons: ["秋"] },
    // 水果：秋冬
    { re: /(橘子|桔子|蜜橘|南丰蜜桔|柚子|红心柚|文旦|沙田柚|橙子|脐橙|赣南脐橙|爱媛|果冻橙|冰糖橙|芭乐|番石榴|红心芭乐|马蹄|荸荠|雪莲果)/i, seasons: ["秋", "冬"] },
    // 水果：冬季与冬春
    { re: /(车厘子|甘蔗|黑皮甘蔗|砂糖橘|沙糖桔|冻梨|红美人)/i, seasons: ["冬"] },
    { re: /(沃柑|耙耙柑|粑粑柑|春见|丑橘|不知火|柑橘|芦柑|柑)/i, seasons: ["冬", "春"] },

    // 时令菜品与海鲜：春季
    { re: /(春笋|油焖笋|腌笃鲜|香椿|荠菜|马兰头|青团|蚕豆|河蚌|刀鱼|明前螺)/i, seasons: ["春"] },
    // 时令菜品与甜品：盛夏
    { re: /(小龙虾|冷面|凉面|凉皮|擀面皮|冰粉|清补凉|烧仙草|绵绵冰|刨冰|炒冰|冰沙|雪冰|绿豆汤|绿豆沙|酸梅汤|杨枝甘露|椰奶冻|拍黄瓜|捞汁海鲜|捞汁小海鲜|生腌|醉蟹钳|冰豆花|冰汤圆)/i, seasons: ["夏"] },
    { re: /(麻酱拌面|泡菜|糖水|仙草)/i, seasons: ["春", "夏"] },
    // 时令菜品与夜宵：夏秋
    { re: /(罗氏虾|酒酿罗氏虾|辣炒花螺|花螺|炭火烧烤|烧烤|大排档|撸串|烤串|毛豆|水煮花生)/i, seasons: ["夏", "秋"] },
    // 时令菜品：秋季
    { re: /(大闸蟹|梭子蟹|膏蟹|青蟹|花蟹|螃蟹|蟹粉|蟹黄|桂花糕|糖炒栗子|板栗|栗子鸡|板栗烧鸡|莲藕|排骨藕汤|菱角|鸡头米|芡实)/i, seasons: ["秋"] },
    // 时令菜品与暖锅好店：秋冬
    { re: /(桑拿鸡|汽锅鸡)/i, seasons: ["春", "秋", "冬"] },
    { re: /(火锅|涮肉|铜锅|潮汕牛肉|寿喜烧|打边炉|羊蝎子|羊肉汤|羊肉锅|烤全羊|烤红薯|烤地瓜|糖葫芦|冰糖葫芦|腊肉|腊肠|腊味|煲仔饭|地锅鸡|甲鱼|臭鳜鱼|干锅|麻辣烫|关东煮|猪肚鸡|椰子鸡|花胶鸡|瓦罐汤|馄饨|云吞|抄手|瘦肉丸|汤圆|姜撞奶|热红酒|炖汤|煲汤|砂锅粥|暖锅)/i, seasons: ["秋", "冬"] }
  ];

  /** 按名称/菜品/文案自动推断应季季节（有序去重，未命中返回 [] 代表四季皆宜） */
  function inferSeasonsFromText(rawText, entryType = "shop", cuisine = "") {
    const text = String(rawText || "").trim();
    if (!text) return [];
    const matched = new Set();
    for (const rule of SEASONAL_KEYWORD_RULES) {
      if (rule.re.test(text)) {
        rule.seasons.forEach((s) => matched.add(s));
      }
    }
    // 保持 春 -> 夏 -> 秋 -> 冬 规范顺序
    return VALID_SEASON_KEYS.filter((k) => matched.has(k));
  }

  /** 将季节数组格式化为简短易读文案（如「❄️冬」「☀️夏/🍂秋」） */
  function formatSeasonsShort(seasons) {
    if (!Array.isArray(seasons) || seasons.length === 0) return "";
    return seasons
      .map((k) => {
        const meta = SEASON_META_MAP[k];
        return meta ? `${meta.icon}${k}` : k;
      })
      .join("/");
  }

  /** 渲染卡片或清单上的时令徽章（当季绿色 / 非当季柔和灰） */
  function renderSeasonBadgeHtml(item, seasonKey = getCurrentSeasonKey()) {
    const list = Array.isArray(item && item.seasons) ? item.seasons : [];
    if (list.length === 0) return "";
    const meta = SEASON_META_MAP[seasonKey] || SEASONS[0];
    if (list.includes(seasonKey)) {
      return `<span class="season-badge is-in-season" title="当前${meta.label}正应季">${meta.icon} 当季</span>`;
    }
    return `<span class="season-badge is-off-season" title="最佳应季时间：${list.join("/")}季">${escapeHtml(list.join("/"))}季</span>`;
  }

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

  /** 生成打卡记录唯一 ID */
  function generateCheckinId() {
    return `chk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  /** 格式化打卡日期与时间 */
  function formatCheckinDateTime(eatenAt, createdAt) {
    const dayLabel = formatLastEaten(eatenAt) || eatenAt || "";
    const ts = Number(createdAt);
    if (!Number.isFinite(ts) || ts <= 0) return dayLabel;
    const d = new Date(ts);
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return dayLabel ? `${dayLabel} · ${hh}:${mm}` : `${hh}:${mm}`;
  }

  /** 清洗单条图上菜品标签对象 */
  function sanitizeDishTag(raw, idx = 0) {
    if (!raw || typeof raw !== "object") return null;
    const label = String(raw.label ?? raw.name ?? "").trim().slice(0, 24);
    if (!label) return null;
    const xNum = Number(raw.x);
    const yNum = Number(raw.y);
    const fallbackX = 28 + ((idx * 23) % 46);
    const fallbackY = 30 + ((idx * 19) % 44);
    return {
      id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : `tag_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      label,
      x: Number.isFinite(xNum) ? Math.max(8, Math.min(92, Math.round(xNum * 10) / 10)) : fallbackX,
      y: Number.isFinite(yNum) ? Math.max(8, Math.min(92, Math.round(yNum * 10) / 10)) : fallbackY
    };
  }

  /** 清洗打卡记录对象 */
  function sanitizeCheckin(raw) {
    if (!raw || typeof raw !== "object") return null;
    const now = Date.now();
    const eatenAtRaw = String(raw.eatenAt ?? raw.eaten_at ?? "").trim();
    const eatenAt = /^\d{4}-\d{2}-\d{2}$/.test(eatenAtRaw) ? eatenAtRaw : getLocalDateStr(0);
    const rawTags = raw.dishTags ?? raw.dish_tags;
    const dishTags = Array.isArray(rawTags)
      ? rawTags.map((t, idx) => sanitizeDishTag(t, idx)).filter(Boolean).slice(0, 12)
      : [];
    const foodItemIdRaw = raw.foodItemId ?? raw.food_item_id;
    const foodItemId = typeof foodItemIdRaw === "string" && foodItemIdRaw.trim() ? foodItemIdRaw.trim() : null;

    return {
      id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 80) : generateCheckinId(),
      foodItemId,
      itemName: String(raw.itemName ?? raw.item_name ?? "").trim().slice(0, 60) || "美味打卡",
      eatenAt,
      rawPhotoUrl: sanitizeHttpUrl(raw.rawPhotoUrl ?? raw.raw_photo_url ?? ""),
      annotatedPhotoUrl: sanitizeHttpUrl(raw.annotatedPhotoUrl ?? raw.annotated_photo_url ?? ""),
      dishTags,
      note: String(raw.note ?? "").trim().slice(0, 160),
      createdAt: Number.isFinite(Number(raw.createdAt ?? raw.created_at)) ? Number(raw.createdAt ?? raw.created_at) : now,
      updatedAt: Number.isFinite(Number(raw.updatedAt ?? raw.updated_at)) ? Number(raw.updatedAt ?? raw.updated_at) : now
    };
  }

  /** 将批量菜品/水果名称输入拆分为去重列表（最多一次 25 条） */
  function parseBatchNamesInput(raw) {
    if (!raw || typeof raw !== "string") return [];
    const tokens = raw
      .split(/[、,，;\n]+|\s+/)
      .map((s) => s.trim().slice(0, 40))
      .filter(Boolean);
    return Array.from(new Set(tokens)).slice(0, 25);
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

    const rawEntryType = raw.entryType ?? raw.entry_type;
    const entryType = rawEntryType === "dish" ? "dish" : "shop";
    const cuisine =
      entryType === "dish"
        ? mapToDishCategory(raw.cuisine)
        : (SHOP_CUISINE_ICON_MAP[raw.cuisine] ? raw.cuisine : "其他风味");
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

    const seasons = Array.isArray(raw.seasons)
      ? Array.from(new Set(raw.seasons.filter((s) => VALID_SEASON_KEYS.includes(s))))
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
      entryType,
      name,
      cuisine,
      scenes,
      seasons,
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
          items: buildSampleItems(),
          checkins: []
        };
        saveStore(initial);
        return initial;
      }
      const parsed = JSON.parse(text);
      if (parsed && Array.isArray(parsed.items)) {
        return {
          initialized: true,
          todayDecision: parsed.todayDecision || null,
          items: parsed.items.map(sanitizeItem).filter(Boolean),
          checkins: Array.isArray(parsed.checkins) ? parsed.checkins.map(sanitizeCheckin).filter(Boolean) : []
        };
      }
    } catch (err) {
      console.warn("读取本地食单数据失败，已回退至初始示例：", err);
    }
    return {
      initialized: true,
      todayDecision: null,
      items: buildSampleItems(),
      checkins: []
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
    activeView: "picker", // picker | library | checkins
    picker: {
      mode: "shop", // shop | dish_meal | dish_treat
      scenes: new Set(),
      cuisine: "all",
      budget: "all",
      statusScope: "playable", // playable | favorite | wishlist
      avoidRecent: true,
      onlyInSeason: true, // 默认避开反季水果/菜品，四季皆宜条目照常参与
      spotlightSeason: getCurrentSeasonKey(), // 时令推荐栏当前展示的季节（默认真实当季，可切换预览）
      isRolling: false,
      resultId: null, // 当前揭晓卡片对应的条目 ID
      resultCheckedInJustNow: false,
      sessionSeenIds: new Set(),
      rollTimer: null
    },
    library: {
      mode: "shop", // shop | dish
      query: "",
      status: "all", // all | wishlist | favorite | avoid
      cuisine: "all",
      sort: "updated" // updated | rating | visits | budget_asc
    },
    checkins: {
      query: "",
      filter: "all", // all | photo
      itemId: null
    },
    editor: {
      mode: "create", // create | edit
      entryType: "shop", // shop | dish
      editingId: null,
      status: "wishlist",
      rating: 0,
      cuisine: SHOP_CUISINES[0].name,
      scenes: new Set(),
      seasons: new Set(),
      seasonsTouchedByUser: false,
      autoCheckInOnSave: false,
      pendingCheckIn: null // 从拍照打标流程带入的新建打卡元数据
    },
    camera: {
      photoUrl: "",
      rawDataUrl: "",
      rawUploadPromise: null,
      aiResult: null,
      uploading: false,
      recognizing: false,
      saving: false
    },
    reedit: {
      checkinId: null,
      rawPhotoUrl: "",
      saving: false
    },
    lightbox: {
      url: "",
      filename: "shidan-food.jpg"
    },
    toastTimer: null
  };

  /* ========================================================================
     6. DOM 元素缓存
     ======================================================================== */
  const dom = {
    viewPicker: document.getElementById("view-picker"),
    viewLibrary: document.getElementById("view-library"),
    viewCheckins: document.getElementById("view-checkins"),
    navButtons: document.querySelectorAll("[data-view]"),
    desktopLibraryCount: document.getElementById("desktop-library-count"),
    mobileLibraryCount: document.getElementById("mobile-library-count"),
    desktopCheckinsCount: document.getElementById("desktop-checkins-count"),
    mobileCheckinsCount: document.getElementById("mobile-checkins-count"),

    // 视图三：打卡记录与菜品相册
    checkinsNewPhotoBtn: document.getElementById("checkins-new-photo-btn"),
    checkinsItemFilterBar: document.getElementById("checkins-item-filter-bar"),
    checkinsItemFilterText: document.getElementById("checkins-item-filter-text"),
    checkinsClearItemFilter: document.getElementById("checkins-clear-item-filter"),
    checkinsSearchInput: document.getElementById("checkins-search-input"),
    checkinsSearchClear: document.getElementById("checkins-search-clear"),
    checkinsFilterTabs: document.getElementById("checkins-filter-tabs"),
    checkinsTabAllCount: document.getElementById("checkins-tab-all-count"),
    checkinsTabPhotoCount: document.getElementById("checkins-tab-photo-count"),
    checkinsGrid: document.getElementById("checkins-grid"),

    // 视图一：今日吃什么
    pickerPoolSummary: document.getElementById("picker-pool-summary"),
    todayPickedBanner: document.getElementById("today-picked-banner"),
    pickerModeTabs: document.getElementById("picker-mode-tabs"),
    pickerScenesRow: document.getElementById("picker-scenes-row"),
    pickerSceneChips: document.getElementById("picker-scene-chips"),
    pickerResetBtn: document.getElementById("picker-reset-btn"),
    pickerSelectsRow: document.getElementById("picker-selects-row"),
    pickerCuisineLabel: document.getElementById("picker-cuisine-label"),
    pickerCuisineSelect: document.getElementById("picker-cuisine-select"),
    pickerBudgetField: document.getElementById("picker-budget-field"),
    pickerBudgetSelect: document.getElementById("picker-budget-select"),
    pickerStatusSelect: document.getElementById("picker-status-select"),
    pickerAvoidRecent: document.getElementById("picker-avoid-recent"),
    pickerOnlySeason: document.getElementById("picker-only-season"),
    pickerSeasonSwitchText: document.getElementById("picker-season-switch-text"),
    slotStage: document.getElementById("slot-stage"),
    seasonalSpotlight: document.getElementById("seasonal-spotlight"),

    // 视图二：美食攻略库
    libraryDesc: document.getElementById("library-desc"),
    libraryModeTabs: document.getElementById("library-mode-tabs"),
    libShopCount: document.getElementById("lib-shop-count"),
    libDishCount: document.getElementById("lib-dish-count"),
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
    fabBtnLabel: document.getElementById("fab-btn-label"),
    openCameraBtn: document.getElementById("open-camera-btn"),
    quickImportBtn: document.getElementById("quick-import-btn"),
    editorModal: document.getElementById("editor-modal"),
    editorModalTitle: document.getElementById("editor-modal-title"),
    editorCloseBtn: document.getElementById("editor-close-btn"),
    editorCancelBtn: document.getElementById("editor-cancel-btn"),
    editorSubmitBtn: document.getElementById("editor-submit-btn"),
    foodForm: document.getElementById("food-form"),
    fieldEntryTypeGroup: document.getElementById("field-entry-type-group"),
    editorImportBox: document.getElementById("editor-import-box"),
    importRawInput: document.getElementById("import-raw-input"),
    importPasteBtn: document.getElementById("import-paste-btn"),
    importParseBtn: document.getElementById("import-parse-btn"),
    importParseStatus: document.getElementById("import-parse-status"),
    fieldId: document.getElementById("field-id"),
    fieldSourcePlatform: document.getElementById("field-source-platform"),
    fieldNameLabelText: document.getElementById("field-name-label-text"),
    fieldNameBatchHint: document.getElementById("field-name-batch-hint"),
    fieldName: document.getElementById("field-name"),
    fieldBatchPreview: document.getElementById("field-batch-preview"),
    fieldNameError: document.getElementById("field-name-error"),
    fieldCuisineLabelText: document.getElementById("field-cuisine-label-text"),
    fieldStatusGroup: document.getElementById("field-status-group"),
    fieldRatingPicker: document.getElementById("field-rating-picker"),
    ratingTextHint: document.getElementById("rating-text-hint"),
    fieldCuisineGrid: document.getElementById("field-cuisine-grid"),
    fieldScenesWrap: document.getElementById("field-scenes-wrap"),
    fieldSeasonsWrap: document.getElementById("field-seasons-wrap"),
    fieldSeasonsHint: document.getElementById("field-seasons-hint"),
    fieldBudget: document.getElementById("field-budget"),
    fieldLocation: document.getElementById("field-location"),
    fieldDishes: document.getElementById("field-dishes"),
    fieldDishesPreview: document.getElementById("field-dishes-preview"),
    fieldNoteLabelText: document.getElementById("field-note-label-text"),
    fieldNote: document.getElementById("field-note"),
    fieldSourceUrl: document.getElementById("field-source-url"),
    fieldPhotoUrl: document.getElementById("field-photo-url"),
    editorPhotoPreviewWrap: document.getElementById("editor-photo-preview-wrap"),
    editorPhotoPreviewImg: document.getElementById("editor-photo-preview-img"),
    editorPhotoRemoveBtn: document.getElementById("editor-photo-remove-btn"),
    editorPhotoInput: document.getElementById("editor-photo-input"),
    editorPhotoStatus: document.getElementById("editor-photo-status"),

    // 拍照识图打卡弹窗、历史图上标签再编辑弹窗与灯箱
    cameraModal: document.getElementById("camera-modal"),
    cameraCloseBtn: document.getElementById("camera-close-btn"),
    cameraCaptureInput: document.getElementById("camera-capture-input"),
    cameraGalleryInput: document.getElementById("camera-gallery-input"),
    cameraIdleTip: document.getElementById("camera-idle-tip"),
    cameraPreviewBox: document.getElementById("camera-preview-box"),
    cameraTagStage: document.getElementById("camera-tag-stage"),
    cameraPreviewImg: document.getElementById("camera-preview-img"),
    cameraTagOverlay: document.getElementById("camera-tag-overlay"),
    cameraAddTagBtn: document.getElementById("camera-add-tag-btn"),
    cameraPreviewExportBtn: document.getElementById("camera-preview-export-btn"),
    cameraTagsEditor: document.getElementById("camera-tags-editor"),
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
    cameraSaveAsDishBtn: document.getElementById("camera-save-as-dish-btn"),

    tagEditModal: document.getElementById("tag-edit-modal"),
    tagEditCloseBtn: document.getElementById("tag-edit-close-btn"),
    tagEditCancelBtn: document.getElementById("tag-edit-cancel-btn"),
    tagEditSaveBtn: document.getElementById("tag-edit-save-btn"),
    reeditTagStage: document.getElementById("reedit-tag-stage"),
    reeditPreviewImg: document.getElementById("reedit-preview-img"),
    reeditTagOverlay: document.getElementById("reedit-tag-overlay"),
    reeditAddTagBtn: document.getElementById("reedit-add-tag-btn"),
    reeditPreviewExportBtn: document.getElementById("reedit-preview-export-btn"),
    reeditTagsEditor: document.getElementById("reedit-tags-editor"),
    reeditCheckinNote: document.getElementById("reedit-checkin-note"),

    photoLightbox: document.getElementById("photo-lightbox"),
    lightboxCloseBtn: document.getElementById("lightbox-close-btn"),
    lightboxImg: document.getElementById("lightbox-img"),
    lightboxCaption: document.getElementById("lightbox-caption"),
    lightboxDownloadBtn: document.getElementById("lightbox-download-btn"),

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
        entry_type: item.entryType === "dish" ? "dish" : "shop",
        name: item.name,
        cuisine: item.cuisine,
        scenes: Array.isArray(item.scenes) ? item.scenes : [],
        seasons: Array.isArray(item.seasons) ? item.seasons : [],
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
        entryType: row.entry_type || "shop",
        name: row.name,
        cuisine: row.cuisine,
        scenes: row.scenes,
        seasons: row.seasons,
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

    function checkinToRow(c) {
      return {
        id: c.id,
        food_item_id: c.foodItemId || null,
        item_name: c.itemName || "美味打卡",
        eaten_at: c.eatenAt || getLocalDateStr(0),
        raw_photo_url: c.rawPhotoUrl || "",
        annotated_photo_url: c.annotatedPhotoUrl || "",
        dish_tags: Array.isArray(c.dishTags) ? c.dishTags : [],
        note: c.note || "",
        created_at: Math.round(c.createdAt || Date.now()),
        updated_at: Math.round(c.updatedAt || Date.now())
      };
    }

    function rowToCheckin(row) {
      if (!row || typeof row !== "object") return null;
      return sanitizeCheckin({
        id: row.id,
        foodItemId: row.food_item_id,
        itemName: row.item_name,
        eatenAt: row.eaten_at,
        rawPhotoUrl: row.raw_photo_url,
        annotatedPhotoUrl: row.annotated_photo_url,
        dishTags: row.dish_tags,
        note: row.note,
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
        let checkinRows = [];

        const sb = ensureClient();
        if (sb) {
          const [itemsRes, stateRes, checkinsRes] = await Promise.all([
            sb.from("food_items").select("*").order("updated_at", { ascending: false }),
            sb.from("app_state").select("*").eq("id", "shared"),
            sb.from("food_checkins").select("*").order("created_at", { ascending: false }).limit(300)
          ]);
          if (itemsRes.error) throw itemsRes.error;
          if (stateRes.error) throw stateRes.error;
          rows = itemsRes.data || [];
          stateRows = stateRes.data || [];
          checkinRows = !checkinsRes.error && Array.isArray(checkinsRes.data) ? checkinsRes.data : [];
        } else {
          const [itemsData, stateData, checkinsData] = await Promise.all([
            restFetch("food_items?select=*&order=updated_at.desc"),
            restFetch("app_state?select=*&id=eq.shared"),
            restFetch("food_checkins?select=*&order=created_at.desc&limit=300").catch(() => [])
          ]);
          rows = Array.isArray(itemsData) ? itemsData : [];
          stateRows = Array.isArray(stateData) ? stateData : [];
          checkinRows = Array.isArray(checkinsData) ? checkinsData : [];
        }

        store.items = rows.map(rowToItem).filter(Boolean);
        store.todayDecision = stateRows[0] ? stateRows[0].today_decision || null : null;
        store.checkins = checkinRows.map(rowToCheckin).filter(Boolean);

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

    async function upsertCheckins(checkins) {
      const list = (Array.isArray(checkins) ? checkins : [checkins]).filter(Boolean);
      if (list.length === 0) return;
      list.forEach((c) => markLocalWrite(`chk:${c.id}`));
      const rows = list.map(checkinToRow);

      try {
        const sb = ensureClient();
        if (sb) {
          const { error } = await sb.from("food_checkins").upsert(rows, { onConflict: "id" });
          if (error) throw error;
        } else {
          await restFetch("food_checkins?on_conflict=id", {
            method: "POST",
            headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
            body: JSON.stringify(rows)
          });
        }
        setSyncUI("live", realtimeConnected ? "实时同步" : "云端已连");
      } catch (err) {
        console.warn("写入打卡记录失败：", err);
        setSyncUI("offline", "离线缓存");
      }
    }

    async function deleteCheckinById(id) {
      if (!id) return;
      markLocalWrite(`chk:${id}`);
      try {
        const sb = ensureClient();
        if (sb) {
          const { error } = await sb.from("food_checkins").delete().eq("id", id);
          if (error) throw error;
        } else {
          await restFetch(`food_checkins?id=eq.${encodeURIComponent(id)}`, { method: "DELETE" });
        }
        setSyncUI("live", realtimeConnected ? "实时同步" : "云端已连");
      } catch (err) {
        console.warn("删除云端打卡记录失败：", err);
        setSyncUI("offline", "离线缓存");
      }
    }

    function applyRealtimeCheckinChange(payload) {
      const eventType = payload.eventType;
      if (eventType === "DELETE") {
        const deletedId = payload.old && payload.old.id;
        if (!deletedId) return;
        const idx = store.checkins.findIndex((c) => c.id === deletedId);
        if (idx === -1) return;
        store.checkins.splice(idx, 1);
        saveStore(store);
        renderAll();
        return;
      }

      const incoming = rowToCheckin(payload.new);
      if (!incoming) return;

      const idx = store.checkins.findIndex((c) => c.id === incoming.id);
      if (idx >= 0) {
        if (store.checkins[idx].updatedAt > incoming.updatedAt) return;
        store.checkins[idx] = incoming;
      } else {
        store.checkins.unshift(incoming);
      }
      store.checkins.sort((a, b) => b.createdAt - a.createdAt);
      saveStore(store);
      renderAll();

      if (!isRecentLocalWrite(`chk:${incoming.id}`) && eventType === "INSERT") {
        showToast(`云端同步：朋友打卡了「${incoming.itemName}」📸`);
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
        .on("postgres_changes", { event: "*", schema: "public", table: "food_checkins" }, applyRealtimeCheckinChange)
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
      upsertCheckins,
      deleteCheckinById,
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

  /** 判断条目是否属于当前选中的抽签池（好店 / 正餐菜品 / 水果甜品） */
  function matchesPickerMode(item, mode) {
    if (mode === "shop") return item.entryType !== "dish";
    if (mode === "dish_meal") return item.entryType === "dish" && DISH_MEAL_CATEGORY_SET.has(item.cuisine);
    if (mode === "dish_treat") return item.entryType === "dish" && DISH_TREAT_CATEGORY_SET.has(item.cuisine);
    return true;
  }

  /** 根据抽签模式返回自然文案配置 */
  function getPickerModeCopy(mode) {
    if (mode === "dish_meal") {
      return {
        unit: "道",
        noun: "菜品",
        idleTitle: "今天想吃哪道菜？",
        startBtn: "帮我挑一道",
        rerollBtn: "换一道",
        checkInBtn: "就吃这个（打卡）",
        rollingLabel: "正在为你挑选今日想吃的菜…",
        onlyOne: " · 当前条件仅此一道",
        addFirst: "+ 添第一道菜"
      };
    }
    if (mode === "dish_treat") {
      return {
        unit: "款",
        noun: "水果/甜品",
        idleTitle: "今天吃点什么水果或甜品？",
        startBtn: "帮我挑一款",
        rerollBtn: "换一款",
        checkInBtn: "就吃这个（打卡）",
        rollingLabel: "正在为你挑选今日水果与甜品…",
        onlyOne: " · 当前条件仅此一款",
        addFirst: "+ 添第一款水果/甜品"
      };
    }
    return {
      unit: "家",
      noun: "好店",
      idleTitle: "今天去哪家吃好？",
      startBtn: "帮我挑一家",
      rerollBtn: "换一家",
      checkInBtn: "就吃这家（打卡）",
      rollingLabel: "正在为你挑选今日好店…",
      onlyOne: " · 当前条件仅此一家",
      addFirst: "+ 记下第一家"
    };
  }

  /** 根据当前筛选条件计算候选池（始终排除避雷项，并严格按抽签池与应季开关过滤） */
  function getPickerCandidates(overrideIgnoreRecent = false, overrideIgnoreSeason = false) {
    const { mode, scenes, cuisine, budget, statusScope, avoidRecent, onlyInSeason } = state.picker;
    const currentSeason = getCurrentSeasonKey();
    return store.items.filter((item) => {
      if (!matchesPickerMode(item, mode)) return false;
      // 避雷项天然不参与「今日吃什么」
      if (item.status === "avoid") return false;
      if (statusScope === "favorite" && item.status !== "favorite") return false;
      if (statusScope === "wishlist" && item.status !== "wishlist") return false;
      if (cuisine !== "all" && item.cuisine !== cuisine) return false;
      if (mode === "shop" && !matchesBudget(item.budget, budget)) return false;

      if (scenes.size > 0) {
        const hit = item.scenes.some((s) => scenes.has(s));
        if (!hit) return false;
      }

      if (onlyInSeason && !overrideIgnoreSeason && !isItemInSeason(item, currentSeason)) {
        return false;
      }

      if (avoidRecent && !overrideIgnoreRecent && isEatenRecently(item.lastEatenAt, 3)) {
        return false;
      }

      return true;
    });
  }

  function hasActivePickerFilters() {
    const p = state.picker;
    return (
      p.scenes.size > 0 ||
      p.cuisine !== "all" ||
      (p.mode === "shop" && p.budget !== "all") ||
      p.statusScope !== "playable"
    );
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
    const copy = getPickerModeCopy(state.picker.mode);
    const icon = CUISINE_ICON_MAP[item.cuisine] || "🍽️";
    const metaParts = [item.cuisine];
    if (item.entryType !== "dish") {
      if (item.budget) metaParts.push(`人均 ¥${item.budget}`);
      if (item.location) metaParts.push(item.location);
    } else if (item.note) {
      metaParts.push(item.note.slice(0, 18));
    }

    dom.slotStage.innerHTML = `
      <div class="slot-rolling">
        <span class="slot-rolling-label">${escapeHtml(copy.rollingLabel)}</span>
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

    const mode = state.picker.mode;
    const copy = getPickerModeCopy(mode);
    const currentSeason = getCurrentSeasonKey();
    const seasonMeta = SEASON_META_MAP[currentSeason] || SEASONS[0];
    const candidates = getPickerCandidates();
    const candidatesIgnoringRecent = getPickerCandidates(true, false);
    const candidatesIgnoringSeason = getPickerCandidates(false, true);
    const hiddenByRecentCount = Math.max(0, candidatesIgnoringRecent.length - candidates.length);
    const hiddenBySeasonCount = Math.max(0, candidatesIgnoringSeason.length - candidates.length);
    const playableTotal = store.items.filter((i) => matchesPickerMode(i, mode) && i.status !== "avoid").length;

    // 更新顶部候选统计文案
    if (playableTotal === 0) {
      dom.pickerPoolSummary.textContent = `当前池子里还没有${copy.noun}，先点击右下角添一笔吧`;
    } else {
      const notes = [];
      if (hiddenBySeasonCount > 0) {
        notes.push(`已按${seasonMeta.icon}${seasonMeta.label}滤除反季 ${hiddenBySeasonCount} ${copy.unit}`);
      }
      if (hiddenByRecentCount > 0) {
        notes.push(`避开近 3 天吃过 ${hiddenByRecentCount} ${copy.unit}`);
      }
      dom.pickerPoolSummary.textContent =
        notes.length > 0
          ? `当前条件匹配 ${candidates.length} ${copy.unit}${copy.noun}（${notes.join(" · ")}）`
          : `当前条件匹配 ${candidates.length} ${copy.unit}可选${copy.noun}`;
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

    // 优先展示已揭晓的结果卡片（若该条目仍在库中且符合当前抽签池且不是避雷）
    const activeResult = state.picker.resultId
      ? store.items.find((i) => i.id === state.picker.resultId && i.status !== "avoid" && matchesPickerMode(i, mode))
      : null;

    if (activeResult) {
      const isDish = activeResult.entryType === "dish";
      const icon = CUISINE_ICON_MAP[activeResult.cuisine] || "🍽️";
      const statusInfo = STATUS_META[activeResult.status];
      const statusLabel = isDish && activeResult.status === "favorite" ? "常吃" : statusInfo.label;

      const metaExtraHtml = isDish
        ? `<span class="meta-dot">·</span><span>${escapeHtml(activeResult.cuisine)}清单</span>`
        : `
          <span class="meta-dot">·</span>
          <span>${escapeHtml(activeResult.cuisine)}</span>
          <span class="meta-dot">·</span>
          ${activeResult.budget ? `<span class="budget-text">人均 ¥${activeResult.budget}</span>` : "<span>人均未填</span>"}
          ${activeResult.location ? `<span class="meta-dot">·</span><span>${escapeHtml(activeResult.location)}</span>` : ""}
        `;

      const scenesHtml = activeResult.scenes.length
        ? `<div class="tag-row">${activeResult.scenes.map((s) => `<span class="mini-tag">${escapeHtml(s)}</span>`).join("")}</div>`
        : "";
      const dishesHtml =
        !isDish && activeResult.dishes.length
          ? `<div class="dishes-block"><span class="dishes-label">必点</span>${activeResult.dishes
              .map((d) => `<span class="dish-pill">${escapeHtml(d)}</span>`)
              .join("")}</div>`
          : "";
      const noteHtml = activeResult.note
        ? `<p class="note-callout">${escapeHtml(activeResult.note)}</p>`
        : "";
      const photoHtml = renderFoodPhotoHtml(activeResult);
      const sourceLinkHtml = isDish ? "" : renderSourceLinkHtml(activeResult);
      const visitText =
        activeResult.visitCount > 0
          ? `已吃过 ${activeResult.visitCount} 次${activeResult.lastEatenAt ? ` · ${formatLastEaten(activeResult.lastEatenAt)}` : ""}`
          : isDish
            ? "还没打卡过，今天就安排它吧"
            : "还没去过，趁今天去拔草吧";

      const onlyOneNote = candidates.length <= 1 ? copy.onlyOne : "";
      const checkInBtnLabel = state.picker.resultCheckedInJustNow ? "今日已打卡 ✓" : copy.checkInBtn;

      const itemCheckins = store.checkins.filter((c) => c.foodItemId === activeResult.id);
      const checkinLinkHtml =
        itemCheckins.length > 0
          ? `<button type="button" class="card-visit-link" data-view-checkins="${escapeHtml(activeResult.id)}">📸 ${itemCheckins.length} 条记录</button>`
          : "";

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
                <span class="status-badge ${statusInfo.cls}">${statusLabel}</span>
                ${renderSeasonBadgeHtml(activeResult, currentSeason)}
              </div>
              <div class="meta-inline-row">
                ${renderStarsHtml(activeResult.rating)}
                ${metaExtraHtml}
              </div>
            </div>
          </div>

          ${photoHtml}
          ${scenesHtml}
          ${dishesHtml}
          ${noteHtml}
          ${sourceLinkHtml}

          <div class="result-footer">
            <span class="visit-stat">${escapeHtml(visitText)}${checkinLinkHtml}</span>
            <div class="result-actions">
              <button type="button" class="btn btn-secondary" id="slot-reroll-btn" ${candidates.length === 0 ? "disabled" : ""}>
                ${copy.rerollBtn}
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
      let emptyTitle = `当前条件下没有可选的${copy.noun}`;
      let emptySub = `可以放宽筛选条件，或添一条新${copy.noun}到清单里。`;
      let extraActionHtml = "";

      if (playableTotal === 0) {
        emptyTitle = `你的${copy.noun}池还是空的`;
        emptySub = `先记下几个爱吃的${copy.noun}，就能在这里交给命运随机揭晓。`;
        extraActionHtml = `<button type="button" class="btn btn-primary" id="slot-add-first-btn">${copy.addFirst}</button>`;
      } else if (hiddenBySeasonCount > 0) {
        emptyTitle = `符合条件的 ${hiddenBySeasonCount} ${copy.unit}目前不在${seasonMeta.label}应季期`;
        emptySub = "想吃反季水果或菜品的话，可以临时关闭「只看当季应季」开关。";
        extraActionHtml = `<button type="button" class="btn btn-primary" id="slot-include-offseason-btn">包含反季${copy.noun}</button>`;
      } else if (hiddenByRecentCount > 0) {
        emptyTitle = `符合条件的 ${hiddenByRecentCount} ${copy.unit}最近 3 天都吃过啦`;
        emptySub = "想重温的话，可以临时关闭「避开近 3 天吃过的」开关。";
        extraActionHtml = `<button type="button" class="btn btn-primary" id="slot-include-recent-btn">包含近 3 天吃过的</button>`;
      }

      const resetHtml = hasActivePickerFilters()
        ? `<button type="button" class="btn btn-secondary" id="slot-empty-reset-btn">重置筛选条件</button>`
        : "";

      dom.slotStage.innerHTML = `
        <div class="slot-empty">
          <div class="slot-emblem-row" aria-hidden="true">${mode === "dish_treat" ? "🍓" : "🍽️"}</div>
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
        <h3 class="slot-idle-title">${escapeHtml(copy.idleTitle)}</h3>
        <p class="slot-idle-sub">
          已为你准备好 <strong>${candidates.length}</strong> ${copy.unit}候选${copy.noun}，点一下交给命运揭晓。
        </p>
        <button type="button" class="btn btn-primary btn-lg" id="slot-start-btn">
          ${copy.startBtn}
        </button>
      </div>
    `;
  }

  /** 渲染「今日吃什么」下方的时令应季推荐栏目（按当前月份自动聚焦应季水果与菜品，支持四季切换预览） */
  function renderSeasonalSpotlight() {
    if (!dom.seasonalSpotlight) return;

    const currentSeason = getCurrentSeasonKey();
    const viewSeason = SEASON_META_MAP[state.picker.spotlightSeason] ? state.picker.spotlightSeason : currentSeason;
    const meta = SEASON_META_MAP[viewSeason] || SEASONS[0];
    const isRealNow = viewSeason === currentSeason;
    const monthNum = new Date().getMonth() + 1;

    const playable = store.items.filter((i) => i.status !== "avoid");
    const seasonalFruits = playable.filter((i) => i.entryType === "dish" && i.cuisine === "水果" && isItemSeasonalHighlight(i, viewSeason));
    const seasonalDishes = playable.filter(
      (i) =>
        isItemSeasonalHighlight(i, viewSeason) &&
        !(i.entryType === "dish" && i.cuisine === "水果")
    );

    const switcherHtml = SEASONS.map((s) => {
      const activeCls = s.key === viewSeason ? "is-active" : "";
      const currentCls = s.key === currentSeason ? "is-current" : "";
      return `
        <button
          type="button"
          class="season-tab-btn ${activeCls} ${currentCls}"
          data-spotlight-season="${s.key}"
          aria-pressed="${s.key === viewSeason}"
          title="${s.label}（${s.months}）${s.key === currentSeason ? " · 当前季节" : ""}"
        >${s.icon} ${s.key}</button>
      `;
    }).join("");

    const fruitPillsHtml =
      seasonalFruits.length > 0
        ? seasonalFruits
            .map(
              (item) => `
              <button type="button" class="seasonal-pill is-fruit" data-seasonal-pick="${escapeHtml(item.id)}" title="点击选中「${escapeHtml(item.name)}」查看或一键打卡">
                <span>🍓</span>
                <span>${escapeHtml(item.name)}</span>
              </button>
            `
            )
            .join("")
        : `<p class="seasonal-empty">暂未标注${meta.label}应季水果，可在编辑水果时勾选「${meta.label}」</p>`;

    const dishPillsHtml =
      seasonalDishes.length > 0
        ? seasonalDishes
            .map((item) => {
              const icon = CUISINE_ICON_MAP[item.cuisine] || "🍲";
              const sub = item.entryType === "shop" ? "好店" : item.cuisine.replace(/硬菜|下饭/g, "");
              return `
                <button type="button" class="seasonal-pill" data-seasonal-pick="${escapeHtml(item.id)}" title="点击选中「${escapeHtml(item.name)}」查看或一键打卡">
                  <span>${icon}</span>
                  <span>${escapeHtml(item.name)}</span>
                  <span class="seasonal-pill-sub">${escapeHtml(sub)}</span>
                </button>
              `;
            })
            .join("")
        : `<p class="seasonal-empty">暂未标注${meta.label}特色菜品，日常家常菜四季皆宜</p>`;

    const titleCopy = isRealNow ? `${monthNum} 月${meta.label}时令推荐` : `${meta.label}时令预览（${meta.months}）`;
    const nowTagHtml = isRealNow ? '<span class="seasonal-now-tag">当前正鲜</span>' : "";

    dom.seasonalSpotlight.innerHTML = `
      <div class="seasonal-head">
        <div class="seasonal-title-wrap">
          <span class="seasonal-emblem" aria-hidden="true">${meta.icon}</span>
          <div>
            <h3 class="seasonal-title">${escapeHtml(titleCopy)}${nowTagHtml}</h3>
            <p class="seasonal-sub">${escapeHtml(meta.tagline)} · 点任意一项可直接查看并打卡</p>
          </div>
        </div>
        <div class="seasonal-switcher" role="group" aria-label="切换查看四季应季推荐">${switcherHtml}</div>
      </div>

      <div class="seasonal-rows">
        <div class="seasonal-row">
          <div class="seasonal-row-head">
            <span class="seasonal-row-label">🍓 ${meta.label}应季水果 <span class="seasonal-row-count">${seasonalFruits.length} 种</span></span>
            ${
              seasonalFruits.length > 0
                ? `<button type="button" class="seasonal-roll-btn" data-seasonal-roll="fruit">🎲 抽一个应季水果</button>`
                : ""
            }
          </div>
          <div class="seasonal-pills">${fruitPillsHtml}</div>
        </div>

        <div class="seasonal-row">
          <div class="seasonal-row-head">
            <span class="seasonal-row-label">🍲 ${meta.label}应季菜品与好味 <span class="seasonal-row-count">${seasonalDishes.length} 项</span></span>
            ${
              seasonalDishes.length > 0
                ? `<button type="button" class="seasonal-roll-btn" data-seasonal-roll="dish">🎲 抽一道应季好味</button>`
                : ""
            }
          </div>
          <div class="seasonal-pills">${dishPillsHtml}</div>
        </div>
      </div>
    `;
  }

  /** 从时令推荐栏随机抽取指定季节的应季水果或菜品并在上方舞台揭晓 */
  function rollFromSeasonalSpotlight(kind) {
    const currentSeason = getCurrentSeasonKey();
    const viewSeason = SEASON_META_MAP[state.picker.spotlightSeason] ? state.picker.spotlightSeason : currentSeason;
    const meta = SEASON_META_MAP[viewSeason] || SEASONS[0];
    const playable = store.items.filter((i) => i.status !== "avoid");

    const pool =
      kind === "fruit"
        ? playable.filter((i) => i.entryType === "dish" && i.cuisine === "水果" && isItemSeasonalHighlight(i, viewSeason))
        : playable.filter((i) => isItemSeasonalHighlight(i, viewSeason) && !(i.entryType === "dish" && i.cuisine === "水果"));

    if (pool.length === 0) {
      showToast(`${meta.label}暂时没有可抽选的应季条目`);
      return;
    }

    const picked = pool[Math.floor(Math.random() * pool.length)];
    focusItemOnPickerStage(picked, viewSeason !== currentSeason ? `已为你预览${meta.label}应季推荐「${picked.name}」` : "");
  }

  /** 将某个推荐条目直接展示到「今日吃什么」舞台，方便立刻查看与打卡 */
  function focusItemOnPickerStage(item, customToast = "") {
    if (!item) return;
    cancelSlotRoll();
    if (item.entryType === "dish") {
      state.picker.mode = DISH_TREAT_CATEGORY_SET.has(item.cuisine) ? "dish_treat" : "dish_meal";
    } else {
      state.picker.mode = "shop";
    }
    state.picker.cuisine = "all";
    state.picker.scenes.clear();
    state.picker.budget = "all";
    state.picker.resultId = item.id;
    state.picker.resultCheckedInJustNow = false;
    renderCounts();
    renderPickerFilterControls();
    renderSlotStage();
    if (dom.slotStage) {
      dom.slotStage.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    if (customToast) {
      showToast(customToast);
    }
  }

  /* ========================================================================
     9. 打卡与状态联动处理（同步记录至打卡历史表）
     ======================================================================== */
  function createCheckinRecord(item, extra = {}) {
    const now = Date.now();
    const todayStr = extra.eatenAt || getLocalDateStr(0);
    const dishTags = Array.isArray(extra.dishTags)
      ? extra.dishTags.map((t, idx) => sanitizeDishTag(t, idx)).filter(Boolean)
      : [];
    const rawPhotoUrl = sanitizeHttpUrl(extra.rawPhotoUrl || "");
    const annotatedPhotoUrl = sanitizeHttpUrl(extra.annotatedPhotoUrl || "") || rawPhotoUrl;

    const record = sanitizeCheckin({
      id: generateCheckinId(),
      foodItemId: item ? item.id : null,
      itemName: item ? item.name : (extra.itemName || "美味打卡"),
      eatenAt: todayStr,
      rawPhotoUrl,
      annotatedPhotoUrl,
      dishTags,
      note: String(extra.note || "").trim().slice(0, 160),
      createdAt: now,
      updatedAt: now
    });

    if (record) {
      store.checkins.unshift(record);
      CloudSync.upsertCheckins(record);
    }
    return record;
  }

  function handleCheckIn(id, fromPicker = false, checkinMeta = null) {
    const item = store.items.find((i) => i.id === id);
    if (!item) return;

    const wasWishlist = item.status === "wishlist";
    const todayStr = getLocalDateStr(0);

    item.visitCount = (item.visitCount || 0) + 1;
    item.lastEatenAt = todayStr;
    item.updatedAt = Date.now();

    let createdRecord = null;
    if (checkinMeta && typeof checkinMeta === "object") {
      const displayPhoto = sanitizeHttpUrl(checkinMeta.annotatedPhotoUrl || checkinMeta.rawPhotoUrl || "");
      if (displayPhoto) {
        item.photoUrl = displayPhoto;
      }
      // 将本次标注的菜品名称同步沉淀进店铺的「必点菜」标签中
      if (item.entryType !== "dish" && Array.isArray(checkinMeta.dishTags) && checkinMeta.dishTags.length > 0) {
        const merged = Array.from(
          new Set([
            ...(Array.isArray(item.dishes) ? item.dishes : []),
            ...checkinMeta.dishTags.map((t) => String(t.label || "").trim()).filter(Boolean)
          ])
        ).slice(0, 12);
        item.dishes = merged;
      }
      createdRecord = createCheckinRecord(item, checkinMeta);
    } else {
      createdRecord = createCheckinRecord(item, { eatenAt: todayStr });
    }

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

    const previewUrl = createdRecord && (createdRecord.annotatedPhotoUrl || createdRecord.rawPhotoUrl);
    if (previewUrl && checkinMeta && checkinMeta.showPhotoToast) {
      showToast(`已打卡「${item.name}」并生成带标美食图 📸`, {
        actionLabel: "查看成图",
        onAction: () => {
          openPhotoLightbox(previewUrl, `${item.name} · ${todayStr}`, `${item.name}-${todayStr}.jpg`);
        }
      });
      return;
    }

    if (wasWishlist) {
      const targetLabel = item.entryType === "dish" ? "常吃" : "常去";
      showToast(`已打卡「${item.name}」！好吃的话要顺手转为「${targetLabel}」吗？`, {
        actionLabel: `转为${targetLabel}`,
        onAction: () => {
          const target = store.items.find((i) => i.id === id);
          if (!target) return;
          target.status = "favorite";
          target.updatedAt = Date.now();
          saveStore(store);
          renderAll();
          CloudSync.upsertItems(target);
          showToast(`「${target.name}」已转为「${targetLabel}」✓`);
        }
      });
    } else {
      showToast(`已打卡「${item.name}」，第 ${item.visitCount} 次记录，祝享用愉快！`);
    }
  }

  /* ========================================================================
     10. 视图二：美食攻略库渲染与筛选排序（支持「好店攻略」/「菜品与水果」双模式）
     ======================================================================== */
  function getLibraryModeItems() {
    const mode = state.library.mode;
    return store.items.filter((item) => (mode === "dish" ? item.entryType === "dish" : item.entryType !== "dish"));
  }

  function getFilteredLibraryItems() {
    const { query, status, cuisine, sort } = state.library;
    const kw = query.trim().toLowerCase();

    const list = getLibraryModeItems().filter((item) => {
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
      if (sort === "budget_asc" && state.library.mode === "shop") {
        const ba = a.budget ?? Number.MAX_SAFE_INTEGER;
        const bb = b.budget ?? Number.MAX_SAFE_INTEGER;
        return ba - bb || b.updatedAt - a.updatedAt;
      }
      return b.updatedAt - a.updatedAt;
    });

    return list;
  }

  function syncLibraryModeControls() {
    const isDish = state.library.mode === "dish";

    if (dom.libraryModeTabs) {
      dom.libraryModeTabs.querySelectorAll("[data-lib-mode]").forEach((btn) => {
        const active = btn.dataset.libMode === state.library.mode;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-selected", String(active));
      });
    }

    if (dom.libraryDesc) {
      dom.libraryDesc.textContent = isDish
        ? "按水果、河鲜海鲜、家常小炒、夜宵烧烤等大类整理爱吃的单品，支持单类直抽"
        : "收藏值得回访的小店、必点菜、人均预算与来源原帖攻略";
    }

    if (dom.librarySearchInput) {
      dom.librarySearchInput.placeholder = isDish
        ? "搜水果名、菜名、大类、备注…"
        : "搜店名、必点菜、商圈、简评…";
    }

    // 同步分类下拉菜单选项
    const list = isDish ? DISH_CATEGORIES : SHOP_CUISINES;
    const allLabel = isDish ? "全部大类" : "全部菜系";
    const validSet = new Set(list.map((c) => c.name));
    if (state.library.cuisine !== "all" && !validSet.has(state.library.cuisine)) {
      state.library.cuisine = "all";
    }
    dom.libraryCuisineSelect.innerHTML =
      `<option value="all">${allLabel}</option>` +
      list.map((c) => `<option value="${escapeHtml(c.name)}">${c.icon} ${escapeHtml(c.name)}</option>`).join("");
    dom.libraryCuisineSelect.value = state.library.cuisine;

    // 菜品模式隐藏“人均从低到高”排序项
    const budgetOpt = dom.librarySortSelect.querySelector('option[value="budget_asc"]');
    if (budgetOpt) {
      budgetOpt.hidden = isDish;
      budgetOpt.disabled = isDish;
    }
    if (isDish && state.library.sort === "budget_asc") {
      state.library.sort = "updated";
      dom.librarySortSelect.value = "updated";
    }
  }

  function renderLibraryStatusTabs() {
    const modeItems = getLibraryModeItems();
    const isDish = state.library.mode === "dish";
    const counts = {
      all: modeItems.length,
      wishlist: modeItems.filter((i) => i.status === "wishlist").length,
      favorite: modeItems.filter((i) => i.status === "favorite").length,
      avoid: modeItems.filter((i) => i.status === "avoid").length
    };

    const tabs = [
      { key: "all", label: "全部" },
      { key: "wishlist", label: "种草" },
      { key: "favorite", label: isDish ? "常吃" : "常去" },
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

  /** 渲染「菜品与水果」分组清单墙 */
  function renderDishBoard(items) {
    dom.libraryGrid.classList.add("is-dish-board");

    // 按 DISH_CATEGORIES 预定顺序分组，仅展示有内容的分组
    const grouped = new Map();
    DISH_CATEGORIES.forEach((cat) => grouped.set(cat.name, []));
    items.forEach((item) => {
      const cat = DISH_CATEGORY_ICON_MAP[item.cuisine] ? item.cuisine : "家常下饭小炒";
      grouped.get(cat).push(item);
    });

    const currentSeason = getCurrentSeasonKey();
    const groupsHtml = [];
    for (const cat of DISH_CATEGORIES) {
      const rawGroupItems = grouped.get(cat.name) || [];
      if (rawGroupItems.length === 0) continue;

      // 当季应季水果与菜品自动排在前面，反季条目靠后，方便一眼挑选
      const groupItems = [...rawGroupItems].sort((a, b) => {
        const aScore = isItemSeasonalHighlight(a, currentSeason) ? 2 : isItemInSeason(a, currentSeason) ? 1 : 0;
        const bScore = isItemSeasonalHighlight(b, currentSeason) ? 2 : isItemInSeason(b, currentSeason) ? 1 : 0;
        return bScore - aScore;
      });

      const playableCount = groupItems.filter((i) => i.status !== "avoid").length;
      const chipsHtml = groupItems
        .map((item) => {
          const avoidCls = item.status === "avoid" ? "is-avoid" : "";
          const wishCls = item.status === "wishlist" ? "is-wishlist" : "";
          const safePhoto = sanitizeHttpUrl(item.photoUrl);
          const thumbHtml = safePhoto
            ? `<button type="button" class="dish-chip-thumb" data-zoom-photo="${escapeHtml(safePhoto)}" data-zoom-caption="${escapeHtml(item.name)}" aria-label="查看 ${escapeHtml(item.name)} 实拍图"><img src="${escapeHtml(safePhoto)}" alt="${escapeHtml(item.name)}" loading="lazy" /></button>`
            : "";
          const statusDotHtml =
            item.status === "wishlist"
              ? '<span class="dish-chip-status-dot is-wishlist" title="种草"></span>'
              : item.status === "avoid"
                ? '<span class="dish-chip-status-dot is-avoid" title="避雷"></span>'
                : "";
          const seasonBadgeHtml = renderSeasonBadgeHtml(item, currentSeason);
          const visitsHtml =
            item.visitCount > 0 ? `<span class="dish-chip-meta" title="已吃过 ${item.visitCount} 次">×${item.visitCount}</span>` : "";
          const checkBtnHtml =
            item.status !== "avoid"
              ? `<button type="button" class="dish-op-btn is-checkin" data-card-checkin="${escapeHtml(item.id)}" title="今日打卡 +1">打卡</button>`
              : "";

          return `
            <div class="dish-chip-card ${avoidCls} ${wishCls}" title="${escapeHtml(item.note || item.name)}">
              ${thumbHtml}
              <button type="button" class="dish-chip-main" data-card-edit="${escapeHtml(item.id)}">
                ${statusDotHtml}
                <span class="dish-chip-name">${escapeHtml(item.name)}</span>
                ${seasonBadgeHtml}
                ${visitsHtml}
              </button>
              <div class="dish-chip-ops">
                ${checkBtnHtml}
                <button type="button" class="dish-op-btn" data-card-edit="${escapeHtml(item.id)}" aria-label="编辑 ${escapeHtml(item.name)}" title="编辑">✎</button>
                <button type="button" class="dish-op-btn is-delete" data-card-delete="${escapeHtml(item.id)}" aria-label="删除 ${escapeHtml(item.name)}" title="删除">×</button>
              </div>
            </div>
          `;
        })
        .join("");

      const rollBtnHtml =
        playableCount > 0
          ? `<button type="button" class="dish-group-btn is-accent" data-group-roll="${escapeHtml(cat.name)}">🎲 抽一个</button>`
          : "";

      groupsHtml.push(`
        <section class="dish-group-card" aria-label="${escapeHtml(cat.name)}清单">
          <div class="dish-group-head">
            <div class="dish-group-title-wrap">
              <span class="dish-group-icon" aria-hidden="true">${cat.icon}</span>
              <h3 class="dish-group-title">${escapeHtml(cat.name)}</h3>
              <span class="dish-group-count">${groupItems.length} 项</span>
            </div>
            <div class="dish-group-actions">
              ${rollBtnHtml}
              <button type="button" class="dish-group-btn" data-group-add="${escapeHtml(cat.name)}">＋ 添加</button>
            </div>
          </div>
          <div class="dish-items-wall">${chipsHtml}</div>
        </section>
      `);
    }

    dom.libraryGrid.innerHTML = groupsHtml.join("");
  }

  function renderLibrary() {
    syncLibraryModeControls();
    renderLibraryStatusTabs();

    const isDish = state.library.mode === "dish";

    // 更新示例提示条
    const sampleCount = store.items.filter((i) => i.isSample).length;
    if (sampleCount > 0 && !isDish) {
      dom.sampleBannerCopy.textContent = `当前包含 ${sampleCount} 条内置示例美食，熟悉后可一键清空（不影响你的自建记录）`;
      dom.sampleBanner.classList.remove("is-hidden");
    } else {
      dom.sampleBanner.classList.add("is-hidden");
    }

    // 搜索清空按钮显隐
    dom.librarySearchClear.classList.toggle("is-hidden", !state.library.query.trim());

    const items = getFilteredLibraryItems();

    if (items.length === 0) {
      dom.libraryGrid.classList.remove("is-dish-board");
      const hasFilter =
        state.library.query.trim() !== "" ||
        state.library.status !== "all" ||
        state.library.cuisine !== "all";

      dom.libraryGrid.innerHTML = `
        <div class="library-empty">
          <div class="library-empty-icon" aria-hidden="true">${hasFilter ? "🔍" : isDish ? "🍓" : "📖"}</div>
          <h3>${hasFilter ? "没有找到匹配的记录" : isDish ? "菜品与水果清单还是空的" : "好店攻略库还是空的"}</h3>
          <p>${
            hasFilter
              ? "换个关键词或放宽筛选条件试试看"
              : isDish
                ? "点击下方按钮，按水果、家常小炒、夜宵烧烤等大类批量添入爱吃的单品"
                : "点一下右下角的「+ 记一家」，开始记录你的私藏美味"
          }</p>
          ${
            hasFilter
              ? '<button type="button" class="btn btn-secondary btn-sm" id="lib-reset-filter-btn">清空筛选条件</button>'
              : `<button type="button" class="btn btn-primary btn-sm" id="lib-add-first-btn">${isDish ? "+ 添第一批菜品/水果" : "+ 记下第一家"}</button>`
          }
        </div>
      `;
      return;
    }

    if (isDish) {
      renderDishBoard(items);
      return;
    }

    dom.libraryGrid.classList.remove("is-dish-board");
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

        const itemCheckinCount = store.checkins.filter((c) => c.foodItemId === item.id).length;
        const checkinLinkHtml =
          itemCheckinCount > 0
            ? `<button type="button" class="card-visit-link" data-view-checkins="${escapeHtml(item.id)}" title="查看该店的打卡记录与菜品照片">📸 ${itemCheckinCount}</button>`
            : "";

        return `
          <article class="food-card ${avoidCls}">
            <div class="card-head">
              <div class="cuisine-avatar cuisine-avatar-sm" aria-hidden="true">${icon}</div>
              <div class="card-title-wrap">
                <div class="card-title-top">
                  <h3 class="card-name">${escapeHtml(item.name)}${sampleTag}</h3>
                  <div style="display:inline-flex;align-items:center;gap:5px;flex-shrink:0;">
                    ${renderSeasonBadgeHtml(item)}
                    <span class="status-badge ${statusInfo.cls}">${statusInfo.label}</span>
                  </div>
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
              <span class="card-visit-meta">${escapeHtml(visitMeta)}${checkinLinkHtml}</span>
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
     11. 新增 / 编辑抽屉表单逻辑（支持「记一家店」与「记菜品/水果」双模式及批量添加）
     ======================================================================== */
  function renderEditorBatchPreview() {
    if (!dom.fieldBatchPreview) return;
    const isBatchMode = state.editor.mode === "create" && state.editor.entryType === "dish";
    if (!isBatchMode) {
      dom.fieldBatchPreview.innerHTML = "";
      dom.fieldBatchPreview.classList.add("is-hidden");
      return;
    }
    const names = parseBatchNamesInput(dom.fieldName.value);
    if (names.length <= 1) {
      dom.fieldBatchPreview.innerHTML = "";
      dom.fieldBatchPreview.classList.add("is-hidden");
      return;
    }
    dom.fieldBatchPreview.classList.remove("is-hidden");
    const manualSeasons = state.editor.seasonsTouchedByUser ? Array.from(state.editor.seasons) : null;
    dom.fieldBatchPreview.innerHTML =
      `<span class="dishes-label">将批量添 ${names.length} 项</span>` +
      names
        .map((n) => {
          const itemSeasons = manualSeasons !== null ? manualSeasons : inferSeasonsFromText(n, "dish", state.editor.cuisine);
          const tag = itemSeasons.length > 0 ? `<span class="dish-pill-season">${formatSeasonsShort(itemSeasons)}</span>` : "";
          return `<span class="dish-pill">${escapeHtml(n)}${tag}</span>`;
        })
        .join("");
  }

  /** 根据表单当前输入自动推断并更新应季时令（仅在用户尚未手动点选季节时生效） */
  function autoSyncEditorSeasonsFromInputs() {
    if (state.editor.mode !== "create" || state.editor.seasonsTouchedByUser) {
      renderEditorSeasonsHint();
      return;
    }

    const rawName = (dom.fieldName ? dom.fieldName.value : "").trim();
    const isBatchDish = state.editor.entryType === "dish" && parseBatchNamesInput(rawName).length > 1;

    if (isBatchDish) {
      // 批量添加时逐条分别识别，胶囊区清空表示“按名称逐项自动识季”
      state.editor.seasons = new Set();
      renderEditorSeasons();
      return;
    }

    const searchParts = [rawName];
    if (state.editor.entryType !== "dish") {
      if (dom.fieldDishes) searchParts.push(dom.fieldDishes.value);
      if (dom.fieldNote) searchParts.push(dom.fieldNote.value);
    }

    const inferred = inferSeasonsFromText(searchParts.join(" "), state.editor.entryType, state.editor.cuisine);
    state.editor.seasons = new Set(inferred);
    renderEditorSeasons();
  }

  function renderEditorSeasonsHint() {
    if (!dom.fieldSeasonsHint) return;
    dom.fieldSeasonsHint.classList.remove("season-auto-hint");

    const rawName = (dom.fieldName ? dom.fieldName.value : "").trim();
    const isBatchDish = state.editor.mode === "create" && state.editor.entryType === "dish" && parseBatchNamesInput(rawName).length > 1;

    if (state.editor.seasonsTouchedByUser) {
      const selected = Array.from(state.editor.seasons);
      dom.fieldSeasonsHint.textContent = selected.length > 0 ? `已手动设为：${selected.join("/")}季` : "已手动设为：四季皆宜";
      return;
    }

    if (isBatchDish) {
      dom.fieldSeasonsHint.textContent = "✨ 批量模式：保存时将按每项名称自动识季（手点下方可统一覆盖）";
      dom.fieldSeasonsHint.classList.add("season-auto-hint");
      return;
    }

    if (state.editor.mode === "create") {
      const selected = Array.from(state.editor.seasons);
      if (selected.length > 0) {
        dom.fieldSeasonsHint.textContent = `✨ 已自动识别：${selected.join("/")}季（可点选微调）`;
        dom.fieldSeasonsHint.classList.add("season-auto-hint");
      } else if (rawName) {
        dom.fieldSeasonsHint.textContent = "自动判定：四季皆宜（如属时令可手动点选）";
      } else {
        dom.fieldSeasonsHint.textContent = "输入名称自动识季，留空则四季皆宜";
      }
      return;
    }

    dom.fieldSeasonsHint.textContent = "选填，不选表示四季皆宜";
  }

  function applyEditorEntryTypeUI() {
    const isDish = state.editor.entryType === "dish";
    const isCreate = state.editor.mode === "create";

    if (dom.foodForm) {
      dom.foodForm.classList.toggle("food-form-is-dish", isDish);
    }

    if (dom.fieldEntryTypeGroup) {
      dom.fieldEntryTypeGroup.querySelectorAll("[data-entry-type]").forEach((btn) => {
        const active = btn.dataset.entryType === state.editor.entryType;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-checked", String(active));
      });
    }

    if (dom.editorModalTitle) {
      if (isCreate) {
        dom.editorModalTitle.textContent = isDish ? "添加菜品 / 水果清单" : "记下一家好味道";
      } else {
        dom.editorModalTitle.textContent = isDish ? "编辑菜品 / 水果" : "编辑美食攻略";
      }
    }

    if (dom.fieldNameLabelText) {
      dom.fieldNameLabelText.textContent = isDish ? "菜品 / 水果名称" : "店名 / 档口";
    }
    if (dom.fieldNameBatchHint) {
      dom.fieldNameBatchHint.classList.toggle("is-hidden", !(isDish && isCreate));
    }
    if (dom.fieldName) {
      dom.fieldName.placeholder = isDish
        ? isCreate
          ? "例如：蓝莓、草莓、车厘子（分隔可一次添多个）"
          : "例如：水蜜桃(软)、辣炒花螺"
        : "例如：阿明潮汕牛肉火锅、楼下拌面铺";
    }
    if (dom.fieldCuisineLabelText) {
      dom.fieldCuisineLabelText.textContent = isDish ? "所属大类" : "菜系分类";
    }
    if (dom.fieldNoteLabelText) {
      dom.fieldNoteLabelText.textContent = isDish ? "口味偏好 / 备注（选填）" : "一句话攻略 / 简评";
    }
    if (dom.fieldNote) {
      dom.fieldNote.placeholder = isDish
        ? "例如：偏爱软桃、微辣多葱、哪家外卖家常菜做得最好吃…"
        : "排队技巧、口味偏好、点单避坑或外卖包装情况…";
    }

    // 状态文案微调（常去 / 常吃）
    const favBtn = dom.fieldStatusGroup && dom.fieldStatusGroup.querySelector('[data-status="favorite"]');
    if (favBtn) {
      favBtn.textContent = isDish ? "常吃" : "常去";
    }

    // 校验当前选中的分类归属当前模式
    if (isDish) {
      if (!DISH_CATEGORY_ICON_MAP[state.editor.cuisine]) {
        state.editor.cuisine = mapToDishCategory(state.editor.cuisine);
      }
    } else if (!SHOP_CUISINE_ICON_MAP[state.editor.cuisine]) {
      state.editor.cuisine = mapToShopCuisine(state.editor.cuisine);
    }

    renderEditorCuisineGrid();
    renderEditorBatchPreview();
  }

  function renderEditorCuisineGrid() {
    const isDish = state.editor.entryType === "dish";
    const list = isDish ? DISH_CATEGORIES : SHOP_CUISINES;
    dom.fieldCuisineGrid.classList.toggle("is-dish-grid", isDish);

    dom.fieldCuisineGrid.innerHTML = list
      .map((c) => {
        const active = state.editor.cuisine === c.name ? "is-active" : "";
        return `
          <button type="button" class="cuisine-option ${active}" data-cuisine-opt="${escapeHtml(c.name)}" role="radio" aria-checked="${state.editor.cuisine === c.name}">
            <span class="cuisine-option-icon" aria-hidden="true">${c.icon}</span>
            <span>${escapeHtml(c.name)}</span>
          </button>
        `;
      })
      .join("");
  }

  function renderEditorScenes() {
    dom.fieldScenesWrap.innerHTML = SCENES.map((scene) => {
      const active = state.editor.scenes.has(scene) ? "is-active" : "";
      return `<button type="button" class="chip-btn ${active}" data-editor-scene="${escapeHtml(scene)}" aria-pressed="${state.editor.scenes.has(scene)}">${escapeHtml(scene)}</button>`;
    }).join("");
  }

  function renderEditorSeasons() {
    if (!dom.fieldSeasonsWrap) return;
    dom.fieldSeasonsWrap.innerHTML = SEASONS.map((s) => {
      const active = state.editor.seasons.has(s.key) ? "is-active" : "";
      return `<button type="button" class="chip-btn ${active}" data-editor-season="${s.key}" aria-pressed="${state.editor.seasons.has(s.key)}">${s.icon} ${s.label}（${s.months}）</button>`;
    }).join("");
    renderEditorSeasonsHint();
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

    state.editor.entryType = "shop";
    if (d.name) {
      dom.fieldName.value = d.name;
      dom.fieldNameError.classList.add("is-hidden");
    }
    state.editor.status = STATUS_META[d.status] ? d.status : "wishlist";
    state.editor.rating = Number.isFinite(Number(d.rating)) ? Number(d.rating) : 0;
    state.editor.cuisine = SHOP_CUISINE_ICON_MAP[d.cuisine] ? d.cuisine : "其他风味";
    state.editor.scenes = new Set(Array.isArray(d.scenes) && d.scenes.length ? d.scenes.filter((s) => SCENES.includes(s)) : ["堂食"]);

    dom.fieldBudget.value = d.budget ?? "";
    dom.fieldLocation.value = d.location || "";
    dom.fieldDishes.value = Array.isArray(d.dishes) ? d.dishes.join("、") : "";
    dom.fieldNote.value = d.note || "";
    dom.fieldSourceUrl.value = d.sourceUrl || "";
    dom.fieldSourcePlatform.value = d.sourcePlatform || "";

    const inferredSeasons = Array.isArray(d.seasons) && d.seasons.length
      ? d.seasons.filter((s) => VALID_SEASON_KEYS.includes(s))
      : inferSeasonsFromText(
          [d.name || "", ...(Array.isArray(d.dishes) ? d.dishes : []), d.note || ""].join(" "),
          "shop",
          state.editor.cuisine
        );
    state.editor.seasons = new Set(inferredSeasons);
    state.editor.seasonsTouchedByUser = false;

    applyEditorEntryTypeUI();
    renderEditorStatusButtons();
    renderEditorStars();
    renderEditorScenes();
    renderEditorSeasons();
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
     11.5 拍照识图打标、Canvas 成图生成、历史标签再编辑与打卡相册模块
     ======================================================================== */

  /** 安全加载任意图片（含远程 HTTPS 图片转为同源 Blob ObjectURL，杜绝 Canvas 跨域污染） */
  async function loadImageForCanvas(sourceUrl) {
    const src = String(sourceUrl || "").trim();
    if (!src) throw new Error("缺少图片地址");

    let objectUrl = "";
    let loadUrl = src;
    if (!src.startsWith("data:") && !src.startsWith("blob:")) {
      const resp = await fetch(src, { mode: "cors" });
      if (!resp.ok) throw new Error("加载原图失败");
      const blob = await resp.blob();
      objectUrl = URL.createObjectURL(blob);
      loadUrl = objectUrl;
    }

    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        resolve(img);
      };
      img.onerror = () => {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
        reject(new Error("原图解码失败"));
      };
      img.src = loadUrl;
    });
  }

  /** 绘制圆角矩形路径（兼容所有浏览器） */
  function traceRoundRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  /** 将原图 + 编辑后的菜品标签实时渲染为高清带标打卡图片（JPEG Blob + DataURL） */
  async function renderTaggedPhotoBlob(sourceUrl, dishTags = [], meta = {}) {
    const img = await loadImageForCanvas(sourceUrl);
    let w = img.naturalWidth || img.width;
    let h = img.naturalHeight || img.height;
    const maxEdge = 1200;
    if (w > maxEdge || h > maxEdge) {
      const ratio = Math.min(maxEdge / w, maxEdge / h);
      w = Math.max(1, Math.round(w * ratio));
      h = Math.max(1, Math.round(h * ratio));
    }

    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#211C18";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    const scale = Math.max(0.75, Math.min(1.45, Math.max(w, h) / 900));
    const fontSize = Math.round(24 * scale);
    const padX = Math.round(16 * scale);
    const padY = Math.round(9 * scale);
    const stemLen = Math.round(18 * scale);
    const dotRadius = Math.round(8 * scale);
    const margin = Math.round(14 * scale);
    const fontFamily = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';

    const cleanTags = (Array.isArray(dishTags) ? dishTags : [])
      .map((t, idx) => sanitizeDishTag(t, idx))
      .filter(Boolean);

    cleanTags.forEach((tag) => {
      const px = (tag.x / 100) * w;
      const py = (tag.y / 100) * h;
      const flipLeft = tag.x > 62;

      ctx.save();
      ctx.font = `600 ${fontSize}px ${fontFamily}`;
      const textWidth = ctx.measureText(tag.label).width;
      const pillW = Math.min(w - margin * 2, Math.round(textWidth + padX * 2));
      const pillH = Math.round(fontSize + padY * 2);

      let pillX = flipLeft ? px - stemLen - pillW : px + stemLen;
      let pillY = py - pillH / 2;

      // 边界防裁切保护，确保任何位置标签文字完整可见
      if (pillX < margin) pillX = margin;
      if (pillX + pillW > w - margin) pillX = w - margin - pillW;
      if (pillY < margin) pillY = margin;
      if (pillY + pillH > h - margin) pillY = h - margin - pillH;

      // 1) 白色细连接线
      const stemEndX = flipLeft ? pillX + pillW : pillX;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(stemEndX, pillY + pillH / 2);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
      ctx.lineWidth = Math.max(1.8, 2.2 * scale);
      ctx.shadowColor = "rgba(0, 0, 0, 0.42)";
      ctx.shadowBlur = 4 * scale;
      ctx.stroke();

      // 2) 圆角半透明深咖色胶囊标签
      ctx.shadowColor = "rgba(0, 0, 0, 0.36)";
      ctx.shadowBlur = 12 * scale;
      ctx.shadowOffsetY = 3 * scale;
      traceRoundRect(ctx, pillX, pillY, pillW, pillH, pillH / 2);
      ctx.fillStyle = "rgba(31, 25, 21, 0.82)";
      ctx.fill();

      ctx.shadowColor = "transparent";
      ctx.lineWidth = Math.max(1.2, 1.5 * scale);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.38)";
      ctx.stroke();

      // 3) 清晰白色菜品名
      ctx.fillStyle = "#FFFFFF";
      ctx.textBaseline = "middle";
      ctx.textAlign = "left";
      ctx.fillText(tag.label, pillX + padX, pillY + pillH / 2 + 1, pillW - padX * 2);

      // 4) 锚点外光晕 + 白环 + 焦糖橙圆点
      ctx.beginPath();
      ctx.arc(px, py, dotRadius * 1.55, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255, 255, 255, 0.38)";
      ctx.fill();

      ctx.beginPath();
      ctx.arc(px, py, dotRadius, 0, Math.PI * 2);
      ctx.fillStyle = "#D96B27";
      ctx.fill();
      ctx.lineWidth = Math.max(2, 2.8 * scale);
      ctx.strokeStyle = "#FFFFFF";
      ctx.stroke();
      ctx.restore();
    });

    // 右下角轻量暖白食谱风打卡水印（不遮挡主体菜品）
    const dateStamp = (meta.dateStr || getLocalDateStr(0)).replace(/-/g, ".");
    const stampTitle = meta.title ? `${String(meta.title).slice(0, 14)} · ${dateStamp}` : `食单 · ${dateStamp}`;
    ctx.save();
    const wmSize = Math.round(16 * scale);
    ctx.font = `600 ${wmSize}px ${fontFamily}`;
    const wmText = `🍲 ${stampTitle}`;
    const wmW = Math.round(ctx.measureText(wmText).width + 20 * scale);
    const wmH = Math.round(wmSize + 12 * scale);
    const wmX = w - wmW - margin;
    const wmY = h - wmH - margin;
    traceRoundRect(ctx, wmX, wmY, wmW, wmH, wmH / 2);
    ctx.fillStyle = "rgba(31, 25, 21, 0.56)";
    ctx.fill();
    ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
    ctx.textBaseline = "middle";
    ctx.fillText(wmText, wmX + 10 * scale, wmY + wmH / 2 + 0.5);
    ctx.restore();

    const dataUrl = canvas.toDataURL("image/jpeg", 0.88);
    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("成图导出失败"))),
        "image/jpeg",
        0.88
      );
    });
    return { blob, dataUrl };
  }

  /** 下载或分享保存美食成图（兼容桌面浏览器与 iPhone Safari/PWA） */
  async function downloadImageUrl(url, filename = "shidan-food.jpg") {
    const safe = String(url || "").trim();
    if (!safe) return;
    const cleanName = String(filename || "shidan-food.jpg").replace(/[\\/:*?"<>|\s]+/g, "_");

    try {
      let blob;
      if (safe.startsWith("data:")) {
        const resp = await fetch(safe);
        blob = await resp.blob();
      } else {
        const resp = await fetch(safe, { mode: "cors" });
        if (!resp.ok) throw new Error("fetch failed");
        blob = await resp.blob();
      }

      // iPhone PWA 支持原生系统分享保存到「照片」
      const isIos = /iPhone|iPad|iPod/i.test(window.navigator.userAgent || "");
      if (isIos && navigator.share && typeof File === "function") {
        const file = new File([blob], cleanName, { type: blob.type || "image/jpeg" });
        if (!navigator.canShare || navigator.canShare({ files: [file] })) {
          try {
            await navigator.share({ files: [file], title: "食单 · 带标签美食图" });
            showToast("已调起系统分享，可直接点「存储图像」✓");
            return;
          } catch (shareErr) {
            if (shareErr && shareErr.name === "AbortError") return;
          }
        }
      }

      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = cleanName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 2500);
      showToast("已开始保存图片（iPhone 也可直接长按大图存至相册）✓");
    } catch (_) {
      window.open(safe, "_blank", "noopener,noreferrer");
      showToast("已在新标签页打开大图，长按或右键即可保存");
    }
  }

  /**
   * 创建可复用的图上菜品标签编辑器控制器
   * 同时服务「拍照识图打标」和「历史打卡修改标签」，支持点击改字、拖拽移位、点图空白处新增
   */
  function createTagEditorController({ stageEl, overlayEl, chipsEl, onChange }) {
    let tags = [];
    let activeId = null;

    function notifyChange() {
      if (typeof onChange === "function") onChange(getCleanTags());
    }

    function getTags() {
      return tags;
    }

    function getCleanTags() {
      return tags
        .map((t, idx) => ({
          id: t.id,
          label: String(t.label || "").trim().slice(0, 24),
          x: Math.max(8, Math.min(92, Math.round(Number(t.x) * 10) / 10)),
          y: Math.max(8, Math.min(92, Math.round(Number(t.y) * 10) / 10))
        }))
        .filter((t) => t.label.length > 0);
    }

    function setTags(nextTags) {
      tags = (Array.isArray(nextTags) ? nextTags : [])
        .map((t, idx) => sanitizeDishTag(t, idx))
        .filter(Boolean);
      activeId = tags[0] ? tags[0].id : null;
      render();
      notifyChange();
    }

    function selectTag(id, focusInput = false) {
      activeId = id;
      if (overlayEl) {
        overlayEl.querySelectorAll(".photo-tag-pin").forEach((el) => {
          el.classList.toggle("is-active", el.dataset.tagId === id);
        });
      }
      if (chipsEl) {
        chipsEl.querySelectorAll(".tag-edit-chip").forEach((el) => {
          el.classList.toggle("is-active", el.dataset.tagId === id);
        });
        if (focusInput && id) {
          const input = chipsEl.querySelector(`.tag-edit-input[data-tag-input="${CSS.escape(id)}"]`);
          if (input) {
            input.focus();
            input.select();
          }
        }
      }
    }

    function addTag(x = null, y = null, defaultLabel = "新菜品") {
      if (tags.length >= 12) {
        showToast("单张图片最多添加 12 个菜品标签");
        return null;
      }
      const idx = tags.length;
      const posX = x !== null ? Math.max(8, Math.min(92, Math.round(x * 10) / 10)) : (26 + ((idx * 19) % 48));
      const posY = y !== null ? Math.max(8, Math.min(92, Math.round(y * 10) / 10)) : (28 + ((idx * 17) % 46));
      const newTag = {
        id: `tag_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        label: defaultLabel,
        x: posX,
        y: posY
      };
      tags.push(newTag);
      activeId = newTag.id;
      render();
      selectTag(newTag.id, true);
      notifyChange();
      return newTag;
    }

    function removeTag(id) {
      tags = tags.filter((t) => t.id !== id);
      if (activeId === id) {
        activeId = tags[0] ? tags[0].id : null;
      }
      render();
      notifyChange();
    }

    function renderPins() {
      if (!overlayEl) return;
      overlayEl.innerHTML = tags
        .map((tag) => {
          const flipCls = tag.x > 62 ? "is-flip-left" : "";
          const activeCls = tag.id === activeId ? "is-active" : "";
          const displayLabel = tag.label.trim() || "点此命名";
          return `
            <div class="photo-tag-pin ${flipCls} ${activeCls}" data-tag-id="${escapeHtml(tag.id)}" style="left:${tag.x}%;top:${tag.y}%;">
              <span class="photo-tag-dot" aria-hidden="true"></span>
              <span class="photo-tag-stem" aria-hidden="true"></span>
              <span class="photo-tag-pill">${escapeHtml(displayLabel)}</span>
            </div>
          `;
        })
        .join("");
    }

    function renderChips() {
      if (!chipsEl) return;
      if (tags.length === 0) {
        chipsEl.innerHTML = '<p class="tag-empty-hint">暂无菜品标签，直接点击照片中菜品位置或点「＋ 加标签」即可标注。</p>';
        return;
      }
      chipsEl.innerHTML = tags
        .map((tag) => {
          const activeCls = tag.id === activeId ? "is-active" : "";
          return `
            <div class="tag-edit-chip ${activeCls}" data-tag-id="${escapeHtml(tag.id)}">
              <span class="tag-edit-dot" aria-hidden="true"></span>
              <input
                type="text"
                class="tag-edit-input"
                data-tag-input="${escapeHtml(tag.id)}"
                value="${escapeHtml(tag.label)}"
                maxlength="24"
                placeholder="输入菜品名"
                aria-label="修改菜品标签文字"
              />
              <button type="button" class="tag-edit-remove" data-tag-remove="${escapeHtml(tag.id)}" aria-label="删除该标签">×</button>
            </div>
          `;
        })
        .join("");
    }

    function render() {
      renderPins();
      renderChips();
    }

    // 绑定拖拽与点击交互（支持鼠标与 iPhone 触摸）
    if (stageEl && overlayEl) {
      let dragState = null;

      overlayEl.addEventListener("pointerdown", (e) => {
        const pin = e.target.closest(".photo-tag-pin");
        if (!pin) return;
        const tagId = pin.dataset.tagId;
        const tag = tags.find((t) => t.id === tagId);
        if (!tag) return;

        e.stopPropagation();
        const rect = stageEl.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;

        dragState = {
          tagId,
          pin,
          pointerId: e.pointerId,
          startClientX: e.clientX,
          startClientY: e.clientY,
          rect,
          moved: false
        };
        try {
          pin.setPointerCapture(e.pointerId);
        } catch (_) {}
      });

      overlayEl.addEventListener("pointermove", (e) => {
        if (!dragState || e.pointerId !== dragState.pointerId) return;
        const dx = e.clientX - dragState.startClientX;
        const dy = e.clientY - dragState.startClientY;
        if (!dragState.moved && Math.hypot(dx, dy) < 6) return;

        dragState.moved = true;
        dragState.pin.classList.add("is-dragging");

        const tag = tags.find((t) => t.id === dragState.tagId);
        if (!tag) return;
        const pctX = ((e.clientX - dragState.rect.left) / dragState.rect.width) * 100;
        const pctY = ((e.clientY - dragState.rect.top) / dragState.rect.height) * 100;
        tag.x = Math.max(8, Math.min(92, Math.round(pctX * 10) / 10));
        tag.y = Math.max(8, Math.min(92, Math.round(pctY * 10) / 10));

        dragState.pin.style.left = `${tag.x}%`;
        dragState.pin.style.top = `${tag.y}%`;
        dragState.pin.classList.toggle("is-flip-left", tag.x > 62);
      });

      function endDrag(e) {
        if (!dragState || e.pointerId !== dragState.pointerId) return;
        const { tagId, pin, moved } = dragState;
        pin.classList.remove("is-dragging");
        dragState = null;

        if (moved) {
          selectTag(tagId, false);
          notifyChange();
        } else {
          // 轻点照片上的标签 -> 立即高亮并聚焦修改文字！
          selectTag(tagId, true);
        }
      }

      overlayEl.addEventListener("pointerup", endDrag);
      overlayEl.addEventListener("pointercancel", endDrag);

      // 点击照片空白处：直接在该位置新增一个菜品标签并等待输入文字
      stageEl.addEventListener("click", (e) => {
        if (e.target.closest(".photo-tag-pin")) return;
        const rect = stageEl.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const pctX = ((e.clientX - rect.left) / rect.width) * 100;
        const pctY = ((e.clientY - rect.top) / rect.height) * 100;
        addTag(pctX, pctY, "");
      });
    }

    // 底部标签编辑栏：实时同步文字到照片叠加层（绝不重建 DOM 避免打断中文输入法）
    if (chipsEl) {
      chipsEl.addEventListener("input", (e) => {
        const input = e.target.closest(".tag-edit-input");
        if (!input) return;
        const tagId = input.dataset.tagInput;
        const tag = tags.find((t) => t.id === tagId);
        if (!tag) return;
        tag.label = input.value.slice(0, 24);
        const pinPill = overlayEl && overlayEl.querySelector(`.photo-tag-pin[data-tag-id="${CSS.escape(tagId)}"] .photo-tag-pill`);
        if (pinPill) {
          pinPill.textContent = tag.label.trim() || "点此命名";
        }
        notifyChange();
      });

      chipsEl.addEventListener("focusin", (e) => {
        const input = e.target.closest(".tag-edit-input");
        if (!input) return;
        selectTag(input.dataset.tagInput, false);
      });

      chipsEl.addEventListener("click", (e) => {
        const rmBtn = e.target.closest("[data-tag-remove]");
        if (rmBtn) {
          removeTag(rmBtn.dataset.tagRemove);
        }
      });
    }

    return { getTags, getCleanTags, setTags, addTag, removeTag, selectTag, render };
  }

  const cameraTagEditor = createTagEditorController({
    stageEl: dom.cameraTagStage,
    overlayEl: dom.cameraTagOverlay,
    chipsEl: dom.cameraTagsEditor
  });

  const reeditTagEditor = createTagEditorController({
    stageEl: dom.reeditTagStage,
    overlayEl: dom.reeditTagOverlay,
    chipsEl: dom.reeditTagsEditor
  });

  function openPhotoLightbox(url, caption = "", filename = "shidan-food.jpg") {
    const raw = String(url || "").trim();
    const valid = raw.startsWith("data:image/") ? raw : sanitizeHttpUrl(raw);
    if (!valid || !dom.photoLightbox) return;
    state.lightbox.url = valid;
    state.lightbox.filename = filename || "shidan-food.jpg";
    dom.lightboxImg.src = valid;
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
    state.lightbox.url = "";
    if (
      dom.editorModal.hidden &&
      dom.backupModal.hidden &&
      dom.cameraModal.hidden &&
      (!dom.tagEditModal || dom.tagEditModal.hidden)
    ) {
      document.body.classList.remove("modal-open");
    }
  }

  function resetCameraModalState() {
    state.camera.photoUrl = "";
    state.camera.rawDataUrl = "";
    state.camera.rawUploadPromise = null;
    state.camera.aiResult = null;
    state.camera.uploading = false;
    state.camera.recognizing = false;
    state.camera.saving = false;
    cameraTagEditor.setTags([]);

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
    if (dom.editorModal.hidden && dom.backupModal.hidden && (!dom.tagEditModal || dom.tagEditModal.hidden)) {
      document.body.classList.remove("modal-open");
    }
  }

  /** 生成并上传带菜品标签的打卡成图（若无标签则直接复用原图） */
  async function bakeAndUploadTaggedPhoto(sourceUrl, rawRemoteUrl, dishTags, meta = {}) {
    const cleanTags = (Array.isArray(dishTags) ? dishTags : [])
      .map((t, idx) => sanitizeDishTag(t, idx))
      .filter(Boolean);

    if (!sourceUrl) {
      return { rawPhotoUrl: rawRemoteUrl || "", annotatedPhotoUrl: rawRemoteUrl || "", dishTags: cleanTags };
    }

    if (cleanTags.length === 0) {
      return { rawPhotoUrl: rawRemoteUrl || "", annotatedPhotoUrl: rawRemoteUrl || "", dishTags: [] };
    }

    try {
      const rendered = await renderTaggedPhotoBlob(sourceUrl, cleanTags, meta);
      const annotatedUrl = await uploadFoodPhotoBlob(rendered.blob);
      return {
        rawPhotoUrl: rawRemoteUrl || annotatedUrl,
        annotatedPhotoUrl: annotatedUrl,
        dishTags: cleanTags
      };
    } catch (err) {
      console.warn("生成或上传带标成图失败，回退至原图：", err);
      return {
        rawPhotoUrl: rawRemoteUrl || "",
        annotatedPhotoUrl: rawRemoteUrl || "",
        dishTags: cleanTags
      };
    }
  }

  function renderCameraMatchRows(container, items) {
    if (!container) return;
    if (!items || items.length === 0) {
      container.innerHTML = '<p class="label-note" style="margin:4px 0;">未找到对应食单，可直接点下方按钮新建并带图打卡</p>';
      return;
    }
    container.innerHTML = items
      .map((item) => {
        const icon = CUISINE_ICON_MAP[item.cuisine] || "🍽️";
        const typeTag = item.entryType === "dish" ? '<span class="camera-type-tag">菜品/水果</span>' : "";
        const statusLabel = item.entryType === "dish" && item.status === "favorite" ? "常吃" : STATUS_META[item.status].label;
        const sub = item.visitCount > 0 ? `${item.cuisine} · 吃过 ${item.visitCount} 次` : `${item.cuisine} · ${statusLabel}`;
        return `
          <div class="camera-match-row">
            <div class="camera-match-info">
              <span class="camera-match-icon" aria-hidden="true">${icon}</span>
              <div class="camera-match-text">
                <div class="camera-match-name">${escapeHtml(item.name)}${typeTag}</div>
                <div class="camera-match-sub">${escapeHtml(sub)}</div>
              </div>
            </div>
            <button type="button" class="btn btn-primary btn-sm" data-camera-checkin="${escapeHtml(item.id)}">
              打卡并存成图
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

  async function handleCameraCheckInWithPhoto(itemId, triggerBtn = null) {
    if (state.camera.saving) return;
    const item = store.items.find((i) => i.id === itemId);
    if (!item) return;

    state.camera.saving = true;
    const originalBtnText = triggerBtn ? triggerBtn.textContent : "";
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.textContent = "生成成图中…";
    }

    try {
      if (state.camera.rawUploadPromise) {
        await state.camera.rawUploadPromise.catch(() => {});
      }

      const editedTags = cameraTagEditor.getCleanTags();
      const todayStr = getLocalDateStr(0);
      const baked = await bakeAndUploadTaggedPhoto(
        state.camera.rawDataUrl,
        state.camera.photoUrl,
        editedTags,
        { title: item.name, dateStr: todayStr }
      );

      const note = state.camera.aiResult && state.camera.aiResult.note ? state.camera.aiResult.note : "";
      closeCameraModal();
      handleCheckIn(itemId, false, {
        eatenAt: todayStr,
        rawPhotoUrl: baked.rawPhotoUrl,
        annotatedPhotoUrl: baked.annotatedPhotoUrl,
        dishTags: baked.dishTags,
        note,
        showPhotoToast: Boolean(baked.annotatedPhotoUrl)
      });
    } finally {
      state.camera.saving = false;
      if (triggerBtn) {
        triggerBtn.disabled = false;
        triggerBtn.textContent = originalBtnText;
      }
    }
  }

  async function handleCameraSaveAsNew(targetEntryType = "shop") {
    if (state.camera.saving) return;
    state.camera.saving = true;

    const btn = targetEntryType === "dish" ? dom.cameraSaveAsDishBtn : dom.cameraSaveAsNewBtn;
    const origText = btn ? btn.textContent : "";
    if (btn) {
      btn.disabled = true;
      btn.textContent = "正在生成带标图…";
    }

    try {
      if (state.camera.rawUploadPromise) {
        await state.camera.rawUploadPromise.catch(() => {});
      }

      const ai = state.camera.aiResult;
      const editedTags = cameraTagEditor.getCleanTags();
      const editedDishNames = editedTags.map((t) => t.label);
      const todayStr = getLocalDateStr(0);
      const titleHint = (ai && ai.suggestedName) || editedDishNames[0] || "美味打卡";

      const baked = await bakeAndUploadTaggedPhoto(
        state.camera.rawDataUrl,
        state.camera.photoUrl,
        editedTags,
        { title: titleHint, dateStr: todayStr }
      );

      const entryType = targetEntryType === "dish" ? "dish" : "shop";
      closeCameraModal();
      openEditorModal(null, { entryType });

      state.editor.autoCheckInOnSave = true;
      state.editor.pendingCheckIn = {
        eatenAt: todayStr,
        rawPhotoUrl: baked.rawPhotoUrl,
        annotatedPhotoUrl: baked.annotatedPhotoUrl,
        dishTags: baked.dishTags,
        note: ai && ai.note ? ai.note : ""
      };
      dom.editorSubmitBtn.textContent = "保存并今日打卡";

      const displayPhoto = baked.annotatedPhotoUrl || baked.rawPhotoUrl;
      if (displayPhoto) {
        dom.fieldPhotoUrl.value = displayPhoto;
        renderEditorPhotoPreview();
      }

      if (entryType === "dish") {
        const dishNames = editedDishNames.length
          ? editedDishNames.join("、")
          : ai && Array.isArray(ai.dishes) && ai.dishes.length
            ? ai.dishes.join("、")
            : (ai && ai.suggestedName) || "";
        dom.fieldName.value = dishNames;
        state.editor.cuisine = ai && ai.dishCategory && DISH_CATEGORY_ICON_MAP[ai.dishCategory]
          ? ai.dishCategory
          : mapToDishCategory(ai ? ai.cuisine : "");
      } else {
        if (ai && ai.suggestedName) {
          dom.fieldName.value = ai.suggestedName;
        } else if (editedDishNames[0]) {
          dom.fieldName.value = editedDishNames[0];
        }
        state.editor.cuisine = ai && SHOP_CUISINE_ICON_MAP[ai.cuisine] ? ai.cuisine : mapToShopCuisine(ai ? ai.cuisine : "");
        const finalDishes = editedDishNames.length
          ? editedDishNames
          : (ai && Array.isArray(ai.dishes) ? ai.dishes : []);
        dom.fieldDishes.value = finalDishes.join("、");
      }

      state.editor.status = "favorite";
      state.editor.rating = 4;
      state.editor.scenes = new Set(
        ai && Array.isArray(ai.scenes) && ai.scenes.length
          ? ai.scenes.filter((s) => SCENES.includes(s))
          : ["堂食"]
      );
      dom.fieldNote.value = (ai && ai.note) || "";

      const aiSeasons =
        ai && Array.isArray(ai.seasons)
          ? ai.seasons.filter((s) => VALID_SEASON_KEYS.includes(s))
          : [];
      const fallbackSeasons = inferSeasonsFromText(
        [dom.fieldName.value, dom.fieldDishes.value, dom.fieldNote.value].join(" "),
        entryType,
        state.editor.cuisine
      );
      state.editor.seasons = new Set(aiSeasons.length > 0 ? aiSeasons : fallbackSeasons);
      state.editor.seasonsTouchedByUser = false;

      applyEditorEntryTypeUI();
      renderEditorStatusButtons();
      renderEditorStars();
      renderEditorScenes();
      renderEditorSeasons();
      renderDishesPreview();
    } finally {
      state.camera.saving = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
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

    cameraTagEditor.setTags([]);
    state.camera.photoUrl = "";
    state.camera.rawDataUrl = "";
    state.camera.aiResult = null;

    dom.cameraUploadBadge.className = "camera-pill";
    dom.cameraUploadBadge.textContent = "正在压缩图片…";
    dom.cameraAiBadge.className = "camera-pill is-accent";
    dom.cameraAiBadge.textContent = "准备 AI 识图打标…";

    let compressed;
    try {
      compressed = await compressImageFile(file, 1080, 0.82);
      state.camera.rawDataUrl = compressed.dataUrl;
      dom.cameraPreviewImg.src = compressed.dataUrl;
    } catch (err) {
      dom.cameraUploadBadge.className = "camera-pill is-warn";
      dom.cameraUploadBadge.textContent = err.message || "图片处理失败";
      return;
    }

    renderCameraManualList();

    // 并行执行：1) 上传原图到 Supabase Storage；2) 调用智谱视觉云函数识别菜品与图上坐标
    state.camera.uploading = true;
    dom.cameraUploadBadge.textContent = "正在存原图到云端…";
    const uploadPromise = uploadFoodPhotoBlob(compressed.blob)
      .then((publicUrl) => {
        state.camera.photoUrl = publicUrl;
        dom.cameraUploadBadge.className = "camera-pill is-ok";
        dom.cameraUploadBadge.textContent = "✓ 原图已存云端";
      })
      .catch((err) => {
        console.warn("上传美食图片失败：", err);
        dom.cameraUploadBadge.className = "camera-pill is-warn";
        dom.cameraUploadBadge.textContent = "存图失败（仍可文字打卡）";
      })
      .finally(() => {
        state.camera.uploading = false;
      });
    state.camera.rawUploadPromise = uploadPromise;

    state.camera.recognizing = true;
    dom.cameraAiBadge.textContent = "✨ 智谱 AI 识图打标中…";
    const catalogBrief = store.items
      .filter((i) => i.status !== "avoid")
      .slice(0, 120)
      .map((i) => ({
        id: i.id,
        entryType: i.entryType || "shop",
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

          // 若用户在 AI 返回前尚未手动打标，则自动铺上 AI 识别的菜品坐标标签
          if (cameraTagEditor.getTags().length === 0) {
            const incomingTags =
              Array.isArray(res.data.dishTags) && res.data.dishTags.length > 0
                ? res.data.dishTags
                : (Array.isArray(res.data.dishes) ? res.data.dishes : []).map((label, idx) => ({
                    label,
                    x: 28 + ((idx * 22) % 48),
                    y: 36 + ((idx * 18) % 38)
                  }));
            cameraTagEditor.setTags(incomingTags);
          }

          const tagCount = cameraTagEditor.getCleanTags().length;
          dom.cameraAiBadge.className = "camera-pill is-ok";
          dom.cameraAiBadge.textContent = tagCount > 0 ? `✓ 已自动打标 ${tagCount} 道菜` : "✓ AI 识别完成";

          dom.cameraAiResult.innerHTML = `
            <div class="camera-ai-head">
              <span class="camera-ai-title">✨ ${escapeHtml(res.data.dishSummary || res.data.suggestedName)}</span>
              <span class="mini-tag">${CUISINE_ICON_MAP[res.data.cuisine] || "🍽️"} ${escapeHtml(res.data.cuisine)}</span>
            </div>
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
          dom.cameraAiBadge.textContent = res && res.code === "MISSING_API_KEY" ? "待配置智谱 Key" : "可手动点图打标";
          dom.cameraAiResult.innerHTML = `<p class="camera-ai-warn">${escapeHtml((res && res.error) || "暂无法自动识图，你可以直接点照片手动打标签并打卡")}</p>`;
          dom.cameraAiResult.classList.remove("is-hidden");
        }
      })
      .catch((err) => {
        console.warn("调用识图云函数失败：", err);
        dom.cameraAiBadge.className = "camera-pill is-warn";
        dom.cameraAiBadge.textContent = "网络异常（可手动打标）";
        dom.cameraAiResult.innerHTML = '<p class="camera-ai-warn">连接识图服务超时，你可以直接点击照片给菜品打标签再选店打卡。</p>';
        dom.cameraAiResult.classList.remove("is-hidden");
      })
      .finally(() => {
        state.camera.recognizing = false;
      });

    await Promise.allSettled([uploadPromise, aiPromise]);
  }

  /* ========================================================================
     11.6 视图三：打卡记录相册渲染与历史标签再编辑
     ======================================================================== */
  function openCheckinsForItem(itemId) {
    state.checkins.itemId = itemId || null;
    state.checkins.query = "";
    state.checkins.filter = "all";
    if (dom.checkinsSearchInput) dom.checkinsSearchInput.value = "";
    switchView("checkins");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderCheckins() {
    if (!dom.checkinsGrid) return;

    const filterItemId = state.checkins.itemId;
    const scopedAll = filterItemId
      ? store.checkins.filter((c) => c.foodItemId === filterItemId)
      : store.checkins;

    if (dom.checkinsItemFilterBar && dom.checkinsItemFilterText) {
      if (filterItemId) {
        const targetItem = store.items.find((i) => i.id === filterItemId);
        const label = targetItem ? targetItem.name : (scopedAll[0] ? scopedAll[0].itemName : "指定食单");
        dom.checkinsItemFilterText.textContent = `当前仅看「${label}」的打卡记录（共 ${scopedAll.length} 条）`;
        dom.checkinsItemFilterBar.classList.remove("is-hidden");
      } else {
        dom.checkinsItemFilterBar.classList.add("is-hidden");
      }
    }

    const photoCount = scopedAll.filter((c) => Boolean(c.annotatedPhotoUrl || c.rawPhotoUrl)).length;
    if (dom.checkinsTabAllCount) dom.checkinsTabAllCount.textContent = String(scopedAll.length);
    if (dom.checkinsTabPhotoCount) dom.checkinsTabPhotoCount.textContent = String(photoCount);

    if (dom.checkinsFilterTabs) {
      dom.checkinsFilterTabs.querySelectorAll("[data-checkins-filter]").forEach((tab) => {
        const active = tab.dataset.checkinsFilter === state.checkins.filter;
        tab.classList.toggle("is-active", active);
        tab.setAttribute("aria-selected", String(active));
      });
    }

    const kw = state.checkins.query.trim().toLowerCase();
    if (dom.checkinsSearchClear) {
      dom.checkinsSearchClear.classList.toggle("is-hidden", !kw);
    }

    const filtered = scopedAll.filter((c) => {
      if (state.checkins.filter === "photo" && !(c.annotatedPhotoUrl || c.rawPhotoUrl)) return false;
      if (kw) {
        const hay = [
          c.itemName,
          c.eatenAt,
          c.note,
          ...(Array.isArray(c.dishTags) ? c.dishTags.map((t) => t.label) : [])
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      const hasSearch = Boolean(kw || state.checkins.filter !== "all");
      dom.checkinsGrid.innerHTML = `
        <div class="library-empty">
          <div class="library-empty-icon" aria-hidden="true">${hasSearch ? "🔍" : "📸"}</div>
          <h3>${hasSearch ? "没有找到匹配的打卡记录" : "还没有打卡照片记录"}</h3>
          <p>${
            hasSearch
              ? "换个菜名关键词或切换回「全部记录」试试"
              : "点一下右上角「📷 拍照记一餐」，AI 会自动给照片里的菜品打上标签，支持自由修改文字并永久留档！"
          }</p>
          ${
            hasSearch
              ? '<button type="button" class="btn btn-secondary btn-sm" id="checkins-reset-filter-btn">显示全部记录</button>'
              : '<button type="button" class="btn btn-primary btn-sm" id="checkins-empty-camera-btn">📷 去拍第一张美食图</button>'
          }
        </div>
      `;
      return;
    }

    dom.checkinsGrid.innerHTML = filtered
      .map((c) => {
        const linkedItem = c.foodItemId ? store.items.find((i) => i.id === c.foodItemId) : null;
        const icon = linkedItem ? (CUISINE_ICON_MAP[linkedItem.cuisine] || "🍽️") : "🍽️";
        const displayPhoto = sanitizeHttpUrl(c.annotatedPhotoUrl || c.rawPhotoUrl);
        const tagCount = Array.isArray(c.dishTags) ? c.dishTags.length : 0;
        const timeText = formatCheckinDateTime(c.eatenAt, c.createdAt);

        const photoHtml = displayPhoto
          ? `
            <button
              type="button"
              class="checkin-photo-btn"
              data-zoom-photo="${escapeHtml(displayPhoto)}"
              data-zoom-caption="${escapeHtml(`${c.itemName} · ${c.eatenAt}`)}"
              data-zoom-filename="${escapeHtml(`${c.itemName}-${c.eatenAt}.jpg`)}"
              aria-label="放大查看 ${escapeHtml(c.itemName)} 打卡成图"
            >
              <img src="${escapeHtml(displayPhoto)}" alt="${escapeHtml(c.itemName)} 打卡图" loading="lazy" />
              ${tagCount > 0 ? `<span class="checkin-photo-badge">🏷️ ${tagCount} 道菜</span>` : ""}
            </button>
          `
          : "";

        const tagsHtml =
          tagCount > 0
            ? `<div class="checkin-dish-tags">${c.dishTags
                .map((t) => `<span class="checkin-dish-pill">🏷️ ${escapeHtml(t.label)}</span>`)
                .join("")}</div>`
            : "";

        const noteHtml = c.note ? `<p class="checkin-note">${escapeHtml(c.note)}</p>` : "";

        const editTagBtn = displayPhoto
          ? `<button type="button" class="card-action-btn is-checkin" data-checkin-reedit="${escapeHtml(c.id)}">✏️ 改图上标签</button>`
          : "";
        const downloadBtn = displayPhoto
          ? `<button type="button" class="card-action-btn" data-checkin-download="${escapeHtml(c.id)}">存图</button>`
          : "";

        return `
          <article class="checkin-card">
            <div class="checkin-card-head">
              <div class="checkin-title-group">
                <div class="cuisine-avatar cuisine-avatar-sm" aria-hidden="true">${icon}</div>
                <div class="checkin-title-text">
                  <h3 class="checkin-item-name">${escapeHtml(c.itemName)}</h3>
                  <div class="checkin-time-meta">${escapeHtml(timeText)}</div>
                </div>
              </div>
              <span class="mini-tag">${escapeHtml(c.eatenAt)}</span>
            </div>

            ${photoHtml}
            ${tagsHtml}
            ${noteHtml}

            <div class="checkin-footer">
              <div class="checkin-actions">
                ${editTagBtn}
                ${downloadBtn}
                <button type="button" class="card-action-btn is-delete" data-checkin-delete="${escapeHtml(c.id)}">删除</button>
              </div>
            </div>
          </article>
        `;
      })
      .join("");
  }

  function openTagReeditModal(checkinId) {
    const checkin = store.checkins.find((c) => c.id === checkinId);
    if (!checkin) return;
    const basePhoto = sanitizeHttpUrl(checkin.rawPhotoUrl || checkin.annotatedPhotoUrl);
    if (!basePhoto || !dom.tagEditModal) {
      showToast("这条打卡记录没有关联图片");
      return;
    }

    state.reedit.checkinId = checkin.id;
    state.reedit.rawPhotoUrl = basePhoto;
    state.reedit.saving = false;

    dom.reeditPreviewImg.src = basePhoto;
    if (dom.reeditCheckinNote) dom.reeditCheckinNote.value = checkin.note || "";
    reeditTagEditor.setTags(checkin.dishTags || []);

    dom.tagEditModal.hidden = false;
    dom.tagEditModal.setAttribute("aria-hidden", "false");
    document.body.classList.add("modal-open");
  }

  function closeTagReeditModal() {
    if (!dom.tagEditModal) return;
    dom.tagEditModal.hidden = true;
    dom.tagEditModal.setAttribute("aria-hidden", "true");
    state.reedit.checkinId = null;
    state.reedit.rawPhotoUrl = "";
    if (dom.editorModal.hidden && dom.backupModal.hidden && dom.cameraModal.hidden) {
      document.body.classList.remove("modal-open");
    }
  }

  async function saveTagReeditModal() {
    if (state.reedit.saving || !state.reedit.checkinId) return;
    const checkin = store.checkins.find((c) => c.id === state.reedit.checkinId);
    if (!checkin) return;

    state.reedit.saving = true;
    const origText = dom.tagEditSaveBtn.textContent;
    dom.tagEditSaveBtn.disabled = true;
    dom.tagEditSaveBtn.textContent = "正在重新生成成图…";

    try {
      const editedTags = reeditTagEditor.getCleanTags();
      const basePhoto = state.reedit.rawPhotoUrl || checkin.rawPhotoUrl || checkin.annotatedPhotoUrl;
      const baked = await bakeAndUploadTaggedPhoto(
        basePhoto,
        basePhoto,
        editedTags,
        { title: checkin.itemName, dateStr: checkin.eatenAt }
      );

      checkin.dishTags = baked.dishTags;
      checkin.rawPhotoUrl = baked.rawPhotoUrl;
      checkin.annotatedPhotoUrl = baked.annotatedPhotoUrl;
      checkin.note = dom.reeditCheckinNote ? dom.reeditCheckinNote.value.trim().slice(0, 160) : checkin.note;
      checkin.updatedAt = Date.now();

      // 若这是关联食单最近的一条带图打卡，同步更新食单封面图与必点菜
      if (checkin.foodItemId) {
        const linked = store.items.find((i) => i.id === checkin.foodItemId);
        const latestPhotoCheckin = store.checkins.find(
          (c) => c.foodItemId === checkin.foodItemId && (c.annotatedPhotoUrl || c.rawPhotoUrl)
        );
        if (linked && latestPhotoCheckin && latestPhotoCheckin.id === checkin.id && checkin.annotatedPhotoUrl) {
          linked.photoUrl = checkin.annotatedPhotoUrl;
          if (linked.entryType !== "dish" && editedTags.length > 0) {
            linked.dishes = Array.from(
              new Set([...(linked.dishes || []), ...editedTags.map((t) => t.label)])
            ).slice(0, 12);
          }
          linked.updatedAt = Date.now();
          CloudSync.upsertItems(linked);
        }
      }

      saveStore(store);
      closeTagReeditModal();
      renderAll();
      CloudSync.upsertCheckins(checkin);

      const previewUrl = checkin.annotatedPhotoUrl || checkin.rawPhotoUrl;
      showToast("已更新菜品标签并重新生成带标成图 ✓", previewUrl
        ? {
            actionLabel: "查看成图",
            onAction: () => openPhotoLightbox(previewUrl, `${checkin.itemName} · ${checkin.eatenAt}`, `${checkin.itemName}-${checkin.eatenAt}.jpg`)
          }
        : {});
    } finally {
      state.reedit.saving = false;
      dom.tagEditSaveBtn.disabled = false;
      dom.tagEditSaveBtn.textContent = origText;
    }
  }

  function handleDeleteCheckin(checkinId) {
    const idx = store.checkins.findIndex((c) => c.id === checkinId);
    if (idx === -1) return;
    const [removed] = store.checkins.splice(idx, 1);
    saveStore(store);
    renderAll();
    CloudSync.deleteCheckinById(checkinId);

    showToast(`已删除「${removed.itemName}」的一条打卡记录`, {
      actionLabel: "撤销",
      onAction: () => {
        removed.updatedAt = Date.now();
        store.checkins.splice(Math.min(idx, store.checkins.length), 0, removed);
        saveStore(store);
        renderAll();
        CloudSync.upsertCheckins(removed);
        showToast("已恢复该打卡记录 ✓");
      }
    });
  }

  function getDefaultEditorEntryType() {
    if (state.activeView === "library" && state.library.mode === "dish") return "dish";
    if (state.activeView === "picker" && state.picker.mode !== "shop") return "dish";
    return "shop";
  }

  function openEditorModal(itemToEdit = null, options = {}) {
    dom.fieldNameError.classList.add("is-hidden");
    setImportStatus("");
    state.editor.autoCheckInOnSave = false;
    state.editor.pendingCheckIn = null;
    if (dom.importRawInput) dom.importRawInput.value = "";
    if (dom.editorPhotoStatus) dom.editorPhotoStatus.textContent = "";

    if (itemToEdit) {
      state.editor.mode = "edit";
      state.editor.editingId = itemToEdit.id;
      state.editor.entryType = itemToEdit.entryType === "dish" ? "dish" : "shop";
      state.editor.status = itemToEdit.status;
      state.editor.rating = itemToEdit.rating || 0;
      state.editor.cuisine = itemToEdit.cuisine || (state.editor.entryType === "dish" ? DISH_CATEGORIES[0].name : SHOP_CUISINES[0].name);
      state.editor.scenes = new Set(itemToEdit.scenes || []);
      state.editor.seasons = new Set(itemToEdit.seasons || []);
      state.editor.seasonsTouchedByUser = true;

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
      const targetEntryType = options.entryType || (options.focusImport ? "shop" : getDefaultEditorEntryType());
      state.editor.mode = "create";
      state.editor.editingId = null;
      state.editor.entryType = targetEntryType === "dish" ? "dish" : "shop";
      state.editor.status = state.editor.entryType === "dish" ? "favorite" : "wishlist";
      state.editor.rating = 4;

      if (state.editor.entryType === "dish") {
        const presetCat = options.presetCuisine && DISH_CATEGORY_ICON_MAP[options.presetCuisine]
          ? options.presetCuisine
          : state.activeView === "picker" && state.picker.mode === "dish_treat"
            ? "水果"
            : state.activeView === "picker" && state.picker.mode === "dish_meal"
              ? "家常下饭小炒"
              : DISH_CATEGORIES[0].name;
        state.editor.cuisine = presetCat;
        const catMeta = DISH_CATEGORY_MAP[presetCat];
        state.editor.scenes = new Set(catMeta ? catMeta.defaultScenes : ["一人食"]);
        state.editor.seasons = new Set();
        state.editor.seasonsTouchedByUser = false;
      } else {
        state.editor.cuisine = SHOP_CUISINES[0].name;
        state.editor.scenes = new Set(["午餐", "堂食"]);
        state.editor.seasons = new Set();
        state.editor.seasonsTouchedByUser = false;
      }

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

    applyEditorEntryTypeUI();
    renderEditorStatusButtons();
    renderEditorStars();
    renderEditorScenes();
    renderEditorSeasons();
    renderDishesPreview();
    renderEditorPhotoPreview();

    dom.editorModal.hidden = false;
    dom.editorModal.setAttribute("aria-hidden", "false");
    document.body.classList.add("modal-open");

    setTimeout(() => {
      if (options.focusImport && state.editor.entryType === "shop" && dom.importRawInput) {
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
    const rawName = dom.fieldName.value.trim();
    if (!rawName) {
      dom.fieldNameError.textContent = state.editor.entryType === "dish" ? "请填写菜品或水果名称" : "请填写店名";
      dom.fieldNameError.classList.remove("is-hidden");
      dom.fieldName.focus();
      return;
    }
    dom.fieldNameError.classList.add("is-hidden");

    const isDish = state.editor.entryType === "dish";
    const budgetRaw = dom.fieldBudget.value.trim();
    const budgetNum = budgetRaw ? Math.round(Number(budgetRaw)) : null;
    const budget = !isDish && budgetNum && budgetNum > 0 ? Math.min(9999, budgetNum) : null;
    const now = Date.now();

    const sourceUrl = isDish ? "" : sanitizeHttpUrl(dom.fieldSourceUrl.value);
    const sourcePlatform = sourceUrl
      ? (dom.fieldSourcePlatform.value.trim() || detectSourcePlatform("", sourceUrl))
      : "";
    const photoUrl = sanitizeHttpUrl(dom.fieldPhotoUrl ? dom.fieldPhotoUrl.value : "");

    const basePayload = {
      entryType: isDish ? "dish" : "shop",
      cuisine: isDish ? mapToDishCategory(state.editor.cuisine) : mapToShopCuisine(state.editor.cuisine),
      scenes: Array.from(state.editor.scenes),
      seasons: Array.from(state.editor.seasons),
      budget,
      location: isDish ? "" : dom.fieldLocation.value.trim().slice(0, 40),
      status: state.editor.status,
      rating: state.editor.rating,
      dishes: isDish ? [] : parseDishesInput(dom.fieldDishes.value),
      note: dom.fieldNote.value.trim().slice(0, 200),
      sourceUrl,
      sourcePlatform,
      photoUrl,
      updatedAt: now
    };

    if (state.editor.mode === "edit" && state.editor.editingId) {
      const target = store.items.find((i) => i.id === state.editor.editingId);
      if (target) {
        Object.assign(target, basePayload, { name: rawName.slice(0, 40) });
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
      return;
    }

    const shouldAutoCheckIn = Boolean(state.editor.autoCheckInOnSave);
    const pendingCheckIn = state.editor.pendingCheckIn;
    const todayStr = getLocalDateStr(0);

    // 菜品/水果新建支持一次批量添入多个（顿号/逗号/空格分隔）
    if (isDish) {
      const names = parseBatchNamesInput(rawName);
      if (names.length === 0) {
        dom.fieldNameError.textContent = "请填写菜品或水果名称";
        dom.fieldNameError.classList.remove("is-hidden");
        dom.fieldName.focus();
        return;
      }

      const createdItems = names.map((itemName, idx) => {
        // 批量添加时：若用户未手动覆盖季节，则按每条名称逐项自动识别各自真实时令
        const resolvedSeasons = state.editor.seasonsTouchedByUser
          ? Array.from(state.editor.seasons)
          : names.length > 1
            ? inferSeasonsFromText(itemName, "dish", basePayload.cuisine)
            : Array.from(state.editor.seasons).length > 0
              ? Array.from(state.editor.seasons)
              : inferSeasonsFromText(itemName, "dish", basePayload.cuisine);

        return {
          id: generateId(),
          ...basePayload,
          seasons: resolvedSeasons,
          name: itemName,
          visitCount: shouldAutoCheckIn ? 1 : 0,
          lastEatenAt: shouldAutoCheckIn ? todayStr : null,
          isSample: false,
          createdAt: now + idx,
          updatedAt: now + idx
        };
      });

      for (let i = createdItems.length - 1; i >= 0; i -= 1) {
        store.items.unshift(createdItems[i]);
      }

      let createdRecord = null;
      if (shouldAutoCheckIn && createdItems[0]) {
        store.todayDecision = { date: todayStr, id: createdItems[0].id, name: createdItems[0].name };
        createdRecord = createCheckinRecord(createdItems[0], pendingCheckIn || {
          eatenAt: todayStr,
          rawPhotoUrl: photoUrl,
          annotatedPhotoUrl: photoUrl,
          dishTags: createdItems.map((it, i) => ({ label: it.name, x: 30 + ((i * 22) % 44), y: 46 })),
          note: basePayload.note
        });
      }

      saveStore(store);
      closeEditorModal();
      renderAll();
      CloudSync.upsertItems(createdItems);
      if (shouldAutoCheckIn) {
        CloudSync.saveTodayDecision(store.todayDecision);
        const previewUrl = createdRecord && (createdRecord.annotatedPhotoUrl || createdRecord.rawPhotoUrl);
        showToast(
          `已添入 ${createdItems.length} 项到「${basePayload.cuisine}」并留档带标打卡图 🎉`,
          previewUrl
            ? {
                actionLabel: "查看成图",
                onAction: () => openPhotoLightbox(previewUrl, `${createdItems[0].name} · ${todayStr}`, `${createdItems[0].name}-${todayStr}.jpg`)
              }
            : {}
        );
      } else if (createdItems.length > 1) {
        showToast(`已批量添入 ${createdItems.length} 项到「${basePayload.cuisine}」清单 ✨`);
      } else {
        showToast(`已添入「${createdItems[0].name}」到「${basePayload.cuisine}」✨`);
      }
      return;
    }

    const newItem = {
      id: generateId(),
      ...basePayload,
      name: rawName.slice(0, 40),
      visitCount: shouldAutoCheckIn ? 1 : 0,
      lastEatenAt: shouldAutoCheckIn ? todayStr : null,
      isSample: false,
      createdAt: now
    };
    store.items.unshift(newItem);
    let createdRecord = null;
    if (shouldAutoCheckIn) {
      store.todayDecision = { date: todayStr, id: newItem.id, name: newItem.name };
      createdRecord = createCheckinRecord(newItem, pendingCheckIn || {
        eatenAt: todayStr,
        rawPhotoUrl: photoUrl,
        annotatedPhotoUrl: photoUrl,
        dishTags: [],
        note: basePayload.note
      });
    }
    saveStore(store);
    closeEditorModal();
    renderAll();
    CloudSync.upsertItems(newItem);
    if (shouldAutoCheckIn) {
      CloudSync.saveTodayDecision(store.todayDecision);
      const previewUrl = createdRecord && (createdRecord.annotatedPhotoUrl || createdRecord.rawPhotoUrl);
      showToast(
        `已收藏并完成今日打卡「${newItem.name}」🎉`,
        previewUrl
          ? {
              actionLabel: "查看成图",
              onAction: () => openPhotoLightbox(previewUrl, `${newItem.name} · ${todayStr}`, `${newItem.name}-${todayStr}.jpg`)
            }
          : {}
      );
    } else {
      showToast(`已收藏「${newItem.name}」✨`);
    }
  }

  /* ========================================================================
     12. 删除（支持撤销）与示例清理、JSON 备份恢复
     ======================================================================== */
  function handleDeleteItem(id) {
    const index = store.items.findIndex((i) => i.id === id);
    if (index === -1) return;
    const [removed] = store.items.splice(index, 1);
    const removedCheckins = store.checkins.filter((c) => c.foodItemId === id);
    if (removedCheckins.length > 0) {
      store.checkins = store.checkins.filter((c) => c.foodItemId !== id);
    }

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
        if (removedCheckins.length > 0) {
          store.checkins.push(...removedCheckins);
          store.checkins.sort((a, b) => b.createdAt - a.createdAt);
        }
        saveStore(store);
        renderAll();
        CloudSync.upsertItems(removed).then(() => {
          if (removedCheckins.length > 0) {
            CloudSync.upsertCheckins(removedCheckins);
          }
        });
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
    const shops = store.items.filter((i) => i.entryType !== "dish").length;
    const dishes = total - shops;
    const checkinTotal = store.checkins.length;
    dom.backupStatsText.textContent = `共享食单共保存 ${total} 条收藏（好店 ${shops} 家，菜品与水果 ${dishes} 项）及 ${checkinTotal} 条打卡记录。改动自动实时同步给所有人，断网时保留本地缓存。`;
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
      version: 2,
      exportedAt: new Date().toISOString(),
      items: store.items,
      checkins: store.checkins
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
    showToast(`已导出 ${store.items.length} 条美食与 ${store.checkins.length} 条打卡记录`);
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
        const cleanedCheckins = Array.isArray(parsed.checkins)
          ? parsed.checkins.map(sanitizeCheckin).filter(Boolean)
          : [];
        if (cleaned.length === 0) {
          showToast("文件中没有可导入的有效美食记录");
          return;
        }

        if (mode === "replace") {
          store.items = cleaned;
          if (cleanedCheckins.length > 0) {
            store.checkins = cleanedCheckins;
          }
          state.picker.resultId = null;
          state.picker.sessionSeenIds.clear();
          saveStore(store);
          renderAll();
          updateBackupStats();
          closeBackupModal();
          CloudSync.replaceAllItems(cleaned).then(() => {
            if (cleanedCheckins.length > 0) CloudSync.upsertCheckins(cleanedCheckins);
          });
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

          if (cleanedCheckins.length > 0) {
            const cMap = new Map(store.checkins.map((c) => [c.id, c]));
            cleanedCheckins.forEach((c) => cMap.set(c.id, c));
            store.checkins = Array.from(cMap.values()).sort((a, b) => b.createdAt - a.createdAt);
          }

          saveStore(store);
          renderAll();
          updateBackupStats();
          closeBackupModal();
          CloudSync.upsertItems(cleaned).then(() => {
            if (cleanedCheckins.length > 0) CloudSync.upsertCheckins(cleanedCheckins);
          });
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
    if (viewName !== "picker" && viewName !== "library" && viewName !== "checkins") return;
    cancelSlotRoll();
    state.activeView = viewName;

    const isPicker = viewName === "picker";
    const isLibrary = viewName === "library";
    const isCheckins = viewName === "checkins";

    dom.viewPicker.hidden = !isPicker;
    dom.viewPicker.classList.toggle("is-active", isPicker);
    dom.viewLibrary.hidden = !isLibrary;
    dom.viewLibrary.classList.toggle("is-active", isLibrary);
    if (dom.viewCheckins) {
      dom.viewCheckins.hidden = !isCheckins;
      dom.viewCheckins.classList.toggle("is-active", isCheckins);
    }
    if (dom.openEditorFab) {
      dom.openEditorFab.classList.toggle("is-hidden", isCheckins);
    }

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
    const mode = state.picker.mode;
    const isShop = mode === "shop";

    if (dom.pickerModeTabs) {
      dom.pickerModeTabs.querySelectorAll("[data-picker-mode]").forEach((btn) => {
        const active = btn.dataset.pickerMode === mode;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-selected", String(active));
      });
    }

    // 同步当前抽签池对应的分类下拉项
    let catList = SHOP_CUISINES;
    let allLabel = "全部菜系";
    if (mode === "dish_meal") {
      catList = DISH_MEAL_CATEGORIES;
      allLabel = "全部正餐菜品";
    } else if (mode === "dish_treat") {
      catList = DISH_TREAT_CATEGORIES;
      allLabel = "全部水果与甜品";
    }

    if (dom.pickerCuisineLabel) {
      dom.pickerCuisineLabel.textContent = isShop ? "菜系" : "菜品大类";
    }

    const validSet = new Set(catList.map((c) => c.name));
    if (state.picker.cuisine !== "all" && !validSet.has(state.picker.cuisine)) {
      state.picker.cuisine = "all";
    }

    dom.pickerCuisineSelect.innerHTML =
      `<option value="all">${allLabel}</option>` +
      catList.map((c) => `<option value="${escapeHtml(c.name)}">${c.icon} ${escapeHtml(c.name)}</option>`).join("");
    dom.pickerCuisineSelect.value = state.picker.cuisine;

    // 非店铺模式隐藏人均预算下拉，筛选行自动切换为 2 列
    if (dom.pickerBudgetField) {
      dom.pickerBudgetField.classList.toggle("is-hidden", !isShop);
    }
    if (dom.pickerSelectsRow) {
      dom.pickerSelectsRow.classList.toggle("is-two-cols", !isShop);
    }

    dom.pickerSceneChips.innerHTML = SCENES.map((scene) => {
      const active = state.picker.scenes.has(scene) ? "is-active" : "";
      return `<button type="button" class="chip-btn ${active}" data-picker-scene="${escapeHtml(scene)}" aria-pressed="${state.picker.scenes.has(scene)}">${escapeHtml(scene)}</button>`;
    }).join("");

    dom.pickerBudgetSelect.value = state.picker.budget;
    dom.pickerStatusSelect.value = state.picker.statusScope;
    dom.pickerAvoidRecent.checked = state.picker.avoidRecent;
    if (dom.pickerOnlySeason) {
      dom.pickerOnlySeason.checked = state.picker.onlyInSeason;
    }
    if (dom.pickerSeasonSwitchText) {
      const meta = SEASON_META_MAP[getCurrentSeasonKey()] || SEASONS[0];
      dom.pickerSeasonSwitchText.textContent = `只看${meta.icon}${meta.label}应季`;
    }
  }

  function renderCounts() {
    const total = store.items.length;
    const shopCount = store.items.filter((i) => i.entryType !== "dish").length;
    const dishCount = total - shopCount;
    const checkinsCount = store.checkins.length;

    dom.desktopLibraryCount.textContent = String(total);
    dom.mobileLibraryCount.textContent = String(total);
    if (dom.desktopCheckinsCount) dom.desktopCheckinsCount.textContent = String(checkinsCount);
    if (dom.mobileCheckinsCount) dom.mobileCheckinsCount.textContent = String(checkinsCount);
    if (dom.libShopCount) dom.libShopCount.textContent = String(shopCount);
    if (dom.libDishCount) dom.libDishCount.textContent = String(dishCount);

    if (dom.fabBtnLabel) {
      const preferDish = getDefaultEditorEntryType() === "dish";
      dom.fabBtnLabel.textContent = preferDish ? "添菜/水果" : "记一家";
    }
  }

  function renderAll() {
    renderCounts();
    renderPickerFilterControls();
    renderSlotStage();
    renderSeasonalSpotlight();
    renderLibrary();
    renderCheckins();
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

    // 今日吃什么：三档抽签池切换
    if (dom.pickerModeTabs) {
      dom.pickerModeTabs.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-picker-mode]");
        if (!btn) return;
        const nextMode = btn.dataset.pickerMode;
        if (!nextMode || nextMode === state.picker.mode) return;
        state.picker.mode = nextMode;
        state.picker.cuisine = "all";
        state.picker.scenes.clear();
        if (nextMode !== "shop") state.picker.budget = "all";
        onPickerFilterChange();
        renderCounts();
      });
    }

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

    if (dom.pickerOnlySeason) {
      dom.pickerOnlySeason.addEventListener("change", (e) => {
        state.picker.onlyInSeason = e.target.checked;
        onPickerFilterChange();
      });
    }

    // 时令应季推荐栏目交互（切换四季预览、点击应季胶囊直达揭晓、一键抽应季水果/菜品）
    if (dom.seasonalSpotlight) {
      dom.seasonalSpotlight.addEventListener("click", (e) => {
        const seasonBtn = e.target.closest("[data-spotlight-season]");
        if (seasonBtn) {
          const nextSeason = seasonBtn.dataset.spotlightSeason;
          if (SEASON_META_MAP[nextSeason]) {
            state.picker.spotlightSeason = nextSeason;
            renderSeasonalSpotlight();
          }
          return;
        }

        const rollBtn = e.target.closest("[data-seasonal-roll]");
        if (rollBtn) {
          rollFromSeasonalSpotlight(rollBtn.dataset.seasonalRoll);
          return;
        }

        const pickBtn = e.target.closest("[data-seasonal-pick]");
        if (pickBtn) {
          const target = store.items.find((i) => i.id === pickBtn.dataset.seasonalPick);
          if (target) {
            focusItemOnPickerStage(target);
          }
        }
      });
    }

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

      if (e.target.closest("#slot-include-offseason-btn")) {
        state.picker.onlyInSeason = false;
        onPickerFilterChange();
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
        openEditorModal(null, { entryType: state.picker.mode === "shop" ? "shop" : "dish" });
      }
    });

    // 美食攻略库：双模式切换（好店攻略 / 菜品与水果）
    if (dom.libraryModeTabs) {
      dom.libraryModeTabs.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-lib-mode]");
        if (!btn) return;
        const nextMode = btn.dataset.libMode;
        if (!nextMode || nextMode === state.library.mode) return;
        state.library.mode = nextMode;
        state.library.cuisine = "all";
        state.library.status = "all";
        renderCounts();
        renderLibrary();
      });
    }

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

      const groupRollBtn = e.target.closest("[data-group-roll]");
      if (groupRollBtn) {
        const catName = groupRollBtn.dataset.groupRoll;
        const isTreat = DISH_TREAT_CATEGORY_SET.has(catName);
        state.picker.mode = isTreat ? "dish_treat" : "dish_meal";
        state.picker.cuisine = catName;
        state.picker.scenes.clear();
        state.picker.budget = "all";
        state.picker.resultId = null;
        state.picker.sessionSeenIds.clear();
        switchView("picker");
        setTimeout(() => startSlotRoll(), 120);
        return;
      }

      const groupAddBtn = e.target.closest("[data-group-add]");
      if (groupAddBtn) {
        openEditorModal(null, { entryType: "dish", presetCuisine: groupAddBtn.dataset.groupAdd });
        return;
      }

      if (e.target.closest("#lib-add-first-btn")) {
        openEditorModal(null, { entryType: state.library.mode });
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
          handleCameraCheckInWithPhoto(checkBtn.dataset.cameraCheckin, checkBtn);
        }
      });
    }
    if (dom.cameraAddTagBtn) {
      dom.cameraAddTagBtn.addEventListener("click", () => {
        cameraTagEditor.addTag(null, null, "");
      });
    }
    if (dom.cameraPreviewExportBtn) {
      dom.cameraPreviewExportBtn.addEventListener("click", async () => {
        if (!state.camera.rawDataUrl) return;
        const orig = dom.cameraPreviewExportBtn.textContent;
        dom.cameraPreviewExportBtn.disabled = true;
        dom.cameraPreviewExportBtn.textContent = "生成中…";
        try {
          const tags = cameraTagEditor.getCleanTags();
          const title = (state.camera.aiResult && state.camera.aiResult.suggestedName) || (tags[0] && tags[0].label) || "美食打卡";
          const todayStr = getLocalDateStr(0);
          const rendered = await renderTaggedPhotoBlob(state.camera.rawDataUrl, tags, { title, dateStr: todayStr });
          openPhotoLightbox(rendered.dataUrl, `${title} · 带标预览（关闭后可继续修改标签文字）`, `${title}-${todayStr}.jpg`);
        } catch (err) {
          showToast(err.message || "生成预览图失败");
        } finally {
          dom.cameraPreviewExportBtn.disabled = false;
          dom.cameraPreviewExportBtn.textContent = orig;
        }
      });
    }

    // 视图三：打卡记录相册交互
    if (dom.checkinsNewPhotoBtn) {
      dom.checkinsNewPhotoBtn.addEventListener("click", openCameraModal);
    }
    if (dom.checkinsClearItemFilter) {
      dom.checkinsClearItemFilter.addEventListener("click", () => {
        state.checkins.itemId = null;
        renderCheckins();
      });
    }
    if (dom.checkinsSearchInput) {
      dom.checkinsSearchInput.addEventListener("input", (e) => {
        state.checkins.query = e.target.value;
        renderCheckins();
      });
    }
    if (dom.checkinsSearchClear) {
      dom.checkinsSearchClear.addEventListener("click", () => {
        state.checkins.query = "";
        dom.checkinsSearchInput.value = "";
        renderCheckins();
        dom.checkinsSearchInput.focus();
      });
    }
    if (dom.checkinsFilterTabs) {
      dom.checkinsFilterTabs.addEventListener("click", (e) => {
        const tab = e.target.closest("[data-checkins-filter]");
        if (!tab) return;
        state.checkins.filter = tab.dataset.checkinsFilter || "all";
        renderCheckins();
      });
    }
    if (dom.checkinsGrid) {
      dom.checkinsGrid.addEventListener("click", (e) => {
        const reeditBtn = e.target.closest("[data-checkin-reedit]");
        if (reeditBtn) {
          openTagReeditModal(reeditBtn.dataset.checkinReedit);
          return;
        }
        const dlBtn = e.target.closest("[data-checkin-download]");
        if (dlBtn) {
          const target = store.checkins.find((c) => c.id === dlBtn.dataset.checkinDownload);
          if (target) {
            const url = target.annotatedPhotoUrl || target.rawPhotoUrl;
            downloadImageUrl(url, `${target.itemName}-${target.eatenAt}.jpg`);
          }
          return;
        }
        const delBtn = e.target.closest("[data-checkin-delete]");
        if (delBtn) {
          handleDeleteCheckin(delBtn.dataset.checkinDelete);
          return;
        }
        if (e.target.closest("#checkins-reset-filter-btn")) {
          state.checkins.query = "";
          state.checkins.filter = "all";
          state.checkins.itemId = null;
          if (dom.checkinsSearchInput) dom.checkinsSearchInput.value = "";
          renderCheckins();
          return;
        }
        if (e.target.closest("#checkins-empty-camera-btn")) {
          openCameraModal();
        }
      });
    }

    // 历史打卡图上标签再编辑弹窗交互
    if (dom.tagEditCloseBtn) dom.tagEditCloseBtn.addEventListener("click", closeTagReeditModal);
    if (dom.tagEditCancelBtn) dom.tagEditCancelBtn.addEventListener("click", closeTagReeditModal);
    if (dom.tagEditSaveBtn) dom.tagEditSaveBtn.addEventListener("click", saveTagReeditModal);
    if (dom.tagEditModal) {
      dom.tagEditModal.addEventListener("click", (e) => {
        if (e.target === dom.tagEditModal) closeTagReeditModal();
      });
    }
    if (dom.reeditAddTagBtn) {
      dom.reeditAddTagBtn.addEventListener("click", () => {
        reeditTagEditor.addTag(null, null, "");
      });
    }
    if (dom.reeditPreviewExportBtn) {
      dom.reeditPreviewExportBtn.addEventListener("click", async () => {
        if (!state.reedit.rawPhotoUrl) return;
        const checkin = store.checkins.find((c) => c.id === state.reedit.checkinId);
        const orig = dom.reeditPreviewExportBtn.textContent;
        dom.reeditPreviewExportBtn.disabled = true;
        dom.reeditPreviewExportBtn.textContent = "生成中…";
        try {
          const tags = reeditTagEditor.getCleanTags();
          const title = checkin ? checkin.itemName : "美食打卡";
          const dateStr = checkin ? checkin.eatenAt : getLocalDateStr(0);
          const rendered = await renderTaggedPhotoBlob(state.reedit.rawPhotoUrl, tags, { title, dateStr });
          openPhotoLightbox(rendered.dataUrl, `${title} · 修改后成图预览`, `${title}-${dateStr}.jpg`);
        } catch (err) {
          showToast(err.message || "生成预览图失败");
        } finally {
          dom.reeditPreviewExportBtn.disabled = false;
          dom.reeditPreviewExportBtn.textContent = orig;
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
      dom.cameraSaveAsNewBtn.addEventListener("click", () => handleCameraSaveAsNew("shop"));
    }
    if (dom.cameraSaveAsDishBtn) {
      dom.cameraSaveAsDishBtn.addEventListener("click", () => handleCameraSaveAsNew("dish"));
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
    // 卡片与抽签结果图片点击放大灯箱 + 查看指定食单打卡记录
    document.addEventListener("click", (e) => {
      const zoomBtn = e.target.closest("[data-zoom-photo]");
      if (zoomBtn) {
        openPhotoLightbox(
          zoomBtn.dataset.zoomPhoto,
          zoomBtn.dataset.zoomCaption || "",
          zoomBtn.dataset.zoomFilename || "shidan-food.jpg"
        );
        return;
      }
      const viewCheckinsBtn = e.target.closest("[data-view-checkins]");
      if (viewCheckinsBtn) {
        openCheckinsForItem(viewCheckinsBtn.dataset.viewCheckins);
      }
    });
    if (dom.lightboxCloseBtn) {
      dom.lightboxCloseBtn.addEventListener("click", closePhotoLightbox);
    }
    if (dom.lightboxDownloadBtn) {
      dom.lightboxDownloadBtn.addEventListener("click", () => {
        if (state.lightbox.url) {
          downloadImageUrl(state.lightbox.url, state.lightbox.filename);
        }
      });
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

    // 新增 / 编辑抽屉：记录类型切换（记一家店 / 记菜品与水果）
    if (dom.fieldEntryTypeGroup) {
      dom.fieldEntryTypeGroup.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-entry-type]");
        if (!btn) return;
        const nextType = btn.dataset.entryType === "dish" ? "dish" : "shop";
        if (nextType === state.editor.entryType) return;
        state.editor.entryType = nextType;
        if (nextType === "dish") {
          state.editor.cuisine = mapToDishCategory(state.editor.cuisine);
          const catMeta = DISH_CATEGORY_MAP[state.editor.cuisine];
          if (state.editor.mode === "create" && catMeta) {
            state.editor.scenes = new Set(catMeta.defaultScenes);
            renderEditorScenes();
          }
        } else {
          state.editor.cuisine = mapToShopCuisine(state.editor.cuisine);
        }
        applyEditorEntryTypeUI();
      });
    }

    dom.fieldName.addEventListener("input", () => {
      if (dom.fieldName.value.trim()) {
        dom.fieldNameError.classList.add("is-hidden");
      }
      autoSyncEditorSeasonsFromInputs();
      renderEditorBatchPreview();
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
      if (state.editor.entryType === "dish" && state.editor.mode === "create") {
        const catMeta = DISH_CATEGORY_MAP[state.editor.cuisine];
        if (catMeta) {
          state.editor.scenes = new Set(catMeta.defaultScenes);
          renderEditorScenes();
        }
      }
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

    if (dom.fieldSeasonsWrap) {
      dom.fieldSeasonsWrap.addEventListener("click", (e) => {
        const btn = e.target.closest("[data-editor-season]");
        if (!btn) return;
        const season = btn.dataset.editorSeason;
        state.editor.seasonsTouchedByUser = true;
        if (state.editor.seasons.has(season)) {
          state.editor.seasons.delete(season);
        } else {
          state.editor.seasons.add(season);
        }
        renderEditorSeasons();
        renderEditorBatchPreview();
      });
    }

    dom.fieldDishes.addEventListener("input", () => {
      renderDishesPreview();
      autoSyncEditorSeasonsFromInputs();
    });
    dom.fieldNote.addEventListener("input", () => {
      if (state.editor.entryType !== "dish") {
        autoSyncEditorSeasonsFromInputs();
      }
    });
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
      if (dom.tagEditModal && !dom.tagEditModal.hidden) closeTagReeditModal();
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
